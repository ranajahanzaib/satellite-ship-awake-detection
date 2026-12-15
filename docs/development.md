# Development and reproduction

## Local setup

Install Node.js 22, pnpm 10.6.3, Python 3.12 or 3.13, uv, Rust stable, and
Make. Docker Compose is optional for the database and API.

```bash
make setup
uv sync --locked
make dev
```

Open http://localhost:3000. The viewer lists locally extracted scenes when
available. For the optional CPU or CUDA training dependencies and geometry
bindings, see the [Python environment guide](python-environment.md). The
binary workflow uses the base locked scientific dependencies.

## Commands

Run commands from the repository root.

| Target | Effect |
| --- | --- |
| `setup` | Install locked web dependencies |
| `download-data` | Resume the selected release download and verify checksums |
| `extract-data` | Verify and safely extract the SAR archive |
| `audit-data` | Write the local inventory and sampled schema summary |
| `preprocess` | Validate aligned raster pairs and write normalized tiles |
| `split-data` | Assign acquisitions to train, validation, and test |
| `train-baseline` | Select a threshold using training pixels |
| `train-smoke` | Run a bounded training check and write a separate smoke model |
| `train` | Fit the CPU logistic baseline and record validation loss |
| `infer` | Predict the test partition with the selected model |
| `evaluate` | Write aggregate and per-scene test metrics |
| `import-results` | Post aggregate metrics to an existing API run |
| `reproduce` | Run preprocessing through import in order |
| `dev` | Start the web development server |
| `test` | Run web, standard-library Python, and Rust tests |
| `test-workflow` | Run raster workflow tests with the scientific environment |
| `lint` | Check web lint and Rust formatting |
| `build` | Build the web application |

## Prepare the inputs

Acquire and inspect the source release first.

```bash
make download-data
make extract-data
make audit-data
```

The source annotation schema and image relationships must be verified before
creating a normalized manifest. The archive inventory alone cannot establish
those relationships. There is no automatic UEIKAP annotation conversion in
this workflow. Create aligned, single-band binary mask rasters from verified
annotations and record the source acquisition for each scene. Preserve source
attribution and document any transformations. Use the same pixel dimensions,
CRS, and affine transform for each image and mask. Mask values must be 0 for
background and 1 or 255 for wake, with missing values marked as raster NoData.
An image band is selected with a one-based index.

Write `data/manifests/normalized-scenes.json` with paths relative to the
manifest, or set `SCENE_MANIFEST` to another location. This example illustrates
the schema only.

```json
{
  "scenes": [
    {
      "scene_id": "scene-001",
      "acquisition_id": "acquisition-001",
      "image": "rasters/scene-001.tif",
      "mask": "masks/scene-001.tif",
      "band": 1
    }
  ]
}
```

Provide at least three distinct acquisitions for a three-way split. Keep
related scenes and augmented copies in the same acquisition. Exact duplicate
source images across acquisitions are rejected. Spatial overlaps and
unrecognized derived copies still require review before splitting. The split
is seeded and the test partition is held out from training.

## Run and reproduce

```bash
make preprocess
make split-data
make train-baseline
make train-smoke
make train
make infer
make evaluate
```

The model is a simple binary intensity baseline, intended for establishing
the workflow. Each tile is scaled using its 2nd and 98th percentiles.
The smoke run uses at most four training tiles and is unsuitable for reporting
benchmark performance. The full run writes `model.json`; the threshold and
smoke models use `model-baseline.json` and `model-smoke.json`. Inference
defaults to `model.json`. Select another model with `MODEL=model-baseline.json`
when running `make infer`. Evaluation reads the most recent inference output.

Set `WORKFLOW_OUTPUT`, `SCENE_MANIFEST`, `TILE_SIZE`, `SEED`, and `EPOCHS`
as Make variables to change defaults. Artifacts include source and split
checksums, model settings, predictions, and evaluation counts. Keep the
output directory for the run being reproduced.

Start the [database and API](database.md), then create a research run through
the [API](api.md) using the appropriate model, experiment, and split records.
Supply its UUID to import the results:

```bash
make import-results RUN_ID=<run-uuid> API_URL=http://localhost:8080
```

For the complete workflow from an existing normalized manifest and an
existing run, use:

```bash
make reproduce RUN_ID=<run-uuid> API_URL=http://localhost:8080
```

Import records the number of evaluated pixels as the sample count and includes
model and split checksums in the scope. Repeating an import reuses matching
metrics. The command checks existing records before posting missing ones.
Concurrent imports into the same run should be avoided.

## Checks

```bash
make lint
make build
make test
make test-workflow
```

Workflow tests use small synthetic rasters to verify processing and import
behavior. They do not establish performance on the source dataset.
