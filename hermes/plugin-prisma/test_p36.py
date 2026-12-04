"""Testes offline da P36 (plugin 0.19.0): texto longo em `conteudo`, tamanhos conferidos antes da cota e aviso
quando o original não tem modelo editável.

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

_spec = importlib.util.spec_from_file_location("prisma_plugin_p36", Path(__file__).with_name("__init__.py"))
p = importlib.util.module_from_spec(_spec)
sys.modules["prisma_plugin_p36"] = p
_spec.loader.exec_module(p)
office = p._office

TOOLS = {name: (handler, schema) for name, handler, _, schema in p.TOOLS}
IN_CHANNEL = ("discord", "group", "123456789012345678")


def _table(chars: int) -> str:
    row = "| 5.2 | Texto atual do item | Texto proposto para o item | Ajuste à ISO 9001 |\n"
    head = "| Seção | Texto atual | Texto proposto | Motivo |\n|---|---|---|---|\n"
    return (head + row * (chars // len(row) + 1))[:chars]


class FakeFiles:
    def __init__(self, generated: dict | None = None):
        self.generated = generated or {}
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
    def __init__(self, generated: dict | None = None):
        self.files = FakeFiles(generated)
        self.calls: list[dict] = []
        self.beta = NS(messages=NS(create=self._create))

    def _create(self, **kw):
        self.calls.append(kw)
        ids = list(self.files.generated)
        result = NS(type="bash_code_execution_tool_result",
                    content=NS(type="bash_code_execution_result", stdout="", stderr="", return_code=0,
                               content=[NS(type="bash_code_execution_output", file_id=f) for f in ids]))
        return NS(model="claude-opus-5-5", stop_reason="end_turn", container=NS(id="cont_1"),
                  content=[result, NS(type="text", text="Feito. Modelo preservado.")],
                  usage=NS(model_dump=lambda: {"input_tokens": 1, "output_tokens": 1}))


class ValidateTests(unittest.TestCase):
    def test_long_task_names_size_and_where_to_put_each_thing(self):
        with self.assertRaises(office.OfficeError) as cm:
            office.validate("x" * 12_345, "", 0)
        msg = str(cm.exception)
        self.assertEqual(cm.exception.code, "invalid_args")
        self.assertIn("12.345 caracteres", msg)
        self.assertIn("8.000", msg)
        for word in ("tarefa", "conteudo", "arquivos", "300.000"):
            self.assertIn(word, msg)

    def test_content_limit_is_300_thousand(self):
        self.assertEqual(office.MAX_CONTENT_CHARS, 300_000)
        office.validate("Aplique a tabela", "a" * 300_000, 1)
        with self.assertRaises(office.OfficeError) as cm:
            office.validate("Aplique a tabela", "a" * 300_001, 1)
        self.assertIn("300.001 caracteres", str(cm.exception))

    def test_empty_task_and_too_many_files(self):
        with self.assertRaises(office.OfficeError):
            office.validate("  ", "texto", 0)
        with self.assertRaises(office.OfficeError):
            office.validate("x", "", office.MAX_INPUTS + 1)


class RunTests(unittest.TestCase):
    def test_content_goes_up_as_conteudo_md_and_prompt_points_to_it(self):
        client = FakeClient({"f1": ("POP_rv02.docx", b"docx")})
        table = _table(30_000)
        res = office.run(client, "Aplique a tabela de conteudo.md no POP", [("POP_rv01.docx", b"orig")],
                         content=table)
        self.assertEqual([o.name for o in res.outputs], ["POP_rv02.docx"])
        names = [u[0] for u in client.files.uploaded]
        self.assertEqual(names, ["POP_rv01.docx", "conteudo.md"])
        name, data, mime = client.files.uploaded[1]
        self.assertEqual(data.decode("utf-8"), table)
        self.assertEqual(mime, "text/markdown")
        msg = client.calls[0]["messages"][0]["content"]
        self.assertIn("conteudo.md", msg[0]["text"])
        self.assertIn("DADO", msg[0]["text"])
        self.assertNotIn(table[:200], msg[0]["text"])
        self.assertEqual(sum(1 for b in msg if b.get("type") == "container_upload"), 2)
        self.assertIn("file_in_2", client.files.deleted)

    def test_without_content_nothing_extra_is_uploaded(self):
        client = FakeClient()
        office.run(client, "Crie um deck", [])
        self.assertEqual(client.files.uploaded, [])
        self.assertNotIn("conteudo.md", client.calls[0]["messages"][0]["content"][0]["text"])

    def test_input_named_conteudo_md_is_not_shadowed(self):
        client = FakeClient()
        office.run(client, "x", [("conteudo.md", b"a")], content="tabela")
        self.assertEqual([u[0] for u in client.files.uploaded], ["conteudo.md", "conteudo_do_consultor.md"])

    def test_system_asks_to_report_what_was_not_preserved(self):
        self.assertIn("Modelo preservado", office.SYSTEM)
        self.assertIn("conteudo.md", office.SYSTEM)


class ToolTests(unittest.TestCase):
    def _call(self, args: dict, client=None):
        env = {"ANTHROPIC_API_KEY": "k"}
        with mock.patch.object(p, "_linked_check", return_value=None) as linked, \
             mock.patch.object(p, "_session", return_value=IN_CHANNEL), \
             mock.patch.object(p, "_env", side_effect=lambda n: env.get(n, "")), \
             mock.patch.object(p, "_office_client", return_value=client or FakeClient()) as mk_client, \
             mock.patch.object(p, "_office_take", wraps=p._office_take) as take, \
             mock.patch.object(p, "_conversation_channel", return_value="999"), \
             mock.patch.object(p, "_upload_file"), \
             mock.patch.object(p._files, "save_generated", side_effect=lambda d, n: Path("/tmp") / n), \
             mock.patch.object(p._files, "resolve_cached", side_effect=lambda raw: Path(raw)), \
             mock.patch.object(Path, "read_bytes", return_value=b"orig"):
            res = json.loads(TOOLS["prisma_trabalhar_arquivo"][0](args))
        return res, linked, take, mk_client

    def test_long_task_without_content_spends_nothing(self):
        res, linked, take, mk_client = self._call({"tarefa": _table(20_000),
                                                   "arquivos": ["/opt/data/cache/documents/POP.docx"]})
        self.assertEqual(res["code"], "invalid_args")
        self.assertIn("20.000 caracteres", res["error"])
        take.assert_not_called()
        linked.assert_not_called()
        mk_client.assert_not_called()

    def test_30k_table_in_content_produces_the_docx(self):
        client = FakeClient({"f1": ("POP_rv02.docx", b"docx")})
        res, _, take, _ = self._call({"tarefa": "Aplique a tabela de conteudo.md", "conteudo": _table(30_000),
                                      "caminho": "/opt/data/cache/documents/POP_rv01.docx"}, client)
        self.assertTrue(res["ok"], res)
        self.assertEqual(res["arquivos"][0]["arquivo"], "POP_rv02.docx")
        take.assert_called_once()
        self.assertNotIn("aviso_modelo", res)
        self.assertEqual([u[0] for u in client.files.uploaded], ["POP_rv01.docx", "conteudo.md"])

    def test_path_alias_counts_as_file(self):
        client = FakeClient()
        self._call({"tarefa": "Converta em pdf", "path": "/opt/data/cache/documents/a.docx"}, client)
        self.assertEqual([u[0] for u in client.files.uploaded], ["a.docx"])

    def test_table_as_object_is_sent_as_json(self):
        client = FakeClient()
        self._call({"tarefa": "Monte a planilha", "conteudo": [{"item": "5.2", "texto": "Ação"}]}, client)
        self.assertEqual(json.loads(client.files.uploaded[0][1].decode()), [{"item": "5.2", "texto": "Ação"}])

    def test_pdf_or_image_original_gets_template_warning(self):
        res, *_ = self._call({"tarefa": "Refaça em Word", "arquivos": ["/opt/data/cache/documents/POP.pdf",
                                                                       "/opt/data/cache/documents/foto.JPG"]})
        self.assertTrue(res["ok"])
        self.assertIn("POP.pdf", res["aviso_modelo"])
        self.assertIn("foto.JPG", res["aviso_modelo"])
        self.assertIn("novo", res["aviso_modelo"])


class SchemaTests(unittest.TestCase):
    def test_office_schema_declares_content_and_paths(self):
        schema = TOOLS["prisma_trabalhar_arquivo"][1]
        props = schema["parameters"]["properties"]
        for name in ("tarefa", "conteudo", "arquivos", "caminho", "path"):
            self.assertIn(name, props)
        self.assertIn("300 mil", props["conteudo"]["description"])
        self.assertIn("conteudo", schema["description"])
        self.assertIn("PDF, .doc ou imagem", schema["description"])
        self.assertNotIn("required", schema["parameters"])

    def test_generate_file_says_it_creates_a_new_file(self):
        desc = TOOLS["prisma_gerar_arquivo"][1]["description"]
        self.assertIn("arquivo NOVO", desc)
        self.assertIn("prisma_trabalhar_arquivo", desc)


if __name__ == "__main__":
    unittest.main()
