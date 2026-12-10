"""Testes offline do custo da IA por pessoa (P42b): livro de uso e state.db sintéticos, sem Discord.

Rodar a partir da raiz do repositório:
    python -m unittest discover -s hermes/routine -v
"""
from __future__ import annotations

import json
import os
import sqlite3
import tempfile
import unittest
from datetime import date, datetime
from unittest import mock

import prisma_routine as r

DAY = date(2026, 12, 7)
LUCAS = "1575912475251970221"
MARIA = "1560717459823136982"


def ts(hour: int, minute: int = 0) -> float:
    return datetime.combine(DAY, datetime.min.time(), r.TZ).timestamp() + hour * 3600 + minute * 60


def conversa(user: str = LUCAS, name: str = "Lucas", **tokens) -> dict:
    return {"ts": ts(9), "kind": "conversa", "session_id": "s1", "user_id": user, "user_name": name,
            "model": "claude-sonnet-5-5", **tokens}


def arquivo(user: str = LUCAS, hour: int = 14, saidas=("POP.RH.02.docx", "POP.RH.02.pdf"), resultado: str = "ok",
            **tokens) -> dict:
    return {"ts": ts(hour, 32), "kind": "arquivo", "session_id": "s1", "user_id": user, "user_name": "Lucas",
            "model": "claude-sonnet-5-5", "rodadas": 3, "saidas": list(saidas), "resultado": resultado, **tokens}


class PriceTests(unittest.TestCase):
    def test_conversation_writes_cache_at_1h_price(self):
        # 1 M de escrita de cache no Sonnet: conversa 2× (US$ 4), arquivo 1,25× (US$ 2,50).
        self.assertAlmostEqual(r.row_cost(conversa(cache_write=1_000_000)), 4.0)
        self.assertAlmostEqual(r.row_cost(arquivo(cache_write=1_000_000)), 2.5)
        self.assertAlmostEqual(r.row_cost({"kind": "auxiliar:compression", "model": "claude-sonnet-5-5",
                                           "cache_write": 1_000_000}), 2.5)

    def test_input_output_and_cache_read(self):
        row = conversa(input=1_000_000, output=100_000, cache_read=2_000_000)
        self.assertAlmostEqual(r.row_cost(row), 2.0 + 1.0 + 0.2)

    def test_voice_audio_tokens(self):
        row = {"kind": "voz", "model": "gpt-4o-transcribe", "input": 1000, "audio": 1_000_000, "output": 2000}
        self.assertAlmostEqual(r.row_cost(row), 6.0 + 0.0025 + 0.02)

    def test_model_with_version_suffix_and_unknown_model(self):
        self.assertIs(r.price_for("claude-sonnet-5-5-20261201"), r.PRICES["claude-sonnet-5-5"])
        self.assertIsNone(r.price_for("claude-sonnet-5"))
        self.assertIsNone(r.row_cost({"kind": "conversa", "model": "gpt-9", "input": 10}))

    def test_money_format(self):
        self.assertEqual(r.usd(1234.5), "US$ 1.234,50")
        self.assertEqual(r.usd(0.004), "US$ 0,00")


class SummaryTests(unittest.TestCase):
    def test_groups_by_person_and_kind_and_resolves_session_owner(self):
        rows = [
            conversa(output=100_000),                       # Lucas, US$ 1,00
            arquivo(output=200_000),                        # Lucas, US$ 2,00
            arquivo(hour=15, output=100_000, resultado="timeout", saidas=()),  # Lucas, US$ 1,00, falhou
            conversa(user=MARIA, name="Maria Clara", output=50_000),  # Maria, US$ 0,50
            {"ts": ts(10), "kind": "auxiliar:title_generation", "session_id": "s9", "user_id": "",
             "model": "claude-haiku-5-5", "output": 1_000_000},  # sem autor: dono da sessão s9 é a Maria
            {"ts": ts(11), "kind": "auxiliar:compression", "session_id": "sx", "user_id": "",
             "model": "claude-sonnet-5-5", "output": 10_000},    # sessão desconhecida: sem pessoa
        ]
        s = r.summarize_cost(rows, {"s9": {"user_id": MARIA, "channel": "#sallo"}})
        lucas, maria = s["people"][LUCAS], s["people"][MARIA]
        self.assertAlmostEqual(lucas["total"], 4.0)
        self.assertEqual((lucas["jobs"], lucas["failed"]), (2, 1))
        self.assertAlmostEqual(maria["total"], 1.0)
        self.assertAlmostEqual(maria["auxiliares"], 0.5)
        self.assertAlmostEqual(s["people"][""]["total"], 0.1)
        self.assertAlmostEqual(s["total"], 5.1)
        self.assertEqual(s["names"], {LUCAS: "Lucas", MARIA: "Maria Clara"})
        self.assertEqual([j["cost"] for j in s["jobs"]], [2.0, 1.0])

    def test_render_orders_people_and_lists_costliest_jobs(self):
        rows = [conversa(user=MARIA, name="Maria Clara", output=50_000), arquivo(output=200_000),
                arquivo(hour=15, output=100_000, resultado="timeout", saidas=())]
        lines = r.render_cost(DAY, r.summarize_cost(rows, {}), lambda uid: "?")
        text = "\n".join(lines)
        self.assertIn("**Custo da IA no Discord** · 07/12/2026 · estimativa a preço de tabela", lines[0])
        self.assertIn("Total US$ 3,50: conversa US$ 0,50 · 2 arquivos US$ 3,00", text)
        self.assertLess(text.index("1. Lucas"), text.index("2. Maria Clara"))
        self.assertIn("2 arquivos US$ 3,00, média US$ 1,50, 1 com falha", text)
        self.assertIn("- Lucas, 14:32: POP.RH.02.docx, POP.RH.02.pdf — US$ 2,00, 3 rodadas", text)
        self.assertIn("sem arquivo gerado — US$ 1,00, 3 rodadas, falhou (timeout)", text)

    def test_reading_with_focus_has_its_own_group(self):  # P52
        rows = [conversa(output=100_000),
                {"ts": ts(10), "kind": "leitura", "session_id": "s1", "user_id": LUCAS, "user_name": "Lucas",
                 "model": "claude-haiku-5-5", "input": 400_000, "output": 20_000}]  # US$ 0,04 + 0,01
        s = r.summarize_cost(rows, {})
        self.assertAlmostEqual(s["people"][LUCAS]["leitura"], 0.05)
        self.assertAlmostEqual(s["totals"]["auxiliares"], 0.0)
        text = "\n".join(r.render_cost(DAY, s, str))
        self.assertIn("Total US$ 1,05: conversa US$ 1,00 · leitura US$ 0,05", text)
        self.assertIn("1. Lucas — US$ 1,05 (conversa US$ 1,00 · leitura US$ 0,05)", text)

    def test_name_from_discord_when_ledger_has_none(self):
        rows = [{"ts": ts(10), "kind": "auxiliar:compression", "session_id": "s9", "user_id": "",
                 "model": "claude-sonnet-5-5", "output": 100_000}]
        s = r.summarize_cost(rows, {"s9": {"user_id": MARIA, "channel": ""}})
        lines = r.render_cost(DAY, s, lambda uid: "Maria (Discord)")
        self.assertIn("1. Maria (Discord) — US$ 1,00", "\n".join(lines))

    def test_empty_day_and_partial_label(self):
        self.assertEqual(r.render_cost(DAY, r.summarize_cost([], {}), str, partial=True),
                         ["**Custo da IA no Discord** · 07/12/2026 · parcial: nenhum uso registrado."])

    def test_unpriced_model_is_listed_and_not_summed(self):
        rows = [conversa(output=100_000), {"kind": "conversa", "user_id": LUCAS, "model": "gpt-9", "input": 1500}]
        s = r.summarize_cost(rows, {})
        self.assertAlmostEqual(s["total"], 1.0)
        self.assertIn("gpt-9 (1.500 tokens)", "\n".join(r.render_cost(DAY, s, str)))


class ChunkTests(unittest.TestCase):
    def test_lines_are_never_split_and_messages_fit(self):
        lines = [f"{i}. " + "x" * 300 for i in range(20)]
        chunks = r.chunk_lines(lines, 1000)
        self.assertTrue(all(len(c) <= 1000 for c in chunks))
        self.assertEqual("\n".join(chunks).split("\n"), lines)

    def test_line_longer_than_limit_is_cut(self):
        self.assertEqual(r.chunk_lines(["y" * 50], 10), ["y" * 10])


class FilesTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)

    def test_ledger_reading_skips_cut_lines_and_reports_missing_day(self):
        path = os.path.join(self.tmp.name, f"{DAY.isoformat()}.jsonl")
        with open(path, "w", encoding="utf-8") as f:
            f.write(json.dumps(conversa(output=1)) + "\n" + '{"kind": "conv')
        self.assertEqual(len(r.load_usage_rows(self.tmp.name, DAY)), 1)
        self.assertIsNone(r.load_usage_rows(self.tmp.name, date(2026, 12, 6)))

    def test_sessions_owner_and_channel_from_state_db(self):
        db = os.path.join(self.tmp.name, "state.db")
        con = sqlite3.connect(db)
        con.executescript("create table sessions (id text primary key, user_id text, display_name text);"
                          f"insert into sessions values ('s1', '{LUCAS}', 'Ambiente Consultoria / #sallo / Utilize a skill');")
        con.commit()
        con.close()
        self.assertEqual(r.load_sessions(db, {"s1", "s2"}), {"s1": {"user_id": LUCAS, "channel": "#sallo"}})
        self.assertEqual(r.load_sessions(os.path.join(self.tmp.name, "nao.db"), {"s1"}), {})


class RunTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        with open(os.path.join(self.tmp.name, f"{DAY.isoformat()}.jsonl"), "w", encoding="utf-8") as f:
            f.write(json.dumps(arquivo(output=200_000)) + "\n")
        mock.patch.object(r, "HERMES_USAGE_DIR", self.tmp.name).start()
        mock.patch.object(r, "HERMES_STATE_DB", os.path.join(self.tmp.name, "state.db")).start()
        mock.patch.dict(os.environ, {"IMPROVEMENTS_DM_USER_ID": "1570233296648937472"}).start()
        self.dm = mock.patch.object(r, "send_dm").start()
        self.notify = mock.patch.object(r, "notify").start()
        self.addCleanup(mock.patch.stopall)

    def test_sends_report_to_iago_and_only_counts_to_ops(self):
        self.assertEqual(r.run_cost(DAY, dry_run=False), 0)
        self.dm.assert_called_once()
        uid, text = self.dm.call_args[0]
        self.assertEqual(uid, "1570233296648937472")
        self.assertIn("1. Lucas — US$ 2,00", text)
        ops = self.notify.call_args[0][0][0]
        self.assertIn("1 pessoa(s), 1 trabalho(s) com arquivo, relatório por DM", ops)
        self.assertNotIn("US$", ops)
        self.assertNotIn("Lucas", ops)

    def test_dry_run_sends_nothing_and_only_user_redirects(self):
        r.run_cost(DAY, dry_run=True)
        self.dm.assert_not_called()
        r.run_cost(DAY, dry_run=False, only_user="999999999999999999")
        self.assertEqual(self.dm.call_args[0][0], "999999999999999999")

    def test_sends_same_report_to_every_recipient(self):
        with mock.patch.dict(os.environ, {"COST_DM_USER_IDS": f"1570233296648937472, {MARIA},1570233296648937472"}):
            self.assertEqual(r.run_cost(DAY, dry_run=False), 0)
        self.assertEqual([c[0][0] for c in self.dm.call_args_list], ["1570233296648937472", MARIA])
        self.assertEqual(self.dm.call_args_list[0][0][1], self.dm.call_args_list[1][0][1])
        self.assertIn("relatório por DM a 2 pessoa(s).", self.notify.call_args[0][0][0])

    def test_failed_dm_does_not_block_the_others(self):
        def send(uid, _text):
            if uid == "1570233296648937472":
                raise r.RoutineError("dm_indisponivel")
        self.dm.side_effect = send
        with mock.patch.dict(os.environ, {"COST_DM_USER_IDS": f"1570233296648937472,{MARIA}"}):
            self.assertEqual(r.run_cost(DAY, dry_run=False), 1)
        self.assertEqual(self.dm.call_args_list[-1][0][0], MARIA)
        self.assertIn("por DM a 1 pessoa(s), 1 falha(s) no envio", self.notify.call_args[0][0][0])

    def test_invalid_recipient_stops_before_sending(self):
        with mock.patch.dict(os.environ, {"COST_DM_USER_IDS": f"{MARIA},maria"}):
            with self.assertRaises(r.RoutineError) as ctx:
                r.run_cost(DAY, dry_run=False)
        self.assertEqual(ctx.exception.code, "env_cost_dm_user_ids_invalido")
        self.dm.assert_not_called()

    def test_missing_ledger_day_is_flagged(self):
        r.run_cost(date(2026, 12, 6), dry_run=False)
        self.assertIn("livro de uso do dia não existe", self.dm.call_args[0][1])


if __name__ == "__main__":
    unittest.main()
