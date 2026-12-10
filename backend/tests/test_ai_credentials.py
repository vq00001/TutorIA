"""Pruebas de cifrado independientes de PostgreSQL."""

import os
import unittest
from unittest.mock import patch

from cryptography.fernet import Fernet

from backend.db.ai_credentials import decrypt_api_key, encrypt_api_key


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
