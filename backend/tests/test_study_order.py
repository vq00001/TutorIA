from unittest import TestCase
from uuid import UUID

from backend.knowledge_graph.study_order import PrerequisiteCycle, topological_study_order


class StudyOrderTest(TestCase):
    def assert_respects_prerequisites(self, labels, edges, order):
        self.assertCountEqual(order, labels.keys())
        positions = {node: index for index, node in enumerate(order)}
        for source, target in edges:
            self.assertLess(positions[source], positions[target], (source, target))

    def test_small_graph_with_a_duplicate_and_an_isolated_node(self):
        limits = ("course", UUID(int=1))
        practice = ("personal", UUID(int=1))
        derivatives = ("course", UUID(int=2))
        integrals = ("course", UUID(int=3))
        vectors = ("course", UUID(int=4))
        labels = {
            integrals: "integrales",
            practice: "límites",
            derivatives: "derivadas",
            limits: "límites",
            vectors: "vectores",
        }
        edges = [(limits, derivatives), (practice, derivatives), (derivatives, integrals)]
        order = topological_study_order(labels, [*edges, edges[0]])

        self.assertEqual(order, [limits, practice, derivatives, integrals, vectors])
        self.assert_respects_prerequisites(labels, edges, order)

    def test_medium_graph_with_six_parallel_branches(self):
        layers = [
            [("course", UUID(int=level * 6 + branch)) for branch in range(6)]
            for level in range(4)
        ]
        labels = {
            node: f"nivel-{4 - level}-{branch}"
            for level, layer in enumerate(layers)
            for branch, node in enumerate(layer)
        }
        edges = [
            (source, target)
            for previous, following in zip(layers, layers[1:])
            for source in previous
            for target in following
        ]
        order = topological_study_order(dict(reversed(list(labels.items()))), reversed(edges))

        self.assertEqual(order, [node for layer in layers for node in layer])
        self.assert_respects_prerequisites(labels, edges, order)

    def test_large_graph_with_two_thousand_nodes(self):
        width = 40
        nodes = [("course", UUID(int=index)) for index in range(2000)]
        labels = {node: "tema" for node in nodes}
        horizontal = [(nodes[index - 1], node) for index, node in enumerate(nodes) if index % width]
        vertical = list(zip(nodes, nodes[width:]))
        edges = horizontal + vertical
        order = topological_study_order(labels, edges)
        reordered = topological_study_order(dict(reversed(list(labels.items()))), reversed(edges))

        self.assertEqual(order, nodes)
        self.assertEqual(reordered, order)
        self.assert_respects_prerequisites(labels, edges, order)

    def test_cycle_in_one_component_prevents_returning_a_partial_order(self):
        first, second, independent = [("course", UUID(int=index)) for index in range(3)]
        labels = {first: "límites", second: "derivadas", independent: "ecuaciones"}

        with self.assertRaisesRegex(PrerequisiteCycle, "PREREQUISITE_CYCLE"):
            topological_study_order(labels, [(first, second), (second, first)])

    def test_empty_graph_and_dependencies_to_unavailable_nodes(self):
        visible, unavailable = [("course", UUID(int=index)) for index in range(2)]
        self.assertEqual(topological_study_order({}, []), [])
        self.assertEqual(
            topological_study_order({visible: "límites"}, [(unavailable, visible)]), [visible]
        )
