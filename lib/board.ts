// Ordem das colunas do Quadro (projeto e Minhas Tarefas).
// A Fazer e Fazendo seguem a ordem manual (position). Concluído é ordenado sozinho, da conclusão mais recente para a
// mais antiga; sem data de conclusão (registros antigos), vai para o fim, na ordem manual.

type BoardItem = { id: string; position: number; concluded_at?: string | null };

export function byConclusion(a: BoardItem, b: BoardItem): number {
  const ca = a.concluded_at ?? "";
  const cb = b.concluded_at ?? "";
  if (ca !== cb) {
    if (!ca) return 1;
    if (!cb) return -1;
    return Date.parse(cb) - Date.parse(ca);
  }
  return a.position - b.position;
}

/** Ids da coluna na ordem de exibição: Concluído por conclusão (mais recente primeiro), as demais por position. */
export function columnOrder<T extends BoardItem>(items: T[], status: string): string[] {
  const sorted = [...items].sort(status === "done" ? byConclusion : (a, b) => a.position - b.position);
  return sorted.map((t) => t.id);
}
