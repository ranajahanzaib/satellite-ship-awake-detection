use std::{
    convert::Infallible,
    path::{Component, Path as FsPath},
    time::Duration,
};

use axum::{
    Json,
    extract::{
        Path, State,
        rejection::{JsonRejection, PathRejection},
    },
    http::{HeaderMap, StatusCode},
    response::sse::{Event, KeepAlive, Sse},
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sqlx::{Postgres, Transaction};
use tokio::{io::AsyncReadExt, sync::watch};
use utoipa::ToSchema;
use uuid::Uuid;

use crate::{
    AppState,
    error::{ApiError, ErrorBody},
    models::Job,
};

const QUEUE_LOCK: i64 = 742_918_305_612;
const JOB_COLUMNS: &str =
    "id,job_kind,status,parameters,result,error_message,created_at,started_at,finished_at";

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum JobRequest {
    ArtifactSha256 { path: String },
    VerifyArtifact { artifact_id: Uuid },
}

#[derive(Debug, Serialize, sqlx::FromRow, ToSchema)]
pub struct JobEvent {
    pub id: i64,
    pub job_id: Uuid,
    pub status: String,
    pub data: Value,
    pub created_at: DateTime<Utc>,
}

pub fn relative_path(path: &str) -> Result<(), ApiError> {
    if path.is_empty()
        || path.len() > 4096
        || path.contains(['\\', ':', '\0'])
        || path
            .split('/')
            .any(|part| part.is_empty() || part == "." || part == "..")
        || FsPath::new(path)
            .components()
            .any(|c| !matches!(c, Component::Normal(_)))
        || FsPath::new(path).components().next().is_none()
    {
        return Err(ApiError::bad(
            "Artifact path must be relative and contain only normal components",
        ));
    }
    Ok(())
}

async fn event(
    tx: &mut Transaction<'_, Postgres>,
    id: Uuid,
    status: &str,
    data: Value,
) -> Result<(), sqlx::Error> {
    sqlx::query("INSERT INTO processing_job_events(job_id,status,data) VALUES($1,$2,$3)")
        .bind(id)
        .bind(status)
        .bind(data)
        .execute(&mut **tx)
        .await?;
    Ok(())
}

async fn manifest(state: &AppState, id: Uuid) -> Result<(String, String), ApiError> {
    let (uri, hash): (String, Option<String>) =
        sqlx::query_as("SELECT uri,sha256 FROM artifact_manifests WHERE id=$1")
            .bind(id)
            .fetch_optional(&state.pool)
            .await?
            .ok_or_else(ApiError::missing)?;
    relative_path(&uri)?;
    Ok((
        uri,
        hash.ok_or_else(|| ApiError::bad("Artifact has no recorded SHA-256"))?,
    ))
}

#[utoipa::path(post, path = "/api/v1/jobs", request_body = JobRequest,
    responses((status = 202, body = Job), (status = 400, body = ErrorBody),
    (status = 404, body = ErrorBody), (status = 503, body = ErrorBody)))]
pub async fn enqueue(
    State(state): State<AppState>,
    body: Result<Json<JobRequest>, JsonRejection>,
) -> Result<(StatusCode, Json<Job>), ApiError> {
    let Json(request) = body?;
    let kind = match &request {
        JobRequest::ArtifactSha256 { path } => {
            relative_path(path)?;
            "artifact_sha256"
        }
        JobRequest::VerifyArtifact { artifact_id } => {
            manifest(&state, *artifact_id).await?;
            "verify_artifact"
        }
    };
    let parameters = serde_json::to_value(&request).map_err(ApiError::internal)?;
    let mut tx = state.pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock($1)")
        .bind(QUEUE_LOCK)
        .execute(&mut *tx)
        .await?;
    let active: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM processing_jobs WHERE status IN ('queued','running')",
    )
    .fetch_one(&mut *tx)
    .await?;
    if active >= state.config.job_capacity {
        return Err(ApiError::unavailable("Job queue is full"));
    }
    let job = sqlx::query_as::<_, Job>(&format!(
        "INSERT INTO processing_jobs(job_kind,status,parameters) VALUES($1,'queued',$2) RETURNING {JOB_COLUMNS}"
    )).bind(kind).bind(parameters).fetch_one(&mut *tx).await?;
    event(&mut tx, job.id, "queued", json!({})).await?;
    tx.commit().await?;
    Ok((StatusCode::ACCEPTED, Json(job)))
}

#[utoipa::path(post, path = "/api/v1/jobs/{id}/cancel", params(("id" = Uuid, Path)),
    responses((status = 200, body = Job), (status = 400, body = ErrorBody),
    (status = 404, body = ErrorBody), (status = 409, body = ErrorBody)))]
pub async fn cancel(
    State(state): State<AppState>,
    id: Result<Path<Uuid>, PathRejection>,
) -> Result<Json<Job>, ApiError> {
    let Path(id) = id?;
    let mut tx = state.pool.begin().await?;
    let current = sqlx::query_as::<_, Job>(&format!(
        "SELECT {JOB_COLUMNS} FROM processing_jobs WHERE id=$1 FOR UPDATE"
    ))
    .bind(id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(ApiError::missing)?;
    if current.status == "cancelled" {
        return Ok(Json(current));
    }
    if !matches!(current.status.as_str(), "queued" | "running") {
        return Err(ApiError::conflict("A finished job cannot be cancelled"));
    }
    let job = sqlx::query_as::<_, Job>(&format!(
        "UPDATE processing_jobs SET status='cancelled',finished_at=now(),worker_token=NULL,lease_expires_at=NULL WHERE id=$1 RETURNING {JOB_COLUMNS}"
    )).bind(id).fetch_one(&mut *tx).await?;
    event(&mut tx, id, "cancelled", json!({})).await?;
    tx.commit().await?;
    Ok(Json(job))
}

#[utoipa::path(get, path = "/api/v1/jobs/{id}/events", params(("id" = Uuid, Path)),
    responses((status = 200, description = "Server sent job events", content_type = "text/event-stream", body = JobEvent),
    (status = 400, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn events(
    State(state): State<AppState>,
    id: Result<Path<Uuid>, PathRejection>,
    headers: HeaderMap,
) -> Result<Sse<impl futures_core::Stream<Item = Result<Event, Infallible>>>, ApiError> {
    let Path(id) = id?;
    let mut cursor = match headers.get("last-event-id") {
        Some(value) => value
            .to_str()
            .ok()
            .and_then(|v| v.parse::<i64>().ok())
            .filter(|v| *v >= 0)
            .ok_or_else(|| ApiError::bad("Invalid Last-Event-ID"))?,
        None => 0,
    };
    let exists: bool =
        sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM processing_jobs WHERE id=$1)")
            .bind(id)
            .fetch_one(&state.pool)
            .await?;
    if !exists {
        return Err(ApiError::missing());
    }
    let stream = async_stream::stream! {
        loop {
            // Read status first so a terminal state always has its event committed.
            let status: Result<String, _> = sqlx::query_scalar("SELECT status FROM processing_jobs WHERE id=$1")
                .bind(id).fetch_one(&state.pool).await;
            let status = match status {
                Ok(status) => status,
                Err(error) => {
                    tracing::error!(%id, %error, "Cannot read job status");
                    yield Ok(Event::default().event("error").data("Event stream unavailable"));
                    break;
                }
            };
            let batch = sqlx::query_as::<_, JobEvent>(
                "SELECT id,job_id,status,data,created_at FROM processing_job_events WHERE job_id=$1 AND id>$2 ORDER BY id LIMIT 100"
            ).bind(id).bind(cursor).fetch_all(&state.pool).await;
            let batch = match batch {
                Ok(batch) => batch,
                Err(error) => {
                    tracing::error!(%id, %error, "Cannot read job events");
                    yield Ok(Event::default().event("error").data("Event stream unavailable"));
                    break;
                }
            };
            let count = batch.len();
            for item in batch {
                cursor = item.id;
                let data = serde_json::to_string(&item).expect("job event is serializable");
                yield Ok(Event::default().id(cursor.to_string()).event("status").data(data));
            }
            if matches!(status.as_str(), "completed" | "failed" | "cancelled") && count < 100 { break; }
            if count < 100 { tokio::time::sleep(Duration::from_secs(1)).await; }
        }
    };
    Ok(Sse::new(stream).keep_alive(KeepAlive::default()))
}

async fn claim(state: &AppState) -> Result<Option<(Uuid, Uuid, Value)>, sqlx::Error> {
    let mut tx = state.pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock($1)")
        .bind(QUEUE_LOCK)
        .execute(&mut *tx)
        .await?;
    let expired: Vec<Uuid> = sqlx::query_scalar(
        "UPDATE processing_jobs SET status='failed',error_message='Worker lease expired',finished_at=now(),worker_token=NULL,lease_expires_at=NULL WHERE status='running' AND (lease_expires_at IS NULL OR lease_expires_at<now()) RETURNING id"
    ).fetch_all(&mut *tx).await?;
    for id in expired {
        event(
            &mut tx,
            id,
            "failed",
            json!({"error": "Worker lease expired"}),
        )
        .await?;
    }
    let running: i64 =
        sqlx::query_scalar("SELECT count(*) FROM processing_jobs WHERE status='running'")
            .fetch_one(&mut *tx)
            .await?;
    if running >= state.config.job_concurrency {
        tx.commit().await?;
        return Ok(None);
    }
    let id: Option<Uuid> = sqlx::query_scalar(
        "SELECT id FROM processing_jobs WHERE status='queued' ORDER BY created_at,id FOR UPDATE SKIP LOCKED LIMIT 1"
    ).fetch_optional(&mut *tx).await?;
    let Some(id) = id else {
        tx.commit().await?;
        return Ok(None);
    };
    let token = Uuid::new_v4();
    let params: Value = sqlx::query_scalar(
        "UPDATE processing_jobs SET status='running',started_at=now(),worker_token=$2,lease_expires_at=now()+interval '30 seconds' WHERE id=$1 RETURNING parameters"
    ).bind(id).bind(token).fetch_one(&mut *tx).await?;
    event(&mut tx, id, "running", json!({})).await?;
    tx.commit().await?;
    Ok(Some((id, token, params)))
}

async fn execute(state: &AppState, params: Value) -> Result<Value, String> {
    let request: JobRequest =
        serde_json::from_value(params).map_err(|_| "Invalid stored job parameters".to_string())?;
    let (path, expected) = match request {
        JobRequest::ArtifactSha256 { path } => (path, None),
        JobRequest::VerifyArtifact { artifact_id } => {
            let (path, expected) = manifest(state, artifact_id)
                .await
                .map_err(|e| format!("{e:?}"))?;
            (path, Some(expected))
        }
    };
    relative_path(&path).map_err(|_| "Invalid artifact path".to_string())?;
    let root = state.artifacts.clone();
    let file = tokio::task::spawn_blocking(move || root.open(path).map(|f| f.into_std()))
        .await
        .map_err(|_| "Artifact open failed".to_string())?
        .map_err(|_| "Artifact is unavailable or outside the artifact root".to_string())?;
    if !file
        .metadata()
        .map_err(|_| "Cannot inspect artifact".to_string())?
        .is_file()
    {
        return Err("Artifact is not a regular file".into());
    }
    let mut file = tokio::fs::File::from_std(file);
    let mut hasher = Sha256::new();
    let mut bytes = 0u64;
    let mut buffer = vec![0; 256 * 1024];
    loop {
        let count = file
            .read(&mut buffer)
            .await
            .map_err(|_| "Artifact read failed".to_string())?;
        if count == 0 {
            break;
        }
        hasher.update(&buffer[..count]);
        bytes += count as u64;
    }
    let hash = hex::encode(hasher.finalize());
    if expected.as_ref().is_some_and(|value| value != &hash) {
        return Err(format!("SHA-256 mismatch, observed {hash}"));
    }
    Ok(json!({"sha256": hash, "size_bytes": bytes, "verified": expected.is_some()}))
}

async fn finish(
    state: &AppState,
    id: Uuid,
    token: Uuid,
    outcome: Result<Value, String>,
) -> Result<(), sqlx::Error> {
    let mut tx = state.pool.begin().await?;
    let (status, result, error) = match outcome {
        Ok(value) => ("completed", Some(value), None),
        Err(error) => ("failed", None, Some(error)),
    };
    let changed = sqlx::query(
        "UPDATE processing_jobs SET status=$3,result=$4,error_message=$5,finished_at=now(),worker_token=NULL,lease_expires_at=NULL WHERE id=$1 AND worker_token=$2 AND status='running'"
    ).bind(id).bind(token).bind(status).bind(&result).bind(&error).execute(&mut *tx).await?.rows_affected();
    if changed != 0 {
        event(
            &mut tx,
            id,
            status,
            json!({"result": result, "error": error}),
        )
        .await?;
    }
    tx.commit().await
}

async fn requeue(state: &AppState, id: Uuid, token: Uuid) -> Result<(), sqlx::Error> {
    let mut tx = state.pool.begin().await?;
    let changed = sqlx::query(
        "UPDATE processing_jobs SET status='queued',started_at=NULL,worker_token=NULL,lease_expires_at=NULL WHERE id=$1 AND worker_token=$2 AND status='running'"
    ).bind(id).bind(token).execute(&mut *tx).await?.rows_affected();
    if changed != 0 {
        event(&mut tx, id, "queued", json!({"reason": "Worker stopped"})).await?;
    }
    tx.commit().await
}

async fn run_claim(
    state: &AppState,
    id: Uuid,
    token: Uuid,
    params: Value,
    shutdown: &mut watch::Receiver<bool>,
) {
    let work = execute(state, params);
    tokio::pin!(work);
    let mut heartbeat = tokio::time::interval(Duration::from_secs(5));
    heartbeat.tick().await;
    loop {
        tokio::select! {
            result = &mut work => {
                if let Err(error) = finish(state, id, token, result).await {
                    tracing::error!(%id, %error, "Cannot finish job");
                }
                return;
            }
            _ = shutdown.changed() => {
                if let Err(error) = requeue(state, id, token).await {
                    tracing::error!(%id, %error, "Cannot requeue job");
                }
                return;
            }
            _ = heartbeat.tick() => {
                let renewed = sqlx::query(
                    "UPDATE processing_jobs SET lease_expires_at=now()+interval '30 seconds' WHERE id=$1 AND worker_token=$2 AND status='running' AND lease_expires_at>now()"
                ).bind(id).bind(token).execute(&state.pool).await;
                match renewed {
                    Ok(result) if result.rows_affected() == 1 => {}
                    Ok(_) => return,
                    Err(error) => { tracing::error!(%id, %error, "Cannot renew job lease"); return; }
                }
            }
        }
    }
}

pub async fn worker(state: AppState, mut shutdown: watch::Receiver<bool>) {
    loop {
        if *shutdown.borrow() {
            return;
        }
        match claim(&state).await {
            Ok(Some((id, token, params))) => {
                run_claim(&state, id, token, params, &mut shutdown).await;
                continue;
            }
            Ok(None) => {}
            Err(error) => tracing::error!(%error, "Cannot claim job"),
        }
        tokio::select! {
            _ = tokio::time::sleep(Duration::from_secs(1)) => {}
            _ = shutdown.changed() => return,
        }
    }
}
