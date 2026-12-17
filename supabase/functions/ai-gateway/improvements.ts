// P41b: registro das melhorias do bot P20 (tabela ai_improvements, P41a).
// Funções puras (sem banco), testadas em improvements.test.ts com `deno test`:
// - rotina (service_role): argumentos de routine_save_improvements e routine_sync_improvements, linhas a gravar e o
//   corte das propostas que ainda sincronizam o ✅ (30 dias);
// - assistente (sessão do usuário): filtros de list_improvements, validação do lote de update_improvements, o texto
//   da prévia e a visão de cada linha (com o link da mensagem na DM).
import { addDays, isIsoDate } from "./usage.ts";

export const IMPROVEMENT_STATUS = ["proposta", "aprovada", "no_roadmap", "concluida", "descartada"] as const;
// O assistente não volta uma melhoria para "proposta": isso é só a retirada do ✅ na DM (trigger da P41a).
export const USER_STATUS = ["aprovada", "no_roadmap", "concluida", "descartada"] as const;
export type ImprovementStatus = (typeof IMPROVEMENT_STATUS)[number];
export type UserStatus = (typeof USER_STATUS)[number];

export const STATUS_LABEL: Record<ImprovementStatus, string> = {
  proposta: "proposta (aguarda ✅)",
  aprovada: "aprovada",
  no_roadmap: "no roadmap",
  concluida: "concluída",
  descartada: "descartada",
};

export const SAVE_MAX = 20; // posições por dia (o bot manda até 8)
export const SYNC_MAX = 300; // itens por lista em routine_sync_improvements
export const UPDATE_MAX = 30; // itens por prévia do assistente, como o lote de tarefas
export const OPEN_LIMIT = 300; // registradas devolvidas à rotina
export const LIST_LIMIT = 100; // linhas devolvidas ao assistente
export const PENDING_SYNC_DAYS = 30; // propostas com mais de 30 dias não sincronizam mais o ✅
export const MAX_OCCURRENCES = 1000;

const CODE_RE = /^M-(\d{8})-(\d{1,2})$/;
const ITEM_RE = /^([A-Za-z]{1,2})(\d{1,3})([A-Za-z]?)$/;
const SNOWFLAKE_RE = /^\d{17,20}$/;

export class ImprovementError extends Error {}

type Args = Record<string, unknown>;

// "2026-12-16", 2 → "M-20261216-2"
export function improvementCode(day: string, position: number): string {
  return `M-${day.replaceAll("-", "")}-${position}`;
}

// " m-20261216-2 " → "M-20261216-2"; fora do formato → null.
export function parseImprovementCode(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim().toUpperCase();
  const m = CODE_RE.exec(s);
  if (!m || Number(m[2]) < 1 || !isIsoDate(`${m[1].slice(0, 4)}-${m[1].slice(4, 6)}-${m[1].slice(6, 8)}`)) return null;
  return s;
}

// "p63" → "P63", "P41A" → "P41a", "e6" → "E6"; fora do formato → null.
export function parseRoadmapItem(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const m = ITEM_RE.exec(v.trim());
  return m ? `${m[1].toUpperCase()}${m[2]}${m[3].toLowerCase()}` : null;
}

export const messageLink = (channelId: string | null, messageId: string | null) =>
  channelId && messageId ? `https://discord.com/channels/@me/${channelId}/${messageId}` : null;

function text(raw: Args, name: string, max: number, label: string, required: true): string;
function text(raw: Args, name: string, max: number, label: string, required: false): string | null;
function text(raw: Args, name: string, max: number, label: string, required: boolean): string | null {
  const v = raw[name];
  if (v === undefined || v === null || (typeof v === "string" && v.trim() === "")) {
    if (required) throw new ImprovementError(`${label}: informe ${name}.`);
    return null;
  }
  if (typeof v !== "string") throw new ImprovementError(`${label}: ${name} deve ser texto.`);
  const s = v.trim();
  if (s.length > max) throw new ImprovementError(`${label}: ${name} deve ter até ${max} caracteres.`);
  return s;
}

function snowflake(v: unknown, label: string, name: string): string {
  if (typeof v !== "string" || !SNOWFLAKE_RE.test(v)) throw new ImprovementError(`${label}: ${name} inválido.`);
  return v;
}

function count(v: unknown, label: string, name: string): number {
  if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > MAX_OCCURRENCES) {
    throw new ImprovementError(`${label}: ${name} deve ser inteiro de 1 a ${MAX_OCCURRENCES}.`);
  }
  return v;
}

function day(v: unknown, today: string, label: string): string {
  if (typeof v !== "string" || !isIsoDate(v)) throw new ImprovementError(`${label}: dia deve estar no formato AAAA-MM-DD.`);
  if (v > today) throw new ImprovementError(`${label}: dia no futuro.`);
  return v;
}

function list(raw: unknown, name: string, max: number): unknown[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.length > max) throw new ImprovementError(`${name} deve ser uma lista de até ${max} itens.`);
  return raw;
}

function object(item: unknown, label: string): Args {
  if (!item || typeof item !== "object" || Array.isArray(item)) throw new ImprovementError(`${label}: formato inválido.`);
  return item as Args;
}

// --- Rotina: gravar as melhorias de um dia ------------------------------------------------------------------

export type SaveItem = {
  title: string;
  category: string;
  occurrences: number;
  proposal: string;
  evidence: string | null;
  message_id: string | null;
  approved: boolean;
};
export type SaveArgs = { day: string; channel_id: string | null; items: SaveItem[] };

// { day, channel_id?, items: [{ title, category, occurrences, proposal, evidence?, message_id?, approved? }] }.
// message_id e approved servem à importação do histórico da DM (P41c).
export function parseSaveArgs(args: Args, today: string): SaveArgs {
  const d = day(args.day, today, "day");
  const channel_id = args.channel_id === undefined || args.channel_id === null
    ? null
    : snowflake(args.channel_id, "channel_id", "channel_id");
  const raw = args.items;
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > SAVE_MAX) {
    throw new ImprovementError(`items deve ter de 1 a ${SAVE_MAX} melhorias.`);
  }
  const items = raw.map((entry, i) => {
    const label = `Melhoria ${i + 1}`;
    const it = object(entry, label);
    const message_id = it.message_id === undefined || it.message_id === null ? null : snowflake(it.message_id, label, "message_id");
    if (message_id && !channel_id) throw new ImprovementError(`${label}: message_id exige channel_id.`);
    if (it.approved !== undefined && typeof it.approved !== "boolean") throw new ImprovementError(`${label}: approved deve ser verdadeiro ou falso.`);
    return {
      title: text(it, "title", 120, label, true),
      category: text(it, "category", 40, label, true),
      occurrences: it.occurrences === undefined ? 1 : count(it.occurrences, label, "occurrences"),
      proposal: text(it, "proposal", 800, label, true),
      evidence: text(it, "evidence", 400, label, false),
      message_id,
      approved: it.approved === true,
    };
  });
  return { day: d, channel_id, items };
}

// Linhas a inserir: código pela posição na DM (1, 2, ...); importada com ✅ já entra aprovada.
export function saveRows(a: SaveArgs, nowIso: string): Record<string, unknown>[] {
  return a.items.map((it, i) => ({
    code: improvementCode(a.day, i + 1),
    day: a.day,
    position: i + 1,
    title: it.title,
    category: it.category,
    proposal: it.proposal,
    evidence: it.evidence,
    occurrences: it.occurrences,
    last_seen_on: a.day,
    status: it.approved ? "aprovada" : "proposta",
    approved_at: it.approved ? nowIso : null,
    discord_channel_id: it.message_id ? a.channel_id : null,
    discord_message_id: it.message_id,
  }));
}

// --- Rotina: sincronizar mensagens, ✅ e repetições ---------------------------------------------------------

export type SyncArgs = {
  posted: { code: string; channel_id: string; message_id: string }[];
  approvals: { code: string; approved: boolean }[];
  repeats: { code: string; occurrences: number; day: string }[];
};

// { posted?: [{ code, channel_id, message_id }], approvals?: [{ code, approved }], repeats?: [{ code, occurrences, day }] }
export function parseSyncArgs(args: Args, today: string): SyncArgs {
  const code = (v: unknown, label: string) => {
    const c = parseImprovementCode(v);
    if (!c) throw new ImprovementError(`${label}: code inválido (ex.: M-20261216-2).`);
    return c;
  };
  const posted = list(args.posted, "posted", SYNC_MAX).map((e, i) => {
    const label = `posted ${i + 1}`;
    const it = object(e, label);
    return {
      code: code(it.code, label),
      channel_id: snowflake(it.channel_id, label, "channel_id"),
      message_id: snowflake(it.message_id, label, "message_id"),
    };
  });
  const approvals = list(args.approvals, "approvals", SYNC_MAX).map((e, i) => {
    const label = `approvals ${i + 1}`;
    const it = object(e, label);
    if (typeof it.approved !== "boolean") throw new ImprovementError(`${label}: approved deve ser verdadeiro ou falso.`);
    return { code: code(it.code, label), approved: it.approved };
  });
  const repeats = list(args.repeats, "repeats", SYNC_MAX).map((e, i) => {
    const label = `repeats ${i + 1}`;
    const it = object(e, label);
    return { code: code(it.code, label), occurrences: count(it.occurrences, label, "occurrences"), day: day(it.day, today, label) };
  });
  if (!posted.length && !approvals.length && !repeats.length) {
    throw new ImprovementError("Informe posted, approvals ou repeats.");
  }
  return { posted, approvals, repeats };
}

// Propostas a partir deste dia ainda sincronizam o ✅ e entram na lista de registradas da rotina.
export const pendingCutoff = (today: string) => addDays(today, -PENDING_SYNC_DAYS);

// --- Assistente: listar -------------------------------------------------------------------------------------

export type ListArgs = { status: ImprovementStatus | null; since: string | null; code: string | null };

export function parseListArgs(args: Args): ListArgs {
  let status: ImprovementStatus | null = null;
  if (args.status !== undefined && args.status !== null && args.status !== "") {
    if (typeof args.status !== "string" || !(IMPROVEMENT_STATUS as readonly string[]).includes(args.status)) {
      throw new ImprovementError(`status inválido (${IMPROVEMENT_STATUS.join(", ")}).`);
    }
    status = args.status as ImprovementStatus;
  }
  let since: string | null = null;
  if (args.since !== undefined && args.since !== null && args.since !== "") {
    if (typeof args.since !== "string" || !isIsoDate(args.since)) throw new ImprovementError("since deve estar no formato AAAA-MM-DD.");
    since = args.since;
  }
  let code: string | null = null;
  if (args.code !== undefined && args.code !== null && args.code !== "") {
    code = parseImprovementCode(args.code);
    if (!code) throw new ImprovementError("code inválido (ex.: M-20261216-2).");
  }
  return { status, since, code };
}

export type ImprovementRow = {
  code: string;
  day: string;
  title: string;
  category: string;
  proposal: string;
  evidence: string | null;
  occurrences: number;
  last_seen_on: string;
  status: ImprovementStatus;
  roadmap_item: string | null;
  status_note: string | null;
  approved_at: string | null;
  discord_channel_id: string | null;
  discord_message_id: string | null;
};

// O que o assistente recebe: sem os IDs do Discord, com o link da mensagem e o rótulo do status.
export function listView(r: ImprovementRow): Record<string, unknown> {
  return {
    code: r.code,
    day: r.day,
    title: r.title,
    category: r.category,
    proposal: r.proposal,
    evidence: r.evidence,
    occurrences: r.occurrences,
    last_seen_on: r.last_seen_on,
    status: r.status,
    status_label: STATUS_LABEL[r.status] ?? r.status,
    roadmap_item: r.roadmap_item,
    status_note: r.status_note,
    approved_at: r.approved_at,
    link: messageLink(r.discord_channel_id, r.discord_message_id),
  };
}

// --- Assistente: mudar o andamento (prévia com ✅) ------------------------------------------------------------

// undefined = não muda; null = limpa (item do roadmap ou nota).
export type UpdateItem = { code: string; status?: UserStatus; roadmap_item?: string | null; status_note?: string | null };
export type ImprovementParams = { items: UpdateItem[] };

// { items: [{ code, status?, roadmap_item?, status_note? }] }, 1 a UPDATE_MAX, sem código repetido.
export function validateUpdate(raw: Args): ImprovementParams {
  const extra = Object.keys(raw).filter((k) => k !== "items");
  if (extra.length) throw new ImprovementError(`Campos não permitidos: ${extra.join(", ")}.`);
  const entries = raw.items;
  if (!Array.isArray(entries) || entries.length === 0 || entries.length > UPDATE_MAX) {
    throw new ImprovementError(`Informe de 1 a ${UPDATE_MAX} melhorias.`);
  }
  const seen = new Set<string>();
  const items = entries.map((e, i) => {
    const label = `Melhoria ${i + 1}`;
    const it = object(e, label);
    const bad = Object.keys(it).filter((k) => !["code", "status", "roadmap_item", "status_note"].includes(k));
    if (bad.length) throw new ImprovementError(`${label}: campos não permitidos: ${bad.join(", ")}.`);
    const code = parseImprovementCode(it.code);
    if (!code) throw new ImprovementError(`${label}: code inválido (ex.: M-20261216-2).`);
    if (seen.has(code)) throw new ImprovementError(`${label}: ${code} repetida no pedido.`);
    seen.add(code);
    const out: UpdateItem = { code };
    if (it.status !== undefined) {
      if (typeof it.status !== "string" || !(USER_STATUS as readonly string[]).includes(it.status)) {
        throw new ImprovementError(`${code}: status deve ser ${USER_STATUS.join(", ")}. Só a retirada do ✅ na DM volta para proposta.`);
      }
      out.status = it.status as UserStatus;
    }
    if (it.roadmap_item !== undefined) {
      if (it.roadmap_item === null || it.roadmap_item === "") out.roadmap_item = null;
      else {
        const item = parseRoadmapItem(it.roadmap_item);
        if (!item) throw new ImprovementError(`${code}: roadmap_item inválido (ex.: P63, O1, P41a).`);
        out.roadmap_item = item;
      }
    }
    if (it.status_note !== undefined) out.status_note = text(it, "status_note", 300, code, false);
    if (out.status === undefined && out.roadmap_item === undefined && out.status_note === undefined) {
      throw new ImprovementError(`${code}: informe status, roadmap_item ou status_note.`);
    }
    if (out.status === "no_roadmap" && out.roadmap_item === null) {
      throw new ImprovementError(`${code}: no_roadmap exige o item do roadmap.`);
    }
    return out;
  });
  return { items };
}

export type CurrentRow = { code: string; title: string; status: ImprovementStatus; roadmap_item: string | null };

const quote = (t: string, max = 60) => `“${t.length > max ? `${t.slice(0, max)}…` : t}”`;

// Texto da prévia, uma linha por melhoria. Recusa código que a pessoa não enxerga, e "no roadmap" sem item
// (o pedido ou a linha atual precisam ter um). Mudança nenhuma também é recusada.
export function describeUpdate(items: UpdateItem[], current: Map<string, CurrentRow>): string {
  const missing = items.filter((it) => !current.has(it.code)).map((it) => it.code);
  if (missing.length) throw new ImprovementError(`Melhoria não encontrada, ou sem acesso: ${missing.join(", ")}.`);
  const rows = items.map((it) => {
    const cur = current.get(it.code)!;
    const status = it.status ?? cur.status;
    const item = it.roadmap_item === undefined ? cur.roadmap_item : it.roadmap_item;
    if (status === "no_roadmap" && !item) throw new ImprovementError(`${it.code}: no_roadmap exige o item do roadmap.`);
    const parts: string[] = [];
    const itemChanged = it.roadmap_item !== undefined && it.roadmap_item !== cur.roadmap_item;
    if (it.status !== undefined && it.status !== cur.status) {
      // "aprovada → no roadmap (P63)": o item vai junto quando a melhoria entra no roadmap.
      parts.push(`${STATUS_LABEL[cur.status]} → ${STATUS_LABEL[it.status]}${it.status === "no_roadmap" ? ` (${item})` : ""}`);
      if (itemChanged && it.status !== "no_roadmap") parts.push(it.roadmap_item ? `item ${it.roadmap_item}` : "sem item do roadmap");
    } else if (itemChanged) {
      parts.push(it.roadmap_item ? `item ${it.roadmap_item}` : "sem item do roadmap");
    }
    if (it.status_note !== undefined) parts.push(it.status_note ? `nota ${quote(it.status_note, 120)}` : "nota apagada");
    if (!parts.length) throw new ImprovementError(`${it.code}: nada a mudar (já está assim).`);
    return `• ${it.code} ${quote(cur.title)}: ${parts.join(" · ")}`;
  });
  const n = items.length;
  return [`Atualizar ${n} ${n === 1 ? "melhoria" : "melhorias"} do assistente`, ...rows].join("\n");
}

// Colunas do update de cada item (só as que o usuário pode mudar, pelo grant da P41a).
export function updateChanges(it: UpdateItem): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  if (it.status !== undefined) out.status = it.status;
  if (it.roadmap_item !== undefined) out.roadmap_item = it.roadmap_item;
  if (it.status_note !== undefined) out.status_note = it.status_note;
  return out;
}
