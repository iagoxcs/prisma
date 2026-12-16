// Microsoft 365 no assistente (P54d): leitura da agenda, dos e-mails, dos anexos e das transcrições do Teams, com o
// token da própria pessoa (accessTokenFor, em _shared/m365.ts). Tudo só leitura; a agenda muda pela prévia (P54e).
// Os textos de e-mail e de transcrição são dados de terceiros: o plugin os entrega marcados como dado, nunca
// instrução. Horários sempre em Brasília (sem horário de verão desde 2019: deslocamento fixo de -03:00).
// Funções puras e chamadas ao Graph com fetch injetável, testadas em m365.test.ts com `deno test`.
import { graph, GRAPH_TZ, M365Error } from "../_shared/m365.ts";
import { addDays, isIsoDate, todayBrt } from "./usage.ts";

export const M365_TOOLS = [
  "m365_status",
  "m365_list_events",
  "m365_get_event",
  "m365_free_busy",
  "m365_list_mail",
  "m365_get_mail",
  "m365_get_attachment",
  "m365_get_transcript",
] as const;
export type M365Tool = (typeof M365_TOOLS)[number];

export const EVENTS_MAX = 50;
export const EVENTS_MAX_DAYS = 31;
export const FREE_MAX_DAYS = 14;
export const MAIL_LIST_MAX = 25;
export const MAIL_BODY_MAX = 60_000;
export const EVENT_BODY_MAX = 4_000;
export const ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;
export const TRANSCRIPT_MAX = 2_000_000;
const ATTENDEES_MAX = 30;
const BRT_OFFSET_MS = 3 * 3_600_000;

type FetchFn = typeof fetch;
type Args = Record<string, unknown>;
type Json = Record<string, unknown>;

// Query do Graph: o URLSearchParams troca espaço por "+", e o OData do Graph quer "%20" ("+" literal vira %2B).
export function qs(p: URLSearchParams): string {
  return p.toString().replace(/\+/g, "%20");
}

export class M365ArgError extends Error {}

// ---------------------------------------------------------------------------------------------------------------
// Argumentos
// ---------------------------------------------------------------------------------------------------------------
function text(args: Args, name: string, max: number): string | undefined {
  const v = args[name];
  if (v === undefined || v === null || v === "") return undefined;
  if (typeof v !== "string") throw new M365ArgError(`${name} deve ser texto.`);
  const t = v.trim();
  if (t.length > max) throw new M365ArgError(`${name} deve ter até ${max} caracteres.`);
  return t || undefined;
}

export function dayArg(args: Args, name: string): string | undefined {
  const v = text(args, name, 10);
  if (v !== undefined && !isIsoDate(v)) throw new M365ArgError(`${name} deve estar no formato AAAA-MM-DD.`);
  return v;
}

function intArg(args: Args, name: string, min: number, max: number, fallback: number): number {
  const v = args[name];
  if (v === undefined || v === null || v === "") return fallback;
  const n = typeof v === "string" ? Number(v) : v;
  if (typeof n !== "number" || !Number.isInteger(n) || n < min || n > max) {
    throw new M365ArgError(`${name} deve ser um número inteiro de ${min} a ${max}.`);
  }
  return n;
}

function boolArg(args: Args, name: string): boolean {
  const v = args[name];
  return v === true || v === "true" || v === "sim";
}

// Ids do Graph (evento, mensagem, anexo, transcrição): base64 com = - _ + /. Vai codificado no caminho.
export function itemId(args: Args, name: string, required = true): string | undefined {
  const v = text(args, name, 600);
  if (v === undefined) {
    if (required) throw new M365ArgError(`Informe ${name}: obtenha-o na listagem.`);
    return undefined;
  }
  if (!/^[A-Za-z0-9=_+/-]{8,600}$/.test(v)) throw new M365ArgError(`${name} inválido: use o id devolvido pela listagem.`);
  return encodeURIComponent(v);
}

export function isEmail(s: string): boolean {
  return /^[^@\s'"<>(),;]+@[^@\s'"<>(),;]+\.[^@\s'"<>(),;]+$/.test(s) && s.length <= 320;
}

// Período em dias de Brasília: [início, fim], inclusivo. Sem início, hoje; sem fim, início + (padrão − 1).
export function dayRange(
  args: Args,
  opts: { defaultDays: number; maxDays: number },
  now = new Date(),
): { start: string; end: string; startIso: string; endIso: string } {
  const start = dayArg(args, "inicio") ?? todayBrt(now);
  const end = dayArg(args, "fim") ?? addDays(start, opts.defaultDays - 1);
  const days = (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000 + 1;
  if (days < 1) throw new M365ArgError("fim deve ser igual ou posterior a inicio.");
  if (days > opts.maxDays) throw new M365ArgError(`O período deve ter até ${opts.maxDays} dias.`);
  return { start, end, startIso: `${start}T00:00:00-03:00`, endIso: `${addDays(end, 1)}T00:00:00-03:00` };
}

// ---------------------------------------------------------------------------------------------------------------
// Formatação
// ---------------------------------------------------------------------------------------------------------------
// dateTime do Graph já no fuso pedido (Prefer outlook.timezone): "2026-12-15T10:00:00.0000000" → "2026-12-15 10:00".
export function localStamp(v: unknown): string | null {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v)) return null;
  return `${v.slice(0, 10)} ${v.slice(11, 16)}`;
}

// Instante UTC (receivedDateTime, createdDateTime) em Brasília: "2026-12-14T21:50:00Z" → "2026-12-14 18:50".
export function brtStamp(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const t = Date.parse(v);
  if (Number.isNaN(t)) return null;
  const d = new Date(t - BRT_OFFSET_MS).toISOString();
  return `${d.slice(0, 10)} ${d.slice(11, 16)}`;
}

function addr(v: unknown): { name: string; email: string } | null {
  const e = (v as { emailAddress?: { name?: unknown; address?: unknown } } | null)?.emailAddress;
  if (!e) return null;
  return { name: String(e.name ?? ""), email: String(e.address ?? "") };
}

function cleanText(v: unknown, max: number): { text: string; truncated: boolean } {
  const t = String(v ?? "").replace(/\r\n/g, "\n").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  return t.length > max ? { text: t.slice(0, max), truncated: true } : { text: t, truncated: false };
}

export function shapeEvent(e: Json, withBody = false): Json {
  const attendees = Array.isArray(e.attendees) ? e.attendees as Json[] : [];
  const start = e.start as Json | undefined;
  const end = e.end as Json | undefined;
  const out: Json = {
    id: e.id,
    subject: e.subject ?? "",
    start: localStamp(start?.dateTime),
    end: localStamp(end?.dateTime),
    all_day: e.isAllDay === true,
    location: (e.location as Json | undefined)?.displayName || null,
    organizer: addr(e.organizer),
    is_organizer: e.isOrganizer === true,
    my_response: (e.responseStatus as Json | undefined)?.response ?? null,
    show_as: e.showAs ?? null,
    is_cancelled: e.isCancelled === true,
    teams_join_url: e.isOnlineMeeting === true ? (e.onlineMeeting as Json | undefined)?.joinUrl ?? null : null,
    attendees: attendees.slice(0, ATTENDEES_MAX).map((a) => ({
      ...addr(a),
      response: (a.status as Json | undefined)?.response ?? null,
      type: a.type ?? null,
    })),
    attendees_count: attendees.length,
  };
  if (withBody) {
    const body = cleanText((e.body as Json | undefined)?.content, EVENT_BODY_MAX);
    out.body = body.text;
    out.body_truncated = body.truncated;
  } else {
    out.preview = String(e.bodyPreview ?? "").slice(0, 200);
  }
  return out;
}

export function shapeMessageSummary(m: Json): Json {
  return {
    id: m.id,
    from: addr(m.from),
    subject: m.subject ?? "",
    received: brtStamp(m.receivedDateTime),
    is_read: m.isRead === true,
    has_attachments: m.hasAttachments === true,
    importance: m.importance ?? null,
    preview: String(m.bodyPreview ?? "").slice(0, 255),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// E-mail: pasta, filtros e busca
// ---------------------------------------------------------------------------------------------------------------
const FOLDERS: Record<string, string> = {
  entrada: "inbox", inbox: "inbox", "caixa de entrada": "inbox",
  enviados: "sentitems", enviadas: "sentitems", sentitems: "sentitems",
  arquivo: "archive", arquivados: "archive", archive: "archive",
  rascunhos: "drafts", drafts: "drafts",
};

export function folderArg(args: Args): string {
  const v = (text(args, "pasta", 40) ?? "entrada").toLowerCase();
  const f = FOLDERS[v];
  if (!f) throw new M365ArgError("pasta deve ser entrada, enviados, arquivo ou rascunhos.");
  return f;
}

// Busca do Outlook ($search) entre aspas: sem aspas nem barras dentro.
export function searchTerm(v: string): string {
  return v.replace(/["\\]/g, " ").replace(/\s+/g, " ").trim();
}

export interface MailQuery {
  folder: string;
  unread: boolean;
  from?: string;
  since?: string;
  search?: string;
  limit: number;
}

export function mailQueryArgs(args: Args): MailQuery {
  const from = text(args, "de", 320);
  if (from !== undefined && !isEmail(from)) throw new M365ArgError("de deve ser um e-mail (para nome, use busca).");
  const search = text(args, "busca", 200);
  return {
    folder: folderArg(args),
    unread: boolArg(args, "nao_lidos"),
    from: from?.toLowerCase(),
    since: dayArg(args, "desde"),
    search: search ? searchTerm(search) || undefined : undefined,
    limit: intArg(args, "limite", 1, MAIL_LIST_MAX, 10),
  };
}

const MAIL_SELECT = "id,subject,from,receivedDateTime,isRead,hasAttachments,bodyPreview,importance";

// Sem busca: $filter com receivedDateTime primeiro (o Graph exige a propriedade do $orderby no início do filtro).
// Com busca: $search não combina com $filter; os demais filtros valem depois, no resultado.
export function mailListPath(q: MailQuery): string {
  const base = `/me/mailFolders/${q.folder}/messages`;
  const p = new URLSearchParams({ $select: MAIL_SELECT });
  if (q.search) {
    p.set("$search", `"${q.search}"`);
    p.set("$top", String(Math.min(MAIL_LIST_MAX * 2, 50)));
    return `${base}?${qs(p)}`;
  }
  const filters: string[] = [];
  if (q.since || q.unread || q.from) {
    filters.push(`receivedDateTime ge ${q.since ? `${q.since}T03:00:00Z` : "1900-01-01T00:00:00Z"}`);
  }
  if (q.unread) filters.push("isRead eq false");
  if (q.from) filters.push(`from/emailAddress/address eq '${q.from.replace(/'/g, "''")}'`);
  if (filters.length) p.set("$filter", filters.join(" and "));
  p.set("$orderby", "receivedDateTime desc");
  p.set("$top", String(q.limit));
  return `${base}?${qs(p)}`;
}

export function filterSearched(list: Json[], q: MailQuery): Json[] {
  const since = q.since ? Date.parse(`${q.since}T03:00:00Z`) : null;
  return list.filter((m) => {
    if (q.unread && m.isRead === true) return false;
    if (q.from && addr(m.from)?.email.toLowerCase() !== q.from) return false;
    if (since !== null && Date.parse(String(m.receivedDateTime)) < since) return false;
    return true;
  }).slice(0, q.limit);
}

// ---------------------------------------------------------------------------------------------------------------
// Horários livres
// ---------------------------------------------------------------------------------------------------------------
// availabilityView do getSchedule: um caractere por intervalo. 0 livre, 1 provisório, 2 ocupado, 3 ausente,
// 4 trabalhando em outro lugar. Conta como livre o 0 e o 4.
const FREE_CHARS = new Set(["0", "4"]);

export interface FreeBlock {
  day: string;
  start: string;
  end: string;
  minutes: number;
}

// Blocos em que todos estão livres, em dias úteis, dentro do expediente, a partir de agora, com pelo menos a
// duração pedida. startDay é o primeiro dia (00:00 em Brasília) do período consultado.
export function freeBlocks(
  views: string[],
  startDay: string,
  intervalMin: number,
  durationMin: number,
  now: Date,
  opts: { workStart?: number; workEnd?: number; max?: number } = {},
): FreeBlock[] {
  const workStart = opts.workStart ?? 8 * 60;
  const workEnd = opts.workEnd ?? 18 * 60;
  const max = opts.max ?? 12;
  const n = views.length ? Math.min(...views.map((v) => v.length)) : 0;
  const base = Date.parse(`${startDay}T00:00:00Z`); // hora "local" de Brasília contada em UTC
  const nowLocal = now.getTime() - BRT_OFFSET_MS;
  const out: FreeBlock[] = [];
  let runStart = -1;
  let runDay = "";
  const flush = (endK: number) => {
    if (runStart < 0) return;
    const minutes = (endK - runStart) * intervalMin;
    if (minutes >= durationMin && out.length < max) {
      const s = new Date(base + runStart * intervalMin * 60_000).toISOString();
      const e = new Date(base + endK * intervalMin * 60_000).toISOString();
      out.push({ day: runDay, start: s.slice(11, 16), end: e.slice(11, 16), minutes });
    }
    runStart = -1;
  };
  for (let k = 0; k < n; k++) {
    const t = base + k * intervalMin * 60_000;
    const d = new Date(t);
    const day = d.toISOString().slice(0, 10);
    const minuteOfDay = d.getUTCHours() * 60 + d.getUTCMinutes();
    const weekday = d.getUTCDay();
    const free = weekday >= 1 && weekday <= 5 &&
      minuteOfDay >= workStart && minuteOfDay + intervalMin <= workEnd &&
      t >= nowLocal &&
      views.every((v) => FREE_CHARS.has(v[k]));
    if (free && runStart >= 0 && day !== runDay) flush(k);
    if (free && runStart < 0) {
      runStart = k;
      runDay = day;
    }
    if (!free) flush(k);
  }
  flush(n);
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Pessoas do diretório (participantes e horários livres)
// ---------------------------------------------------------------------------------------------------------------
export function peopleArg(args: Args, name = "pessoas", max = 20): string[] {
  const v = args[name];
  if (v === undefined || v === null || v === "") return [];
  const list = Array.isArray(v) ? v : typeof v === "string" ? v.split(/[,;\n]/) : null;
  if (!list) throw new M365ArgError(`${name} deve ser uma lista de nomes ou e-mails.`);
  const out = list.map((x) => (typeof x === "string" ? x.trim() : "")).filter(Boolean);
  if (out.length > max) throw new M365ArgError(`${name}: até ${max} pessoas.`);
  for (const p of out) if (p.length > 120) throw new M365ArgError(`${name}: nome ou e-mail longo demais.`);
  return [...new Set(out)];
}

export interface Person {
  name: string;
  email: string;
}

type Candidate = Person & { job_title: string | null };

export interface PeopleResult {
  resolved: Person[];
  ambiguous: { query: string; candidates: Candidate[] }[];
  // P54g: o nome inteiro não apareceu, mas o primeiro nome sim. Nunca resolve sozinho: o assistente pergunta.
  suggested: { query: string; candidates: Candidate[] }[];
  not_found: string[];
}

function norm(s: string): string {
  return s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
}

// Membros do diretório (sem convidados e sem quem não tem caixa de e-mail) cujo nome ou e-mail começa pelo termo.
async function searchMembers(token: string, term: string, fetchFn: FetchFn): Promise<Candidate[]> {
  const p = new URLSearchParams({
    $search: `"displayName:${term}" OR "mail:${term}"`,
    $select: "displayName,mail,jobTitle,userType",
    $top: "10",
    $count: "true",
  });
  const res = await graph<{ value?: Json[] }>(token, `/users?${qs(p)}`, { headers: { ConsistencyLevel: "eventual" } }, fetchFn);
  return (res.value ?? [])
    .filter((u) => String(u.userType ?? "Member").toLowerCase() !== "guest" && typeof u.mail === "string" && u.mail)
    .map((u) => ({ name: String(u.displayName ?? ""), email: String(u.mail).toLowerCase(), job_title: (u.jobTitle as string) ?? null }));
}

// Nome → e-mail no diretório da Ambiente (só membros, sem convidados). E-mail digitado passa direto. Um nome que
// bate exatamente com um só candidato resolve; senão a lista de candidatos volta para o assistente perguntar.
// P54g (16/12/2026): o nome de exibição no Entra ID pode não ter o sobrenome falado ("Iago - Ambiente Consulta"
// para "Iago Oliveira"). Sem resultado para o nome inteiro, busca pelo primeiro nome e devolve os candidatos.
export async function resolvePeople(token: string, queries: string[], fetchFn: FetchFn = fetch): Promise<PeopleResult> {
  const out: PeopleResult = { resolved: [], ambiguous: [], suggested: [], not_found: [] };
  for (const q of queries) {
    if (q.includes("@")) {
      if (!isEmail(q)) throw new M365ArgError(`E-mail inválido: ${q}`);
      out.resolved.push({ name: q, email: q.toLowerCase() });
      continue;
    }
    const term = searchTerm(q).replace(/:/g, " ");
    if (!term) {
      out.not_found.push(q);
      continue;
    }
    const members = await searchMembers(token, term, fetchFn);
    const exact = members.filter((m) => norm(m.name) === norm(q));
    if (members.length === 1) out.resolved.push({ name: members[0].name, email: members[0].email });
    else if (exact.length === 1) out.resolved.push({ name: exact[0].name, email: exact[0].email });
    else if (members.length > 1) out.ambiguous.push({ query: q, candidates: members });
    else {
      const first = term.split(" ")[0];
      const byFirst = first !== term && first.length >= 2 ? await searchMembers(token, first, fetchFn) : [];
      if (byFirst.length) out.suggested.push({ query: q, candidates: byFirst });
      else out.not_found.push(q);
    }
  }
  const seen = new Set<string>();
  out.resolved = out.resolved.filter((p) => !seen.has(p.email) && seen.add(p.email));
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Ferramentas de leitura (token da pessoa; myEmail para incluí-la nos horários livres)
// ---------------------------------------------------------------------------------------------------------------
const EVENT_SELECT =
  "id,subject,start,end,isAllDay,location,organizer,isOrganizer,attendees,isOnlineMeeting,onlineMeeting,responseStatus,showAs,isCancelled,bodyPreview";
const TEXT_BODY = `outlook.timezone="${GRAPH_TZ}", outlook.body-content-type="text"`;

export async function listEvents(token: string, args: Args, fetchFn: FetchFn = fetch, now = new Date()): Promise<Json> {
  const r = dayRange(args, { defaultDays: 7, maxDays: EVENTS_MAX_DAYS }, now);
  const p = new URLSearchParams({
    startDateTime: r.startIso,
    endDateTime: r.endIso,
    $select: EVENT_SELECT,
    $orderby: "start/dateTime",
    $top: String(EVENTS_MAX),
  });
  const res = await graph<{ value?: Json[]; "@odata.nextLink"?: string }>(token, `/me/calendarView?${qs(p)}`, {}, fetchFn);
  const events = (res.value ?? []).map((e) => shapeEvent(e));
  return { inicio: r.start, fim: r.end, count: events.length, truncated: Boolean(res["@odata.nextLink"]), events };
}

export async function getEvent(token: string, args: Args, fetchFn: FetchFn = fetch): Promise<Json> {
  const id = itemId(args, "evento_id")!;
  const e = await graph<Json>(token, `/me/events/${id}?$select=${EVENT_SELECT},body`, { headers: { Prefer: TEXT_BODY } }, fetchFn);
  return shapeEvent(e, true);
}

export async function freeBusy(token: string, myEmail: string, args: Args, fetchFn: FetchFn = fetch, now = new Date()): Promise<Json> {
  const queries = peopleArg(args);
  const r = dayRange(args, { defaultDays: 5, maxDays: FREE_MAX_DAYS }, now);
  const duration = intArg(args, "duracao_minutos", 15, 480, 60);
  const people = await resolvePeople(token, queries, fetchFn);
  if (people.ambiguous.length || people.suggested.length || people.not_found.length) {
    return {
      needs_choice: true,
      ambiguous: people.ambiguous,
      suggested: people.suggested,
      not_found: people.not_found,
      resolved: people.resolved,
    };
  }
  const schedules = [myEmail.toLowerCase(), ...people.resolved.map((p) => p.email).filter((e) => e !== myEmail.toLowerCase())];
  const interval = 30;
  const res = await graph<{ value?: Json[] }>(token, "/me/calendar/getSchedule", {
    method: "POST",
    body: {
      schedules,
      startTime: { dateTime: `${r.start}T00:00:00`, timeZone: GRAPH_TZ },
      endTime: { dateTime: `${addDays(r.end, 1)}T00:00:00`, timeZone: GRAPH_TZ },
      availabilityViewInterval: interval,
    },
  }, fetchFn);
  const views: string[] = [];
  const unavailable: string[] = [];
  for (const s of res.value ?? []) {
    if (s.error || typeof s.availabilityView !== "string") unavailable.push(String(s.scheduleId ?? ""));
    else views.push(s.availabilityView);
  }
  return {
    inicio: r.start,
    fim: r.end,
    duracao_minutos: duration,
    expediente: "dias úteis, 08:00 às 18:00 (Brasília)",
    participants: [{ name: "você", email: myEmail }, ...people.resolved],
    unavailable,
    free: freeBlocks(views, r.start, interval, duration, now),
  };
}

export async function listMail(token: string, args: Args, fetchFn: FetchFn = fetch): Promise<Json> {
  const q = mailQueryArgs(args);
  const res = await graph<{ value?: Json[] }>(token, mailListPath(q), {}, fetchFn);
  const list = q.search ? filterSearched(res.value ?? [], q) : (res.value ?? []);
  const messages = list.map(shapeMessageSummary);
  return { pasta: q.folder, count: messages.length, messages };
}

export async function getMail(token: string, args: Args, fetchFn: FetchFn = fetch): Promise<Json> {
  const id = itemId(args, "email_id")!;
  const m = await graph<Json>(token,
    `/me/messages/${id}?$select=id,subject,from,toRecipients,ccRecipients,receivedDateTime,body,hasAttachments,importance`,
    { headers: { Prefer: TEXT_BODY } }, fetchFn);
  const body = cleanText((m.body as Json | undefined)?.content, MAIL_BODY_MAX);
  let attachments: Json[] = [];
  if (m.hasAttachments === true) {
    const a = await graph<{ value?: Json[] }>(token, `/me/messages/${id}/attachments?$select=id,name,contentType,size,isInline`, {}, fetchFn);
    attachments = (a.value ?? []).map((x) => ({
      id: x.id,
      name: x.name ?? "",
      content_type: x.contentType ?? null,
      size: x.size ?? null,
      is_inline: x.isInline === true,
      kind: String(x["@odata.type"] ?? "").replace("#microsoft.graph.", ""),
    }));
  }
  const list = (v: unknown) => (Array.isArray(v) ? v.map(addr).filter(Boolean) : []);
  return {
    id: m.id,
    subject: m.subject ?? "",
    from: addr(m.from),
    to: list(m.toRecipients),
    cc: list(m.ccRecipients),
    received: brtStamp(m.receivedDateTime),
    importance: m.importance ?? null,
    body: body.text,
    body_truncated: body.truncated,
    attachments,
  };
}

export async function getAttachment(token: string, args: Args, fetchFn: FetchFn = fetch): Promise<Json> {
  const mid = itemId(args, "email_id")!;
  const aid = itemId(args, "anexo_id")!;
  const meta = await graph<Json>(token, `/me/messages/${mid}/attachments/${aid}?$select=id,name,contentType,size`, {}, fetchFn);
  const kind = String(meta["@odata.type"] ?? "");
  if (kind && kind !== "#microsoft.graph.fileAttachment") {
    throw new M365Error(400, "m365_unsupported", "Este anexo é um item do Outlook ou um link, não um arquivo. Peça para encaminhar o arquivo.");
  }
  if (Number(meta.size) > ATTACHMENT_MAX_BYTES) {
    throw new M365Error(413, "too_large", "O anexo passa de 10 MB. Peça para salvar o arquivo e enviar no Discord.");
  }
  const full = await graph<Json>(token, `/me/messages/${mid}/attachments/${aid}`, { timeoutMs: 60_000 }, fetchFn);
  if (typeof full.contentBytes !== "string") {
    throw new M365Error(400, "m365_unsupported", "A Microsoft não devolveu o conteúdo deste anexo.");
  }
  return { name: full.name ?? "anexo", content_type: full.contentType ?? null, size: full.size ?? null, content_b64: full.contentBytes };
}

// Transcrição da reunião do Teams de um evento: evento → joinUrl → reunião → transcrições → conteúdo (VTT).
// Sem transcricao_id, a mais recente. Exige reunião agendada, com transcrição ligada e ainda não expirada.
export async function getTranscript(token: string, args: Args, fetchFn: FetchFn = fetch): Promise<Json> {
  const eventId = itemId(args, "evento_id")!;
  const wanted = itemId(args, "transcricao_id", false);
  const ev = await graph<Json>(token, `/me/events/${eventId}?$select=subject,start,end,isOnlineMeeting,onlineMeeting`, {}, fetchFn);
  const joinUrl = ev.isOnlineMeeting === true ? (ev.onlineMeeting as Json | undefined)?.joinUrl : null;
  if (typeof joinUrl !== "string" || !joinUrl) {
    throw new M365Error(404, "m365_no_teams", "Este evento não é uma reunião do Teams, então não tem transcrição.");
  }
  const mq = new URLSearchParams({ $filter: `JoinWebUrl eq '${joinUrl.replace(/'/g, "''")}'` });
  const meetings = await graph<{ value?: Json[] }>(token, `/me/onlineMeetings?${qs(mq)}`, {}, fetchFn);
  const meetingId = meetings.value?.[0]?.id;
  if (typeof meetingId !== "string") {
    throw new M365Error(404, "m365_no_meeting", "Não achei a reunião do Teams deste evento na sua conta.");
  }
  const mid = encodeURIComponent(meetingId);
  const list = await graph<{ value?: Json[] }>(token, `/me/onlineMeetings/${mid}/transcripts`, {}, fetchFn);
  const transcripts = (list.value ?? [])
    .map((t) => ({ id: String(t.id ?? ""), created: brtStamp(t.createdDateTime), created_at: String(t.createdDateTime ?? "") }))
    .filter((t) => t.id)
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  if (!transcripts.length) {
    throw new M365Error(404, "m365_no_transcript",
      "Esta reunião não tem transcrição: ela não foi ligada durante a reunião, ou já expirou.");
  }
  const chosen = wanted ? transcripts.find((t) => encodeURIComponent(t.id) === wanted) : transcripts[0];
  if (!chosen) throw new M365Error(404, "m365_not_found", "Não achei essa transcrição; use um dos ids listados.");
  const path = `/me/onlineMeetings/${mid}/transcripts/${encodeURIComponent(chosen.id)}/content`;
  let content: string;
  let format = "vtt";
  try {
    content = await graph<string>(token, `${path}?$format=text/vtt`, { as: "text", timeoutMs: 60_000 }, fetchFn);
  } catch (e) {
    if (!(e instanceof M365Error) || e.code !== "m365_speaker_attribution") throw e;
    content = await graph<string>(token, path, {
      as: "text",
      timeoutMs: 60_000,
      headers: { Accept: "application/vnd.microsoft.graph.transcript+text" },
    }, fetchFn);
    format = "texto sem nomes";
  }
  const truncated = content.length > TRANSCRIPT_MAX;
  return {
    subject: ev.subject ?? "",
    start: localStamp((ev.start as Json | undefined)?.dateTime),
    end: localStamp((ev.end as Json | undefined)?.dateTime),
    transcript_id: chosen.id,
    created: chosen.created,
    transcripts: transcripts.map(({ id, created }) => ({ id, created })),
    format,
    truncated,
    content: truncated ? content.slice(0, TRANSCRIPT_MAX) : content,
  };
}

/** Ferramentas que precisam do token (todas menos m365_status, que só lê a linha da conexão). */
// Auditoria: datas, pasta, limites e ids entram no log; termo de busca, remetente e pessoas viram contagem,
// porque podem revelar o assunto. O conteúdo de e-mail, evento ou transcrição nunca chega aqui.
export function m365Loggable(args: Args): Args {
  const out: Args = { ...args };
  if (typeof out.busca === "string") {
    out.busca_chars = out.busca.length;
    delete out.busca;
  }
  if (typeof out.de === "string") {
    out.de_informado = true;
    delete out.de;
  }
  if ("pessoas" in out) {
    out.pessoas_count = Array.isArray(out.pessoas) ? out.pessoas.length : 1;
    delete out.pessoas;
  }
  return out;
}

export function runM365Read(tool: Exclude<M365Tool, "m365_status">, token: string, email: string, args: Args, fetchFn: FetchFn = fetch): Promise<Json> {
  switch (tool) {
    case "m365_list_events":
      return listEvents(token, args, fetchFn);
    case "m365_get_event":
      return getEvent(token, args, fetchFn);
    case "m365_free_busy":
      return freeBusy(token, email, args, fetchFn);
    case "m365_list_mail":
      return listMail(token, args, fetchFn);
    case "m365_get_mail":
      return getMail(token, args, fetchFn);
    case "m365_get_attachment":
      return getAttachment(token, args, fetchFn);
    case "m365_get_transcript":
      return getTranscript(token, args, fetchFn);
  }
}
