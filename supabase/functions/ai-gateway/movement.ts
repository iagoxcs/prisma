// Movimento do projeto no canal do Discord (P31): o que foi criado e concluído no período, o que está atrasado
// e quantas tarefas abertas estão sem responsável ou sem prazo, por projeto com canal mapeado.
// Funções puras (sem banco), testadas em movement.test.ts com `deno test`.
import { addDays } from "./usage.ts";

export const MOVEMENT_MAX_ITEMS = 15;
const OPEN = new Set(["todo", "doing"]);

export type MovementProject = { project_id: string; label: string; discord_channel_id: string };
export type MovementRow = {
  project_id: string;
  title: string;
  status: string;
  due_date: string | null;
  created_at: string;
  concluded_at: string | null;
  assignee_id: string | null;
  client_owner: string | null;
};
export type MovementItem = { title: string; assignee: string | null; due_date: string | null; status: string };
export type MovementList = { total: number; items: MovementItem[] };
export type MovementEntry = MovementProject & {
  created: MovementList;
  concluded: MovementList;
  overdue: MovementList;
  open_without_assignee: number;
  open_without_due: number;
};

// Período [from, to] em dias de Brasília → instantes [start, end). Brasil sem horário de verão desde 2019.
export function periodBounds(from: string, to: string): { start: string; end: string } {
  return { start: `${from}T00:00:00-03:00`, end: `${addDays(to, 1)}T00:00:00-03:00` };
}

export function firstName(name: string | null | undefined): string | null {
  const n = (name ?? "").trim().split(/\s+/)[0];
  return n ? n : null;
}

function within(ts: string | null, start: number, end: number): boolean {
  if (!ts) return false;
  const t = Date.parse(ts);
  return !Number.isNaN(t) && t >= start && t < end;
}

function list(rows: { key: string; item: MovementItem }[]): MovementList {
  const sorted = [...rows].sort((a, b) => a.key.localeCompare(b.key) || a.item.title.localeCompare(b.item.title, "pt-BR"));
  return { total: sorted.length, items: sorted.slice(0, MOVEMENT_MAX_ITEMS).map((r) => r.item) };
}

// Canceladas ficam fora de tudo (decisão de 19/11). Responsável: primeiro nome do perfil ou o responsável do
// cliente (client_owner); "sem responsável" é tarefa aberta sem nenhum dos dois.
export function groupMovement(
  projects: MovementProject[],
  rows: MovementRow[],
  names: Map<string, string>,
  period: { from: string; to: string },
  today: string,
): MovementEntry[] {
  const { start, end } = periodBounds(period.from, period.to);
  const s = Date.parse(start);
  const e = Date.parse(end);
  const byProject = new Map<string, MovementRow[]>();
  for (const r of rows) {
    const l = byProject.get(r.project_id) ?? [];
    l.push(r);
    byProject.set(r.project_id, l);
  }
  return projects.map((p) => {
    const created: { key: string; item: MovementItem }[] = [];
    const concluded: { key: string; item: MovementItem }[] = [];
    const overdue: { key: string; item: MovementItem }[] = [];
    let noAssignee = 0;
    let noDue = 0;
    for (const r of byProject.get(p.project_id) ?? []) {
      if (r.status === "cancelled") continue;
      const owner = (r.client_owner ?? "").trim();
      const assignee = (r.assignee_id ? firstName(names.get(r.assignee_id)) : null) ?? (owner || null);
      const item: MovementItem = { title: r.title, assignee, due_date: r.due_date, status: r.status };
      if (within(r.created_at, s, e)) created.push({ key: r.created_at, item });
      if (r.status === "done" && within(r.concluded_at, s, e)) concluded.push({ key: r.concluded_at!, item });
      if (OPEN.has(r.status)) {
        if (r.due_date && r.due_date < today) overdue.push({ key: r.due_date, item });
        if (!r.assignee_id && !owner) noAssignee++;
        if (!r.due_date) noDue++;
      }
    }
    return {
      ...p,
      created: list(created),
      concluded: list(concluded),
      overdue: list(overdue),
      open_without_assignee: noAssignee,
      open_without_due: noDue,
    };
  });
}
