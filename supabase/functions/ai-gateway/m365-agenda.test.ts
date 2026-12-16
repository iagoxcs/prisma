// Testes de m365-agenda.ts (P54e). Rodar a partir da raiz do repositório:
//   deno test supabase/functions/ai-gateway/m365-agenda.test.ts
// Sem rede: o Graph é simulado por um roteador de URLs. Não é importado pelo index.ts.
import { M365Error } from "../_shared/m365.ts";
import { M365ArgError } from "./m365.ts";
import {
  addMinutes,
  executeM365Action,
  localArg,
  type M365Op,
  m365WriteLoggable,
  prepareM365Action,
  validateM365Action,
  whenLabel,
} from "./m365-agenda.ts";

function eq(actual: unknown, expected: unknown, label: string) {
  if (actual !== expected) throw new Error(`${label}: esperava ${expected}, veio ${actual}`);
}

function json(v: unknown): string {
  return JSON.stringify(v);
}

function has(text: string, part: string, label: string) {
  if (!text.includes(part)) throw new Error(`${label}: faltou "${part}" em:\n${text}`);
}

async function rejects(fn: () => Promise<unknown> | unknown, check: (e: unknown) => boolean, label: string) {
  try {
    await fn();
  } catch (e) {
    if (check(e)) return;
    throw new Error(`${label}: erro inesperado ${e}`);
  }
  throw new Error(`${label}: não falhou`);
}
const argErr = (e: unknown) => e instanceof M365ArgError;
const argMsg = (part: string) => (e: unknown) => e instanceof M365ArgError && e.message.includes(part);

// Graph simulado: cada rota é [pedaço da URL, status, corpo]; corpo null = resposta vazia. Guarda os pedidos.
type Route = [string, number, unknown];
function router(routes: Route[], seen: Request[] = []): typeof fetch {
  return ((url: string | URL | Request, init?: RequestInit) => {
    const req = new Request(url, init);
    seen.push(req);
    const u = decodeURIComponent(req.url);
    const hit = routes.find(([part]) => u.includes(part));
    if (!hit) return Promise.resolve(new Response(json({ error: { code: "ErrorItemNotFound" } }), { status: 404 }));
    const [, status, body] = hit;
    return Promise.resolve(new Response(body === null ? null : json(body), { status }));
  }) as typeof fetch;
}

// 2026-12-14 é segunda-feira; 12:00 UTC = 09:00 em Brasília.
const NOW = new Date(Date.UTC(2026, 11, 14, 12, 0));
const TZ = "E. South America Standard Time";

const NO_CONFLICTS: Route = ["/me/calendarView?", 200, { value: [] }];
const ANA: Route = ["/users?", 200, { value: [{ displayName: "Ana Souza", mail: "ana@a.com", userType: "Member" }] }];

function event(over: Record<string, unknown> = {}): Route {
  return ["/me/events/AAMkEvento1", 200, {
    id: "AAMkEvento1",
    subject: "Alinhamento",
    isOrganizer: true,
    isCancelled: false,
    isAllDay: false,
    type: "singleInstance",
    responseRequested: true,
    start: { dateTime: "2026-12-15T10:00:00.0000000" },
    end: { dateTime: "2026-12-15T11:00:00.0000000" },
    organizer: { emailAddress: { name: "Eu Mesmo", address: "eu@a.com" } },
    attendees: [
      { emailAddress: { name: "Ana Souza", address: "Ana@a.com" }, type: "required", status: { response: "accepted" } },
      { emailAddress: { name: "Bia Lima", address: "bia@a.com" }, type: "optional" },
    ],
    ...over,
  }];
}

const asGuest = { isOrganizer: false, organizer: { emailAddress: { name: "Carla Dias", address: "carla@a.com" } } };

Deno.test("localArg e addMinutes: formatos aceitos e virada de dia", async () => {
  eq(localArg({ i: "2026-12-15 10:00" }, "i"), "2026-12-15T10:00", "com espaço");
  eq(localArg({ i: "2026-12-15T10:00:00" }, "i"), "2026-12-15T10:00", "com segundos");
  eq(localArg({}, "i"), undefined, "ausente");
  for (const bad of ["2026-12-15", "2026-02-30 10:00", "2026-12-15 24:00", "15/12/2026 10:00", 10]) {
    await rejects(() => localArg({ i: bad }, "i"), argErr, `inválido ${bad}`);
  }
  eq(addMinutes("2026-12-15T23:30", 90), "2026-12-16T01:00", "virada de dia");
});

Deno.test("whenLabel: mesmo dia, dias diferentes e dia inteiro", () => {
  eq(whenLabel("2026-12-15T10:00", "2026-12-15T11:00"), "ter 15/12/2026, 10:00 às 11:00", "mesmo dia");
  eq(whenLabel("2026-12-15T22:00", "2026-12-16T01:00"), "ter 15/12/2026, 22:00 até qua 16/12/2026, 01:00", "virada");
  eq(whenLabel("2026-12-15T00:00", "2026-12-16T00:00", true), "ter 15/12/2026, dia inteiro", "dia inteiro");
});

Deno.test("validateM365Action: criar com duração padrão, fim e limites", async () => {
  const d = validateM365Action("m365_create_event", {
    assunto: " Alinhamento ",
    inicio: "2026-12-15 10:00",
    participantes: "Ana, bia@a.com",
  }, NOW);
  eq(
    json(d),
    json({
      kind: "create",
      subject: "Alinhamento",
      start: "2026-12-15T10:00",
      end: "2026-12-15T11:00",
      people: ["Ana", "bia@a.com"],
      location: null,
      description: null,
      teams: true,
    }),
    "padrão de 60 minutos e Teams",
  );
  const f = validateM365Action("m365_create_event", { assunto: "X", inicio: "2026-12-15 10:00", fim: "2026-12-15 10:30", teams: "não" }, NOW);
  eq(f.kind === "create" ? `${f.end} ${f.teams}` : "", "2026-12-15T10:30 false", "fim e sem Teams");

  const base = { assunto: "X", inicio: "2026-12-15 10:00" };
  const create = (raw: Record<string, unknown>) => () => validateM365Action("m365_create_event", raw, NOW);
  await rejects(create({ ...base, project_id: "p" }), argMsg("Campos não permitidos: project_id"), "campo extra");
  await rejects(create({ inicio: base.inicio }), argMsg("assunto"), "sem assunto");
  await rejects(create({ assunto: "X" }), argMsg("inicio"), "sem início");
  await rejects(create({ ...base, fim: "2026-12-15 11:00", duracao_minutos: 30 }), argMsg("não os dois"), "fim e duração");
  await rejects(create({ ...base, fim: "2026-12-15 09:00" }), argMsg("depois do início"), "fim antes");
  await rejects(create({ assunto: "X", inicio: "2026-12-14 08:00", duracao_minutos: 30 }), argMsg("já passou"), "passado");
  await rejects(create({ ...base, fim: "2026-12-15 23:00" }), argMsg("12 horas"), "longo demais");
  await rejects(create({ assunto: "X", inicio: "2028-01-10 10:00" }), argMsg("um ano"), "longe demais");
  await rejects(create({ ...base, duracao_minutos: 3 }), argErr, "duração curta");
  await rejects(create({ ...base, teams: "talvez" }), argErr, "teams inválido");
});

Deno.test("validateM365Action: alterar, cancelar e responder", async () => {
  const upd = (raw: Record<string, unknown>) => () => validateM365Action("m365_update_event", { evento_id: "AAMkEvento1", ...raw }, NOW);
  await rejects(upd({}), argMsg("ao menos uma mudança"), "sem mudança");
  await rejects(upd({ assunto: "" }), argMsg("assunto não pode ficar vazio"), "assunto vazio");
  const clear = validateM365Action("m365_update_event", { evento_id: "AAMkEvento1", local: "" }, NOW);
  eq(clear.kind === "update" ? clear.location : "x", null, "local vazio apaga");
  await rejects(() => validateM365Action("m365_cancel_event", {}, NOW), argMsg("evento_id"), "cancelar sem id");
  await rejects(() => validateM365Action("m365_cancel_event", { evento_id: "x y" }, NOW), argErr, "id inválido");

  const r = validateM365Action("m365_respond_event", { evento_id: "AAMkEvento1", resposta: "Talvez", avisar_organizador: false }, NOW);
  eq(r.kind === "respond" ? `${r.answer} ${r.notify}` : "", "tentativelyAccept false", "talvez sem aviso");
  await rejects(() => validateM365Action("m365_respond_event", { evento_id: "AAMkEvento1", resposta: "depois" }, NOW), argErr, "resposta inválida");
});

Deno.test("prepare criar: participantes sem o autor, Teams, conflito e convites", async () => {
  const draft = validateM365Action("m365_create_event", {
    assunto: "Alinhamento",
    inicio: "2026-12-15 10:00",
    participantes: ["Ana", "Eu@a.com", "cliente@x.com"],
    local: "Sala 1",
  }, NOW);
  const conflicts: Route = ["/me/calendarView?", 200, {
    value: [
      { id: "E1", subject: "Cliente Sallo", showAs: "busy", start: { dateTime: "2026-12-15T10:30:00.0000000" }, end: { dateTime: "2026-12-15T11:30:00.0000000" } },
      { id: "E2", subject: "Livre", showAs: "free", start: { dateTime: "2026-12-15T10:00:00.0000000" }, end: { dateTime: "2026-12-15T11:00:00.0000000" } },
      { id: "E3", subject: "Antes", showAs: "busy", start: { dateTime: "2026-12-15T09:00:00.0000000" }, end: { dateTime: "2026-12-15T10:00:00.0000000" } },
    ],
  }];
  const p = await prepareM365Action("tok", "eu@a.com", draft, router([ANA, conflicts]), NOW);
  if (p.params.op !== "create") throw new Error("op");
  const body = p.params.body;
  eq(
    json(body.attendees),
    json([
      { emailAddress: { address: "ana@a.com", name: "Ana Souza" }, type: "required" },
      { emailAddress: { address: "cliente@x.com", name: "cliente@x.com" }, type: "required" },
    ]),
    "convidados sem o autor",
  );
  eq(json(body.start), json({ dateTime: "2026-12-15T10:00:00", timeZone: TZ }), "início no fuso");
  eq(json(body.end), json({ dateTime: "2026-12-15T11:00:00", timeZone: TZ }), "fim no fuso");
  eq(`${body.isOnlineMeeting} ${body.onlineMeetingProvider}`, "true teamsForBusiness", "Teams");
  eq(json(body.location), json({ displayName: "Sala 1" }), "local");
  eq(body.body, undefined, "sem descrição");
  has(p.summary, "Criar na sua agenda do Outlook o evento “Alinhamento”", "título");
  has(p.summary, "• Quando: ter 15/12/2026, 10:00 às 11:00 (Brasília)", "quando");
  has(p.summary, "• Participantes: Ana Souza (ana@a.com), cliente@x.com", "participantes");
  has(p.summary, "• Atenção, conflita com: “Cliente Sallo” (10:30–11:30)", "conflito");
  has(p.summary, "Os convites serão enviados para: ana@a.com, cliente@x.com", "convites");
  eq(p.summary.includes("Livre") || p.summary.includes("Antes"), false, "livre e encostado não conflitam");
});

Deno.test("prepare criar: sem convidados, consulta de conflito com falha e nome ambíguo", async () => {
  const solo = validateM365Action("m365_create_event", { assunto: "Foco", inicio: "2026-12-15 14:00", teams: false }, NOW);
  const p = await prepareM365Action("tok", "eu@a.com", solo, router([["/me/calendarView?", 500, {}]]), NOW);
  has(p.summary, "Sem convidados: o evento fica só na sua agenda.", "sem convidados");
  has(p.summary, "• Teams: não", "sem Teams");
  if (p.params.op !== "create") throw new Error("op");
  eq(p.params.body.isOnlineMeeting, undefined, "sem reunião online");

  const two: Route = ["/users?", 200, {
    value: [
      { displayName: "Ana Souza", mail: "ana@a.com" },
      { displayName: "Ana Lima", mail: "ana.l@a.com", jobTitle: "Consultora" },
    ],
  }];
  const withAna = validateM365Action("m365_create_event", { assunto: "X", inicio: "2026-12-15 14:00", participantes: ["Ana", "Zé"] }, NOW);
  const none = (e: unknown) => argMsg("Ana Lima <ana.l@a.com> (Consultora)")(e) && argMsg('"Zé"')(e);
  await rejects(
    () => prepareM365Action("tok", "eu@a.com", withAna, ((url: string | URL | Request, init?: RequestInit) => {
      const u = decodeURIComponent(new Request(url, init).url);
      return router([u.includes("Zé") ? ["/users?", 200, { value: [] }] : two])(url, init);
    }) as typeof fetch, NOW),
    none,
    "ambíguo e não encontrado",
  );

  // P54g: o nome inteiro não está no diretório, mas o primeiro nome está; a prévia não sai, e o erro traz o candidato.
  const withIago = validateM365Action("m365_create_event", { assunto: "X", inicio: "2026-12-15 14:00", participantes: ["Iago Oliveira"] }, NOW);
  const byFirst = router([
    ['"displayName:Iago Oliveira"', 200, { value: [] }],
    ['"displayName:Iago"', 200, { value: [{ displayName: "Iago - Ambiente Consulta", mail: "iago@a.com" }] }],
  ]);
  await rejects(
    () => prepareM365Action("tok", "eu@a.com", withIago, byFirst, NOW),
    (e) => argMsg('Não achei "Iago Oliveira" pelo nome completo; pelo primeiro nome há: Iago - Ambiente Consulta <iago@a.com>.')(e) &&
      argMsg("proponha de novo com o e-mail")(e),
    "achado só pelo primeiro nome",
  );
});

Deno.test("prepare alterar: horário mantém a duração, entra e sai gente", async () => {
  const d = validateM365Action("m365_update_event", {
    evento_id: "AAMkEvento1",
    inicio: "2026-12-16 14:00",
    remover_participantes: ["Bia"],
    adicionar_participantes: ["carlos@a.com", "ana@a.com"],
  }, NOW);
  const p = await prepareM365Action("tok", "eu@a.com", d, router([event(), NO_CONFLICTS]), NOW);
  if (p.params.op !== "update") throw new Error("op");
  eq(p.params.event_id, "AAMkEvento1", "id");
  const patch = p.params.patch;
  eq(json(patch.start), json({ dateTime: "2026-12-16T14:00:00", timeZone: TZ }), "novo início");
  eq(json(patch.end), json({ dateTime: "2026-12-16T15:00:00", timeZone: TZ }), "mesma duração");
  eq(
    json(patch.attendees),
    json([
      { emailAddress: { address: "ana@a.com", name: "Ana Souza" }, type: "required" },
      { emailAddress: { address: "carlos@a.com", name: "carlos@a.com" }, type: "required" },
    ]),
    "lista final",
  );
  eq(patch.subject, undefined, "assunto intacto");
  has(p.summary, "Alterar o evento “Alinhamento” de ter 15/12/2026, 10:00 às 11:00", "cabeçalho");
  has(p.summary, "• Quando: qua 16/12/2026, 14:00 às 15:00 (Brasília)", "quando");
  has(p.summary, "• Entram: carlos@a.com", "entram");
  has(p.summary, "• Saem: Bia Lima (bia@a.com)", "saem");
  has(p.summary, "A atualização será enviada para: ana@a.com, carlos@a.com", "destinatários");
  has(p.summary, "Quem sai deixa de ter o evento: bia@a.com", "quem sai");
});

Deno.test("prepare alterar: recusas", async () => {
  const upd = (raw: Record<string, unknown>) => validateM365Action("m365_update_event", { evento_id: "AAMkEvento1", ...raw }, NOW);
  const run = (raw: Record<string, unknown>, over: Record<string, unknown> = {}) => () =>
    prepareM365Action("tok", "eu@a.com", upd(raw), router([event(over), NO_CONFLICTS]), NOW);
  await rejects(run({ assunto: "Novo" }, asGuest), argMsg("Só quem organizou"), "convidado não altera");
  await rejects(run({ assunto: "Novo" }, { isCancelled: true }), argMsg("já foi cancelado"), "cancelado");
  await rejects(run({ assunto: "Novo" }, { type: "seriesMaster" }), argMsg("série inteira"), "série");
  await rejects(
    run({ assunto: "Novo" }, { end: { dateTime: "2026-12-14T08:00:00.0000000" }, start: { dateTime: "2026-12-14T07:00:00.0000000" } }),
    argMsg("já terminou"),
    "terminado",
  );
  await rejects(run({ assunto: "Alinhamento" }), argMsg("Nada muda"), "igual ao atual");
  await rejects(run({ remover_participantes: ["Davi"] }), argMsg("não está entre os participantes"), "remover quem não está");
  await rejects(run({ inicio: "2026-12-16 10:00" }, { isAllDay: true }), argMsg("dia inteiro"), "dia inteiro");
});

Deno.test("prepare cancelar: organizador com e sem convidados, convidado recusa", async () => {
  const d = validateM365Action("m365_cancel_event", { evento_id: "AAMkEvento1", mensagem: "Imprevisto" }, NOW);
  const org = await prepareM365Action("tok", "eu@a.com", d, router([event()]), NOW);
  eq(json(org.params), json({ op: "cancel", event_id: "AAMkEvento1", comment: "Imprevisto" }), "cancelamento");
  has(org.summary, "Cancelar o evento “Alinhamento” de ter 15/12/2026, 10:00 às 11:00", "cabeçalho");
  has(org.summary, "O cancelamento será enviado para: ana@a.com, bia@a.com", "destinatários");

  const plain = validateM365Action("m365_cancel_event", { evento_id: "AAMkEvento1" }, NOW);
  const solo = await prepareM365Action("tok", "eu@a.com", plain, router([event({ attendees: [] })]), NOW);
  eq(json(solo.params), json({ op: "delete", event_id: "AAMkEvento1" }), "sem convidados sai da agenda");
  has(solo.summary, "Itens Excluídos", "recuperável");
  await rejects(() => prepareM365Action("tok", "eu@a.com", d, router([event({ attendees: [] })]), NOW), argMsg("não há a quem"), "mensagem sem destinatário");

  const guest = await prepareM365Action("tok", "eu@a.com", d, router([event(asGuest)]), NOW);
  eq(json(guest.params), json({ op: "decline", event_id: "AAMkEvento1", comment: "Imprevisto", send: true }), "convidado recusa");
  has(guest.summary, "Recusar o convite “Alinhamento” de Carla Dias (carla@a.com)", "cabeçalho do convidado");
  has(guest.summary, "A recusa será enviada para: carla@a.com", "para o organizador");
  const quiet = await prepareM365Action("tok", "eu@a.com", d, router([event({ ...asGuest, responseRequested: false })]), NOW);
  eq(quiet.params.op === "decline" && quiet.params.send, false, "sem pedido de resposta");
});

Deno.test("prepare responder: talvez com mensagem, sem aviso e organizador", async () => {
  const d = validateM365Action("m365_respond_event", { evento_id: "AAMkEvento1", resposta: "talvez", mensagem: "Confirmo amanhã" }, NOW);
  const p = await prepareM365Action("tok", "eu@a.com", d, router([event(asGuest)]), NOW);
  eq(json(p.params), json({ op: "tentativelyAccept", event_id: "AAMkEvento1", comment: "Confirmo amanhã", send: true }), "talvez");
  has(p.summary, "Responder talvez ao convite “Alinhamento” de Carla Dias (carla@a.com) para ter 15/12/2026, 10:00 às 11:00", "cabeçalho");
  has(p.summary, "• Mensagem: “Confirmo amanhã”", "mensagem");
  has(p.summary, "A resposta será enviada para: carla@a.com", "destinatário");

  const q = validateM365Action("m365_respond_event", { evento_id: "AAMkEvento1", resposta: "aceitar", mensagem: "ok", avisar_organizador: "não" }, NOW);
  const quiet = await prepareM365Action("tok", "eu@a.com", q, router([event(asGuest)]), NOW);
  eq(json(quiet.params), json({ op: "accept", event_id: "AAMkEvento1", comment: "", send: false }), "sem aviso, sem mensagem");
  has(quiet.summary, "Sem aviso ao organizador", "sem aviso");
  await rejects(() => prepareM365Action("tok", "eu@a.com", d, router([event()]), NOW), argMsg("Você organizou"), "organizador");
});

Deno.test("executeM365Action: métodos, corpo, transactionId e erro do Graph", async () => {
  const seen: Request[] = [];
  const created = await executeM365Action(
    "tok",
    { op: "create", body: { subject: "X" } },
    "pend-1",
    router([["/me/events", 201, { id: "NOVO", onlineMeeting: { joinUrl: "https://teams.example/x" }, webLink: "https://outlook.example/x" }]], seen),
  );
  eq(`${created.id} ${created.join_url} ${created.web_link}`, "NOVO https://teams.example/x https://outlook.example/x", "retorno");
  eq(seen[0].method, "POST", "POST");
  eq((await seen[0].json()).transactionId, "pend-1", "transactionId");

  const cases: [M365Op, string, string, unknown][] = [
    [{ op: "update", event_id: "AAMkEvento1", patch: { subject: "Y" } }, "PATCH", "/me/events/AAMkEvento1", { subject: "Y" }],
    [{ op: "cancel", event_id: "AAMkEvento1", comment: "Imprevisto" }, "POST", "/me/events/AAMkEvento1/cancel", { comment: "Imprevisto" }],
    [{ op: "delete", event_id: "AAMkEvento1" }, "DELETE", "/me/events/AAMkEvento1", null],
    [{ op: "decline", event_id: "AAMkEvento1", comment: "", send: false }, "POST", "/me/events/AAMkEvento1/decline", { comment: "", sendResponse: false }],
    [{ op: "accept", event_id: "AAMkEvento1", comment: "ok", send: true }, "POST", "/me/events/AAMkEvento1/accept", { comment: "ok", sendResponse: true }],
  ];
  for (const [op, method, path, body] of cases) {
    const s: Request[] = [];
    const out = await executeM365Action("tok", op, "pend-2", router([[path, op.op === "update" ? 200 : 202, op.op === "update" ? {} : null]], s));
    eq(out.id, "AAMkEvento1", `${op.op}: id`);
    eq(s[0].method, method, `${op.op}: método`);
    eq(new URL(s[0].url).pathname, `/v1.0${path}`, `${op.op}: caminho`);
    eq(body === null ? await s[0].text() : json(await s[0].json()), body === null ? "" : json(body), `${op.op}: corpo`);
  }
  await rejects(
    () => executeM365Action("tok", { op: "delete", event_id: "AAMkEvento1" }, "p", router([["/me/events/", 403, { error: { code: "ErrorAccessDenied" } }]])),
    (e) => e instanceof M365Error && e.code === "m365_forbidden",
    "403",
  );
});

Deno.test("m365WriteLoggable: só campos, datas e contagens", () => {
  const out = m365WriteLoggable({
    action: "m365_create_event",
    params: { assunto: "Demissão do Fulano", inicio: "2026-12-15 10:00", participantes: ["Ana", "Bia"], descricao: "sigilo", teams: true },
  });
  eq(
    json(out),
    json({
      action: "m365_create_event",
      fields: ["assunto", "descricao", "inicio", "participantes", "teams"],
      inicio: "2026-12-15 10:00",
      teams: true,
      participantes_count: 2,
    }),
    "sem assunto nem descrição",
  );
});
