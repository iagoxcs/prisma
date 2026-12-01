"""Testes offline da onda 11 (plugin 0.15.0): caminho/path nos arquivos, transcrição visível ao assistente,
busca de pessoa, tarefa pessoal e leitura do histórico do canal.

Sem rede: gateway, Discord e contexto de sessão do Hermes são simulados.
Rodar a partir da raiz do repositório:
    python -m unittest discover -s hermes/plugin-prisma -p "test_*.py" -v
"""
from __future__ import annotations

import importlib.util
import json
import sys
import unittest
from datetime import date, datetime, timedelta
from pathlib import Path
from unittest import mock

_spec = importlib.util.spec_from_file_location("prisma_plugin_onda11", Path(__file__).with_name("__init__.py"))
p = importlib.util.module_from_spec(_spec)
sys.modules["prisma_plugin_onda11"] = p
_spec.loader.exec_module(p)

AUTHOR = "123456789012345678"
CHANNEL = "423456789012345678"
IN_DM = ("discord", "dm", AUTHOR)
IN_CHANNEL = ("discord", "group", AUTHOR)
SCHEMAS = {name: schema for name, _, _, schema in p.TOOLS}


def _msg(mid: int, when: datetime, text: str, *, bot: bool = False, name: str = "Ana") -> dict:
    return {"id": str(mid), "timestamp": when.isoformat(), "content": text,
            "author": {"username": name.lower(), "global_name": name, "bot": bot}}


class PathAliasTests(unittest.TestCase):
    def test_schemas_accept_path_and_do_not_require_caminho(self):
        for name in ("prisma_ler_arquivo", "prisma_registrar_arquivo", "prisma_anexar_arquivo"):
            params = SCHEMAS[name]["parameters"]
            self.assertIn("path", params["properties"], name)
            self.assertNotIn("caminho", params.get("required", []), name)

    def test_read_with_path_uses_it(self):
        with mock.patch.object(p, "_linked_check", return_value=None), \
             mock.patch.object(p._files, "resolve_cached", side_effect=lambda raw: Path(raw)) as resolve, \
             mock.patch.object(p._files, "extract_text", return_value=("txt", "conteúdo")):
            res = json.loads(p.ler_arquivo({"path": "/opt/data/cache/documents/x.txt"}))
        self.assertTrue(res["ok"])
        resolve.assert_called_once_with("/opt/data/cache/documents/x.txt")

    def test_missing_path_is_refused_before_the_gateway(self):
        with mock.patch.object(p, "_linked_check") as check:
            for fn in (p.ler_arquivo, p.registrar_arquivo, p.anexar_arquivo):
                res = json.loads(fn({}))
                self.assertEqual(res["code"], "invalid_args")
                self.assertIn("It is saved at:", res["error"])
        check.assert_not_called()


class BridgeNoteTests(unittest.TestCase):
    def test_every_tool_says_bridge_tools_never_go_inside_tool_call(self):
        for name, schema in SCHEMAS.items():
            self.assertIn("tool_describe nunca vão dentro de tool_call", schema["description"], name)


class TranscriptTests(unittest.TestCase):
    def setUp(self):
        p._TRANSCRIPTS.clear()

    def test_ver_transcricao_returns_the_text_as_data(self):
        p._remember_transcript(AUTHOR, "Reunião com a Zuppani amanhã às 10h.")
        with mock.patch.object(p, "_session", return_value=IN_DM):
            res = json.loads(p.ver_transcricao({}))
        self.assertTrue(res["ok"])
        self.assertEqual(res["transcricao"], "Reunião com a Zuppani amanhã às 10h.")
        self.assertIn("DADO", res["aviso_transcricao"])

    def test_ver_transcricao_without_audio_says_so(self):
        with mock.patch.object(p, "_session", return_value=IN_DM):
            res = json.loads(p.ver_transcricao({}))
        self.assertEqual(res["code"], "no_transcript")

    def test_ver_transcricao_outside_discord_is_refused(self):
        p._remember_transcript(AUTHOR, "x")
        with mock.patch.object(p, "_session", return_value=("cli", "dm", AUTHOR)):
            res = json.loads(p.ver_transcricao({}))
        self.assertEqual(res["code"], "discord_only")

    def test_registrar_transcricao_shows_the_text_to_the_assistant(self):
        p._remember_transcript(AUTHOR, "Texto do áudio")
        proposed = json.dumps({"ok": True, "pending_id": "abc", "summary": "Registrar transcrição"})
        with mock.patch.object(p, "_session", return_value=IN_DM), \
             mock.patch.object(p, "_propose", return_value=proposed) as propose:
            res = json.loads(p.registrar_transcricao({"project_id": "p", "title": "Áudio"}))
        self.assertEqual(res["transcricao"], "Texto do áudio")
        self.assertEqual(propose.call_args.args[1]["body"], "Texto do áudio")

    def test_long_transcript_is_cut(self):
        p._remember_transcript(AUTHOR, "a" * (p.READ_MAX_CHARS + 5))
        with mock.patch.object(p, "_session", return_value=IN_DM):
            res = json.loads(p.ver_transcricao({}))
        self.assertEqual(len(res["transcricao"]), p.READ_MAX_CHARS)
        self.assertIn("transcricao_cortada", res)


class PersonAndPersonalTaskTests(unittest.TestCase):
    def test_buscar_pessoa_calls_search_users(self):
        with mock.patch.object(p, "_call", return_value="{}") as call:
            p.buscar_pessoa({"nome": " Ana "})
        call.assert_called_once_with("search_users", {"query": "Ana"})

    def test_criar_tarefa_pessoal_proposes_only_known_fields(self):
        with mock.patch.object(p, "_propose", return_value="{}") as propose:
            p.criar_tarefa_pessoal({"title": " Ligar para o cliente ", "due_date": "2026-12-11", "project_id": "x"})
        action, params = propose.call_args.args
        self.assertEqual(action, "create_personal_task")
        self.assertEqual(params, {"title": "Ligar para o cliente", "due_date": "2026-12-11"})

    def test_project_task_description_points_to_the_personal_tool(self):
        self.assertIn("prisma_criar_tarefa_pessoal", SCHEMAS["prisma_criar_tarefa"]["description"])
        self.assertIn("prisma_buscar_pessoa", SCHEMAS["prisma_criar_tarefas_lote"]["description"])


class ChannelReadTests(unittest.TestCase):
    TODAY = date(2026, 12, 1)

    def _run(self, args, pages=None, session=IN_CHANNEL):
        calls = []

        def fake_discord(method, path, *a, **k):
            calls.append(path)
            return pages.pop(0) if pages else []

        with mock.patch.object(p, "_session", return_value=session), \
             mock.patch.object(p, "_session_ids", return_value=(None, CHANNEL, None)), \
             mock.patch.object(p, "_linked_check", return_value=None), \
             mock.patch.object(p, "_brt_today", return_value=self.TODAY), \
             mock.patch.object(p, "_discord", side_effect=fake_discord):
            return json.loads(p.ler_canal(args)), calls

    def test_dm_is_refused(self):
        res, calls = self._run({"desde": "2026-11-30"}, session=IN_DM)
        self.assertEqual(res["code"], "dm_has_no_channel")
        self.assertEqual(calls, [])

    def test_period_rules(self):
        self.assertEqual(self._run({})[0]["code"], "invalid_args")
        self.assertEqual(self._run({"desde": "30/11/2026"})[0]["code"], "invalid_args")
        self.assertEqual(self._run({"desde": "2026-11-01"})[0]["code"], "invalid_args")  # mais de 7 dias
        self.assertEqual(self._run({"desde": "2026-12-05"})[0]["code"], "invalid_args")  # futuro
        self.assertTrue(self._run({"desde": "2026-11-25"})[0]["ok"])  # 7 dias, até hoje

    def test_reads_only_the_period_without_bots_in_order(self):
        brt = p.BRT
        day = datetime(2026, 11, 30, tzinfo=brt)

        def sid(dt):
            return p._snowflake_for(dt) + 1

        before = _msg(sid(day - timedelta(minutes=1)), day - timedelta(minutes=1), "fora (antes)")
        first = _msg(sid(day + timedelta(hours=9)), day + timedelta(hours=9), "bom dia", name="Iago")
        bot = _msg(sid(day + timedelta(hours=10)), day + timedelta(hours=10), "prévia", bot=True)
        second = _msg(sid(day + timedelta(hours=11)), day + timedelta(hours=11), "decidido: entregar sexta")
        after = _msg(sid(day + timedelta(days=1, minutes=1)), day + timedelta(days=1, minutes=1), "fora (depois)")
        # A API devolve a página da mais nova para a mais antiga; "antes" não viria (after), mas não pode atrapalhar.
        res, calls = self._run({"desde": "2026-11-30", "ate": "2026-11-30"}, pages=[[after, second, bot, first]])
        self.assertTrue(res["ok"])
        self.assertEqual(res["mensagens"], 2)
        self.assertEqual(res["conteudo"].splitlines(),
                         ["[30/11 09:00] Iago: bom dia", "[30/11 11:00] Ana: decidido: entregar sexta"])
        self.assertEqual(res["periodo"], "30/11/2026 a 30/11/2026")
        self.assertIn(f"/channels/{CHANNEL}/messages?limit=100&after=", calls[0])
        self.assertEqual(int(calls[0].rsplit("=", 1)[1]), p._snowflake_for(day) - 1)
        self.assertNotIn("fora", res["conteudo"])
        self.assertIsNotNone(before)

    def test_paginates_until_a_short_page(self):
        day = datetime(2026, 11, 30, tzinfo=p.BRT)
        page1 = [_msg(p._snowflake_for(day + timedelta(seconds=i)) + 1, day + timedelta(seconds=i), f"m{i}") for i in range(100)]
        page2 = [_msg(p._snowflake_for(day + timedelta(seconds=200)) + 1, day + timedelta(seconds=200), "ultima")]
        res, calls = self._run({"desde": "2026-11-30", "ate": "2026-11-30"}, pages=[page1, page2])
        self.assertEqual(res["mensagens"], 101)
        self.assertEqual(len(calls), 2)
        self.assertEqual(int(calls[1].rsplit("=", 1)[1]), int(page1[-1]["id"]))

    def test_attachment_names_and_empty_period(self):
        line = p._message_line({"id": "1", "timestamp": "2026-11-30T12:00:00+00:00", "content": "",
                                "attachments": [{"filename": "ata.pdf"}], "author": {"username": "bia"}})
        self.assertEqual(line, "[30/11 09:00] bia: [anexos: ata.pdf]")
        res, _ = self._run({"desde": "2026-11-30"}, pages=[[]])
        self.assertEqual(res["mensagens"], 0)
        self.assertIn("observacao", res)

    def test_discord_error_suggests_pasting(self):
        with mock.patch.object(p, "_session", return_value=IN_CHANNEL), \
             mock.patch.object(p, "_session_ids", return_value=(None, CHANNEL, None)), \
             mock.patch.object(p, "_linked_check", return_value=None), \
             mock.patch.object(p, "_discord", side_effect=p.DiscordError("HTTP 403")):
            res = json.loads(p.ler_canal({"desde": p._brt_today().isoformat()}))
        self.assertEqual(res["code"], "discord_unavailable")
        self.assertIn("colar", res["error"])


THREAD = "623456789012345678"
PARENT = "723456789012345678"
BOT_ID = "823456789012345678"


class ChannelInThreadTests(unittest.TestCase):
    """0.15.1: chamado com @ num canal, o Hermes abre um tópico e a conversa segue nele."""

    def setUp(self):
        p._BOT_USER_ID = None

    def _read(self, owner: str, ids=(THREAD, THREAD, PARENT)):
        calls = []

        def fake_discord(method, path, *a, **k):
            calls.append(path)
            if path == "/users/@me":
                return {"id": BOT_ID}
            if path == f"/channels/{THREAD}":
                return {"id": THREAD, "type": 11, "parent_id": PARENT, "owner_id": owner}
            return []

        with mock.patch.object(p, "_session", return_value=("discord", "thread", AUTHOR)), \
             mock.patch.object(p, "_session_ids", return_value=ids), \
             mock.patch.object(p, "_linked_check", return_value=None), \
             mock.patch.object(p, "_discord", side_effect=fake_discord):
            res = json.loads(p.ler_canal({"desde": p._brt_today().isoformat()}))
        return res, [c for c in calls if "/messages" in c], calls

    def test_thread_opened_by_the_bot_reads_the_origin_channel(self):
        res, reads, _ = self._read(owner=BOT_ID)
        self.assertTrue(res["ok"])
        self.assertEqual(res["lido"], "canal de origem do tópico")
        self.assertTrue(reads[0].startswith(f"/channels/{PARENT}/messages"))

    def test_thread_opened_by_a_person_reads_the_thread(self):
        res, reads, _ = self._read(owner=AUTHOR)
        self.assertEqual(res["lido"], "tópico")
        self.assertTrue(reads[0].startswith(f"/channels/{THREAD}/messages"))

    def test_plain_channel_reads_the_channel_without_looking_up_threads(self):
        res, reads, calls = self._read(owner=BOT_ID, ids=(None, CHANNEL, None))
        self.assertEqual(res["lido"], "canal")
        self.assertTrue(reads[0].startswith(f"/channels/{CHANNEL}/messages"))
        self.assertNotIn("/users/@me", calls)


class ManifestTests(unittest.TestCase):
    def test_manifest_lists_every_tool(self):
        manifest = Path(__file__).with_name("plugin.yaml").read_text(encoding="utf-8")
        for name in SCHEMAS:
            self.assertIn(f"  - {name}\n", manifest, name)


if __name__ == "__main__":
    unittest.main()
