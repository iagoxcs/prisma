// Testes de m365.ts (P54d). Rodar a partir da raiz do repositório:
//   deno test supabase/functions/ai-gateway/m365.test.ts
// Sem rede: o Graph é simulado por um roteador de URLs. Não é importado pelo index.ts.
import { M365Error } from "../_shared/m365.ts";
import {
  brtStamp,
  dayRange,
  filterSearched,
  freeBlocks,
  freeBusy,
  getAttachment,
  getMail,
  getTranscript,
  listEvents,
  localStamp,
  M365ArgError,
  m365Loggable,
  mailListPath,
  mailQueryArgs,
  peopleArg,
  qs,
  resolvePeople,
  shapeEvent,
} from "./m365.ts";

function eq(actual: unknown, expected: unknown, label: string) {
  if (actual !== expected) throw new Error(`${label}: esperava ${expected}, veio ${actual}`);
}

function json(v: unknown): string {
  return JSON.stringify(v);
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
const code = (c: string) => (e: unknown) => e instanceof M365Error && e.code === c;

// Graph simulado: cada rota é [pedaço da URL, status, corpo]. Guarda os pedidos feitos.
type Route = [string, number, unknown];
function router(routes: Route[], seen: Request[] = []): typeof fetch {
  return ((url: string | URL | Request, init?: RequestInit) => {
    const req = new Request(url, init);
    seen.push(req);
    const u = decodeURIComponent(req.url);
    const hit = routes.find(([part]) => u.includes(part));
    if (!hit) return Promise.resolve(new Response(json({ error: { code: "ErrorItemNotFound" } }), { status: 404 }));
    const [, status, body] = hit;
    return Promise.resolve(new Response(typeof body === "string" ? body : json(body), { status }));
  }) as typeof fetch;
}

// 2026-12-14 é segunda-feira; 12:00 UTC = 09:00 em Brasília.
const NOW = new Date(Date.UTC(2026, 11, 14, 12, 0));

Deno.test("dayRange: padrão a partir de hoje, limites e ordem", () => {
  const r = dayRange({}, { defaultDays: 7, maxDays: 31 }, NOW);
  eq(r.start, "2026-12-14", "início hoje");
  eq(r.end, "2026-12-20", "7 dias");
  eq(r.startIso, "2026-12-14T00:00:00-03:00", "início ISO");
  eq(r.endIso, "2026-12-21T00:00:00-03:00", "fim exclusivo");
  eq(dayRange({ inicio: "2026-12-20", fim: "2026-12-20" }, { defaultDays: 7, maxDays: 31 }, NOW).endIso,
    "2026-12-21T00:00:00-03:00", "um dia");
  for (const a of [{ inicio: "2026-12-20", fim: "2026-12-19" }, { inicio: "2026-12-01", fim: "2027-01-05" }, { inicio: "14/12/2026" }]) {
    let failed = false;
    try {
      dayRange(a, { defaultDays: 7, maxDays: 31 }, NOW);
    } catch (e) {
      failed = e instanceof M365ArgError;
    }
    eq(failed, true, json(a));
  }
});

Deno.test("horários: Graph local e instante UTC em Brasília", () => {
  eq(localStamp("2026-12-15T10:30:00.0000000"), "2026-12-15 10:30", "local");
  eq(localStamp(undefined), null, "ausente");
  eq(brtStamp("2026-12-14T21:50:00Z"), "2026-12-14 18:50", "UTC → BRT");
  eq(brtStamp("2026-12-15T01:10:00Z"), "2026-12-14 22:10", "vira o dia");
});

Deno.test("qs troca + por %20 e mantém + literal codificado", () => {
  eq(qs(new URLSearchParams({ $filter: "a eq 'x+y'" })), "%24filter=a%20eq%20%27x%2By%27", "query");
});

Deno.test("shapeEvent: Teams, participantes e resposta", () => {
  const e = shapeEvent({
    id: "AAMkEvento1",
    subject: "Kickoff Geolab",
    start: { dateTime: "2026-12-15T10:00:00.0000000" },
    end: { dateTime: "2026-12-15T11:00:00.0000000" },
    location: { displayName: "" },
    organizer: { emailAddress: { name: "Iago", address: "iago@a.com" } },
    isOrganizer: true,
    isOnlineMeeting: true,
    onlineMeeting: { joinUrl: "https://teams.microsoft.com/l/meetup-join/x" },
    responseStatus: { response: "organizer" },
    attendees: [{ emailAddress: { name: "Maria", address: "maria@a.com" }, status: { response: "accepted" }, type: "required" }],
    bodyPreview: "Pauta",
  });
  eq(e.start, "2026-12-15 10:00", "início");
  eq(e.teams_join_url, "https://teams.microsoft.com/l/meetup-join/x", "Teams");
  eq(e.location, null, "sem local");
  eq((e.attendees as { email: string; response: string }[])[0].response, "accepted", "resposta");
  eq(e.is_organizer, true, "organizador");
  eq(shapeEvent({ isOnlineMeeting: false, onlineMeeting: { joinUrl: "x" } }).teams_join_url, null, "sem Teams");
});

Deno.test("mailListPath: filtro com receivedDateTime primeiro; busca sem filtro", () => {
  const simple = mailListPath(mailQueryArgs({}));
  eq(simple.startsWith("/me/mailFolders/inbox/messages?"), true, "entrada");
  eq(decodeURIComponent(simple).includes("$filter"), false, "sem filtro");
  eq(decodeURIComponent(simple).includes("$orderby=receivedDateTime desc"), true, "ordem");

  const f = decodeURIComponent(mailListPath(mailQueryArgs({ nao_lidos: true, de: "Cliente@X.com", desde: "2026-12-01", limite: 5 })));
  eq(f.includes("$filter=receivedDateTime ge 2026-12-01T03:00:00Z and isRead eq false and from/emailAddress/address eq 'cliente@x.com'"), true, f);
  eq(f.includes("$top=5"), true, "limite");

  const s = decodeURIComponent(mailListPath(mailQueryArgs({ busca: 'proposta "Sallo"', pasta: "enviados", nao_lidos: true })));
  eq(s.startsWith("/me/mailFolders/sentitems/messages?"), true, "enviados");
  eq(s.includes('$search="proposta Sallo"'), true, s);
  eq(s.includes("$filter") || s.includes("$orderby"), false, "busca sem filtro nem ordem");
});

Deno.test("mailQueryArgs recusa pasta, remetente e limite inválidos", async () => {
  await rejects(() => mailQueryArgs({ pasta: "spam" }), argErr, "pasta");
  await rejects(() => mailQueryArgs({ de: "Maria" }), argErr, "de sem e-mail");
  await rejects(() => mailQueryArgs({ limite: 99 }), argErr, "limite");
});

Deno.test("filterSearched aplica não lidos, remetente e data depois da busca", () => {
  const q = mailQueryArgs({ busca: "x", nao_lidos: true, de: "a@x.com", desde: "2026-12-10", limite: 2 });
  const list = [
    { id: 1, isRead: false, from: { emailAddress: { address: "A@x.com" } }, receivedDateTime: "2026-12-12T10:00:00Z" },
    { id: 2, isRead: true, from: { emailAddress: { address: "a@x.com" } }, receivedDateTime: "2026-12-12T10:00:00Z" },
    { id: 3, isRead: false, from: { emailAddress: { address: "b@x.com" } }, receivedDateTime: "2026-12-12T10:00:00Z" },
    { id: 4, isRead: false, from: { emailAddress: { address: "a@x.com" } }, receivedDateTime: "2026-12-09T10:00:00Z" },
  ];
  eq(filterSearched(list, q).map((m) => m.id).join(","), "1", "só o 1");
});

Deno.test("freeBlocks: expediente, dias úteis, agora e todos livres", () => {
  // Segunda 14/12 e terça 15/12, intervalos de 30 min (48 por dia). Agora = 09:00 de segunda.
  const day = (busy: [number, number][]) => {
    const v = Array(48).fill("0");
    for (const [a, b] of busy) for (let k = a; k < b; k++) v[k] = "2";
    return v.join("");
  };
  const me = day([[22, 24]]) + day([]); // segunda 11:00–12:00 ocupado
  const maria = day([[28, 30]]) + day([[16, 36]]); // segunda 14:00–15:00; terça ocupada no expediente
  const blocks = freeBlocks([me, maria], "2026-12-14", 30, 60, NOW);
  const fmt = blocks.map((b) => `${b.day} ${b.start}-${b.end}`).join(" | ");
  eq(fmt, "2026-12-14 09:00-11:00 | 2026-12-14 12:00-14:00 | 2026-12-14 15:00-18:00", fmt);

  const sat = freeBlocks(["0".repeat(48)], "2026-12-19", 30, 30, NOW);
  eq(sat.length, 0, "sábado fora");
  const long = freeBlocks(["0".repeat(96)], "2026-12-15", 30, 60, NOW);
  eq(long.map((b) => `${b.day} ${b.start}-${b.end}`).join(" | "), "2026-12-15 08:00-18:00 | 2026-12-16 08:00-18:00", "quebra por dia");
  eq(freeBlocks(["0".repeat(48)], "2026-12-15", 30, 600, NOW)[0].minutes, 600, "dia inteiro");
  eq(freeBlocks(["0".repeat(48)], "2026-12-15", 30, 601, NOW).length, 0, "mais que o expediente");
  eq(freeBlocks(["4".repeat(48)], "2026-12-15", 30, 60, NOW).length, 1, "trabalhando em outro lugar conta como livre");
});

Deno.test("peopleArg aceita lista ou texto, sem repetição", () => {
  eq(peopleArg({ pessoas: "Maria; joao@a.com, Maria" }).join("|"), "Maria|joao@a.com", "texto");
  eq(peopleArg({ pessoas: ["Ana", " "] }).join("|"), "Ana", "lista");
  eq(peopleArg({}).length, 0, "vazio");
});

const USERS: Route = ["/users?", 200, {
  value: [
    { displayName: "Maria Clara Souza", mail: "maria.clara@a.com", jobTitle: "Administradora", userType: "Member" },
    { displayName: "Maria Fernanda", mail: "maria.f@a.com", userType: "Member" },
    { displayName: "Maria Convidada", mail: "maria@cliente.com", userType: "Guest" },
  ],
}];

Deno.test("resolvePeople: e-mail direto, nome único, ambíguo e sem resultado", async () => {
  const seen: Request[] = [];
  const r = await resolvePeople("tok", ["joao@a.com", "Maria"], router([USERS], seen));
  eq(r.resolved.map((p) => p.email).join(","), "joao@a.com", "só o e-mail resolve");
  eq(r.ambiguous[0].query, "Maria", "ambíguo");
  eq(r.ambiguous[0].candidates.length, 2, "convidado fora");
  eq(seen[0].headers.get("ConsistencyLevel"), "eventual", "ConsistencyLevel");

  const exact = await resolvePeople("tok", ["maria fernanda"], router([USERS]));
  eq(exact.resolved[0]?.email, "maria.f@a.com", "nome exato entre vários");
  const none = await resolvePeople("tok", ["Zé"], router([["/users?", 200, { value: [] }]]));
  eq(none.not_found[0], "Zé", "sem resultado");
  await rejects(() => resolvePeople("tok", ["x@"], router([])), argErr, "e-mail inválido");
});

// P54g: o nome de exibição no Entra ID pode não ter o sobrenome falado.
const FULL_EMPTY: Route = ['"displayName:Iago Oliveira"', 200, { value: [] }];
const FIRST_IAGO: Route = ['"displayName:Iago"', 200, {
  value: [{ displayName: "Iago - Ambiente Consulta", mail: "iago@a.com", userType: "Member" }],
}];

Deno.test("resolvePeople: sem o nome inteiro, sugere pelo primeiro nome e não resolve sozinho", async () => {
  const seen: Request[] = [];
  const r = await resolvePeople("tok", ["Iago Oliveira"], router([FULL_EMPTY, FIRST_IAGO], seen));
  eq(r.resolved.length, 0, "não escolhe por conta própria, nem com um candidato só");
  eq(r.suggested[0]?.query, "Iago Oliveira", "sugestão para o nome pedido");
  eq(r.suggested[0]?.candidates[0]?.email, "iago@a.com", "candidato do primeiro nome");
  eq(r.not_found.length, 0, "não some como não encontrado");
  eq(seen.length, 2, "nome inteiro e depois o primeiro nome");

  const none = await resolvePeople("tok", ["Zé Ninguém"], router([["/users?", 200, { value: [] }]]));
  eq(none.not_found[0], "Zé Ninguém", "nada nos dois: não encontrado");
  eq(none.suggested.length, 0, "sem sugestão");

  const once: Request[] = [];
  const single = await resolvePeople("tok", ["Zé"], router([["/users?", 200, { value: [] }]], once));
  eq(single.not_found[0], "Zé", "uma palavra só: não encontrado");
  eq(once.length, 1, "uma palavra só: uma busca");

  const short: Request[] = [];
  await resolvePeople("tok", ["A Souza"], router([["/users?", 200, { value: [] }]], short));
  eq(short.length, 1, "primeiro nome com uma letra: sem segunda busca");
});

Deno.test("listEvents: calendarView no fuso de Brasília", async () => {
  const seen: Request[] = [];
  const out = await listEvents("tok", { inicio: "2026-12-15", fim: "2026-12-16" }, router([
    ["/me/calendarView", 200, { value: [{ id: "e1", subject: "A", start: { dateTime: "2026-12-15T09:00:00" } }], "@odata.nextLink": "x" }],
  ], seen), NOW);
  const url = decodeURIComponent(seen[0].url);
  eq(url.includes("startDateTime=2026-12-15T00:00:00-03:00"), true, url);
  eq(url.includes("endDateTime=2026-12-17T00:00:00-03:00"), true, url);
  eq(out.count, 1, "um evento");
  eq(out.truncated, true, "tem mais páginas");
});

Deno.test("freeBusy: pergunta antes se o nome é ambíguo; inclui a própria pessoa", async () => {
  const ask = await freeBusy("tok", "iago@a.com", { pessoas: ["Maria"] }, router([USERS]), NOW);
  eq(ask.needs_choice, true, "ambíguo");
  const byFirst = await freeBusy("tok", "ana@a.com", { pessoas: ["Iago Oliveira"] }, router([FULL_EMPTY, FIRST_IAGO]), NOW);
  eq(byFirst.needs_choice, true, "achado só pelo primeiro nome: pergunta");
  eq((byFirst.suggested as { query: string }[])[0]?.query, "Iago Oliveira", "sugestão no retorno");

  const seen: Request[] = [];
  const out = await freeBusy("tok", "Iago@a.com", { pessoas: ["maria.f@a.com"], inicio: "2026-12-15", fim: "2026-12-15", duracao_minutos: 60 }, router([
    ["/me/calendar/getSchedule", 200, {
      value: [
        { scheduleId: "iago@a.com", availabilityView: "0".repeat(20) + "2".repeat(28) },
        { scheduleId: "maria.f@a.com", availabilityView: "0".repeat(48) },
      ],
    }],
  ], seen), NOW);
  const body = JSON.parse(await seen[0].text());
  eq(body.schedules.join(","), "iago@a.com,maria.f@a.com", "eu primeiro");
  eq(body.availabilityViewInterval, 30, "intervalo");
  const free = out.free as { start: string; end: string }[];
  eq(free.map((b) => `${b.start}-${b.end}`).join(","), "08:00-10:00", "livre de manhã");
});

Deno.test("getMail: corpo em texto, cortado, e anexos", async () => {
  const seen: Request[] = [];
  const long = "linha\r\n\r\n\r\n\r\n" + "x".repeat(70_000);
  const out = await getMail("tok", { email_id: "AAMkMsg1==" }, router([
    ["/attachments?", 200, { value: [{ "@odata.type": "#microsoft.graph.fileAttachment", id: "AAMkAtt1", name: "ata.docx", size: 1000 }] }],
    ["/me/messages/AAMkMsg1==", 200, {
      id: "AAMkMsg1==",
      subject: "Ata",
      from: { emailAddress: { name: "Cliente", address: "c@x.com" } },
      toRecipients: [{ emailAddress: { name: "Iago", address: "i@a.com" } }],
      receivedDateTime: "2026-12-14T13:00:00Z",
      body: { contentType: "text", content: long },
      hasAttachments: true,
    }],
  ], seen));
  eq(seen[0].headers.get("Prefer")?.includes('outlook.body-content-type="text"'), true, "texto puro");
  eq((out.body as string).startsWith("linha\n\nxxx"), true, "linhas em branco juntadas");
  eq(out.body_truncated, true, "cortado");
  eq((out.body as string).length, 60_000, "60 mil");
  eq(out.received, "2026-12-14 10:00", "BRT");
  eq((out.attachments as { name: string; kind: string }[])[0].kind, "fileAttachment", "anexo");
  await rejects(() => getMail("tok", { email_id: "../../me" }, router([])), argErr, "id inválido");
  await rejects(() => getMail("tok", {}, router([])), argErr, "sem id");
});

Deno.test("getAttachment: só arquivo, até 10 MB", async () => {
  const ok = await getAttachment("tok", { email_id: "AAMkMsg1", anexo_id: "AAMkAtt1" }, router([
    ["$select=id,name", 200, { "@odata.type": "#microsoft.graph.fileAttachment", size: 10 }],
    ["/attachments/AAMkAtt1", 200, { name: "ata.docx", contentType: "application/x", size: 10, contentBytes: "QUJD" }],
  ]));
  eq(ok.content_b64, "QUJD", "conteúdo");
  await rejects(() => getAttachment("tok", { email_id: "AAMkMsg1", anexo_id: "AAMkAtt1" }, router([
    ["/attachments/AAMkAtt1", 200, { "@odata.type": "#microsoft.graph.itemAttachment", size: 10 }],
  ])), code("m365_unsupported"), "item do Outlook");
  await rejects(() => getAttachment("tok", { email_id: "AAMkMsg1", anexo_id: "AAMkAtt1" }, router([
    ["/attachments/AAMkAtt1", 200, { "@odata.type": "#microsoft.graph.fileAttachment", size: 11 * 1024 * 1024 }],
  ])), code("too_large"), "grande");
});

const EVENT_TEAMS: Route = ["/me/events/AAMkEvento1", 200, {
  subject: "Reunião Sallo",
  start: { dateTime: "2026-12-10T14:00:00" },
  end: { dateTime: "2026-12-10T15:00:00" },
  isOnlineMeeting: true,
  onlineMeeting: { joinUrl: "https://teams.microsoft.com/l/meetup-join/19%3ameeting_X%40thread.v2/0?context=%7b%7d" },
}];
const MEETING: Route = ["/me/onlineMeetings?", 200, { value: [{ id: "MSoxMjM0" }] }];

Deno.test("getTranscript: evento → reunião → mais recente → VTT", async () => {
  const seen: Request[] = [];
  const out = await getTranscript("tok", { evento_id: "AAMkEvento1" }, router([
    EVENT_TEAMS,
    MEETING,
    ["/transcripts/T2/content", 200, "WEBVTT\n\n00:00:01.000 --> 00:00:03.000\n<v Iago>Bom dia</v>"],
    ["/me/onlineMeetings/MSoxMjM0/transcripts", 200, {
      value: [{ id: "T1", createdDateTime: "2026-12-10T17:00:00Z" }, { id: "T2", createdDateTime: "2026-12-10T18:10:00Z" }],
    }],
  ], seen));
  const filter = decodeURIComponent(seen[1].url);
  eq(filter.includes("$filter=JoinWebUrl eq 'https://teams.microsoft.com/l/meetup-join/19%3ameeting_X%40thread.v2/0?context=%7b%7d'"), true, filter);
  eq(out.transcript_id, "T2", "a mais recente");
  eq(out.created, "2026-12-10 15:10", "data em BRT");
  eq(out.format, "vtt", "VTT");
  eq((out.content as string).includes("<v Iago>Bom dia"), true, "conteúdo");
  eq(seen.at(-1)!.url.includes("%24format=text%2Fvtt") || seen.at(-1)!.url.includes("$format=text/vtt"), true, "formato pedido");
});

Deno.test("getTranscript: sem Teams, sem transcrição e sem nome de quem falou", async () => {
  await rejects(() => getTranscript("tok", { evento_id: "AAMkEvento1" }, router([
    ["/me/events/AAMkEvento1", 200, { isOnlineMeeting: false }],
  ])), code("m365_no_teams"), "sem Teams");
  await rejects(() => getTranscript("tok", { evento_id: "AAMkEvento1" }, router([
    EVENT_TEAMS, MEETING, ["/me/onlineMeetings/MSoxMjM0/transcripts", 200, { value: [] }],
  ])), code("m365_no_transcript"), "sem transcrição");

  const seen: Request[] = [];
  let first = true;
  const fallback = ((url: string | URL | Request, init?: RequestInit) => {
    const req = new Request(url, init);
    seen.push(req);
    const u = decodeURIComponent(req.url);
    if (u.includes("/content") && first) {
      first = false;
      return Promise.resolve(new Response(json({ error: { code: "SpeakerAttributionNotAllowed" } }), { status: 403 }));
    }
    if (u.includes("/content")) return Promise.resolve(new Response("Bom dia a todos", { status: 200 }));
    return router([EVENT_TEAMS, MEETING, ["/me/onlineMeetings/MSoxMjM0/transcripts", 200, { value: [{ id: "T1", createdDateTime: "2026-12-10T17:00:00Z" }] }]])(url, init);
  }) as typeof fetch;
  const out = await getTranscript("tok", { evento_id: "AAMkEvento1" }, fallback);
  eq(out.format, "texto sem nomes", "formato sem nomes");
  eq(seen.at(-1)!.headers.get("Accept"), "application/vnd.microsoft.graph.transcript+text", "Accept");
});

Deno.test("m365Loggable: busca, remetente e pessoas viram contagem", () => {
  const out = m365Loggable({ busca: "proposta Sallo", de: "ana@x.com.br", pessoas: ["Ana", "Bia"], pasta: "entrada", limite: 5 });
  eq(json(out), json({ pasta: "entrada", limite: 5, busca_chars: 14, de_informado: true, pessoas_count: 2 }), "filtrado");
  eq(json(m365Loggable({ inicio: "2026-12-14" })), json({ inicio: "2026-12-14" }), "sem campos sensíveis");
});
