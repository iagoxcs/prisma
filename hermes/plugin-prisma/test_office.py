"""Testes offline do trabalho com arquivos no sandbox da API do Claude (P34, plugin 0.16.0).

Sem rede: o cliente da API, o gateway, o Discord e o contexto de sessão do Hermes são simulados.
Rodar a partir da raiz do repositório:
    python -m unittest discover -s hermes/plugin-prisma -p "test_*.py" -v
"""
from __future__ import annotations

import importlib.util
import json
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace as NS
from unittest import mock

_spec = importlib.util.spec_from_file_location("prisma_plugin_office", Path(__file__).with_name("__init__.py"))
p = importlib.util.module_from_spec(_spec)
sys.modules["prisma_plugin_office"] = p
_spec.loader.exec_module(p)
office = p._office

AUTHOR = "123456789012345678"
IN_CHANNEL = ("discord", "group", AUTHOR)


def _exec_result(*file_ids: str) -> NS:
    return NS(type="bash_code_execution_tool_result",
              content=NS(type="bash_code_execution_result", stdout="", stderr="", return_code=0,
                         content=[NS(type="bash_code_execution_output", file_id=f) for f in file_ids]))


def _resp(stop: str, *blocks, container_id: str = "cont_1") -> NS:
    return NS(model="claude-opus-5-5", stop_reason=stop, content=list(blocks), container=NS(id=container_id),
              usage=NS(model_dump=lambda: {"input_tokens": 100, "output_tokens": 50}))


class FakeFiles:
    def __init__(self, generated: dict[str, tuple[str, bytes]]):
        self.generated = generated
        self.uploaded: list[tuple] = []
        self.deleted: list[str] = []

    def upload(self, file):
        self.uploaded.append(file)
        return NS(id=f"file_in_{len(self.uploaded)}")

    def retrieve_metadata(self, fid):
        name, data = self.generated[fid]
        return NS(filename=name, size_bytes=len(data))

    def download(self, fid):
        return NS(read=lambda: self.generated[fid][1])

    def delete(self, fid):
        self.deleted.append(fid)


class FakeClient:
    def __init__(self, responses: list, generated: dict | None = None):
        self.files = FakeFiles(generated or {})
        self.calls: list[dict] = []
        self._responses = list(responses)
        self.beta = NS(messages=NS(create=self._create))

    def _create(self, **kw):
        self.calls.append(kw)
        return self._responses.pop(0)


class RunTests(unittest.TestCase):
    def test_request_has_code_execution_skills_and_uploaded_files(self):
        client = FakeClient([_resp("end_turn", NS(type="text", text="Pronto."))])
        office.run(client, "Crie um deck", [("ata.docx", b"x")], custom_skills=["skill_01AbCdEf"])
        call = client.calls[0]
        self.assertEqual(call["tools"], [office.CODE_TOOL])
        skills = call["container"]["skills"]
        self.assertEqual([s["skill_id"] for s in skills[:4]], ["docx", "xlsx", "pptx", "pdf"])
        self.assertEqual(skills[4], {"type": "custom", "skill_id": "skill_01AbCdEf", "version": "latest"})
        content = call["messages"][0]["content"]
        self.assertIn("ata.docx", content[0]["text"])
        self.assertEqual(content[1], {"type": "container_upload", "file_id": "file_in_1"})
        self.assertIn("DADO", call["system"])

    def test_pause_turn_resumes_in_same_container_and_collects_files(self):
        client = FakeClient(
            [_resp("pause_turn", _exec_result("file_out_1")),
             _resp("end_turn", _exec_result("file_out_2"), NS(type="text", text="Gerei o deck."))],
            {"file_out_1": ("rascunho.pptx", b"a"), "file_out_2": ("Deck_Cliente_rv01.pptx", b"bb")},
        )
        res = office.run(client, "Crie um deck", [])
        self.assertEqual(res.rounds, 2)
        self.assertEqual(client.calls[1]["container"]["id"], "cont_1")
        self.assertEqual(client.calls[1]["messages"][-1]["role"], "assistant")
        self.assertEqual([o.name for o in res.outputs], ["rascunho.pptx", "Deck_Cliente_rv01.pptx"])
        self.assertEqual(res.summary, "Gerei o deck.")
        self.assertEqual(len(res.usage), 2)
        self.assertEqual(set(client.files.deleted), {"file_out_1", "file_out_2"})

    def test_same_name_keeps_last_version_and_names_are_sanitized(self):
        client = FakeClient(
            [_resp("end_turn", _exec_result("f1", "f2"))],
            {"f1": ("../../etc/rel.docx", b"old"), "f2": ("rel.docx", b"new")},
        )
        res = office.run(client, "Revise", [])
        self.assertEqual([(o.name, o.data) for o in res.outputs], [("rel.docx", b"new")])

    def test_large_output_is_skipped(self):
        big = b"x" * (office.MAX_OUTPUT_BYTES + 1)
        client = FakeClient([_resp("end_turn", _exec_result("f1"))], {"f1": ("grande.pptx", big)})
        res = office.run(client, "Deck", [])
        self.assertEqual(res.outputs, [])
        self.assertEqual(res.skipped, ["grande.pptx"])

    def test_refusal_raises_and_still_cleans_up(self):
        client = FakeClient([_resp("refusal")])
        with self.assertRaises(office.OfficeError) as ctx:
            office.run(client, "x", [("a.txt", b"a")])
        self.assertEqual(ctx.exception.code, "refused")
        self.assertEqual(client.files.deleted, ["file_in_1"])

    def test_round_limit(self):
        client = FakeClient([_resp("pause_turn") for _ in range(office.MAX_ROUNDS)])
        with self.assertRaises(office.OfficeError) as ctx:
            office.run(client, "x", [])
        self.assertEqual(ctx.exception.code, "timeout")

    def test_time_limit(self):
        ticks = iter([0, 0, 10_000])
        client = FakeClient([_resp("pause_turn"), _resp("pause_turn")])
        with self.assertRaises(office.OfficeError):
            office.run(client, "x", [], clock=lambda: next(ticks))

    def test_invalid_args(self):
        with self.assertRaises(office.OfficeError):
            office.run(FakeClient([]), "  ", [])
        with self.assertRaises(office.OfficeError):
            office.run(FakeClient([]), "x", [("a", b"")] * (office.MAX_INPUTS + 1))

    def test_custom_skill_ids_are_validated(self):
        skills = office.skills_param(["skill_01AbCdEf", "rm -rf", ""])
        self.assertEqual(len(skills), 5)


class ToolTests(unittest.TestCase):
    def setUp(self):
        p._OFFICE_COUNT.clear()

    def _call(self, args, client, *, env=None):
        env = {"ANTHROPIC_API_KEY": "k", **(env or {})}
        with mock.patch.object(p, "_linked_check", return_value=None), \
             mock.patch.object(p, "_session", return_value=IN_CHANNEL), \
             mock.patch.object(p, "_env", side_effect=lambda n: env.get(n, "")), \
             mock.patch.object(p, "_office_client", return_value=client), \
             mock.patch.object(p, "_conversation_channel", return_value="999"), \
             mock.patch.object(p, "_upload_file") as up, \
             mock.patch.object(p._files, "save_generated", side_effect=lambda d, n: Path("/tmp") / n), \
             mock.patch.object(p._files, "resolve_cached", side_effect=lambda raw: Path(raw)), \
             mock.patch.object(Path, "read_bytes", return_value=b"conteudo"):
            return json.loads(p.trabalhar_arquivo(args)), up

    def test_schema_registered(self):
        names = [n for n, *_ in p.TOOLS]
        self.assertIn("prisma_trabalhar_arquivo", names)

    def test_sends_outputs_to_conversation(self):
        client = FakeClient([_resp("end_turn", _exec_result("f1"), NS(type="text", text="Feito."))],
                            {"f1": ("Deck.pptx", b"pp")})
        res, up = self._call({"tarefa": "Crie um deck", "arquivos": ["/opt/data/cache/documents/doc_x_a.docx"]}, client)
        self.assertTrue(res["ok"])
        self.assertEqual(res["arquivos"][0]["arquivo"], "Deck.pptx")
        up.assert_called_once()
        self.assertEqual(up.call_args[0][0], "999")
        self.assertEqual(client.calls[0]["model"], office.DEFAULT_MODEL)

    def test_model_override_and_daily_limit(self):
        client = FakeClient([_resp("end_turn")])
        res, _ = self._call({"tarefa": "x"}, client, env={"PRISMA_OFFICE_MODEL": "claude-sonnet-5-5",
                                                         "PRISMA_OFFICE_DAILY_LIMIT": "1"})
        self.assertTrue(res["ok"])
        self.assertEqual(client.calls[0]["model"], "claude-sonnet-5-5")
        res2, _ = self._call({"tarefa": "x"}, FakeClient([]), env={"PRISMA_OFFICE_DAILY_LIMIT": "1"})
        self.assertEqual(res2["code"], "daily_limit")

    def test_opus_in_env_runs_on_sonnet(self):
        # Sem Opus (0.22.0): a variável não consegue pôr a ferramenta de volta no Opus.
        client = FakeClient([_resp("end_turn")])
        res, _ = self._call({"tarefa": "x"}, client, env={"PRISMA_OFFICE_MODEL": "claude-opus-5-5"})
        self.assertTrue(res["ok"])
        self.assertEqual(client.calls[0]["model"], "claude-sonnet-5-5")

    def test_not_linked_is_refused_before_the_api(self):
        with mock.patch.object(p, "_linked_check", return_value=json.dumps({"ok": False, "code": "not_linked"})), \
             mock.patch.object(p, "_office_client") as mk:
            res = json.loads(p.trabalhar_arquivo({"tarefa": "x"}))
        self.assertEqual(res["code"], "not_linked")
        mk.assert_not_called()

    def test_executor_delivers_only_requested_formats(self):
        # P43: o executor não gera PDF junto do .docx, e o render de conferência fica fora de $OUTPUT_DIR.
        self.assertIn("se ela pede .docx, não gere também .pdf", office.SYSTEM)
        self.assertIn("fica fora de $OUTPUT_DIR", office.SYSTEM)

    def test_description_asks_to_batch_revisions(self):
        desc = next(s for n, _, _, s in p.TOOLS if n == "prisma_trabalhar_arquivo")["description"]
        self.assertIn("junte todos os ajustes", desc)
        self.assertIn("PDF só se a pessoa pedir", desc)

    def test_missing_task(self):
        res = json.loads(p.trabalhar_arquivo({}))
        self.assertEqual(res["code"], "invalid_args")


if __name__ == "__main__":
    unittest.main()
