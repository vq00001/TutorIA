"""Carga el corpus y evalúa recuperación y respuestas contra una DB pgvector aislada."""

from __future__ import annotations

import argparse
import json
import math
import os
import statistics
import sys
import time
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from sqlalchemy.engine import Engine

from backend.core.config import Config
from backend.experiments.rag_quality.cache import DiskCache
from backend.experiments.rag_quality.data import load_cases, load_chunks
from backend.experiments.rag_quality.db import (
    cached_embed,
    database_engine,
    index_chunks,
    initialize_database,
    search_chunks,
)
from backend.experiments.rag_quality.generation import PROMPT_MODES, build_prompt, generate
from backend.experiments.rag_quality.judge import judge_answer
from backend.experiments.rag_quality.metrics import JUDGE_METRICS, METRIC_NAMES
from backend.experiments.rag_quality.metrics.abstention import abstention_metrics
from backend.experiments.rag_quality.metrics.embedding import (
    MIN_SET_SIZE,
    cosine_similarity,
    embedding_distribution_metrics,
)
from backend.experiments.rag_quality.metrics.lexical import (
    lexical_corpus_metrics,
    lexical_metrics,
)
from backend.experiments.rag_quality.metrics.retrieval import retrieval_metrics
from backend.experiments.rag_quality.metrics.stats import (
    auc,
    best_threshold,
    bootstrap_ci,
    percentile,
    rates_at,
)
from backend.experiments.rag_quality.report import metric_text, write_markdown

EMBEDDINGS_ALIAS = "embeddings"  # alias del AI gateway (litellm.yaml)


_VERBOSE = True  # --quiet desactiva las líneas por caso


def log(message: str) -> None:
    """Línea de progreso con hora; flush para verla en vivo en `docker compose logs -f`."""
    print(f"[{time.strftime('%H:%M:%S')}] {message}", flush=True)


def _duration(seconds: float) -> str:
    seconds = int(max(seconds, 0))
    hours, rest = divmod(seconds, 3600)
    minutes, secs = divmod(rest, 60)
    return f"{hours}h{minutes:02d}m" if hours else f"{minutes}m{secs:02d}s"


def _case_line(done: int, total: int, record: dict[str, Any], elapsed: float) -> str:
    timings = record["timings_seconds"]
    metrics = record["metrics"]
    parts = [f"{len(record['retrieved_files'])} hits"]
    if metrics.get("hit_rate") is not None:
        parts.append("acierto" if metrics["hit_rate"] else "FALLO recuperación")
    if metrics.get("retrieval_empty") is not None:
        parts.append("sin hits" if metrics["retrieval_empty"] else "trajo ruido")
    if metrics.get("abstained"):
        parts.append("se abstuvo")
    cached = " (caché)" if timings["generation_cache_hit"] else ""
    parts.append(f"gen {timings['generation']:.1f}s{cached}")
    if timings["judge"]:
        parts.append(f"juez {timings['judge']:.1f}s")
    if record["generation_error"]:
        parts.append(f"ERROR GENERACIÓN: {record['generation_error'][:80]}")
    if record["judge_error"]:
        parts.append(f"ERROR JUEZ: {record['judge_error'][:80]}")
    eta = elapsed / done * (total - done)
    return (
        f"  [{done}/{total}] {record['id']} ({record['category']}) | "
        + " | ".join(parts)
        + f" | quedan ~{_duration(eta)}"
    )


def _error_text(error: Exception) -> str:
    return f"{type(error).__name__}: {error}"


def threshold_analysis(
    engine: Engine, cases: list[dict[str, Any]], vectors: list[list[float]], thresholds: list[float]
) -> dict[str, Any]:
    """¿Puede un umbral de similitud separar preguntas con respuesta de las que no la tienen?"""
    answerable: list[float | None] = []
    unanswerable: list[float | None] = []
    with engine.connect() as connection:
        for case, vector in zip(cases, vectors, strict=True):
            hits = search_chunks(connection, vector, top_k=1, threshold=-1.0)
            score = float(hits[0]["score"]) if hits else None
            (unanswerable if case["category"] == "unanswerable" else answerable).append(score)
    pos = [s for s in answerable if s is not None]
    neg = [s for s in unanswerable if s is not None]
    rows = []
    for threshold in thresholds:
        tpr, tnr = rates_at(answerable, unanswerable, threshold)
        rows.append({"threshold": threshold, "tpr": tpr, "tnr": tnr})
    return {
        "auc": auc(pos, neg),
        "best": best_threshold(pos, neg),
        "answerable_n": len(answerable),
        "unanswerable_n": len(unanswerable),
        "at_thresholds": rows,
    }


def _run_case(
    connection,
    case: dict[str, Any],
    vector: list[float],
    config: Config,
    *,
    top_k: int,
    threshold: float,
    judge_model: str | None,
    prompt_mode: str,
    cache: DiskCache,
) -> tuple[dict[str, Any], list[str]]:
    started = time.perf_counter()
    hits = search_chunks(connection, vector, top_k=top_k, threshold=threshold)
    retrieval_seconds = time.perf_counter() - started

    prompt, _ = build_prompt(case["question"], hits, prompt_mode)
    context_texts = [hit["chunk_text"] for hit in hits]
    answer = generation_error = None
    generation_seconds, cache_hit = 0.0, False
    try:
        generated = generate(config, prompt, cache)
        answer = generated["text"]
        generation_seconds, cache_hit = generated["seconds"], generated["cache_hit"]
    except Exception as error:  # noqa: BLE001 - un fallo de un caso no debe abortar el barrido
        generation_error = _error_text(error)

    metrics: dict[str, float | None] = retrieval_metrics(case, hits, top_k)
    metrics.update(abstention_metrics(case["category"], answer))
    if answer is not None:
        metrics.update(lexical_metrics(answer, case["reference_answer"], context_texts))

    judge_error, judge_seconds = None, 0.0
    if judge_model is not None:
        if answer is None:
            metrics.update(dict.fromkeys(JUDGE_METRICS))
        else:
            judge_started = time.perf_counter()
            try:
                metrics.update(
                    judge_answer(
                        config, case, answer, [f"{h['title']}\n{h['chunk_text']}" for h in hits],
                        model=judge_model, cache=cache,
                    )
                )
            except Exception as error:  # noqa: BLE001
                metrics.update(dict.fromkeys(JUDGE_METRICS))
                judge_error = _error_text(error)
            judge_seconds = time.perf_counter() - judge_started

    record = {
        "id": case["id"],
        "category": case["category"],
        "question": case["question"],
        "reference_answer": case["reference_answer"],
        "answer": answer,
        "generation_error": generation_error,
        "judge_error": judge_error,
        "retrieved_files": [
            {
                "document_id": hit["document_id"],
                "filename": hit["filename"],
                "title": hit["title"],
                "score": float(hit["score"]),
                "chunk_id": hit["chunk_id"],
            }
            for hit in hits
        ],
        "metrics": metrics,
        "timings_seconds": {
            "retrieval": round(retrieval_seconds, 3),
            "generation": round(generation_seconds, 3),  # latencia de la llamada original
            "generation_cache_hit": cache_hit,
            "judge": round(judge_seconds, 3),
            "total": round(retrieval_seconds + generation_seconds + judge_seconds, 3),
        },
    }
    return record, context_texts


def _set_level(entries: list[dict[str, Any]]) -> dict[str, Any]:
    if not entries:
        return {"n": 0}
    metrics = lexical_corpus_metrics([(e["answer"], e["reference"]) for e in entries])
    with_vectors = [e for e in entries if e["answer_vector"] is not None]
    if len(with_vectors) >= MIN_SET_SIZE:
        metrics.update(
            embedding_distribution_metrics(
                [e["answer_vector"] for e in with_vectors],
                [e["reference_vector"] for e in with_vectors],
            )
        )
    return metrics


def summarize(records: list[dict[str, Any]]) -> dict[str, Any]:
    def aggregate(items: list[dict[str, Any]]):
        means, intervals = {}, {}
        for name in METRIC_NAMES:
            values = [r["metrics"][name] for r in items if r["metrics"].get(name) is not None]
            means[name] = statistics.mean(values) if values else None
            intervals[name] = bootstrap_ci(values)
        return means, intervals

    def stage(name: str) -> dict[str, float | None]:
        values = [r["timings_seconds"][name] for r in records]
        return {"p50": percentile(values, 0.5), "p95": percentile(values, 0.95)}

    grouped: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for record in records:
        grouped[record["category"]].append(record)
    means, intervals = aggregate(records)
    return {
        "case_count": len(records),
        "metrics": means,
        "metrics_ci": intervals,
        "latency": {s: stage(s) for s in ("retrieval", "generation", "judge", "total")},
        "by_category": {
            category: {"case_count": len(items), "metrics": aggregate(items)[0]}
            for category, items in sorted(grouped.items())
        },
        "cases": records,
    }


def run_experiments(
    engine: Engine,
    cases: list[dict[str, Any]],
    config: Config,
    *,
    top_ks: list[int],
    thresholds: list[float],
    judge_model: str | None,
    prompt_mode: str,
    cache: DiskCache,
    ragas_model: str | None,
    ragas_language: str | None,
) -> tuple[list[dict[str, Any]], dict[str, Any], float]:
    started = time.perf_counter()
    log(f"Embeddings de {len(cases)} preguntas y {len(cases)} referencias...")
    question_vectors = cached_embed(config, [c["question"] for c in cases], cache)
    reference_vectors = cached_embed(config, [c["reference_answer"] for c in cases], cache)
    query_embedding_seconds = time.perf_counter() - started
    log(f"Embeddings listos en {query_embedding_seconds:.1f}s. Analizando separabilidad del umbral...")
    analysis = threshold_analysis(engine, cases, question_vectors, thresholds)
    if analysis["auc"] is not None:
        log(f"AUC del score top-1 = {analysis['auc']:.3f}; umbral óptimo = "
            f"{analysis['best']['threshold']:.3f}")

    total_configs = len(top_ks) * len(thresholds)
    config_number = 0
    results = []
    for top_k in top_ks:
        for threshold in thresholds:
            config_number += 1
            config_started = time.perf_counter()
            log(f"=== Configuración {config_number}/{total_configs}: top_k={top_k} "
                f"umbral={threshold:.2f} ({len(cases)} casos) ===")
            records, contexts = [], []
            with engine.connect() as connection:
                for case, vector in zip(cases, question_vectors, strict=True):
                    record, context_texts = _run_case(
                        connection, case, vector, config, top_k=top_k, threshold=threshold,
                        judge_model=judge_model, prompt_mode=prompt_mode, cache=cache,
                    )
                    records.append(record)
                    contexts.append(context_texts)
                    done = len(records)
                    if _VERBOSE or done == len(cases) or record["generation_error"]:
                        log(_case_line(done, len(cases), record,
                                       time.perf_counter() - config_started))

            answered = [i for i, r in enumerate(records) if r["answer"] is not None]
            answer_vectors: dict[int, list[float]] = {}
            embedding_error = ragas_error = None
            if answered:
                log(f"Embeddings de {len(answered)} respuestas (similitud semántica, KID/FID)...")
                try:
                    vectors = cached_embed(config, [records[i]["answer"] for i in answered], cache)
                    answer_vectors = dict(zip(answered, vectors, strict=True))
                    for i, vector in answer_vectors.items():
                        records[i]["metrics"]["semantic_similarity"] = cosine_similarity(
                            vector, reference_vectors[i]
                        )
                except Exception as error:  # noqa: BLE001
                    embedding_error = _error_text(error)

                if ragas_model is not None:
                    log(f"Ragas sobre {len(answered)} muestras (puede tardar bastante)...")
                    try:
                        from backend.experiments.rag_quality.metrics.ragas_adapter import (
                            ragas_scores,
                        )

                        scores = ragas_scores(
                            [
                                {
                                    "question": cases[i]["question"],
                                    "answer": records[i]["answer"],
                                    "contexts": contexts[i],
                                    "reference": cases[i]["reference_answer"],
                                }
                                for i in answered
                            ],
                            judge_model=ragas_model,
                            embed_model=EMBEDDINGS_ALIAS,  # mismo alias que usa integrations/embeddings.py
                            language=ragas_language,
                        )
                        for i, row in zip(answered, scores, strict=True):
                            records[i]["metrics"].update(row)
                    except Exception as error:  # noqa: BLE001
                        ragas_error = _error_text(error)

            entries = [
                {
                    "category": records[i]["category"],
                    "answer": records[i]["answer"],
                    "reference": cases[i]["reference_answer"],
                    "answer_vector": answer_vectors.get(i),
                    "reference_vector": reference_vectors[i],
                }
                for i in answered
            ]
            by_category: dict[str, list[dict[str, Any]]] = defaultdict(list)
            for entry in entries:
                by_category[entry["category"]].append(entry)
            for label, error in (("embeddings", embedding_error), ("Ragas", ragas_error)):
                if error:
                    log(f"AVISO: falló {label}: {error[:200]}")
            summary = summarize(records)
            log(f"Configuración {config_number}/{total_configs} terminada en "
                f"{_duration(time.perf_counter() - config_started)}: "
                + " | ".join(
                    f"{name}={summary['metrics'][name]:.3f}"
                    for name in ("hit_rate", "recall_at_k", "mrr", "correct_abstention",
                                 "false_abstention", "token_f1", "semantic_similarity",
                                 "answer_correctness")
                    if summary["metrics"].get(name) is not None
                ))
            results.append(
                {
                    "config": {"top_k": top_k, "similarity_threshold": threshold},
                    **summary,
                    "set_metrics": {
                        "overall": _set_level(entries),
                        "by_category": {c: _set_level(items) for c, items in by_category.items()},
                    },
                    "embedding_error": embedding_error,
                    "ragas_error": ragas_error,
                }
            )
    return results, analysis, query_embedding_seconds


def _parse_values(value: str, *, integer: bool) -> list[int] | list[float]:
    try:
        values = [int(v.strip()) if integer else float(v.strip()) for v in value.split(",")]
    except ValueError:
        kind = "enteros" if integer else "números"
        raise argparse.ArgumentTypeError(
            f"Se esperaba una lista de {kind} separada por comas."
        ) from None
    if not values or len(set(values)) != len(values):
        raise argparse.ArgumentTypeError("La lista no puede estar vacía ni contener duplicados.")
    return values


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--top-k", help="Valores top-k separados por comas (1-12).")
    parser.add_argument("--threshold", help="Umbrales separados por comas (0-1).")
    parser.add_argument("--no-judge", action="store_true", help="Omite el juez LLM simple.")
    parser.add_argument("--judge-model", default=os.getenv("EVAL_JUDGE_MODEL") or None,
                        help="Modelo juez (por defecto MODEL_LLM; mejor uno distinto).")
    parser.add_argument("--ragas", action="store_true", help="Calcula métricas de Ragas.")
    parser.add_argument("--ragas-language", default=None,
                        help="Adapta los prompts de Ragas a este idioma (p. ej. spanish).")
    parser.add_argument("--prompt-mode", choices=PROMPT_MODES, default="strict")
    parser.add_argument("--no-cache", action="store_true", help="Ignora y no escribe la caché.")
    parser.add_argument("--quiet", action="store_true",
                        help="Solo etapas y resúmenes; sin una línea por caso.")
    parser.add_argument("--cache-dir", type=Path,
                        default=Path(os.getenv("EXPERIMENT_CACHE_DIR", "/cache")))
    parser.add_argument("--output", type=Path, default=Path("/results"))
    args = parser.parse_args()

    global _VERBOSE
    _VERBOSE = not args.quiet
    log("Validando datos...")
    chunks, chunks_hash = load_chunks()
    document_ids = {c["document_id"] for c in chunks}
    filenames = {c["filename"] for c in chunks}
    cases, cases_hash = load_cases(filenames=filenames, document_ids=document_ids)
    config = Config.from_env()
    try:
        top_ks = _parse_values(args.top_k, integer=True) if args.top_k else [config.retrieval_limit]
        thresholds = (
            _parse_values(args.threshold, integer=False)
            if args.threshold
            else [config.similarity_threshold]
        )
    except argparse.ArgumentTypeError as error:
        parser.error(str(error))
    if any(not 1 <= k <= 12 for k in top_ks):
        parser.error("--top-k debe estar entre 1 y 12.")
    if any(not math.isfinite(t) or not 0 <= t <= 1 for t in thresholds):
        parser.error("--threshold debe estar entre 0 y 1.")

    judge_model = None if args.no_judge else (args.judge_model or config.model_llm)
    ragas_model = (args.judge_model or config.model_llm) if args.ragas else None
    for model in {judge_model, ragas_model} - {None}:
        if model == config.model_llm:
            print(f"Aviso: el juez ({model}) es el mismo modelo que genera; hay sesgo de "
                  "auto-preferencia. Define EVAL_JUDGE_MODEL con otro modelo.", file=sys.stderr)
    cache = DiskCache(None if args.no_cache else args.cache_dir)
    log(f"{len({c['filename'] for c in chunks})} documentos, {len(chunks)} chunks, {len(cases)} casos | "
        f"top_k={top_ks} umbrales={thresholds} | prompt={args.prompt_mode} | "
        f"juez={judge_model or 'desactivado'} | ragas={'sí' if ragas_model else 'no'} | "
        f"caché={'desactivada' if args.no_cache else args.cache_dir}")

    engine = database_engine()
    started_at = datetime.now(timezone.utc)
    try:
        initialize_database(engine)
        log(f"Indexando {len(chunks)} chunks en pgvector...")
        indexing_seconds = index_chunks(engine, chunks, config, cache)
        log(f"Indexado en {indexing_seconds:.1f}s")
        results, analysis, query_embedding_seconds = run_experiments(
            engine, cases, config, top_ks=top_ks, thresholds=thresholds,
            judge_model=judge_model, prompt_mode=args.prompt_mode, cache=cache,
            ragas_model=ragas_model, ragas_language=args.ragas_language,
        )
    finally:
        engine.dispose()

    all_cases = [case for result in results for case in result["cases"]]
    report = {
        "started_at": started_at.isoformat(),
        "document_count": len(filenames),
        "chunk_count": len(chunks),
        "case_count": len(cases),
        "prompt_mode": args.prompt_mode,
        "generation_error_count": sum(c["generation_error"] is not None for c in all_cases),
        "judge_error_count": sum(c["judge_error"] is not None for c in all_cases),
        "ragas_error_count": sum(r["ragas_error"] is not None for r in results),
        "chunks_sha256": chunks_hash,
        "cases_sha256": cases_hash,
        "indexing_seconds": round(indexing_seconds, 3),
        "query_embedding_seconds": round(query_embedding_seconds, 3),
        "model_embed": config.model_embed,
        "model_llm": config.model_llm,
        "judge_model": judge_model,
        "ragas_enabled": ragas_model is not None,
        "judge_note": (
            "Las puntuaciones de juez/Ragas son estimaciones LLM; contrasta una muestra "
            "manualmente. Las métricas léxicas y de embeddings no usan juez."
            if judge_model or ragas_model
            else "Sin juez LLM: solo métricas de recuperación, heurísticas, léxicas y de embeddings."
        ),
        "threshold_analysis": analysis,
        "results": results,
    }
    log("Escribiendo informes...")
    args.output.mkdir(parents=True, exist_ok=True)
    name = f"rag-evaluation-{started_at:%Y%m%d-%H%M%S-%f}"
    json_path, markdown_path = args.output / f"{name}.json", args.output / f"{name}.md"
    json_path.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    write_markdown(report, markdown_path)

    for result in results:
        cfg = result["config"]
        print(f"top_k={cfg['top_k']} threshold={cfg['similarity_threshold']:.2f} "
              f"{metric_text(result['metrics'])}")
    print(f"Reporte JSON: {json_path}")
    print(f"Reporte Markdown: {markdown_path}")
    failures = (report["generation_error_count"], report["judge_error_count"],
                report["ragas_error_count"])
    if any(failures):
        print(f"Evaluación incompleta: {failures[0]} errores de generación, {failures[1]} del "
              f"juez, {failures[2]} de Ragas. Revisa los informes.", file=sys.stderr)
        raise SystemExit(1)


if __name__ == "__main__":
    main()