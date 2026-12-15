# Project status and limitations

WAKEFIELD is an early-stage research software project. It provides a scientific
interface foundation and initial data, geometry, and evaluation utilities. It
does not yet provide a complete ship-wake analysis pipeline or validated model.

## Available now

- A responsive research interface with dataset acquisition status and
  methodology views, plus a local pixel-space viewer for extracted PNG, JPEG,
  WebP scene chips, and GeoTIFF first-band rendering with available CRS and
  pixel-spacing metadata.
- A resumable Zenodo downloader for the UEIKAP SAR archive and its dataset
  README, with published checksum verification.
- Safe ZIP extraction and a standard-library inventory utility that samples
  JSON annotation schemas without claiming unverified relationships.
- Rust primitives for binary connected components, affine coordinate mapping,
  principal axes, polygonization, skeleton paths, minimum-area rectangles,
  robust line fitting, and circular bootstrap intervals. PyO3 bindings expose
  these operations. See the [geometry guide](wake-geometry.md).
- Python utilities for binary-mask metrics, boundary F1, axial and directed
  angular evaluation, and acquisition-group bootstrap intervals.
- A CPU binary raster workflow for supplied aligned masks, including
  acquisition splits, threshold and logistic baselines, held-out evaluation,
  and API metric import. See the [development guide](development.md).
- PostgreSQL and PostGIS infrastructure with SQLx migrations and a local
  Compose setup for the database, migration runner, API, and web interface.
- A typed research API with catalog and evaluation routes, OpenAPI, and a
  persistent job queue with cancellation and event streams.
- Local commands for setup, development, linting, builds, and tests.

## Not available yet

- Audited scene imagery, raster properties, annotation and AIS schemas, or
  verified relationships among source files.
- Automatic UEIKAP annotation normalization or validated model benchmark results.
- Ship-to-wake association, AIS matching, or automatic catalog ingestion.
- A map baselayer, georeferenced annotation overlays, and image-linked
  measurement or error analysis.

The dataset is retrieved separately and is not included in the repository. Run
the acquisition, extraction, and audit commands in the root README to inspect a
local copy. Until those steps produce measured evidence, the interface marks
imagery and dataset-specific measurements as unavailable. Evaluation against
the supplied UEIKAP AIS references must be described as reference agreement;
those records were used in labeling and validation.
