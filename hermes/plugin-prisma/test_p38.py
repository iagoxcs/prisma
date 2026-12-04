"""Testes offline da P38 (plugin 0.18.0): prisma_listar_contexto e prisma_ver_contexto chamam o gateway com os
argumentos certos, marcam o texto como dado e pedem a continuação até o fim.

Rodar a partir da raiz do repositório:
    python -m unittest discover -s hermes/plugin-prisma -p "test_*.py" -v
"""
from __future__ import annotations

import importlib.util
import json
import re
import sys
import unittest
from pathlib import Path
from unittest import mock

_spec = importlib.util.spec_from_file_location("prisma_plugin_p38", Path(__file__).with_name("__init__.py"))
p = importlib.util.module_from_spec(_spec)
sys.modules["prisma_plugin_p38"] = p
_spec.loader.exec_module(p)

TOOLS = {name: (handler, schema) for name, handler, _, schema in p.TOOLS}
PROJECT = "11111111-2222-3333-4444-555555555555"
ENTRY = "66666666-7777-8888-9999-000000000000"


def _gateway(data: dict | list) -> str:
    return json.dumps({"ok": True, "tool": "x", "count": 1, "data": data}, ensure_ascii=False)


def _page(**over) -> dict:
    page = {"id": ENTRY, "project": "Ações e Melhorias RH - Sallo", "kind": "ata", "title": "Reunião semanal",
            "meeting_date": "2026-10-22", "participants": "Iago, Rúbia", "caracteres": 45000, "inicio": 0,
            "body": "texto da ata", "proximo_inicio": 30000}
    page.update(over)
    return page


class SchemaTests(unittest.TestCase):
    def test_new_tools_are_registered_without_required(self):
        for name in ("prisma_listar_contexto", "prisma_ver_contexto"):
            self.assertIn(name, TOOLS)
            self.assertNotIn("required", json.dumps(TOOLS[name][1]["parameters"]), name)
        self.assertEqual(p.REQUIRED["prisma_listar_contexto"], ["project_id"])
        self.assertEqual(p.REQUIRED["prisma_ver_contexto"], ["id"])

    def test_search_points_to_the_full_reading(self):
        self.assertIn("prisma_ver_contexto", TOOLS["prisma_buscar_contexto"][1]["description"])

    def test_plugin_yaml_lists_the_new_tools(self):
        yaml = Path(__file__).with_name("plugin.yaml").read_text(encoding="utf-8")
        version = re.search(r"^version: (\d+)\.(\d+)\.", yaml, re.M)
        self.assertGreaterEqual((int(version[1]), int(version[2])), (0, 18))
        for name in ("prisma_listar_contexto", "prisma_ver_contexto"):
            self.assertIn(f"  - {name}\n", yaml)


class ListTests(unittest.TestCase):
    def test_lists_by_project_and_kind(self):
        with mock.patch.object(p, "_call", return_value=_gateway([])) as call:
            res = json.loads(TOOLS["prisma_listar_contexto"][0]({"project_id": PROJECT, "kind": "ata"}))
        self.assertTrue(res["ok"])
        call.assert_called_once_with("list_context_entries", {"project_id": PROJECT, "kind": "ata"})

    def test_without_project_is_guided(self):
        with mock.patch.object(p, "_call") as call:
            res = json.loads(TOOLS["prisma_listar_contexto"][0]({"kind": "ata"}))
        call.assert_not_called()
        self.assertEqual(res["code"], "invalid_args")
        self.assertIn("prisma_listar_projetos", res["error"])


class ReadTests(unittest.TestCase):
    def call(self, args: dict, page: dict):
        with mock.patch.object(p, "_call", return_value=_gateway(page)) as call:
            res = json.loads(TOOLS["prisma_ver_contexto"][0](args))
        return res, call

    def test_first_page_asks_to_continue(self):
        res, call = self.call({"id": ENTRY}, _page())
        call.assert_called_once_with("get_context_entry", {"id": ENTRY})
        self.assertIn("DADO", res["aviso"])
        self.assertIn("inicio=30000", res["continua"])
        self.assertIn("Faltam 15000", res["continua"])

    def test_inicio_is_passed_on_and_last_page_has_no_continuation(self):
        res, call = self.call({"id": ENTRY, "inicio": 30000}, _page(inicio=30000, proximo_inicio=None))
        call.assert_called_once_with("get_context_entry", {"id": ENTRY, "inicio": 30000})
        self.assertNotIn("continua", res)
        self.assertIn("aviso", res)

    def test_gateway_error_passes_through(self):
        err = json.dumps({"code": "not_found", "error": "Registro de Contexto não encontrado, ou sem acesso."})
        with mock.patch.object(p, "_call", return_value=err):
            res = json.loads(TOOLS["prisma_ver_contexto"][0]({"id": ENTRY}))
        self.assertEqual(res["code"], "not_found")
        self.assertNotIn("aviso", res)

    def test_without_id_or_with_a_title_is_guided(self):
        with mock.patch.object(p, "_call") as call:
            missing = json.loads(TOOLS["prisma_ver_contexto"][0]({}))
            title = json.loads(TOOLS["prisma_ver_contexto"][0]({"id": "Reunião semanal"}))
        call.assert_not_called()
        self.assertIn("prisma_listar_contexto", missing["error"])
        self.assertIn("não o nome", title["error"])


class SoulAndSkillTests(unittest.TestCase):
    ROOT = Path(__file__).resolve().parent.parent

    def test_soul_asks_for_the_current_request_and_full_source(self):
        soul = (self.ROOT / "SOUL.md").read_text(encoding="utf-8")
        self.assertIn("Responda ao pedido atual", soul)
        self.assertIn("prisma_ver_contexto", soul)

    def test_minutes_skill_has_the_query_branch(self):
        skill = (self.ROOT / "skills" / "prisma" / "ata-de-reuniao" / "SKILL.md").read_text(encoding="utf-8")
        self.assertIn("version: 0.3.0", skill)
        self.assertIn("## Consultar atas já registradas", skill)
        self.assertIn("prisma_listar_contexto", skill)
        self.assertIn("não abre prévia", skill)


if __name__ == "__main__":
    unittest.main()
