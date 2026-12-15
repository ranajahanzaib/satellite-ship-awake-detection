# Troubleshooting

## Dataset commands

- **Checksum mismatch or incomplete archive** — rerun `make download-data` to
  resume. Extraction checks the published checksum before writing files.
- **No extracted scenes** — run `make extract-data` after a successful download.
  Check the local data directory and the web container's read-only data mount.
- **Unknown annotation relationships** — inspect the inventory and source
  files. Filename candidates alone cannot establish an aligned mask.

## Workflow

- **Missing scientific packages** — run `uv sync --locked` and check the
  [Python environment guide](python-environment.md).
- **Pixel grid mismatch** — verify dimensions, CRS, and affine transform for
  the image and mask. Resample labels with nearest-neighbor interpolation only
  after confirming the intended alignment.
- **Fewer than three acquisitions** — provide distinct acquisition groups.
  Do not rename related scenes to manufacture independent groups.
- **Identical source images in different acquisitions** — review provenance
  and correct the acquisition identifiers before splitting.
- **Model or inference split mismatch** — rerun training and inference after
  changing the manifest or split. Keep separate output directories for
  independent runs.
- **No valid pixels** — check raster NoData settings and mask values.
- **Import fails** — check the API address, database readiness, run UUID, and
  response. Repeating the command reuses matching imported metrics.

## Services and builds

- **API readiness fails** — check `docker compose ps` and the database and
  migration logs. Verify `DATABASE_URL` for host processes.
- **Port already in use** — change the corresponding port in `.env` for
  Compose, or stop the process occupying the port.
- **Web dependencies differ** — run `make setup` using the documented pnpm
  version. The lockfile is installed in frozen mode.
