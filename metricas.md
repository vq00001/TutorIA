Métrica	Qué evalúa
Faithfulness	Si la respuesta está respaldada por los documentos recuperados
Answer Relevancy	Si responde realmente a lo que preguntó el usuario
Answer Correctness	Si la respuesta es correcta respecto a una respuesta de referencia
Context Precision	Si los documentos entregados al LLM son realmente relevantes

https://docs.ragas.io/en/latest/concepts/metrics/available_metrics/
https://mlflow.org/docs/latest/genai/eval-monitor/scorers/third-party/ragas/
https://deepeval.com/

Incluye también preguntas que no puedan responderse con tus documentos.

Esto te permitirá medir si tu RAG reconoce cuándo no tiene información suficiente, en lugar de inventar respuestas.

También te recomiendo evaluar distintos escenarios:
- Preguntas cuya respuesta está en un único documento.
- Preguntas que requieren combinar varios documentos.
- Preguntas ambiguas.
- Preguntas sin información disponible.
- Preguntas con información contradictoria.


Si tu objetivo es demostrar cuantitativamente qué tan bueno es tu RAG, empezaría con:
1. Crear un dataset de 100 preguntas evaluadas manualmente.
2. Etiquetar los chunks relevantes para cada pregunta.
3. Ejecutar tu sistema sobre todas las preguntas.
4. Calcular Recall@K y MRR para Retrieval.
5. Utilizar RAGAS para Faithfulness, Answer Relevancy, Context Precision y Answer Correctness.
6. Comparar resultados al modificar embeddings, chunk size, top-k, reranking o prompts.


