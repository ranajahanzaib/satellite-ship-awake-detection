# WAKEFIELD

**Reading motion through the ocean’s surface.**

WAKEFIELD is a local research workspace for inspecting Sentinel-1 ship-wake
annotations and studying the limits of inferring vessel motion from wake
geometry. It keeps the scientific distinction between an undirected wake axis,
a directed wake, an inferred movement direction, AIS heading, and AIS course
over ground explicit. A wake mask alone may have 180° directional ambiguity.
UEIKAP AIS records are references with possible annotation dependence, not
independent external validation.

![WAKEFIELD SAR Research Observatory Overview](docs/screenshots/overview.png)

## Current implementation

- **Research Observatory Web UI (`apps/web`)**: A Next.js and React interface
  with a local pixel-space viewer for extracted PNG/JPEG/WebP scene chips,
  GeoTIFF first-band rendering, scene selection, zoom and contrast controls,
  workspace search (`⌘K`), and explicit unavailable/not-evaluated states. The
  viewer reports raster CRS and pixel spacing when present; map baselayers and
  georeferenced overlays are not implemented yet.
- **Live Dataset Status API (`/api/dataset/status`)**: Reads local archive
  bytes, checksum verification state, extraction state, and compact audit
  summaries without repeatedly loading the full inventory.
- **Dataset Explorer & Methodology Views**: Tracks UEIKAP release acquisition
  progress and documents axial vs. directed orientation, heading vs. COG, and
  the limits of the idealized Kelvin wake reference.
- **Zenodo Acquisition & Audit CLI (`python/wakefield.py`)**: A standard-library
  CLI (`download`, `extract`, `audit`) restricted to the SAR archive and dataset
  README. Resumes interrupted transfers, validates file sizes and published MD5
  checksums, records SHA-256 provenance, performs path-traversal-safe ZIP
  extraction, and samples JSON annotation schemas.
- **Scientific Metrics (`python/metrics.py`)**: Dependency-free binary
  segmentation metrics with configurable-tolerance boundary F1, directed/axial
  angular evaluation, acquisition-group bootstrap intervals, and explicit
  abstention/coverage reporting.
- **Binary raster workflow (`python/workflow.py`)**: Validates aligned
  image and mask pairs, splits by acquisition, trains threshold and logistic
  baselines, and evaluates held-out pixels. Inputs must be normalized from
  verified source annotations before running the workflow.
- **Rust Geometry Crate (`crates/wake-geometry`)**: Connected-component
  labeling, affine coordinate mapping, principal axes, polygonization,
  skeleton paths, minimum-area rectangles, robust line fitting, and circular
  bootstrap intervals. Python bindings are available through PyO3. See the
  [geometry guide](docs/wake-geometry.md). Connected components are not represented as
  instance-segmentation results.

Dataset-specific summaries remain blank until the downloaded release is
verified, extracted, and audited. This repository does not yet register
segmentation runs or report measured benchmark results. The original source
archive and extracted images remain outside Git.

## Screenshots

### Overview & Scene Workspace

![Overview workspace](docs/screenshots/overview.png)

### Dataset Explorer

Live acquisition progress, checksum status, processing readiness pipeline, and
inventory state backed by `/api/dataset/status`.

![Dataset Explorer view](docs/screenshots/dataset-explorer.png)

### Methodology

Measurement conventions for axial (`180°`) vs. directed (`360°`) error, AIS
reference interpretation, and Kelvin wake context.

![Methodology view](docs/screenshots/methodology.png)

## Requirements

- Node.js compatible with the installed Next.js release (Node 22 works).
- pnpm 10.6.3, Python 3.12 or 3.13 with uv, Rust stable, and `make`.
- Network access for Zenodo ingestion.
- About 1.6 GB for the archive, with additional space required for extraction.

## Start the application

```bash
make setup
make dev
```

Open `http://localhost:3000`. The interface reports that no scene is available
until the dataset has completed local ingestion; it never substitutes generated
imagery or synthetic measurements.

## Acquire and audit UEIKAP SAR

```bash
make download-data
make extract-data
make audit-data
```

You can also invoke the acquisition CLI directly:

```bash
python3 python/wakefield.py download
python3 python/wakefield.py extract
python3 python/wakefield.py audit
```

Only `UEIKAP_SAR.zip` and `README_UEIKAP.md` are fetched from
[Zenodo record 18391027](https://zenodo.org/records/18391027). The optical
archive is not selected. The local inventory is written to
`data/manifests/ueikap-sar.json`; see [the audit status](docs/dataset-audit.md).
Extraction checks every ZIP entry against absolute paths, parent traversal, and
symbolic links before writing it.

## Local database and services

Start PostgreSQL, run migrations, and launch the web interface with
`docker compose up --build -d`. See the [database guide](docs/database.md)
for configuration, dataset mounting, and migration commands.

## Research API

The Rust service provides the research catalog, evaluation routes, and a
persistent job queue. See the [API guide](docs/api.md) for endpoints and
configuration. Compose starts it on localhost port 8080.

## Python scientific environment

Install the locked CPU environment with `uv sync --locked --extra cpu`.
For CUDA setup, verification, and the Rust extension, see the
[Python environment guide](docs/python-environment.md).

## Development checks

```bash
make lint
make build
make test
```

Individual component checks:

```bash
pnpm --dir apps/web lint
pnpm --dir apps/web build
cargo fmt --all -- --check
cargo test --workspace
python3 -m unittest discover -s python/tests -v
```

The acquisition and inventory utility uses only the Python standard library.
See the [development and reproduction guide](docs/development.md) for the
command reference and normalized input requirements. The
[architecture guide](docs/architecture.md), [API guide](docs/api.md), and
[troubleshooting guide](docs/troubleshooting.md) describe the local services
and their limits. Source annotation conversion and AIS matching still require
verified source schemas. See [project status](docs/project-status.md) for
current research and software scope.

## Attribution

UEIKAP is a separate third-party dataset distributed under CC BY 4.0; its
license and attribution requirements apply to the dataset and derivatives, not
to this software license. The dataset is downloaded separately and is not
included in this repository. See [the dataset record](https://zenodo.org/records/18391027)
for its authors, citation, and license. Third-party dependencies retain their
respective licenses.

## Data citation

Mazzeo, A., Cristofano, A. C., Vavasori, P., Scarpa, G. M., Bonaldo, D.,
Vernengo, G., & Graziano, M. D. (2026). _UEIKAP_DATASET_ (Version 1.0).
[Zenodo](https://doi.org/10.5281/zenodo.18391027). Cite the dataset authors and
preserve attribution when using the data or derivatives. The related article,
“Automated wake detection from marine satellite imagery: lessons learned,
methods, and perspectives from the UEIKAP project,” is available at
[doi:10.1016/j.apor.2026.105245](https://doi.org/10.1016/j.apor.2026.105245).

## License & Custom Work

[![Hire me](https://img.shields.io/badge/Open%20to%20work-work%40withrana.com-brightgreen)](mailto:work@withrana.com) [![LinkedIn](https://img.shields.io/badge/LinkedIn-workwithrana-0A66C2?style=flat&logo=linkedin&logoColor=white)](https://www.linkedin.com/in/workwithrana)
[![Upwork](https://img.shields.io/badge/Upwork-Hire%20Me-14A800?style=flat&logo=upwork&logoColor=white)](https://www.upwork.com/freelancers/~01bbcf6edb91a8df5f)
[![Contra](https://img.shields.io/badge/Contra-Hire%20Me-000000?style=flat)](https://contra.com/ranajahanzaib/)

**License:** MIT, see [LICENSE](LICENSE). Free for personal, academic, and commercial use.

**Author:** Rana Jahanzaib

**Need this built for your stack?** Email me what you're working on: work@withrana.com
