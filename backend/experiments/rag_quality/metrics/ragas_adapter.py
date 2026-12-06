"""Adaptador opcional a Ragas, apuntando al AI gateway (LiteLLM, API compatible con OpenAI).

Escrito contra Ragas 0.3.x (API `EvaluationDataset` + `evaluate`). La API de Ragas cambia entre
versiones: fija la versión en el Dockerfile y revisa este archivo al actualizar.
"""

from __future__ import annotations

import asyncio
import math
import os
import sys
from typing import Any

TIMEOUT_SECONDS = 360


def _as_score(value: Any) -> float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    return float(value) if math.isfinite(value) else None


def ragas_scores(
    rows: list[dict[str, Any]],
    *,
    judge_model: str,
    embed_model: str,
    language: str | None = None,
) -> list[dict[str, float | None]]:
    """rows: [{question, answer, contexts, reference}]. Devuelve un dict de métricas por fila."""
    try:
        from langchain_openai import ChatOpenAI, OpenAIEmbeddings
        from ragas import EvaluationDataset, evaluate
        from ragas.embeddings import LangchainEmbeddingsWrapper
        from ragas.llms import LangchainLLMWrapper
        from ragas.metrics import (
            FactualCorrectness,
            Faithfulness,
            LLMContextPrecisionWithReference,
            LLMContextRecall,
            ResponseRelevancy,
        )
        from ragas.run_config import RunConfig
    except ImportError as error:
        raise RuntimeError(
            "Ragas no está instalado. Construye la imagen con --build-arg INSTALL_RAGAS=true."
        ) from error

    base_url = os.environ["AI_GATEWAY_URL"].rstrip("/") + "/v1"
    api_key = os.environ["AI_GATEWAY_API_KEY"]
    llm = LangchainLLMWrapper(
        ChatOpenAI(
            model=judge_model,
            base_url=base_url,
            api_key=api_key,
            temperature=0,
            timeout=TIMEOUT_SECONDS,
            max_retries=2,
        )
    )
    embeddings = LangchainEmbeddingsWrapper(
        OpenAIEmbeddings(
            model=embed_model,
            base_url=base_url,
            api_key=api_key,
            check_embedding_ctx_length=False,  # los modelos no-OpenAI no usan tiktoken
        )
    )
    metrics = {
        "ragas_faithfulness": Faithfulness(),
        "ragas_answer_relevancy": ResponseRelevancy(),
        "ragas_context_recall": LLMContextRecall(),
        "ragas_context_precision": LLMContextPrecisionWithReference(),
        "ragas_factual_correctness": FactualCorrectness(),
    }

    if language:
        async def adapt() -> None:
            for metric in metrics.values():
                adapted = await metric.adapt_prompts(language, llm)
                metric.set_prompts(**adapted)

        try:
            asyncio.run(adapt())
        except Exception as error:  # noqa: BLE001 - la adaptación es opcional
            print(f"Aviso: no se pudieron adaptar los prompts de Ragas a {language}: {error}",
                  file=sys.stderr)

    dataset = EvaluationDataset.from_list(
        [
            {
                "user_input": row["question"],
                "response": row["answer"],
                "retrieved_contexts": row["contexts"],
                "reference": row["reference"],
            }
            for row in rows
        ]
    )
    result = evaluate(
        dataset=dataset,
        metrics=list(metrics.values()),
        llm=llm,
        embeddings=embeddings,
        run_config=RunConfig(timeout=TIMEOUT_SECONDS, max_workers=4),
        raise_exceptions=False,
        show_progress=False,
    )
    by_ragas_name = {metric.name: key for key, metric in metrics.items()}
    return [
        {by_ragas_name[name]: _as_score(value) for name, value in sample.items()
         if name in by_ragas_name}
        for sample in result.scores
    ]
