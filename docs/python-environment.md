# Python environment

The scientific environment uses uv and the committed `uv.lock`. Python 3.12
and 3.13 are supported. Install uv and a stable Rust toolchain to build the
optional geometry extension. The default interpreter is recorded in
`.python-version`.

## CPU development

```bash
uv sync --locked --extra cpu
uv run --locked --extra cpu python scripts/check-python-env.py
uv run --locked --extra cpu maturin develop --locked
uv run --locked --extra cpu pytest python/integration/tests
uv run --locked --extra cpu pytest python/tests
```

The CPU extra selects CPU PyTorch wheels on Linux and Windows. macOS uses
the PyPI wheels, which can also support Apple’s MPS backend. Rasterio wheels
include GDAL. Building Rasterio from source instead requires a compatible
system GDAL installation and its development headers.

## CUDA training

On Linux or Windows with an NVIDIA GPU and a driver compatible with CUDA 13,
select the CUDA extra instead:

```bash
uv sync --locked --extra cu130
uv run --locked --extra cu130 python scripts/check-python-env.py --require-cuda
```

The CPU and CUDA extras are mutually exclusive. CUDA wheels are unavailable
for macOS. The CUDA check requires a working device and driver. GPU execution
must be verified on the training host.

## Other commands

For the data utilities alone, `uv sync --locked` installs the base scientific
and development dependencies without PyTorch. Use `uv lock --check` to
check that the lockfile matches the project configuration. After changing
dependencies, run `uv lock` and commit the updated lockfile.

The Maturin configuration builds the PyO3 extension from
`python/integration`. Its `axial_orientation` and `angular_error` functions
expose the Rust geometry primitives. See the [geometry guide](wake-geometry.md)
for the available operations. Orientations are axial unless a directed
angular error is explicitly requested.
