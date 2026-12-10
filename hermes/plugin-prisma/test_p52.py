"""Testes offline da P52 (plugin 0.27.0 e 0.29.0): Haiku no operacional.

Leitura com foco (reader.py e prisma_ler_arquivo / prisma_ler_anexo_canal com 'pergunta') e nível do trabalho com
arquivo (prisma_trabalhar_arquivo com 'nivel'); desde a 0.29.0, as mensagens antigas (prisma_ler_canal e
prisma_buscar_conversas com 'pergunta'). Sem rede: a API do Claude, o gateway, o Discord e o contexto de sessão
do Hermes são simulados; o livro de uso é gravado numa pasta temporária no lugar de $HERMES_HOME.
Rodar a partir da raiz do repositório:
    python -m unittest discover -s hermes/plugin-prisma -p "test_*.py" -v
"""
from __future__ import annotations

import importlib.util
import json
import os
import sqlite3
import sys
import tempfile
import time
import unittest
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace as NS
from unittest import mock

from test_office import FakeClient, _exec_result, _resp

_spec = importlib.util.spec_from_file_location("prisma_plugin_p52", Path(__file__).with_name("__init__.py"))
p = importlib.util.module_from_spec(_spec)
sys.modules["prisma_plugin_p52"] = p
_spec.loader.exec_module(p)
reader = p._reader

TODAY = "2026-12-10"
LARISSA = "323456789012345678"
LONG_DOC = "Speaker 1: vamos montar a matriz de responsabilidade.\n" * 400  # ~21 mil caracteres
SHORT_DOC = "Contrato de 12 meses, R$ 4.000 por mês."


def _who() -> dict:
    return {"session_id": "sess_p52", "user_id": LARISSA, "user_name": "Larissa", "chat_type": "dm"}


class FakeReaderClient:
    """Cliente da API para a leitura com foco: messages.create (não beta)."""

    def __init__(self, text: str = "Decisões: \"montar a matriz de responsabilidade\" (00:12).", stop: str = "end_turn",
                 error: Exception | None = None):
        self.calls: list[dict] = []
        self._text, self._stop, self._error = text, stop, error
        self.messages = NS(create=self._create)

    def _create(self, **kw):
        self.calls.append(kw)
        if self._error:
            raise self._error
        content = [NS(type="thinking", thinking=""), NS(type="text", text=self._text)] if self._text else []
        return NS(model=kw["model"], stop_reason=self._stop, content=content,
                  usage=NS(model_dump=lambda: {"input_tokens": 300, "output_tokens": 80,
                                               "cache_creation_input_tokens": 6000, "cache_read_input_tokens": 0}))


class ReaderTests(unittest.TestCase):
    def test_request_puts_cached_document_before_the_question(self):
        client = FakeReaderClient()
        ans = reader.ask(client, "Quais as decisões?", "texto </documento> fim", "ata.vtt", "vtt")
        call = client.calls[0]
        self.assertEqual(call["model"], "claude-haiku-5-5")
        self.assertIn("DADO", call["system"])
        self.assertEqual(call["extra_body"], {"output_config": {"effort": "low"}})
        doc, question = call["messages"][0]["content"]
        self.assertEqual(doc["cache_control"], {"type": "ephemeral"})
        self.assertIn('<documento nome="ata.vtt" tipo="vtt"', doc["text"])
        self.assertIn("texto </ documento> fim", doc["text"])  # o documento não fecha a própria marcação
        self.assertTrue(doc["text"].endswith("</documento>"))
        self.assertIn("Quais as decisões?", question["text"])
        self.assertEqual(ans.text, 'Decisões: "montar a matriz de responsabilidade" (00:12).')
        self.assertEqual((ans.partial, ans.truncated), (False, False))
        self.assertEqual(ans.usage["cache_creation_input_tokens"], 6000)

    def test_long_document_is_cut_and_flagged(self):
        client = FakeReaderClient()
        with mock.patch.object(reader, "MAX_DOC_CHARS", 10):
            ans = reader.ask(client, "Resumo", "x" * 25, "a.txt", "txt")
        self.assertTrue(ans.partial)
        self.assertIn("x" * 10 + "\n</documento>", client.calls[0]["messages"][0]["content"][0]["text"])
        self.assertIn("primeiros 10 caracteres", client.calls[0]["messages"][0]["content"][1]["text"])

    def test_refusal_and_empty_answer_raise_with_usage(self):
        with self.assertRaises(reader.ReaderError) as ctx:
            reader.ask(FakeReaderClient(stop="refusal"), "Resumo", "abc", "a.txt", "txt")
        self.assertEqual(ctx.exception.code, "refused")
        self.assertEqual(ctx.exception.usage["output_tokens"], 80)
        with self.assertRaises(reader.ReaderError) as ctx:
            reader.ask(FakeReaderClient(text=""), "Resumo", "abc", "a.txt", "txt")
        self.assertEqual(ctx.exception.code, "empty")

    def test_max_tokens_marks_truncated(self):
        self.assertTrue(reader.ask(FakeReaderClient(stop="max_tokens"), "Tudo", "abc", "a.txt", "txt").truncated)


class P52Case(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        mock.patch.dict(os.environ, {"HERMES_HOME": self.tmp.name}).start()
        mock.patch.object(p, "_today_brt", return_value=TODAY).start()
        mock.patch.object(p, "_session_who", return_value=_who()).start()
        mock.patch.object(p, "_linked_check", return_value=None).start()
        self.addCleanup(mock.patch.stopall)
        p._LEDGER_PRUNED = ""
        for d in (p._USAGE, p._OFFICE_COUNT, p._OFFICE_INFLIGHT):
            d.clear()
        self.env = {"ANTHROPIC_API_KEY": "k"}
        mock.patch.object(p, "_env", side_effect=lambda n: self.env.get(n, "")).start()

    def rows(self) -> list[dict]:
        return p._ledger_read(TODAY) or []


class ReadWithFocusTests(P52Case):
    def _read(self, client, text: str = LONG_DOC, **args) -> dict:
        path = Path(self.tmp.name) / "doc_Planning.vtt"
        with mock.patch.object(p._files, "resolve_cached", return_value=path), \
             mock.patch.object(p._files, "extract_text", return_value=("vtt", text)), \
             mock.patch.object(p, "_reader_client", return_value=client):
            return json.loads(p.ler_arquivo({"caminho": str(path), **args}))

    def test_question_returns_only_the_answer_and_records_the_reading(self):
        client = FakeReaderClient()
        res = self._read(client, pergunta="Liste as decisões e os responsáveis")
        self.assertTrue(res["ok"])
        self.assertEqual(res["modo"], "foco")
        self.assertNotIn("conteudo", res)
        self.assertIn("montar a matriz", res["resposta"])
        self.assertIn("DADO", res["aviso"])
        self.assertIn("sem pergunta", res["instrucao"])
        self.assertEqual(res["caracteres"], len(LONG_DOC))
        self.assertIn(LONG_DOC, client.calls[0]["messages"][0]["content"][0]["text"])  # documento inteiro, sem corte
        [row] = self.rows()
        self.assertEqual((row["kind"], row["model"], row["resultado"]), ("leitura", "claude-haiku-5-5", "ok"))
        self.assertEqual((row["user_id"], row["input"], row["output"], row["cache_write"]), (LARISSA, 300, 80, 6000))
        self.assertEqual(row["caracteres"], len(LONG_DOC))
        self.assertEqual(p._USAGE[(TODAY, "bot", "claude-haiku-5-5")][2], 80)

    def test_without_question_the_full_text_comes_as_before(self):
        client = FakeReaderClient()
        res = self._read(client)
        self.assertEqual(res["conteudo"], LONG_DOC)
        self.assertNotIn("modo", res)
        self.assertEqual((client.calls, self.rows()), ([], []))

    def test_short_document_skips_the_reader(self):
        client = FakeReaderClient()
        res = self._read(client, SHORT_DOC, pergunta="Qual o valor?")
        self.assertEqual(res["conteudo"], SHORT_DOC)
        self.assertIn("Documento curto", res["nota_pergunta"])
        self.assertEqual(client.calls, [])

    def test_continuation_with_inicio_ignores_the_question(self):
        client = FakeReaderClient()
        res = self._read(client, pergunta="Resumo", inicio=30)
        self.assertEqual(res["conteudo"], LONG_DOC[30:30 + p.READ_MAX_CHARS])
        self.assertEqual(client.calls, [])

    def test_reader_failure_falls_back_to_the_full_text(self):
        res = self._read(FakeReaderClient(error=TimeoutError("lento")), pergunta="Resumo")
        self.assertEqual(res["conteudo"], LONG_DOC)
        self.assertIn("segue o texto integral", res["aviso_leitor"])
        [row] = self.rows()
        self.assertEqual((row["kind"], row["resultado"], row["input"]), ("leitura", "reader_error", 0))

    def test_refusal_falls_back_and_counts_the_tokens_spent(self):
        res = self._read(FakeReaderClient(stop="refusal"), pergunta="Resumo")
        self.assertEqual(res["conteudo"], LONG_DOC)
        [row] = self.rows()
        self.assertEqual((row["resultado"], row["output"]), ("refused", 80))

    def test_reader_off_or_without_key_reads_in_full(self):
        for env in ({"ANTHROPIC_API_KEY": "k", "PRISMA_READER_MODEL": "off"}, {}):
            self.env = env
            client = FakeReaderClient()
            res = self._read(client, pergunta="Resumo")
            self.assertEqual(res["conteudo"], LONG_DOC)
            self.assertNotIn("aviso_leitor", res)
            self.assertEqual(client.calls, [])
        self.assertEqual(self.rows(), [])

    def test_opus_in_the_variable_goes_to_sonnet(self):
        self.env["PRISMA_READER_MODEL"] = "claude-opus-5-5"
        client = FakeReaderClient()
        self._read(client, pergunta="Resumo")
        self.assertEqual(client.calls[0]["model"], p.MODELO_SEM_OPUS)

    def test_long_document_cut_is_reported(self):
        with mock.patch.object(reader, "MAX_DOC_CHARS", 10_000):
            res = self._read(FakeReaderClient(), pergunta="Resumo")
        self.assertIn("primeiros 10000", res["aviso_parcial"])


class ChannelAttachmentFocusTests(P52Case):
    def test_question_on_a_channel_attachment_returns_the_answer_and_the_sender(self):
        data = LONG_DOC.encode()
        msg = {"id": "1300000000000000001", "author": {"username": "rubia", "global_name": "Rúbia"},
               "timestamp": (datetime.now(timezone.utc) - timedelta(days=1)).isoformat(),
               "attachments": [{"filename": "Planning.md", "size": len(data),
                                "url": "https://cdn.discordapp.com/attachments/1/2/Planning.md?ex=1&is=2&hm=3"}]}
        resp = mock.MagicMock()
        resp.__enter__.return_value.read.side_effect = lambda n=-1: data[:n] if n >= 0 else data
        client = FakeReaderClient()
        with mock.patch.object(p, "_in_dm", return_value=False), \
             mock.patch.object(p, "_channel_to_read", return_value=("1200000000000000001", "canal")), \
             mock.patch.object(p, "_discord", return_value=msg), \
             mock.patch.object(p.urllib.request, "urlopen", return_value=resp), \
             mock.patch.object(p, "_reader_client", return_value=client):
            res = json.loads(p.ler_anexo_canal({"mensagem_id": "1300000000000000001", "pergunta": "Decisões?"}))
        self.assertEqual((res["modo"], res["autor"], res["lido"]), ("foco", "Rúbia", "canal"))
        self.assertNotIn("conteudo", res)
        self.assertIn("Decisões?", client.calls[0]["messages"][0]["content"][1]["text"])
        self.assertEqual(self.rows()[0]["kind"], "leitura")


class OfficeLevelTests(P52Case):
    def _call(self, client, **args) -> dict:
        with mock.patch.object(p, "_session", return_value=("discord", "dm", LARISSA)), \
             mock.patch.object(p, "_office_client", return_value=client), \
             mock.patch.object(p, "_conversation_channel", return_value="999"), \
             mock.patch.object(p, "_upload_file"), \
             mock.patch.object(p._files, "save_generated", side_effect=lambda d, n: Path("/tmp") / n):
            return json.loads(p.trabalhar_arquivo({"tarefa": "Converta para PDF", **args}))

    def _ok(self):
        return FakeClient([_resp("end_turn", _exec_result("f1"), NS(type="text", text="Convertido."))],
                          {"f1": ("ata.pdf", b"%PDF")})

    def test_simple_level_runs_on_haiku_and_is_recorded(self):
        client = self._ok()
        res = self._call(client, nivel="simples")
        self.assertTrue(res["ok"])
        self.assertEqual(res["nivel"], "simples")
        self.assertEqual(client.calls[0]["model"], "claude-haiku-5-5")
        [row] = self.rows()
        self.assertEqual((row["kind"], row["nivel"]), ("arquivo", "simples"))

    def test_default_level_stays_on_sonnet(self):
        for args in ({}, {"nivel": "elaborado"}, {"nivel": "qualquer"}):
            client = self._ok()
            res = self._call(client, **args)
            self.assertEqual(res["nivel"], "elaborado")
            self.assertEqual(client.calls[0]["model"], "claude-sonnet-5-5")

    def test_variables_override_each_level_and_opus_is_still_blocked(self):
        self.env.update(PRISMA_OFFICE_MODEL_SIMPLES="claude-sonnet-5-5", PRISMA_OFFICE_MODEL="claude-opus-5-5")
        client = self._ok()
        self._call(client, nivel="simples")
        self.assertEqual(client.calls[0]["model"], "claude-sonnet-5-5")
        client = self._ok()
        self._call(client)
        self.assertEqual(client.calls[0]["model"], p.MODELO_SEM_OPUS)

    def test_simple_failure_suggests_the_elaborate_level(self):
        res = self._call(FakeClient([_resp("refusal")]), nivel="simples")
        self.assertEqual(res["code"], "refused")
        self.assertIn("elaborado", res["instrucao_nivel"])
        res = self._call(FakeClient([_resp("refusal")]))
        self.assertNotIn("instrucao_nivel", res)


# --- Mensagens antigas com pergunta (0.29.0) ---------------------------------------------------------------------

CHANNEL = "1200000000000000001"


def _channel_msgs(n: int, size: int) -> list[dict]:
    base = datetime(2026, 12, 9, 13, 0, tzinfo=timezone.utc)
    out = []
    for i in range(n):
        when = base + timedelta(minutes=i)
        text = f"Mensagem {i}: " + "decidimos revisar o POP de compras " * (size // 35)
        out.append({"id": str(p._snowflake_for(when) + i), "timestamp": when.isoformat(), "content": text,
                    "author": {"username": "rubia", "global_name": "Rúbia", "bot": False}})
    return out


class ChannelHistoryFocusTests(P52Case):
    def _run(self, client, msgs, **args) -> dict:
        pages = [msgs]
        with mock.patch.object(p, "_in_dm", return_value=False), \
             mock.patch.object(p, "_channel_to_read", return_value=(CHANNEL, "canal")), \
             mock.patch.object(p, "_brt_today", return_value=date(2026, 12, 10)), \
             mock.patch.object(p, "_discord", side_effect=lambda *a, **k: pages.pop(0) if pages else []), \
             mock.patch.object(p, "_reader_client", return_value=client):
            return json.loads(p.ler_canal({"desde": "2026-12-09", **args}))

    def test_question_reads_the_whole_period_on_haiku(self):
        client = FakeReaderClient()
        res = self._run(client, _channel_msgs(60, 600), pergunta="Quais decisões aparecem?")
        self.assertEqual(res["modo"], "foco")
        self.assertNotIn("conteudo", res)
        self.assertNotIn("cortado", res)
        self.assertGreater(res["caracteres"], p.READ_MAX_CHARS)  # sem pergunta, viria cortado
        doc = client.calls[0]["messages"][0]["content"][0]["text"]
        self.assertIn("Mensagem 59", doc)
        self.assertIn("mensagens do canal", doc)
        self.assertIn("mesmo período", res["instrucao"])
        [row] = self.rows()
        self.assertEqual((row["kind"], row["fonte"], row["resultado"]), ("leitura", "canal", "ok"))

    def test_short_period_comes_in_full_without_the_reader(self):
        client = FakeReaderClient()
        res = self._run(client, _channel_msgs(2, 100), pergunta="Quais decisões aparecem?")
        self.assertIn("Mensagem 1", res["conteudo"])
        self.assertIn("Histórico curto", res["nota_pergunta"])
        self.assertEqual(client.calls, [])

    def test_reader_failure_returns_the_messages_with_a_warning(self):
        res = self._run(FakeReaderClient(error=TimeoutError("lento")), _channel_msgs(60, 600), pergunta="Resumo")
        self.assertEqual(len(res["conteudo"]), p.READ_MAX_CHARS)
        self.assertIn("segue o texto integral", res["aviso_leitor"])
        self.assertIn("pergunta", res["cortado"])
        self.assertEqual(self.rows()[0]["resultado"], "reader_error")


HISTORY_SCHEMA = """
create table sessions (id text primary key, source text, user_id text, chat_id text, chat_type text,
                       display_name text, started_at real);
create table messages (id integer primary key, session_id text, role text, content text, timestamp real);
"""
DM_LARISSA = "700000000000000001"
OTHER = "423456789012345678"


class ConversationHistoryFocusTests(P52Case):
    def setUp(self):
        super().setUp()
        self.scope = {"platform": "discord", "user_id": LARISSA, "chat_id": DM_LARISSA, "session_id": "s_atual"}
        mock.patch.object(p, "_history_scope", side_effect=lambda: dict(self.scope)).start()
        now = time.time()
        con = sqlite3.connect(Path(self.tmp.name) / "state.db")
        con.executescript(HISTORY_SCHEMA)
        sessions = [("s_velha", LARISSA, DM_LARISSA, "dm", "larissa", now - 2 * 86400),
                    ("s_recente", LARISSA, "800000000000000002", "thread", "Ambiente / #sallo / POP", now - 3 * 3600),
                    ("s_outra", OTHER, "900000000000000003", "dm", "outra", now - 3600),
                    ("s_atual", LARISSA, DM_LARISSA, "dm", "larissa", now - 60)]
        con.executemany("insert into sessions values (?,?,?,?,?,?,?)",
                        [(i, "discord", u, c, t, d, st) for i, u, c, t, d, st in sessions])
        old = now - 2 * 86400
        msgs = [("s_velha", "user", "Combinamos o orçamento da Geolab em R$ 12 mil. " + "detalhe " * 400, old + 10),
                ("s_velha", "assistant", "Anotado: orçamento Geolab. " + "y" * 7000, old + 20),
                ("s_velha", "tool", "resultado de ferramenta com segredo", old + 25),
                ("s_velha", "user", "E a entrega fica para março. " + "nota " * 600, old + 30),
                ("s_recente", "user", "Vamos fechar o POP de compras na sexta.", now - 3 * 3600 + 10),
                ("s_recente", "assistant", "Combinado: POP de compras na sexta.", now - 3 * 3600 + 20),
                ("s_outra", "user", "orçamento pessoal de outra pessoa", now - 3500),
                ("s_atual", "user", "mensagem de hoje", now - 50)]
        con.executemany("insert into messages (session_id, role, content, timestamp) values (?,?,?,?)", msgs)
        con.commit()
        con.close()

    def call(self, client, **args) -> dict:
        with mock.patch.object(p, "_reader_client", return_value=client):
            return json.loads(p.buscar_conversas(args))

    def test_question_reads_the_person_conversations_in_order(self):
        client = FakeReaderClient(text="Ficou combinado \"orçamento da Geolab em R$ 12 mil\" (DM, 08/12).")
        res = self.call(client, pergunta="O que combinamos sobre a Geolab?")
        self.assertEqual((res["modo"], res["conversas"], res["mensagens"]), ("foco", 2, 5))
        self.assertIn("Geolab", res["resposta"])
        doc = client.calls[0]["messages"][0]["content"][0]["text"]
        self.assertLess(doc.index("Geolab"), doc.index("POP de compras"))  # ordem cronológica
        self.assertIn("Assistente: Combinado", doc)
        self.assertIn("## Conversa iniciada em", doc)
        self.assertNotIn("y" * (p.HISTORY_READER_MESSAGE_CHARS + 1), doc)  # mensagem longa cortada
        for absent in ("outra pessoa", "mensagem de hoje", "segredo"):
            self.assertNotIn(absent, doc)
        [row] = self.rows()
        self.assertEqual((row["kind"], row["fonte"], row["model"]), ("leitura", "conversas", "claude-haiku-5-5"))

    def test_ceiling_keeps_the_most_recent_messages(self):
        client = FakeReaderClient()
        with mock.patch.object(p, "HISTORY_READER_MAX_CHARS", 5000), mock.patch.object(reader, "MIN_DOC_CHARS", 100):
            res = self.call(client, pergunta="O que combinamos?")
        doc = client.calls[0]["messages"][0]["content"][0]["text"]
        self.assertIn("POP de compras", doc)
        self.assertNotIn("Geolab", doc)
        self.assertIn("consulta", res["limite"])

    def test_short_history_comes_in_full_without_the_reader(self):
        client = FakeReaderClient()
        res = self.call(client, pergunta="O que combinamos?", dias=1)
        self.assertEqual(res["modo"], "integral")
        self.assertIn("POP de compras", res["historico"])
        self.assertIn("DADO", res["aviso"])
        self.assertEqual(client.calls, [])

    def test_reader_failure_falls_back_to_the_keyword_search(self):
        res = self.call(FakeReaderClient(error=TimeoutError("lento")), pergunta="E a Geolab?", consulta="geolab")
        self.assertTrue(any("Geolab" in r["texto"] for r in res["resultados"]))
        self.assertIn("segue o texto integral", res["aviso_leitor"])

    def test_no_previous_conversation(self):
        self.scope["user_id"], self.scope["chat_id"] = "523456789012345678", "999999999999999999"
        res = self.call(FakeReaderClient(), pergunta="O que combinamos?")
        self.assertEqual(res["conversas"], 0)
        self.assertIn("Não há conversa anterior", res["observacao"])


class SchemaTests(unittest.TestCase):
    def _props(self, name: str) -> dict:
        [schema] = [s for n, _, _, s in p.TOOLS if n == name]
        return schema["parameters"]["properties"]

    def test_question_and_level_parameters(self):
        self.assertIn("pergunta", self._props("prisma_ler_arquivo"))
        self.assertIn("pergunta", self._props("prisma_ler_anexo_canal"))
        self.assertEqual(self._props("prisma_trabalhar_arquivo")["nivel"]["enum"], ["simples", "elaborado"])
        self.assertIn("pergunta", self._props("prisma_ler_canal"))
        self.assertIn("pergunta", self._props("prisma_buscar_conversas"))


if __name__ == "__main__":
    unittest.main()
