"""Testes offline do bot de melhorias (P20): state.db sintético, sem Discord nem LLM.

Rodar a partir da raiz do repositório:
    python -m unittest discover -s hermes/routine -v
"""
from __future__ import annotations

import json
import os
import sqlite3
import tempfile
import unittest
from datetime import date, datetime, timedelta
from unittest import mock

import prisma_routine as r

DAY = date(2026, 11, 30)


def ts(hour: int, minute: int = 0, day: date = DAY) -> float:
    return datetime.combine(day, datetime.min.time(), r.TZ).timestamp() + hour * 3600 + minute * 60


def make_db(rows: list[tuple]) -> str:
    """Cria um state.db mínimo (só as colunas lidas) num arquivo temporário."""
    fd, path = tempfile.mkstemp(suffix=".db")
    os.close(fd)
    con = sqlite3.connect(path)
    con.executescript(
        """create table sessions (id text primary key, source text not null);
           create table messages (id integer primary key autoincrement, session_id text not null, role text not null,
             content text, tool_name text, display_kind text, display_metadata text, timestamp real not null,
             _compressed_summary integer not null default 0);
           insert into sessions values ('s1', 'discord'), ('s2', 'discord'), ('cli', 'oneshot');"""
    )
    con.executemany(
        "insert into messages (session_id, role, content, tool_name, display_kind, display_metadata, timestamp) values (?,?,?,?,?,?,?)",
        rows,
    )
    con.execute(
        "insert into messages (session_id, role, content, tool_name, display_kind, display_metadata, timestamp, _compressed_summary)"
        " values (?,?,?,?,?,?,?,1)",
        COMPACTED,
    )
    con.commit()
    con.close()
    return path


ROWS = [
    # s1: erro de ferramenta e, depois, reclamação
    ("s1", "user", "lista minhas tarefas do projeto <@585185736022687764>", None, None, None, ts(9)),
    ("s1", "tool", json.dumps({"ok": False, "code": "not_found", "error": "Prévia não encontrada."}), "prisma_confirmar_acao", None, None, ts(9, 1)),
    ("s1", "assistant", "Pronto, aqui estão as tarefas.", None, None, None, ts(9, 2)),
    ("s1", "user", "não era isso, faltou a tarefa de ontem", None, None, None, ts(9, 3)),
    ("s1", "tool", json.dumps({"ok": True, "data": []}), "prisma_listar_tarefas", None, None, ts(9, 4)),
    # s2: recusa e turno que falhou
    ("s2", "user", "gera o relatório em PDF", None, None, None, ts(14)),
    ("s2", "assistant", "Infelizmente não consigo gerar PDF por aqui.", None, None, None, ts(14, 1)),
    ("s2", "assistant", "Your request was not processed.", None, "failed_turn", json.dumps({"error": "HTTP 402: Insufficient credits."}), ts(15)),
    # fora do dia, fora do Discord e resumo de compactação: ignorados
    ("s2", "assistant", "Infelizmente não consigo.", None, None, None, ts(10, day=DAY + timedelta(days=1))),
    ("cli", "assistant", "Infelizmente não consigo.", None, None, None, ts(11)),
]
COMPACTED = ("s2", "user", "[resumo] não era isso, de novo", None, None, None, ts(16))


class FindCasesTests(unittest.TestCase):
    def setUp(self):
        self.path = make_db(ROWS)
        self.addCleanup(os.remove, self.path)

    def test_reads_only_discord_messages_of_the_day(self):
        conversations = r.load_conversations(self.path, DAY)
        self.assertEqual(sorted(len(c) for c in conversations), [3, 5])

    def test_finds_the_three_signals(self):
        cases = r.find_cases(r.load_conversations(self.path, DAY))
        self.assertEqual([c["sinal"] for c in cases],
                         ["erro técnico", "repetição ou reclamação", "recusa", "erro técnico"])
        self.assertEqual(cases[0]["ferramenta"], "prisma_confirmar_acao")
        self.assertEqual(cases[0]["erro"], "not_found: Prévia não encontrada.")
        self.assertIn("[id]", cases[0]["pedido"])  # menção do Discord não vai ao LLM
        self.assertNotIn("585185736022687764", json.dumps(cases))
        self.assertEqual(cases[3]["erro"], "HTTP 402: Insufficient credits.")

    def test_repeated_request_counts_as_signal(self):
        conv = [[
            {"role": "user", "content": "cria a tarefa revisar contrato"},
            {"role": "assistant", "content": "Criei a prévia."},
            {"role": "user", "content": "cria a tarefa revisar o contrato"},
        ]]
        self.assertEqual([c["sinal"] for c in r.find_cases(conv)], ["repetição ou reclamação"])

    def test_db_is_opened_read_only(self):
        with self.assertRaises(sqlite3.Error):
            con = sqlite3.connect(f"file:{self.path}?mode=ro", uri=True)
            try:
                con.execute("insert into sessions values ('x', 'discord')")
            finally:
                con.close()


class ImprovementsTests(unittest.TestCase):
    def test_parse_improvements_filters_and_limits(self):
        text = "aqui: " + json.dumps({"melhorias": [
            {"titulo": "Prévias expiradas", "categoria": "erro técnico", "ocorrencias": 3, "proposta": "Avisar o prazo.", "evidencia": "x"},
            {"titulo": "", "proposta": "sem título"},
            {"titulo": "Sem ocorrências", "proposta": "Algo.", "ocorrencias": "?"},
        ] + [{"titulo": f"T{i}", "proposta": "P"} for i in range(10)]})
        items = r.parse_improvements(text)
        self.assertEqual(len(items), r.MAX_IMPROVEMENTS)
        self.assertEqual(items[0]["ocorrencias"], 3)
        self.assertEqual(items[1]["titulo"], "Sem ocorrências")
        self.assertEqual(items[1]["ocorrencias"], 1)

    def test_run_sends_dm_and_reports(self):
        path = make_db(ROWS)
        self.addCleanup(os.remove, path)
        reply = json.dumps({"melhorias": [{"titulo": "Prévias expiradas", "categoria": "erro técnico",
                                           "ocorrencias": 2, "proposta": "Avisar.", "evidencia": "Some."}]})
        with mock.patch.object(r, "HERMES_STATE_DB", path), \
                mock.patch.object(r, "llm_text", return_value=reply) as llm, \
                mock.patch.object(r, "send_improvements") as send, \
                mock.patch.object(r, "notify") as notify, \
                mock.patch.dict("os.environ", {"IMPROVEMENTS_DM_USER_ID": "585185736022687764"}):
            self.assertEqual(r.run_improvements(DAY, dry_run=False), 0)
        self.assertIn("<casos>", llm.call_args.args[1])
        self.assertEqual(send.call_args.args[0], "585185736022687764")
        self.assertEqual(send.call_args.args[2], 4)
        line = notify.call_args.args[0][0]
        self.assertIn("4 caso(s) (2 erro técnico, 1 recusa, 1 repetição ou reclamação), 1 melhoria(s) por DM", line)

    def test_no_cases_skips_llm_and_dm(self):
        path = make_db(ROWS[:1])
        self.addCleanup(os.remove, path)
        with mock.patch.object(r, "HERMES_STATE_DB", path), mock.patch.object(r, "llm_text") as llm, \
                mock.patch.object(r, "send_improvements") as send, mock.patch.object(r, "notify") as notify:
            self.assertEqual(r.run_improvements(DAY, dry_run=False), 0)
        llm.assert_not_called()
        send.assert_not_called()
        self.assertIn("nenhum caso", notify.call_args.args[0][0])

    def test_missing_db_is_an_error_code(self):
        with mock.patch.object(r, "HERMES_STATE_DB", os.path.join(tempfile.gettempdir(), "nao-existe", "state.db")):
            with self.assertRaises(r.RoutineError) as ctx:
                r.run_improvements(DAY, dry_run=True)
        self.assertEqual(ctx.exception.code, "state_db_indisponivel")

    def test_send_improvements_one_message_each_with_reaction(self):
        calls = []

        def fake_discord(method, path, body=None):
            calls.append((method, path))
            if path == "/users/@me/channels":
                return {"id": "dm1"}
            return {"id": f"m{len(calls)}"} if method == "POST" else None

        items = [{"titulo": "A", "categoria": "limitação", "ocorrencias": 1, "proposta": "P", "evidencia": ""}] * 2
        with mock.patch.object(r, "discord", fake_discord):
            r.send_improvements("585185736022687764", DAY, 3, items)
        self.assertEqual([m for m, _ in calls], ["POST", "POST", "POST", "PUT", "POST", "PUT"])
        self.assertTrue(calls[3][1].endswith("/reactions/%E2%9C%85/@me"))


if __name__ == "__main__":
    unittest.main()
