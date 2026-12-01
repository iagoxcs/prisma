"""Testes offline da lista da próxima semana (P19): sem Discord, LLM nem gateway.

Rodar a partir da raiz do repositório:
    python -m unittest discover -s hermes/routine -v
"""
from __future__ import annotations

import unittest
from datetime import date
from unittest import mock

import prisma_routine as r

FRIDAY = date(2026, 12, 4)
TASKS = [
    {"title": "Ata do comitê", "due_date": "2026-12-07", "status": "todo", "project_label": "Mapeamento - Cliente Alfa"},
    {"title": "Relatório final", "due_date": "2026-12-09", "status": "doing", "project_label": "Interno"},
]
WEEK = {
    "people": [
        {"discord_user_id": "111", "name": "Ana Souza", "tasks": TASKS},
        {"discord_user_id": "222", "name": "Bruno Lima", "tasks": []},
    ],
    "without_discord": 2,
}


class FakeGateway:
    def __init__(self):
        self.calls: list[tuple[str, dict]] = []

    def __call__(self, tool, args=None):
        self.calls.append((tool, args))
        assert tool == "routine_week_tasks"
        return {"ok": True, "data": WEEK}


class WeekHelpersTests(unittest.TestCase):
    def test_next_week_from_any_weekday(self):
        self.assertEqual(r.next_week(FRIDAY), (date(2026, 12, 7), date(2026, 12, 13)))
        self.assertEqual(r.next_week(date(2026, 12, 6)), (date(2026, 12, 7), date(2026, 12, 13)))  # domingo
        self.assertEqual(r.next_week(date(2026, 12, 7)), (date(2026, 12, 14), date(2026, 12, 20)))  # segunda

    def test_list_and_empty_messages(self):
        mon, sun = r.next_week(FRIDAY)
        text = r.week_list_message("Ana Souza", mon, sun, TASKS)
        self.assertIn("Olá, Ana!", text)
        self.assertIn("(07/12 a 13/12)", text)
        self.assertIn("- segunda 07/12: Ata do comitê (Mapeamento - Cliente Alfa) · A Fazer", text)
        self.assertIn("- quarta 09/12: Relatório final (Interno) · Fazendo", text)
        self.assertIn("não tem tarefas", r.week_empty_message("Bruno Lima", mon, sun))

    def test_model_text_used_only_when_it_cites_every_task(self):
        mon, sun = r.next_week(FRIDAY)
        good = "Oi, Ana. Na segunda: Ata do comitê. Na quarta: Relatório final."
        with mock.patch.object(r, "llm_text", return_value=good) as llm:
            self.assertEqual(r.week_message("Ana Souza", mon, sun, TASKS), (good, True))
            self.assertIn("<tarefas>", llm.call_args.args[1])
        with mock.patch.object(r, "llm_text", return_value="Oi, Ana. Só a Ata do comitê."):
            text, from_llm = r.week_message("Ana Souza", mon, sun, TASKS)
            self.assertFalse(from_llm)
            self.assertIn("Relatório final", text)
        with mock.patch.object(r, "llm_text", side_effect=r.RoutineError("llm_recusou")):
            self.assertFalse(r.week_message("Ana Souza", mon, sun, TASKS)[1])

    def test_model_text_with_banned_phrase_falls_back(self):
        mon, sun = r.next_week(FRIDAY)
        for bad in ("Ana, vencem nesta semana: Ata do comitê e Relatório final.",
                    "Olá, Ana! Próxima semana: Ata do comitê e Relatório final. Qualquer coisa, me avise.",
                    "Olá, Ana! Próxima semana: Ata do comitê e Relatório final. Obrigado!"):
            with mock.patch.object(r, "llm_text", return_value=bad):
                text, from_llm = r.week_message("Ana Souza", mon, sun, TASKS)
            self.assertFalse(from_llm, bad)
            self.assertTrue(text.startswith("Olá, Ana! Suas tarefas com prazo na próxima semana"))
        ok = "Olá, Ana! Na próxima semana (07/12 a 13/12): Ata do comitê e Relatório final."
        with mock.patch.object(r, "llm_text", return_value=ok):
            self.assertEqual(r.week_message("Ana Souza", mon, sun, TASKS), (ok, True))

    def test_no_tasks_skips_the_model(self):
        mon, sun = r.next_week(FRIDAY)
        with mock.patch.object(r, "llm_text") as llm:
            text, from_llm = r.week_message("Bruno Lima", mon, sun, [])
        llm.assert_not_called()
        self.assertFalse(from_llm)
        self.assertIn("não tem tarefas", text)


class RunWeekTests(unittest.TestCase):
    def setUp(self):
        self.gw = FakeGateway()
        mock.patch.object(r, "gateway", self.gw).start()
        self.send = mock.patch.object(r, "send_dm").start()
        self.notify = mock.patch.object(r, "notify").start()
        mock.patch.object(r, "llm_text", return_value="Ata do comitê e Relatório final na semana.").start()
        self.addCleanup(mock.patch.stopall)

    def report(self) -> str:
        return "\n".join(self.notify.call_args.args[0])

    def test_sends_one_dm_per_person_and_reports(self):
        self.assertEqual(r.run_week(FRIDAY, dry_run=False), 0)
        self.assertEqual(self.gw.calls, [("routine_week_tasks", {"from": "2026-12-07", "to": "2026-12-13"})])
        self.assertEqual([c.args[0] for c in self.send.call_args_list], ["111", "222"])
        self.assertIn("não tem tarefas", self.send.call_args_list[1].args[1])
        self.assertIn("DMs enviadas: 1 com tarefas (1 redigidas pelo modelo), 1 sem tarefas.", self.report())
        self.assertIn("sem Discord vinculado (não recebem): 2", self.report())

    def test_dry_run_sends_nothing(self):
        self.assertEqual(r.run_week(FRIDAY, dry_run=True), 0)
        self.send.assert_not_called()
        self.assertIn("simulação", self.report())

    def test_only_user_restricts_the_sending(self):
        r.run_week(FRIDAY, dry_run=False, only_user="222")
        self.assertEqual([c.args[0] for c in self.send.call_args_list], ["222"])
        self.assertIn("restrita a um usuário", self.report())

    def test_dm_failure_does_not_stop_the_others(self):
        self.send.side_effect = [r.RoutineError("http_403_50007"), None]
        self.assertEqual(r.run_week(FRIDAY, dry_run=False), 1)
        self.assertEqual(self.send.call_count, 2)
        self.assertIn("- Ana Souza: falha ao enviar a DM (http_403_50007)", self.report())


class SendDmTests(unittest.TestCase):
    def test_opens_dm_and_splits_long_text(self):
        calls = []

        def fake_discord(method, path, body=None):
            calls.append((method, path, body))
            return {"id": "dm1"} if path == "/users/@me/channels" else {}

        with mock.patch.object(r, "discord", fake_discord):
            r.send_dm("111", "x" * 2500)
        self.assertEqual(calls[0], ("POST", "/users/@me/channels", {"recipient_id": "111"}))
        self.assertEqual([len(c[2]["content"]) for c in calls[1:]], [1900, 600])
        self.assertEqual(calls[1][2]["allowed_mentions"], {"parse": []})


if __name__ == "__main__":
    unittest.main()
