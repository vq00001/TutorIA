from unittest import TestCase

from backend.rag.chunking import split_children


class SplitChildrenTest(TestCase):
    def test_merges_short_tail_into_only_preceding_chunk(self):
        text = "uno dos tres cuatro. final"

        chunks = split_children(text, target=5, overlap_ratio=0, token_ratio=1)

        self.assertEqual(chunks, ["uno dos tres cuatro.\n\nfinal"])

    def test_merges_short_tail_without_overwriting_earlier_chunks(self):
        initial = "cinco seis siete ocho nueve"
        text = f"{initial}\n\nuno dos tres cuatro. final"

        chunks = split_children(text, target=5, overlap_ratio=0, token_ratio=1)

        self.assertEqual(chunks, [initial, "uno dos tres cuatro.\n\nfinal"])
