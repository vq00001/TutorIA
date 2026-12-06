Sin juez, para validar rápido y gratis (no necesita API key):
```shell
docker compose -f compose.experiments.yaml run --rm --build rag-experiments \
  --no-judge --top-k 4,6 --threshold 0.4,0.45,0.5,0.55,0.6
```

Con Ragas (la imagen crece mucho, hazlo después de que el juez simple funcione):
```shell
INSTALL_RAGAS=true EVAL_JUDGE_MODEL=judge ANTHROPIC_API_KEY=sk-ant-xxxxxxxx \
docker compose -f compose.experiments.yaml run --rm --build rag-experiments \
  --ragas --ragas-language spanish --top-k 4 --threshold 0.55
```
