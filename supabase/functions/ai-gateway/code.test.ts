// Testes de code.ts (P50). Rodar a partir da raiz do repositório:
//   deno test supabase/functions/ai-gateway/code.test.ts
// Não é importado pelo index.ts, então não vai no deploy da função.
import { codedRef, parseTaskCode, taskCode } from "./code.ts";

function eq(actual: unknown, expected: unknown, label: string) {
  if (actual !== expected) throw new Error(`${label}: esperava ${expected}, veio ${actual}`);
}

Deno.test("parseTaskCode aceita número, texto e #", () => {
  eq(parseTaskCode(252), 252, "número");
  eq(parseTaskCode("252"), 252, "texto");
  eq(parseTaskCode("#252"), 252, "com #");
  eq(parseTaskCode(" # 12 "), 12, "com espaços");
});

Deno.test("parseTaskCode recusa o que não é código", () => {
  for (const v of [0, -3, 2.5, "0", "#", "", "25a", "tarefa 252", null, undefined, true, {}]) {
    eq(parseTaskCode(v), null, JSON.stringify(v) ?? String(v));
  }
});

Deno.test("taskCode e codedRef", () => {
  eq(taskCode(252), "#252", "código");
  eq(taskCode(null), "", "sem código");
  eq(codedRef(252, "“Relatório”"), "#252 “Relatório”", "com código");
  eq(codedRef(undefined, "“Relatório”"), "“Relatório”", "sem código");
});
