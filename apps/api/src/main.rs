use std::{error::Error, io, sync::Arc};

use cap_std::{ambient_authority, fs::Dir};
use sqlx::postgres::PgPoolOptions;
use tokio::sync::watch;
use tracing_subscriber::EnvFilter;
use wakefield_api::{AppState, config::Config, jobs, router};

async fn shutdown_signal() {
    let ctrl_c = async {
        tokio::signal::ctrl_c()
            .await
            .expect("Install interrupt handler");
    };
    #[cfg(unix)]
    {
        let mut terminate =
            tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
                .expect("Install termination handler");
        tokio::select! { _ = ctrl_c => {}, _ = terminate.recv() => {} }
    }
    #[cfg(not(unix))]
    ctrl_c.await;
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn Error + Send + Sync>> {
    dotenvy::dotenv().ok();
    tracing_subscriber::fmt()
        .json()
        .with_env_filter(
            EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "wakefield_api=info,tower_http=info".into()),
        )
        .init();
    let config = Config::from_env().map_err(io::Error::other)?;
    let pool = PgPoolOptions::new()
        .max_connections(16)
        .acquire_timeout(std::time::Duration::from_secs(5))
        .connect(&config.database_url)
        .await?;
    if config.migrate_on_start {
        sqlx::migrate!("../../migrations").run(&pool).await?;
    }
    tokio::fs::create_dir_all(&config.artifact_root).await?;
    let artifacts = Dir::open_ambient_dir(&config.artifact_root, ambient_authority())?;
    let listener = tokio::net::TcpListener::bind(config.bind).await?;
    tracing::info!(address = %listener.local_addr()?, "API listening");
    let concurrency = config.job_concurrency;
    let state = AppState {
        pool: pool.clone(),
        config: Arc::new(config),
        artifacts: Arc::new(artifacts),
    };
    let (shutdown_tx, shutdown_rx) = watch::channel(false);
    let mut workers = Vec::new();
    for _ in 0..concurrency {
        workers.push(tokio::spawn(jobs::worker(
            state.clone(),
            shutdown_rx.clone(),
        )));
    }
    let server = axum::serve(listener, router(state)).with_graceful_shutdown(async move {
        shutdown_signal().await;
        let _ = shutdown_tx.send(true);
    });
    let result = server.await;
    for worker in workers {
        if let Err(error) = worker.await {
            tracing::error!(%error, "Worker stopped unexpectedly");
        }
    }
    pool.close().await;
    result?;
    Ok(())
}
