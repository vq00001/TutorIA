"""Métricas sobre embeddings: similitud por par y distancias entre distribuciones (KID, FID).

KID/FID comparan CONJUNTOS (todas las respuestas vs. todas las referencias); no puntúan
casos individuales. KID (MMD^2 insesgado, kernel polinómico cúbico) tolera pocas muestras y
puede dar valores ligeramente negativos. FID asume covarianzas bien estimadas: con n < dim
queda sesgado, por eso se reporta `fid_reliable`.
"""

from __future__ import annotations

import numpy as np

MIN_SET_SIZE = 5


def _unit(vectors) -> np.ndarray:
    array = np.asarray(vectors, dtype=np.float64)
    norms = np.linalg.norm(array, axis=1, keepdims=True)
    return array / np.clip(norms, 1e-12, None)


def cosine_similarity(a, b) -> float:
    x, y = _unit([a])[0], _unit([b])[0]
    return float(x @ y)


def kid(x, y, degree: int = 3) -> float | None:
    X, Y = _unit(x), _unit(y)
    n, m = len(X), len(Y)
    if n < 2 or m < 2:
        return None

    def kernel(a, b):
        return (a @ b.T + 1.0) ** degree

    kxx, kyy, kxy = kernel(X, X), kernel(Y, Y), kernel(X, Y)
    term_x = (kxx.sum() - np.trace(kxx)) / (n * (n - 1))
    term_y = (kyy.sum() - np.trace(kyy)) / (m * (m - 1))
    return float(term_x + term_y - 2.0 * kxy.mean())


def fid(x, y) -> float | None:
    X, Y = _unit(x), _unit(y)
    if len(X) < 2 or len(Y) < 2:
        return None
    mu_x, mu_y = X.mean(axis=0), Y.mean(axis=0)
    cov_x, cov_y = np.cov(X, rowvar=False), np.cov(Y, rowvar=False)
    eigenvalues = np.linalg.eigvals(cov_x @ cov_y)
    trace_sqrt = np.sum(np.sqrt(np.clip(eigenvalues.real, 0.0, None)))
    diff = mu_x - mu_y
    return float(diff @ diff + np.trace(cov_x) + np.trace(cov_y) - 2.0 * trace_sqrt)


def embedding_distribution_metrics(answer_vectors, reference_vectors) -> dict:
    n, dim = len(answer_vectors), len(answer_vectors[0])
    return {
        "kid": kid(answer_vectors, reference_vectors),
        "fid": fid(answer_vectors, reference_vectors),
        "fid_reliable": n >= dim and len(reference_vectors) >= dim,
        "embedding_dim": dim,
        "n_embedded": n,
    }
