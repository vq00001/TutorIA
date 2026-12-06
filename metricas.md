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

---

Tu enfoque es sumamente sólido y tiene todo el sentido. Usar una métrica determinista basada en distribuciones como filtro rápido y reproducible antes de pasar a evaluaciones costosas con "LLM-as-a-Judge" es una arquitectura de evaluación híbrida muy inteligente.
Al tener un ground truth (respuestas de referencia), estas métricas te aseguran que, a nivel macro, el modelo en Ollama no ha perdido su estructura, estilo, longitud ni dominio semántico tras un cambio de modelo, cuantización o ajuste de prompts.
Para implementar exactamente el equivalente determinista de FID, KID y KL sobre tus textos usando los embeddings de tu mismo Ollama, estas son las tres opciones matemáticas más limpias y cómo aplicarlas:

1. El equivalente a KID: MMD (Maximum Mean Discrepancy)

Es la opción que te recomiendo elegir como tu métrica determinista principal para un RAG.
• Por qué elegirla sobre FID: El FID asume que tus embeddings siguen una distribución normal multivariada y requiere miles de muestras para que la matriz de covarianza sea estable. El KID (MMD con kernel polinomial o gaussiano) es insesgado y funciona con mucha precisión incluso si tu set de evaluación tiene solo 100 a 500 preguntas.
• Qué te garantiza: Mide la distancia real entre la nube de puntos de tus respuestas ideales y las generadas por Ollama sin hacer suposiciones estadísticas forzadas.

2. El equivalente a FID: Distancia de Fréchet sobre Embeddings (FD)

Si tienes un dataset de prueba grande (más de 1,000 pares de preguntas/respuestas) o usas embeddings de baja dimensión (como 384 o 768 dimensiones):
• Cómo funciona: Calculas la media (μ) y covarianza (Σ) de los vectores de tus respuestas ideales y de las respuestas de tu RAG, y aplicas la fórmula exacta de Fréchet:
\(d^{2}=\|{}\mu _{1}-\mu _{2}\|{}^{2}+\text{Tr}\left(\Sigma _{1}+\Sigma _{2}-2(\Sigma _{1}\Sigma _{2})^{1/2}\right)\)
• Ventaja: Es muy sensible a cambios en la varianza (por ejemplo, si el modelo nuevo empieza a dar respuestas todas iguales o demasiado cortas).

3. El equivalente a KL para distribuciones de texto: MAUVE

Si buscas específicamente la matemática de la divergencia KL aplicada a embeddings de texto, MAUVE (desarrollada por Stanford) es el estándar académico:
• Cómo funciona: Toma los embeddings de ambos conjuntos, los agrupa mediante k-means para discretizar el espacio y calcula una curva de divergencias KL entre ambas distribuciones de clústeres.
• Qué captura: Penaliza tanto si el modelo genera cosas fuera de dominio (baja precisión) como si el modelo se vuelve repetitivo y pierde diversidad (bajo recall).

Cómo integrarlo en tu pipeline de Ollama

La gran ventaja de tu diseño es la velocidad y el determinismo:
1. Extracción rápida: Pasas tus respuestas de referencia y las de tu RAG por un modelo de embeddings local en Ollama (ej. nomic-embed-text o bge-m3, con temperatura 0 en la generación).
2. Gate determinista (FID / KID / MAUVE): Si al cambiar de modelo o modificar el chunking la distancia se dispara fuera de tu umbral, detienes el pipeline ahí mismo sin gastar tiempo ni cómputo en los jueces con IA.
3. Evaluación profunda (LLM-as-a-Judge): Si pasa el filtro de distribución, ejecutas las métricas semánticas (fidelidad al contexto, relevancia, etc.).
Si quieres implementar esto ya mismo en tu flujo, dime:
• ¿Cuántos ejemplos tiene aproximadamente tu dataset de prueba?
• ¿Qué modelo de embeddings tienes cargado en Ollama?
Puedo pasarte el script en Python limpio (usando numpy y scikit-learn o la librería mauve-text) para calcular KID (MMD) y FID directamente con tu Ollama.

