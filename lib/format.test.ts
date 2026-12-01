import { describe, expect, it } from "vitest";
import { projectLabel } from "./format";

describe("projectLabel", () => {
  it("junta projeto e cliente", () => expect(projectLabel("Relatórios GLIC", "Ecovias")).toBe("Relatórios GLIC - Ecovias"));
  it("sem cliente fica só o projeto", () => {
    expect(projectLabel("Interno", null)).toBe("Interno");
    expect(projectLabel("Interno", "  ")).toBe("Interno");
  });
});
