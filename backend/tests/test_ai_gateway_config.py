"""Contrato estático de enrutamiento de LiteLLM, sin servicios externos."""

from pathlib import Path
import unittest

import yaml


class TestGatewayConfig(unittest.TestCase):
    def setUp(self):
        path = Path(__file__).resolve().parents[1] / "ai_gateway" / "config.yaml"
        self.config = yaml.safe_load(path.read_text())
        self.models = self.config["model_list"]

    def test_provider_aliases_are_unambiguous(self):
        expected = {
            "chat-openai": ("openai/gpt-4o-mini", "OPENAI_API_KEY"),
            "chat-gemini": ("gemini/gemini-2.0-flash", "GEMINI_API_KEY"),
            "chat-anthropic": ("anthropic/claude-sonnet-4-5", "ANTHROPIC_API_KEY"),
        }
        for alias, (model, key) in expected.items():
            with self.subTest(alias=alias):
                matches = [m["litellm_params"] for m in self.models if m["model_name"] == alias]
                self.assertEqual(len(matches), 1)
                self.assertEqual(matches[0]["model"], model)
                self.assertEqual(matches[0]["api_key"], f"os.environ/{key}")

    def test_external_aliases_fall_back_only_to_local(self):
        fallbacks = {
            name: targets
            for entry in self.config["router_settings"]["fallbacks"]
            for name, targets in entry.items()
        }
        for alias in ("chat-openai", "chat-gemini", "chat-anthropic", "chat-online", "chat-premium"):
            with self.subTest(alias=alias):
                self.assertEqual(fallbacks[alias], ["chat-principal"])

    def test_local_chat_and_embeddings_remain_independent(self):
        for alias, model in (
            ("chat-principal", "ollama_chat/qwen3:1.7b"),
            ("embeddings", "ollama/all-minilm"),
        ):
            with self.subTest(alias=alias):
                matches = [m["litellm_params"] for m in self.models if m["model_name"] == alias]
                self.assertEqual(len(matches), 1)
                self.assertEqual(matches[0]["model"], model)
                self.assertEqual(matches[0]["api_base"], "http://ollama:11434")
                self.assertNotIn("api_key", matches[0])

    def test_legacy_aliases_remain_available(self):
        aliases = {m["model_name"] for m in self.models}
        self.assertTrue({"chat-online", "chat-premium", "local-llama"} <= aliases)
