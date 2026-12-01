// Lista da próxima semana (P19): validação do período e montagem das tarefas por pessoa com Discord vinculado.
// Funções puras (sem banco), testadas em week.test.ts com `deno test`.
import { embeddedName, projectLabel } from "./labels.ts";
import { isIsoDate } from "./usage.ts";

export const WEEK_MAX_DAYS = 14;
const DISCORD_ID_RE = /^\d{5,25}$/;

export class WeekError extends Error {}

export type WeekPerson = { id: string; name: string };
export type WeekTaskRow = {
  title: string;
  due_date: string;
  status: string;
  assignee_id: string | null;
  projects: unknown; // embed projects(name, clients(name))
};
export type WeekTask = { title: string; due_date: string; status: string; project_label: string };
export type WeekEntry = { discord_user_id: string; name: string; tasks: WeekTask[] };

// Período fechado [from, to], datas AAAA-MM-DD válidas, até 14 dias.
export function parseWeekRange(from: unknown, to: unknown): { from: string; to: string } {
  if (typeof from !== "string" || typeof to !== "string" || !isIsoDate(from) || !isIsoDate(to)) {
    throw new WeekError("from e to devem estar no formato AAAA-MM-DD.");
  }
  const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
  if (days < 0 || days >= WEEK_MAX_DAYS) throw new WeekError(`O período deve ter de 1 a ${WEEK_MAX_DAYS} dias.`);
  return { from, to };
}

// Id do Discord de uma identidade do Auth (no JSON do GoTrue, `id` é o provider_id).
export function discordIdOf(identities: unknown): string | null {
  if (!Array.isArray(identities)) return null;
  for (const i of identities) {
    if (!i || typeof i !== "object") continue;
    const r = i as Record<string, unknown>;
    if (r.provider !== "discord") continue;
    const data = (r.identity_data ?? {}) as Record<string, unknown>;
    for (const v of [r.id, data.provider_id, data.sub]) {
      if (typeof v === "string" && DISCORD_ID_RE.test(v)) return v;
    }
  }
  return null;
}

// Cada pessoa com Discord recebe as próprias tarefas, por prazo e título; sem tarefas, lista vazia.
export function groupWeekTasks(
  people: WeekPerson[],
  discordOf: Map<string, string>,
  rows: WeekTaskRow[],
): { people: WeekEntry[]; without_discord: number } {
  const byAssignee = new Map<string, WeekTask[]>();
  for (const r of rows) {
    if (!r.assignee_id) continue;
    const p = (Array.isArray(r.projects) ? r.projects[0] : r.projects) as Record<string, unknown> | null;
    const name = typeof p?.name === "string" ? p.name : "";
    const list = byAssignee.get(r.assignee_id) ?? [];
    list.push({ title: r.title, due_date: r.due_date, status: r.status, project_label: projectLabel(name, embeddedName(p?.clients)) });
    byAssignee.set(r.assignee_id, list);
  }
  const entries: WeekEntry[] = [];
  let without = 0;
  for (const person of [...people].sort((a, b) => a.name.localeCompare(b.name, "pt-BR"))) {
    const discord = discordOf.get(person.id);
    if (!discord) {
      without++;
      continue;
    }
    const tasks = (byAssignee.get(person.id) ?? []).sort(
      (a, b) => a.due_date.localeCompare(b.due_date) || a.title.localeCompare(b.title, "pt-BR"),
    );
    entries.push({ discord_user_id: discord, name: person.name, tasks });
  }
  return { people: entries, without_discord: without };
}
