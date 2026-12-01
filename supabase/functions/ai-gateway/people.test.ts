// Testes de people.ts (search_users, onda 11). Rodar a partir da raiz do repositório:
//   deno test supabase/functions/ai-gateway/people.test.ts
// Não é importado pelo index.ts, então não vai no deploy da função.
import { matchPeople, normalizeName, PEOPLE_MAX } from "./people.ts";

function eq(actual: unknown, expected: unknown, label: string) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${label}: esperava ${e}, veio ${a}`);
}

const ROWS = [
  { id: "1", name: "João Pedro Silva", job_title: "Consultor" },
  { id: "2", name: "Ana Souza", job_title: null },
  { id: "3", name: "Mariana Ana Lima" },
  { id: "4", name: "Joana Prado" },
];
const ids = (q: string) => matchPeople(ROWS, q).map((p) => p.id);

Deno.test("normalizeName tira acento, caixa e espaços extras", () => {
  eq(normalizeName("  João   PEDRO "), "joao pedro", "nome");
  eq(normalizeName("Conceição"), "conceicao", "cedilha e til");
});

Deno.test("matchPeople casa sem acento e por começo de palavra", () => {
  eq(ids("joao"), ["1"], "primeiro nome sem acento");
  eq(ids("SILVA"), ["1"], "sobrenome");
  eq(ids("jo pe"), ["1"], "começos de palavras");
});

Deno.test("matchPeople põe o nome igual e o começo de palavra antes do trecho", () => {
  eq(ids("ana"), ["2", "3", "4"], "Ana Souza e Mariana Ana Lima (palavra) antes de Joana (trecho)");
  eq(ids("ana souza"), ["2"], "nome completo");
  eq(ids("oana"), ["4"], "trecho no meio");
});

Deno.test("matchPeople devolve id, nome e cargo, sem casar busca vazia", () => {
  eq(matchPeople(ROWS, "ana souza"), [{ id: "2", name: "Ana Souza", job_title: null }], "campos");
  eq(matchPeople(ROWS, "   "), [], "vazia");
  eq(matchPeople(ROWS, "zé"), [], "ninguém");
});

Deno.test("matchPeople limita a PEOPLE_MAX", () => {
  const many = Array.from({ length: 15 }, (_, i) => ({ id: String(i), name: `Pessoa ${String(i).padStart(2, "0")}` }));
  eq(matchPeople(many, "pessoa").length, PEOPLE_MAX, "limite");
});
