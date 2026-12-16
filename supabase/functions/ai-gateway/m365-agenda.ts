// Microsoft 365 no assistente (P54e): mudanças na agenda pelo fluxo de prévia do ai-gateway (propose → ✅ → commit).
// Três passos, todos com o token da própria pessoa:
// 1. validateM365Action confere os campos (puro).
// 2. prepareM365Action resolve participantes no diretório, lê o evento e monta o pedido ao Graph e a prévia. O que vai
//    para ai_pending_actions é exatamente o que o commit envia: nada é resolvido de novo depois do ✅.
// 3. executeM365Action aplica no Graph.
// Convites, atualizações e respostas saem pelo próprio Outlook da pessoa. E-mail avulso continua fora (sem Mail.Send).
// Horários em Brasília (deslocamento fixo de -03:00). Testes em m365-agenda.test.ts, com o Graph simulado.
import { graph, GRAPH_TZ } from "../_shared/m365.ts";
import { itemId, localStamp, M365ArgError, peopleArg, type PeopleResult, type Person, qs, resolvePeople } from "./m365.ts";
import { isIsoDate } from "./usage.ts";

export const M365_ACTIONS = ["m365_create_event", "m365_update_event", "m365_cancel_event", "m365_respond_event"] as const;
export type M365Action = (typeof M365_ACTIONS)[number];
export const isM365Action = (a: unknown): a is M365Action =>
  typeof a === "string" && (M365_ACTIONS as readonly string[]).includes(a);

const SUBJECT_MAX = 255;
const LOCATION_MAX = 255;
const DESCRIPTION_MAX = 4_000;
const MESSAGE_MAX = 1_000;
export const ATTENDEES_MAX = 30;
const DURATION_MIN = 5;
const DURATION_MAX = 12 * 60;
const DEFAULT_DURATION = 60;
const AHEAD_MAX_DAYS = 366;
const BRT_OFFSET_MS = 3 * 3_600_000;

type Args = Record<string, unknown>;
type Json = Record<string, unknown>;
type FetchFn = typeof fetch;

const ALLOWED: Record<M365Action, readonly string[]> = {
  m365_create_event: ["assunto", "inicio", "fim", "duracao_minutos", "participantes", "local", "descricao", "teams"],
  m365_update_event: ["evento_id", "assunto", "inicio", "fim", "local", "descricao", "adicionar_participantes", "remover_participantes"],
  m365_cancel_event: ["evento_id", "mensagem"],
  m365_respond_event: ["evento_id", "resposta", "mensagem", "avisar_organizador"],
};

// ---------------------------------------------------------------------------------------------------------------
// Validação (puro)
// ---------------------------------------------------------------------------------------------------------------
export interface CreateDraft {
  kind: "create";
  subject: string;
  start: string; // "AAAA-MM-DDTHH:MM", Brasília
  end: string;
  people: string[];
  location: string | null;
  description: string | null;
  teams: boolean;
}
export interface UpdateDraft {
  kind: "update";
  eventId: string;
  subject?: string;
  start?: string;
  end?: string;
  location?: string | null; // null = apagar
  description?: string | null;
  add: string[];
  remove: string[];
}
export interface CancelDraft {
  kind: "cancel";
  eventId: string;
  message: string | null;
}
export type Answer = "accept" | "decline" | "tentativelyAccept";
export interface RespondDraft {
  kind: "respond";
  eventId: string;
  answer: Answer;
  message: string | null;
  notify: boolean;
}
export type M365Draft = CreateDraft | UpdateDraft | CancelDraft | RespondDraft;

// undefined = ausente; null = vazio (só onde vazio quer dizer apagar).
function textArg(raw: Args, name: string, max: number): string | null | undefined {
  if (!(name in raw)) return undefined;
  const v = raw[name];
  if (v === null || v === undefined || (typeof v === "string" && v.trim() === "")) return null;
  if (typeof v !== "string") throw new M365ArgError(`${name} deve ser texto.`);
  const t = v.trim();
  if (t.length > max) throw new M365ArgError(`${name} deve ter até ${max} caracteres.`);
  return t;
}

function requiredText(raw: Args, name: string, max: number): string {
  const v = textArg(raw, name, max);
  if (!v) throw new M365ArgError(`Informe ${name}.`);
  return v;
}

function boolArg(raw: Args, name: string, fallback: boolean): boolean {
  const v = raw[name];
  if (v === undefined || v === null || v === "") return fallback;
  if (v === true || v === "true" || v === "sim") return true;
  if (v === false || v === "false" || v === "não" || v === "nao") return false;
  throw new M365ArgError(`${name} deve ser sim ou não.`);
}

const LOCAL_RE = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})(?::00)?$/;

// Data e hora de Brasília: "2026-12-15 10:00" ou "2026-12-15T10:00" → "2026-12-15T10:00".
export function localArg(raw: Args, name: string): string | undefined {
  const v = raw[name];
  if (v === undefined || v === null || v === "") return undefined;
  const m = typeof v === "string" ? LOCAL_RE.exec(v.trim()) : null;
  if (!m || !isIsoDate(m[1]) || Number(m[2]) > 23 || Number(m[3]) > 59) {
    throw new M365ArgError(`${name} deve estar no formato AAAA-MM-DD HH:MM (horário de Brasília).`);
  }
  return `${m[1]}T${m[2]}:${m[3]}`;
}

export const instant = (local: string): number => Date.parse(`${local}:00-03:00`);
export const toLocal = (ms: number): string => new Date(ms - BRT_OFFSET_MS).toISOString().slice(0, 16);
export const addMinutes = (local: string, min: number): string => toLocal(instant(local) + min * 60_000);

function durationArg(raw: Args): number {
  const v = raw.duracao_minutos;
  if (v === undefined || v === null || v === "") return DEFAULT_DURATION;
  const n = typeof v === "string" ? Number(v) : v;
  if (typeof n !== "number" || !Number.isInteger(n) || n < DURATION_MIN || n > DURATION_MAX) {
    throw new M365ArgError(`duracao_minutos deve ser um número inteiro de ${DURATION_MIN} a ${DURATION_MAX}.`);
  }
  return n;
}

// Período de um evento: fim depois do início, até 12 horas, ainda não terminado e até um ano à frente.
export function checkSpan(start: string, end: string, now = new Date()): void {
  const s = instant(start);
  const e = instant(end);
  if (e <= s) throw new M365ArgError("O fim deve ser depois do início.");
  if (e - s > DURATION_MAX * 60_000) throw new M365ArgError("O evento pode durar até 12 horas.");
  if (e <= now.getTime()) throw new M365ArgError("Esse horário já passou.");
  if (s > now.getTime() + AHEAD_MAX_DAYS * 86_400_000) throw new M365ArgError("Marque com até um ano de antecedência.");
}

const ANSWERS: Record<string, Answer> = {
  aceitar: "accept", aceito: "accept", sim: "accept",
  recusar: "decline", recuso: "decline", "não": "decline", nao: "decline",
  talvez: "tentativelyAccept",
};

export function validateM365Action(action: M365Action, raw: Args, now = new Date()): M365Draft {
  const extra = Object.keys(raw).filter((k) => !ALLOWED[action].includes(k));
  if (extra.length) throw new M365ArgError(`Campos não permitidos: ${extra.join(", ")}.`);
  switch (action) {
    case "m365_create_event": {
      const start = localArg(raw, "inicio");
      if (!start) throw new M365ArgError("Informe inicio (AAAA-MM-DD HH:MM, horário de Brasília).");
      const fim = localArg(raw, "fim");
      if (fim && "duracao_minutos" in raw) throw new M365ArgError("Informe fim ou duracao_minutos, não os dois.");
      const end = fim ?? addMinutes(start, durationArg(raw));
      checkSpan(start, end, now);
      return {
        kind: "create",
        subject: requiredText(raw, "assunto", SUBJECT_MAX),
        start,
        end,
        people: peopleArg(raw, "participantes", ATTENDEES_MAX),
        location: textArg(raw, "local", LOCATION_MAX) ?? null,
        description: textArg(raw, "descricao", DESCRIPTION_MAX) ?? null,
        teams: boolArg(raw, "teams", true),
      };
    }
    case "m365_update_event": {
      const d: UpdateDraft = {
        kind: "update",
        eventId: itemId(raw, "evento_id")!,
        add: peopleArg(raw, "adicionar_participantes", ATTENDEES_MAX),
        remove: peopleArg(raw, "remover_participantes", ATTENDEES_MAX),
      };
      const subject = textArg(raw, "assunto", SUBJECT_MAX);
      if (subject === null) throw new M365ArgError("O assunto não pode ficar vazio.");
      if (subject !== undefined) d.subject = subject;
      const start = localArg(raw, "inicio");
      const end = localArg(raw, "fim");
      if (start) d.start = start;
      if (end) d.end = end;
      const location = textArg(raw, "local", LOCATION_MAX);
      if (location !== undefined) d.location = location;
      const description = textArg(raw, "descricao", DESCRIPTION_MAX);
      if (description !== undefined) d.description = description;
      const changes = [d.subject, d.start, d.end, d.location, d.description].filter((x) => x !== undefined).length +
        d.add.length + d.remove.length;
      if (!changes) throw new M365ArgError("Informe ao menos uma mudança.");
      return d;
    }
    case "m365_cancel_event":
      return { kind: "cancel", eventId: itemId(raw, "evento_id")!, message: textArg(raw, "mensagem", MESSAGE_MAX) ?? null };
    case "m365_respond_event": {
      const r = textArg(raw, "resposta", 20);
      const answer = r ? ANSWERS[r.toLowerCase()] : undefined;
      if (!answer) throw new M365ArgError("resposta deve ser aceitar, recusar ou talvez.");
      return {
        kind: "respond",
        eventId: itemId(raw, "evento_id")!,
        answer,
        message: textArg(raw, "mensagem", MESSAGE_MAX) ?? null,
        notify: boolArg(raw, "avisar_organizador", true),
      };
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Prévia (texto que a pessoa confirma com ✅)
// ---------------------------------------------------------------------------------------------------------------
const WEEKDAYS = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];

function dayLabel(local: string): string {
  const date = local.slice(0, 10);
  const wd = WEEKDAYS[new Date(`${date}T12:00:00Z`).getUTCDay()];
  return `${wd} ${date.slice(8, 10)}/${date.slice(5, 7)}/${date.slice(0, 4)}`;
}

// "ter 15/12/2026, 10:00 às 11:00"; dias diferentes: "ter 15/12/2026, 22:00 até qua 16/12/2026, 01:00".
export function whenLabel(start: string, end: string, allDay = false): string {
  if (allDay) return `${dayLabel(start)}, dia inteiro`;
  if (start.slice(0, 10) === end.slice(0, 10)) return `${dayLabel(start)}, ${start.slice(11, 16)} às ${end.slice(11, 16)}`;
  return `${dayLabel(start)}, ${start.slice(11, 16)} até ${dayLabel(end)}, ${end.slice(11, 16)}`;
}

const quote = (text: string, max = 120) => `“${text.length > max ? `${text.slice(0, max)}…` : text}”`;

export function personLabel(p: Person): string {
  return p.name && p.name.toLowerCase() !== p.email.toLowerCase() ? `${p.name} (${p.email})` : p.email;
}

const people = (list: Person[]) => list.map(personLabel).join(", ");

// Nome ambíguo ou fora do diretório: nada é proposto, e o assistente pergunta qual é.
export function assertResolved(r: PeopleResult): void {
  const parts: string[] = [];
  const options = (cs: PeopleResult["ambiguous"][number]["candidates"]) =>
    cs.slice(0, 5).map((c) => `${c.name} <${c.email}>${c.job_title ? ` (${c.job_title})` : ""}`).join("; ");
  for (const a of r.ambiguous) {
    parts.push(`Há mais de uma pessoa para "${a.query}": ${options(a.candidates)}.`);
  }
  // P54g: achado só pelo primeiro nome; nem com um candidato só a pessoa é escolhida por conta própria.
  for (const s of r.suggested) {
    parts.push(`Não achei "${s.query}" pelo nome completo; pelo primeiro nome há: ${options(s.candidates)}.`);
  }
  if (r.not_found.length) {
    parts.push(`Não achei no diretório da Ambiente: ${r.not_found.map((q) => `"${q}"`).join(", ")}.`);
  }
  if (parts.length) throw new M365ArgError(`${parts.join(" ")} Pergunte qual é e proponha de novo com o e-mail.`);
}

// ---------------------------------------------------------------------------------------------------------------
// Graph: evento atual e conflitos
// ---------------------------------------------------------------------------------------------------------------
const EVENT_SELECT =
  "id,subject,start,end,isAllDay,location,organizer,isOrganizer,attendees,isOnlineMeeting,onlineMeeting,responseStatus," +
  "responseRequested,showAs,isCancelled,type";

interface EventInfo {
  subject: string;
  start: string; // "AAAA-MM-DDTHH:MM"
  end: string;
  allDay: boolean;
  isOrganizer: boolean;
  cancelled: boolean;
  type: string;
  responseRequested: boolean;
  organizer: Person | null;
  attendees: { emailAddress: { address: string; name: string }; type: string }[];
}

function asPerson(v: unknown): Person | null {
  const e = (v as { emailAddress?: { name?: unknown; address?: unknown } } | null)?.emailAddress;
  if (!e || typeof e.address !== "string" || !e.address) return null;
  return { name: String(e.name ?? ""), email: e.address.toLowerCase() };
}

const localOf = (v: unknown) => (localStamp((v as Json | undefined)?.dateTime) ?? "").replace(" ", "T");

export async function readEvent(token: string, eventId: string, fetchFn: FetchFn = fetch): Promise<EventInfo> {
  const e = await graph<Json>(token, `/me/events/${eventId}?$select=${EVENT_SELECT}`, {}, fetchFn);
  const attendees = (Array.isArray(e.attendees) ? e.attendees as Json[] : [])
    .map((a) => ({ p: asPerson(a), type: String(a.type ?? "required") }))
    .filter((a): a is { p: Person; type: string } => a.p !== null)
    .map((a) => ({ emailAddress: { address: a.p.email, name: a.p.name }, type: a.type }));
  return {
    subject: String(e.subject ?? ""),
    start: localOf(e.start),
    end: localOf(e.end),
    allDay: e.isAllDay === true,
    isOrganizer: e.isOrganizer === true,
    cancelled: e.isCancelled === true,
    type: String(e.type ?? "singleInstance"),
    responseRequested: e.responseRequested !== false,
    organizer: asPerson(e.organizer),
    attendees,
  };
}

// Compromissos da própria pessoa que se sobrepõem ao período (ocupado, provisório ou fora do escritório). Só um aviso
// na prévia: se a consulta falhar, a prévia sai sem ele.
export async function ownConflicts(
  token: string,
  start: string,
  end: string,
  exceptId: string | null,
  fetchFn: FetchFn = fetch,
): Promise<string[]> {
  try {
    const p = new URLSearchParams({
      startDateTime: `${start}:00-03:00`,
      endDateTime: `${end}:00-03:00`,
      $select: "id,subject,start,end,isAllDay,showAs,isCancelled",
      $top: "10",
    });
    const res = await graph<{ value?: Json[] }>(token, `/me/calendarView?${qs(p)}`, {}, fetchFn);
    return (res.value ?? [])
      .filter((e) => e.isCancelled !== true && e.showAs !== "free" && e.isAllDay !== true)
      .filter((e) => !exceptId || encodeURIComponent(String(e.id)) !== exceptId)
      .filter((e) => localOf(e.start) < end && localOf(e.end) > start)
      .map((e) => `${quote(String(e.subject ?? ""), 60)} (${localOf(e.start).slice(11)}–${localOf(e.end).slice(11)})`);
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Preparação: o pedido ao Graph (params) e a prévia (summary)
// ---------------------------------------------------------------------------------------------------------------
export type M365Op =
  | { op: "create"; body: Json }
  | { op: "update"; event_id: string; patch: Json }
  | { op: "cancel"; event_id: string; comment: string }
  | { op: "delete"; event_id: string }
  | { op: Answer; event_id: string; comment: string; send: boolean };

export interface Prepared {
  params: M365Op;
  summary: string;
}

const slot = (local: string) => ({ dateTime: `${local}:00`, timeZone: GRAPH_TZ });

function norm(s: string): string {
  return s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
}

function usable(ev: EventInfo, now: Date): void {
  if (ev.cancelled) throw new M365ArgError("Esse evento já foi cancelado.");
  if (ev.type === "seriesMaster") {
    throw new M365ArgError("Esse id é da série inteira. Use o id de uma ocorrência, devolvido pela listagem da agenda.");
  }
  if (ev.end && instant(ev.end) <= now.getTime()) throw new M365ArgError("Esse evento já terminou.");
}

export async function prepareM365Action(
  token: string,
  myEmail: string,
  draft: M365Draft,
  fetchFn: FetchFn = fetch,
  now = new Date(),
): Promise<Prepared> {
  const me = myEmail.toLowerCase();
  switch (draft.kind) {
    case "create": {
      const found = await resolvePeople(token, draft.people, fetchFn);
      assertResolved(found);
      const guests = found.resolved.filter((p) => p.email !== me);
      const conflicts = await ownConflicts(token, draft.start, draft.end, null, fetchFn);
      const body: Json = {
        subject: draft.subject,
        start: slot(draft.start),
        end: slot(draft.end),
        attendees: guests.map((p) => ({ emailAddress: { address: p.email, name: p.name }, type: "required" })),
      };
      if (draft.location) body.location = { displayName: draft.location };
      if (draft.description) body.body = { contentType: "text", content: draft.description };
      if (draft.teams) {
        body.isOnlineMeeting = true;
        body.onlineMeetingProvider = "teamsForBusiness";
      }
      const lines = [
        `Criar na sua agenda do Outlook o evento ${quote(draft.subject, SUBJECT_MAX)}`,
        `• Quando: ${whenLabel(draft.start, draft.end)} (Brasília)`,
        `• Teams: ${draft.teams ? "sim, com link da reunião" : "não"}`,
      ];
      if (draft.location) lines.push(`• Local: ${draft.location}`);
      if (guests.length) lines.push(`• Participantes: ${people(guests)}`);
      if (draft.description) lines.push(`• Descrição: ${quote(draft.description, 300)}`);
      if (conflicts.length) lines.push(`• Atenção, conflita com: ${conflicts.join("; ")}`);
      lines.push(
        guests.length
          ? `Os convites serão enviados para: ${guests.map((p) => p.email).join(", ")}`
          : "Sem convidados: o evento fica só na sua agenda.",
      );
      return { params: { op: "create", body }, summary: lines.join("\n") };
    }

    case "update": {
      const ev = await readEvent(token, draft.eventId, fetchFn);
      usable(ev, now);
      if (!ev.isOrganizer) {
        throw new M365ArgError("Só quem organizou pode alterar este evento. Você pode aceitar, recusar ou responder talvez.");
      }
      const patch: Json = {};
      const lines: string[] = [];
      if (draft.subject !== undefined && draft.subject !== ev.subject) {
        patch.subject = draft.subject;
        lines.push(`• Assunto: ${quote(draft.subject, SUBJECT_MAX)}`);
      }
      let start = ev.start;
      let end = ev.end;
      if (draft.start !== undefined || draft.end !== undefined) {
        if (ev.allDay) throw new M365ArgError("Evento de dia inteiro: mude o horário pelo Outlook.");
        const minutes = (instant(ev.end) - instant(ev.start)) / 60_000;
        start = draft.start ?? ev.start;
        end = draft.end ?? (draft.start ? addMinutes(draft.start, minutes) : ev.end);
        checkSpan(start, end, now);
        if (start !== ev.start || end !== ev.end) {
          patch.start = slot(start);
          patch.end = slot(end);
          lines.push(`• Quando: ${whenLabel(start, end)} (Brasília)`);
        }
      }
      if (draft.location !== undefined) {
        patch.location = { displayName: draft.location ?? "" };
        lines.push(draft.location ? `• Local: ${draft.location}` : "• Local: apagado");
      }
      if (draft.description !== undefined) {
        patch.body = { contentType: "text", content: draft.description ?? "" };
        lines.push(draft.description ? `• Descrição: ${quote(draft.description, 300)}` : "• Descrição: apagada");
      }

      let attendees = ev.attendees;
      const removed: Person[] = [];
      for (const q of draft.remove) {
        const nq = norm(q);
        const hits = attendees.filter((a) =>
          q.includes("@") ? a.emailAddress.address === q.toLowerCase() : norm(a.emailAddress.name).includes(nq)
        );
        if (hits.length === 0) throw new M365ArgError(`"${q}" não está entre os participantes deste evento.`);
        if (hits.length > 1) {
          throw new M365ArgError(`Há mais de um participante para "${q}": ${hits.map((h) => h.emailAddress.address).join(", ")}. Use o e-mail.`);
        }
        removed.push({ name: hits[0].emailAddress.name, email: hits[0].emailAddress.address });
        attendees = attendees.filter((a) => a !== hits[0]);
      }
      const found = await resolvePeople(token, draft.add, fetchFn);
      assertResolved(found);
      const present = new Set(attendees.map((a) => a.emailAddress.address));
      const added = found.resolved.filter((p) => p.email !== me && !present.has(p.email));
      if (attendees.length + added.length > ATTENDEES_MAX) throw new M365ArgError(`O evento pode ter até ${ATTENDEES_MAX} participantes por aqui.`);
      if (added.length || removed.length) {
        attendees = [...attendees, ...added.map((p) => ({ emailAddress: { address: p.email, name: p.name }, type: "required" }))];
        patch.attendees = attendees;
        if (added.length) lines.push(`• Entram: ${people(added)}`);
        if (removed.length) lines.push(`• Saem: ${people(removed)}`);
      }
      if (!Object.keys(patch).length) throw new M365ArgError("Nada muda: os valores pedidos são iguais aos atuais.");
      if (patch.start) {
        const conflicts = await ownConflicts(token, start, end, draft.eventId, fetchFn);
        if (conflicts.length) lines.push(`• Atenção, conflita com: ${conflicts.join("; ")}`);
      }
      const to = attendees.map((a) => a.emailAddress.address);
      lines.push(to.length ? `A atualização será enviada para: ${to.join(", ")}` : "Sem convidados: muda só na sua agenda.");
      if (removed.length) lines.push(`Quem sai deixa de ter o evento: ${removed.map((p) => p.email).join(", ")}`);
      const head = `Alterar o evento ${quote(ev.subject || "(sem assunto)", SUBJECT_MAX)} de ${whenLabel(ev.start, ev.end, ev.allDay)}`;
      return { params: { op: "update", event_id: draft.eventId, patch }, summary: [head, ...lines].join("\n") };
    }

    case "cancel": {
      const ev = await readEvent(token, draft.eventId, fetchFn);
      usable(ev, now);
      const when = whenLabel(ev.start, ev.end, ev.allDay);
      const title = quote(ev.subject || "(sem assunto)", SUBJECT_MAX);
      const note = draft.message ? [`• Mensagem: ${quote(draft.message, 300)}`] : [];
      if (ev.isOrganizer && ev.attendees.length) {
        const to = ev.attendees.map((a) => a.emailAddress.address);
        return {
          params: { op: "cancel", event_id: draft.eventId, comment: draft.message ?? "" },
          summary: [`Cancelar o evento ${title} de ${when}`, ...note, `O cancelamento será enviado para: ${to.join(", ")}`].join("\n"),
        };
      }
      if (ev.isOrganizer) {
        if (draft.message) throw new M365ArgError("Este evento não tem convidados: não há a quem mandar a mensagem.");
        return {
          params: { op: "delete", event_id: draft.eventId },
          summary: [`Tirar da sua agenda o evento ${title} de ${when}`, "Sem convidados. Ele vai para os Itens Excluídos do Outlook."].join("\n"),
        };
      }
      const org = ev.organizer;
      const send = ev.responseRequested;
      return {
        params: { op: "decline", event_id: draft.eventId, comment: draft.message ?? "", send },
        summary: [
          `Recusar o convite ${title}${org ? ` de ${personLabel(org)}` : ""} para ${when}`,
          ...note,
          send && org ? `A recusa será enviada para: ${org.email}` : "O organizador não pediu resposta: a recusa fica só na sua agenda.",
        ].join("\n"),
      };
    }

    case "respond": {
      const ev = await readEvent(token, draft.eventId, fetchFn);
      usable(ev, now);
      if (ev.isOrganizer) {
        throw new M365ArgError("Você organizou este evento: não há convite para responder. Para desmarcar, cancele o evento.");
      }
      const head = { accept: "Aceitar o convite", decline: "Recusar o convite", tentativelyAccept: "Responder talvez ao convite" }[
        draft.answer
      ];
      const org = ev.organizer;
      const send = draft.notify && ev.responseRequested;
      const lines = [
        `${head} ${quote(ev.subject || "(sem assunto)", SUBJECT_MAX)}${org ? ` de ${personLabel(org)}` : ""} para ${
          whenLabel(ev.start, ev.end, ev.allDay)
        }`,
      ];
      if (draft.message && send) lines.push(`• Mensagem: ${quote(draft.message, 300)}`);
      lines.push(send && org ? `A resposta será enviada para: ${org.email}` : "Sem aviso ao organizador: a resposta fica só na sua agenda.");
      return {
        params: { op: draft.answer, event_id: draft.eventId, comment: send ? draft.message ?? "" : "", send },
        summary: lines.join("\n"),
      };
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Execução, depois do ✅
// ---------------------------------------------------------------------------------------------------------------
export interface Executed {
  id: string;
  join_url?: string | null;
  web_link?: string | null;
}

// transactionId = id da prévia: se a chamada for repetida, o Graph não cria o evento duas vezes.
export async function executeM365Action(token: string, params: M365Op, pendingId: string, fetchFn: FetchFn = fetch): Promise<Executed> {
  switch (params.op) {
    case "create": {
      const res = await graph<Json>(token, "/me/events", { method: "POST", body: { ...params.body, transactionId: pendingId } }, fetchFn);
      return {
        id: String(res.id ?? ""),
        join_url: ((res.onlineMeeting as Json | null | undefined)?.joinUrl as string | undefined) ?? null,
        web_link: (res.webLink as string | undefined) ?? null,
      };
    }
    case "update":
      await graph(token, `/me/events/${params.event_id}`, { method: "PATCH", body: params.patch }, fetchFn);
      return { id: decodeURIComponent(params.event_id) };
    case "cancel":
      await graph(token, `/me/events/${params.event_id}/cancel`, { method: "POST", body: { comment: params.comment } }, fetchFn);
      return { id: decodeURIComponent(params.event_id) };
    case "delete":
      await graph(token, `/me/events/${params.event_id}`, { method: "DELETE" }, fetchFn);
      return { id: decodeURIComponent(params.event_id) };
    case "accept":
    case "decline":
    case "tentativelyAccept":
      await graph(token, `/me/events/${params.event_id}/${params.op}`, {
        method: "POST",
        body: { comment: params.comment, sendResponse: params.send },
      }, fetchFn);
      return { id: decodeURIComponent(params.event_id) };
  }
}

// Auditoria da proposta: só os nomes dos campos, datas, resposta e contagens. Assunto, local, descrição, mensagem e
// participantes não entram no log.
export function m365WriteLoggable(args: Args): Args {
  const raw = args.params && typeof args.params === "object" && !Array.isArray(args.params) ? args.params as Args : {};
  const out: Args = { action: args.action, fields: Object.keys(raw).sort() };
  for (const k of ["inicio", "fim", "duracao_minutos", "resposta", "teams"]) if (k in raw) out[k] = raw[k];
  for (const k of ["participantes", "adicionar_participantes", "remover_participantes"]) {
    if (k in raw) out[`${k}_count`] = Array.isArray(raw[k]) ? (raw[k] as unknown[]).length : 1;
  }
  return out;
}
