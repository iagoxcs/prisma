// Código da tarefa (P50): número sequencial único em todo o Prisma, exibido como #252.
// get_task aceita o código no lugar do id; prévias e confirmações citam "#252 “Título”".

// 252, "252", "#252" ou "# 252" → 252. Qualquer outra coisa (texto, zero, decimal, negativo) → null.
export function parseTaskCode(v: unknown): number | null {
  if (typeof v === "number") return Number.isSafeInteger(v) && v > 0 ? v : null;
  if (typeof v !== "string") return null;
  const m = /^#?\s*(\d{1,12})$/.exec(v.trim());
  const n = m ? Number(m[1]) : 0;
  return n > 0 ? n : null;
}

export const taskCode = (code: number | null | undefined) => (code ? `#${code}` : "");

// "#252 “Título”" nas prévias; sem código (dado antigo ou consulta sem a coluna), só o título.
export const codedRef = (code: number | null | undefined, quotedTitle: string) =>
  code ? `${taskCode(code)} ${quotedTitle}` : quotedTitle;
