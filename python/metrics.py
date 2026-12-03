"""Dependency-free circular metrics; callers must supply measured samples."""
from __future__ import annotations

import math
import random
from collections.abc import Iterable, Sequence


def angular_error(reference_deg: float, estimate_deg: float, *, directed: bool) -> float:
    """Smallest absolute angular difference: 360° directed or 180° axial."""
    if not (math.isfinite(reference_deg) and math.isfinite(estimate_deg)):
        raise ValueError("Angles must be finite")
    period = 360.0 if directed else 180.0
    delta = (estimate_deg - reference_deg + period / 2) % period - period / 2
    return abs(delta)


def signed_angular_error(reference_deg: float, estimate_deg: float, *, directed: bool) -> float:
    if not (math.isfinite(reference_deg) and math.isfinite(estimate_deg)):
        raise ValueError("Angles must be finite")
    period = 360.0 if directed else 180.0
    return (estimate_deg - reference_deg + period / 2) % period - period / 2


def circular_summary(errors_deg: Iterable[float]) -> dict[str, float | int | None]:
    values = [float(value) for value in errors_deg]
    if any(not math.isfinite(value) for value in values):
        raise ValueError("Errors must be finite")
    if not values:
        return {"n": 0, "mean_absolute_error_deg": None, "rmse_deg": None, "median_deg": None, "p90_deg": None}
    ordered = sorted(abs(value) for value in values)

    def percentile(p: float) -> float:
        position = (len(ordered) - 1) * p
        lo = math.floor(position)
        hi = math.ceil(position)
        return ordered[lo] + (ordered[hi] - ordered[lo]) * (position - lo)

    return {
        "n": len(values),
        "mean_absolute_error_deg": sum(ordered) / len(ordered),
        "rmse_deg": math.sqrt(sum(value * value for value in ordered) / len(ordered)),
        "median_deg": percentile(0.5),
        "p90_deg": percentile(0.9),
    }


def grouped_bootstrap(
    errors_by_group: dict[str, Sequence[float]],
    *,
    replicates: int = 2000,
    seed: int = 2026,
) -> dict[str, float | int | None]:
    """Percentile interval for the MAE, resampling acquisition groups as units."""
    groups = {key: list(values) for key, values in errors_by_group.items() if values}
    if replicates < 1:
        raise ValueError("replicates must be positive")
    if not groups:
        return {"groups": 0, "samples": 0, "replicates": replicates, "seed": seed, "lower_95": None, "upper_95": None}
    rng = random.Random(seed)
    keys = list(groups)
    estimates = []
    for _ in range(replicates):
        selected = [rng.choice(keys) for _ in keys]
        sample = [abs(value) for key in selected for value in groups[key]]
        estimates.append(sum(sample) / len(sample))
    estimates.sort()

    def percentile(p: float) -> float:
        return estimates[min(len(estimates) - 1, math.floor(p * len(estimates)))]

    return {"groups": len(groups), "samples": sum(map(len, groups.values())), "replicates": replicates, "seed": seed, "lower_95": percentile(0.025), "upper_95": percentile(0.975)}


def evaluate_orientation_pairs(
    records: Iterable[dict],
    *,
    directed: bool,
    reference_field: str = "reference_deg",
    estimate_field: str = "estimate_deg",
    acquisition_field: str = "acquisition_id",
    confidence_field: str = "confidence",
    tolerances_deg: Sequence[float] = (5, 10, 20, 30),
    bootstrap_replicates: int = 2000,
    seed: int = 2026,
) -> dict:
    """Evaluate normalized estimate/reference rows; raw source schemas stay upstream.

    ``reference_field`` may be set to a normalized AIS heading or COG field and
    evaluated in separate calls. Missing references are excluded; missing
    estimates are explicit abstentions. ``confidence`` is a ranking score only.
    """
    rows = list(records)
    errors: list[float] = []
    grouped: dict[str, list[float]] = {}
    exclusions: dict[str, int] = {}
    curve_items: list[tuple[float, float]] = []
    abstentions = 0
    eligible = 0
    for row in rows:
        reference = row.get(reference_field)
        if reference is None:
            reason = str(row.get("exclusion_reason") or "missing_reference")
            exclusions[reason] = exclusions.get(reason, 0) + 1
            continue
        eligible += 1
        estimate = row.get(estimate_field)
        if estimate is None:
            abstentions += 1
            exclusions["abstained_or_unavailable"] = exclusions.get("abstained_or_unavailable", 0) + 1
            continue
        try:
            signed = signed_angular_error(float(reference), float(estimate), directed=directed)
        except (TypeError, ValueError):
            exclusions["invalid_angle"] = exclusions.get("invalid_angle", 0) + 1
            continue
        errors.append(signed)
        group = row.get(acquisition_field)
        if group is not None:
            grouped.setdefault(str(group), []).append(signed)
        confidence = row.get(confidence_field)
        if confidence is not None:
            try:
                score = float(confidence)
                if math.isfinite(score):
                    curve_items.append((score, abs(signed)))
            except (TypeError, ValueError):
                pass
    period = 360.0 if directed else 180.0
    summary = circular_summary(errors)
    if errors:
        sine = sum(math.sin(2 * math.pi * error / period) for error in errors)
        cosine = sum(math.cos(2 * math.pi * error / period) for error in errors)
        bias = math.atan2(sine, cosine) * period / (2 * math.pi) if sine or cosine else None
    else:
        bias = None
    mean_abs = summary["mean_absolute_error_deg"]
    tolerances = {}
    for tolerance in tolerances_deg:
        if tolerance < 0:
            raise ValueError("Angular tolerances cannot be negative")
        tolerances[str(tolerance)] = sum(abs(error) <= tolerance for error in errors) / len(errors) if errors else None
    confidence_curve = []
    for score in sorted({item[0] for item in curve_items}, reverse=True):
        selected = [error for confidence, error in curve_items if confidence >= score]
        confidence_curve.append({"minimum_score": score, "n": len(selected), "coverage": len(selected) / eligible if eligible else None, "mae_deg": sum(selected) / len(selected) if selected else None})
    return {
        "convention": "directed_360" if directed else "axial_180",
        "n_reference_eligible": eligible,
        "n_evaluated": len(errors),
        "n_abstained": abstentions,
        "n_excluded": len(rows) - len(errors),
        "exclusion_reasons": exclusions,
        "coverage": len(errors) / eligible if eligible else None,
        **summary,
        "circular_bias_deg": bias,
        "within_tolerance": tolerances,
        "acquisition_group_bootstrap_mae": grouped_bootstrap(grouped, replicates=bootstrap_replicates, seed=seed),
        "confidence_coverage_curve": confidence_curve,
        "confidence_interpretation": "Ranking score only; calibration of directional correctness was not assessed.",
    }


def segmentation_counts(reference: Sequence[Sequence[int]], prediction: Sequence[Sequence[int]]) -> dict[str, int]:
    """Binary pixel counts for equal-shaped 2D masks, without threshold guessing."""
    if len(reference) != len(prediction) or not reference:
        raise ValueError("Masks must have the same non-empty shape")
    tp = fp = fn = tn = 0
    for truth_row, pred_row in zip(reference, prediction, strict=True):
        if len(truth_row) != len(pred_row):
            raise ValueError("Masks must have the same shape")
        for truth, pred in zip(truth_row, pred_row, strict=True):
            truth_positive = bool(truth)
            pred_positive = bool(pred)
            tp += truth_positive and pred_positive
            fp += not truth_positive and pred_positive
            fn += truth_positive and not pred_positive
            tn += not truth_positive and not pred_positive
    return {"tp": tp, "fp": fp, "fn": fn, "tn": tn}


def segmentation_metrics(counts: dict[str, int]) -> dict[str, float | int | None]:
    tp, fp, fn, tn = (counts[key] for key in ("tp", "fp", "fn", "tn"))
    if any(value < 0 for value in (tp, fp, fn, tn)):
        raise ValueError("Confusion counts cannot be negative")
    union = tp + fp + fn
    predicted_positive = tp + fp
    reference_positive = tp + fn
    dice_denominator = 2 * tp + fp + fn
    return {
        **counts,
        "iou": tp / union if union else None,
        "dice": 2 * tp / dice_denominator if dice_denominator else None,
        "precision": tp / predicted_positive if predicted_positive else None,
        "recall": tp / reference_positive if reference_positive else None,
        "pixel_accuracy": (tp + tn) / (tp + fp + fn + tn),
    }


def boundary_f1(
    reference: Sequence[Sequence[int]],
    prediction: Sequence[Sequence[int]],
    *,
    tolerance_pixels: int = 1,
) -> dict[str, float | int | None]:
    """Symmetric boundary F1 with an explicit square pixel tolerance.

    Boundaries are foreground pixels adjacent to background or the image edge
    using 4-connectivity. A boundary pixel matches when the other mask has a
    boundary pixel within Chebyshev distance ``tolerance_pixels``. The score is
    unavailable when both masks have no boundary pixels.
    """
    if tolerance_pixels < 0:
        raise ValueError("Boundary tolerance cannot be negative")
    if len(reference) != len(prediction) or not reference:
        raise ValueError("Masks must have the same non-empty shape")
    width = len(reference[0])
    if width == 0 or any(len(row) != width for row in reference) or any(len(row) != width for row in prediction):
        raise ValueError("Masks must have the same rectangular shape")
    height = len(reference)

    def extract(mask: Sequence[Sequence[int]]) -> set[tuple[int, int]]:
        edge: set[tuple[int, int]] = set()
        for y in range(height):
            for x in range(width):
                if not mask[y][x]:
                    continue
                if any(
                    nx < 0 or nx >= width or ny < 0 or ny >= height or not mask[ny][nx]
                    for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1))
                ):
                    edge.add((x, y))
        return edge

    truth_edge = extract(reference)
    predicted_edge = extract(prediction)

    def matched_count(source: set[tuple[int, int]], target: set[tuple[int, int]]) -> int:
        return sum(
            any((x + dx, y + dy) in target
                for dy in range(-tolerance_pixels, tolerance_pixels + 1)
                for dx in range(-tolerance_pixels, tolerance_pixels + 1))
            for x, y in source
        )

    if not truth_edge and not predicted_edge:
        score = None
    else:
        precision = matched_count(predicted_edge, truth_edge) / len(predicted_edge) if predicted_edge else 0.0
        recall = matched_count(truth_edge, predicted_edge) / len(truth_edge) if truth_edge else 0.0
        score = 2 * precision * recall / (precision + recall) if precision + recall else 0.0
    return {
        "boundary_f1": score,
        "reference_boundary_pixels": len(truth_edge),
        "prediction_boundary_pixels": len(predicted_edge),
        "tolerance_pixels": tolerance_pixels,
    }
