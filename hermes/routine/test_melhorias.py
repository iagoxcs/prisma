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


REPLY = json.dumps({"melhorias": [{"titulo": "Prévias expiradas", "categoria": "erro técnico",
                                   "ocorrencias": 2, "proposta": "Avisar.", "evidencia": "Some."}]})
IAGO = "585185736022687764"
DM = "900000000000000001"


class FakeGateway:
    """ai-gateway simulado: guarda as chamadas e responde por ferramenta."""

    def __init__(self, registered=None, save_error=None):
        self.calls: list[tuple[str, dict]] = []
        self.registered = registered or []
        self.save_error = save_error

    def __call__(self, tool, args=None):
        self.calls.append((tool, args or {}))
        if tool == "routine_improvements_open":
            return {"ok": True, "data": self.registered}
        if tool == "routine_save_improvements":
            if self.save_error:
                raise r.RoutineError(self.save_error)
            day = args["day"].replace("-", "")
            return {"ok": True, "data": {"created": True, "codes": [f"M-{day}-{i}" for i in range(1, len(args["items"]) + 1)]}}
        if tool == "routine_sync_improvements":
            ap = args.get("approvals") or []
            return {"ok": True, "data": {"approved": sum(1 for x in ap if x["approved"]),
                                         "unapproved": sum(1 for x in ap if not x["approved"])}}
        raise AssertionError(tool)

    def tools(self):
        return [t for t, _ in self.calls]

    def args(self, tool):
        return [a for t, a in self.calls if t == tool]


def reg(code, status, day="2026-11-20", msg=None, item=None):
    return {"code": code, "day": day, "title": f"Título {code}", "proposal": "Proposta.", "status": status,
            "roadmap_item": item, "occurrences": 1, "discord_channel_id": DM if msg else None, "discord_message_id": msg}


def message(mid, reactions=None):
    return {"id": mid, "reactions": reactions or []}


class ImprovementsTests(unittest.TestCase):
    def test_parse_improvements_filters_and_limits(self):
        text = "aqui: " + json.dumps({"melhorias": [
            {"titulo": "Prévias expiradas", "categoria": "erro técnico", "ocorrencias": 3, "proposta": "Avisar o prazo.", "evidencia": "x"},
            {"titulo": "", "proposta": "sem título"},
            {"titulo": "Sem ocorrências", "proposta": "Algo.", "ocorrencias": "?"},
        ] + [{"titulo": f"T{i}", "proposta": "P"} for i in range(10)]})
        items, repeats = r.parse_improvements(text)
        self.assertEqual(len(items), r.MAX_IMPROVEMENTS)
        self.assertEqual(items[0]["ocorrencias"], 3)
        self.assertEqual(items[1]["titulo"], "Sem ocorrências")
        self.assertEqual(items[1]["ocorrencias"], 1)
        self.assertEqual(repeats, [])

    def test_parse_improvements_repeats_only_known_codes(self):
        text = json.dumps({"melhorias": [
            {"registrada": "m-20261210-2", "ocorrencias": 2},
            {"registrada": "M-20261210-2", "ocorrencias": 1},
            {"registrada": "M-20991231-9", "ocorrencias": 5},  # inventado: sem título, não entra
            {"registrada": "M-20991231-8", "titulo": "Nova de fato", "proposta": "Fazer."},
        ]})
        items, repeats = r.parse_improvements(text, frozenset({"M-20261210-2"}))
        self.assertEqual(repeats, [{"code": "M-20261210-2", "ocorrencias": 3}])
        self.assertEqual([i["titulo"] for i in items], ["Nova de fato"])

    def test_iago_approved_ignores_the_bot_reaction(self):
        self.assertFalse(r.iago_approved(message("1", [{"emoji": {"name": "✅"}, "count": 1, "me": True}])))
        self.assertTrue(r.iago_approved(message("1", [{"emoji": {"name": "✅"}, "count": 2, "me": True}])))
        self.assertTrue(r.iago_approved(message("1", [{"emoji": {"name": "✅"}, "count": 1, "me": False}])))
        self.assertFalse(r.iago_approved(message("1", [{"emoji": {"name": "👍"}, "count": 2, "me": False}])))

    def run_job(self, gw, reply=REPLY, rows=ROWS, dry_run=False, discord=None):
        path = make_db(rows)
        self.addCleanup(os.remove, path)
        with mock.patch.object(r, "HERMES_STATE_DB", path), \
                mock.patch.object(r, "gateway", gw), \
                mock.patch.object(r, "discord", discord or (lambda *a, **k: None)), \
                mock.patch.object(r, "llm_text", return_value=reply) as llm, \
                mock.patch.object(r, "send_improvements", return_value=[{"code": "M-20261130-1", "channel_id": DM, "message_id": "900000000000000009"}]) as send, \
                mock.patch.object(r, "notify") as notify, \
                mock.patch.dict("os.environ", {"IMPROVEMENTS_DM_USER_ID": IAGO}):
            self.assertEqual(r.run_improvements(DAY, dry_run=dry_run), 0)
        return llm, send, notify

    def test_run_saves_before_sending_and_records_the_messages(self):
        gw = FakeGateway()
        llm, send, notify = self.run_job(gw)
        self.assertIn("<casos>", llm.call_args.args[1])
        self.assertIn("<registradas>\n[]\n</registradas>", llm.call_args.args[1])
        self.assertEqual(gw.tools(), ["routine_improvements_open", "routine_save_improvements", "routine_sync_improvements"])
        saved = gw.args("routine_save_improvements")[0]
        self.assertEqual(saved["day"], "2026-11-30")
        self.assertEqual(saved["items"][0], {"title": "Prévias expiradas", "category": "erro técnico", "occurrences": 2,
                                             "proposal": "Avisar.", "evidence": "Some."})
        self.assertEqual(send.call_args.args[:5], (IAGO, DAY, 4, mock.ANY, ["M-20261130-1"]))
        self.assertEqual(gw.args("routine_sync_improvements")[0]["posted"][0]["code"], "M-20261130-1")
        line = notify.call_args.args[0][0]
        self.assertIn("4 caso(s) (2 erro técnico, 1 recusa, 1 repetição ou reclamação), 1 melhoria(s) por DM", line)

    def test_repeat_of_a_pending_one_goes_in_the_header_without_a_new_message(self):
        gw = FakeGateway([reg("M-20261210-2", "proposta", msg="900000000000000002"),
                          reg("M-20261201-1", "descartada")])
        reply = json.dumps({"melhorias": [{"registrada": "M-20261210-2", "ocorrencias": 2},
                                          {"registrada": "M-20261201-1", "ocorrencias": 1}]})
        discord = lambda method, path, body=None: message("900000000000000002")  # sem ✅ de Iago
        _, send, notify = self.run_job(gw, reply=reply, discord=discord)
        self.assertNotIn("routine_save_improvements", gw.tools())
        self.assertEqual(send.call_args.args[3], [])
        self.assertEqual(send.call_args.args[5],
                         [f"M-20261210-2 (aguarda ✅: <https://discord.com/channels/@me/{DM}/900000000000000002>)"])
        sync = gw.args("routine_sync_improvements")[-1]
        self.assertEqual(sync["repeats"], [{"code": "M-20261210-2", "occurrences": 2, "day": "2026-11-30"},
                                           {"code": "M-20261201-1", "occurrences": 1, "day": "2026-11-30"}])
        self.assertIn("2 repetida(s)", notify.call_args.args[0][0])

    def test_only_discarded_repeats_send_no_dm(self):
        gw = FakeGateway([reg("M-20261201-1", "descartada")])
        reply = json.dumps({"melhorias": [{"registrada": "M-20261201-1", "ocorrencias": 1}]})
        _, send, _ = self.run_job(gw, reply=reply)
        send.assert_not_called()
        self.assertEqual(gw.args("routine_sync_improvements")[0]["repeats"][0]["code"], "M-20261201-1")

    def test_day_already_registered_sends_no_dm(self):
        gw = FakeGateway(save_error="http_409_day_exists")
        _, send, notify = self.run_job(gw)
        send.assert_not_called()
        self.assertNotIn("routine_sync_improvements", gw.tools())
        self.assertIn("já estavam registradas", notify.call_args.args[0][0])

    def test_rerun_of_a_registered_day_skips_llm_repeats_and_dm(self):
        # P41d: a reexecução em que o Haiku só devolveria repetições não soma ocorrências de novo.
        gw = FakeGateway([reg("M-20261130-1", "proposta", day="2026-11-30"), reg("M-20261120-1", "aprovada")])
        reply = json.dumps({"melhorias": [{"registrada": "M-20261120-1", "ocorrencias": 2}]})
        llm, send, notify = self.run_job(gw, reply=reply)
        llm.assert_not_called()
        send.assert_not_called()
        self.assertEqual(gw.tools(), ["routine_improvements_open"])
        self.assertIn("nada foi enviado de novo", notify.call_args.args[0][0])

    def test_rerun_in_dry_run_still_simulates(self):
        gw = FakeGateway([reg("M-20261130-1", "proposta", day="2026-11-30")])
        llm, send, _ = self.run_job(gw, dry_run=True)
        llm.assert_called_once()
        send.assert_not_called()
        self.assertEqual(gw.tools(), ["routine_improvements_open"])

    def test_only_earlier_days_go_to_the_llm(self):
        gw = FakeGateway([reg("M-20261201-1", "proposta", day="2026-12-01"), reg("M-20261120-1", "aprovada")])
        reply = json.dumps({"melhorias": [{"registrada": "M-20261201-1", "ocorrencias": 1},
                                          {"registrada": "M-20261120-1", "ocorrencias": 1}]})
        llm, _, _ = self.run_job(gw, reply=reply)
        prompt = llm.call_args.args[1]
        self.assertIn("M-20261120-1", prompt)
        self.assertNotIn("M-20261201-1", prompt)
        sync = gw.args("routine_sync_improvements")[-1]
        self.assertEqual([x["code"] for x in sync["repeats"]], ["M-20261120-1"])

    def test_dry_run_reads_but_writes_nothing(self):
        gw = FakeGateway([reg("M-20261210-2", "proposta", day=(datetime.now(r.TZ).date() - timedelta(days=2)).isoformat(),
                              msg="900000000000000002")])
        discord = lambda method, path, body=None: message("900000000000000002", [{"emoji": {"name": "✅"}, "count": 2, "me": True}])
        _, send, notify = self.run_job(gw, dry_run=True, discord=discord)
        self.assertEqual(gw.tools(), ["routine_improvements_open"])
        send.assert_not_called()
        self.assertIn("simulação", notify.call_args.args[0][0])

    def test_no_cases_skips_llm_and_dm_but_syncs_approvals(self):
        recent = (datetime.now(r.TZ).date() - timedelta(days=2)).isoformat()
        gw = FakeGateway([reg("M-20261215-1", "proposta", day=recent, msg="900000000000000003")])
        discord = lambda method, path, body=None: message("900000000000000003", [{"emoji": {"name": "✅"}, "count": 2, "me": True}])
        llm, send, notify = self.run_job(gw, rows=ROWS[:1], discord=discord)
        llm.assert_not_called()
        send.assert_not_called()
        self.assertEqual(gw.args("routine_sync_improvements"), [{"approvals": [{"code": "M-20261215-1", "approved": True}]}])
        self.assertIn("nenhum caso", notify.call_args.args[0][0])
        self.assertIn("✅ novos: 1", notify.call_args.args[0][0])

    def test_missing_db_is_an_error_code(self):
        with mock.patch.object(r, "HERMES_STATE_DB", os.path.join(tempfile.gettempdir(), "nao-existe", "state.db")):
            with self.assertRaises(r.RoutineError) as ctx:
                r.run_improvements(DAY, dry_run=True)
        self.assertEqual(ctx.exception.code, "state_db_indisponivel")

    def test_send_improvements_one_message_each_with_code_and_reaction(self):
        calls = []

        def fake_discord(method, path, body=None):
            calls.append((method, path, body))
            if path == "/users/@me/channels":
                return {"id": "dm1"}
            return {"id": f"m{len(calls)}"} if method == "POST" else None

        items = [{"titulo": "A", "categoria": "limitação", "ocorrencias": 1, "proposta": "P", "evidencia": ""}] * 2
        with mock.patch.object(r, "discord", fake_discord):
            posted = r.send_improvements(IAGO, DAY, 3, items, ["M-20261130-1", "M-20261130-2"], ["M-20261120-1 (aprovada)"])
        self.assertEqual([m for m, _, _ in calls], ["POST", "POST", "POST", "PUT", "POST", "PUT"])
        self.assertTrue(calls[3][1].endswith("/reactions/%E2%9C%85/@me"))
        self.assertIn("Voltaram a aparecer: M-20261120-1 (aprovada).", calls[1][2]["content"])
        self.assertTrue(calls[2][2]["content"].startswith("**M-20261130-1 · A** (limitação, 1 ocorrência)"))
        self.assertEqual(posted, [{"code": "M-20261130-1", "channel_id": "dm1", "message_id": "m3"},
                                  {"code": "M-20261130-2", "channel_id": "dm1", "message_id": "m5"}])


class SyncApprovalsTests(unittest.TestCase):
    def test_checks_recent_pending_and_approved_and_skips_the_rest(self):
        today = date(2026, 12, 17)
        registered = [
            reg("M-20261216-1", "proposta", day="2026-12-16", msg="900000000000000011"),  # ✅ de Iago → aprova
            reg("M-20261215-1", "aprovada", day="2026-12-15", msg="900000000000000012"),  # ✅ retirado → desfaz
            reg("M-20261214-1", "aprovada", day="2026-12-14", msg="900000000000000013"),  # continua aprovada
            reg("M-20261213-1", "proposta", day="2026-12-13", msg="900000000000000014"),  # mensagem apagada
            reg("M-20261110-1", "proposta", day="2026-11-10", msg="900000000000000015"),  # mais de 30 dias
            reg("M-20261212-1", "no_roadmap", day="2026-12-12", msg="900000000000000016", item="P63"),
            reg("M-20261211-1", "proposta", day="2026-12-11"),  # sem mensagem
        ]
        reactions = {
            "900000000000000011": [{"emoji": {"name": "✅"}, "count": 2, "me": True}],
            "900000000000000012": [{"emoji": {"name": "✅"}, "count": 1, "me": True}],
            "900000000000000013": [{"emoji": {"name": "✅"}, "count": 2, "me": True}],
        }
        fetched = []

        def fake_discord(method, path, body=None):
            mid = path.rsplit("/", 1)[1]
            fetched.append(mid)
            if mid == "900000000000000014":
                raise r.RoutineError("http_404_10008")
            return message(mid, reactions.get(mid))

        gw = FakeGateway()
        with mock.patch.object(r, "discord", fake_discord), mock.patch.object(r, "gateway", gw):
            result = r.sync_approvals(registered, today, dry_run=False)
        self.assertEqual(fetched, ["900000000000000011", "900000000000000012", "900000000000000013", "900000000000000014"])
        self.assertEqual(gw.args("routine_sync_improvements"),
                         [{"approvals": [{"code": "M-20261216-1", "approved": True}, {"code": "M-20261215-1", "approved": False}]}])
        self.assertEqual(result, {"checked": 3, "missing": 1, "approved": 1, "unapproved": 1})
        self.assertEqual(registered[0]["status"], "aprovada")  # a lista do Haiku já sai atualizada

    def test_dry_run_counts_without_writing(self):
        gw = FakeGateway()
        registered = [reg("M-20261216-1", "proposta", day="2026-12-16", msg="900000000000000011")]
        discord = lambda method, path, body=None: message("900000000000000011", [{"emoji": {"name": "✅"}, "count": 1, "me": False}])
        with mock.patch.object(r, "discord", discord), mock.patch.object(r, "gateway", gw):
            result = r.sync_approvals(registered, date(2026, 12, 17), dry_run=True)
        self.assertEqual(gw.calls, [])
        self.assertEqual(result["approved"], 1)


BOT = "800000000000000001"


def sf(minutes: int) -> str:
    """Snowflake de 30/11/2026 01:00 BRT + minutos (para a janela de 15 min dos itens)."""
    start = datetime(2026, 12, 1, 1, 0, tzinfo=r.TZ) + timedelta(minutes=minutes)
    return str(r.snowflake(start) + 1)


def dm(mid, content, author=BOT, reactions=None):
    return {"id": mid, "content": content, "author": {"id": author}, "reactions": reactions or []}


HEADER_30 = "**Melhorias do Prisma** · conversas de 30/11/2026: 4 caso(s) analisado(s), 2 melhoria(s). Reaja com ✅ nas que aprovar; nada é aplicado automaticamente."
HISTORY = [
    dm(sf(0), HEADER_30),
    dm(sf(1), "**1. Prévias expiradas** (erro técnico, 2 ocorrências)\nAvisar o prazo da prévia.\n_Hoje: a prévia some._",
       reactions=[{"emoji": {"name": "✅"}, "count": 2, "me": True}]),
    dm(sf(2), "ok, vou ver", author=IAGO),
    dm(sf(3), "**2. PDF no canal** (limitação, 1 ocorrência)\nGerar PDF também no canal.",
       reactions=[{"emoji": {"name": "✅"}, "count": 1, "me": True}]),
    dm(sf(30), "**3. Fora da janela** (limitação, 1 ocorrência)\nNão entra."),
    # 01/12: rodou duas vezes; vale o último cabeçalho
    dm(sf(1440), "**Melhorias do Prisma** · conversas de 01/12/2026: 1 caso(s) analisado(s), 1 melhoria(s)."),
    dm(sf(1441), "**1. Primeira execução** (entendimento, 1 ocorrência)\nDescartar."),
    dm(sf(1450), "**Melhorias do Prisma** · conversas de 01/12/2026: 1 caso(s) analisado(s), 1 melhoria(s)."),
    dm(sf(1451), "**2. Fora de sequência** (entendimento, 1 ocorrência)\nNão entra."),
    dm(sf(1452), "**1. Segunda execução** (entendimento, 3 ocorrências)\nManter."),
    dm(sf(1453), "**2. De outra pessoa** (entendimento, 1 ocorrência)\nNão entra.", author=IAGO),
]


class ImportTests(unittest.TestCase):
    def test_patterns_match_what_the_bot_sent_before_p41c(self):
        sent = []

        def fake_discord(method, path, body=None):
            if path == "/users/@me/channels":
                return {"id": "dm1"}
            if method == "POST":
                sent.append(body["content"])
                return {"id": f"m{len(sent)}"}
            return None

        items = [{"titulo": "Prévias expiradas", "categoria": "erro técnico", "ocorrencias": 2, "proposta": "Avisar.",
                  "evidencia": "Some."},
                 {"titulo": "PDF", "categoria": "limitação", "ocorrencias": 1, "proposta": "Gerar.", "evidencia": ""}]
        with mock.patch.object(r, "discord", fake_discord):
            r.send_improvements(IAGO, DAY, 3, items)  # sem códigos: o formato do P20 até a P41c
        self.assertTrue(r.IMPORT_HEADER_RE.match(sent[0]))
        self.assertEqual(r.IMPORT_ITEM_RE.match(sent[1].split("\n")[0]).groups(), ("1", "Prévias expiradas", "erro técnico", "2"))
        self.assertEqual(r.IMPORT_EVIDENCE_RE.match(sent[1].split("\n")[2]).group(1), "Some.")
        self.assertEqual(r.IMPORT_ITEM_RE.match(sent[2].split("\n")[0]).groups(), ("2", "PDF", "limitação", "1"))

    def test_header_without_new_items(self):
        sent = []

        def fake_discord(method, path, body=None):
            if path == "/users/@me/channels":
                return {"id": "dm1"}
            sent.append(body["content"])
            return {"id": "m1"}

        with mock.patch.object(r, "discord", fake_discord):
            self.assertEqual(r.send_improvements(IAGO, DAY, 2, [], [], ["M-20261120-1 (aprovada)"]), [])
        self.assertEqual(sent, ["**Melhorias do Prisma** · conversas de 30/11/2026: 2 caso(s) analisado(s), nenhuma "
                                "melhoria nova.\nVoltaram a aparecer: M-20261120-1 (aprovada)."])

    def test_parse_dm_history(self):
        batches = r.parse_dm_history(list(reversed(HISTORY)), BOT)
        self.assertEqual(sorted(batches), [date(2026, 11, 30), date(2026, 12, 1)])
        d30 = batches[date(2026, 11, 30)]
        self.assertEqual([i["title"] for i in d30], ["Prévias expiradas", "PDF no canal"])
        self.assertEqual(d30[0], {"title": "Prévias expiradas", "category": "erro técnico", "occurrences": 2,
                                  "proposal": "Avisar o prazo da prévia.", "evidence": "a prévia some.",
                                  "message_id": sf(1), "approved": True})
        self.assertEqual([d30[1]["evidence"], d30[1]["approved"]], [None, False])
        self.assertEqual([(i["title"], i["occurrences"]) for i in batches[date(2026, 12, 1)]], [("Segunda execução", 3)])

    def test_run_import_saves_each_day_and_skips_registered(self):
        gw_calls = []

        def gw(tool, args=None):
            gw_calls.append(args)
            if args["day"] == "2026-12-01":
                raise r.RoutineError("http_409_day_exists")
            return {"ok": True, "data": {"created": True, "codes": []}}

        def fake_discord(method, path, body=None):
            if path == "/users/@me/channels":
                return {"id": DM}
            if path == "/users/@me":
                return {"id": BOT}
            if "before=" in path:
                return []
            return list(reversed(HISTORY))

        with mock.patch.object(r, "gateway", gw), mock.patch.object(r, "discord", fake_discord), \
                mock.patch.object(r, "notify") as notify, mock.patch.dict("os.environ", {"IMPROVEMENTS_DM_USER_ID": IAGO}):
            self.assertEqual(r.run_import(date(2026, 11, 30), dry_run=False), 0)
        self.assertEqual([c["day"] for c in gw_calls], ["2026-11-30", "2026-12-01"])
        self.assertEqual(gw_calls[0]["channel_id"], DM)
        self.assertEqual(len(gw_calls[0]["items"]), 2)
        self.assertIn("2 registrada(s), 1 com ✅, 1 dia(s) já registrado(s)", notify.call_args.args[0][0])

    def test_run_import_dry_run_saves_nothing(self):
        def fake_discord(method, path, body=None):
            if path == "/users/@me/channels":
                return {"id": DM}
            if path == "/users/@me":
                return {"id": BOT}
            return [] if "before=" in path else list(reversed(HISTORY))

        gw = mock.Mock()
        with mock.patch.object(r, "gateway", gw), mock.patch.object(r, "discord", fake_discord), \
                mock.patch.object(r, "notify") as notify, mock.patch.dict("os.environ", {"IMPROVEMENTS_DM_USER_ID": IAGO}):
            self.assertEqual(r.run_import(date(2026, 11, 30), dry_run=True), 0)
        gw.assert_not_called()
        self.assertIn("simulação desde 30/11/2026: 2 dia(s), 3 melhoria(s) na DM", notify.call_args.args[0][0])

    def test_fetch_stops_at_the_first_day(self):
        old = {"id": str(r.snowflake(datetime(2026, 11, 29, 12, 0, tzinfo=r.TZ))), "content": "velha"}
        page = list(reversed(HISTORY[:3])) + [old]
        with mock.patch.object(r, "discord", lambda method, path, body=None: page):
            got = r.fetch_dm_history(DM, date(2026, 11, 30))
        self.assertEqual([m["id"] for m in got], [sf(0), sf(1), sf(2)])


if __name__ == "__main__":
    unittest.main()
