.PHONY: setup download-data extract-data audit-data preprocess split-data train-baseline train-smoke train infer evaluate import-results reproduce dev lint build test test-workflow

WORKFLOW_PYTHON ?= uv run --locked python
WORKFLOW_OUTPUT ?= artifacts/workflow
SCENE_MANIFEST ?= data/manifests/normalized-scenes.json
TILE_SIZE ?= 256
SEED ?= 2026
EPOCHS ?= 8
MODEL ?= model.json
API_URL ?= http://localhost:8080

setup:
	cd apps/web && pnpm install --frozen-lockfile

download-data:
	python3 python/wakefield.py download

extract-data:
	python3 python/wakefield.py extract

audit-data:
	python3 python/wakefield.py audit

preprocess:
	$(WORKFLOW_PYTHON) python/workflow.py preprocess --manifest "$(SCENE_MANIFEST)" --output "$(WORKFLOW_OUTPUT)" --tile-size "$(TILE_SIZE)"

split-data:
	$(WORKFLOW_PYTHON) python/workflow.py split --output "$(WORKFLOW_OUTPUT)" --seed "$(SEED)"

train-baseline train-smoke train:
	$(WORKFLOW_PYTHON) python/workflow.py $@ --output "$(WORKFLOW_OUTPUT)" --epochs "$(EPOCHS)"

infer:
	$(WORKFLOW_PYTHON) python/workflow.py infer --output "$(WORKFLOW_OUTPUT)" --model "$(MODEL)"

evaluate:
	$(WORKFLOW_PYTHON) python/workflow.py evaluate --output "$(WORKFLOW_OUTPUT)"

import-results:
	$(WORKFLOW_PYTHON) python/workflow.py import-results --output "$(WORKFLOW_OUTPUT)" --api-url "$(API_URL)" --run-id "$(RUN_ID)"

reproduce:
	@test -n "$(RUN_ID)" || { echo "Set RUN_ID to an existing research run UUID." >&2; exit 1; }
	@test -f "$(SCENE_MANIFEST)" || { echo "Provide an aligned scene manifest at $(SCENE_MANIFEST)." >&2; exit 1; }
	$(MAKE) preprocess
	$(MAKE) split-data
	$(MAKE) train-baseline
	$(MAKE) train-smoke
	$(MAKE) train
	$(MAKE) infer
	$(MAKE) evaluate
	$(MAKE) import-results

dev:
	cd apps/web && pnpm dev

lint:
	cd apps/web && pnpm lint
	cargo fmt --all -- --check

build:
	cd apps/web && pnpm build

test:
	cd apps/web && pnpm test
	python3 -m unittest discover -s python/tests -v
	cargo test --workspace

test-workflow:
	$(WORKFLOW_PYTHON) -m unittest discover -s python/workflow_tests -v
