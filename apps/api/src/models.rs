use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqlx::FromRow;
use utoipa::ToSchema;
use uuid::Uuid;

pub fn empty_object() -> Value {
    serde_json::json!({})
}

macro_rules! resource {
    ($name:ident { $($field:ident: $ty:ty),* $(,)? }) => {
        #[derive(Debug, Clone, Serialize, FromRow, ToSchema)]
        pub struct $name { $(pub $field: $ty),* }
    };
}

resource!(Dataset {
    id: Uuid, name: String, description: Option<String>, license: Option<String>,
    source_url: Option<String>, created_at: DateTime<Utc>
});
resource!(DatasetVersion {
    id: Uuid, dataset_id: Uuid, version: String, doi: Option<String>,
    release_url: Option<String>, metadata: Value, created_at: DateTime<Utc>
});
resource!(Acquisition {
    id: Uuid, dataset_version_id: Uuid, acquisition_key: String, platform: Option<String>,
    sensor: Option<String>, acquired_at: Option<DateTime<Utc>>, metadata: Value
});
resource!(Scene {
    id: Uuid, dataset_version_id: Uuid, acquisition_id: Uuid, source_file_id: Option<Uuid>,
    scene_key: String, width: Option<i32>, height: Option<i32>, crs: Option<String>,
    affine_transform: Option<Vec<f64>>, footprint: Option<Value>, metadata: Value
});
resource!(Chip {
    id: Uuid, scene_id: Uuid, chip_key: String, column_offset: i32, row_offset: i32,
    width: i32, height: i32, footprint: Option<Value>, metadata: Value
});
resource!(Model {
    id: Uuid, name: String, version: String, architecture: String,
    configuration: Value, created_at: DateTime<Utc>
});
resource!(Experiment {
    id: Uuid, model_id: Uuid, split_id: Uuid, name: String,
    configuration: Value, created_at: DateTime<Utc>
});
resource!(ExperimentRun {
    id: Uuid, experiment_id: Uuid, model_id: Uuid, checkpoint_id: Option<Uuid>,
    status: String, seed: Option<i64>, configuration: Value,
    started_at: Option<DateTime<Utc>>, finished_at: Option<DateTime<Utc>>
});
resource!(EvaluationMetric {
    id: Uuid, run_id: Uuid, metric_name: String, scope: Value, value: Option<f64>,
    sample_count: i64, uncertainty: Value, created_at: DateTime<Utc>
});
resource!(EvaluationSample {
    id: Uuid, metric_id: Uuid, prediction_instance_id: Option<Uuid>,
    reference_match_id: Option<Uuid>, sample_key: String, values_json: Value
});
resource!(Job {
    id: Uuid, job_kind: String, status: String, parameters: Value, result: Option<Value>,
    error_message: Option<String>, created_at: DateTime<Utc>,
    started_at: Option<DateTime<Utc>>, finished_at: Option<DateTime<Utc>>
});

#[derive(Debug, Serialize, ToSchema)]
pub struct Page<T> {
    pub items: Vec<T>,
    pub limit: i64,
    pub offset: i64,
    pub has_more: bool,
}

macro_rules! input {
    ($name:ident { $($field:ident: $ty:ty),* $(,)? } $(defaults { $($default:ident: $default_ty:ty),* $(,)? })?) => {
        #[derive(Debug, Deserialize, ToSchema)]
        #[serde(deny_unknown_fields)]
        pub struct $name {
            $(pub $field: $ty,)*
            $($(#[serde(default = "empty_object")] pub $default: $default_ty,)*)?
        }
    };
}

input!(CreateDataset {
    name: String, description: Option<String>, license: Option<String>, source_url: Option<String>
});
input!(CreateVersion {
    dataset_id: Uuid, version: String, doi: Option<String>, release_url: Option<String>
} defaults { metadata: Value });
input!(CreateAcquisition {
    dataset_version_id: Uuid, acquisition_key: String, platform: Option<String>,
    sensor: Option<String>, acquired_at: Option<DateTime<Utc>>
} defaults { metadata: Value });
input!(CreateScene {
    dataset_version_id: Uuid, acquisition_id: Uuid, source_file_id: Option<Uuid>,
    scene_key: String, width: Option<i32>, height: Option<i32>, crs: Option<String>,
    affine_transform: Option<Vec<f64>>, footprint: Option<Value>
} defaults { metadata: Value });
input!(CreateChip {
    scene_id: Uuid, chip_key: String, column_offset: i32, row_offset: i32,
    width: i32, height: i32, footprint: Option<Value>
} defaults { metadata: Value });
input!(CreateModel {
    name: String, version: String, architecture: String
} defaults { configuration: Value });
input!(CreateExperiment {
    model_id: Uuid, split_id: Uuid, name: String
} defaults { configuration: Value });
input!(CreateRun {
    experiment_id: Uuid, model_id: Uuid, checkpoint_id: Option<Uuid>, seed: Option<i64>
} defaults { configuration: Value });
input!(CreateMetric {
    run_id: Uuid, metric_name: String, value: Option<f64>, sample_count: i64
} defaults { scope: Value, uncertainty: Value });
resource!(DatasetSplit {
    id: Uuid, dataset_version_id: Uuid, name: String, strategy: String,
    seed: Option<i64>, parameters: Value, created_at: DateTime<Utc>
});
input!(CreateSplit {
    dataset_version_id: Uuid, name: String, strategy: String, seed: Option<i64>
} defaults { parameters: Value });

input!(CreateSample {
    metric_id: Uuid, prediction_instance_id: Option<Uuid>, reference_match_id: Option<Uuid>,
    sample_key: String
} defaults { values_json: Value });

resource!(ArtifactManifest {
    id: Uuid, uri: String, kind: String, media_type: Option<String>, size_bytes: Option<i64>,
    sha256: Option<String>, metadata: Value, created_at: DateTime<Utc>
});
resource!(SourceFile {
    id: Uuid, dataset_version_id: Uuid, relative_path: String, media_type: Option<String>,
    size_bytes: Option<i64>, sha256: Option<String>, metadata: Value
});
resource!(ModelCheckpoint {
    id: Uuid, model_id: Uuid, artifact_manifest_id: Uuid, step: Option<i64>,
    metadata: Value, created_at: DateTime<Utc>
});
resource!(SplitMembership {
    split_id: Uuid,
    dataset_version_id: Uuid,
    acquisition_id: Uuid,
    partition: String
});
input!(CreateArtifact {
    uri: String, kind: String, media_type: Option<String>, size_bytes: Option<i64>, sha256: Option<String>
} defaults { metadata: Value });
input!(CreateSourceFile {
    dataset_version_id: Uuid, relative_path: String, media_type: Option<String>,
    size_bytes: Option<i64>, sha256: Option<String>
} defaults { metadata: Value });
input!(CreateCheckpoint {
    model_id: Uuid, artifact_manifest_id: Uuid, step: Option<i64>
} defaults { metadata: Value });
input!(CreateMembership {
    split_id: Uuid,
    dataset_version_id: Uuid,
    acquisition_id: Uuid,
    partition: String
});
input!(UpdateRunStatus { status: String });
