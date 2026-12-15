import importlib
import os
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi import HTTPException

TTS_DIR = str(Path(__file__).resolve().parent)
if TTS_DIR not in sys.path:
    sys.path.insert(0, TTS_DIR)


class ModularTtsServerTests(unittest.TestCase):
    def _load_server(self, enabled_langs: str = "en", api_key: str = ""):
        os.environ["VOICE_TTS_ENABLED_LANGS"] = enabled_langs
        os.environ["VOICE_TTS_PREWARM"] = "0"
        os.environ["VOICE_TTS_API_KEY"] = api_key
        if "voice_tts_server" in sys.modules:
            return importlib.reload(sys.modules["voice_tts_server"])
        return importlib.import_module("voice_tts_server")

    def test_single_model_health_and_disabled_lang_rejection(self):
        srv = self._load_server(enabled_langs="en", api_key="")
        health = srv.health()
        self.assertTrue(health["ok"])
        self.assertEqual(health["enabled_langs"], ["en"])

        with self.assertRaises(HTTPException) as ctx:
            srv.synthesize(srv.SynthesizeRequest(text="Merhaba", lang="tr"), authorization=None)
        self.assertEqual(ctx.exception.status_code, 400)
        self.assertIn("not enabled", ctx.exception.detail)

    def test_bearer_auth_and_empty_text(self):
        srv = self._load_server(enabled_langs="en", api_key="top-secret")
        with self.assertRaises(HTTPException) as unauth:
            srv.synthesize(srv.SynthesizeRequest(text="Hello", lang="en"), authorization=None)
        self.assertEqual(unauth.exception.status_code, 401)

        with self.assertRaises(HTTPException) as empty:
            srv.synthesize(srv.SynthesizeRequest(text="   ", lang="en"), authorization="Bearer top-secret")
        self.assertEqual(empty.exception.status_code, 400)

        with patch.object(srv, "_synthesize_cached", return_value=b"RIFFmock"):
            resp = srv.synthesize(
                srv.SynthesizeRequest(text="Hello", lang="en"),
                authorization="Bearer top-secret",
            )
            self.assertEqual(resp.status_code, 200)
            self.assertEqual(resp.media_type, "audio/wav")


if __name__ == "__main__":
    unittest.main()
