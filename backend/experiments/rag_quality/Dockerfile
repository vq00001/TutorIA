FROM python:3.12.13-slim-bookworm

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app

# Opcional: construir con  --build-arg INSTALL_RAGAS=true  (añade ~cientos de MB)
ARG INSTALL_RAGAS=false
ARG RAGAS_REQUIREMENTS="ragas>=0.3,<0.4 langchain-openai>=0.3,<0.4"

COPY backend/pyproject.toml /app/backend/pyproject.toml
# Requiere "numpy" en [project].dependencies de backend/pyproject.toml
RUN python -c 'import subprocess, sys, tomllib; deps = tomllib.load(open("/app/backend/pyproject.toml", "rb"))["project"]["dependencies"]; subprocess.check_call([sys.executable, "-m", "pip", "install", "--no-cache-dir", *deps])'
RUN if [ "$INSTALL_RAGAS" = "true" ]; then pip install --no-cache-dir $RAGAS_REQUIREMENTS; fi

COPY backend/__init__.py /app/backend/__init__.py
COPY backend/core/ /app/backend/core/
COPY backend/integrations/ /app/backend/integrations/
COPY backend/experiments/__init__.py /app/backend/experiments/__init__.py
COPY backend/experiments/rag_quality/ /app/backend/experiments/rag_quality/

ENTRYPOINT ["python", "-m", "backend.experiments.rag_quality.evaluate"]
