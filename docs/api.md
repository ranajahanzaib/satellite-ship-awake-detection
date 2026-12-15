# Research API

The Rust service in `apps/api` exposes the research catalog and job queue.
Start it with the [Compose services](database.md), or run
`cargo run --locked -p wakefield-api` with `DATABASE_URL` set in `.env`.
The service applies migrations on startup by default. Set
`MIGRATE_ON_START=false` when migrations are managed separately.

## Endpoints

The OpenAPI document is available at `/openapi.json`. It includes request and
response schemas and query parameters. `/health` reports process health.
`/ready` checks the database connection.

Each collection below supports GET and POST. Append a UUID to retrieve a
single record.

| Collection | Filters |
| --- | --- |
| `/api/v1/datasets` | `q` |
| `/api/v1/dataset-versions` | `dataset_id`, `q` |
| `/api/v1/acquisitions` | `dataset_version_id`, `q` |
| `/api/v1/scenes` | `dataset_version_id`, `acquisition_id`, `q` |
| `/api/v1/chips` | `scene_id`, `q` |
| `/api/v1/models` | `architecture`, `q` |
| `/api/v1/splits` | `dataset_version_id`, `q` |
| `/api/v1/experiments` | `model_id`, `split_id`, `q` |
| `/api/v1/runs` | `experiment_id`, `status`, `q` |
| `/api/v1/evaluation` | `run_id`, `q` |
| `/api/v1/evaluation-samples` | `metric_id`, `q` |
| `/api/v1/artifacts` | `kind`, `q` |
| `/api/v1/source-files` | `dataset_version_id`, `q` |
| `/api/v1/checkpoints` | `model_id`, `q` |

Collections accept `limit` from 1 to 100 and a nonnegative `offset`.
The default limit is 50. The response contains `items`, `limit`, `offset`,
and `has_more`. The `q` parameter searches the resource name or key as a
case insensitive substring. Other filters use equality.

`POST /api/v1/split-memberships` assigns an acquisition to a split.
`PATCH /api/v1/runs/{id}/status` changes a run from pending to running or
cancelled, or from running to completed, failed, or cancelled.

Create datasets, versions, acquisitions, splits, models, experiments, and runs
in dependency order using the corresponding collection endpoints. The
workflow's `import-results` command posts aggregate metrics to
`/api/v1/evaluation` for an existing run. Its scope records the partition,
model and split checksums, and the pixel sample unit. See the
[development guide](development.md) for workflow inputs and commands.

## Create requests

POST bodies are JSON objects. UUID fields refer to records returned by earlier
requests. Optional metadata, configuration, parameters, scope, and uncertainty
fields must be objects when supplied. The OpenAPI document lists all fields.

| Collection | Required fields |
| --- | --- |
| `datasets` | `name` |
| `dataset-versions` | `dataset_id`, `version` |
| `acquisitions` | `dataset_version_id`, `acquisition_key` |
| `scenes` | `dataset_version_id`, `acquisition_id`, `scene_key` |
| `chips` | `scene_id`, `chip_key`, `column_offset`, `row_offset`, `width`, `height` |
| `splits` | `dataset_version_id`, `name`, `strategy` |
| `models` | `name`, `version`, `architecture` |
| `experiments` | `model_id`, `split_id`, `name` |
| `runs` | `experiment_id`, `model_id` |
| `evaluation` | `run_id`, `metric_name`, `sample_count` |
| `evaluation-samples` | `metric_id`, `sample_key` |
| `artifacts` | `uri`, `kind` |
| `source-files` | `dataset_version_id`, `relative_path` |
| `checkpoints` | `model_id`, `artifact_manifest_id` |

For example, create a dataset with:

```bash
curl -X POST http://localhost:8080/api/v1/datasets \
  -H 'Content-Type: application/json' \
  -d '{"name":"Local study","description":"Locally verified inputs"}'
```

Use the returned `id` as `dataset_id` when creating a version. A split
membership body contains `split_id`, `dataset_version_id`, `acquisition_id`,
and `partition`. A run starts in `pending`; update its status as the
experiment progresses.

Scene and chip footprints accept GeoJSON Polygon or MultiPolygon objects in
longitude and latitude coordinates. Affine coefficients use the order
`[a,b,c,d,e,f]` for `x=a*column+b*row+c` and `y=d*column+e*row+f`.
Metadata and configuration fields accept JSON objects.

## Jobs

`POST /api/v1/jobs` accepts one of these bodies.

```json
{"kind":"artifact_sha256","path":"runs/experiment/checkpoint.bin"}
```

```json
{"kind":"verify_artifact","artifact_id":"00000000-0000-0000-0000-000000000001"}
```

The first job calculates a file checksum. The second compares a file with the
SHA-256 recorded in its artifact manifest. Paths must be relative to
`ARTIFACT_ROOT`. The service rejects paths that escape that directory.

The response is HTTP 202 with the job record. Retrieve it at
`GET /api/v1/jobs/{id}`. Use `POST /api/v1/jobs/{id}/cancel` to cancel a
queued or running job. Finished jobs cannot be cancelled.

`GET /api/v1/jobs/{id}/events` streams persisted status events using Server
Sent Events. Each event has an ID. Send `Last-Event-ID` on reconnect to
resume after that event. The stream closes after a terminal status.

The queue stores jobs and events in PostgreSQL. Capacity includes queued and
running jobs. Workers share the concurrency limit across service instances.
A worker renews its lease while processing a job. An expired lease marks
the job failed. Graceful shutdown returns active work to the queue.

## Configuration

- `DATABASE_URL` is the PostgreSQL connection string.
- `API_BIND` defaults to `127.0.0.1:8080`.
- `ARTIFACT_ROOT` defaults to `artifacts` in the working directory.
- `CORS_ORIGINS` is a comma separated list of allowed HTTP origins.
- `JOB_CAPACITY` defaults to 64 and `JOB_CONCURRENCY` to 2.
  Use the same values on every instance sharing the database.
- `RUST_LOG` controls structured log filtering.

Compose exposes the API on localhost port 8080 by default. It stores artifacts
in the `artifact_data` volume. The service is intended for a trusted local
research environment. Add authentication and access controls before exposing it
to an untrusted network.

## Errors

Errors use an `error` object with a machine readable `code` and a
`message`. Invalid input returns HTTP 400, missing resources return 404,
conflicting changes return 409, and a full queue returns 503.
