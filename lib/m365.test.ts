import { describe, expect, it } from "vitest";
import { m365ErrorMessage, microsoftReturnError, parseM365Return } from "./m365";

describe("parseM365Return", () => {
  it("lê code e state do retorno", () => {
    expect(parseM365Return(new URLSearchParams("code=abc&state=xyz&session_state=1"))).toEqual({
      kind: "code",
      code: "abc",
      state: "xyz",
    });
  });
  it("erro da Microsoft tem prioridade sobre o code", () => {
    const r = parseM365Return(new URLSearchParams("error=access_denied&code=abc&state=xyz"));
    expect(r).toEqual({ kind: "error", message: "Conexão cancelada na Microsoft." });
  });
  it("sem code ou sem state não faz nada", () => {
    expect(parseM365Return(new URLSearchParams("code=abc"))).toEqual({ kind: "none" });
    expect(parseM365Return(new URLSearchParams(""))).toEqual({ kind: "none" });
  });
});

describe("microsoftReturnError", () => {
  it("separa cancelamento, falta de aprovação do admin e outro locatário", () => {
    expect(microsoftReturnError("access_denied", "AADSTS65004: User declined to consent")).toBe("Conexão cancelada na Microsoft.");
    expect(microsoftReturnError("access_denied", "AADSTS90094: The grant requires admin permission.")).toMatch(/administrador/);
    expect(microsoftReturnError("invalid_request", "AADSTS65001: The user or administrator has not consented")).toMatch(/administrador/);
    expect(microsoftReturnError("invalid_request", "AADSTS50020: User account from identity provider does not exist in tenant")).toMatch(
      /Ambiente Consultoria/,
    );
    expect(microsoftReturnError("server_error", null)).toBe("Não foi possível conectar a conta Microsoft. Tente de novo.");
  });
});

describe("m365ErrorMessage", () => {
  it("usa o texto do código conhecido e, sem ele, o da função", () => {
    expect(m365ErrorMessage({ code: "m365_guest", error: "x" })).toMatch(/convidado/);
    expect(m365ErrorMessage({ code: "state_mismatch" })).toMatch(/outro usuário/);
    expect(m365ErrorMessage({ code: "novo", error: "Mensagem da função." })).toBe("Mensagem da função.");
    expect(m365ErrorMessage(null)).toBe("Não foi possível conectar a conta Microsoft. Tente de novo.");
  });
});
