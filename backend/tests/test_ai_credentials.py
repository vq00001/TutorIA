"""Pruebas de cifrado independientes de PostgreSQL."""

import os
import tempfile
from pathlib import Path
import unittest
from unittest.mock import patch

from cryptography.fernet import Fernet

from backend.db.ai_credentials import decrypt_api_key, encrypt_api_key
from backend.db.initialize_ai_key import initialize_key


class TestAICredentials(unittest.TestCase):
    def test_round_trip_and_random_ciphertext(self):
        with patch.dict(os.environ, {"AI_SETTINGS_ENCRYPTION_KEY": Fernet.generate_key().decode()}):
            first = encrypt_api_key("test-secret")
            second = encrypt_api_key("test-secret")
            self.assertNotIn("test-secret", first)
            self.assertNotEqual(first, second)
            self.assertEqual(decrypt_api_key(first), "test-secret")

    def test_wrong_key_and_corrupted_ciphertext_fail(self):
        with patch.dict(os.environ, {"AI_SETTINGS_ENCRYPTION_KEY": Fernet.generate_key().decode()}):
            ciphertext = encrypt_api_key("test-secret")
            with self.assertRaises(ValueError):
                decrypt_api_key("invalid")
        with patch.dict(os.environ, {"AI_SETTINGS_ENCRYPTION_KEY": Fernet.generate_key().decode()}):
            with self.assertRaises(ValueError):
                decrypt_api_key(ciphertext)

    def test_missing_or_invalid_master_key(self):
        for key in ("", "invalid"):
            with patch.dict(os.environ, {"AI_SETTINGS_ENCRYPTION_KEY": key}):
                with self.assertRaises(ValueError):
                    encrypt_api_key("test-secret")

    def test_generated_key_persists_and_can_be_shared(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "ai-settings.key"
            initialize_key(path)
            original = path.read_bytes()
            self.assertEqual(path.stat().st_mode & 0o777, 0o600)
            env = {"AI_SETTINGS_ENCRYPTION_KEY": "", "AI_SETTINGS_ENCRYPTION_KEY_FILE": str(path)}
            with patch.dict(os.environ, env):
                ciphertext = encrypt_api_key("test-secret")
            initialize_key(path)
            self.assertEqual(path.read_bytes(), original)
            with patch.dict(os.environ, env):
                self.assertEqual(decrypt_api_key(ciphertext), "test-secret")

    def test_explicit_key_takes_precedence(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "ai-settings.key"
            initialize_key(path)
            original = path.read_bytes()
            explicit = Fernet.generate_key()
            initialize_key(path, explicit.decode())
            self.assertEqual(path.read_bytes(), original)
            with patch.dict(os.environ, {
                "AI_SETTINGS_ENCRYPTION_KEY": explicit.decode(),
                "AI_SETTINGS_ENCRYPTION_KEY_FILE": str(path),
            }):
                ciphertext = encrypt_api_key("test-secret")
                self.assertEqual(Fernet(explicit).decrypt(ciphertext.encode()), b"test-secret")

    def test_invalid_persisted_key_is_not_replaced(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "ai-settings.key"
            path.write_bytes(b"invalid")
            with self.assertRaises(ValueError):
                initialize_key(path)
            self.assertEqual(path.read_bytes(), b"invalid")

    def test_missing_key_file_fails(self):
        with tempfile.TemporaryDirectory() as directory:
            with patch.dict(os.environ, {
                "AI_SETTINGS_ENCRYPTION_KEY": "",
                "AI_SETTINGS_ENCRYPTION_KEY_FILE": str(Path(directory) / "missing"),
            }):
                with self.assertRaises(ValueError):
                    encrypt_api_key("test-secret")
