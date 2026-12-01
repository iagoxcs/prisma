// Testes de movement.ts (P31). Rodar a partir da raiz do repositório:
//   deno test supabase/functions/ai-gateway/movement.test.ts
// Não é importado pelo index.ts, então não vai no deploy da função.
import { firstName, groupMovement, MOVEMENT_MAX_ITEMS, type MovementRow, periodBounds } from "./movement.ts";

function eq(actual: unknown, expected: unknown, label: string) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${label}: esperava ${e}, veio ${a}`);
}

const P = { project_id: "p1", label: "Projeto - Cliente", discord_channel_id: "123456789012345678" };
const DAY = { from: "2026-11-30", to: "2026-11-30" };
const TODAY = "2026-12-01";
const names = new Map([["u1", "Maria Clara Souza"], ["u2", "Iago"]]);

function row(over: Partial<MovementRow>): MovementRow {
  return {
    project_id: "p1",
    title: "Tarefa",
    status: "todo",
    due_date: "2026-12-10",
    created_at: "2026-11-01T12:00:00+00:00",
    concluded_at: null,
    assignee_id: "u1",
    client_owner: null,
    ...over,
  };
}

Deno.test("periodBounds usa o dia de Brasília", () => {
  eq(periodBounds("2026-11-24", "2026-11-30"), { start: "2026-11-24T00:00:00-03:00", end: "2026-12-01T00:00:00-03:00" }, "semana");
});

Deno.test("firstName", () => {
  eq(firstName("Maria Clara Souza"), "Maria", "nome composto");
  eq(firstName("  "), null, "vazio");
  eq(firstName(undefined), null, "ausente");
});

Deno.test("criadas e concluídas respeitam o período em BRT", () => {
  const rows = [
    // 30/11 01:00 UTC = 29/11 22:00 em Brasília: fora
    row({ title: "Antes", created_at: "2026-11-30T01:00:00+00:00" }),
    row({ title: "Dentro", created_at: "2026-11-30T12:00:00+00:00" }),
    // 01/12 02:59 UTC = 30/11 23:59 em Brasília: dentro
    row({ title: "Fim do dia", created_at: "2026-12-01T02:59:00+00:00" }),
    row({ title: "Feita", status: "done", concluded_at: "2026-11-30T15:00:00+00:00", assignee_id: "u2" }),
    row({ title: "Feita antes", status: "done", concluded_at: "2026-11-29T15:00:00+00:00" }),
    row({ title: "Cancelada", status: "cancelled", created_at: "2026-11-30T12:00:00+00:00" }),
  ];
  const [m] = groupMovement([P], rows, names, DAY, TODAY);
  eq(m.created.items.map((i) => i.title), ["Dentro", "Fim do dia"], "criadas");
  eq(m.concluded, { total: 1, items: [{ title: "Feita", assignee: "Iago", due_date: "2026-12-10", status: "done" }] }, "concluídas");
});

Deno.test("atrasadas, sem responsável e sem prazo contam só abertas", () => {
  const rows = [
    row({ title: "B", due_date: "2026-11-28" }),
    row({ title: "A", due_date: "2026-11-20", status: "doing", assignee_id: null, client_owner: "João (cliente)" }),
    row({ title: "Vence hoje", due_date: TODAY }),
    row({ title: "Feita atrasada", due_date: "2026-11-01", status: "done", concluded_at: "2026-11-02T12:00:00+00:00" }),
    row({ title: "Sem nada", due_date: null, assignee_id: null }),
    row({ title: "Cancelada", due_date: null, assignee_id: null, status: "cancelled" }),
  ];
  const [m] = groupMovement([P], rows, names, DAY, TODAY);
  eq(m.overdue.items.map((i) => [i.title, i.assignee]), [["A", "João (cliente)"], ["B", "Maria"]], "atrasadas");
  eq(m.open_without_assignee, 1, "sem responsável");
  eq(m.open_without_due, 1, "sem prazo");
});

Deno.test("lista limitada guarda o total", () => {
  const rows = Array.from({ length: MOVEMENT_MAX_ITEMS + 5 }, (_, i) => row({ title: `T${i}`, due_date: "2026-11-01" }));
  const [m] = groupMovement([P], rows, names, DAY, TODAY);
  eq([m.overdue.total, m.overdue.items.length], [MOVEMENT_MAX_ITEMS + 5, MOVEMENT_MAX_ITEMS], "limite");
});

Deno.test("projeto sem tarefas volta zerado e outros projetos não se misturam", () => {
  const p2 = { ...P, project_id: "p2", label: "Outro" };
  const res = groupMovement([P, p2], [row({ project_id: "p2", due_date: "2026-11-01" })], names, DAY, TODAY);
  eq([res[0].overdue.total, res[1].overdue.total], [0, 1], "separação");
  eq(res[0].created, { total: 0, items: [] }, "vazio");
});
