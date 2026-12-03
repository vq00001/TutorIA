# Integración con LiteLLM

Este paquete contiene los adaptadores del backend para el gateway LiteLLM:

- [`client.py`](./client.py): cliente compartido; centraliza las peticiones HTTP y toma la URL y la clave de `AI_GATEWAY_URL` y `AI_GATEWAY_API_KEY`.
- [`chat.py`](./chat.py): chat completions y generación de respuestas RAG.
- [`models.py`](./models.py): consulta y administración de modelos dinámicos.
- [`fallbacks.py`](./fallbacks.py): consulta y administración de modelos de respaldo.
- [`spend.py`](./spend.py): consulta el consumo de tokens de un modelo mediante el historial de gastos.

## Probar LiteLLM desde la terminal

Desde la raíz del repositorio, levanta el gateway y sus dependencias:

```bash
docker compose up -d ollama db-init db litellm
```

Configura la URL y la misma clave `LITELLM_MASTER_KEY` que usa Compose en el `.env` de la raíz. El ejemplo local usa `sk-cambia-esto`; reemplázala si configuraste otra clave y no uses el valor de ejemplo en producción. Si cambiaste `LITELLM_PORT`, exporta aquí ese mismo puerto.

```bash
export LITELLM_PORT="${LITELLM_PORT:-4000}"
export LITELLM_URL="http://localhost:${LITELLM_PORT}"
export LITELLM_MASTER_KEY="sk-cambia-esto"
```

Comprueba que el servicio esté disponible:

```bash
curl --fail-with-body --silent --show-error \
  "$LITELLM_URL/health/liveliness"
```

Lista los modelos configurados:

```bash
curl --fail-with-body --silent --show-error \
  -H "Authorization: Bearer $LITELLM_MASTER_KEY" \
  "$LITELLM_URL/v1/models"
```

Envía una petición de chat directamente a LiteLLM:

```bash
curl --fail-with-body --silent --show-error \
  -X POST "$LITELLM_URL/v1/chat/completions" \
  -H "Authorization: Bearer $LITELLM_MASTER_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "local-llama",
    "messages": [{"role": "user", "content": "Responde solo: LiteLLM funciona"}],
    "temperature": 0,
    "max_tokens": 64
  }'
```

Consulta el historial de consumo para ese modelo:

```bash
FECHA_INICIO="$(date -u -d '7 days ago' +%F)"
FECHA_FIN="$(date -u -d 'tomorrow' +%F)"

curl --fail-with-body --silent --show-error --get \
  -H "Authorization: Bearer $LITELLM_MASTER_KEY" \
  --data-urlencode "model_group=local-llama" \
  --data-urlencode "start_date=$FECHA_INICIO" \
  --data-urlencode "end_date=$FECHA_FIN" \
  "$LITELLM_URL/spend/logs/v2"
```

El filtro usa el alias del modelo (`model_group`). `end_date` es exclusivo; usa mañana para incluir todo el día de hoy.

## Probar las funciones Python

Desde la raíz del repositorio, instala las dependencias del backend con `uv`:

```bash
uv sync --project backend
```

Con LiteLLM levantado, ejecuta el CLI como módulo usando el entorno administrado por `uv`:

```bash
uv run --project backend python -m backend.integrations.litellm.main --help
uv run --project backend python -m backend.integrations.litellm.main health
uv run --project backend python -m backend.integrations.litellm.main models list
uv run --project backend python -m backend.integrations.litellm.main chat "Responde solo: funciona"
uv run --project backend python -m backend.integrations.litellm.main answer "¿Qué dice el documento?" \
  --documents-file documentos.json
uv run --project backend python -m backend.integrations.litellm.main fallbacks get local-llama
```

Como alternativa, activa el entorno virtual y ejecuta esos mismos comandos con `python`:

```bash
source backend/.venv/bin/activate
python -m backend.integrations.litellm.main --help
```

El archivo de `answer` debe contener una lista JSON de documentos con campos como `filename` y `text`. `chat` usa `MODEL_LLM` por defecto; admite `--model`, `--temperature`, `--max-tokens`, `--timeout` y `--response-format`.

El CLI también permite probar las operaciones de administración:

```bash
uv run --project backend python -m backend.integrations.litellm.main models add demo "openai/gpt-4o-mini"
uv run --project backend python -m backend.integrations.litellm.main models rename MODEL_ID nuevo-nombre
uv run --project backend python -m backend.integrations.litellm.main models update-key MODEL_ID
uv run --project backend python -m backend.integrations.litellm.main models delete MODEL_ID --confirm
uv run --project backend python -m backend.integrations.litellm.main fallbacks set modelo-principal local-llama
uv run --project backend python -m backend.integrations.litellm.main fallbacks delete modelo-principal --confirm
```

`models add` y `models update-key` solicitan la API key sin mostrarla en pantalla. Los comandos `delete` exigen `--confirm`.

Para consultar consumo, LiteLLM requiere fechas:

```bash
FECHA_INICIO="$(date -u -d '7 days ago' +%F)"
FECHA_FIN="$(date -u -d 'tomorrow' +%F)"
uv run --project backend python -m backend.integrations.litellm.main spend local-llama \
  --start-date "$FECHA_INICIO" --end-date "$FECHA_FIN"
```

El comando devuelve el total de solicitudes y los tokens de entrada, salida y totales del período.

El CLI toma la URL y la clave del `.env` mediante la configuración del backend.
