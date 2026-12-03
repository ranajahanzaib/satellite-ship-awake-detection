# Contributing

Contributions that improve the research workflow, scientific clarity, data
provenance, accessibility, or reliability are welcome. For substantial changes,
open an issue first so the scope and scientific assumptions can be discussed.

## Development setup

Install Node.js 22, pnpm 10, Python 3.10 or newer, Rust stable, and `make`.
From the repository root, install the web dependencies with:

```bash
make setup
```

The SAR dataset is optional for code contributions. To acquire it, follow the
dataset instructions in the [README](README.md). The archive is about 1.6 GB
and extraction requires additional disk space; neither is needed for the unit
test suite.

## Before opening a pull request

Run the checks relevant to your change:

```bash
make lint
make build
make test
```

Describe what changed, how it was checked, and any known limitations. Include
tests for new behavior where practical. Keep observed measurements separate
from estimates and predictions, preserve dataset provenance, and do not add
downloaded imagery, credentials, API keys, or model checkpoints to Git.

## Dataset and scientific changes

Do not infer annotation fields, acquisition metadata, or label meanings from
filenames alone. Record the inspected source and assumptions. WAKEFIELD treats
the wake axis as potentially undirected and keeps AIS heading separate from
course over ground. Evaluation against UEIKAP AIS records must disclose their
role in the dataset's labeling and validation process.

## Pull requests

Use a concise title and link related issues when applicable. Report user-facing
changes, verification results, and any data or license implications in the pull
request description. A review checklist is available in the
[pull request template](.github/PULL_REQUEST_TEMPLATE.md).
