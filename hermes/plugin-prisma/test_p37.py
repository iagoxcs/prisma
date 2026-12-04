"""Testes offline da P37 (plugin 0.17.0): nenhum schema declara `required` e cada ferramenta chamada sem um
argumento obrigatório devolve invalid_args com a orientação, antes de qualquer rede.

Rodar a partir da raiz do repositório:
    python -m unittest discover -s hermes/plugin-prisma -p "test_*.py" -v
"""
from __future__ import annotations

import importlib.util
import json
import sys
import unittest
from datetime import date
from pathlib import Path
from unittest import mock

_spec = importlib.util.spec_from_file_location("prisma_plugin_p37", Path(__file__).with_name("__init__.py"))
p = importlib.util.module_from_spec(_spec)
sys.modules["prisma_plugin_p37"] = p
_spec.loader.exec_module(p)

TOOLS = {name: (handler, schema) for name, handler, _, schema in p.TOOLS}
PROJECT = "11111111-2222-3333-4444-555555555555"
TASK = "66666666-7777-8888-9999-000000000000"


def _walk(node):
    if isinstance(node, dict):
        yield node
        for v in node.values():
            yield from _walk(v)
    elif isinstance(node, list):
        for v in node:
            yield from _walk(v)


class NoNetwork(unittest.TestCase):
    """Falha o teste se a validação deixar a chamada chegar ao gateway ou ao Discord."""

    def setUp(self):
        boom = mock.Mock(side_effect=AssertionError("chamou a rede"))
        for name in ("_request", "_call", "_propose", "_linked_check", "_discord"):
            patcher = mock.patch.object(p, name, boom)
            patcher.start()
            self.addCleanup(patcher.stop)

    def call(self, tool: str, args: dict) -> dict:
        return json.loads(TOOLS[tool][0](args))


class SchemaTests(unittest.TestCase):
    def test_no_schema_declares_required(self):
        for name, (_, schema) in TOOLS.items():
            for node in _walk(schema["parameters"]):
                self.assertNotIn("required", node, name)

    def test_required_args_are_in_the_description(self):
        for name, args in p.REQUIRED.items():
            self.assertIn("Obrigatório: " + ", ".join(args) + ".", TOOLS[name][1]["description"], name)

    def test_every_required_tool_is_registered(self):
        self.assertLessEqual(set(p.REQUIRED), set(TOOLS))
        self.assertIn("prisma_criar_tarefa", p.REQUIRED)
        self.assertEqual(p.REQUIRED["prisma_criar_tarefa"], ["project_id", "title"])


class MissingArgTests(NoNetwork):
    def test_every_tool_without_its_first_required_arg_is_refused_with_guidance(self):
        for name, required in p.REQUIRED.items():
            res = self.call(name, {})
            self.assertFalse(res["ok"], name)
            self.assertEqual(res["code"], "invalid_args", name)
            self.assertEqual(res["faltando"], required[0], name)
            self.assertTrue(res["error"].startswith(f"Falta {required[0]}. "), name)
            self.assertGreater(len(res["error"]), len(f"Falta {required[0]}. ") + 20, name)

    def test_each_missing_arg_is_named_in_turn(self):
        res = self.call("prisma_registrar_contexto", {"project_id": PROJECT, "kind": "ata", "title": "Ata"})
        self.assertEqual(res["faltando"], "body")
        res = self.call("prisma_comentar_tarefa", {"task_id": TASK, "body": "   "})
        self.assertEqual(res["faltando"], "body")

    def test_missing_project_points_to_listing_and_asking(self):
        for name in ("prisma_listar_tarefas", "prisma_listar_membros", "prisma_registrar_contexto"):
            err = self.call(name, {})["error"]
            self.assertIn("prisma_listar_projetos", err, name)
            self.assertIn("pergunte", err, name)
            self.assertNotIn("prisma_criar_tarefa_pessoal", err, name)

    def test_create_task_without_project_suggests_personal_task(self):
        for name in ("prisma_criar_tarefa", "prisma_criar_tarefas_lote"):
            err = self.call(name, {"title": "Ligar para o contador"})["error"]
            self.assertIn("prisma_listar_projetos", err, name)
            self.assertIn("prisma_criar_tarefa_pessoal", err, name)

    def test_missing_task_points_to_task_listing(self):
        for name in ("prisma_ver_tarefa", "prisma_atualizar_tarefa", "prisma_comentar_tarefa", "prisma_anexar_arquivo"):
            err = self.call(name, {})["error"]
            self.assertIn("prisma_listar_tarefas", err, name)

    def test_name_instead_of_id_is_refused(self):
        res = self.call("prisma_listar_tarefas", {"project_id": "Ações e Melhorias RH"})
        self.assertEqual(res["code"], "invalid_args")
        self.assertIn("id (UUID) devolvido por prisma_listar_projetos, não o nome", res["error"])
        res = self.call("prisma_ver_tarefa", {"task_id": "Política portaria"})
        self.assertIn("prisma_listar_tarefas", res["error"])

    def test_read_channel_without_since_gives_today_in_brasilia(self):
        with mock.patch.object(p, "_brt_today", return_value=date(2026, 12, 4)), \
             mock.patch.object(p, "_in_dm", return_value=False):
            err = self.call("prisma_ler_canal", {})["error"]
            self.assertIn("Hoje é 2026-12-04", err)
            self.assertIn("ontem foi 2026-12-03", err)
            bad = self.call("prisma_ler_canal", {"desde": "ontem"})
            self.assertEqual(bad["code"], "invalid_args")
            self.assertIn("Hoje é 2026-12-04", bad["error"])

    def test_generate_file_lists_formats(self):
        err = self.call("prisma_gerar_arquivo", {"nome": "relatorio"})["error"]
        for fmt in ("docx", "pdf", "xlsx", "bpmn"):
            self.assertIn(fmt, err)

    def test_aliases_count_as_the_required_arg(self):
        with mock.patch.object(p, "_call", return_value='{"ok": true}') as call:
            res = self.call("prisma_buscar_pessoa", {"query": "Rúbia"})
        self.assertTrue(res["ok"])
        call.assert_called_once_with("search_users", {"query": "Rúbia"})

    def test_batch_item_without_title_is_refused(self):
        res = self.call("prisma_criar_tarefas_lote",
                        {"project_id": PROJECT, "tarefas": [{"title": "A"}, {"due_date": "2026-12-10"}]})
        self.assertEqual(res["code"], "invalid_args")
        self.assertIn("item 2", res["error"])


class PassThroughTests(unittest.TestCase):
    def test_complete_call_reaches_the_handler(self):
        with mock.patch.object(p, "_call", return_value='{"ok": true, "data": []}') as call:
            res = json.loads(TOOLS["prisma_listar_tarefas"][0]({"project_id": f" {PROJECT} "}))
        self.assertTrue(res["ok"])
        call.assert_called_once_with("list_tasks", {"project_id": PROJECT})

    def test_tools_without_required_args_are_not_blocked(self):
        with mock.patch.object(p, "_call", return_value='{"ok": true, "data": []}'):
            self.assertTrue(json.loads(TOOLS["prisma_listar_projetos"][0]({}))["ok"])
            self.assertTrue(json.loads(TOOLS["prisma_listar_projetos"][0](None))["ok"])


if __name__ == "__main__":
    unittest.main()
