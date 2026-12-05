FROM python:3.12.13-slim-bookworm

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app

COPY backend/pyproject.toml /app/backend/pyproject.toml
RUN python -c 'import subprocess, sys, tomllib; deps = tomllib.load(open("/app/backend/pyproject.toml", "rb"))["project"]["dependencies"]; subprocess.check_call([sys.executable, "-m", "pip", "install", "--no-cache-dir", *deps])'

COPY backend/__init__.py /app/backend/__init__.py
COPY backend/core/ /app/backend/core/
COPY backend/integrations/ /app/backend/integrations/
COPY backend/experiments/__init__.py /app/backend/experiments/__init__.py
COPY backend/experiments/rag_quality/ /app/backend/experiments/rag_quality/

ENTRYPOINT ["python", "-m", "backend.experiments.rag_quality.evaluate"]
