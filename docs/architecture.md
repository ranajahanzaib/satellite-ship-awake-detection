# System architecture

WAKEFIELD runs locally as a web workspace, a research API, and a set of
data-processing commands. The original dataset and generated artifacts stay
outside Git.

## Components

| Component | Responsibility |
| --- | --- |
| `apps/web` | Next.js workspace, local scene and dataset-status routes, SAR viewer, and geometry lab |
| `apps/api` | Rust HTTP API for the research catalog, evaluation records, and persistent jobs |
| `crates/wake-geometry` | Geometry measurements and coordinate utilities, also exposed through Python bindings |
| `python/wakefield.py` | Download, checksum verification, safe extraction, and inventory |
| `python/workflow.py` | Tile aligned raster inputs, split by acquisition, train binary baselines, infer, evaluate, and import metrics |
| `python/metrics.py` | Segmentation and angular metrics with explicit evaluation conventions |
| PostgreSQL/PostGIS | Catalog, spatial records, job state, and evaluation persistence |

The web scene routes read extracted files from
`data/raw/UEIKAP_dataset_SAR`. The API runs separately and stores catalog
records in PostgreSQL. The workflow writes local files under
`artifacts/workflow` by default and sends evaluated metrics to the API only
when the import command is invoked. The catalog and web scene index are not
automatically synchronized.

## Data flow

1. The acquisition command verifies the selected release before extraction.
2. The inventory command records file counts and samples JSON schemas. Its
   filename candidates do not establish image-to-annotation relationships.
3. Supply a normalized manifest of verified, aligned image and binary-mask
   pairs. The workflow checks their grids and records source checksums.
4. Preprocessing writes tiled arrays and a manifest. Splitting assigns whole
   acquisitions to partitions and rejects identical source images across
   different acquisitions.
5. Training uses the training partition and records validation loss. Inference
   and evaluation use the held-out test partition.
6. Import posts measured aggregate metrics to a supplied research run.

See the [development and reproduction guide](development.md) for inputs and
commands, the [API guide](api.md) for endpoints, and the
[database guide](database.md) for service configuration.
