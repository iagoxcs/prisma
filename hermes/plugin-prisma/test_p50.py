"""Testes offline da P50 (plugin 0.28.0): código da tarefa (#252) em prisma_ver_tarefa, recusa orientada nas outras
ferramentas de tarefa e código na nota de confirmação.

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

_spec = importlib.util.spec_from_file_location("prisma_plugin_p50", Path(__file__).with_name("__init__.py"))
p = importlib.util.module_from_spec(_spec)
sys.modules["prisma_plugin_p50"] = p
_spec.loader.exec_module(p)

TOOLS = {name: (handler, schema) for name, handler, _, schema in p.TOOLS}
TASK = "66666666-7777-8888-9999-000000000000"


def call(tool: str, args: dict) -> dict:
    return json.loads(TOOLS[tool][0](args))


class TaskCodeTests(unittest.TestCase):
    def test_parse(self):
        for v, want in ((252, 252), ("252", 252), ("#252", 252), (" # 12 ", 12)):
            self.assertEqual(p._task_code(v), want, v)
        for v in (0, -1, True, None, "", "#", "25a", "tarefa 252", TASK, 2.5):
            self.assertIsNone(p._task_code(v), v)


class ViewByCodeTests(unittest.TestCase):
    def run_view(self, args: dict):
        with mock.patch.object(p, "_call", return_value='{"ok": true, "data": {}}') as c:
            res = call("prisma_ver_tarefa", args)
        return res, c

    def test_codigo_goes_to_get_task_by_code(self):
        for value in ("#252", "252", 252):
            res, c = self.run_view({"codigo": value})
            self.assertTrue(res["ok"], value)
            c.assert_called_once_with("get_task", {"code": 252})

    def test_code_in_task_id_is_accepted(self):
        res, c = self.run_view({"task_id": "#252"})
        self.assertTrue(res["ok"])
        c.assert_called_once_with("get_task", {"code": 252})

    def test_uuid_still_works(self):
        res, c = self.run_view({"task_id": f" {TASK} "})
        self.assertTrue(res["ok"])
        c.assert_called_once_with("get_task", {"task_id": TASK})

    def test_codigo_wins_over_task_id(self):
        _, c = self.run_view({"task_id": TASK, "codigo": "#7"})
        c.assert_called_once_with("get_task", {"code": 7})

    def test_invalid_codigo_is_refused_without_network(self):
        with mock.patch.object(p, "_call", side_effect=AssertionError("chamou a rede")):
            res = call("prisma_ver_tarefa", {"codigo": "Relatório"})
        self.assertEqual(res["code"], "invalid_args")
        self.assertIn("#252", res["error"])

    def test_nothing_given_points_to_codigo_and_listing(self):
        with mock.patch.object(p, "_call", side_effect=AssertionError("chamou a rede")):
            err = call("prisma_ver_tarefa", {})["error"]
        self.assertIn("codigo", err)
        self.assertIn("prisma_listar_tarefas", err)

    def test_schema_offers_codigo(self):
        schema = TOOLS["prisma_ver_tarefa"][1]
        self.assertIn("codigo", schema["parameters"]["properties"])
        self.assertIn("#252", schema["description"])


class OtherToolsRefuseCodeTests(unittest.TestCase):
    def test_code_instead_of_id_points_to_ver_tarefa(self):
        with mock.patch.object(p, "_propose", side_effect=AssertionError("chamou a rede")), \
             mock.patch.object(p, "_call", side_effect=AssertionError("chamou a rede")):
            for name, extra in (("prisma_atualizar_tarefa", {"status": "done"}),
                                ("prisma_comentar_tarefa", {"body": "Feito"})):
                res = call(name, {"task_id": "#252", **extra})
                self.assertEqual(res["code"], "invalid_args", name)
                self.assertIn("prisma_ver_tarefa com codigo=252", res["error"], name)

    def test_hint_mentions_the_code_path(self):
        self.assertIn("#252", p.HINT_TASK)
        self.assertIn("prisma_ver_tarefa", p.HINT_TASK)


class ConfirmationNoteTests(unittest.TestCase):
    def test_single(self):
        self.assertEqual(p._codes_note({"id": TASK, "code": 252}), " Tarefa #252.")

    def test_batch_range_and_list(self):
        self.assertEqual(p._codes_note({"ids": [1, 2, 3], "codes": [252, 253, 254]}), " Tarefas #252 a #254.")
        self.assertEqual(p._codes_note({"codes": [252, 260]}), " Tarefas #252, #260.")

    def test_nothing_to_say(self):
        for data in (None, {}, {"id": TASK}, {"codes": []}, {"code": True}, "x"):
            self.assertEqual(p._codes_note(data), "", data)


if __name__ == "__main__":
    unittest.main()
