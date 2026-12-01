import { describe, expect, it } from "vitest";
import { checklistLines, frequencyText, occurrence, routineDue, upcoming } from "./routines";

// Mesmos casos de supabase/verify/20261201_task_routines.sql (2030: 01/01 terça, 10/03 domingo, 10/04 quarta).
describe("occurrence", () => {
  it("mensal dia 31 sem deriva", () => {
    expect([1, 2, 3].map((k) => occurrence("2030-01-31", "monthly", false, k))).toEqual(["2030-02-28", "2030-03-31", "2030-04-30"]);
  });
  it("último dia do mês", () => {
    expect([1, 2].map((k) => occurrence("2030-02-28", "monthly", true, k))).toEqual(["2030-03-31", "2030-04-30"]);
    expect(occurrence("2027-12-31", "monthly", true, 2)).toBe("2028-02-29");
  });
  it("demais frequências", () => {
    expect(occurrence("2030-01-15", "quarterly", false, 2)).toBe("2030-07-15");
    expect(occurrence("2030-01-15", "yearly", false, 1)).toBe("2031-01-15");
    expect(occurrence("2030-01-15", "semiannual", false, 1)).toBe("2030-07-15");
    expect(occurrence("2030-01-15", "bimonthly", false, 1)).toBe("2030-03-15");
    expect(occurrence("2030-11-15", "quarterly", false, 1)).toBe("2031-02-15");
    expect(occurrence("2030-01-07", "weekly", false, 2)).toBe("2030-01-21");
    expect(occurrence("2030-01-07", "biweekly", false, 2)).toBe("2030-02-04");
  });
});

describe("routineDue", () => {
  it("sábado e domingo antecipam para sexta", () => {
    expect(routineDue("2030-02-02")).toBe("2030-02-01");
    expect(routineDue("2030-02-03")).toBe("2030-02-01");
    expect(routineDue("2030-02-04")).toBe("2030-02-04");
  });
});

describe("upcoming", () => {
  const glic = { frequency: "monthly" as const, anchor_date: "2030-03-10", last_day_of_month: false, lead_days: 7, end_date: null };
  it("prazo ajustado e dia de criação", () => {
    expect(upcoming(glic, "2030-02-28", 2)).toEqual([
      { due: "2030-03-08", createOn: "2030-03-01" },
      { due: "2030-04-10", createOn: "2030-04-03" },
    ]);
  });
  it("pula o que já foi gerado e o que venceu", () => {
    expect(upcoming({ ...glic, generated_until: "2030-03-10" }, "2030-03-02", 1)[0].due).toBe("2030-04-10");
    expect(upcoming({ ...glic, frequency: "weekly", anchor_date: "2030-01-07", lead_days: 2 }, "2030-03-01", 1)[0].due).toBe("2030-03-04");
  });
  it("respeita o término", () => {
    expect(upcoming({ ...glic, anchor_date: "2030-01-15", end_date: "2030-02-15" }, "2030-01-01", 5)).toHaveLength(2);
  });
  it("dentro da janela, nasce hoje", () => {
    expect(upcoming(glic, "2030-03-05", 1)[0]).toEqual({ due: "2030-03-08", createOn: "2030-03-05" });
  });
});

describe("textos", () => {
  it("frequência por extenso", () => {
    expect(frequencyText("weekly", "2030-01-07", false)).toBe("Toda segunda-feira");
    expect(frequencyText("weekly", "2030-01-05", false)).toBe("Todo sábado");
    expect(frequencyText("monthly", "2030-03-10", false)).toBe("Todo mês, dia 10");
    expect(frequencyText("quarterly", "2030-03-31", true)).toBe("A cada 3 meses, último dia");
    expect(frequencyText("yearly", "2030-03-10", false)).toBe("Todo ano, 10/03");
  });
  it("checklist por linha", () => expect(checklistLines(" a \n\n b\n")).toEqual(["a", "b"]));
});
