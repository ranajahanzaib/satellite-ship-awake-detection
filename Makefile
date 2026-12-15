.PHONY: setup download-data extract-data audit-data dev lint build test

setup:
	cd apps/web && pnpm install --frozen-lockfile

download-data:
	python3 python/wakefield.py download

extract-data:
	python3 python/wakefield.py extract

audit-data:
	python3 python/wakefield.py audit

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
