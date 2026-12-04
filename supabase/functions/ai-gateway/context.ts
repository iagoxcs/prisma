// P38: o assistente lê o registro de Contexto inteiro, em páginas, e lista os registros de um projeto.
// search_context corta o corpo em 2000 caracteres e a seção "Saídas e Responsáveis" fica no fim da ata, então
// get_context_entry devolve o corpo em páginas e list_context_entries lista as atas de um projeto sem o corpo.
// Funções puras, testadas em context.test.ts.

export const CONTEXT_KINDS = ["ata", "transcricao", "anotacao"] as const;
export type ContextKind = (typeof CONTEXT_KINDS)[number];
export const PAGE_MAX = 30_000; // igual ao READ_MAX_CHARS do plugin do Hermes
export const LIST_MAX = 50;

export class ContextArgError extends Error {}

export interface BodyPage {
  caracteres: number;
  inicio: number;
  body: string;
  proximo_inicio: number | null;
}

const isHighSurrogate = (code: number) => code >= 0xd800 && code <= 0xdbff;

/** Trecho de até `max` caracteres a partir de `inicio`, sem partir um emoji (par substituto) no fim. */
export function pageBody(body: string | null | undefined, inicio: number, max = PAGE_MAX): BodyPage {
  const text = body ?? "";
  const start = Math.min(Math.max(0, inicio), text.length);
  let end = Math.min(start + max, text.length);
  if (end < text.length && end > start && isHighSurrogate(text.charCodeAt(end - 1))) end -= 1;
  return {
    caracteres: text.length,
    inicio: start,
    body: text.slice(start, end),
    proximo_inicio: end < text.length ? end : null,
  };
}

/** inicio opcional: inteiro não negativo (número ou texto com dígitos); ausente = 0. */
export function parseInicio(v: unknown): number {
  if (v === undefined || v === null || v === "") return 0;
  const n = typeof v === "string" && /^\d+$/.test(v.trim()) ? Number(v.trim()) : v;
  if (typeof n !== "number" || !Number.isInteger(n) || n < 0) {
    throw new ContextArgError("inicio deve ser um número inteiro a partir de 0 (o proximo_inicio da página anterior).");
  }
  return n;
}

/** kind opcional: ata, transcricao ou anotacao. */
export function parseKind(v: unknown): ContextKind | undefined {
  if (v === undefined || v === null || v === "") return undefined;
  const k = typeof v === "string" ? v.trim().toLowerCase() : v;
  if (!(CONTEXT_KINDS as readonly unknown[]).includes(k)) {
    throw new ContextArgError(`kind deve ser ${CONTEXT_KINDS.join(", ")}.`);
  }
  return k as ContextKind;
}
