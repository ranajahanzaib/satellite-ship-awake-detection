CREATE TABLE datasets (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name text NOT NULL UNIQUE,
    description text,
    license text,
    source_url text,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE dataset_versions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    dataset_id uuid NOT NULL REFERENCES datasets(id),
    version text NOT NULL,
    doi text,
    release_url text,
    metadata jsonb NOT NULL DEFAULT '{}',
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (dataset_id, version)
);

CREATE TABLE source_files (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    dataset_version_id uuid NOT NULL REFERENCES dataset_versions(id),
    relative_path text NOT NULL CHECK (relative_path <> ''),
    media_type text,
    size_bytes bigint CHECK (size_bytes >= 0),
    sha256 text CHECK (sha256 ~ '^[0-9a-f]{64}$'),
    metadata jsonb NOT NULL DEFAULT '{}',
    UNIQUE (dataset_version_id, relative_path),
    UNIQUE (id, dataset_version_id)
);

CREATE TABLE artifact_manifests (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    uri text NOT NULL UNIQUE CHECK (uri <> ''),
    kind text NOT NULL,
    media_type text,
    size_bytes bigint CHECK (size_bytes >= 0),
    sha256 text CHECK (sha256 ~ '^[0-9a-f]{64}$'),
    metadata jsonb NOT NULL DEFAULT '{}',
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE acquisitions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    dataset_version_id uuid NOT NULL REFERENCES dataset_versions(id),
    acquisition_key text NOT NULL,
    platform text,
    sensor text,
    acquired_at timestamptz,
    metadata jsonb NOT NULL DEFAULT '{}',
    UNIQUE (dataset_version_id, acquisition_key),
    UNIQUE (id, dataset_version_id)
);

CREATE TABLE sar_scenes (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    dataset_version_id uuid NOT NULL REFERENCES dataset_versions(id),
    acquisition_id uuid NOT NULL,
    source_file_id uuid,
    scene_key text NOT NULL,
    width integer CHECK (width > 0),
    height integer CHECK (height > 0),
    crs text,
    affine_transform double precision[],
    footprint geometry(Geometry, 4326),
    metadata jsonb NOT NULL DEFAULT '{}',
    FOREIGN KEY (acquisition_id, dataset_version_id)
        REFERENCES acquisitions(id, dataset_version_id),
    FOREIGN KEY (source_file_id, dataset_version_id)
        REFERENCES source_files(id, dataset_version_id),
    CHECK (affine_transform IS NULL OR
        (array_ndims(affine_transform) = 1 AND cardinality(affine_transform) = 6
         AND array_position(affine_transform, NULL) IS NULL)),
    CHECK (footprint IS NULL OR
        (GeometryType(footprint) IN ('POLYGON', 'MULTIPOLYGON')
         AND NOT ST_IsEmpty(footprint) AND ST_IsValid(footprint))),
    UNIQUE (acquisition_id, scene_key)
);

CREATE TABLE image_chips (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    scene_id uuid NOT NULL REFERENCES sar_scenes(id),
    chip_key text NOT NULL,
    column_offset integer NOT NULL CHECK (column_offset >= 0),
    row_offset integer NOT NULL CHECK (row_offset >= 0),
    width integer NOT NULL CHECK (width > 0),
    height integer NOT NULL CHECK (height > 0),
    footprint geometry(Geometry, 4326),
    metadata jsonb NOT NULL DEFAULT '{}',
    CHECK (footprint IS NULL OR
        (GeometryType(footprint) IN ('POLYGON', 'MULTIPOLYGON')
         AND NOT ST_IsEmpty(footprint) AND ST_IsValid(footprint))),
    UNIQUE (scene_id, chip_key)
);

CREATE TABLE image_assets (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    scene_id uuid REFERENCES sar_scenes(id),
    chip_id uuid REFERENCES image_chips(id),
    artifact_manifest_id uuid NOT NULL REFERENCES artifact_manifests(id),
    asset_kind text NOT NULL,
    band_index integer CHECK (band_index > 0),
    metadata jsonb NOT NULL DEFAULT '{}',
    CHECK (num_nonnulls(scene_id, chip_id) = 1)
);

CREATE TABLE annotations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    scene_id uuid REFERENCES sar_scenes(id),
    chip_id uuid REFERENCES image_chips(id),
    source_file_id uuid REFERENCES source_files(id),
    annotation_kind text NOT NULL,
    revision text NOT NULL,
    metadata jsonb NOT NULL DEFAULT '{}',
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (num_nonnulls(scene_id, chip_id) = 1)
);

CREATE TABLE annotation_instances (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    annotation_id uuid NOT NULL REFERENCES annotations(id),
    instance_key text NOT NULL,
    class_name text NOT NULL,
    geom geometry(Geometry, 4326),
    pixel_geom geometry(Geometry, 0),
    mask_asset_id uuid REFERENCES image_assets(id),
    attributes jsonb NOT NULL DEFAULT '{}',
    CHECK (num_nonnulls(geom, pixel_geom, mask_asset_id) >= 1),
    CHECK (geom IS NULL OR (NOT ST_IsEmpty(geom) AND ST_IsValid(geom))),
    CHECK (pixel_geom IS NULL OR (NOT ST_IsEmpty(pixel_geom) AND ST_IsValid(pixel_geom))),
    UNIQUE (annotation_id, instance_key)
);

CREATE TABLE ais_references (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    dataset_version_id uuid NOT NULL REFERENCES dataset_versions(id),
    source_file_id uuid,
    reference_key text NOT NULL,
    vessel_identifier text,
    observed_at timestamptz,
    position geometry(Point, 4326),
    heading_deg double precision CHECK (heading_deg >= 0 AND heading_deg < 360),
    course_deg double precision CHECK (course_deg >= 0 AND course_deg < 360),
    speed_knots double precision CHECK (speed_knots >= 0),
    metadata jsonb NOT NULL DEFAULT '{}',
    FOREIGN KEY (source_file_id, dataset_version_id)
        REFERENCES source_files(id, dataset_version_id),
    CHECK (position IS NULL OR (NOT ST_IsEmpty(position) AND ST_IsValid(position)
        AND ST_X(position) BETWEEN -180 AND 180 AND ST_Y(position) BETWEEN -90 AND 90)),
    UNIQUE (dataset_version_id, reference_key)
);

CREATE TABLE reference_matches (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    annotation_instance_id uuid NOT NULL REFERENCES annotation_instances(id),
    ais_reference_id uuid NOT NULL REFERENCES ais_references(id),
    method text NOT NULL,
    distance_m double precision CHECK (distance_m >= 0),
    time_difference_seconds double precision CHECK (time_difference_seconds >= 0),
    metadata jsonb NOT NULL DEFAULT '{}',
    UNIQUE (annotation_instance_id, ais_reference_id, method)
);

CREATE TABLE dataset_splits (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    dataset_version_id uuid NOT NULL REFERENCES dataset_versions(id),
    name text NOT NULL,
    strategy text NOT NULL,
    seed bigint,
    parameters jsonb NOT NULL DEFAULT '{}',
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (dataset_version_id, name),
    UNIQUE (id, dataset_version_id)
);

CREATE TABLE split_memberships (
    split_id uuid NOT NULL,
    dataset_version_id uuid NOT NULL,
    acquisition_id uuid NOT NULL,
    partition text NOT NULL CHECK (partition IN ('train', 'validation', 'test', 'holdout')),
    PRIMARY KEY (split_id, acquisition_id),
    FOREIGN KEY (split_id, dataset_version_id)
        REFERENCES dataset_splits(id, dataset_version_id),
    FOREIGN KEY (acquisition_id, dataset_version_id)
        REFERENCES acquisitions(id, dataset_version_id)
);

CREATE TABLE models (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name text NOT NULL,
    version text NOT NULL,
    architecture text NOT NULL,
    configuration jsonb NOT NULL DEFAULT '{}',
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (name, version)
);

CREATE TABLE model_checkpoints (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    model_id uuid NOT NULL REFERENCES models(id),
    artifact_manifest_id uuid NOT NULL REFERENCES artifact_manifests(id),
    step bigint CHECK (step >= 0),
    metadata jsonb NOT NULL DEFAULT '{}',
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (model_id, artifact_manifest_id),
    UNIQUE (id, model_id)
);

CREATE TABLE experiments (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    model_id uuid NOT NULL REFERENCES models(id),
    split_id uuid NOT NULL REFERENCES dataset_splits(id),
    name text NOT NULL,
    configuration jsonb NOT NULL DEFAULT '{}',
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (id, model_id)
);

CREATE TABLE experiment_runs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    experiment_id uuid NOT NULL,
    model_id uuid NOT NULL,
    checkpoint_id uuid,
    status text NOT NULL CHECK (status IN ('pending', 'running', 'completed', 'failed', 'cancelled')),
    seed bigint,
    configuration jsonb NOT NULL DEFAULT '{}',
    started_at timestamptz,
    finished_at timestamptz,
    FOREIGN KEY (experiment_id, model_id) REFERENCES experiments(id, model_id),
    FOREIGN KEY (checkpoint_id, model_id) REFERENCES model_checkpoints(id, model_id),
    CHECK (finished_at IS NULL OR (started_at IS NOT NULL AND finished_at >= started_at))
);

CREATE TABLE predictions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    run_id uuid NOT NULL REFERENCES experiment_runs(id),
    chip_id uuid NOT NULL REFERENCES image_chips(id),
    artifact_manifest_id uuid REFERENCES artifact_manifests(id),
    metadata jsonb NOT NULL DEFAULT '{}',
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (run_id, chip_id)
);

CREATE TABLE prediction_instances (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    prediction_id uuid NOT NULL REFERENCES predictions(id),
    instance_key text NOT NULL,
    class_name text NOT NULL,
    score double precision CHECK (score >= 0 AND score <= 1),
    geom geometry(Geometry, 4326),
    pixel_geom geometry(Geometry, 0),
    mask_asset_id uuid REFERENCES image_assets(id),
    attributes jsonb NOT NULL DEFAULT '{}',
    CHECK (num_nonnulls(geom, pixel_geom, mask_asset_id) >= 1),
    CHECK (geom IS NULL OR (NOT ST_IsEmpty(geom) AND ST_IsValid(geom))),
    CHECK (pixel_geom IS NULL OR (NOT ST_IsEmpty(pixel_geom) AND ST_IsValid(pixel_geom))),
    UNIQUE (prediction_id, instance_key)
);

CREATE TABLE wake_measurements (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    annotation_instance_id uuid REFERENCES annotation_instances(id),
    prediction_instance_id uuid REFERENCES prediction_instances(id),
    method text NOT NULL,
    measurements jsonb NOT NULL DEFAULT '{}',
    uncertainty jsonb NOT NULL DEFAULT '{}',
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (num_nonnulls(annotation_instance_id, prediction_instance_id) = 1)
);

CREATE TABLE orientation_estimates (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    wake_measurement_id uuid NOT NULL REFERENCES wake_measurements(id),
    method text NOT NULL,
    angle_deg double precision,
    directed boolean NOT NULL DEFAULT false,
    coordinate_frame text NOT NULL,
    confidence double precision CHECK (confidence >= 0 AND confidence <= 1),
    uncertainty jsonb NOT NULL DEFAULT '{}',
    CHECK (angle_deg IS NULL OR
        (angle_deg >= 0 AND angle_deg < CASE WHEN directed THEN 360 ELSE 180 END))
);

CREATE TABLE association_results (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    wake_measurement_id uuid NOT NULL REFERENCES wake_measurements(id),
    ship_annotation_instance_id uuid REFERENCES annotation_instances(id),
    ship_prediction_instance_id uuid REFERENCES prediction_instances(id),
    method text NOT NULL,
    score double precision CHECK (score >= 0 AND score <= 1),
    metadata jsonb NOT NULL DEFAULT '{}',
    CHECK (num_nonnulls(ship_annotation_instance_id, ship_prediction_instance_id) = 1)
);

CREATE TABLE evaluation_metrics (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    run_id uuid NOT NULL REFERENCES experiment_runs(id),
    metric_name text NOT NULL,
    scope jsonb NOT NULL DEFAULT '{}',
    value double precision,
    sample_count bigint NOT NULL CHECK (sample_count >= 0),
    uncertainty jsonb NOT NULL DEFAULT '{}',
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE evaluation_samples (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    metric_id uuid NOT NULL REFERENCES evaluation_metrics(id),
    prediction_instance_id uuid REFERENCES prediction_instances(id),
    reference_match_id uuid REFERENCES reference_matches(id),
    sample_key text NOT NULL,
    values_json jsonb NOT NULL DEFAULT '{}',
    UNIQUE (metric_id, sample_key)
);

CREATE TABLE processing_jobs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    job_kind text NOT NULL,
    status text NOT NULL CHECK (status IN ('queued', 'running', 'completed', 'failed', 'cancelled')),
    parameters jsonb NOT NULL DEFAULT '{}',
    result jsonb,
    error_message text,
    created_at timestamptz NOT NULL DEFAULT now(),
    started_at timestamptz,
    finished_at timestamptz,
    CHECK (finished_at IS NULL OR finished_at >= created_at),
    CHECK (started_at IS NULL OR started_at >= created_at),
    CHECK (finished_at IS NULL OR started_at IS NULL OR finished_at >= started_at)
);

CREATE TABLE quality_flags (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    scene_id uuid REFERENCES sar_scenes(id),
    chip_id uuid REFERENCES image_chips(id),
    annotation_instance_id uuid REFERENCES annotation_instances(id),
    prediction_instance_id uuid REFERENCES prediction_instances(id),
    wake_measurement_id uuid REFERENCES wake_measurements(id),
    job_id uuid REFERENCES processing_jobs(id),
    flag_code text NOT NULL,
    details jsonb NOT NULL DEFAULT '{}',
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (num_nonnulls(scene_id, chip_id, annotation_instance_id,
        prediction_instance_id, wake_measurement_id, job_id) = 1)
);

CREATE INDEX sar_scenes_acquisition_idx ON sar_scenes(acquisition_id);
CREATE INDEX sar_scenes_source_file_idx ON sar_scenes(source_file_id);
CREATE INDEX sar_scenes_footprint_gist ON sar_scenes USING gist(footprint) WHERE footprint IS NOT NULL;
CREATE INDEX image_chips_footprint_gist ON image_chips USING gist(footprint) WHERE footprint IS NOT NULL;
CREATE INDEX image_assets_scene_idx ON image_assets(scene_id);
CREATE INDEX image_assets_chip_idx ON image_assets(chip_id);
CREATE INDEX image_assets_manifest_idx ON image_assets(artifact_manifest_id);
CREATE INDEX annotations_scene_idx ON annotations(scene_id);
CREATE INDEX annotations_chip_idx ON annotations(chip_id);
CREATE INDEX annotations_source_file_idx ON annotations(source_file_id);
CREATE INDEX annotation_instances_geom_gist ON annotation_instances USING gist(geom) WHERE geom IS NOT NULL;
CREATE INDEX annotation_instances_pixel_geom_gist ON annotation_instances USING gist(pixel_geom) WHERE pixel_geom IS NOT NULL;
CREATE INDEX annotation_instances_mask_idx ON annotation_instances(mask_asset_id);
CREATE INDEX ais_references_position_gist ON ais_references USING gist(position) WHERE position IS NOT NULL;
CREATE INDEX ais_references_time_idx ON ais_references(dataset_version_id, observed_at);
CREATE INDEX ais_references_source_file_idx ON ais_references(source_file_id);
CREATE INDEX reference_matches_ais_idx ON reference_matches(ais_reference_id);
CREATE INDEX split_memberships_acquisition_idx ON split_memberships(acquisition_id, dataset_version_id);
CREATE INDEX model_checkpoints_manifest_idx ON model_checkpoints(artifact_manifest_id);
CREATE INDEX experiments_split_idx ON experiments(split_id);
CREATE INDEX experiments_model_idx ON experiments(model_id);
CREATE INDEX experiment_runs_experiment_idx ON experiment_runs(experiment_id, model_id);
CREATE INDEX experiment_runs_checkpoint_idx ON experiment_runs(checkpoint_id, model_id);
CREATE INDEX predictions_chip_idx ON predictions(chip_id);
CREATE INDEX predictions_manifest_idx ON predictions(artifact_manifest_id);
CREATE INDEX prediction_instances_geom_gist ON prediction_instances USING gist(geom) WHERE geom IS NOT NULL;
CREATE INDEX prediction_instances_pixel_geom_gist ON prediction_instances USING gist(pixel_geom) WHERE pixel_geom IS NOT NULL;
CREATE INDEX prediction_instances_mask_idx ON prediction_instances(mask_asset_id);
CREATE INDEX wake_measurements_annotation_idx ON wake_measurements(annotation_instance_id);
CREATE INDEX wake_measurements_prediction_idx ON wake_measurements(prediction_instance_id);
CREATE INDEX orientation_estimates_measurement_idx ON orientation_estimates(wake_measurement_id);
CREATE INDEX association_results_measurement_idx ON association_results(wake_measurement_id);
CREATE INDEX association_results_annotation_idx ON association_results(ship_annotation_instance_id);
CREATE INDEX association_results_prediction_idx ON association_results(ship_prediction_instance_id);
CREATE INDEX evaluation_metrics_run_idx ON evaluation_metrics(run_id);
CREATE INDEX evaluation_samples_prediction_idx ON evaluation_samples(prediction_instance_id);
CREATE INDEX evaluation_samples_reference_idx ON evaluation_samples(reference_match_id);
CREATE INDEX processing_jobs_status_created_idx ON processing_jobs(status, created_at);
CREATE INDEX quality_flags_scene_idx ON quality_flags(scene_id) WHERE scene_id IS NOT NULL;
CREATE INDEX quality_flags_chip_idx ON quality_flags(chip_id) WHERE chip_id IS NOT NULL;
CREATE INDEX quality_flags_annotation_idx ON quality_flags(annotation_instance_id) WHERE annotation_instance_id IS NOT NULL;
CREATE INDEX quality_flags_prediction_idx ON quality_flags(prediction_instance_id) WHERE prediction_instance_id IS NOT NULL;
CREATE INDEX quality_flags_measurement_idx ON quality_flags(wake_measurement_id) WHERE wake_measurement_id IS NOT NULL;
CREATE INDEX quality_flags_job_idx ON quality_flags(job_id) WHERE job_id IS NOT NULL;
