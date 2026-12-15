#[cfg(feature = "database-tests")]
use std::time::Duration;
use std::{path::PathBuf, sync::Arc};

use axum::{
    Router,
    body::Body,
    http::{Method, Request, StatusCode},
};
use cap_std::{ambient_authority, fs::Dir};
use http_body_util::BodyExt;
use serde_json::Value;
#[cfg(feature = "database-tests")]
use serde_json::json;
use sqlx::postgres::PgPoolOptions;
use tower::ServiceExt;
use utoipa::OpenApi;
use uuid::Uuid;
use wakefield_api::{ApiDoc, AppState, config::Config, jobs, router};

struct ArtifactRoot(PathBuf);

impl ArtifactRoot {
    fn new() -> Self {
        let path = std::env::temp_dir().join(format!("wakefield-api-{}", Uuid::new_v4()));
        std::fs::create_dir(&path).unwrap();
        Self(path)
    }
}

impl Drop for ArtifactRoot {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn state(pool: sqlx::PgPool, root: &ArtifactRoot) -> AppState {
    let config = Config {
        database_url: String::new(),
        bind: "127.0.0.1:8080".parse().unwrap(),
        artifact_root: root.0.clone(),
        cors_origins: vec!["http://localhost:3000".parse().unwrap()],
        job_capacity: 2,
        job_concurrency: 1,
        migrate_on_start: false,
    };
    AppState {
        pool,
        config: Arc::new(config),
        artifacts: Arc::new(Dir::open_ambient_dir(&root.0, ambient_authority()).unwrap()),
    }
}

async fn request(
    app: &Router,
    method: Method,
    uri: &str,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let mut builder = Request::builder().method(method).uri(uri);
    if body.is_some() {
        builder = builder.header("content-type", "application/json");
    }
    let req = builder
        .body(Body::from(body.map(|v| v.to_string()).unwrap_or_default()))
        .unwrap();
    let response = app.clone().oneshot(req).await.unwrap();
    let status = response.status();
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    let value = serde_json::from_slice(&bytes).unwrap();
    (status, value)
}

#[test]
fn artifact_paths_are_confined() {
    for path in [
        "../file",
        "/etc/passwd",
        "a/../b",
        "a//b",
        "a/./b",
        "https://example.org/file",
        "a\\b",
        "",
    ] {
        assert!(jobs::relative_path(path).is_err(), "{path}");
    }
    assert!(jobs::relative_path("runs/one/mask.tif").is_ok());
}

#[tokio::test]
async fn health_and_contract_do_not_require_a_database() {
    let root = ArtifactRoot::new();
    let pool = PgPoolOptions::new()
        .connect_lazy("postgres://localhost/wakefield")
        .unwrap();
    let app = router(state(pool, &root));
    let (status, health) = request(&app, Method::GET, "/health", None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(health["status"], "ok");
    let (status, spec) = request(&app, Method::GET, "/openapi.json", None).await;
    assert_eq!(status, StatusCode::OK);
    for path in [
        "/api/v1/datasets",
        "/api/v1/scenes",
        "/api/v1/chips",
        "/api/v1/models",
        "/api/v1/experiments",
        "/api/v1/evaluation",
        "/api/v1/jobs/{id}/events",
        "/api/v1/jobs/{id}/cancel",
    ] {
        assert!(spec["paths"].get(path).is_some(), "{path}");
    }
    assert!(ApiDoc::openapi().components.is_some());
    fn check_refs(value: &Value, root: &Value) {
        match value {
            Value::Object(map) => {
                if let Some(reference) = map.get("$ref").and_then(Value::as_str)
                    && let Some(pointer) = reference.strip_prefix('#')
                {
                    assert!(
                        root.pointer(pointer).is_some(),
                        "Missing reference {reference}"
                    );
                }
                for value in map.values() {
                    check_refs(value, root);
                }
            }
            Value::Array(values) => {
                for value in values {
                    check_refs(value, root);
                }
            }
            _ => {}
        }
    }
    check_refs(&spec, &spec);
    let (status, _) = request(&app, Method::GET, "/api/v1/datasets?limit=0", None).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let (status, _) = request(&app, Method::GET, "/api/v1/datasets/not-a-uuid", None).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
}

#[cfg(feature = "database-tests")]
async fn create(app: &Router, path: &str, body: Value) -> Value {
    let (status, value) = request(app, Method::POST, path, Some(body)).await;
    assert_eq!(status, StatusCode::CREATED, "{value}");
    value
}

#[cfg(feature = "database-tests")]
#[sqlx::test(migrations = "../../migrations")]
async fn research_workflow_and_queue(pool: sqlx::PgPool) {
    use sha2::{Digest, Sha256};
    use tokio::sync::watch;

    let root = ArtifactRoot::new();
    let bytes = b"raster fixture";
    std::fs::write(root.0.join("sample.tif"), bytes).unwrap();
    let state = state(pool, &root);
    let app = router(state.clone());
    let dataset = create(&app, "/api/v1/datasets", json!({"name":"Example"})).await;
    let version = create(
        &app,
        "/api/v1/dataset-versions",
        json!({
            "dataset_id":dataset["id"], "version":"1"
        }),
    )
    .await;
    let acquisition = create(
        &app,
        "/api/v1/acquisitions",
        json!({
            "dataset_version_id":version["id"], "acquisition_key":"orbit-1"
        }),
    )
    .await;
    let scene = create(
        &app,
        "/api/v1/scenes",
        json!({
            "dataset_version_id":version["id"], "acquisition_id":acquisition["id"],
            "scene_key":"scene-1", "width":32, "height":32,
            "footprint":{"type":"Polygon","coordinates":[[[0,0],[1,0],[1,1],[0,1],[0,0]]]}
        }),
    )
    .await;
    let chip = create(&app, "/api/v1/chips", json!({
        "scene_id":scene["id"],"chip_key":"chip-1","column_offset":0,"row_offset":0,"width":16,"height":16
    })).await;
    assert_eq!(chip["width"], 16);
    let (_, scenes) = request(
        &app,
        Method::GET,
        &format!(
            "/api/v1/scenes?acquisition_id={}&limit=1",
            acquisition["id"].as_str().unwrap()
        ),
        None,
    )
    .await;
    assert_eq!(scenes["items"].as_array().unwrap().len(), 1);
    assert_eq!(scenes["items"][0]["footprint"]["type"], "Polygon");
    let model = create(
        &app,
        "/api/v1/models",
        json!({"name":"baseline","version":"1","architecture":"unet"}),
    )
    .await;
    let split = create(
        &app,
        "/api/v1/splits",
        json!({"dataset_version_id":version["id"],"name":"split","strategy":"acquisition"}),
    )
    .await;
    create(&app, "/api/v1/split-memberships", json!({
        "split_id":split["id"],"dataset_version_id":version["id"],"acquisition_id":acquisition["id"],"partition":"test"
    })).await;
    let experiment = create(
        &app,
        "/api/v1/experiments",
        json!({"model_id":model["id"],"split_id":split["id"],"name":"trial"}),
    )
    .await;
    let run = create(
        &app,
        "/api/v1/runs",
        json!({"experiment_id":experiment["id"],"model_id":model["id"]}),
    )
    .await;
    let status_path = format!("/api/v1/runs/{}/status", run["id"].as_str().unwrap());
    for status in ["running", "completed"] {
        let (code, result) = request(
            &app,
            Method::PATCH,
            &status_path,
            Some(json!({"status":status})),
        )
        .await;
        assert_eq!(code, StatusCode::OK, "{result}");
        assert_eq!(result["status"], status);
    }
    let metric = create(
        &app,
        "/api/v1/evaluation",
        json!({
            "run_id":run["id"],"metric_name":"iou","value":0.5,"sample_count":1
        }),
    )
    .await;
    create(
        &app,
        "/api/v1/evaluation-samples",
        json!({"metric_id":metric["id"],"sample_key":"chip-1"}),
    )
    .await;

    let hash = hex::encode(Sha256::digest(bytes));
    let artifact = create(
        &app,
        "/api/v1/artifacts",
        json!({"uri":"sample.tif","kind":"raster","sha256":hash}),
    )
    .await;
    let (code, _) = request(
        &app,
        Method::POST,
        "/api/v1/jobs",
        Some(json!({"kind":"artifact_sha256","path":"../sample.tif"})),
    )
    .await;
    assert_eq!(code, StatusCode::BAD_REQUEST);
    let (code, first) = request(
        &app,
        Method::POST,
        "/api/v1/jobs",
        Some(json!({"kind":"verify_artifact","artifact_id":artifact["id"]})),
    )
    .await;
    assert_eq!(code, StatusCode::ACCEPTED, "{first}");
    let (code, second) = request(
        &app,
        Method::POST,
        "/api/v1/jobs",
        Some(json!({"kind":"artifact_sha256","path":"sample.tif"})),
    )
    .await;
    assert_eq!(code, StatusCode::ACCEPTED);
    let (code, _) = request(
        &app,
        Method::POST,
        "/api/v1/jobs",
        Some(json!({"kind":"artifact_sha256","path":"sample.tif"})),
    )
    .await;
    assert_eq!(code, StatusCode::SERVICE_UNAVAILABLE);
    let (code, cancelled) = request(
        &app,
        Method::POST,
        &format!("/api/v1/jobs/{}/cancel", second["id"].as_str().unwrap()),
        None,
    )
    .await;
    assert_eq!(code, StatusCode::OK);
    assert_eq!(cancelled["status"], "cancelled");

    let (tx, rx) = watch::channel(false);
    let worker = tokio::spawn(jobs::worker(state, rx));
    let job_path = format!("/api/v1/jobs/{}", first["id"].as_str().unwrap());
    let mut completed = None;
    for _ in 0..100 {
        let (_, job) = request(&app, Method::GET, &job_path, None).await;
        if job["status"] == "completed" {
            completed = Some(job);
            break;
        }
        assert_ne!(job["status"], "failed", "{job}");
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    let completed = completed.expect("job should complete");
    assert_eq!(completed["result"]["sha256"], hash);
    assert_eq!(completed["result"]["verified"], true);
    let response = app
        .clone()
        .oneshot(
            Request::builder()
                .uri(format!("{job_path}/events"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let bytes = tokio::time::timeout(Duration::from_secs(5), response.into_body().collect())
        .await
        .unwrap()
        .unwrap()
        .to_bytes();
    let events = std::str::from_utf8(&bytes).unwrap();
    assert!(
        events.contains("queued") && events.contains("running") && events.contains("completed")
    );
    tx.send(true).unwrap();
    worker.await.unwrap();
}
