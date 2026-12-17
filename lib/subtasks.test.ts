import { describe, expect, it } from "vitest";
import { childrenByParent, isRoot, nestRows, subtaskProgress } from "./subtasks";

const t = (id: string, parent_id: string | null, position: number, status = "todo") => ({ id, parent_id, position, status });

describe("isRoot", () => {
  const ids = new Set(["m", "f"]);
  it("é raiz sem mãe ou com a mãe fora da lista", () => {
    expect(isRoot(t("m", null, 1), ids)).toBe(true);
    expect(isRoot(t("f", "m", 1), ids)).toBe(false);
    expect(isRoot(t("x", "escondida", 1), ids)).toBe(true);
  });
});

describe("childrenByParent", () => {
  it("agrupa as subtarefas por mãe, na ordem manual, e ignora mãe ausente", () => {
    const map = childrenByParent([t("m", null, 1), t("b", "m", 3), t("a", "m", 2), t("x", "fora", 1)]);
    expect(map.get("m")?.map((c) => c.id)).toEqual(["a", "b"]);
    expect(map.has("fora")).toBe(false);
  });
});

describe("subtaskProgress", () => {
  it("conta as feitas e deixa as canceladas fora do total", () => {
    expect(subtaskProgress([{ status: "done" }, { status: "doing" }, { status: "cancelled" }, { status: "done" }])).toEqual({ done: 2, total: 3 });
    expect(subtaskProgress([])).toEqual({ done: 0, total: 0 });
  });
});

describe("nestRows", () => {
  const all = [t("m1", null, 1), t("m2", null, 2), t("f1", "m1", 3), t("f2", "m1", 4), t("f3", "m2", 5)];
  const ids = new Set(all.map((x) => x.id));

  it("coloca as subtarefas logo abaixo da mãe, na ordem recebida", () => {
    const sorted = [all[3], all[1], all[0], all[4], all[2]]; // f2, m2, m1, f3, f1
    const groups = nestRows(sorted, ids);
    expect(groups.map((g) => [g.head.id, g.children.map((c) => c.id)])).toEqual([
      ["m2", ["f3"]],
      ["m1", ["f2", "f1"]],
    ]);
    expect(groups.every((g) => !g.detached)).toBe(true);
  });

  it("subtarefa cuja mãe ficou fora do filtro vira grupo próprio, marcada", () => {
    const groups = nestRows([all[0], all[4]], ids); // m1 e f3 (a mãe m2 ficou de fora)
    expect(groups.map((g) => [g.head.id, g.detached])).toEqual([
      ["m1", false],
      ["f3", true],
    ]);
  });

  it("subtarefa com a mãe escondida pela RLS aparece como raiz, sem marca", () => {
    const groups = nestRows([t("x", "escondida", 1)], new Set(["x"]));
    expect(groups[0].detached).toBe(false);
  });
});
