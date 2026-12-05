#!/bin/bash
set -e

export OTEL_SERVICE_NAME=fastapi-backend
export OTEL_EXPORTER_OTLP_ENDPOINT=http://otel-collector:4317
export OTEL_EXPORTER_OTLP_PROTOCOL=grpc

opentelemetry-instrument uvicorn "backend.api.app:app" --host "0.0.0.0" --port "8000"