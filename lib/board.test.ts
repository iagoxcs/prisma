import { describe, expect, it } from "vitest";
import { columnOrder } from "./board";

describe("columnOrder", () => {
  const items = [
    { id: "a", position: 1, concluded_at: "2026-12-01T10:00:00-03:00" },
    { id: "b", position: 2, concluded_at: "2026-12-03T09:00:00-03:00" },
    { id: "c", position: 3, concluded_at: null },
    { id: "d", position: 0, concluded_at: "2026-12-02T18:30:00-03:00" },
    { id: "e", position: -1 },
  ];

  it("ordena Concluído da conclusão mais recente para a mais antiga, sem data no fim", () => {
    expect(columnOrder(items, "done")).toEqual(["b", "d", "a", "e", "c"]);
  });

  it("mantém a ordem manual nas outras colunas", () => {
    expect(columnOrder(items, "doing")).toEqual(["e", "d", "a", "b", "c"]);
  });

  it("compara instantes, não texto, com fusos diferentes", () => {
    const tz = [
      { id: "x", position: 1, concluded_at: "2026-12-03T12:00:00Z" },
      { id: "y", position: 2, concluded_at: "2026-12-03T10:00:00-03:00" },
    ];
    expect(columnOrder(tz, "done")).toEqual(["y", "x"]);
  });
});
