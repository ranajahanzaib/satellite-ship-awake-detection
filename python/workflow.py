#!/usr/bin/env python3
"""Run a reproducible binary raster workflow on explicitly aligned input masks."""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import random
import sys
import urllib.error
import urllib.request
from pathlib import Path
from uuid import UUID

from metrics import segmentation_metrics


def read_json(path):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def write_json(path, value):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_text(json.dumps(value, indent=2, allow_nan=False) + "\n", encoding="utf-8")
    temporary.replace(path)


def digest(path):
    result = hashlib.sha256()
    with Path(path).open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            result.update(chunk)
    return result.hexdigest()


def key(value):
    return hashlib.sha256(value.encode()).hexdigest()


def save_array(path, **arrays):
    import numpy as np
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(".tmp")
    with temporary.open("wb") as stream:
        np.savez_compressed(stream, **arrays)
    temporary.replace(path)


def preprocess(manifest, output, tile_size=256):
    import numpy as np
    import rasterio
    from rasterio.windows import Window

    if tile_size < 1:
        raise ValueError("tile size must be positive")
    manifest, output = Path(manifest).resolve(), Path(output).resolve()
    rows = read_json(manifest)["scenes"]
    if not isinstance(rows, list) or not rows:
        raise ValueError("input manifest must contain scenes")
    scenes, seen = [], set()
    for row in rows:
        scene, group = row["scene_id"], row["acquisition_id"]
        if not isinstance(scene, str) or not scene or scene in seen:
            raise ValueError("scene_id must be a unique nonempty string")
        if not isinstance(group, str) or not group:
            raise ValueError("acquisition_id must be a nonempty string")
        seen.add(scene)
        image_path = (manifest.parent / row["image"]).resolve()
        mask_path = (manifest.parent / row["mask"]).resolve()
        band = row.get("band", 1)
        if type(band) is not int or band < 1:
            raise ValueError("band must be a positive integer")
        image_hash, mask_hash = digest(image_path), digest(mask_path)
        tiles = []
        with rasterio.open(image_path) as image, rasterio.open(mask_path) as mask:
            if band > image.count or mask.count != 1:
                raise ValueError(f"{scene}: invalid image band or mask band count")
            if (image.width, image.height, image.crs, image.transform) != (
                mask.width, mask.height, mask.crs, mask.transform
            ):
                raise ValueError(f"{scene}: image and mask must share a pixel grid and CRS")
            for y in range(0, image.height, tile_size):
                for x in range(0, image.width, tile_size):
                    window = Window(x, y, min(tile_size, image.width - x), min(tile_size, image.height - y))
                    pixels = image.read(band, window=window, masked=True).astype("float32")
                    labels = mask.read(1, window=window, masked=True)
                    valid = ~(np.ma.getmaskarray(pixels) | np.ma.getmaskarray(labels))
                    valid &= np.isfinite(pixels.data) & np.isfinite(labels.data)
                    if not np.isin(labels.data[valid], [0, 1, 255]).all():
                        raise ValueError(f"{scene}: mask must contain only 0, 1, or 255")
                    values = pixels.data[valid]
                    if not values.size:
                        continue
                    low, high = np.percentile(values, [2, 98])
                    scaled = np.zeros(pixels.shape, dtype="float32")
                    if high > low:
                        scaled[valid] = np.clip((values - low) / (high - low), 0, 1)
                    name = f"tiles/{key(scene)[:24]}-{x}-{y}.npz"
                    save_array(output / name, image=scaled, mask=(labels.data != 0).astype("uint8"), valid=valid)
                    tiles.append(name)
            if not tiles:
                raise ValueError(f"{scene}: no valid pixels")
            scenes.append({
                "scene_id": scene, "acquisition_id": group, "image_sha256": image_hash,
                "mask_sha256": mask_hash, "band": band, "width": image.width,
                "height": image.height, "crs": str(image.crs) if image.crs else None,
                "transform": list(image.transform)[:6], "tiles": tiles,
            })
    result = {"version": 1, "tile_size": tile_size, "normalization": "per-tile percentile 2–98", "scenes": scenes}
    write_json(output / "prepared.json", result)
    return result


def split(output, seed=2026):
    output = Path(output)
    prepared = read_json(output / "prepared.json")
    scenes = prepared["scenes"]
    groups = sorted({scene["acquisition_id"] for scene in scenes})
    if len(groups) < 3:
        raise ValueError("at least three acquisitions are required for train/validation/test")
    hashes = {}
    for scene in scenes:
        previous = hashes.setdefault(scene["image_sha256"], scene["acquisition_id"])
        if previous != scene["acquisition_id"]:
            raise ValueError("identical source images occur in different acquisitions")
    random.Random(seed).shuffle(groups)
    holdout = max(1, round(len(groups) * 0.15))
    assignments = {group: ("test" if i < holdout else "validation" if i < 2 * holdout else "train")
                   for i, group in enumerate(groups)}
    result = {"version": 1, "seed": seed, "prepared_sha256": digest(output / "prepared.json"),
              "scenes": [{**scene, "partition": assignments[scene["acquisition_id"]]} for scene in scenes],
              "group_counts": {name: list(assignments.values()).count(name) for name in ("train", "validation", "test")}}
    write_json(output / "split.json", result)
    return result


def load_split(output):
    output = Path(output)
    result = read_json(output / "split.json")
    if result["prepared_sha256"] != digest(output / "prepared.json"):
        raise ValueError("prepared data changed; regenerate the split")
    return result


def tiles(output, split_data, partition):
    import numpy as np
    for scene in split_data["scenes"]:
        if scene["partition"] == partition:
            for name in scene["tiles"]:
                with np.load(Path(output) / name, allow_pickle=False) as tile:
                    yield scene, name, tile["image"][tile["valid"]], tile["mask"][tile["valid"]]


def train(output, epochs=8, smoke=False, baseline=False):
    import numpy as np
    output = Path(output)
    split_data = load_split(output)
    if epochs < 1:
        raise ValueError("epochs must be positive")
    weight = bias = 0.0
    history = []
    if baseline:
        counts = [[0, 0, 0] for _ in range(21)]
        for _, _, image, truth in tiles(output, split_data, "train"):
            for i, count in enumerate(counts):
                pred = image >= i / 20
                count[0] += int(np.sum(pred & (truth != 0)))
                count[1] += int(np.sum(pred & (truth == 0)))
                count[2] += int(np.sum(~pred & (truth != 0)))
        scores = [2 * tp / (2 * tp + fp + fn) if 2 * tp + fp + fn else 0 for tp, fp, fn in counts]
        threshold = int(np.argmax(scores)) / 20
        model = {"kind": "threshold", "threshold": threshold}
        name = "model-baseline.json"
    else:
        for epoch in range(1 if smoke else epochs):
            count = 0
            for _, _, image, truth in tiles(output, split_data, "train"):
                if not image.size:
                    continue
                probability = 1 / (1 + np.exp(-np.clip(weight * image + bias, -30, 30)))
                error = probability - truth
                weight -= 0.2 * float(np.mean(error * image))
                bias -= 0.2 * float(np.mean(error))
                count += 1
                if smoke and count >= 4:
                    break
            if not count:
                raise ValueError("training partition has no valid pixels")
            losses = []
            for _, _, image, truth in tiles(output, split_data, "validation"):
                if image.size:
                    z = weight * image + bias
                    losses.append(float(np.mean(np.logaddexp(0, z) - truth * z)))
                if smoke and len(losses) >= 4:
                    break
            history.append({"epoch": epoch + 1, "validation_loss": sum(losses) / len(losses) if losses else None})
        model = {"kind": "logistic", "weight": weight, "bias": bias, "threshold": 0.5,
                 "history": history, "smoke": smoke}
        name = "model-smoke.json" if smoke else "model.json"
    model.update({"split_sha256": digest(output / "split.json"), "seed": split_data["seed"]})
    write_json(output / name, model)
    return model


def infer(output, model_name="model.json"):
    import numpy as np
    output = Path(output)
    split_data = load_split(output)
    model = read_json(output / model_name)
    if model["split_sha256"] != digest(output / "split.json"):
        raise ValueError("model was trained with a different split")
    predictions = []
    for scene in split_data["scenes"]:
        if scene["partition"] != "test":
            continue
        for name in scene["tiles"]:
            with np.load(output / name, allow_pickle=False) as tile:
                image = tile["image"]
                if model["kind"] == "threshold":
                    probability = (image >= model["threshold"]).astype("float32")
                elif model["kind"] == "logistic":
                    probability = 1 / (1 + np.exp(-np.clip(model["weight"] * image + model["bias"], -30, 30)))
                else:
                    raise ValueError("unknown model kind")
                prediction_name = "predictions/" + Path(name).name
                save_array(output / prediction_name, probability=probability,
                           mask=(probability >= model["threshold"]), valid=tile["valid"], truth=tile["mask"])
                predictions.append({"scene_id": scene["scene_id"], "path": prediction_name})
    write_json(output / "inference.json", {"model_sha256": digest(output / model_name),
               "split_sha256": digest(output / "split.json"), "predictions": predictions})


def evaluate(output):
    import numpy as np
    output = Path(output)
    inference = read_json(output / "inference.json")
    if inference["split_sha256"] != digest(output / "split.json"):
        raise ValueError("inference was generated with a different split")
    counts = {}
    for entry in inference["predictions"]:
        with np.load(output / entry["path"], allow_pickle=False) as tile:
            valid, truth, pred = tile["valid"], tile["truth"] != 0, tile["mask"]
            current = counts.setdefault(entry["scene_id"], dict.fromkeys(("tp", "fp", "fn", "tn"), 0))
            for label, selection in (("tp", truth & pred), ("fp", ~truth & pred),
                                     ("fn", truth & ~pred), ("tn", ~truth & ~pred)):
                current[label] += int(np.sum(selection & valid))
    total = {label: sum(c[label] for c in counts.values()) for label in ("tp", "fp", "fn", "tn")}
    if not sum(total.values()):
        raise ValueError("no valid test pixels")
    result = {"partition": "test", "split_sha256": inference["split_sha256"],
              "model_sha256": inference["model_sha256"], "scene_count": len(counts),
              "pixel_count": sum(total.values()), "metrics": segmentation_metrics(total),
              "scenes": {scene: segmentation_metrics(c) for scene, c in counts.items() if sum(c.values())}}
    write_json(output / "evaluation.json", result)
    return result


def import_results(output, api_url, run_id):
    UUID(run_id)
    result = read_json(Path(output) / "evaluation.json")
    scope = {"partition": result["partition"], "split_sha256": result["split_sha256"],
             "model_sha256": result["model_sha256"], "sample_unit": "pixels"}
    endpoint = api_url.rstrip("/") + "/api/v1/evaluation"
    existing = {}
    offset = 0
    while True:
        with urllib.request.urlopen(f"{endpoint}?run_id={run_id}&limit=100&offset={offset}", timeout=30) as response:
            page = json.load(response)
        for item in page["items"]:
            if item["scope"] == scope:
                existing[item["metric_name"]] = item
        if not page["has_more"]:
            break
        offset += len(page["items"])
        if not page["items"]:
            raise ValueError("API returned an empty page with has_more")
    receipts = []
    for name in ("iou", "dice", "precision", "recall", "pixel_accuracy"):
        if name in existing:
            if existing[name]["value"] != result["metrics"][name] or existing[name]["sample_count"] != result["pixel_count"]:
                raise ValueError(f"existing {name} differs from this evaluation")
            receipts.append(existing[name]["id"])
            continue
        payload = {"run_id": run_id, "metric_name": name, "value": result["metrics"][name],
                   "sample_count": result["pixel_count"], "scope": scope}
        request = urllib.request.Request(endpoint,
                                         data=json.dumps(payload).encode(),
                                         headers={"Content-Type": "application/json"}, method="POST")
        with urllib.request.urlopen(request, timeout=30) as response:
            receipts.append(json.load(response)["id"])
    write_json(Path(output) / "import-receipt.json", {"run_id": run_id, "metric_ids": receipts})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("stage", choices=("preprocess", "split", "train-baseline", "train-smoke", "train", "infer", "evaluate", "import-results"))
    parser.add_argument("--output", default="artifacts/workflow")
    parser.add_argument("--manifest", default="data/manifests/normalized-scenes.json")
    parser.add_argument("--tile-size", type=int, default=256)
    parser.add_argument("--seed", type=int, default=2026)
    parser.add_argument("--epochs", type=int, default=8)
    parser.add_argument("--model", default="model.json")
    parser.add_argument("--api-url", default=os.environ.get("WAKEFIELD_API_URL", "http://localhost:8080"))
    parser.add_argument("--run-id", default=os.environ.get("RUN_ID", ""))
    args = parser.parse_args()
    try:
        if args.stage == "preprocess":
            preprocess(args.manifest, args.output, args.tile_size)
        elif args.stage == "split":
            split(args.output, args.seed)
        elif args.stage.startswith("train"):
            train(args.output, args.epochs, smoke=args.stage == "train-smoke", baseline=args.stage == "train-baseline")
        elif args.stage == "infer":
            infer(args.output, args.model)
        elif args.stage == "evaluate":
            evaluate(args.output)
        else:
            import_results(args.output, args.api_url, args.run_id)
    except (ValueError, KeyError, OSError, ImportError, urllib.error.URLError) as error:
        print(f"{args.stage}: {error}", file=sys.stderr)
        return 1
    print(f"{args.stage}: completed in {args.output}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
