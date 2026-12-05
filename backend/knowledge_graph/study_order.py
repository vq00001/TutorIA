"""Orden de estudio a partir de las dependencias visibles del grafo."""

from collections.abc import Iterable, Mapping
from heapq import heapify, heappop, heappush
from typing import Literal
from uuid import UUID

NodeKey = tuple[Literal["course", "personal"], UUID]


class PrerequisiteCycle(ValueError):
    pass


def topological_study_order(
    labels: Mapping[NodeKey, str], prerequisites: Iterable[tuple[NodeKey, NodeKey]]
) -> list[NodeKey]:
    """Ordena por dependencias y desempata por nombre normalizado, origen e ID."""
    incoming = dict.fromkeys(labels, 0)
    dependents: dict[NodeKey, set[NodeKey]] = {node: set() for node in labels}
    for source, target in prerequisites:
        # Las aristas se leen después de los nodos y pueden incluir cambios concurrentes.
        if source not in labels or target not in labels or target in dependents[source]:
            continue
        dependents[source].add(target)
        incoming[target] += 1

    available = [(labels[node], node) for node, count in incoming.items() if count == 0]
    heapify(available)
    ordered = []
    while available:
        _, node = heappop(available)
        ordered.append(node)
        for dependent in dependents[node]:
            incoming[dependent] -= 1
            if incoming[dependent] == 0:
                heappush(available, (labels[dependent], dependent))

    if len(ordered) != len(labels):
        raise PrerequisiteCycle("PREREQUISITE_CYCLE")
    return ordered
