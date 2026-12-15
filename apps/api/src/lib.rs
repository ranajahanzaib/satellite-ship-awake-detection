pub mod config;
pub mod error;
pub mod jobs;
pub mod models;
pub mod resources;

use std::sync::Arc;

use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, State},
    http::{
        Method,
        header::{CONTENT_TYPE, HeaderName},
    },
    routing::{get, patch, post},
};
use cap_std::fs::Dir;
use config::Config;
use error::{ApiError, ErrorBody};
use models::*;
use serde::Serialize;
use sqlx::PgPool;
use tower_http::{
    cors::{AllowOrigin, CorsLayer},
    trace::TraceLayer,
};
use utoipa::{OpenApi, ToSchema};

#[derive(Clone)]
pub struct AppState {
    pub pool: PgPool,
    pub config: Arc<Config>,
    pub artifacts: Arc<Dir>,
}

#[derive(Serialize, ToSchema)]
pub struct Health {
    status: &'static str,
}

#[utoipa::path(get, path = "/health", responses((status = 200, body = Health)))]
async fn health() -> Json<Health> {
    Json(Health { status: "ok" })
}

#[utoipa::path(get, path = "/ready", responses((status = 200, body = Health), (status = 503, body = ErrorBody)))]
async fn ready(State(state): State<AppState>) -> Result<Json<Health>, ApiError> {
    match tokio::time::timeout(
        std::time::Duration::from_secs(3),
        sqlx::query("SELECT 1").execute(&state.pool),
    )
    .await
    {
        Ok(Ok(_)) => Ok(Json(Health { status: "ready" })),
        _ => Err(ApiError::unavailable("Database is unavailable")),
    }
}

#[derive(OpenApi)]
#[openapi(
    info(title = "WAKEFIELD Research API", version = "1.0.0"),
    paths(
        health,
        ready,
        resources::list_datasets,
        resources::get_dataset,
        resources::create_dataset,
        resources::list_versions,
        resources::get_version,
        resources::create_version,
        resources::list_acquisitions,
        resources::get_acquisition,
        resources::create_acquisition,
        resources::list_scenes,
        resources::get_scene,
        resources::create_scene,
        resources::list_chips,
        resources::get_chip,
        resources::create_chip,
        resources::list_models,
        resources::get_model,
        resources::create_model,
        resources::list_splits,
        resources::get_split,
        resources::create_split,
        resources::list_experiments,
        resources::get_experiment,
        resources::create_experiment,
        resources::list_runs,
        resources::get_run,
        resources::create_run,
        resources::list_metrics,
        resources::get_metric,
        resources::create_metric,
        resources::list_samples,
        resources::get_sample,
        resources::create_sample,
        resources::list_artifacts,
        resources::get_artifact,
        resources::create_artifact,
        resources::list_source_files,
        resources::get_source_file,
        resources::create_source_file,
        resources::list_checkpoints,
        resources::get_checkpoint,
        resources::create_checkpoint,
        resources::create_membership,
        resources::update_run_status,
        resources::list_jobs,
        resources::get_job,
        jobs::enqueue,
        jobs::cancel,
        jobs::events
    ),
    components(schemas(
        Health,
        ErrorBody,
        error::ErrorDetail,
        Dataset,
        DatasetVersion,
        Acquisition,
        Scene,
        Chip,
        Model,
        DatasetSplit,
        Experiment,
        ExperimentRun,
        EvaluationMetric,
        EvaluationSample,
        Job,
        CreateDataset,
        CreateVersion,
        CreateAcquisition,
        CreateScene,
        CreateChip,
        CreateModel,
        CreateSplit,
        CreateExperiment,
        CreateRun,
        CreateMetric,
        CreateSample,
        ArtifactManifest,
        SourceFile,
        ModelCheckpoint,
        SplitMembership,
        CreateArtifact,
        CreateSourceFile,
        CreateCheckpoint,
        CreateMembership,
        UpdateRunStatus,
        jobs::JobRequest,
        jobs::JobEvent
    ))
)]
pub struct ApiDoc;

async fn openapi() -> Json<utoipa::openapi::OpenApi> {
    Json(ApiDoc::openapi())
}

pub fn router(state: AppState) -> Router {
    let cors = CorsLayer::new()
        .allow_origin(AllowOrigin::list(state.config.cors_origins.clone()))
        .allow_methods([Method::GET, Method::POST, Method::PATCH, Method::OPTIONS])
        .allow_headers([CONTENT_TYPE, HeaderName::from_static("last-event-id")]);
    Router::new()
        .route(
            "/api/v1/artifacts",
            get(resources::list_artifacts).post(resources::create_artifact),
        )
        .route("/api/v1/artifacts/{id}", get(resources::get_artifact))
        .route(
            "/api/v1/source-files",
            get(resources::list_source_files).post(resources::create_source_file),
        )
        .route("/api/v1/source-files/{id}", get(resources::get_source_file))
        .route(
            "/api/v1/checkpoints",
            get(resources::list_checkpoints).post(resources::create_checkpoint),
        )
        .route("/api/v1/checkpoints/{id}", get(resources::get_checkpoint))
        .route(
            "/api/v1/split-memberships",
            post(resources::create_membership),
        )
        .route(
            "/api/v1/runs/{id}/status",
            patch(resources::update_run_status),
        )
        .route("/health", get(health))
        .route("/ready", get(ready))
        .route("/openapi.json", get(openapi))
        .route(
            "/api/v1/datasets",
            get(resources::list_datasets).post(resources::create_dataset),
        )
        .route("/api/v1/datasets/{id}", get(resources::get_dataset))
        .route(
            "/api/v1/dataset-versions",
            get(resources::list_versions).post(resources::create_version),
        )
        .route("/api/v1/dataset-versions/{id}", get(resources::get_version))
        .route(
            "/api/v1/acquisitions",
            get(resources::list_acquisitions).post(resources::create_acquisition),
        )
        .route("/api/v1/acquisitions/{id}", get(resources::get_acquisition))
        .route(
            "/api/v1/scenes",
            get(resources::list_scenes).post(resources::create_scene),
        )
        .route("/api/v1/scenes/{id}", get(resources::get_scene))
        .route(
            "/api/v1/chips",
            get(resources::list_chips).post(resources::create_chip),
        )
        .route("/api/v1/chips/{id}", get(resources::get_chip))
        .route(
            "/api/v1/models",
            get(resources::list_models).post(resources::create_model),
        )
        .route("/api/v1/models/{id}", get(resources::get_model))
        .route(
            "/api/v1/splits",
            get(resources::list_splits).post(resources::create_split),
        )
        .route("/api/v1/splits/{id}", get(resources::get_split))
        .route(
            "/api/v1/experiments",
            get(resources::list_experiments).post(resources::create_experiment),
        )
        .route("/api/v1/experiments/{id}", get(resources::get_experiment))
        .route(
            "/api/v1/runs",
            get(resources::list_runs).post(resources::create_run),
        )
        .route("/api/v1/runs/{id}", get(resources::get_run))
        .route(
            "/api/v1/evaluation",
            get(resources::list_metrics).post(resources::create_metric),
        )
        .route("/api/v1/evaluation/{id}", get(resources::get_metric))
        .route(
            "/api/v1/evaluation-samples",
            get(resources::list_samples).post(resources::create_sample),
        )
        .route(
            "/api/v1/evaluation-samples/{id}",
            get(resources::get_sample),
        )
        .route(
            "/api/v1/jobs",
            get(resources::list_jobs).post(jobs::enqueue),
        )
        .route("/api/v1/jobs/{id}", get(resources::get_job))
        .route("/api/v1/jobs/{id}/cancel", post(jobs::cancel))
        .route("/api/v1/jobs/{id}/events", get(jobs::events))
        .fallback(|| async { ApiError::missing() })
        .layer(DefaultBodyLimit::max(2 * 1024 * 1024))
        .layer(cors)
        .layer(TraceLayer::new_for_http())
        .with_state(state)
}
