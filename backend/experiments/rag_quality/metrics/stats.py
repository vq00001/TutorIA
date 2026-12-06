"""Estadística sin dependencias: percentiles, bootstrap, AUC y umbral óptimo."""

from __future__ import annotations

import math
import random


def percentile(values: list[float], q: float) -> float | None:
    if not values:
        return None
    ordered = sorted(values)
    position = (len(ordered) - 1) * q
    low, high = math.floor(position), math.ceil(position)
    return ordered[low] + (ordered[high] - ordered[low]) * (position - low)


def bootstrap_ci(
    values: list[float], *, iterations: int = 1000, seed: int = 0, confidence: float = 0.95
) -> list[float] | None:
    """IC por bootstrap percentil sobre la media. Con menos de 2 valores no hay intervalo."""
    n = len(values)
    if n < 2:
        return None
    rng = random.Random(seed)
    means = sorted(sum(values[rng.randrange(n)] for _ in range(n)) / n for _ in range(iterations))
    low = means[int((1 - confidence) / 2 * iterations)]
    high = means[min(iterations - 1, int((1 + confidence) / 2 * iterations))]
    return [low, high]


def auc(positives: list[float], negatives: list[float]) -> float | None:
    """AUC-ROC (Mann-Whitney): P(score_pos > score_neg), empates cuentan 0.5."""
    if not positives or not negatives:
        return None
    wins = sum((p > n) + 0.5 * (p == n) for p in positives for n in negatives)
    return wins / (len(positives) * len(negatives))


def rates_at(positives: list[float | None], negatives: list[float | None], threshold: float):
    """TPR: answerables con score >= umbral. TNR: unanswerables por debajo del umbral."""
    tpr = (
        sum(s is not None and s >= threshold for s in positives) / len(positives)
        if positives
        else None
    )
    tnr = (
        sum(s is None or s < threshold for s in negatives) / len(negatives) if negatives else None
    )
    return tpr, tnr


def best_threshold(positives: list[float], negatives: list[float]) -> dict[str, float] | None:
    """Umbral que maximiza la exactitud balanceada (Youden)."""
    if not positives or not negatives:
        return None
    best = None
    for threshold in sorted(set(positives + negatives)):
        tpr, tnr = rates_at(positives, negatives, threshold)
        balanced = (tpr + tnr) / 2
        if best is None or balanced > best["balanced_accuracy"]:
            best = {"threshold": threshold, "tpr": tpr, "tnr": tnr, "balanced_accuracy": balanced}
    return best
