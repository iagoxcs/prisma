"""Testes offline da P41d (plugin 0.31.0): melhorias do assistente, só na DM.

Sem rede: gateway, Discord e contexto de sessão do Hermes são simulados.
Rodar a partir da raiz do repositório:
    python -m unittest discover -s hermes/plugin-prisma -p "test_*.py" -v
"""
from __future__ import annotations

import importlib.util
import json
import sys
import unittest
from pathlib import Path
from unittest import mock

_spec = importlib.util.spec_from_file_location("prisma_plugin_p41", Path(__file__).with_name("__init__.py"))
p = importlib.util.module_from_spec(_spec)
sys.modules["prisma_plugin_p41"] = p
_spec.loader.exec_module(p)

AUTHOR = "123456789012345678"
IN_DM = ("discord", "dm", AUTHOR)
IN_CHANNEL = ("discord", "group", AUTHOR)
OUTSIDE = ("cli", "dm", AUTHOR)
SCHEMAS = {name: schema for name, _, _, schema in p.TOOLS}
HANDLERS = {name: handler for name, handler, _, _ in p.TOOLS}
TOOLS = {"prisma_ver_melhorias": p.ver_melhorias, "prisma_atualizar_melhorias": p.atualizar_melhorias}
LINK = "https://discord.com/channels/@me/900000000000000001/900000000000000002"


def row(code="M-20261216-2", status="aprovada", proposal="Avisar o prazo da prévia.", **extra):
    return {"code": code, "day": "2026-12-16", "title": "Prévias expiradas", "category": "erro técnico",
            "proposal": proposal, "evidence": "Some sem aviso.", "occurrences": 3, "last_seen_on": "2026-12-16",
            "status": status, "status_label": status.replace("_", " "), "roadmap_item": None, "status_note": None,
            "approved_at": "2026-12-17T10:00:00Z", "link": LINK, **extra}


class DmOnlyTests(unittest.TestCase):
    def test_channel_and_outside_discord_are_refused_before_the_gateway(self):
        args = {"status": "aprovada", "itens": [{"codigo": "M-20261216-2", "status": "concluida"}]}
        for session, code in ((IN_CHANNEL, "dm_only"), (OUTSIDE, "discord_only")):
            with mock.patch.object(p, "_session", return_value=session), \
                 mock.patch.object(p, "_request") as req, mock.patch.object(p, "_propose") as prop:
                for name in TOOLS:
                    res = json.loads(HANDLERS[name](args))
                    self.assertEqual(res["code"], code, name)
                    if code == "dm_only":
                        self.assertIn("só aparecem na DM", res["error"])
            req.assert_not_called()
            prop.assert_not_called()

    def test_m365_keeps_its_own_dm_message(self):
        with mock.patch.object(p, "_session", return_value=IN_CHANNEL), mock.patch.object(p, "_request") as req:
            res = json.loads(p.microsoft_conta({}))
        self.assertEqual(res["code"], "dm_only")
        self.assertIn("Agenda, e-mail e Teams", res["error"])
        req.assert_not_called()

    def test_schemas_say_dm_and_audit_and_have_no_user_parameter(self):
        for name in TOOLS:
            schema = SCHEMAS[name]
            self.assertIn("Só na DM", schema["description"], name)
            self.assertIn("Auditoria", schema["description"], name)
            self.assertIn("tool_describe nunca vão dentro de tool_call", schema["description"], name)
            self.assertNotIn("required", schema["parameters"], name)  # P37
            for prop in schema["parameters"]["properties"]:
                self.assertNotIn("user", prop, name)
                self.assertNotIn("discord", prop, name)
        self.assertEqual(p.REQUIRED["prisma_atualizar_melhorias"], ["itens"])
        self.assertNotIn("prisma_ver_melhorias", p.REQUIRED)


class ListTests(unittest.TestCase):
    def _run(self, args, response):
        with mock.patch.object(p, "_session", return_value=IN_DM), \
             mock.patch.object(p, "_request", return_value=response) as req:
            out = json.loads(HANDLERS["prisma_ver_melhorias"](args))
        return out, req

    def test_filters_go_to_the_gateway_with_its_names(self):
        _, req = self._run({"status": "Concluída", "desde": " 2026-12-01 ", "codigo": "m-20261216-2", "user": "x"},
                           {"ok": True, "data": []})
        req.assert_called_once_with("list_improvements",
                                    {"status": "concluida", "since": "2026-12-01", "code": "m-20261216-2"})
        _, req = self._run({"status": "no roadmap"}, {"ok": True, "data": []})
        self.assertEqual(req.call_args.args[1]["status"], "no_roadmap")
        _, req = self._run({}, {"ok": True, "data": []})
        req.assert_called_once_with("list_improvements", {"status": None, "since": None, "code": None})

    def test_few_results_come_whole_and_with_the_link(self):
        out, _ = self._run({"status": "aprovada"}, {"ok": True, "data": [row(), row("M-20261215-1", "no_roadmap", roadmap_item="P63")]})
        self.assertEqual(out["total"], 2)
        self.assertEqual(out["por_status"], {"aprovada": 1, "no_roadmap": 1})
        first, second = out["melhorias"]
        self.assertEqual(first["codigo"], "M-20261216-2")
        self.assertEqual(first["evidencia"], "Some sem aviso.")
        self.assertEqual(first["link"], LINK)
        self.assertNotIn("item_roadmap", first)  # vazio sai
        self.assertEqual(second["item_roadmap"], "P63")
        self.assertIn("DADO", out["aviso"].upper())
        self.assertIn("prisma_atualizar_melhorias", out["instrucao"])

    def test_many_results_are_compact(self):
        long = "x" * 500
        out, _ = self._run({}, {"ok": True, "data": [row(f"M-20261216-{i}", proposal=long) for i in range(1, 8)]})
        item = out["melhorias"][0]
        self.assertNotIn("evidencia", item)
        self.assertTrue(item["proposta"].endswith("…"))
        self.assertLessEqual(len(item["proposta"]), p.IMPROVEMENT_PROPOSAL_CUT + 1)
        self.assertNotIn("cortado", out)

    def test_code_brings_the_whole_text_and_the_limit_is_flagged(self):
        long = "y" * 500
        out, _ = self._run({"codigo": "M-20261216-1"}, {"ok": True, "data": [row(proposal=long)] * 6})
        self.assertEqual(out["melhorias"][0]["proposta"], long)
        out, _ = self._run({}, {"ok": True, "data": [row()] * p.IMPROVEMENTS_LIST_LIMIT})
        self.assertIn("status ou desde", out["cortado"])

    def test_empty_and_forbidden(self):
        out, _ = self._run({"status": "aprovada"}, {"ok": True, "data": []})
        self.assertEqual(out["total"], 0)
        self.assertIn("Não presuma", out["observacao"])
        err = {"ok": False, "code": "forbidden", "error": "As melhorias do assistente só aparecem para quem tem a "
                                                          "permissão de Auditoria no Prisma."}
        out, _ = self._run({}, err)
        self.assertEqual(out, err)


class UpdateTests(unittest.TestCase):
    def _propose(self, args):
        with mock.patch.object(p, "_session", return_value=IN_DM), \
             mock.patch.object(p, "_propose", return_value='{"ok": true}') as prop, \
             mock.patch.object(p, "_request") as req:
            out = json.loads(HANDLERS["prisma_atualizar_melhorias"](args))
        req.assert_not_called()
        return out, prop

    def test_items_become_the_gateway_action(self):
        _, prop = self._propose({"itens": [
            {"codigo": " M-20261130-1 ", "status": "no roadmap", "item_roadmap": "p21"},
            {"code": "M-20261130-2", "status": "Concluída", "nota": "Feito na P22"},
            {"codigo": "M-20261130-3", "status": "", "roadmap_item": "", "status_note": ""},
            {"codigo": "M-20261130-4", "status": "descartada", "outro": 1},
        ]})
        prop.assert_called_once_with("update_improvements", {"items": [
            {"code": "M-20261130-1", "status": "no_roadmap", "roadmap_item": "p21"},
            {"code": "M-20261130-2", "status": "concluida", "status_note": "Feito na P22"},
            {"code": "M-20261130-3", "roadmap_item": "", "status_note": ""},  # vazio tira o item e apaga a nota
            {"code": "M-20261130-4", "status": "descartada"},
        ]})

    def test_missing_or_bad_items_are_refused_before_the_network(self):
        out, prop = self._propose({})
        self.assertEqual(out["faltando"], "itens")
        self.assertIn("prisma_ver_melhorias", out["error"])
        out, _ = self._propose({"itens": "M-20261130-1"})
        self.assertEqual(out["faltando"], "itens")
        out, _ = self._propose({"itens": [{"status": "concluida"}]})
        self.assertEqual(out["faltando"], "codigo")
        self.assertIn("Item 1", out["error"])
        out, _ = self._propose({"itens": [{"codigo": f"M-20261130-{i}", "status": "concluida"} for i in range(1, 32)]})
        self.assertIn("Até 30", out["error"])
        prop.assert_not_called()

    def test_preview_uses_the_prisma_header(self):
        posted: list[str] = []
        res = {"ok": True, "data": {"pending_id": "pend-41", "confirm_code": "c" * 32,
                                    "summary": "Atualizar 1 melhoria do assistente\n• M-20261130-1 “Prévias”: aprovada → no roadmap (P21)"}}
        with mock.patch.object(p, "_session", return_value=IN_DM), \
             mock.patch.object(p, "_request", return_value=res), \
             mock.patch.object(p, "_conversation_channel", return_value="523456789012345678"), \
             mock.patch.object(p, "_post_message", side_effect=lambda ch, text: posted.append(text) or "623456789012345678"), \
             mock.patch.object(p, "_react"), mock.patch.object(p.threading, "Thread"):
            out = json.loads(p._propose("update_improvements", {"items": [{"code": "M-20261130-1"}]}))
        self.assertTrue(out["ok"])
        self.assertTrue(posted[-1].startswith(p.PREVIEW_HEAD))
        self.assertFalse(p._PENDING["pend-41"]["agenda"])
        p._PENDING.clear()


class ManifestTests(unittest.TestCase):
    def test_manifest_version_tools_and_quotes(self):
        manifest = Path(__file__).with_name("plugin.yaml").read_text(encoding="utf-8")
        self.assertIn("version: 0.31.0\n", manifest)
        for name in TOOLS:
            self.assertIn(f"  - {name}\n", manifest, name)
            self.assertIn(name, SCHEMAS)
        line = next(l for l in manifest.splitlines() if l.startswith("description:"))
        self.assertTrue(line.startswith('description: "') and line.endswith('"'))
        self.assertEqual(line.count('"'), 2)  # lição da PR 160: aspa solta quebra o YAML
        self.assertIn("P41d (0.31.0)", line)

    def test_soul_points_to_the_tools(self):
        soul = Path(__file__).resolve().parents[1].joinpath("SOUL.md").read_text(encoding="utf-8")
        self.assertIn("`prisma_ver_melhorias`", soul)
        self.assertIn("`prisma_atualizar_melhorias`", soul)
        self.assertIn("sem presumir", soul)


if __name__ == "__main__":
    unittest.main()
