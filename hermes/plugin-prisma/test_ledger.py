"""Testes offline do livro de uso por pessoa (P42a, plugin 0.23.0).

Sem rede: a API do Claude, o gateway, o Discord e o contexto de sessão do Hermes são simulados. O livro é
gravado numa pasta temporária no lugar de $HERMES_HOME.
Rodar a partir da raiz do repositório:
    python -m unittest discover -s hermes/plugin-prisma -p "test_*.py" -v
"""
from __future__ import annotations

import importlib.util
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from test_office import NS, FakeClient, _exec_result, _resp

_spec = importlib.util.spec_from_file_location("prisma_plugin_ledger", Path(__file__).with_name("__init__.py"))
p = importlib.util.module_from_spec(_spec)
sys.modules["prisma_plugin_ledger"] = p
_spec.loader.exec_module(p)

TODAY = "2026-12-07"
LUCAS = "123456789012345678"
MARIA = "223456789012345678"


def _who(user_id: str = LUCAS, session_id: str = "sess_a", name: str = "Lucas") -> dict:
    return {"session_id": session_id, "user_id": user_id, "user_name": name, "chat_type": "group"}


class LedgerCase(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        mock.patch.dict(os.environ, {"HERMES_HOME": self.tmp.name}).start()
        mock.patch.object(p, "_today_brt", return_value=TODAY).start()
        self.who = mock.patch.object(p, "_session_who", return_value=_who()).start()
        self.addCleanup(mock.patch.stopall)
        p._LEDGER_PRUNED = ""
        for d in (p._USAGE, p._OFFICE_COUNT, p._OFFICE_INFLIGHT):
            d.clear()

    def rows(self, day: str = TODAY) -> list[dict]:
        return p._ledger_read(day) or []


class HookTests(LedgerCase):
    def test_conversation_call_records_author_and_hook_session(self):
        p._on_llm_usage(model="claude-sonnet-5-5", session_id="sess_hook",
                        usage={"input_tokens": 10, "output_tokens": 2, "cache_read_tokens": 900, "cache_write_tokens": 40})
        [r] = self.rows()
        self.assertEqual(r["kind"], "conversa")
        self.assertEqual((r["user_id"], r["user_name"], r["session_id"]), (LUCAS, "Lucas", "sess_hook"))
        self.assertEqual((r["input"], r["output"], r["cache_read"], r["cache_write"]), (10, 2, 900, 40))
        self.assertEqual(r["model"], "claude-sonnet-5-5")
        self.assertNotIn("content", r)
        # A telemetria agregada (O5) continua igual.
        self.assertEqual(p._USAGE[(TODAY, "bot", "claude-sonnet-5-5")], [1, 10, 2, 900, 40])

    def test_background_call_without_author_keeps_session_id(self):
        self.who.return_value = _who(user_id="", session_id="", name="")
        p._on_llm_usage(model="claude-haiku-5-5", aux_task="title_generation", session_id="sess_b",
                        usage={"input_tokens": 5, "output_tokens": 1})
        [r] = self.rows()
        self.assertEqual(r["kind"], "auxiliar:title_generation")
        self.assertEqual((r["user_id"], r["session_id"]), ("", "sess_b"))

    def test_call_without_usage_writes_nothing(self):
        p._on_llm_usage(model="claude-sonnet-5-5", usage=None)
        self.assertEqual(self.rows(), [])

    def test_disk_failure_never_breaks_the_hook(self):
        with mock.patch.object(p.os, "open", side_effect=OSError("disco cheio")):
            p._on_llm_usage(model="claude-sonnet-5-5", usage={"input_tokens": 1, "output_tokens": 1})
        self.assertEqual(p._USAGE[(TODAY, "bot", "claude-sonnet-5-5")][0], 1)

    def test_without_hermes_home_nothing_is_written(self):
        with mock.patch.dict(os.environ, {"HERMES_HOME": str(Path(self.tmp.name) / "nao-existe")}):
            p._on_llm_usage(model="claude-sonnet-5-5", usage={"input_tokens": 1, "output_tokens": 1})
            self.assertIsNone(p._ledger_read(TODAY))
        self.assertFalse((Path(self.tmp.name) / "prisma").exists())

    def test_voice_separates_audio_tokens(self):
        p._ledger_voice({"type": "tokens", "input_tokens": 120, "output_tokens": 30,
                         "input_token_details": {"text_tokens": 20, "audio_tokens": 100}})
        [r] = self.rows()
        self.assertEqual((r["kind"], r["input"], r["audio"], r["output"]), ("voz", 20, 100, 30))

    def test_truncated_line_is_skipped(self):
        p._on_llm_usage(model="m", usage={"input_tokens": 1, "output_tokens": 1})
        with open(Path(self.tmp.name) / "prisma" / "uso" / f"{TODAY}.jsonl", "a", encoding="utf-8") as f:
            f.write('{"kind": "conv')
        self.assertEqual(len(self.rows()), 1)


class RetentionTests(LedgerCase):
    def test_files_older_than_90_days_are_removed_once_a_day(self):
        d = Path(self.tmp.name) / "prisma" / "uso"
        d.mkdir(parents=True)
        for name in ("2026-09-07.jsonl", "2026-09-08.jsonl", "notas.jsonl"):
            (d / name).write_text("{}\n", encoding="utf-8")
        p._ledger_write({"kind": "conversa"})
        self.assertEqual(sorted(f.name for f in d.iterdir()),
                         ["2026-09-08.jsonl", "2026-12-07.jsonl", "notas.jsonl"])
        (d / "2026-01-01.jsonl").write_text("{}\n", encoding="utf-8")
        p._ledger_write({"kind": "conversa"})  # mesmo dia: a retenção não roda de novo
        self.assertTrue((d / "2026-01-01.jsonl").exists())


class OfficeHarness(LedgerCase):
    """Chama prisma_trabalhar_arquivo com a API, o Discord e o gateway simulados (sem testes próprios)."""

    def _call(self, client, *, user: str = LUCAS, env=None):
        env = {"ANTHROPIC_API_KEY": "k", **(env or {})}
        self.who.return_value = _who(user_id=user)
        with mock.patch.object(p, "_linked_check", return_value=None), \
             mock.patch.object(p, "_session", return_value=("discord", "group", user)), \
             mock.patch.object(p, "_env", side_effect=lambda n: env.get(n, "")), \
             mock.patch.object(p, "_office_client", return_value=client), \
             mock.patch.object(p, "_conversation_channel", return_value="999"), \
             mock.patch.object(p, "_upload_file"), \
             mock.patch.object(p._files, "save_generated", side_effect=lambda d, n: Path("/tmp") / n):
            return json.loads(p.trabalhar_arquivo({"tarefa": "Revise o POP"}))

    def _ok_client(self):
        return FakeClient([_resp("pause_turn"), _resp("end_turn", _exec_result("f1", "f2"), NS(type="text", text="Feito."))],
                          {"f1": ("POP.RH.02.docx", b"d"), "f2": ("POP.RH.02.pdf", b"p")})


class OfficeTests(OfficeHarness):
    def test_job_line_has_summed_tokens_and_file_names(self):
        res = self._call(self._ok_client())
        self.assertTrue(res["ok"])
        [r] = self.rows()
        self.assertEqual(r["kind"], "arquivo")
        self.assertEqual(r["user_id"], LUCAS)
        self.assertEqual((r["calls"], r["rodadas"], r["input"], r["output"]), (2, 2, 200, 100))
        self.assertEqual(r["saidas"], ["POP.RH.02.docx", "POP.RH.02.pdf"])
        self.assertEqual(r["resultado"], "ok")
        self.assertEqual(len(r["job_id"]), 8)
        self.assertEqual(p._OFFICE_INFLIGHT, {})

    def test_failed_job_records_tokens_already_spent(self):
        client = FakeClient([_resp("pause_turn")])  # a 2ª rodada falha (lista de respostas vazia)
        res = self._call(client)
        self.assertEqual(res["code"], "office_error")
        [r] = self.rows()
        self.assertEqual((r["resultado"], r["calls"], r["input"]), ("office_error", 1, 100))
        self.assertEqual(p._USAGE[(TODAY, "bot", "claude-opus-5-5")][1], 100)

    def test_office_error_code_goes_to_the_ledger(self):
        client = FakeClient([_resp("refusal")])
        res = self._call(client)
        self.assertEqual(res["code"], "refused")
        self.assertEqual(self.rows()[0]["resultado"], "refused")

    def test_daily_limit_survives_a_restart(self):
        env = {"PRISMA_OFFICE_DAILY_LIMIT": "2"}
        self.assertTrue(self._call(self._ok_client(), env=env)["ok"])
        self.assertTrue(self._call(self._ok_client(), env=env)["ok"])
        p._OFFICE_COUNT.clear()  # reinício do contêiner: a memória zera, o livro fica
        p._OFFICE_INFLIGHT.clear()
        self.assertEqual(self._call(FakeClient([]), env=env)["code"], "daily_limit")
        self.assertTrue(self._call(self._ok_client(), user=MARIA, env=env)["ok"])  # outra pessoa não conta

    def test_job_in_progress_counts_toward_the_limit(self):
        p._OFFICE_INFLIGHT[LUCAS] = 1
        res = self._call(FakeClient([]), env={"PRISMA_OFFICE_DAILY_LIMIT": "1"})
        self.assertEqual(res["code"], "daily_limit")


class RevisionWarningTests(OfficeHarness):
    """P43 (0.24.0): do 3º trabalho da mesma pessoa na mesma conversa em 2 horas, o resultado pede para juntar."""

    def test_third_job_in_the_same_session_gets_the_warning(self):
        first, second = self._call(self._ok_client()), self._call(self._ok_client())
        self.assertNotIn("aviso_revisoes", first)
        self.assertNotIn("aviso_revisoes", second)
        third = self._call(self._ok_client())
        self.assertIn("já gerou 3 arquivos nas últimas 2 horas", third["aviso_revisoes"])

    def test_other_session_and_old_jobs_do_not_count(self):
        self._call(self._ok_client())
        self._call(self._ok_client())
        with mock.patch.object(p, "_session_who", return_value=_who(session_id="sess_b")):
            res = p._ledger_recent_jobs(LUCAS, "sess_b")
        self.assertEqual(res, 0)
        old = {"kind": "arquivo", "user_id": LUCAS, "session_id": "sess_a"}
        with mock.patch.object(p.time, "time", return_value=p.time.time() - 3 * 3600):
            p._ledger_write(old)
        self.assertEqual(p._ledger_recent_jobs(LUCAS, "sess_a"), 2)
        self.assertEqual(p._ledger_recent_jobs(MARIA, "sess_a"), 0)


if __name__ == "__main__":
    unittest.main()
