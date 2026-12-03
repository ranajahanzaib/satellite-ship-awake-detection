#!/usr/bin/env python3
"""Download, verify, safely extract, and inventory the UEIKAP SAR release.

Uses only the Python standard library so the archive workflow is usable before
the optional scientific Python stack has been installed.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
import time
import urllib.error
import urllib.request
import zipfile
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path, PurePosixPath
from typing import Any

RECORD = "https://zenodo.org/api/records/18391027"
EXPECTED_MD5 = "356148359a9ae6b7ae3d3cec2fb61304"
LICENSE = "CC BY 4.0"
ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / "data/raw"
MANIFEST = ROOT / "data/manifests/ueikap-sar.json"
SUMMARY = ROOT / "data/manifests/ueikap-sar-summary.json"
ALLOW = {"UEIKAP_SAR.zip", "README_UEIKAP.md"}


def fetch_json(url: str) -> Any:
    req = urllib.request.Request(url, headers={"User-Agent": "WAKEFIELD-research/0.1"})
    with urllib.request.urlopen(req, timeout=45) as response:
        return json.load(response)


def download(url: str, target: Path, expected_size: int | None = None) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    for attempt in range(1, 9):
        offset = target.stat().st_size if target.exists() else 0
        if expected_size is not None and offset == expected_size:
            return
        if expected_size is not None and offset > expected_size:
            offset = 0
        headers = {"User-Agent": "WAKEFIELD-research/0.1"}
        if offset:
            headers["Range"] = f"bytes={offset}-"
        req = urllib.request.Request(url, headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=60) as response:
                if offset and response.status != 206:
                    offset = 0
                content_range = response.headers.get("Content-Range", "")
                range_total = content_range.rsplit("/", 1)[-1] if "/" in content_range else ""
                total = int(range_total) if range_total.isdigit() else (expected_size or int(response.headers.get("Content-Length", 0)) + offset)
                mode = "ab" if offset else "wb"
                done = offset
                last_reported = offset
                with target.open(mode) as out:
                    while chunk := response.read(64 * 1024):
                        out.write(chunk)
                        done += len(chunk)
                        if total and (done - last_reported >= 1024 * 1024 or done == total):
                            print(f"\r{target.name}: {done / total:6.1%} ({done:,}/{total:,} bytes)", end="", flush=True)
                            last_reported = done
                if total:
                    print()
            if expected_size is not None and target.stat().st_size != expected_size:
                raise ConnectionError(f"Connection ended at {target.stat().st_size:,} of {expected_size:,} bytes")
            return
        except (urllib.error.URLError, TimeoutError, ConnectionError, OSError) as exc:
            if attempt == 8:
                raise ConnectionError(f"Transfer stopped after 8 resumable attempts; rerun to continue: {exc}") from exc
            print(f"\n{target.name}: connection interrupted; resuming in {min(attempt * 2, 15)} s ({attempt}/8)", flush=True)
            time.sleep(min(attempt * 2, 15))


def sha256_file(path: Path) -> str:
    return hash_file(path, "sha256")


def hash_file(path: Path, algorithm: str) -> str:
    digest = hashlib.new(algorithm)
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(4 * 1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def download_release() -> dict[str, Any]:
    record = fetch_json(RECORD)
    files = {item["key"]: item for item in record.get("files", []) if item.get("key") in ALLOW}
    if set(files) != ALLOW:
        raise ValueError(f"Expected only {sorted(ALLOW)}, found {sorted(files)}")
    selected = {}
    for name in sorted(ALLOW):
        item = files[name]
        path = RAW / name
        download(item["links"]["self"], path, item["size"])
        md5 = hash_file(path, "md5")
        expected = item["checksum"].split(":")[-1]
        if md5 != expected:
            raise ValueError(f"MD5 mismatch for {name}: {md5} != {expected}")
        if name == "UEIKAP_SAR.zip" and md5 != EXPECTED_MD5:
            raise ValueError("Downloaded SAR checksum differs from published release checksum")
        selected[name] = {"size_bytes": path.stat().st_size, "md5": md5, "sha256": sha256_file(path), "source_url": item["links"]["self"]}
    return {"record": record.get("links", {}).get("self", RECORD), "title": record.get("metadata", {}).get("title"), "version": record.get("metadata", {}).get("version"), "license": LICENSE, "files": selected}


def safe_members(archive: zipfile.ZipFile):
    for info in archive.infolist():
        member = PurePosixPath(info.filename)
        mode = (info.external_attr >> 16) & 0o170000
        if member.is_absolute() or ".." in member.parts or mode == 0o120000:
            raise ValueError(f"Unsafe archive member: {info.filename!r}")
        yield info


def extract_archive() -> Path:
    archive_path = RAW / "UEIKAP_SAR.zip"
    if not archive_path.exists():
        raise FileNotFoundError("SAR archive missing; run `python3 python/wakefield.py download` first")
    actual = hash_file(archive_path, "md5")
    if actual != EXPECTED_MD5:
        raise ValueError(f"SAR archive checksum mismatch: {actual}")
    destination = ROOT / "data/raw/UEIKAP_dataset_SAR"
    destination.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(archive_path) as archive:
        bad = archive.testzip()
        if bad:
            raise ValueError(f"Corrupt ZIP member: {bad}")
        for info in safe_members(archive):
            archive.extract(info, destination)
    return destination


def json_schema(value: Any, depth: int = 0) -> Any:
    if depth >= 3:
        if isinstance(value, dict):
            return "object"
        if isinstance(value, list):
            return "array"
        return type(value).__name__ if value is not None else "null"
    if isinstance(value, dict):
        return {key: json_schema(item, depth + 1) for key, item in list(value.items())[:30]}
    if isinstance(value, list):
        return {"type": "array", "sample": json_schema(value[0], depth + 1) if value else None, "observed_length": len(value)}
    return type(value).__name__ if value is not None else "null"


def inspect_dataset(root: Path | None = None) -> dict[str, Any]:
    root = root or ROOT / "data/raw/UEIKAP_dataset_SAR"
    if not root.exists():
        raise FileNotFoundError(f"Extracted dataset not found: {root}")
    files = sorted(path for path in root.rglob("*") if path.is_file())
    counts = Counter(path.suffix.lower() or "[no extension]" for path in files)
    class_paths: dict[str, list[str]] = defaultdict(list)
    json_samples: list[dict[str, Any]] = []
    hashes: dict[str, str] = {}
    duplicates: dict[str, list[str]] = defaultdict(list)
    corrupt: list[str] = []
    image_files, label_files, ais_files, geotiffs = [], [], [], []
    for path in files:
        rel = path.relative_to(root).as_posix()
        low = rel.lower()
        if any(x in low for x in ("image", "img")):
            image_files.append(rel)
        if any(x in low for x in ("label", "annot")):
            label_files.append(rel)
        if "ais" in low:
            ais_files.append(rel)
        if path.suffix.lower() in {".tif", ".tiff"}:
            geotiffs.append(rel)
        if path.suffix.lower() in {".json", ".geojson"} and len(json_samples) < 50:
            try:
                with path.open(encoding="utf-8-sig") as handle:
                    value = json.load(handle)
                json_samples.append({"path": rel, "schema": json_schema(value)})
            except (UnicodeError, json.JSONDecodeError, OSError) as exc:
                corrupt.append(rel + f" ({type(exc).__name__})")
        if path.stat().st_size < 64 * 1024 * 1024:
            digest = sha256_file(path)
            if digest in hashes:
                duplicates[digest].append(rel)
            else:
                hashes[digest] = rel
    archive_path = RAW / "UEIKAP_SAR.zip"
    inventory = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "dataset": {"name": "UEIKAP Sentinel-1 SAR subset", "doi": "10.5281/zenodo.18391027", "version": "1.0", "license": LICENSE, "source": RECORD},
        "archive": {"path": str(archive_path.relative_to(ROOT)) if archive_path.exists() else None, "expected_md5": EXPECTED_MD5, "actual_md5": hash_file(archive_path, "md5") if archive_path.exists() else None},
        "root": str(root.relative_to(ROOT)), "file_count": len(files), "extension_counts": dict(counts),
        "directories": sorted({path.parts[0] for path in (PurePosixPath(x) for x in [f.relative_to(root).as_posix() for f in files])}),
        "relationships": {"image_candidates": image_files, "label_candidates": label_files, "geotiff_candidates": geotiffs, "ais_candidates": ais_files},
        "annotation_schema_samples": json_samples, "duplicate_files": list(duplicates.values()), "corrupt_json": corrupt,
        "notes": ["Filename-based relationship candidates require manual/schema-aware reconciliation.", "TIFF metadata requires Rasterio or GDAL and is not inferred from filenames.", "Only the first 50 JSON files are sampled for schema discovery."],
    }
    MANIFEST.parent.mkdir(parents=True, exist_ok=True)
    MANIFEST.write_text(json.dumps(inventory, indent=2) + "\n", encoding="utf-8")
    compact_summary = {
        "generated_at": inventory["generated_at"],
        "file_count": inventory["file_count"],
        "extension_counts": inventory["extension_counts"],
        "relationship_counts": {key: len(value) for key, value in inventory["relationships"].items()},
        "annotation_schema_sample_count": len(inventory["annotation_schema_samples"]),
        "duplicate_group_count": len(inventory["duplicate_files"]),
        "corrupt_json_count": len(inventory["corrupt_json"]),
    }
    SUMMARY.write_text(json.dumps(compact_summary, indent=2) + "\n", encoding="utf-8")
    print(f"Wrote {MANIFEST.relative_to(ROOT)} · {len(files):,} files · {dict(counts)}")
    return inventory


def main() -> int:
    parser = argparse.ArgumentParser(prog="wakefield", description="UEIKAP SAR acquisition and audit tools")
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("download", help="Download only the SAR ZIP and dataset README from Zenodo")
    sub.add_parser("extract", help="Verify and safely extract the SAR ZIP")
    audit = sub.add_parser("audit", help="Inventory files and discover JSON annotation schemas")
    audit.add_argument("--root", type=Path)
    args = parser.parse_args()
    try:
        if args.command == "download":
            result = download_release()
            (ROOT / "data/manifests/zenodo-release.json").write_text(json.dumps(result, indent=2) + "\n")
        elif args.command == "extract":
            print(f"Extracted to {extract_archive()}")
        else:
            inspect_dataset(args.root)
    except (OSError, ValueError, urllib.error.URLError, zipfile.BadZipFile) as exc:
        print(f"wakefield: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
