import { describe, expect, it } from "vitest";
import { checkNewPassword, MIN_PASSWORD, passwordErrorMessage } from "./password";

const ok = "a".repeat(MIN_PASSWORD);

describe("checkNewPassword", () => {
  it("aceita senha válida sem senha atual (redefinição)", () => {
    expect(checkNewPassword(ok, ok)).toBeNull();
  });
  it("recusa senha curta e confirmação diferente", () => {
    expect(checkNewPassword("curta", "curta")).toMatch(/ao menos/);
    expect(checkNewPassword(ok, ok + "x")).toBe("As senhas não conferem.");
  });
  it("na troca, exige a senha atual e uma nova diferente", () => {
    expect(checkNewPassword(ok, ok, "")).toBe("Informe a senha atual.");
    expect(checkNewPassword(ok, ok, ok)).toBe("Escolha uma senha diferente da atual.");
    expect(checkNewPassword(ok, ok, "outra-senha-atual")).toBeNull();
  });
});

describe("passwordErrorMessage", () => {
  it("traduz os códigos conhecidos", () => {
    expect(passwordErrorMessage({ code: "same_password" })).toBe("Escolha uma senha diferente da atual.");
    expect(passwordErrorMessage({ code: "current_password_mismatch" })).toBe("Senha atual incorreta.");
    expect(passwordErrorMessage({ code: "invalid_credentials" })).toBe("Senha atual incorreta.");
    expect(passwordErrorMessage({ message: "Current password required" })).toBe("Senha atual incorreta.");
    expect(passwordErrorMessage({ code: "x" })).toBe("Não foi possível salvar a senha. Tente de novo.");
  });
});
