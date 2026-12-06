"""Métricas de ranking a nivel de archivo. Deterministas y sin LLM."""

from __future__ import annotations

import math
from typing import Any


def _normalized(value: object) -> str:
    return " ".join(str(value).strip().casefold().split())


def retrieval_metrics(
    case: dict[str, Any], hits: list[dict[str, Any]], k: int
) -> dict[str, float | None]:
    relevant = {_normalized(source) for source in case["relevant_files"]}
    if case["category"] == "unanswerable" or not relevant:
        # Aquí no hay "relevantes": lo único que importa es no traer nada.
        return {
            "precision_at_k": None,
            "recall_at_k": None,
            "hit_rate": None,
            "mrr": None,
            "ndcg_at_k": None,
            "average_precision": None,
            "retrieval_empty": float(not hits),
        }

    ranked = [
        _normalized(hit["filename"]) in relevant or _normalized(hit["document_id"]) in relevant
        for hit in hits[:k]
    ]
    ranks = [rank for rank, is_relevant in enumerate(ranked, start=1) if is_relevant]
    found = len(ranks)
    ideal_count = min(len(relevant), k)

    dcg = sum(1 / math.log2(rank + 1) for rank in ranks)
    ideal_dcg = sum(1 / math.log2(rank + 1) for rank in range(1, ideal_count + 1))
    average_precision = (
        sum(sum(ranked[:rank]) / rank for rank in ranks) / ideal_count if ranks else 0.0
    )
    return {
        "precision_at_k": found / k,
        "recall_at_k": found / len(relevant),
        "hit_rate": float(found > 0),
        "mrr": 1 / ranks[0] if ranks else 0.0,
        "ndcg_at_k": dcg / ideal_dcg,
        "average_precision": average_precision,
        "retrieval_empty": None,
    }
