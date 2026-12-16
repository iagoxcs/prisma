// Subtarefas (P62): a tarefa-mãe (parent_id) tem um nível só e fica no mesmo projeto (o banco garante).
// Funções puras do Quadro, da Lista e do painel da tarefa.

type Node = { id: string; parent_id?: string | null; status: string; position: number };

/** Tarefa-raiz: sem mãe, ou com a mãe fora da lista (a RLS esconde do externo a tarefa que não é dele). */
export const isRoot = (t: Node, ids: ReadonlySet<string>) => !t.parent_id || !ids.has(t.parent_id);

/** Subtarefas de cada mãe presente na lista, na ordem manual (position). */
export function childrenByParent<T extends Node>(tasks: readonly T[]): Map<string, T[]> {
  const ids = new Set(tasks.map((t) => t.id));
  const map = new Map<string, T[]>();
  for (const t of tasks) {
    if (!t.parent_id || !ids.has(t.parent_id)) continue;
    const list = map.get(t.parent_id);
    if (list) list.push(t);
    else map.set(t.parent_id, [t]);
  }
  for (const list of map.values()) list.sort((a, b) => a.position - b.position);
  return map;
}

/** Progresso das subtarefas: feitas sobre o total, sem as canceladas. */
export function subtaskProgress(children: readonly { status: string }[]): { done: number; total: number } {
  const live = children.filter((c) => c.status !== "cancelled");
  return { done: live.filter((c) => c.status === "done").length, total: live.length };
}

export type RowGroup<T> = {
  head: T;
  /** Subtarefas da cabeça que passaram no filtro, na ordem da Lista. */
  children: T[];
  /** A cabeça é subtarefa cuja mãe existe na lista mas ficou fora do filtro: aparece sozinha, com a mãe indicada. */
  detached: boolean;
};

/**
 * Lista (P62): agrupa as linhas já filtradas e ordenadas. Cada grupo é uma tarefa seguida das subtarefas dela que
 * também passaram no filtro, na mesma ordem. Subtarefa cuja mãe não passou no filtro vira grupo próprio.
 * `allIds` são todas as tarefas carregadas (para saber se a mãe existe).
 */
export function nestRows<T extends Node>(sorted: readonly T[], allIds: ReadonlySet<string>): RowGroup<T>[] {
  const shown = new Set(sorted.map((t) => t.id));
  const under = new Map<string, T[]>();
  for (const t of sorted) {
    if (!t.parent_id || !shown.has(t.parent_id)) continue;
    const list = under.get(t.parent_id);
    if (list) list.push(t);
    else under.set(t.parent_id, [t]);
  }
  const groups: RowGroup<T>[] = [];
  for (const t of sorted) {
    if (t.parent_id && shown.has(t.parent_id)) continue; // entra no grupo da mãe
    groups.push({ head: t, children: under.get(t.id) ?? [], detached: !!t.parent_id && allIds.has(t.parent_id) });
  }
  return groups;
}
