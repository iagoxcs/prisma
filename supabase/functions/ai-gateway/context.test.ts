// Testes de context.ts (P38). Rodar a partir da raiz do repositório:
//   deno test supabase/functions/ai-gateway/context.test.ts
// Não é importado pelo index.ts, então não vai no deploy da função.
import { ContextArgError, pageBody, parseInicio, parseKind } from "./context.ts";

function eq(actual: unknown, expected: unknown, label: string) {
  if (actual !== expected) throw new Error(`${label}: esperava ${expected}, veio ${actual}`);
}

function throws(fn: () => unknown, label: string) {
  try {
    fn();
  } catch (e) {
    if (e instanceof ContextArgError) return;
    throw e;
  }
  throw new Error(`${label}: deveria recusar`);
}

Deno.test("pageBody pagina do início ao fim", () => {
  const first = pageBody("abcdefghij", 0, 4);
  eq(first.body, "abcd", "1ª página");
  eq(first.caracteres, 10, "total");
  eq(first.proximo_inicio, 4, "próxima");
  const middle = pageBody("abcdefghij", 4, 4);
  eq(middle.body, "efgh", "meio");
  eq(middle.proximo_inicio, 8, "próxima do meio");
  const last = pageBody("abcdefghij", 8, 4);
  eq(last.body, "ij", "última");
  eq(last.proximo_inicio, null, "sem próxima");
});

Deno.test("pageBody com o texto inteiro numa página", () => {
  const all = pageBody("ata curta", 0);
  eq(all.body, "ata curta", "inteiro");
  eq(all.proximo_inicio, null, "sem próxima");
});

Deno.test("pageBody aceita inicio fora do texto e texto vazio", () => {
  const beyond = pageBody("abc", 50, 4);
  eq(beyond.body, "", "além do fim");
  eq(beyond.inicio, 3, "inicio ajustado");
  eq(beyond.proximo_inicio, null, "sem próxima");
  const negative = pageBody("abc", -5, 4);
  eq(negative.inicio, 0, "negativo vira 0");
  const empty = pageBody(null, 0);
  eq(empty.body, "", "nulo");
  eq(empty.caracteres, 0, "nulo sem caracteres");
});

Deno.test("pageBody não parte emoji na borda", () => {
  const text = "abc😀def"; // o emoji ocupa as posições 3 e 4
  const page = pageBody(text, 0, 4);
  eq(page.body, "abc", "para antes do emoji");
  eq(page.proximo_inicio, 3, "próxima no emoji");
  const next = pageBody(text, 3, 4);
  eq(next.body, "😀de", "emoji inteiro");
});

Deno.test("parseInicio aceita inteiro ou texto com dígitos", () => {
  eq(parseInicio(undefined), 0, "ausente");
  eq(parseInicio(""), 0, "vazio");
  eq(parseInicio(30000), 30000, "número");
  eq(parseInicio(" 30000 "), 30000, "texto");
  throws(() => parseInicio(-1), "negativo");
  throws(() => parseInicio(1.5), "fração");
  throws(() => parseInicio("dez"), "palavra");
});

Deno.test("parseKind aceita só ata, transcricao e anotacao", () => {
  eq(parseKind(undefined), undefined, "ausente");
  eq(parseKind("ata"), "ata", "ata");
  eq(parseKind(" Transcricao "), "transcricao", "maiúscula e espaço");
  throws(() => parseKind("reuniao"), "outro tipo");
  throws(() => parseKind(3), "número");
});
