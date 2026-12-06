"""Nombres de métricas agrupados. Sin imports pesados para poder usarse desde cualquier módulo."""

RETRIEVAL_METRICS = (
    "precision_at_k",
    "recall_at_k",
    "hit_rate",
    "mrr",
    "ndcg_at_k",
    "average_precision",
    "retrieval_empty",  # solo unanswerable: 1.0 si no se recuperó nada (lo deseable)
)
HEURISTIC_METRICS = (
    "abstained",
    "correct_abstention",  # solo unanswerable
    "false_abstention",  # solo single_document / multi_document
    "contradiction_flagged",  # solo contradictory
)
LEXICAL_METRICS = (
    "token_f1",
    "js_ref_answer",
    "kl_ref_to_answer",
    "kl_answer_to_ref",
    "kl_answer_vs_context",
)
EMBEDDING_METRICS = ("semantic_similarity",)
JUDGE_METRICS = ("faithfulness", "answer_relevancy", "answer_correctness")
RAGAS_METRICS = (
    "ragas_faithfulness",
    "ragas_answer_relevancy",
    "ragas_context_recall",
    "ragas_context_precision",
    "ragas_factual_correctness",
)
METRIC_NAMES = (
    RETRIEVAL_METRICS
    + HEURISTIC_METRICS
    + LEXICAL_METRICS
    + EMBEDDING_METRICS
    + JUDGE_METRICS
    + RAGAS_METRICS
)
