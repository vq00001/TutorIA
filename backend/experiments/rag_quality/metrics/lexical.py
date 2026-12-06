"""Divergencias sobre la distribución de palabras (unigramas). Sin modelo juez.

Notas de interpretación:
- Es una bolsa de palabras: no detecta negaciones, cifras alteradas ni orden.
- Se conservan "no" y "sin" (no son stopwords) para no perder la negación como señal léxica.
- KL con suavizado aditivo (alpha): el valor depende de alpha, compara solo entre corridas
  con el mismo alpha. JS (base 2) está acotada en [0, 1].
"""

from __future__ import annotations

import math
import re
import unicodedata
from collections import Counter

ALPHA = 0.1  # suavizado por caso (textos cortos)
CORPUS_ALPHA = 0.01  # suavizado a nivel de conjunto (más texto, menos suavizado)

STOPWORDS = frozenset(
    """a al algo ante aqui asi aun aunque bajo cada como con contra cual cuales cuando de del
    desde donde durante e el ella ellas ello ellos en entre era eran es esa esas ese eso esos
    esta estan estas este esto estos fue fueron ha han hay la las le les lo los mas me mi mis
    mucho muy nos nosotros o os otra otras otro otros para pero por porque que quien quienes se
    sea sean segun ser si sido sobre son su sus tambien tanto te tiene tienen todo todos tu tus
    u un una unas uno unos y ya yo""".split()
)
_TOKEN = re.compile(r"[^\W_]+")


def normalize_text(text: object) -> str:
    decomposed = unicodedata.normalize("NFKD", str(text).casefold())
    return "".join(char for char in decomposed if not unicodedata.combining(char))


def tokenize(text: object) -> list[str]:
    return [token for token in _TOKEN.findall(normalize_text(text)) if token not in STOPWORDS]


def _smoothed(counts: Counter, vocab: set[str], alpha: float) -> dict[str, float]:
    total = sum(counts.values()) + alpha * len(vocab)
    return {word: (counts.get(word, 0) + alpha) / total for word in vocab}


def kl_divergence(
    p_counts: Counter, q_counts: Counter, alpha: float = ALPHA, *, smooth_p: bool = True
) -> float | None:
    """KL(P || Q) en bits. Con smooth_p=False, P es la distribución empírica exacta."""
    vocab = set(p_counts) | set(q_counts)
    if not vocab or not p_counts or not q_counts:
        return None
    q = _smoothed(q_counts, vocab, alpha)
    if smooth_p:
        p = _smoothed(p_counts, vocab, alpha)
        return sum(p[w] * math.log2(p[w] / q[w]) for w in vocab)
    total = sum(p_counts.values())
    return sum((c / total) * math.log2((c / total) / q[w]) for w, c in p_counts.items())


def js_divergence(p_counts: Counter, q_counts: Counter, alpha: float = ALPHA) -> float | None:
    vocab = set(p_counts) | set(q_counts)
    if not p_counts or not q_counts:
        return None
    p, q = _smoothed(p_counts, vocab, alpha), _smoothed(q_counts, vocab, alpha)
    m = {w: 0.5 * (p[w] + q[w]) for w in vocab}
    return 0.5 * sum(p[w] * math.log2(p[w] / m[w]) for w in vocab) + 0.5 * sum(
        q[w] * math.log2(q[w] / m[w]) for w in vocab
    )


def token_f1(answer: Counter, reference: Counter) -> float | None:
    if not answer or not reference:
        return None
    overlap = sum((answer & reference).values())
    if overlap == 0:
        return 0.0
    precision, recall = overlap / sum(answer.values()), overlap / sum(reference.values())
    return 2 * precision * recall / (precision + recall)


def lexical_metrics(
    answer: str, reference: str, contexts: list[str]
) -> dict[str, float | None]:
    a, r = Counter(tokenize(answer)), Counter(tokenize(reference))
    context = Counter()
    for chunk in contexts:
        context.update(tokenize(chunk))
    return {
        "token_f1": token_f1(a, r),
        "js_ref_answer": js_divergence(r, a),
        "kl_ref_to_answer": kl_divergence(r, a),  # palabras de la referencia ausentes en la respuesta
        "kl_answer_to_ref": kl_divergence(a, r),  # palabras de la respuesta ausentes en la referencia
        # Proxy de fundamentación: palabras de la respuesta que el contexto no respalda.
        "kl_answer_vs_context": kl_divergence(a, context, smooth_p=False) if context else None,
    }


def lexical_corpus_metrics(pairs: list[tuple[str, str]]) -> dict[str, float | int | None]:
    """Agrega todas las respuestas y todas las referencias y compara las dos distribuciones."""
    answers, references = Counter(), Counter()
    for answer, reference in pairs:
        answers.update(tokenize(answer))
        references.update(tokenize(reference))
    return {
        "js_corpus": js_divergence(references, answers, CORPUS_ALPHA),
        "kl_ref_to_answer_corpus": kl_divergence(references, answers, CORPUS_ALPHA),
        "kl_answer_to_ref_corpus": kl_divergence(answers, references, CORPUS_ALPHA),
        "vocab_size": len(set(answers) | set(references)),
        "n": len(pairs),
    }
