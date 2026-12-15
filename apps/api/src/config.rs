use std::{env, net::SocketAddr, path::PathBuf, str::FromStr};

use axum::http::{HeaderValue, Uri};

#[derive(Clone, Debug)]
pub struct Config {
    pub database_url: String,
    pub bind: SocketAddr,
    pub artifact_root: PathBuf,
    pub cors_origins: Vec<HeaderValue>,
    pub job_capacity: i64,
    pub job_concurrency: i64,
    pub migrate_on_start: bool,
}

fn setting(name: &str, default: &str) -> String {
    env::var(name).unwrap_or_else(|_| default.into())
}

fn parse<T: FromStr>(name: &str, default: &str) -> Result<T, String> {
    setting(name, default)
        .parse()
        .map_err(|_| format!("Invalid {name}"))
}

impl Config {
    pub fn from_env() -> Result<Self, String> {
        let database_url =
            env::var("DATABASE_URL").map_err(|_| "DATABASE_URL is required".to_string())?;
        let bind = parse("API_BIND", "127.0.0.1:8080")?;
        let job_capacity: i64 = parse("JOB_CAPACITY", "64")?;
        let job_concurrency: i64 = parse("JOB_CONCURRENCY", "2")?;
        if !(1..=10_000).contains(&job_capacity)
            || !(1..=64).contains(&job_concurrency)
            || job_concurrency > job_capacity
        {
            return Err("Invalid job capacity or concurrency".into());
        }
        let origins = setting(
            "CORS_ORIGINS",
            "http://localhost:3000,http://127.0.0.1:3000",
        );
        let mut cors_origins = Vec::new();
        for origin in origins.split(',').map(str::trim).filter(|v| !v.is_empty()) {
            let uri: Uri = origin
                .parse()
                .map_err(|_| "Invalid CORS origin".to_string())?;
            if !matches!(uri.scheme_str(), Some("http" | "https"))
                || uri.authority().is_none()
                || uri.path() != "/"
                || uri.query().is_some()
                || origin.ends_with('/')
            {
                return Err("CORS origins must be HTTP origins without a path".into());
            }
            cors_origins.push(
                HeaderValue::from_str(origin).map_err(|_| "Invalid CORS origin".to_string())?,
            );
        }
        Ok(Self {
            database_url,
            bind,
            cors_origins,
            job_capacity,
            job_concurrency,
            artifact_root: PathBuf::from(setting("ARTIFACT_ROOT", "artifacts")),
            migrate_on_start: parse("MIGRATE_ON_START", "true")?,
        })
    }
}
