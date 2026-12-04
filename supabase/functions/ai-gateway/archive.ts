// E6: projeto arquivado é só leitura até desarquivar (bloqueio no banco, 20261204160000_project_archive.sql).
// O assistente não lista nem grava em projeto arquivado; a recusa chega ao usuário com o motivo.
// Funções puras, testadas em archive.test.ts.

export const ARCHIVED_DB_MSG = "Projeto arquivado: desarquive para editar.";
export const ARCHIVED_MSG = "Este projeto está arquivado no Prisma. Para alterar, alguém que edita o projeto precisa desarquivá-lo no site.";

/** Erro do banco que vem do bloqueio de projeto arquivado (42501 com a mensagem do trigger). */
export function isArchivedError(error: { code?: string; message?: string } | null | undefined): boolean {
  return !!error && error.code === "42501" && (error.message ?? "").startsWith("Projeto arquivado");
}

/** Projeto lido com archived_at (direto ou pelo embed projects(...)): arquivado quando a data veio preenchida. */
export function isArchivedRow(v: unknown): boolean {
  const x = Array.isArray(v) ? v[0] : v;
  return !!x && typeof x === "object" && !!(x as { archived_at?: unknown }).archived_at;
}
