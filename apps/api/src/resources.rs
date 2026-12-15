use axum::{
    Json,
    extract::{
        Path, Query, State,
        rejection::{JsonRejection, PathRejection, QueryRejection},
    },
    http::StatusCode,
};
use sqlx::{Postgres, QueryBuilder};
use utoipa::IntoParams;
use uuid::Uuid;

use crate::{
    AppState,
    error::{ApiError, ErrorBody, text},
    models::*,
};

type ApiResult<T> = Result<T, ApiError>;

fn window(limit: Option<i64>, offset: Option<i64>) -> ApiResult<(i64, i64)> {
    let (limit, offset) = (limit.unwrap_or(50), offset.unwrap_or(0));
    if !(1..=100).contains(&limit) || offset < 0 {
        return Err(ApiError::bad(
            "limit must be 1 to 100 and offset must be nonnegative",
        ));
    }
    Ok((limit, offset))
}

fn search_pattern(value: &str) -> ApiResult<String> {
    text(value, "q")?;
    Ok(format!(
        "%{}%",
        value
            .replace('\\', "\\\\")
            .replace('%', "\\%")
            .replace('_', "\\_")
    ))
}

async fn page<T>(
    mut query: QueryBuilder<'_, Postgres>,
    state: &AppState,
    limit: i64,
    offset: i64,
) -> ApiResult<Page<T>>
where
    T: for<'r> sqlx::FromRow<'r, sqlx::postgres::PgRow> + Send + Unpin,
{
    query
        .push(" ORDER BY id LIMIT ")
        .push_bind(limit + 1)
        .push(" OFFSET ")
        .push_bind(offset);
    let mut items = query.build_query_as::<T>().fetch_all(&state.pool).await?;
    let has_more = items.len() > limit as usize;
    items.truncate(limit as usize);
    Ok(Page {
        items,
        limit,
        offset,
        has_more,
    })
}

macro_rules! resource_routes {
    ($row:ident, $params:ident, $list:ident, $get:ident,
     $path:literal, $item_path:literal, $table:literal, $columns:literal, $search:literal,
     { $($filter:ident: $ty:ty => $column:literal),* $(,)? }) => {
        #[derive(Debug, serde::Deserialize, IntoParams)]
        #[into_params(parameter_in = Query)]
        #[serde(deny_unknown_fields)]
        pub struct $params {
            /// Maximum number of items, from 1 to 100.
            pub limit: Option<i64>,
            /// Number of items to skip.
            pub offset: Option<i64>,
            /// Case insensitive substring search.
            pub q: Option<String>,
            $(pub $filter: Option<$ty>,)*
        }

        #[utoipa::path(get, path = $path, params($params),
            responses((status = 200, body = Page<$row>), (status = 400, body = ErrorBody),
                (status = 500, body = ErrorBody)))]
        pub async fn $list(
            State(state): State<AppState>,
            params: Result<Query<$params>, QueryRejection>,
        ) -> ApiResult<Json<Page<$row>>> {
            let Query(params) = params?;
            let (limit, offset) = window(params.limit, params.offset)?;
            let mut query = QueryBuilder::<Postgres>::new(concat!(
                "SELECT ", $columns, " FROM ", $table, " WHERE TRUE"
            ));
            if let Some(q) = params.q {
                query.push(concat!(" AND ", $search, " ILIKE ")).push_bind(search_pattern(&q)?);
            }
            $(if let Some(value) = params.$filter {
                query.push(concat!(" AND ", $column, " = ")).push_bind(value);
            })*
            Ok(Json(page(query, &state, limit, offset).await?))
        }

        #[utoipa::path(get, path = $item_path, params(("id" = Uuid, Path)),
            responses((status = 200, body = $row), (status = 400, body = ErrorBody),
                (status = 404, body = ErrorBody), (status = 500, body = ErrorBody)))]
        pub async fn $get(State(state): State<AppState>, id: Result<Path<Uuid>, PathRejection>) -> ApiResult<Json<$row>> {
            let Path(id) = id?;
            let row = sqlx::query_as::<_, $row>(concat!("SELECT ", $columns, " FROM ", $table, " WHERE id = $1"))
                .bind(id).fetch_optional(&state.pool).await?.ok_or_else(ApiError::missing)?;
            Ok(Json(row))
        }
    };
}

resource_routes!(
    Dataset,
    DatasetQuery,
    list_datasets,
    get_dataset,
    "/api/v1/datasets",
    "/api/v1/datasets/{id}",
    "datasets",
    "id,name,description,license,source_url,created_at",
    "name",
    {}
);
resource_routes!(DatasetVersion, VersionQuery, list_versions, get_version,
    "/api/v1/dataset-versions", "/api/v1/dataset-versions/{id}", "dataset_versions",
    "id,dataset_id,version,doi,release_url,metadata,created_at", "version", {dataset_id: Uuid => "dataset_id"});
resource_routes!(Acquisition, AcquisitionQuery, list_acquisitions, get_acquisition,
    "/api/v1/acquisitions", "/api/v1/acquisitions/{id}", "acquisitions",
    "id,dataset_version_id,acquisition_key,platform,sensor,acquired_at,metadata", "acquisition_key",
    {dataset_version_id: Uuid => "dataset_version_id"});
resource_routes!(Scene, SceneQuery, list_scenes, get_scene,
    "/api/v1/scenes", "/api/v1/scenes/{id}", "sar_scenes",
    "id,dataset_version_id,acquisition_id,source_file_id,scene_key,width,height,crs,affine_transform,ST_AsGeoJSON(footprint)::jsonb AS footprint,metadata",
    "scene_key", {dataset_version_id: Uuid => "dataset_version_id", acquisition_id: Uuid => "acquisition_id"});
resource_routes!(Chip, ChipQuery, list_chips, get_chip,
    "/api/v1/chips", "/api/v1/chips/{id}", "image_chips",
    "id,scene_id,chip_key,column_offset,row_offset,width,height,ST_AsGeoJSON(footprint)::jsonb AS footprint,metadata",
    "chip_key", {scene_id: Uuid => "scene_id"});
resource_routes!(Model, ModelQuery, list_models, get_model,
    "/api/v1/models", "/api/v1/models/{id}", "models",
    "id,name,version,architecture,configuration,created_at", "name", {architecture: String => "architecture"});
resource_routes!(DatasetSplit, SplitQuery, list_splits, get_split,
    "/api/v1/splits", "/api/v1/splits/{id}", "dataset_splits",
    "id,dataset_version_id,name,strategy,seed,parameters,created_at", "name", {dataset_version_id: Uuid => "dataset_version_id"});
resource_routes!(Experiment, ExperimentQuery, list_experiments, get_experiment,
    "/api/v1/experiments", "/api/v1/experiments/{id}", "experiments",
    "id,model_id,split_id,name,configuration,created_at", "name", {model_id: Uuid => "model_id", split_id: Uuid => "split_id"});
resource_routes!(ExperimentRun, RunQuery, list_runs, get_run,
    "/api/v1/runs", "/api/v1/runs/{id}", "experiment_runs",
    "id,experiment_id,model_id,checkpoint_id,status,seed,configuration,started_at,finished_at",
    "status", {experiment_id: Uuid => "experiment_id", status: String => "status"});
resource_routes!(EvaluationMetric, MetricQuery, list_metrics, get_metric,
    "/api/v1/evaluation", "/api/v1/evaluation/{id}", "evaluation_metrics",
    "id,run_id,metric_name,scope,value,sample_count,uncertainty,created_at", "metric_name", {run_id: Uuid => "run_id"});
resource_routes!(EvaluationSample, SampleQuery, list_samples, get_sample,
    "/api/v1/evaluation-samples", "/api/v1/evaluation-samples/{id}", "evaluation_samples",
    "id,metric_id,prediction_instance_id,reference_match_id,sample_key,values_json", "sample_key",
    {metric_id: Uuid => "metric_id"});

macro_rules! create_endpoint {
    ($name:ident, $input:ident, $row:ident, $path:literal, $body:ident, $validate:block, $sql:literal, $($binding:expr),+ $(,)?) => {
        #[utoipa::path(post, path = $path, request_body = $input,
            responses((status = 201, body = $row), (status = 400, body = ErrorBody),
                (status = 409, body = ErrorBody), (status = 500, body = ErrorBody)))]
        pub async fn $name(State(state): State<AppState>, body: Result<Json<$input>, JsonRejection>)
            -> ApiResult<(StatusCode, Json<$row>)> {
            let Json($body) = body?;
            $validate;
            let row = sqlx::query_as::<_, $row>($sql)$(.bind($binding))*
                .fetch_one(&state.pool).await?;
            Ok((StatusCode::CREATED, Json(row)))
        }
    };
}

create_endpoint!(
    create_dataset,
    CreateDataset,
    Dataset,
    "/api/v1/datasets",
    body,
    {
        text(&body.name, "name")?;
    },
    "INSERT INTO datasets(name,description,license,source_url) VALUES($1,$2,$3,$4) RETURNING id,name,description,license,source_url,created_at",
    body.name,
    body.description,
    body.license,
    body.source_url
);
create_endpoint!(
    create_version,
    CreateVersion,
    DatasetVersion,
    "/api/v1/dataset-versions",
    body,
    {
        text(&body.version, "version")?;
        object(&body.metadata)?;
    },
    "INSERT INTO dataset_versions(dataset_id,version,doi,release_url,metadata) VALUES($1,$2,$3,$4,$5) RETURNING id,dataset_id,version,doi,release_url,metadata,created_at",
    body.dataset_id,
    body.version,
    body.doi,
    body.release_url,
    body.metadata
);

fn object(value: &serde_json::Value) -> ApiResult<()> {
    if !value.is_object() {
        return Err(ApiError::bad(
            "Metadata and configuration must be JSON objects",
        ));
    }
    Ok(())
}

fn footprint(value: &Option<serde_json::Value>) -> ApiResult<()> {
    let Some(value) = value else {
        return Ok(());
    };
    let coordinates = value
        .get("coordinates")
        .and_then(|v| v.as_array())
        .ok_or_else(|| ApiError::bad("Footprint must contain GeoJSON coordinates"))?;
    let polygons: Vec<&serde_json::Value> = match value.get("type").and_then(|v| v.as_str()) {
        Some("Polygon") => vec![value.get("coordinates").unwrap()],
        Some("MultiPolygon") => coordinates.iter().collect(),
        _ => return Err(ApiError::bad("Footprint must be a Polygon or MultiPolygon")),
    };
    if polygons.is_empty() {
        return Err(ApiError::bad("Footprint cannot be empty"));
    }
    let mut count = 0usize;
    for polygon in polygons {
        let rings = polygon
            .as_array()
            .filter(|r| !r.is_empty())
            .ok_or_else(|| ApiError::bad("Polygon must contain rings"))?;
        for ring in rings {
            let points = ring
                .as_array()
                .filter(|r| r.len() >= 4)
                .ok_or_else(|| ApiError::bad("Polygon rings need at least four coordinates"))?;
            if points.first() != points.last() {
                return Err(ApiError::bad("Polygon rings must be closed"));
            }
            for point in points {
                count += 1;
                let p = point.as_array().filter(|p| p.len() == 2).ok_or_else(|| {
                    ApiError::bad("Coordinates must be longitude and latitude pairs")
                })?;
                let (x, y) = (p[0].as_f64(), p[1].as_f64());
                if !matches!((x, y), (Some(x), Some(y)) if (-180.0..=180.0).contains(&x) && (-90.0..=90.0).contains(&y))
                    || count > 100_000
                {
                    return Err(ApiError::bad(
                        "Footprint coordinates are out of range or too numerous",
                    ));
                }
            }
        }
    }
    Ok(())
}

create_endpoint!(
    create_acquisition,
    CreateAcquisition,
    Acquisition,
    "/api/v1/acquisitions",
    body,
    {
        text(&body.acquisition_key, "acquisition_key")?;
        object(&body.metadata)?;
    },
    "INSERT INTO acquisitions(dataset_version_id,acquisition_key,platform,sensor,acquired_at,metadata) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,dataset_version_id,acquisition_key,platform,sensor,acquired_at,metadata",
    body.dataset_version_id,
    body.acquisition_key,
    body.platform,
    body.sensor,
    body.acquired_at,
    body.metadata
);
create_endpoint!(
    create_scene,
    CreateScene,
    Scene,
    "/api/v1/scenes",
    body,
    {
        text(&body.scene_key, "scene_key")?;
        object(&body.metadata)?;
        footprint(&body.footprint)?;
        if body
            .affine_transform
            .as_ref()
            .is_some_and(|a| a.len() != 6 || a.iter().any(|v| !v.is_finite()))
        {
            return Err(ApiError::bad(
                "affine_transform must contain six finite coefficients",
            ));
        }
    },
    "INSERT INTO sar_scenes(dataset_version_id,acquisition_id,source_file_id,scene_key,width,height,crs,affine_transform,footprint,metadata) VALUES($1,$2,$3,$4,$5,$6,$7,$8,ST_SetSRID(ST_GeomFromGeoJSON($9::jsonb),4326),$10) RETURNING id,dataset_version_id,acquisition_id,source_file_id,scene_key,width,height,crs,affine_transform,ST_AsGeoJSON(footprint)::jsonb AS footprint,metadata",
    body.dataset_version_id,
    body.acquisition_id,
    body.source_file_id,
    body.scene_key,
    body.width,
    body.height,
    body.crs,
    body.affine_transform,
    body.footprint,
    body.metadata
);
create_endpoint!(
    create_chip,
    CreateChip,
    Chip,
    "/api/v1/chips",
    body,
    {
        text(&body.chip_key, "chip_key")?;
        object(&body.metadata)?;
        footprint(&body.footprint)?;
    },
    "INSERT INTO image_chips(scene_id,chip_key,column_offset,row_offset,width,height,footprint,metadata) VALUES($1,$2,$3,$4,$5,$6,ST_SetSRID(ST_GeomFromGeoJSON($7::jsonb),4326),$8) RETURNING id,scene_id,chip_key,column_offset,row_offset,width,height,ST_AsGeoJSON(footprint)::jsonb AS footprint,metadata",
    body.scene_id,
    body.chip_key,
    body.column_offset,
    body.row_offset,
    body.width,
    body.height,
    body.footprint,
    body.metadata
);
create_endpoint!(
    create_model,
    CreateModel,
    Model,
    "/api/v1/models",
    body,
    {
        text(&body.name, "name")?;
        text(&body.version, "version")?;
        text(&body.architecture, "architecture")?;
        object(&body.configuration)?;
    },
    "INSERT INTO models(name,version,architecture,configuration) VALUES($1,$2,$3,$4) RETURNING id,name,version,architecture,configuration,created_at",
    body.name,
    body.version,
    body.architecture,
    body.configuration
);
create_endpoint!(
    create_split,
    CreateSplit,
    DatasetSplit,
    "/api/v1/splits",
    body,
    {
        text(&body.name, "name")?;
        text(&body.strategy, "strategy")?;
        object(&body.parameters)?;
    },
    "INSERT INTO dataset_splits(dataset_version_id,name,strategy,seed,parameters) VALUES($1,$2,$3,$4,$5) RETURNING id,dataset_version_id,name,strategy,seed,parameters,created_at",
    body.dataset_version_id,
    body.name,
    body.strategy,
    body.seed,
    body.parameters
);
create_endpoint!(
    create_experiment,
    CreateExperiment,
    Experiment,
    "/api/v1/experiments",
    body,
    {
        text(&body.name, "name")?;
        object(&body.configuration)?;
    },
    "INSERT INTO experiments(model_id,split_id,name,configuration) VALUES($1,$2,$3,$4) RETURNING id,model_id,split_id,name,configuration,created_at",
    body.model_id,
    body.split_id,
    body.name,
    body.configuration
);
create_endpoint!(
    create_run,
    CreateRun,
    ExperimentRun,
    "/api/v1/runs",
    body,
    {
        object(&body.configuration)?;
    },
    "INSERT INTO experiment_runs(experiment_id,model_id,checkpoint_id,status,seed,configuration) VALUES($1,$2,$3,'pending',$4,$5) RETURNING id,experiment_id,model_id,checkpoint_id,status,seed,configuration,started_at,finished_at",
    body.experiment_id,
    body.model_id,
    body.checkpoint_id,
    body.seed,
    body.configuration
);
create_endpoint!(
    create_metric,
    CreateMetric,
    EvaluationMetric,
    "/api/v1/evaluation",
    body,
    {
        text(&body.metric_name, "metric_name")?;
        object(&body.scope)?;
        object(&body.uncertainty)?;
        if body.value.is_some_and(|v| !v.is_finite()) {
            return Err(ApiError::bad("value must be finite"));
        }
    },
    "INSERT INTO evaluation_metrics(run_id,metric_name,scope,value,sample_count,uncertainty) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,run_id,metric_name,scope,value,sample_count,uncertainty,created_at",
    body.run_id,
    body.metric_name,
    body.scope,
    body.value,
    body.sample_count,
    body.uncertainty
);
create_endpoint!(
    create_sample,
    CreateSample,
    EvaluationSample,
    "/api/v1/evaluation-samples",
    body,
    {
        text(&body.sample_key, "sample_key")?;
        object(&body.values_json)?;
    },
    "INSERT INTO evaluation_samples(metric_id,prediction_instance_id,reference_match_id,sample_key,values_json) VALUES($1,$2,$3,$4,$5) RETURNING id,metric_id,prediction_instance_id,reference_match_id,sample_key,values_json",
    body.metric_id,
    body.prediction_instance_id,
    body.reference_match_id,
    body.sample_key,
    body.values_json
);

resource_routes!(Job, JobQuery, list_jobs, get_job,
    "/api/v1/jobs", "/api/v1/jobs/{id}", "processing_jobs",
    "id,job_kind,status,parameters,result,error_message,created_at,started_at,finished_at",
    "job_kind", {status: String => "status"});

resource_routes!(ArtifactManifest, ArtifactQuery, list_artifacts, get_artifact,
    "/api/v1/artifacts", "/api/v1/artifacts/{id}", "artifact_manifests",
    "id,uri,kind,media_type,size_bytes,sha256,metadata,created_at", "uri",
    {kind: String => "kind"});
resource_routes!(SourceFile, SourceFileQuery, list_source_files, get_source_file,
    "/api/v1/source-files", "/api/v1/source-files/{id}", "source_files",
    "id,dataset_version_id,relative_path,media_type,size_bytes,sha256,metadata", "relative_path",
    {dataset_version_id: Uuid => "dataset_version_id"});
resource_routes!(ModelCheckpoint, CheckpointQuery, list_checkpoints, get_checkpoint,
    "/api/v1/checkpoints", "/api/v1/checkpoints/{id}", "model_checkpoints",
    "id,model_id,artifact_manifest_id,step,metadata,created_at", "id::text",
    {model_id: Uuid => "model_id"});

fn checksum(value: &Option<String>) -> ApiResult<()> {
    if value.as_ref().is_some_and(|s| {
        s.len() != 64
            || !s
                .bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
    }) {
        return Err(ApiError::bad(
            "sha256 must be 64 lowercase hexadecimal characters",
        ));
    }
    Ok(())
}

create_endpoint!(
    create_artifact,
    CreateArtifact,
    ArtifactManifest,
    "/api/v1/artifacts",
    body,
    {
        text(&body.uri, "uri")?;
        text(&body.kind, "kind")?;
        checksum(&body.sha256)?;
        object(&body.metadata)?;
    },
    "INSERT INTO artifact_manifests(uri,kind,media_type,size_bytes,sha256,metadata) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,uri,kind,media_type,size_bytes,sha256,metadata,created_at",
    body.uri,
    body.kind,
    body.media_type,
    body.size_bytes,
    body.sha256,
    body.metadata
);
create_endpoint!(
    create_source_file,
    CreateSourceFile,
    SourceFile,
    "/api/v1/source-files",
    body,
    {
        text(&body.relative_path, "relative_path")?;
        checksum(&body.sha256)?;
        object(&body.metadata)?;
    },
    "INSERT INTO source_files(dataset_version_id,relative_path,media_type,size_bytes,sha256,metadata) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,dataset_version_id,relative_path,media_type,size_bytes,sha256,metadata",
    body.dataset_version_id,
    body.relative_path,
    body.media_type,
    body.size_bytes,
    body.sha256,
    body.metadata
);
create_endpoint!(
    create_checkpoint,
    CreateCheckpoint,
    ModelCheckpoint,
    "/api/v1/checkpoints",
    body,
    {
        object(&body.metadata)?;
    },
    "INSERT INTO model_checkpoints(model_id,artifact_manifest_id,step,metadata) VALUES($1,$2,$3,$4) RETURNING id,model_id,artifact_manifest_id,step,metadata,created_at",
    body.model_id,
    body.artifact_manifest_id,
    body.step,
    body.metadata
);
create_endpoint!(
    create_membership,
    CreateMembership,
    SplitMembership,
    "/api/v1/split-memberships",
    body,
    {
        if !matches!(
            body.partition.as_str(),
            "train" | "validation" | "test" | "holdout"
        ) {
            return Err(ApiError::bad("Invalid split partition"));
        }
    },
    "INSERT INTO split_memberships(split_id,dataset_version_id,acquisition_id,partition) VALUES($1,$2,$3,$4) RETURNING split_id,dataset_version_id,acquisition_id,partition",
    body.split_id,
    body.dataset_version_id,
    body.acquisition_id,
    body.partition
);

#[utoipa::path(patch, path = "/api/v1/runs/{id}/status", params(("id" = Uuid, Path)),
    request_body = UpdateRunStatus, responses((status = 200, body = ExperimentRun),
    (status = 400, body = ErrorBody), (status = 404, body = ErrorBody), (status = 409, body = ErrorBody)))]
pub async fn update_run_status(
    State(state): State<AppState>,
    id: Result<Path<Uuid>, PathRejection>,
    body: Result<Json<UpdateRunStatus>, JsonRejection>,
) -> ApiResult<Json<ExperimentRun>> {
    let Path(id) = id?;
    let Json(body) = body?;
    if !matches!(
        body.status.as_str(),
        "running" | "completed" | "failed" | "cancelled"
    ) {
        return Err(ApiError::bad("Invalid run status"));
    }
    let mut tx = state.pool.begin().await?;
    let current: String =
        sqlx::query_scalar("SELECT status FROM experiment_runs WHERE id=$1 FOR UPDATE")
            .bind(id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(ApiError::missing)?;
    if !matches!(
        (current.as_str(), body.status.as_str()),
        ("pending", "running" | "cancelled") | ("running", "completed" | "failed" | "cancelled")
    ) {
        return Err(ApiError::conflict("Invalid run status transition"));
    }
    let run = sqlx::query_as::<_, ExperimentRun>(
        "UPDATE experiment_runs SET status=$2, started_at=CASE WHEN $2='running' THEN now() ELSE started_at END, finished_at=CASE WHEN $2<>'running' THEN now() ELSE NULL END WHERE id=$1 RETURNING id,experiment_id,model_id,checkpoint_id,status,seed,configuration,started_at,finished_at"
    ).bind(id).bind(body.status).fetch_one(&mut *tx).await?;
    tx.commit().await?;
    Ok(Json(run))
}
