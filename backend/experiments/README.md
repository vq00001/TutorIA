# Experimentos

## Evaluar el sistema RAG

El entorno de `rag_quality/` es independiente de la base de datos de la aplicación:

- Levanta su propio PostgreSQL con pgvector, una red privada y volúmenes propios.
- Levanta Ollama y LiteLLM propios para generar embeddings, respuestas y
  puntuaciones del juez. No conecta con servicios ni con la DB de producción.
- Al empezar, valida los archivos de datos, genera embeddings para todos los
  chunks y reemplaza el índice de la DB experimental.
- Ejecuta todos los casos y guarda un informe JSON y otro Markdown en
  `backend/experiments/rag_quality/results/`.

Desde la raíz del repositorio ejecuta:

```sh
docker compose -f compose.experiments.yaml up --build \
  --abort-on-container-exit --exit-code-from rag-experiments
```

Compose se detiene al terminar el evaluador y devuelve su código de salida. Los
modelos y la DB experimental persisten en volúmenes exclusivos, pero la DB se
recarga desde los archivos en cada ejecución. El primer inicio descarga las
imágenes y modelos de Ollama, por lo que puede tardar. No se debe ejecutar
`docker compose down -v` si se desea conservar los modelos descargados.

### Añadir documentos y chunks

Edita [`rag_quality/data/chunks.json`](rag_quality/data/chunks.json). Cada entrada
representa un archivo y contiene una lista de chunks manuales:

```json
{
  "id": "calculo-integral",
  "filename": "calculo-integral.md",
  "title": "Cálculo integral",
  "chunks": [
    "Primer fragmento del documento.",
    "Segundo fragmento del documento."
  ]
}
```

Los `id` y `filename` deben ser únicos, y cada chunk debe tener texto no vacío.
El identificador del chunk se genera automáticamente a partir del `id` del
documento y su posición. Los archivos no necesitan existir en disco: el texto
de cada chunk es el contenido indexado. Al iniciar el contenedor se generan y
persisten sus embeddings en la DB experimental.

### Añadir casos de prueba

Edita [`rag_quality/data/cases.json`](rag_quality/data/cases.json):

```json
{
  "id": "calculo-01",
  "category": "single_document",
  "question": "¿Qué representa la integral definida?",
  "relevant_files": ["calculo-integral.md"],
  "reference_answer": "Respuesta de referencia revisada manualmente."
}
```

`relevant_files` debe contener los `filename` o `id` de documentos definidos en
`chunks.json`; usa una lista vacía si el corpus no permite responder. Cada
pregunta debe tener una respuesta de referencia y un `id` único. Categorías
admitidas: `single_document`, `multi_document`, `ambiguous`, `unanswerable` y
`contradictory`. Incluye consultas respondibles, multi-documento, ambiguas,
contradictorias y sin respuesta; procura llegar a unas 100 preguntas revisadas
antes de tomar decisiones definitivas.

No es necesario reconstruir la imagen al editar los JSON: `data/` se monta como
solo lectura. Los cambios al código requieren reconstruirla.

### Parámetros y métricas

Por defecto se evalúan todos los casos con `RETRIEVAL_LIMIT` y
`SIMILARITY_THRESHOLD`. Para comparar valores, se puede pasar una grilla:

```sh
docker compose -f compose.experiments.yaml run --build --rm rag-experiments \
  --top-k 2,4,8 --threshold 0.1,0.3,0.5
```

`--top-k` corresponde al máximo de archivos recuperados (1-12) y `--threshold`
al mínimo de similitud (0-1). Cada ejecución vuelve a generar los embeddings del corpus. El Compose usa el
alias `embeddings` de LiteLLM configurado en `backend/ai_gateway/config.yaml`
(por defecto `all-minilm`); cambiar el modelo servido por ese alias no requiere
cambiar los archivos de datos.

Las métricas incluyen Precision@K, Recall@K, MRR y Context Precision calculadas
contra los archivos de referencia, además de Faithfulness, Answer Relevancy y
Answer Correctness puntuadas por un juez LLM. El juez usa `MODEL_LLM` por
defecto; se puede seleccionar con `EVAL_JUDGE_MODEL` o `--judge-model`. Usa
`--no-judge` para omitir esas tres métricas. Los scores del juez son estimaciones:
conviene revisar manualmente una muestra. Para consultas sin archivos relevantes,
Recall@K y MRR se informan como `null`.

El Compose de experimentos usa la misma configuración de modelos que el proyecto
(`MODEL_LLM`, `MODEL_EMBED` y las claves opcionales de proveedores externos), pero
sus servicios y datos quedan aislados. Para Ollama con NVIDIA, añade
`-f compose.nvidia.yaml` al comando de Compose.

Ejecuta `make -C backend calibrate` desde la raíz para estimar
`TOKEN_ESTIMATE_RATIO` con Ollama. Instala primero el entorno con
`make -C backend install`.

Las pruebas aisladas de extracción, consolidación y prerrequisitos del grafo
están en [knowledge_graph/](knowledge_graph/); las recomendaciones basadas en
notas simuladas están en [learning_gaps/](learning_gaps/).
