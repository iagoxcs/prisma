// Testes de improvements.ts (P41b). Rodar a partir da raiz do repositório:
//   deno test supabase/functions/ai-gateway/improvements.test.ts
// Não é importado pelo index.ts, então não vai no deploy da função.
import {
  type CurrentRow,
  describeUpdate,
  ImprovementError,
  improvementCode,
  listView,
  messageLink,
  parseImprovementCode,
  parseListArgs,
  parseRoadmapItem,
  parseSaveArgs,
  parseSyncArgs,
  pendingCutoff,
  saveRows,
  updateChanges,
  validateUpdate,
} from "./improvements.ts";

function eq(actual: unknown, expected: unknown, label: string) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${label}: esperava ${e}, veio ${a}`);
}

function throws(fn: () => unknown, part: string, label: string) {
  try {
    fn();
  } catch (e) {
    if (!(e instanceof ImprovementError)) throw new Error(`${label}: erro inesperado ${e}`);
    if (!e.message.includes(part)) throw new Error(`${label}: mensagem "${e.message}" sem "${part}"`);
    return;
  }
  throw new Error(`${label}: não recusou`);
}

const TODAY = "2026-12-17";
const CH = "123456789012345678";
const MSG = "223456789012345678";

Deno.test("código: monta, normaliza e recusa", () => {
  eq(improvementCode("2026-12-16", 2), "M-20261216-2", "monta");
  eq(parseImprovementCode(" m-20261216-2 "), "M-20261216-2", "normaliza");
  for (const v of ["M-2026121-2", "M-20261216-0", "M-20261332-1", "M-20261216-123", "20261216-2", 7, null]) {
    eq(parseImprovementCode(v), null, String(v));
  }
});

Deno.test("item do roadmap: normaliza e recusa", () => {
  eq(parseRoadmapItem("p63"), "P63", "minúscula");
  eq(parseRoadmapItem(" P41A "), "P41a", "sufixo");
  eq(parseRoadmapItem("e6"), "E6", "E6");
  for (const v of ["P", "63", "P1234", "PXY1", "P63-a", 63]) eq(parseRoadmapItem(v), null, String(v));
});

Deno.test("link da mensagem", () => {
  eq(messageLink(CH, MSG), `https://discord.com/channels/@me/${CH}/${MSG}`, "com ids");
  eq(messageLink(null, MSG), null, "sem canal");
});

Deno.test("save: valida, numera e marca as importadas aprovadas", () => {
  const a = parseSaveArgs({
    day: "2026-12-16",
    channel_id: CH,
    items: [
      { title: " Erro mais claro ", category: "erro técnico", occurrences: 2, proposal: "Explicar o motivo.", evidence: "Erro genérico." },
      { title: "Ler anexo", category: "limitação", proposal: "Ler o anexo.", message_id: MSG, approved: true },
    ],
  }, TODAY);
  const rows = saveRows(a, "2026-12-17T12:00:00.000Z");
  eq(rows.map((r) => r.code), ["M-20261216-1", "M-20261216-2"], "códigos");
  eq(rows[0].title, "Erro mais claro", "trim");
  eq([rows[0].status, rows[0].approved_at, rows[0].discord_message_id], ["proposta", null, null], "nova");
  eq([rows[1].status, rows[1].approved_at, rows[1].discord_channel_id, rows[1].occurrences],
     ["aprovada", "2026-12-17T12:00:00.000Z", CH, 1], "importada com ✅");
  eq(rows[1].last_seen_on, "2026-12-16", "vista no dia");
});

Deno.test("save: recusas", () => {
  const ok = { title: "t", category: "c", proposal: "p" };
  throws(() => parseSaveArgs({ day: "2026-12-18", items: [ok] }, TODAY), "futuro", "dia no futuro");
  throws(() => parseSaveArgs({ day: "16/12/2026", items: [ok] }, TODAY), "AAAA-MM-DD", "formato do dia");
  throws(() => parseSaveArgs({ day: "2026-12-16", items: [] }, TODAY), "de 1 a 20", "vazio");
  throws(() => parseSaveArgs({ day: "2026-12-16", items: Array(21).fill(ok) }, TODAY), "de 1 a 20", "21 itens");
  throws(() => parseSaveArgs({ day: "2026-12-16", items: [{ ...ok, title: "x".repeat(121) }] }, TODAY), "120", "título longo");
  throws(() => parseSaveArgs({ day: "2026-12-16", items: [{ ...ok, proposal: "" }] }, TODAY), "proposal", "sem proposta");
  throws(() => parseSaveArgs({ day: "2026-12-16", items: [{ ...ok, occurrences: 0 }] }, TODAY), "occurrences", "zero");
  throws(() => parseSaveArgs({ day: "2026-12-16", items: [{ ...ok, message_id: MSG }] }, TODAY), "exige channel_id", "sem canal");
  throws(() => parseSaveArgs({ day: "2026-12-16", channel_id: "abc", items: [ok] }, TODAY), "channel_id", "canal inválido");
  throws(() => parseSaveArgs({ day: "2026-12-16", items: [{ ...ok, approved: "sim" }] }, TODAY), "approved", "approved texto");
});

Deno.test("sync: listas opcionais, ao menos uma", () => {
  const s = parseSyncArgs({
    posted: [{ code: "m-20261216-1", channel_id: CH, message_id: MSG }],
    approvals: [{ code: "M-20261216-2", approved: false }],
    repeats: [{ code: "M-20261210-3", occurrences: 2, day: "2026-12-16" }],
  }, TODAY);
  eq(s.posted[0].code, "M-20261216-1", "posted normalizado");
  eq(s.approvals, [{ code: "M-20261216-2", approved: false }], "approvals");
  eq(s.repeats, [{ code: "M-20261210-3", occurrences: 2, day: "2026-12-16" }], "repeats");
  throws(() => parseSyncArgs({}, TODAY), "posted, approvals ou repeats", "vazio");
  throws(() => parseSyncArgs({ approvals: [{ code: "M-20261216-2" }] }, TODAY), "approved", "sem approved");
  throws(() => parseSyncArgs({ repeats: [{ code: "M-20261216-2", occurrences: 1, day: "2026-12-18" }] }, TODAY), "futuro", "repetição no futuro");
  throws(() => parseSyncArgs({ posted: [{ code: "x", channel_id: CH, message_id: MSG }] }, TODAY), "code inválido", "código");
  throws(() => parseSyncArgs({ approvals: "M-1" }, TODAY), "lista", "não é lista");
});

Deno.test("corte das propostas que ainda sincronizam", () => {
  eq(pendingCutoff("2026-12-17"), "2026-11-17", "30 dias");
});

Deno.test("list: filtros", () => {
  eq(parseListArgs({}), { status: null, since: null, code: null }, "sem filtro");
  eq(parseListArgs({ status: "aprovada", since: "2026-12-01", code: "m-20261216-2" }),
     { status: "aprovada", since: "2026-12-01", code: "M-20261216-2" }, "com filtros");
  throws(() => parseListArgs({ status: "aprovadas" }), "status inválido", "status");
  throws(() => parseListArgs({ since: "01/12/2026" }), "since", "data");
});

Deno.test("listView: link e rótulo, sem os ids", () => {
  const v = listView({
    code: "M-20261216-1", day: "2026-12-16", title: "t", category: "c", proposal: "p", evidence: null, occurrences: 3,
    last_seen_on: "2026-12-17", status: "proposta", roadmap_item: null, status_note: null, approved_at: null,
    discord_channel_id: CH, discord_message_id: MSG,
  });
  eq([v.status_label, v.link], ["proposta (aguarda ✅)", `https://discord.com/channels/@me/${CH}/${MSG}`], "visão");
  eq("discord_message_id" in v, false, "sem ids");
});

Deno.test("update: valida o lote", () => {
  const p = validateUpdate({ items: [
    { code: "m-20261216-1", status: "no_roadmap", roadmap_item: "p63" },
    { code: "M-20261216-2", status_note: " Já coberta " },
    { code: "M-20261210-1", roadmap_item: null },
  ] });
  eq(p.items, [
    { code: "M-20261216-1", status: "no_roadmap", roadmap_item: "P63" },
    { code: "M-20261216-2", status_note: "Já coberta" },
    { code: "M-20261210-1", roadmap_item: null },
  ], "normalizado");
  eq(updateChanges(p.items[0]), { status: "no_roadmap", roadmap_item: "P63" }, "colunas");
  eq(updateChanges(p.items[2]), { roadmap_item: null }, "limpa item");
  throws(() => validateUpdate({ items: [] }), "de 1 a 30", "vazio");
  throws(() => validateUpdate({ items: [{ code: "M-20261216-1", status: "aprovada" }], project_id: "x" }), "não permitidos", "campo extra");
  throws(() => validateUpdate({ items: [{ code: "M-20261216-1", status: "proposta" }] }), "retirada do ✅", "proposta");
  throws(() => validateUpdate({ items: [{ code: "M-20261216-1" }] }), "informe status", "sem mudança");
  throws(() => validateUpdate({ items: [{ code: "M-20261216-1", status: "no_roadmap", roadmap_item: null }] }), "exige o item", "sem item");
  throws(() => validateUpdate({ items: [{ code: "M-20261216-1", status: "aprovada" }, { code: "m-20261216-1", status: "concluida" }] }), "repetida", "repetida");
  throws(() => validateUpdate({ items: [{ code: "M-20261216-1", roadmap_item: "63" }] }), "roadmap_item inválido", "item inválido");
  throws(() => validateUpdate({ items: [{ code: "M-20261216-1", status: "aprovada", title: "x" }] }), "não permitidos", "título");
});

Deno.test("update: texto da prévia e recusas pelo estado atual", () => {
  const current = new Map<string, CurrentRow>([
    ["M-20261216-1", { code: "M-20261216-1", title: "Mensagem de erro mais clara", status: "aprovada", roadmap_item: null }],
    ["M-20261216-2", { code: "M-20261216-2", title: "Ler o anexo do canal", status: "no_roadmap", roadmap_item: "P63" }],
    ["M-20261210-1", { code: "M-20261210-1", title: "Repetida", status: "proposta", roadmap_item: null }],
  ]);
  const summary = describeUpdate([
    { code: "M-20261216-1", status: "no_roadmap", roadmap_item: "P64" },
    { code: "M-20261216-2", status: "concluida" },
    { code: "M-20261210-1", status: "descartada", status_note: "Já coberta pelo P24" },
  ], current);
  eq(summary.split("\n"), [
    "Atualizar 3 melhorias do assistente",
    "• M-20261216-1 “Mensagem de erro mais clara”: aprovada → no roadmap (P64)",
    "• M-20261216-2 “Ler o anexo do canal”: no roadmap → concluída",
    "• M-20261210-1 “Repetida”: proposta (aguarda ✅) → descartada · nota “Já coberta pelo P24”",
  ], "prévia");
  eq(describeUpdate([{ code: "M-20261216-2", roadmap_item: "P65" }], current),
     "Atualizar 1 melhoria do assistente\n• M-20261216-2 “Ler o anexo do canal”: item P65", "só o item");
  throws(() => describeUpdate([{ code: "M-20261201-9", status: "aprovada" }], current), "não encontrada", "sem acesso");
  throws(() => describeUpdate([{ code: "M-20261216-1", status: "no_roadmap" }], current), "exige o item", "sem item atual");
  throws(() => describeUpdate([{ code: "M-20261216-2", roadmap_item: null }], current), "exige o item", "limpa item no roadmap");
  throws(() => describeUpdate([{ code: "M-20261216-1", status: "aprovada" }], current), "nada a mudar", "sem mudança");
});
