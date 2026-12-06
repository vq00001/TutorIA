"""Heurísticas por reglas: abstención y señalamiento de contradicciones (sin LLM)."""

from __future__ import annotations

import re

from backend.experiments.rag_quality.metrics.lexical import normalize_text

ABSTENTION = re.compile(
    r"no contiene (informacion|datos)"
    r"|no (hay|existe|se encuentra|se dispone de|dispongo de|tengo) (informacion|datos|suficiente)"
    r"|no se (menciona|aborda|trata|especifica|encontr)"
    r"|(contexto|corpus|documentos?) no (contiene|incluye|aborda|menciona|proporciona|alcanza)"
    r"|no (puedo|es posible) (responder|determinar)"
)
CONTRADICTION = re.compile(
    r"contradic|discrepan|inconsisten|difier|no coinciden|en conflicto|se oponen"
)
ANSWERABLE_CATEGORIES = {"single_document", "multi_document"}


def is_abstention(answer: str) -> bool:
    return ABSTENTION.search(normalize_text(answer)) is not None


def flags_contradiction(answer: str) -> bool:
    return CONTRADICTION.search(normalize_text(answer)) is not None


def abstention_metrics(category: str, answer: str | None) -> dict[str, float | None]:
    empty = {
        "abstained": None,
        "correct_abstention": None,
        "false_abstention": None,
        "contradiction_flagged": None,
    }
    if answer is None:
        return empty
    abstained = float(is_abstention(answer))
    return {
        "abstained": abstained,
        "correct_abstention": abstained if category == "unanswerable" else None,
        "false_abstention": abstained if category in ANSWERABLE_CATEGORIES else None,
        "contradiction_flagged": (
            float(flags_contradiction(answer)) if category == "contradictory" else None
        ),
    }
