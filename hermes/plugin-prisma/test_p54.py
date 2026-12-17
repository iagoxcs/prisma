"""Testes offline da P54 (plugin 0.30.0): agenda, e-mail e Teams do Microsoft 365, só na DM.

Sem rede: gateway, Discord, leitor rápido e contexto de sessão do Hermes são simulados.
Rodar a partir da raiz do repositório:
    python -m unittest discover -s hermes/plugin-prisma -p "test_*.py" -v
"""
from __future__ import annotations

import base64
import importlib.util
import json
import os
import re
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

_spec = importlib.util.spec_from_file_location("prisma_plugin_p54", Path(__file__).with_name("__init__.py"))
p = importlib.util.module_from_spec(_spec)
sys.modules["prisma_plugin_p54"] = p
_spec.loader.exec_module(p)

AUTHOR = "123456789012345678"
DM_CHANNEL = "523456789012345678"
IN_DM = ("discord", "dm", AUTHOR)
IN_CHANNEL = ("discord", "group", AUTHOR)
OUTSIDE = ("cli", "dm", AUTHOR)
SCHEMAS = {name: schema for name, _, _, schema in p.TOOLS}
HANDLERS = {name: handler for name, handler, _, _ in p.TOOLS}

M365_TOOLS = {
    "prisma_microsoft_conta": p.microsoft_conta,
    "prisma_agenda_listar": p.agenda_listar,
    "prisma_agenda_horarios_livres": p.agenda_horarios_livres,
    "prisma_agenda_criar": p.agenda_criar,
    "prisma_agenda_alterar": p.agenda_alterar,
    "prisma_agenda_cancelar": p.agenda_cancelar,
    "prisma_agenda_responder": p.agenda_responder,
    "prisma_email_listar": p.email_listar,
    "prisma_email_ler": p.email_ler,
    "prisma_email_anexo": p.email_anexo,
    "prisma_teams_transcricao": p.teams_transcricao,
}


class DmOnlyTests(unittest.TestCase):
    def test_channel_and_outside_discord_are_refused_before_the_gateway(self):
        for session, code in ((IN_CHANNEL, "dm_only"), (OUTSIDE, "discord_only")):
            with mock.patch.object(p, "_session", return_value=session), \
                 mock.patch.object(p, "_request") as req, mock.patch.object(p, "_propose") as prop:
                for name, fn in M365_TOOLS.items():
                    res = json.loads(fn({"evento_id": "AAMkEvento1", "email_id": "AAMkEmail01", "anexo_id": "AAMkAnexo1"}))
                    self.assertEqual(res["code"], code, name)
            req.assert_not_called()
            prop.assert_not_called()

    def test_every_tool_says_dm_only_and_has_no_user_parameter(self):
        for name in M365_TOOLS:
            schema = SCHEMAS[name]
            self.assertIn("Só na DM", schema["description"], name)
            self.assertIn("tool_describe nunca vão dentro de tool_call", schema["description"], name)
            self.assertNotIn("required", schema["parameters"], name)  # P37
            for prop in schema["parameters"]["properties"]:
                self.assertNotIn("user", prop, name)
                self.assertNotIn("discord", prop, name)


class ReadTests(unittest.TestCase):
    def _run(self, fn, args, response=None):
        with mock.patch.object(p, "_session", return_value=IN_DM), \
             mock.patch.object(p, "_request", return_value=response or {"ok": True, "data": {}}) as req:
            out = json.loads(fn(args))
        return out, req

    def test_status_and_lists_call_the_gateway_with_known_fields_only(self):
        _, req = self._run(p.microsoft_conta, {"x": 1})
        req.assert_called_once_with("m365_status", {})
        out, req = self._run(p.agenda_listar, {"inicio": " 2026-12-15 ", "fim": "2026-12-19", "user": "x"})
        req.assert_called_once_with("m365_list_events", {"inicio": "2026-12-15", "fim": "2026-12-19"})
        self.assertIn("DADO", out["aviso"])
        _, req = self._run(p.agenda_listar, {"evento_id": "AAMkEvento1"})
        req.assert_called_once_with("m365_get_event", {"evento_id": "AAMkEvento1"})
        _, req = self._run(p.email_listar, {"pasta": "entrada", "nao_lidos": True, "busca": "Sallo", "outro": 1})
        req.assert_called_once_with("m365_list_mail", {"pasta": "entrada", "nao_lidos": True, "busca": "Sallo"})

    def test_free_busy_with_ambiguous_name_asks_the_user(self):
        out, req = self._run(p.agenda_horarios_livres, {"pessoas": ["Ana"], "duracao_minutos": 30},
                             {"ok": True, "data": {"needs_choice": True, "ambiguous": [{"query": "Ana"}]}})
        req.assert_called_once_with("m365_free_busy", {"pessoas": ["Ana"], "duracao_minutos": 30})
        self.assertIn("pergunte", out["instrucao"])

    def test_gateway_error_passes_through(self):
        err = {"ok": False, "code": "m365_not_linked", "error": "Conecte em Minha conta: https://prisma.ambienteconsulta.com.br/conta/"}
        out, _ = self._run(p.email_listar, {}, err)
        self.assertEqual(out, err)


class EmailReadTests(unittest.TestCase):
    MAIL = {"id": "AAMkEmail01", "subject": "Proposta", "from": {"name": "Ana", "email": "ana@cliente.com"},
            "to": [], "cc": [], "received": "2026-12-14 09:00", "importance": "normal",
            "attachments": [{"id": "AAMkAnexo1", "name": "proposta.pdf"}], "body_truncated": False}

    def _read(self, body: str, args: dict, focus=None):
        res = {"ok": True, "data": {**self.MAIL, "body": body}}
        with mock.patch.object(p, "_session", return_value=IN_DM), \
             mock.patch.object(p, "_request", return_value=res) as req, \
             mock.patch.object(p, "_focus", return_value=focus) as foc:
            out = json.loads(p.email_ler({"email_id": "AAMkEmail01", **args}))
        req.assert_called_once_with("m365_get_mail", {"email_id": "AAMkEmail01"})
        return out, foc

    def test_without_question_returns_the_body_as_data(self):
        out, foc = self._read("Segue a proposta.", {})
        foc.assert_not_called()
        self.assertEqual(out["corpo"], "Segue a proposta.")
        self.assertIn("DADO", out["aviso"])
        self.assertIn("prisma_email_anexo", out["anexos_instrucao"])

    def test_short_email_with_question_skips_the_reader(self):
        out, foc = self._read("curto", {"pergunta": "Qual o prazo?"})
        foc.assert_not_called()
        self.assertIn("E-mail curto", out["nota_pergunta"])

    def test_long_email_with_question_goes_to_the_reader(self):
        body = "x" * (p._reader.MIN_DOC_CHARS + 1)
        out, foc = self._read(body, {"pergunta": "Qual o prazo?"},
                              focus={"modo": "foco", "resposta": "Até 20/12.", "aviso": p.MSG_READER_DATA})
        self.assertEqual(out["resposta"], "Até 20/12.")
        self.assertNotIn("corpo", out)
        self.assertIn("DADO", out["aviso_email"])
        args, kw = foc.call_args
        self.assertEqual(args[:4], ("Proposta", "email", body, "Qual o prazo?"))
        self.assertEqual(kw["source"], "email")

    def test_reader_failure_falls_back_to_the_full_body(self):
        body = "y" * (p._reader.MIN_DOC_CHARS + 1)
        out, _ = self._read(body, {"pergunta": "Qual o prazo?"}, focus=None)
        self.assertEqual(out["corpo"], body)


class SavedFileTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.env = mock.patch.dict(os.environ, {"HERMES_HOME": self.tmp.name})
        self.env.start()

    def tearDown(self):
        self.env.stop()
        self.tmp.cleanup()

    def _call(self, fn, args, response):
        with mock.patch.object(p, "_session", return_value=IN_DM), \
             mock.patch.object(p, "_request", return_value=response) as req:
            return json.loads(fn(args)), req

    def test_attachment_is_saved_in_the_document_cache(self):
        data = b"%PDF-1.4 conteudo"
        res = {"ok": True, "data": {"name": "../proposta final.pdf", "content_b64": base64.b64encode(data).decode()}}
        out, req = self._call(p.email_anexo, {"email_id": "AAMkEmail01", "anexo_id": "AAMkAnexo1"}, res)
        self.assertEqual(req.call_args.kwargs["timeout"], p.M365_TIMEOUT_S)
        path = p._files.resolve_cached(out["caminho"])  # dentro do cache: as ferramentas de arquivo aceitam
        self.assertEqual(path.read_bytes(), data)
        self.assertEqual(out["arquivo"], "proposta final.pdf")
        self.assertIn("prisma_ler_arquivo", out["instrucao"])

    def test_corrupt_attachment_is_refused(self):
        out, _ = self._call(p.email_anexo, {"email_id": "AAMkEmail01", "anexo_id": "AAMkAnexo1"},
                            {"ok": True, "data": {"name": "a.pdf", "content_b64": "não é base64"}})
        self.assertEqual(out["code"], "file_error")

    def test_transcript_is_saved_as_vtt_or_text(self):
        vtt = "WEBVTT\n\n00:00:01.000 --> 00:00:03.000\n<v Ana>Bom dia.</v>\n"
        data = {"subject": "Alinhamento Sallo", "start": "2026-12-15 10:00", "end": "2026-12-15 11:00",
                "transcript_id": "T1", "created": "2026-12-15 11:02", "transcripts": [{"id": "T1"}],
                "format": "vtt", "truncated": False, "content": vtt}
        out, req = self._call(p.teams_transcricao, {"evento_id": "AAMkEvento1"}, {"ok": True, "data": data})
        req.assert_called_once_with("m365_get_transcript", {"evento_id": "AAMkEvento1"}, timeout=p.M365_TIMEOUT_S)
        self.assertTrue(out["arquivo"].endswith(".vtt"))
        self.assertIn("Alinhamento Sallo 2026-12-15", out["arquivo"])
        self.assertEqual(p._files.resolve_cached(out["caminho"]).read_text(encoding="utf-8"), vtt)
        self.assertIn("ata-de-reuniao", out["instrucao"])
        self.assertIn("DADO", out["aviso"])
        self.assertNotIn("outras_transcricoes", out)

        plain, _ = self._call(p.teams_transcricao, {"evento_id": "AAMkEvento1"},
                              {"ok": True, "data": {**data, "format": "texto sem nomes", "content": "Bom dia."}})
        self.assertTrue(plain["arquivo"].endswith(".txt"))


class AgendaWriteTests(unittest.TestCase):
    def test_writes_propose_the_gateway_action_with_known_fields_only(self):
        cases = [
            (p.agenda_criar, "m365_create_event",
             {"assunto": "Alinhamento", "inicio": "2026-12-15 10:00", "participantes": ["Ana"], "teams": False, "x": 1},
             {"assunto": "Alinhamento", "inicio": "2026-12-15 10:00", "participantes": ["Ana"], "teams": False}),
            (p.agenda_alterar, "m365_update_event",
             {"evento_id": "AAMkEvento1", "inicio": "2026-12-16 14:00", "remover_participantes": ["Bia"]},
             {"evento_id": "AAMkEvento1", "inicio": "2026-12-16 14:00", "remover_participantes": ["Bia"]}),
            (p.agenda_cancelar, "m365_cancel_event", {"evento_id": "AAMkEvento1", "mensagem": "Imprevisto"},
             {"evento_id": "AAMkEvento1", "mensagem": "Imprevisto"}),
            (p.agenda_responder, "m365_respond_event",
             {"evento_id": "AAMkEvento1", "resposta": "talvez", "avisar_organizador": False},
             {"evento_id": "AAMkEvento1", "resposta": "talvez", "avisar_organizador": False}),
        ]
        for fn, action, args, sent in cases:
            with mock.patch.object(p, "_session", return_value=IN_DM), \
                 mock.patch.object(p, "_propose", return_value="{}") as prop:
                fn(args)
            prop.assert_called_once_with(action, sent)

    def test_missing_required_args_are_refused_with_a_hint(self):
        with mock.patch.object(p, "_session", return_value=IN_DM), mock.patch.object(p, "_propose") as prop:
            res = json.loads(HANDLERS["prisma_agenda_criar"]({"assunto": "X"}))
            self.assertEqual(res["faltando"], "inicio")
            self.assertIn("AAAA-MM-DD HH:MM", res["error"])
            res = json.loads(HANDLERS["prisma_agenda_responder"]({"evento_id": "AAMkEvento1"}))
            self.assertEqual(res["faltando"], "resposta")
            res = json.loads(HANDLERS["prisma_email_anexo"]({"email_id": "AAMkEmail01"}))
            self.assertIn("prisma_email_ler", res["error"])
        prop.assert_not_called()


class PreviewTests(unittest.TestCase):
    def setUp(self):
        p._PENDING.clear()

    def test_agenda_preview_has_its_own_header_and_flag(self):
        posted: list[str] = []
        proposed = {"ok": True, "data": {"pending_id": "pend-1", "confirm_code": "c" * 32,
                                         "summary": "Criar na sua agenda do Outlook o evento “Alinhamento”"}}
        with mock.patch.object(p, "_session", return_value=IN_DM), \
             mock.patch.object(p, "_request", return_value=proposed) as req, \
             mock.patch.object(p, "_conversation_channel", return_value=DM_CHANNEL), \
             mock.patch.object(p, "_post_message", side_effect=lambda ch, text: posted.append(text) or "msg-1"), \
             mock.patch.object(p, "_react"), mock.patch.object(p, "_watch"):
            out = json.loads(p._propose("m365_create_event", {"assunto": "Alinhamento", "local": None}))
        self.assertTrue(out["ok"])
        self.assertEqual(req.call_args_list[0].args, ("propose", {"action": "m365_create_event", "params": {"assunto": "Alinhamento"}}))
        self.assertTrue(posted[0].startswith(p.PREVIEW_HEAD_AGENDA))
        self.assertTrue(p._PENDING["pend-1"]["agenda"])
        self.assertNotIn("c" * 32, json.dumps(out))  # o segredo nunca vai ao LLM

    def _entry(self, agenda: bool) -> dict:
        import threading
        return {"code": "c" * 32, "user_id": AUTHOR, "channel_id": DM_CHANNEL, "message_id": "msg-1",
                "expires": 9e12, "file": None, "summary": "Resumo", "lock": threading.Lock(), "result": None,
                "agenda": agenda}

    def test_confirmed_agenda_note_brings_the_teams_link(self):
        edits: list[str] = []
        commit = {"ok": True, "data": {"id": "NOVO", "join_url": "https://teams.microsoft.com/l/meetup-join/x"}}
        with mock.patch.object(p, "_request", return_value=commit), \
             mock.patch.object(p, "_edit_message", side_effect=lambda ch, mid, text: edits.append(text)):
            p._settle("pend-1", self._entry(True), "yes")
        self.assertTrue(edits[0].startswith(p.PREVIEW_HEAD_AGENDA))
        self.assertIn("feito na sua agenda do Outlook", edits[0])
        self.assertIn("Link do Teams: https://teams.microsoft.com/l/meetup-join/x", edits[0])

    def test_graph_failure_closes_the_preview(self):
        edits: list[str] = []
        fail = {"ok": False, "code": "m365_forbidden", "error": "A Microsoft recusou o acesso a este item."}
        entry = self._entry(True)
        with mock.patch.object(p, "_request", return_value=fail), \
             mock.patch.object(p, "_edit_message", side_effect=lambda ch, mid, text: edits.append(text)):
            p._settle("pend-1", entry, "yes")
        self.assertTrue(entry["done"])
        self.assertIn("Não feito: A Microsoft recusou", edits[0])

    def test_prisma_preview_keeps_the_old_header(self):
        edits: list[str] = []
        with mock.patch.object(p, "_request", return_value={"ok": True, "data": {"code": 252}}), \
             mock.patch.object(p, "_edit_message", side_effect=lambda ch, mid, text: edits.append(text)):
            p._settle("pend-2", self._entry(False), "yes")
        self.assertTrue(edits[0].startswith(p.PREVIEW_HEAD))
        self.assertIn("gravado no Prisma. Tarefa #252.", edits[0])

    def test_resumed_agenda_preview_keeps_the_flag(self):
        item = {"pending_id": "pend-3", "discord_user_id": AUTHOR, "channel_id": DM_CHANNEL, "message_id": "msg-3",
                "code": "d" * 32, "summary": "Cancelar o evento", "expires_at": "2099-01-01T00:00:00Z",
                "tool": "m365_cancel_event"}
        with mock.patch.object(p, "_resume_request", return_value={"ok": True, "data": [item]}), \
             mock.patch.object(p.threading, "Thread"):
            self.assertEqual(p._resume_previews(), 1)
        self.assertTrue(p._PENDING["pend-3"]["agenda"])


class ManifestTests(unittest.TestCase):
    def test_manifest_version_tools_and_quotes(self):
        manifest = Path(__file__).with_name("plugin.yaml").read_text(encoding="utf-8")
        minor = int(re.search(r"^version: 0\.(\d+)\.", manifest, re.M).group(1))
        self.assertGreaterEqual(minor, 30)
        for name in M365_TOOLS:
            self.assertIn(f"  - {name}\n", manifest, name)
            self.assertIn(name, SCHEMAS)
        line = next(l for l in manifest.splitlines() if l.startswith("description:"))
        self.assertTrue(line.startswith('description: "') and line.endswith('"'))
        self.assertEqual(line.count('"'), 2)  # lição da PR 160: aspa solta quebra o YAML


if __name__ == "__main__":
    unittest.main()
