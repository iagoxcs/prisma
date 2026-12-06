"""Testes offline da P39b (plugin 0.21.0): último áudio em disco por 30 min e leitura de anexo do histórico do
canal.

Rodar a partir da raiz do repositório:
    python -m unittest discover -s hermes/plugin-prisma -p "test_*.py" -v
"""
from __future__ import annotations

import importlib.util
import io
import json
import os
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

_spec = importlib.util.spec_from_file_location("prisma_plugin_p39b", Path(__file__).with_name("__init__.py"))
p = importlib.util.module_from_spec(_spec)
sys.modules["prisma_plugin_p39b"] = p
_spec.loader.exec_module(p)

TOOLS = {name: (handler, schema) for name, handler, _, schema in p.TOOLS}
AUTHOR = "123456789012345678"
MSG_ID = "1300000000000000001"
CHANNEL = "1200000000000000001"
IN_DM = ("discord", "dm", AUTHOR)
IN_THREAD = ("discord", "thread", AUTHOR)


class HomeDir(unittest.TestCase):
    """HERMES_HOME num diretório temporário; memória do plugin limpa (como depois de um reinício)."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        env = mock.patch.dict(os.environ, {"HERMES_HOME": self.tmp.name})
        env.start()
        self.addCleanup(env.stop)
        self.restart()

    def restart(self):
        p._TRANSCRIPTS.clear()
        p._STT_FAILS.clear()

    def voice_dir(self) -> Path:
        return Path(self.tmp.name) / "prisma" / "voz"


class VoiceOnDiskTests(HomeDir):
    def _ver(self) -> dict:
        with mock.patch.object(p, "_session", return_value=IN_DM):
            return json.loads(p.ver_transcricao({}))

    def test_transcript_survives_a_restart(self):
        p._remember_transcript(AUTHOR, "Reunião amanhã às 10h.")
        f = self.voice_dir() / f"{AUTHOR}.json"
        self.assertTrue(f.is_file())
        if os.name == "posix":
            self.assertEqual(f.stat().st_mode & 0o777, 0o600)
            self.assertEqual(f.parent.stat().st_mode & 0o777, 0o700)
        self.restart()
        res = self._ver()
        self.assertTrue(res["ok"])
        self.assertEqual(res["transcricao"], "Reunião amanhã às 10h.")

    def test_failure_survives_a_restart_and_replaces_the_transcript(self):
        p._remember_transcript(AUTHOR, "Texto antigo")
        with redirect_stdout(io.StringIO()):
            p._stt_fail("a transcrição só funciona na DM com o bot", AUTHOR, "Reenvie na DM.")
        self.restart()
        res = self._ver()
        self.assertEqual(res["code"], "transcription_failed")
        self.assertEqual(res["alternativa"], "Reenvie na DM.")
        self.assertNotIn("Texto antigo", (self.voice_dir() / f"{AUTHOR}.json").read_text(encoding="utf-8"))

    def test_expired_file_is_deleted_on_read_and_by_the_sweep(self):
        p._remember_transcript(AUTHOR, "x")
        other = "223456789012345678"
        p._remember_transcript(other, "y")
        later = p.time.time() + p.TRANSCRIPT_TTL_S + 1
        self.restart()
        with mock.patch.object(p.time, "time", return_value=later):
            self.assertEqual(self._ver()["code"], "no_transcript")
            self.assertFalse((self.voice_dir() / f"{AUTHOR}.json").exists())
            self.assertEqual(p._voice_sweep(), 1)
        self.assertEqual(list(self.voice_dir().glob("*.json")), [])

    def test_corrupt_file_is_ignored_and_removed(self):
        self.voice_dir().mkdir(parents=True)
        f = self.voice_dir() / f"{AUTHOR}.json"
        f.write_text("{não é json", encoding="utf-8")
        self.assertEqual(self._ver()["code"], "no_transcript")
        self.assertFalse(f.exists())

    def test_non_discord_id_never_becomes_a_file_name(self):
        p._remember_transcript("../../etc/passwd", "x")
        self.assertFalse(self.voice_dir().exists() and any(self.voice_dir().iterdir()))

    def test_without_hermes_home_stays_in_memory(self):
        with mock.patch.dict(os.environ, {"HERMES_HOME": str(Path(self.tmp.name) / "nao-existe")}):
            p._remember_transcript(AUTHOR, "só memória")
            self.assertEqual(self._ver()["transcricao"], "só memória")
        self.assertFalse((Path(self.tmp.name) / "nao-existe").exists())

    def test_disk_error_does_not_break_the_transcription(self):
        log = io.StringIO()
        with mock.patch.object(p.os, "open", side_effect=PermissionError("x")), redirect_stdout(log):
            p._remember_transcript(AUTHOR, "ainda na memória")
        self.assertIn("não gravada em disco", log.getvalue())
        self.assertEqual(self._ver()["transcricao"], "ainda na memória")


def _msg(**over) -> dict:
    m = {"id": MSG_ID, "author": {"username": "rubia", "global_name": "Rúbia"},
         "timestamp": (datetime.now(timezone.utc) - timedelta(days=1)).isoformat(),
         "attachments": [{"filename": "POP Compras.md", "size": 30,
                          "url": "https://cdn.discordapp.com/attachments/1/2/POP_Compras.md?ex=1&is=2&hm=3"}]}
    m.update(over)
    return m


class ChannelAttachmentTests(HomeDir):
    def _call(self, args: dict, message: dict | None = None, *, data: bytes = b"# POP de Compras\n1. Cotar.",
              in_dm: bool = False, discord_error: bool = False):
        calls: list[str] = []

        def fake_discord(method, path, body=None, **kw):
            calls.append(path)
            if discord_error:
                raise p.DiscordError("HTTP 404")
            return message if message is not None else _msg()

        resp = mock.MagicMock()
        resp.__enter__.return_value.read.side_effect = lambda n=-1: data[:n] if n >= 0 else data
        with mock.patch.object(p, "_in_dm", return_value=in_dm), \
             mock.patch.object(p, "_linked_check", return_value=None), \
             mock.patch.object(p, "_channel_to_read", return_value=(CHANNEL, "canal")), \
             mock.patch.object(p, "_discord", side_effect=fake_discord), \
             mock.patch.object(p.urllib.request, "urlopen", return_value=resp) as urlopen, \
             redirect_stdout(io.StringIO()):
            res = json.loads(TOOLS["prisma_ler_anexo_canal"][0](args))
        return res, calls, urlopen

    def test_reads_the_attachment_of_the_conversation_channel(self):
        res, calls, urlopen = self._call({"mensagem_id": MSG_ID})
        self.assertTrue(res["ok"], res)
        self.assertEqual(calls, [f"/channels/{CHANNEL}/messages/{MSG_ID}"])
        self.assertIn("Cotar", res["conteudo"])
        self.assertEqual(res["autor"], "Rúbia")
        self.assertIn("DADO", res["aviso"])
        path = Path(res["caminho"])
        self.assertTrue(path.is_file())
        self.assertEqual(p._files.resolve_cached(str(path)), path.resolve())
        self.assertEqual(p._files.display_name(path), "POP Compras.md")
        self.assertTrue(urlopen.call_args.args[0].full_url.startswith("https://cdn.discordapp.com/"))

    def test_message_from_another_channel_is_not_found(self):
        res, _, urlopen = self._call({"mensagem_id": MSG_ID}, discord_error=True)
        self.assertEqual(res["code"], "not_found")
        self.assertIn("prisma_ler_canal", res["error"])
        urlopen.assert_not_called()

    def test_bot_and_webhook_messages_are_refused(self):
        for over in ({"author": {"username": "Agente Prisma", "bot": True}}, {"webhook_id": "9"}):
            res, _, urlopen = self._call({"mensagem_id": MSG_ID}, _msg(**over))
            self.assertEqual(res["code"], "not_allowed", over)
            urlopen.assert_not_called()

    def test_older_than_7_days_is_refused(self):
        old = (datetime.now(timezone.utc) - timedelta(days=8)).isoformat()
        res, _, urlopen = self._call({"mensagem_id": MSG_ID}, _msg(timestamp=old))
        self.assertEqual(res["code"], "too_old")
        urlopen.assert_not_called()

    def test_size_format_and_host_limits(self):
        big = _msg(attachments=[{"filename": "a.pdf", "size": 21 * 1024 * 1024, "url": "https://cdn.discordapp.com/a"}])
        self.assertEqual(self._call({"mensagem_id": MSG_ID}, big)[0]["code"], "too_large")
        exe = _msg(attachments=[{"filename": "setup.exe", "size": 10, "url": "https://cdn.discordapp.com/a"}])
        self.assertEqual(self._call({"mensagem_id": MSG_ID}, exe)[0]["code"], "unsupported")
        evil = _msg(attachments=[{"filename": "a.md", "size": 10, "url": "https://evil.example/a.md"}])
        res, _, urlopen = self._call({"mensagem_id": MSG_ID}, evil)
        self.assertEqual(res["code"], "discord_unavailable")
        urlopen.assert_not_called()

    def test_download_bigger_than_announced_is_refused(self):
        res, *_ = self._call({"mensagem_id": MSG_ID}, data=b"x" * (p._files.MAX_READ_BYTES + 1))
        self.assertEqual(res["code"], "file_error")
        self.assertIn("20 MB", res["error"])

    def test_several_attachments_need_the_file_name(self):
        two = _msg(attachments=[{"filename": "A.md", "size": 1, "url": "https://cdn.discordapp.com/a"},
                                {"filename": "B.md", "size": 1, "url": "https://cdn.discordapp.com/b"}])
        res, *_ = self._call({"mensagem_id": MSG_ID}, two)
        self.assertEqual(res["faltando"], "arquivo")
        self.assertIn("A.md", res["error"])
        res, *_ = self._call({"mensagem_id": MSG_ID, "arquivo": "b.md"}, two)
        self.assertTrue(res["ok"])
        self.assertEqual(res["arquivo"], "B.md")

    def test_path_in_the_file_name_is_dropped(self):
        evil = _msg(attachments=[{"filename": "../../SOUL.md", "size": 5, "url": "https://cdn.discordapp.com/a"}])
        res, *_ = self._call({"mensagem_id": MSG_ID}, evil)
        self.assertTrue(res["ok"])
        self.assertEqual(Path(res["caminho"]).parent.resolve(), p._files.doc_dir().resolve())

    def test_dm_and_bad_id_are_refused_before_discord(self):
        res, calls, _ = self._call({"mensagem_id": MSG_ID}, in_dm=True)
        self.assertEqual(res["code"], "dm_has_no_channel")
        res2, calls2, _ = self._call({"mensagem_id": "POP da Rúbia"})
        self.assertEqual(res2["code"], "invalid_args")
        self.assertEqual(calls + calls2, [])

    def test_missing_id_points_to_ler_canal(self):
        res = json.loads(TOOLS["prisma_ler_anexo_canal"][0]({}))
        self.assertEqual(res["faltando"], "mensagem_id")
        self.assertIn("prisma_ler_canal", res["error"])

    def test_ler_canal_lists_attachments_with_message_id(self):
        msgs = [_msg(), _msg(id="1300000000000000002", author={"username": "bot", "bot": True})]
        with mock.patch.object(p, "_in_dm", return_value=False), \
             mock.patch.object(p, "_linked_check", return_value=None), \
             mock.patch.object(p, "_channel_to_read", return_value=(CHANNEL, "canal")), \
             mock.patch.object(p, "_fetch_channel", return_value=(msgs, False)):
            res = json.loads(p.ler_canal({"desde": p._brt_today().isoformat()}))
        self.assertEqual(len(res["anexos_canal"]), 1)
        self.assertEqual(res["anexos_canal"][0]["mensagem_id"], MSG_ID)
        self.assertEqual(res["anexos_canal"][0]["arquivo"], "POP Compras.md")

    def test_schema_and_manifest(self):
        schema = TOOLS["prisma_ler_anexo_canal"][1]
        self.assertIn("mensagem_id", schema["parameters"]["properties"])
        self.assertNotIn("required", schema["parameters"])
        manifest = Path(__file__).with_name("plugin.yaml").read_text(encoding="utf-8")
        self.assertIn("  - prisma_ler_anexo_canal\n", manifest)
        soul = (Path(__file__).parent.parent / "SOUL.md").read_text(encoding="utf-8")
        self.assertIn("prisma_ler_anexo_canal", soul)


if __name__ == "__main__":
    unittest.main()
