// Testes de archive.ts (E6). Rodar a partir da raiz do repositório:
//   deno test supabase/functions/ai-gateway/archive.test.ts
// Não é importado pelo index.ts, então não vai no deploy da função.
import { ARCHIVED_DB_MSG, isArchivedError, isArchivedRow } from "./archive.ts";

function eq(actual: unknown, expected: unknown, label: string) {
  if (actual !== expected) throw new Error(`${label}: esperava ${expected}, veio ${actual}`);
}

Deno.test("isArchivedError reconhece só o bloqueio de arquivado", () => {
  eq(isArchivedError({ code: "42501", message: ARCHIVED_DB_MSG }), true, "trigger");
  eq(isArchivedError({ code: "42501", message: "new row violates row-level security policy" }), false, "RLS comum");
  eq(isArchivedError({ code: "23514", message: ARCHIVED_DB_MSG }), false, "outro código");
  eq(isArchivedError(null), false, "nulo");
});

Deno.test("isArchivedRow lê o projeto direto ou do embed", () => {
  eq(isArchivedRow({ name: "P", archived_at: "2026-12-04T19:00:00Z" }), true, "objeto arquivado");
  eq(isArchivedRow({ name: "P", archived_at: null }), false, "objeto ativo");
  eq(isArchivedRow([{ archived_at: "2026-12-04T19:00:00Z" }]), true, "lista");
  eq(isArchivedRow(null), false, "nulo");
});
