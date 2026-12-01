"""Testes offline do movimento do projeto no canal (P31): sem Discord nem gateway.

Rodar a partir da raiz do repositório:
    python -m unittest discover -s hermes/routine -v
"""
from __future__ import annotations

import unittest
from datetime import date
from unittest import mock

import prisma_routine as r


def lst(*items, total=None):
    return {"total": len(items) if total is None else total, "items": list(items)}


def item(title, assignee="Ana", due="2026-12-05", status="todo"):
    return {"title": title, "assignee": assignee, "due_date": due, "status": status}


def project(pid="p1", channel="111", **over):
    base = {"project_id": pid, "label": "Mapeamento - Cliente Alfa", "discord_channel_id": channel,
            "created": lst(), "concluded": lst(), "overdue": lst(),
            "open_without_assignee": 0, "open_without_due": 0}
    base.update(over)
    return base


class PeriodTests(unittest.TestCase):
    def test_day_is_previous_day(self):
        self.assertEqual(r.movement_period("dia", date(2026, 12, 2)), (date(2026, 12, 1), date(2026, 12, 1)))

    def test_week_is_previous_monday_to_sunday(self):
        monday = date(2026, 12, 7)
        self.assertEqual(r.movement_period("semana", monday), (date(2026, 11, 30), date(2026, 12, 6)))
        # Rodando outro dia da semana, continua sendo a semana anterior
        self.assertEqual(r.movement_period("semana", date(2026, 12, 9)), (date(2026, 11, 30), date(2026, 12, 6)))


class ContentTests(unittest.TestCase):
    def test_daily_needs_created_or_concluded(self):
        self.assertFalse(r.movement_has_content(project(overdue=lst(item("x")), open_without_due=3), "dia"))
        self.assertTrue(r.movement_has_content(project(created=lst(item("x"))), "dia"))
        self.assertTrue(r.movement_has_content(project(concluded=lst(item("x"))), "dia"))

    def test_weekly_posts_with_any_item(self):
        self.assertFalse(r.movement_has_content(project(), "semana"))
        self.assertTrue(r.movement_has_content(project(overdue=lst(item("x"))), "semana"))
        self.assertTrue(r.movement_has_content(project(open_without_assignee=1), "semana"))


class MessageTests(unittest.TestCase):
    def test_daily_format(self):
        p = project(concluded=lst(item("Ata do comitê", "Iago")),
                    created=lst(item("Relatório", None, None)),
                    overdue=lst(item("POP de compras", "Ana", "2026-11-28")),
                    open_without_assignee=2, open_without_due=5)
        text = r.movement_message(p, "dia", date(2026, 12, 1), date(2026, 12, 1))
        self.assertEqual(text.splitlines(), [
            "**Movimento do projeto** · Mapeamento - Cliente Alfa · 01/12/2026",
            "**Concluídas (1)**",
            "- Ata do comitê · Iago",
            "**Criadas (1)**",
            "- Relatório · sem responsável",
            "**Atrasadas (1)**",
            "- POP de compras · prazo 28/11 · Ana",
            "Abertas sem responsável: 2 · sem prazo: 5",
            "<https://prisma.ambienteconsulta.com.br/projeto/?id=p1>",
        ])

    def test_weekly_header_and_no_counts_line_when_zero(self):
        p = project(created=lst(item("A")))
        text = r.movement_message(p, "semana", date(2026, 11, 30), date(2026, 12, 6))
        self.assertTrue(text.startswith("**Movimento da semana** · Mapeamento - Cliente Alfa · 30/11 a 06/12"))
        self.assertNotIn("sem responsável:", text)
        self.assertIn("- A · Ana · prazo 05/12", text)

    def test_and_more_counts_items_beyond_the_list(self):
        items = [item(f"T{i}") for i in range(15)]
        p = project(overdue=lst(*items, total=22))
        text = r.movement_message(p, "semana", date(2026, 11, 30), date(2026, 12, 6))
        self.assertIn("**Atrasadas (22)**", text)
        self.assertEqual(sum(1 for line in text.splitlines() if line.startswith("- T")), r.MOVE_MAX_LINES)
        self.assertIn("- e mais 12", text)

    def test_long_titles_shrink_lists_to_fit(self):
        items = [item("x" * 180 + str(i)) for i in range(15)]
        p = project(created=lst(*items), concluded=lst(*items), overdue=lst(*items))
        text = r.movement_message(p, "semana", date(2026, 11, 30), date(2026, 12, 6))
        self.assertLessEqual(len(text), r.MAX_POST_CHARS)
        self.assertIn("e mais", text)
        self.assertTrue(text.endswith("?id=p1>"))


class RunTests(unittest.TestCase):
    DATA = [
        project("p1", "111", created=lst(item("Nova"))),
        project("p2", "222", overdue=lst(item("Velha", due="2026-11-01"))),  # só atraso: diária pula
        project("p3", "999", created=lst(item("Ignorada"))),  # canal ignorado
    ]

    def _run(self, kind, **kw):
        gw = mock.Mock(return_value={"ok": True, "data": self.DATA})
        with mock.patch.object(r, "gateway", gw), \
             mock.patch.object(r, "discord") as dc, \
             mock.patch.object(r, "notify") as nt, \
             mock.patch.dict(r.os.environ, {"ROUTINE_IGNORE_CHANNELS": "999"}):
            code = r.run_movement(kind, date(2026, 12, 2), False, **kw)
        return code, gw, dc, nt

    def test_daily_posts_only_projects_with_movement(self):
        code, gw, dc, nt = self._run("dia")
        self.assertEqual(code, 0)
        gw.assert_called_once_with("routine_project_movement", {"from": "2026-12-01", "to": "2026-12-01"})
        self.assertEqual([c.args[1] for c in dc.call_args_list], ["/channels/111/messages"])
        body = dc.call_args.args[2]
        self.assertEqual(body["allowed_mentions"], {"parse": []})
        self.assertIn("Projetos postados: 1; sem movimento: 1; canais ignorados: 1.", nt.call_args.args[0][1])

    def test_weekly_posts_overdue_only_project(self):
        _, gw, dc, _ = self._run("semana")
        gw.assert_called_once_with("routine_project_movement", {"from": "2026-11-23", "to": "2026-11-29"})
        self.assertEqual([c.args[1] for c in dc.call_args_list], ["/channels/111/messages", "/channels/222/messages"])

    def test_only_project(self):
        _, _, dc, _ = self._run("semana", only_project="p2")
        self.assertEqual([c.args[1] for c in dc.call_args_list], ["/channels/222/messages"])

    def test_post_failure_is_reported(self):
        gw = mock.Mock(return_value={"ok": True, "data": self.DATA[:1]})
        with mock.patch.object(r, "gateway", gw), \
             mock.patch.object(r, "discord", side_effect=r.RoutineError("discord_403")), \
             mock.patch.object(r, "notify") as nt:
            code = r.run_movement("dia", date(2026, 12, 2), False)
        self.assertEqual(code, 1)
        self.assertTrue(any("discord_403" in line for line in nt.call_args.args[0]))


if __name__ == "__main__":
    unittest.main()
