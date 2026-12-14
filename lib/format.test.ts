import { describe, expect, it } from "vitest";
import { parseTaskCode, projectLabel, taskCode } from "./format";

describe("projectLabel", () => {
  it("junta projeto e cliente", () => expect(projectLabel("Relatórios GLIC", "Ecovias")).toBe("Relatórios GLIC - Ecovias"));
  it("sem cliente fica só o projeto", () => {
    expect(projectLabel("Interno", null)).toBe("Interno");
    expect(projectLabel("Interno", "  ")).toBe("Interno");
  });
});

describe("código da tarefa", () => {
  it("exibe com #", () => expect(taskCode(252)).toBe("#252"));
  it("lê o código com ou sem #", () => {
    expect(parseTaskCode("#252")).toBe(252);
    expect(parseTaskCode(" 252 ")).toBe(252);
    expect(parseTaskCode("# 12")).toBe(12);
  });
  it("texto que não é só código fica de fora", () => {
    expect(parseTaskCode("relatório 252")).toBeNull();
    expect(parseTaskCode("#")).toBeNull();
    expect(parseTaskCode("25a")).toBeNull();
    expect(parseTaskCode("")).toBeNull();
  });
});
