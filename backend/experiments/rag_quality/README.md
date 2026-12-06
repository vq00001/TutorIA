# Evaluación de calidad del RAG (`rag_quality`)

Banco de experimentos para medir, de forma reproducible, **qué tan bien recupera** y **qué tan bien responde** el sistema RAG. Corre en Docker Compose contra una base **pgvector aislada** (nunca toca la de producción), usa el AI gateway (LiteLLM) para los modelos y deja informes en JSON y Markdown.

Qué evalúa:

| Capa | Pregunta que responde | Métricas |
|---|---|---|
| Recuperación | ¿Trae los documentos correctos y en buena posición? | precision@k, recall@k, hit rate, MRR, nDCG@k, average precision, separabilidad del umbral |
| Comportamiento | ¿Se abstiene cuando debe? ¿Señala contradicciones? | abstención correcta/falsa, contradicción señalada |
| Texto (sin juez) | ¿La respuesta se parece léxica y semánticamente a la referencia? | token F1, JS, KL, similitud semántica, KID, FID |
| Calidad (con juez) | ¿Es fiel, pertinente y correcta? | faithfulness, answer relevancy, answer correctness (juez simple) y métricas de Ragas (opcional) |

---

## 1. Estructura de la carpeta

```
backend/experiments/rag_quality/
├── Dockerfile              Imagen del runner (instala deps; Ragas opcional)
├── litellm.yaml            Alias de modelos del gateway (chat, embeddings, judge)
├── README.md
├── evaluate.py             Punto de entrada: CLI y orquestación del experimento
├── data.py                 Carga y validación de data/chunks.json y data/cases.json
├── db.py                   Esquema pgvector, indexado, búsqueda y embeddings con caché
├── generation.py           Prompt de generación (modos strict/open) y llamada al LLM con caché
├── judge.py                Juez LLM simple (una llamada, tres puntuaciones)
├── cache.py                Caché en disco (un JSON por clave)
├── report.py               Generación del informe Markdown
├── metrics/
│   ├── __init__.py         Nombres de métricas agrupados (única fuente de verdad)
│   ├── retrieval.py        Métricas de ranking (deterministas)
│   ├── abstention.py       Heurísticas de abstención y contradicción (regex)
│   ├── lexical.py          Divergencias sobre distribución de palabras
│   ├── embedding.py        Similitud semántica, KID y FID
│   ├── stats.py            Bootstrap, percentiles, AUC, umbral óptimo
│   └── ragas_adapter.py    Adaptador opcional a Ragas
├── data/
│   ├── chunks.json         Corpus: documentos y sus chunks
│   └── cases.json          Casos de prueba: pregunta, categoría, archivos relevantes, referencia
├── cache/                  (generada) embeddings, generaciones y veredictos
└── results/                (generada) informes .json y .md con marca de tiempo
```

Fuera de esta carpeta: `compose.experiments.yaml` (raíz del repo) y los módulos `backend/core/config.py`, `backend/integrations/embeddings.py` y `backend/integrations/llm.py`, que el runner reutiliza.

## 2. Qué hace cada archivo

| Archivo | Responsabilidad |
|---|---|
| `evaluate.py` | Parsea argumentos, carga datos, indexa el corpus, recorre el barrido `top_k × umbral`, ejecuta cada caso, agrega métricas y escribe los informes. Termina con código 1 si hubo errores de generación, del juez o de Ragas. |
| `data.py` | Valida estrictamente los JSON (ids únicos, categorías válidas, archivos relevantes existentes, unanswerable sin relevantes) y calcula el SHA-256 de cada archivo. |
| `db.py` | Crea las tablas `evaluation_documents` y `evaluation_chunks`, **vacía el índice en cada corrida** y lo reconstruye, y ejecuta la búsqueda. `cached_embed` pide al gateway solo los embeddings que faltan en caché. |
| `generation.py` | Construye el prompt (`strict` u `open`) y genera la respuesta con `temperature=0`. Guarda texto y latencia real en caché. |
| `judge.py` | Pide a un LLM un JSON con tres puntuaciones 0-1. Solo cachea veredictos válidos. |
| `cache.py` | Caché en disco por `sha256` de la clave. Es *best-effort*: si `/cache` no se puede escribir, se desactiva sola. |
| `report.py` | Escribe el `.md`: cabecera, separabilidad del umbral, tabla resumen, y por configuración las métricas por categoría con IC95%, las de conjunto y la latencia. |
| `metrics/retrieval.py` | Métricas de ranking a nivel de **archivo**. |
| `metrics/abstention.py` | Detecta abstención y contradicción por expresiones regulares. |
| `metrics/lexical.py` | Tokeniza (sin tildes, sin stopwords) y calcula KL, JS y F1 por caso y agregados. |
| `metrics/embedding.py` | Coseno por par, y KID/FID entre el conjunto de respuestas y el de referencias. |
| `metrics/stats.py` | Utilidades estadísticas sin dependencias externas. |
| `metrics/ragas_adapter.py` | Evalúa con Ragas usando el gateway como backend OpenAI-compatible. Se importa solo con `--ragas`. |

## 3. Cómo funciona una corrida

1. **Carga y validación** de `chunks.json` y `cases.json`.
2. **Indexado:** embeddings de los chunks (con caché) → se vacían y recargan las tablas.
3. **Embeddings de preguntas y referencias** (con caché).
4. **Análisis de umbral:** se busca el top-1 de cada pregunta *sin umbral* y se mide si el score separa preguntas con respuesta de las que no la tienen.
5. **Por cada `(top_k, umbral)`** y cada caso:
   1. Recuperación (mejor chunk por archivo; `top_k` cuenta **archivos**).
   2. Prompt + generación (caché por prompt).
   3. Métricas de recuperación, abstención y léxicas.
   4. Juez simple (si está activo).
6. **Por lote:** embeddings de las respuestas → similitud semántica, KID/FID; Ragas (si está activo).
7. **Resumen:** medias, IC95% por bootstrap, desglose por categoría, latencias p50/p95.
8. **Informe** en `results/rag-evaluation-<fecha>.json` y `.md`.

---

## 4. Configuración

### 4.1 Dependencias

- Ragas es **opcional** y se instala solo con `--build-arg INSTALL_RAGAS=true`.

### 4.2 Alias del gateway (`litellm.yaml`)

```yaml
model_list:
  - model_name: chat-principal          # Qwen3 sin razonamiento (recomendado para generar)
    litellm_params:
      model: ollama_chat/qwen3:1.7b
      api_base: http://experiment-ollama:11434
      think: false

  - model_name: local-llama             # mismo modelo con razonamiento activado
    litellm_params:
      model: ollama_chat/qwen3:1.7b
      api_base: http://experiment-ollama:11434

  - model_name: embeddings              # ¡nombre fijo! lo pide integrations/embeddings.py
    litellm_params:
      model: ollama/all-minilm
      api_base: http://experiment-ollama:11434

  - model_name: judge                   # juez: otra familia de modelos que el generador
    litellm_params:
      model: anthropic/claude-haiku-5-5
      api_key: os.environ/ANTHROPIC_API_KEY
      temperature: 0

litellm_settings:
  drop_params: true
```

> `integrations/embeddings.py` siempre pide el alias `embeddings`; `MODEL_EMBED` solo sirve de etiqueta en el informe y de clave en la caché. Si cambias el modelo detrás del alias, actualiza `MODEL_EMBED` o borra `cache/embed`.

### 4.3 Variables de entorno

| Variable | Defecto | Uso |
|---|---|---|
| `MODEL_LLM` | `chat-principal` | Alias que genera las respuestas |
| `MODEL_EMBED` | `all-minilm` | Etiqueta del informe y clave de caché de embeddings |
| `EVAL_JUDGE_MODEL` | *(vacío → usa `MODEL_LLM`)* | Alias del juez (ej. `judge`). También lo usa Ragas |
| `RETRIEVAL_LIMIT` | `4` | `top_k` si no pasas `--top-k` |
| `SIMILARITY_THRESHOLD` | `0.3` | Umbral si no pasas `--threshold` |
| `AI_GATEWAY_URL` / `AI_GATEWAY_API_KEY` | ver compose | Gateway LiteLLM (también lo usa Ragas) |
| `EXPERIMENT_CACHE_DIR` | `/cache` | Carpeta de caché |
| `EXPERIMENT_DB_HOST/PORT/NAME/USER/PASSWORD` | ver compose | Base pgvector aislada |
| `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY` | vacías | Claves para LiteLLM |
| `INSTALL_RAGAS` | `false` | Build arg para instalar Ragas |

Pon las claves en el `.env` junto al compose (y fuera de git) en lugar de escribirlas en la línea de comandos:

```
ANTHROPIC_API_KEY=sk-ant-...
EVAL_JUDGE_MODEL=judge
```

---

## 5. Cómo ejecutar cada variante

> **`up` no acepta flags del script.** Para pasar argumentos usa `docker compose run`, o fíjalos en `command:` del servicio. Cambios en el **código** requieren `--build`; cambios en `data/` no (está montado como volumen).

Prefijo común (se omite abajo): `docker compose -f compose.experiments.yaml run --rm --build rag-experiments`

| Variante | Argumentos | Cuándo usarla |
|---|---|---|
| **Humo, sin juez** | `--no-judge` | Primera corrida: valida datos, DB y gateway sin costo de API |
| **Barrido de umbral** | `--no-judge --top-k 4 --threshold 0.3,0.4,0.5,0.55,0.6` | Elegir umbral (mira la sección de separabilidad) |
| **Barrido k × umbral** | `--no-judge --top-k 3,4,6 --threshold 0.5,0.55` | Comparar configuraciones de recuperación |
| **Con juez simple** | `--top-k 4 --threshold 0.55` (con `EVAL_JUDGE_MODEL=judge`) | Calidad de respuestas barata |
| **Con Ragas** | `--ragas --ragas-language spanish --top-k 4 --threshold 0.55` (build con `INSTALL_RAGAS=true`) | Métricas estándar y citables; **muy costoso** |
| **Prompt abierto** | `--prompt-mode open` | Medir cuánto "ayuda" el conocimiento general del modelo (rompe la lectura de faithfulness) |
| **Sin caché** | `--no-cache` | Corrida limpia o medir varianza entre repeticiones |

Ejemplo completo con juez:

```bash
EVAL_JUDGE_MODEL=judge docker compose -f compose.experiments.yaml run --rm --build rag-experiments \
  --top-k 4,6 --threshold 0.5,0.55
```

Ejemplo con Ragas:

```bash
INSTALL_RAGAS=true EVAL_JUDGE_MODEL=judge docker compose -f compose.experiments.yaml run --rm --build \
  rag-experiments --ragas --ragas-language spanish --top-k 4 --threshold 0.55
```

Si cambias `litellm.yaml` o las claves, recrea el gateway (no relee la configuración solo):

```bash
docker compose -f compose.experiments.yaml up -d --force-recreate experiment-litellm
```

Apagar: `down` conserva modelos y DB; `down -v` borra los volúmenes (hay que volver a descargar los modelos).

### Argumentos de `evaluate.py`

| Argumento | Descripción |
|---|---|
| `--top-k 4,6` | Lista de k (1-12, sin duplicados) |
| `--threshold 0.5,0.55` | Lista de umbrales (0-1) |
| `--no-judge` | Desactiva el juez simple (Ragas es independiente) |
| `--judge-model ALIAS` | Alias del juez; por defecto `EVAL_JUDGE_MODEL`, o `MODEL_LLM` con aviso de sesgo |
| `--ragas` | Activa Ragas (usa el mismo modelo que `--judge-model`) |
| `--ragas-language spanish` | Adapta los prompts de Ragas al idioma (best-effort) |
| `--prompt-mode strict\|open` | `strict` (defecto) solo contexto; `open` permite conocimiento general |
| `--no-cache` / `--cache-dir` | Ignora o relocaliza la caché |
| `--output` | Carpeta de informes (defecto `/results`) |

El número de generaciones es `casos × configuraciones` (menos aciertos de caché).

---

## 6. Fundamentos teóricos

### 6.1 Recuperación

La búsqueda ordena los chunks por **similitud coseno** (`score = 1 − distancia coseno`), conserva el mejor chunk de cada archivo, descarta lo que está bajo el umbral y devuelve hasta `k` **archivos**. La relevancia se juzga a nivel de archivo.

Con `R` = archivos relevantes del caso, `rel_i` = 1 si el resultado en la posición `i` es relevante:

| Métrica | Definición | Qué mide |
|---|---|---|
| precision@k | relevantes recuperados / **k** | Limpieza de lo recuperado. Con un solo relevante y k=4, el máximo es 0.25 |
| recall@k | relevantes recuperados / R | Cobertura |
| hit rate@k | 1 si hay al menos un relevante | ¿Trajo *algo* útil? |
| MRR | media de 1 / posición del primer relevante (0 si no aparece) | Qué tan arriba queda el primero |
| nDCG@k | DCG / DCG ideal, con ganancia binaria y descuento `1/log2(i+1)` | Calidad del orden completo |
| average precision | suma de precision@i en las posiciones relevantes / min(R, k) | Orden premiando relevantes tempranos |

En preguntas **sin respuesta** no existen "relevantes": estas métricas valen `N/A` y se reporta `retrieval_empty` (1.0 = no trajo nada, que es lo deseable).

**Separabilidad del umbral.** Se toma el score del mejor resultado de cada pregunta (sin umbral) y se compara entre preguntas con y sin respuesta:

- **AUC-ROC:** probabilidad de que una pregunta con respuesta tenga mejor score que una sin respuesta (0.5 = azar, 1 = separación perfecta).
- **Umbral óptimo:** maximiza la exactitud balanceada `(TPR + TNR) / 2`. TPR = preguntas con respuesta que conservan al menos un resultado; TNR = preguntas sin respuesta que quedan vacías.

### 6.2 Comportamiento (heurísticas por reglas)

`abstention.py` normaliza el texto (minúsculas, sin tildes) y busca frases como "no contiene información", "el corpus no…", "no se menciona", "no puedo responder". Para contradicciones busca raíces como `contradic`, `discrepan`, `inconsisten`, `difier`, `no coinciden`, `en conflicto`.

| Métrica | Aplica a | Lectura |
|---|---|---|
| `abstained` | todas | Tasa de abstención |
| `correct_abstention` | unanswerable | Debe ser 1.0 |
| `false_abstention` | single/multi_document | Debe ser 0.0 |
| `contradiction_flagged` | contradictory | Debe ser 1.0 |

Son **heurísticas en español**: un modelo que se abstiene con otras palabras no se detecta, y una respuesta que mencione "no contiene" en otro sentido da falso positivo. Revisa una muestra a mano. No existe aún una heurística para `ambiguous`.

### 6.3 Distribución de palabras (léxicas, sin juez)

Se comparan las **distribuciones de unigramas** de la respuesta y la referencia (minúsculas, sin tildes, sin stopwords; se conservan "no" y "sin" para no perder la negación).

- **JS (Jensen-Shannon, base 2):** simétrica, acotada en [0, 1]. 0 = mismas palabras en las mismas proporciones.
- **KL(ref ‖ resp)** (`kl_ref_to_answer`): penaliza lo que la **referencia dice y la respuesta omite**.
- **KL(resp ‖ ref)** (`kl_answer_to_ref`): penaliza lo que la **respuesta agrega** y no está en la referencia.
- **KL(resp ‖ contexto)** (`kl_answer_vs_context`): palabras de la respuesta que el contexto recuperado no respalda; proxy barato de fundamentación. **No es interpretable en respuestas abstenidas.**
- **token F1:** solapamiento de palabras (media armónica de precisión y cobertura).

KL se calcula con **suavizado aditivo** (`alpha = 0.1` por caso, `0.01` a nivel de conjunto) porque sin él es infinita ante palabras ausentes. Su valor depende de `alpha`: compara solo entre corridas con el mismo.

Limitación esencial: es una **bolsa de palabras**. No ve negaciones, cifras alteradas ni orden. "La cuota **no** es de 50 dólares" y "La cuota es de 50 dólares" tienen JS ≈ 0.10 y token F1 ≈ 0.86. Detecta respuestas fuera de tema, omisiones y relleno, no errores de significado.

A nivel de **conjunto** (`js_corpus`, KL agregados) se suman todas las respuestas y todas las referencias; con más texto el estimador es más estable que por caso.

### 6.4 Embeddings

- **`semantic_similarity`:** coseno entre el embedding de la respuesta y el de la referencia. Captura paráfrasis; sigue siendo insensible a negaciones.
- **KID** (Kernel Inception Distance, aquí sobre embeddings de texto): estimador **insesgado** de MMD² con kernel polinómico cúbico sobre vectores normalizados. Compara el *conjunto* de respuestas con el de referencias. Funciona con pocas muestras y **puede dar valores levemente negativos** (significa "indistinguible de cero").
- **FID:** ajusta una gaussiana a cada conjunto y mide la distancia de Fréchet. Exige `n ≳ dimensión` del embedding (384 en `all-minilm`); con menos queda sesgado. Por eso se marca `fid_reliable`.

KID y FID **no puntúan casos individuales** ni miden corrección factual: dicen si las respuestas, como población, se parecen a las referencias. Se calculan solo con 5 o más respuestas por grupo.

### 6.5 Juez LLM y Ragas

- **Juez simple:** una llamada devuelve `faithfulness`, `answer_relevancy` y `answer_correctness` (0-1). Barato, pero ruidoso: las tres notas se contaminan entre sí.
- **Ragas:** descompone la respuesta en afirmaciones y verifica cada una. Más robusto y comparable con la literatura, pero hace muchas llamadas por muestra. Métricas con prefijo `ragas_`: faithfulness, answer relevancy, context recall, context precision, factual correctness. Sus prompts están en inglés; `--ragas-language` intenta adaptarlos.
- **Sesgos:** un modelo tiende a preferir sus propias respuestas (auto-preferencia). Usa un juez **distinto y más fuerte** que el generador. Un juez de 1-2B no es fiable.
- **Validación:** anota a mano 30-50 casos y mide el acuerdo (Spearman o κ) con el juez antes de confiar en sus números.

### 6.6 Estadística

- **IC95%:** *bootstrap* percentil (1000 remuestreos, semilla fija) sobre los casos. Con n pequeño los intervalos son anchos, y eso es información: no declares "mejor" una configuración cuyos intervalos se solapan.
- **Latencia:** p50 y p95 por etapa. La latencia de generación es la de la llamada original, no la del acierto de caché.

---

## 7. Cómo interpretar los resultados

### 7.1 Estructura del informe

1. **Cabecera:** modelos, modo de prompt, errores, hashes de datos. Dos informes solo son comparables si los hashes coinciden.
2. **Separabilidad del umbral:** AUC y umbral recomendado.
3. **Tabla resumen** por configuración (promedios globales).
4. **Por configuración:** métricas por categoría con IC95%, distribución a nivel de conjunto y latencias.
5. El **JSON** trae además cada caso: respuesta, archivos recuperados con su score, métricas, errores y tiempos.

### 7.2 Reglas de lectura

- **Lee por categoría, no el promedio global.** Los casos unanswerable repiten la frase de abstención y inflan `token_f1`, `semantic_similarity` y los KL.
- **`precision_at_k` baja es normal** cuando casi todos los casos tienen un solo relevante y `k` es mayor que 1.
- **Un TNR de 0 en el umbral actual** significa que el umbral no filtra nada: las preguntas sin respuesta reciben documentos de todos modos.
- **Los grupos pequeños** (n < 10) no sostienen conclusiones. Mira los IC.
- **KID negativo** en grupos pequeños es ruido. Usa el global. Ignora FID mientras `fid_reliable` sea `False`.

### 7.3 Diagnóstico rápido

| Síntoma | Causa probable | Qué probar |
|---|---|---|
| `hit_rate` bajo | El embedding no capta la pregunta; chunks mal cortados | Otro modelo de embeddings, revisar chunking, búsqueda híbrida |
| `hit_rate` alto, `recall_at_k` bajo en multi_document | `k` demasiado pequeño | Subir `k` |
| `mrr` bajo con `hit_rate` alto | El relevante aparece, pero abajo | Reranker, subir el umbral |
| `retrieval_empty` ≈ 0 en unanswerable | Umbral demasiado bajo | Usar el umbral óptimo del análisis |
| `recall_at_k` cae al subir el umbral | Umbral demasiado alto | Bajarlo o elegir un punto intermedio |
| `false_abstention` alto | Recuperación pobre o modelo demasiado conservador | Revisar `retrieved_files` de esos casos |
| `correct_abstention` bajo | El modelo inventa sin contexto | Prompt `strict`, mejor modelo |
| `contradiction_flagged` bajo | El modelo elige un lado sin avisar | Reforzar la instrucción del prompt |
| `kl_answer_to_ref` alto con `kl_ref_to_answer` bajo | Respuestas largas con relleno | Limitar la verbosidad |
| `kl_ref_to_answer` alto con `kl_answer_to_ref` bajo | Respuestas incompletas | Revisar contexto y k |
| `semantic_similarity` alta pero `answer_correctness` baja | Mismo tema, contenido equivocado | Auditar a mano |
| `faithfulness` baja con prompt `open` | El modelo usa conocimiento propio | Esperable; compara con `strict` |
| `judge_error` en casi todos los casos | Juez mal configurado (alias, modelo con razonamiento, clave, JSON mal formado) | Ver el campo `judge_error` del JSON |

### 7.4 Comparar corridas

Compara solo corridas con el mismo `cases_sha256` y `chunks_sha256`, el mismo modo de prompt y el mismo juez. Cambiar de modelo de embeddings, de juez o de prompt altera el significado de las métricas.

---

## 8. Modificar `data/`

`data/` se monta como volumen de solo lectura: **edita en tu máquina y relanza**, sin reconstruir la imagen. El runner valida todo al arrancar y falla con un mensaje claro si algo es inválido.

### 8.1 `chunks.json`: el corpus

Lista de documentos; cada documento tiene una lista de chunks (texto ya cortado):

```json
[
  {
    "id": "pgvector",
    "filename": "pgvector.md",
    "title": "pgvector",
    "chunks": [
      "pgvector es una extensión de PostgreSQL que añade el tipo vector...",
      "El operador <=> de pgvector calcula la distancia coseno..."
    ]
  }
]
```

Reglas: `id`, `filename` y `title` son textos no vacíos; `id` y `filename` **únicos**; `chunks` es una lista no vacía de textos no vacíos. El id de cada chunk se genera como `<id>:<n>` (n desde 1).

### 8.2 `cases.json`: los casos

```json
{
  "id": "in-22-coseno",
  "category": "single_document",
  "question": "¿Cómo se obtiene la similitud coseno a partir del operador <=>?",
  "relevant_files": ["pgvector.md"],
  "reference_answer": "El operador <=> devuelve la distancia coseno; la similitud coseno es uno menos esa distancia."
}
```

Reglas: `id` único; `category` ∈ {`single_document`, `multi_document`, `ambiguous`, `contradictory`, `unanswerable`}; `relevant_files` es una lista de `filename` **o** `id` de documentos existentes; en `unanswerable` debe ir **vacía**.

### 8.3 Qué debe medir cada categoría

| Categoría | Definición | `relevant_files` | La referencia debe… |
|---|---|---|---|
| `single_document` | La respuesta está en un documento | 1 archivo | Responder con otras palabras que el chunk |
| `multi_document` | Hace falta combinar varios documentos | 2 o más | Integrar la información de todos |
| `ambiguous` | La pregunta admite varias lecturas | Los archivos de **cada** lectura | Señalar las interpretaciones posibles |
| `contradictory` | Dos documentos se contradicen | Ambos archivos | Indicar que se contradicen y no elegir un lado |
| `unanswerable` | El corpus no tiene la respuesta | `[]` | Ser la frase de abstención |

### 8.4 Buenas prácticas

- **No copies el vocabulario del chunk** en la pregunta ni en la referencia. Si lo haces, las métricas se inflan y todo parece funcionar. Incluye paráfrasis y preguntas que exijan un pequeño razonamiento.
- **Negativos difíciles:** preguntas cercanas al dominio cuyo dato **no** está en el corpus (ej. "¿Qué dimensión tiene all-minilm?"), no solo temas ajenos como recetas o clima.
- **Contradicciones reales:** dos documentos que afirman cosas incompatibles **sin** marcas como "actual" o "anterior", o habría una respuesta correcta.
- **Distractores:** documentos parecidos entre sí (varios sobre Qdrant, varios sobre métricas) hacen la recuperación más exigente.
- **Documentos con varios chunks** prueban que se recupere el chunk correcto. La relevancia sigue siendo por archivo, así que ese fallo solo se verá en las métricas de respuesta.
- **Referencias de abstención:** usa exactamente `El corpus no contiene información sobre el tema consultado.`, que es la frase que el prompt `strict` indica al modelo.
- **Referencias de contradicción:** redáctalas con palabras como "se contradicen" o "discrepan", y de ambigüedad con "depende de…".
- **Tamaño:** busca al menos **15-20 casos por categoría** para comparar con rigor. Con 4 por categoría solo detectas fallos evidentes.
- **Revisa las referencias a mano.** Si las generó una IA, pueden ser incorrectas y penalizarán o premiarán a la respuesta sin motivo.

### 8.5 Efectos de editar los datos

- Cambia el **hash** de los archivos: las corridas anteriores dejan de ser comparables.
- Los textos nuevos generan entradas nuevas en la caché; las viejas quedan sin usar (puedes borrar `cache/`).
- Renombrar un `filename` o un `id` exige actualizar los `relevant_files` que lo mencionan.
- El índice de pgvector se reconstruye en cada corrida, así que no queda basura de datos anteriores.

---

## 9. Consideraciones importantes

**Validez de la medición**

- La relevancia es **por archivo**: un acierto no garantiza que el chunk recuperado contenga la respuesta.
- `top_k` cuenta archivos, no chunks (se conserva el mejor chunk de cada archivo).
- `temperature=0` reduce, pero **no elimina**, la variación; la caché la oculta al repetir. Para medir varianza usa `--no-cache` varias veces.
- Con pocos casos, los intervalos son anchos; las diferencias pequeñas entre configuraciones no son concluyentes.
- Las métricas léxicas y de embeddings no detectan negaciones ni cifras cambiadas.
- El juez y Ragas son estimaciones LLM; los resultados dependen del modelo juez.

**Costo y tiempo**

- Con CPU sin GPU, un modelo local de 1-2B tarda del orden de 15-30 s por generación. Un barrido grande puede durar horas; la caché evita repetir generaciones con prompt idéntico.
- Ragas hace de 3 a 10 llamadas por muestra y métrica. Pruébalo primero con un único `top_k` y un único umbral.
- Un juez local pequeño es lento y poco fiable; usa un modelo por API de otra familia.

**Caché**

- Claves: embeddings por (`MODEL_EMBED`, texto); generaciones por (modelo, prompt); juez por (modelo juez, prompt).
- Si cambias el modelo detrás del alias `embeddings` sin cambiar `MODEL_EMBED`, la caché devolverá vectores viejos.
- Añade `cache/` a `.gitignore`. Si no montas el volumen, la caché se pierde al recrear el contenedor.

**Seguridad y entorno**

- La base de datos de experimentos es **independiente** de la de producción; el runner hace `TRUNCATE` de sus tablas en cada corrida.
- No subas `.env` ni claves a git; no las escribas en la línea de comandos.
- El prompt incluye texto del corpus: no metas datos sensibles si usas APIs externas.
- La versión de Ragas debe estar fijada: su API cambia entre versiones. El adaptador está escrito contra 0.3.x y debe revisarse al actualizar.

### Solución de problemas

| Problema | Causa y solución |
|---|---|
| `ModuleNotFoundError: numpy` | Falta `numpy` en `pyproject.toml`; reconstruye con `--build` |
| `judge_error` en casi todos los casos | Alias `judge` ausente, LiteLLM sin recrear, clave inválida o juez con razonamiento que agota el límite de salida. Revisa el campo en el JSON |
| `generation_error` en pocos casos | Timeout o fallo del modelo; relanza (la caché conserva lo ya generado) |
| LiteLLM no reconoce un alias nuevo | `up -d --force-recreate experiment-litellm` |
| `ragas_error` | Ragas no instalado (`INSTALL_RAGAS=true` al construir), alias de embeddings ausente o cambio de API |
| Todo muy lento | Usa `--no-judge`, un solo `k` y umbral, o un modelo de generación más pequeño; confirma que `/cache` está montado |
| Código de salida 1 | Hubo errores de generación, del juez o de Ragas: el informe se escribe igualmente; revísalo |
