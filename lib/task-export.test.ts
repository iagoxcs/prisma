import { describe, expect, it } from "vitest";
import { buildPreview } from "@/lib/task-csv";
import { tasksToCsv, tasksToMarkdown, tasksToSheet } from "@/lib/task-export";
import type { Task } from "@/types/domain";

const task: Task = {
  id: "00000000-0000-0000-0000-0000000000d1",
  code: 252,
  project_id: "00000000-0000-0000-0000-0000000000b1",
  category_id: null,
  title: "Relatório mensal",
  description: null,
  status: "todo",
  assignee_id: null,
  client_owner: null,
  start_date: null,
  due_date: "2026-12-20",
  position: 1,
};
const ctx = { tasks: [task], categories: [], people: [], checklists: new Map(), concluded: new Map() };

describe("código da tarefa na exportação (P50)", () => {
  it("CSV abre com a coluna Código e reimporta sem aviso de coluna desconhecida", () => {
    const csv = tasksToCsv(ctx);
    const [header, line] = csv.replace("﻿", "").split("\r\n");
    expect(header.split(";")[0]).toBe("Código");
    expect(line.split(";").slice(0, 2)).toEqual(["252", "Relatório mensal"]);
    const preview = buildPreview(csv, [], []);
    expect(preview.unknownColumns).toEqual([]);
    expect(preview.tasks.map((t) => t.title)).toEqual(["Relatório mensal"]);
  });

  it("planilha guarda o código como número", () => {
    const sheet = tasksToSheet(ctx);
    expect(sheet.columns[0]).toBe("Código");
    expect(sheet.rows[0][0]).toBe(252);
  });

  it("documentos citam #252 antes do título", () => {
    expect(tasksToMarkdown(ctx, "Projeto")).toContain("### #252 Relatório mensal");
  });
});
