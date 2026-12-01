// Testes de week.ts (P19). Rodar a partir da raiz do repositório:
//   deno test supabase/functions/ai-gateway/week.test.ts
// Não é importado pelo index.ts, então não vai no deploy da função.
import { discordIdOf, groupWeekTasks, parseWeekRange, WeekError } from "./week.ts";

function eq(actual: unknown, expected: unknown, label: string) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${label}: esperava ${e}, veio ${a}`);
}

function throwsWeek(fn: () => unknown, label: string) {
  try {
    fn();
  } catch (e) {
    if (e instanceof WeekError) return;
    throw e;
  }
  throw new Error(`${label}: deveria recusar`);
}

Deno.test("parseWeekRange aceita a semana e recusa período inválido", () => {
  eq(parseWeekRange("2026-12-07", "2026-12-13"), { from: "2026-12-07", to: "2026-12-13" }, "semana");
  throwsWeek(() => parseWeekRange("2026-12-13", "2026-12-07"), "invertido");
  throwsWeek(() => parseWeekRange("2026-12-01", "2026-12-20"), "longo demais");
  throwsWeek(() => parseWeekRange("2026-02-30", "2026-03-01"), "data inexistente");
  throwsWeek(() => parseWeekRange(undefined, "2026-12-13"), "ausente");
});

Deno.test("discordIdOf lê o provider_id da identidade discord", () => {
  eq(discordIdOf([{ provider: "email", id: "x" }, { provider: "discord", id: "585185736022687764" }]), "585185736022687764", "id");
  eq(discordIdOf([{ provider: "discord", id: "uuid-qualquer", identity_data: { sub: "1570233296648937472" } }]), "1570233296648937472", "sub");
  eq(discordIdOf([{ provider: "email", id: "a@b.c" }]), null, "sem discord");
  eq(discordIdOf(undefined), null, "sem identidades");
});

Deno.test("groupWeekTasks agrupa por pessoa com Discord e conta quem não tem", () => {
  const people = [
    { id: "u2", name: "Bruno" },
    { id: "u1", name: "Ana" },
    { id: "u3", name: "Carla" },
  ];
  const discordOf = new Map([["u1", "111111"], ["u2", "222222"]]);
  const rows = [
    { title: "Relatório", due_date: "2026-12-09", status: "doing", assignee_id: "u1", projects: { name: "Mapeamento", clients: { name: "Cliente Alfa" } } },
    { title: "Ata", due_date: "2026-12-08", status: "todo", assignee_id: "u1", projects: [{ name: "Interno", clients: null }] },
    { title: "De quem não tem Discord", due_date: "2026-12-08", status: "todo", assignee_id: "u3", projects: { name: "X", clients: null } },
  ];
  eq(groupWeekTasks(people, discordOf, rows), {
    people: [
      {
        discord_user_id: "111111",
        name: "Ana",
        tasks: [
          { title: "Ata", due_date: "2026-12-08", status: "todo", project_label: "Interno" },
          { title: "Relatório", due_date: "2026-12-09", status: "doing", project_label: "Mapeamento - Cliente Alfa" },
        ],
      },
      { discord_user_id: "222222", name: "Bruno", tasks: [] },
    ],
    without_discord: 1,
  }, "agrupamento");
});
