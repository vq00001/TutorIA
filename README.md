# TutorIA

TutorIA es una aplicación web pensada para potenciar el estudio individual de alumnos de educación superior mediante el uso de modelos de lenguaje.

Las principales funcionalidades son la respuestas de preguntas en lenguaje natural a partir del material provisto por el estudiante, la generación de un plan de estudio, personalización de las respuestas del modelo según el nivel de conocimiento del usuario, etc.

## Ejecutar el proyecto

Desde el directorio raíz, con Docker Compose y Make instalados, crea el archivo
de configuración si todavía no existe:

```bash
cp -n .env.example .env
make up
```

### Comandos de arranque

El Makefile principal ofrece las siguientes variantes:

| Comando | Frontend | GPU NVIDIA para Ollama | Puerto del frontend | Autenticación |
| --- | --- | --- | --- | --- |
| `make up` | Producción (Nginx) | No | 8080 | Estándar |
| `make dev` | Desarrollo (Vite) | No | 5173 | Estándar |
| `make up-nvidia` | Producción (Nginx) | Sí | 8080 | Estándar |
| `make up-nvidia-local` | Producción (Nginx) | Sí | 8082 | Cuenta de prueba |
| `make dev-nvidia` | Desarrollo (Vite) | Sí | 5173 | Estándar |
| `make down` | Detiene los servicios | — | — | — |

- **`make up`**: inicia el frontend compilado y servido por Nginx junto con
  el resto de la infraestructura. No solicita acceso explícito a GPU NVIDIA.
- **`make dev`**: ejecuta el frontend con Vite y monta el código local para
  permitir hot reload. El backend y los workers siguen usando sus imágenes
  habituales, sin recarga automática del código Python.
- **`make up-nvidia`**: equivalente a `make up`, añade
  `compose.nvidia.yaml` para habilitar GPU NVIDIA en Ollama.
- **`make up-nvidia-local`**: utiliza el frontend de producción, habilita
  NVIDIA y añade `compose.dev-account.yaml` para disponer de una cuenta de
  prueba. Fija el puerto del frontend en 8082. Solo para uso local.
- **`make dev-nvidia`**: combina Vite y hot reload con GPU NVIDIA en Ollama,
  manteniendo la autenticación estándar.
- **`make down`**: ejecuta `docker compose down` para detener y eliminar
  los contenedores y redes de los servicios correspondientes, sin borrar
  los volúmenes persistentes. Si quedan servicios de otros perfiles,
  ejecuta `docker compose --profile "*" down`.

Las variantes NVIDIA requieren una GPU compatible y Docker configurado para
dar acceso a ella. También conservan la caché de compilación de kernels CUDA
de Ollama en su volumen persistente.

Los puertos de producción y desarrollo se pueden configurar en `.env`
mediante `WEBAPP_PORT` y `WEBAPP_DEV_PORT`, respectivamente, salvo
`make up-nvidia-local`, que fija el puerto 8082.

### Servicios comunes

Todos los comandos de arranque ejecutan Docker Compose con `up --build`.
Los perfiles `prod` y `dev` seleccionan el frontend, mientras que el
backend, los workers, PostgreSQL, Ollama y LiteLLM son comunes.

Compose habilita pgvector automáticamente. Si no configuras
`AI_SETTINGS_ENCRYPTION_KEY`, genera una clave de cifrado persistente
compartida entre el backend y el chat-worker. No elimines el volumen
`ai_settings_key` mientras conserves credenciales cifradas en PostgreSQL.

El backend ejecuta la API FastAPI y espera a que `db-init` prepare PostgreSQL.
La documentación de la API está disponible por defecto en
<http://localhost:8000/docs>. El `document-worker` genera embeddings a
través del gateway de IA y el `chat-worker` procesa las conversaciones y
las generaciones de lecciones. La generación de exámenes aún requiere un
consumidor aparte.

### Entrar a la aplicación

Se necesita una cuenta activa en PostgreSQL. Con la configuración estándar
se puede registrar una cuenta desde la pantalla de acceso y verificarla
mediante el código recibido por correo.

Para probar localmente sin configurar correo, ejecuta:

```bash
make up-nvidia-local
```

La cuenta de prueba es `dev@example.com` con contraseña `TutorIA-dev-123`.
Puedes personalizarla mediante `DEV_ACCOUNT_EMAIL` y
`DEV_ACCOUNT_PASSWORD`. El servicio `db-init` crea o restablece esta cuenta
cuando se ejecuta con `compose.dev-account.yaml`.

**No utilices esta configuración en un despliegue público.**

### Comandos del backend

El Makefile de `backend/` contiene herramientas para el desarrollo local
con `uv`. Desde la raíz del repositorio:

| Comando | Descripción |
| --- | --- |
| `make -C backend help` | Muestra los comandos disponibles. |
| `make -C backend install` | Instala las dependencias de producción y desarrollo. |
| `make -C backend prod` | Instala solo las dependencias de producción. |
| `make -C backend sync` | Sincroniza el entorno respetando `uv.lock`. |
| `make -C backend lint` | Analiza el código con Ruff. |
| `make -C backend format` | Formatea el código con Ruff. |
| `make -C backend test` | Ejecuta Pytest en el entorno local. |
| `make -C backend preview DOCS=docs` | Previsualiza los chunks de un archivo o directorio sin usar servicios externos. |
| `make -C backend calibrate` | Calibra `TOKEN_ESTIMATE_RATIO` y guarda el resultado. |

También puedes ejecutar esos comandos sin `-C backend` si estás dentro de
ese directorio. Para ejecutar los tests del backend con PostgreSQL de prueba
en Docker, desde la raíz:

```bash
docker compose --profile test run --rm backend-test pytest -q tests/
```

### Uso de la aplicación

En el mapa de un curso sin conceptos, el coordinador puede subir un PDF con
texto extraíble, un `.txt` o `.md`, revisar la propuesta de nodos y dependencias
y guardarla. Subir un material al curso no genera el grafo automáticamente. En **Materiales**, los
documentos avanzan de «En cola» a «Procesando» y «Listo» cuando el worker
termina la ingestión; la vista consulta el estado cada cinco segundos.
Los originales se guardan en
`archivos/documents-v1/<curso-id>/<documento-id>/<versión-id>/original`.
Por cada PDF procesado, el worker conserva también `<ejecución-id>.md` junto al
original. La interfaz conserva el nombre del archivo subido. El volumen
`archivos/` se comparte entre la API, el worker y el mantenimiento.
Los PDF con tablas o imágenes siguen admitidos; se rechazan los PDF corruptos,
protegidos o sin texto extraíble.

## Estructura del proyecto

```
/TutorIA
├── backend
│   ├── api/               # FastAPI, rutas HTTP y contratos
│   ├── cli/               # Comandos locales de terminal
│   ├── core/              # Configuración y modelos compartidos
│   ├── db/                # Persistencia y cola de trabajos
│   ├── experiments/       # Experimentos y datos de evaluación
│   ├── integrations/      # Clientes de LLM y embeddings
│   ├── knowledge_graph/   # Conceptos y prerequisitos
│   ├── rag/               # Chunking, documentos y pipeline
│   ├── storage/           # Archivos originales y convertidos
│   ├── workers/           # Procesadores en segundo plano
│   ├── openapi.yaml
│   ├── pyproject.toml
│   └── README.md
├── compose.yaml
├── Makefile
├── README.md
└── webapp
    ├── Dockerfile
    ├── index.html
    ├── nginx
    │   └── default.conf
    ├── package.json
    ├── package-lock.json
    ├── README.md
    ├── src
    │   ├── App.tsx
    │   ├── components
    │   │   ├── chat
    │   │   │   ├── ChartCard.tsx
    │   │   │   ├── ChatComposer.tsx
    │   │   │   ├── MarkdownContent.tsx
    │   │   │   ├── MermaidDiagram.tsx
    │   │   │   └── MessageRenderer.tsx
    │   │   ├── exams
    │   │   │   ├── ExamBuilder.tsx
    │   │   │   └── ExamCard.tsx
    │   │   ├── graph
    │   │   │   └── KnowledgeGraph.tsx
    │   │   ├── layout
    │   │   │   └── AppShell.tsx
    │   │   ├── materials
    │   │   │   ├── MaterialDropzone.tsx
    │   │   │   └── MaterialList.tsx
    │   │   └── ui
    │   │       └── PageHeading.tsx
    │   ├── contexts
    │   │   ├── AppDataContext.tsx
    │   │   └── ThemeContext.tsx
    │   ├── data
    │   │   ├── demoDatabase.ts
    │   │   └── exams.ts
    │   ├── main.tsx
    │   ├── pages
    │   │   ├── ChatPage.tsx
    │   │   ├── CreateCoursePage.tsx
    │   │   ├── ExamPage.tsx
    │   │   ├── GraphPage.tsx
    │   │   ├── HomePage.tsx
    │   │   ├── MaterialsPage.tsx
    │   │   └── TakeExamPage.tsx
    │   ├── services
    │   │   └── databaseApi.ts
    │   ├── styles
    │   │   └── exams.css
    │   ├── styles.css
    │   └── types
    │       ├── charts.ts
    │       ├── exams.ts
    │       └── index.ts
    ├── tsconfig.app.json
    ├── tsconfig.json
    └── vite.config.ts
```

- [backend/db](backend/db/) contiene la conexión a PostgreSQL y el instalador de pgvector.
- [backend](backend/README.md) contiene el procesamiento de documentos, el contrato API y los experimentos.
- [webapp](webapp/) contiene el frontend.

La primera instalación de la base y los comandos locales están en el [README del backend](backend/README.md).

