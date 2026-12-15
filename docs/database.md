# Local database and services

Docker Compose starts PostgreSQL 17 with PostGIS, applies SQLx migrations,
and starts the web interface. The database volume persists across restarts.
The current web interface reads its dataset files from disk. Database access
will be used by the backend when it is available.

## Start

Copy the example settings and start the services from the repository root.

```bash
cp .env.example .env
docker compose up --build -d
```

The web interface is available at http://localhost:3000. PostgreSQL listens on
localhost port 5432 by default. Change `WEB_PORT` and `POSTGRES_PORT` in
`.env` to use other ports. The example credentials are for local development.
Use a URL-safe password when changing the Compose settings, and update
`DATABASE_URL` to match for tools running on the host.

To make locally downloaded dataset files visible to the web container, use
the additional Compose file after the `data` directory exists.

```bash
docker compose -f docker-compose.yml -f docker-compose.data.yml up --build -d
```

The data mount is read only. The acquisition commands run on the host.

## Migrations

The `migrate` service waits for PostgreSQL to become ready and applies files
from `migrations/` using SQLx. SQLx records applied versions and checksums in
`_sqlx_migrations`. Add a new timestamped SQL file for each schema change.
Avoid editing migrations that have already been applied.

To apply new migrations after changing files, rebuild the migration image and
run it against the existing database.

```bash
docker compose build migrate
docker compose run --rm migrate
```

Alternatively, with SQLx CLI installed and the host `DATABASE_URL` in
`.env`, run `sqlx migrate run --source migrations` from the repository root.

## Schema

- `datasets`, `dataset_versions`, `source_files`, `acquisitions`,
  `sar_scenes`, and `image_chips` track source provenance and image extents.
- `artifact_manifests` records external file locations and checksums.
  `image_assets` links those files to scenes or chips.
- `annotations` and `annotation_instances` store labels and optional
  spatial or pixel geometries. `ais_references` and `reference_matches`
  record reference observations and their matches.
- `dataset_splits` and `split_memberships` assign acquisitions to
  partitions. An acquisition can belong to only one partition per split.
- `models`, `model_checkpoints`, `experiments`, `experiment_runs`,
  `predictions`, and `prediction_instances` track model runs and outputs.
- `wake_measurements`, `orientation_estimates`, and `association_results`
  record geometry and associations. `evaluation_metrics` and
  `evaluation_samples` record evaluation results.
- `processing_jobs` and `quality_flags` record work and quality findings.

Geospatial geometries use EPSG:4326. Pixel geometries use SRID 0 and must be
interpreted in their source image frame. Spatial indexes support queries on
footprints, instances, and reference positions. Large raster and checkpoint
files remain in artifact storage.

## Stop

```bash
docker compose down
```

This stops the services and retains the database volume. Removing the named
volume deletes the local database.
