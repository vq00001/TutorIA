"""Informe en Markdown."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from backend.experiments.rag_quality.metrics import METRIC_NAMES


def fmt(value: object, digits: int = 3) -> str:
    return f"{value:.{digits}f}" if isinstance(value, (int, float)) else "N/A"


def metric_text(metrics: dict[str, float | None]) -> str:
    return " | ".join(
        f"{name}={metrics[name]:.3f}" for name in METRIC_NAMES if metrics.get(name) is not None
    )


def _ci(interval: list[float] | None) -> str:
    return f"[{interval[0]:.3f}, {interval[1]:.3f}]" if interval else "N/A"


def write_markdown(report: dict[str, Any], path: Path) -> None:
    lines = [
        "# Reporte de evaluación RAG",
        "",
        f"- Fecha: {report['started_at']}",
        f"- Documentos: {report['document_count']} | Chunks: {report['chunk_count']} "
        f"| Casos: {report['case_count']}",
        f"- Modo de prompt: `{report['prompt_mode']}`",
        f"- Errores de generación: {report['generation_error_count']} "
        f"| del juez: {report['judge_error_count']} | de Ragas: {report['ragas_error_count']}",
        f"- Modelo de embeddings: `{report['model_embed']}`",
        f"- Modelo de respuesta: `{report['model_llm']}`",
        f"- Modelo juez: `{report['judge_model'] or 'desactivado'}`",
        f"- Ragas: {'activado' if report['ragas_enabled'] else 'desactivado'}",
        f"- SHA-256 chunks: `{report['chunks_sha256']}`",
        f"- SHA-256 casos: `{report['cases_sha256']}`",
        f"- Nota: {report['judge_note']}",
        "",
    ]
    analysis = report["threshold_analysis"]
    lines += ["## Separabilidad del umbral (answerable vs unanswerable)", ""]
    if analysis["auc"] is None:
        lines += ["Necesita casos answerable y unanswerable para calcularse.", ""]
    else:
        best = analysis["best"]
        lines += [
            f"- AUC del score top-1: {fmt(analysis['auc'])} "
            f"({analysis['answerable_n']} answerable, {analysis['unanswerable_n']} unanswerable)",
            f"- Umbral con mejor exactitud balanceada: {fmt(best['threshold'])} "
            f"(TPR={fmt(best['tpr'])}, TNR={fmt(best['tnr'])})",
            "",
            "| Umbral | Answerables con ≥1 hit (TPR) | Unanswerables sin hits (TNR) |",
            "|---:|---:|---:|",
        ]
        lines += [
            f"| {row['threshold']:.2f} | {fmt(row['tpr'])} | {fmt(row['tnr'])} |"
            for row in analysis["at_thresholds"]
        ]
        lines.append("")

    lines += [
        "## Resultados por configuración",
        "",
        "| top-k | Umbral | Métricas promedio |",
        "|---:|---:|---|",
    ]
    for result in report["results"]:
        cfg = result["config"]
        lines.append(
            f"| {cfg['top_k']} | {cfg['similarity_threshold']:.2f} | "
            f"{metric_text(result['metrics'])} |"
        )

    for result in report["results"]:
        cfg = result["config"]
        categories = list(result["by_category"])
        lines += [
            "",
            f"## top-k={cfg['top_k']}, umbral={cfg['similarity_threshold']:.2f}",
            "",
            "### Métricas por caso (media; IC95% por bootstrap sobre casos)",
            "",
            "| Métrica | Global | IC95% | " + " | ".join(categories) + " |",
            "|---|---:|---:|" + "---:|" * len(categories),
        ]
        for name in METRIC_NAMES:
            if result["metrics"].get(name) is None:
                continue
            row = [fmt(result["by_category"][c]["metrics"].get(name)) for c in categories]
            lines.append(
                f"| {name} | {fmt(result['metrics'][name])} "
                f"| {_ci(result['metrics_ci'].get(name))} | " + " | ".join(row) + " |"
            )

        lines += [
            "",
            "### Distribución a nivel de conjunto (respuestas vs. referencias)",
            "",
            "| Grupo | n | JS léxico | KL ref→resp | KL resp→ref | KID | FID | FID fiable |",
            "|---|---:|---:|---:|---:|---:|---:|---|",
        ]
        groups = {"global": result["set_metrics"]["overall"], **{
            c: result["set_metrics"]["by_category"][c] for c in categories
            if c in result["set_metrics"]["by_category"]
        }}
        for group, m in groups.items():
            lines.append(
                f"| {group} | {m.get('n', 0)} | {fmt(m.get('js_corpus'))} "
                f"| {fmt(m.get('kl_ref_to_answer_corpus'))} "
                f"| {fmt(m.get('kl_answer_to_ref_corpus'))} | {fmt(m.get('kid'), 4)} "
                f"| {fmt(m.get('fid'))} | {m.get('fid_reliable', 'N/A')} |"
            )

        latency = result["latency"]
        lines += [
            "",
            "### Latencia (s)",
            "",
            "| Etapa | p50 | p95 |",
            "|---|---:|---:|",
        ] + [
            f"| {stage} | {fmt(values['p50'])} | {fmt(values['p95'])} |"
            for stage, values in latency.items()
        ]
        for label, key in (("embeddings", "embedding_error"), ("Ragas", "ragas_error")):
            if result.get(key):
                lines += ["", f"> Error de {label}: {result[key]}"]
    lines.append("")
    path.write_text("\n".join(lines), encoding="utf-8")
