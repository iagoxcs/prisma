"""Testes offline da P39a (plugin 0.20.0): motivo da falha da transcrição, orientação quando falta o caminho do
anexo e aviso de anexos do canal.

Rodar a partir da raiz do repositório:
    python -m unittest discover -s hermes/plugin-prisma -p "test_*.py" -v
"""
from __future__ import annotations

import importlib.util
import io
import json
import subprocess
import sys
import unittest
import urllib.error
from contextlib import redirect_stdout
from datetime import date
from pathlib import Path
from unittest import mock

_spec = importlib.util.spec_from_file_location("prisma_plugin_p39", Path(__file__).with_name("__init__.py"))
p = importlib.util.module_from_spec(_spec)
sys.modules["prisma_plugin_p39"] = p
_spec.loader.exec_module(p)

AUTHOR = "123456789012345678"
IN_DM = ("discord", "dm", AUTHOR)
IN_THREAD = ("discord", "thread", AUTHOR)


def _transcribe(session=IN_DM, in_dm=True, whoami=None, env=None, to_mp3=None, urlopen=None):
    env = {"PRISMA_STT_OPENAI_KEY": "k"} if env is None else env
    log = io.StringIO()
    with mock.patch.object(p, "_session", return_value=session), \
         mock.patch.object(p, "_in_dm", return_value=in_dm), \
         mock.patch.object(p, "_request", return_value=whoami or {"ok": True}), \
         mock.patch.object(p, "_env", side_effect=lambda n: env.get(n, "")), \
         mock.patch.object(p, "_to_mp3", side_effect=to_mp3 or (lambda f, d: f)), \
         mock.patch.object(p.os.path, "getsize", return_value=1000), \
         mock.patch("builtins.open", mock.mock_open(read_data=b"mp3")), \
         mock.patch.object(p.urllib.request, "urlopen", side_effect=urlopen or AssertionError("rede")), \
         redirect_stdout(log):
        out = p.transcribe_voice("/opt/data/cache/documents/audio_x.ogg")
    return out, log.getvalue()


class TranscriptionFailureTests(unittest.TestCase):
    def setUp(self):
        p._TRANSCRIPTS.clear()
        p._STT_FAILS.clear()

    def _ver(self) -> dict:
        with mock.patch.object(p, "_session", return_value=IN_DM):
            return json.loads(p.ver_transcricao({}))

    def test_voice_outside_dm_gives_reason_and_alternative(self):
        out, log = _transcribe(session=IN_THREAD, in_dm=False)
        self.assertFalse(out["success"])
        self.assertIn("só funciona na DM", out["error"])
        self.assertIn("só funciona na DM", log)
        res = self._ver()
        self.assertEqual(res["code"], "transcription_failed")
        self.assertIn("DM", res["motivo"])
        self.assertIn("reenviar a mensagem de voz na DM", res["alternativa"])
        self.assertIn("Não invente", res["error"])

    def test_http_error_logs_the_status_code_only(self):
        def boom(*a, **k):
            raise urllib.error.HTTPError("https://api", 401, "Unauthorized", {}, None)
        out, log = _transcribe(urlopen=boom)
        self.assertFalse(out["success"])
        self.assertIn("HTTP 401", log)
        self.assertIn("administrador", self._ver()["alternativa"])

    def test_rate_limit_and_server_error(self):
        for code, word in ((429, "limite"), (500, "HTTP 500")):
            def boom(*a, _c=code, **k):
                raise urllib.error.HTTPError("https://api", _c, "x", {}, None)
            _transcribe(urlopen=boom)
            self.assertIn(word, self._ver()["motivo"], code)

    def test_ffmpeg_failure_and_timeout(self):
        def bad(f, d):
            raise subprocess.CalledProcessError(1, ["ffmpeg"], stderr=b"conteudo nao vai ao log")
        out, log = _transcribe(to_mp3=bad)
        self.assertIn("ffmpeg", log)
        self.assertNotIn("conteudo nao vai ao log", log)
        self.assertIn("gravar de novo", self._ver()["alternativa"])

        def slow(f, d):
            raise subprocess.TimeoutExpired(["ffmpeg"], 180)
        _transcribe(to_mp3=slow)
        self.assertIn("passou do tempo", self._ver()["motivo"])

    def test_network_timeout(self):
        def slow(*a, **k):
            raise urllib.error.URLError(TimeoutError("timed out"))
        _transcribe(urlopen=slow)
        self.assertIn("não respondeu a tempo", self._ver()["motivo"])

        def down(*a, **k):
            raise urllib.error.URLError(OSError("refused"))
        _transcribe(urlopen=down)
        self.assertIn("sem conexão", self._ver()["motivo"])

    def test_not_linked_and_not_configured(self):
        _transcribe(whoami={"ok": False, "code": "not_linked"})
        self.assertIn("vinculadas", self._ver()["motivo"])
        _transcribe(env={})
        self.assertIn("não está configurada", self._ver()["motivo"])

    def test_success_clears_the_failure_and_failure_clears_the_transcript(self):
        _transcribe(session=IN_THREAD, in_dm=False)
        p._remember_transcript(AUTHOR, "Texto novo")
        res = self._ver()
        self.assertTrue(res["ok"])
        self.assertEqual(res["transcricao"], "Texto novo")
        _transcribe(session=IN_THREAD, in_dm=False)
        self.assertEqual(self._ver()["code"], "transcription_failed")

    def test_failure_expires_after_30_minutes(self):
        _transcribe(session=IN_THREAD, in_dm=False)
        with mock.patch.object(p.time, "time", return_value=p.time.time() + p.TRANSCRIPT_TTL_S + 1):
            self.assertEqual(self._ver()["code"], "no_transcript")

    def test_register_transcript_also_explains_the_failure(self):
        _transcribe(session=IN_THREAD, in_dm=False)
        with mock.patch.object(p, "_session", return_value=IN_DM), \
             mock.patch.object(p, "_propose") as propose:
            res = json.loads(p.registrar_transcricao({"project_id": "x", "title": "Áudio"}))
        self.assertEqual(res["code"], "transcription_failed")
        propose.assert_not_called()

    def test_without_any_audio_says_to_send_again(self):
        res = self._ver()
        self.assertEqual(res["code"], "no_transcript")
        self.assertIn("escreva o texto", res["error"])


class AttachmentGuidanceTests(unittest.TestCase):
    def test_missing_path_says_to_look_back_before_asking(self):
        with mock.patch.object(p, "_linked_check", side_effect=AssertionError("rede")):
            res = json.loads(p.ler_arquivo({}))
        self.assertEqual(res["code"], "invalid_args")
        self.assertIn("mensagens anteriores", res["error"])
        self.assertIn("reenviar", res["error"])
        self.assertIn("colar o texto", res["error"])

    def test_file_gone_from_cache_has_its_own_message(self):
        base = p._files.doc_dir().resolve()
        with self.assertRaises(p._files.FileError) as cm:
            p._files.resolve_cached(str(base / "doc_000000000000_sumiu.md"))
        self.assertIn("não está mais disponível", str(cm.exception))
        with self.assertRaises(p._files.FileError) as cm:
            p._files.resolve_cached(str(base.parent / "fora.md"))
        self.assertIn("Só leio arquivos", str(cm.exception))

    def test_channel_attachments_are_flagged(self):
        msgs = [{"author": {"username": "rubia"}, "content": "segue o POP", "timestamp": "2026-12-04T13:00:00+00:00",
                 "attachments": [{"filename": "POP.docx"}]}]
        with mock.patch.object(p, "_in_dm", return_value=False), \
             mock.patch.object(p, "_brt_today", return_value=date(2026, 12, 4)), \
             mock.patch.object(p, "_linked_check", return_value=None), \
             mock.patch.object(p, "_channel_to_read", return_value=("1", "canal")), \
             mock.patch.object(p, "_fetch_channel", return_value=(msgs, False)):
            res = json.loads(p.ler_canal({"desde": "2026-12-04"}))
        self.assertIn("[anexos: POP.docx]", res["conteudo"])
        self.assertIn("prisma_ler_anexo_canal", res["anexos"])

        msgs[0]["attachments"] = []
        with mock.patch.object(p, "_in_dm", return_value=False), \
             mock.patch.object(p, "_brt_today", return_value=date(2026, 12, 4)), \
             mock.patch.object(p, "_linked_check", return_value=None), \
             mock.patch.object(p, "_channel_to_read", return_value=("1", "canal")), \
             mock.patch.object(p, "_fetch_channel", return_value=(msgs, False)):
            self.assertNotIn("anexos", json.loads(p.ler_canal({"desde": "2026-12-04"})))


class SoulTests(unittest.TestCase):
    def test_soul_tells_to_look_back_and_report_the_reason(self):
        soul = (Path(__file__).parent.parent / "SOUL.md").read_text(encoding="utf-8")
        self.assertIn("Antes de dizer que não há anexo", soul)
        self.assertIn("conte o motivo", soul)


if __name__ == "__main__":
    unittest.main()
