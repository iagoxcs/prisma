"use client";

import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Check, Repeat, Trash2, X } from "lucide-react";
import { Pagination } from "@/components/pagination";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { getSupabase } from "@/lib/supabase/client";
import { parseTaskCode, shortDate, taskCode } from "@/lib/format";
import { categoryColor, OVERDUE_BADGE, TASK_STATUS_DOT } from "@/lib/theme/status";
import { MSG_ERROR, MSG_OK, SELECT_CLASS } from "@/lib/ui";
import { usePageSize } from "@/lib/use-page-size";
import { cn } from "@/lib/utils";
import { BOARD_STATUSES, isOpenTask, TASK_STATUS_LABEL, todayISO, type Category, type Person, type Task, type TaskStatus } from "@/types/domain";
import { Select } from "@/components/ui/select";
import { UserAvatar } from "@/components/ui/user-avatar";
import { useAvatarUrls } from "@/lib/avatar";

type SortKey = "code" | "title" | "category" | "status" | "assignee" | "start" | "due";
type Sort = { key: SortKey; dir: "asc" | "desc" };

const COLUMNS: { key: SortKey; label: string }[] = [
  { key: "code", label: "Código" },
  { key: "title", label: "Tarefa" },
  { key: "category", label: "Escopo" },
  { key: "status", label: "Status" },
  { key: "assignee", label: "Responsável" },
  { key: "start", label: "Início" },
  { key: "due", label: "Prazo" },
];
const STATUS_ORDER: Record<TaskStatus, number> = { todo: 0, doing: 1, done: 2, cancelled: 3 };
const collator = new Intl.Collator("pt-BR", { sensitivity: "base" });

// Visão em tabela das mesmas tarefas do Quadro: ordena, filtra e pagina no cliente (sem nova consulta).
export function TaskList({
  tasks,
  categories,
  people,
  onOpen,
  canSelect = false,
  canBulkDelete = false,
  onChanged,
}: {
  tasks: Task[];
  categories: Category[];
  people: Person[];
  onOpen: (id: string) => void;
  /** Seleção múltipla e troca de status em lote (equipe interna; a RLS decide quais tarefas cada um altera). */
  canSelect?: boolean;
  /** Exclusão em lote (só administradores; o banco também valida via RLS). */
  canBulkDelete?: boolean;
  onChanged?: () => void;
}) {
  const [search, setSearch] = useState("");
  const [assignee, setAssignee] = useState("");
  const [category, setCategory] = useState("");
  const [status, setStatus] = useState<TaskStatus | "">("");
  const [sort, setSort] = useState<Sort>({ key: "due", dir: "asc" });
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = usePageSize("project-tasks");
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [bulkStatus, setBulkStatus] = useState<TaskStatus | "">("");
  const [applying, setApplying] = useState(false);
  const selectable = canSelect || canBulkDelete;

  const cats = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const names = useMemo(() => new Map(people.map((p) => [p.id, p.name])), [people]);
  const avatarUrls = useAvatarUrls(people.map((p) => p.avatar_path));
  const photoOf = useMemo(
    () => new Map(people.flatMap((p) => (p.avatar_path && avatarUrls.has(p.avatar_path) ? [[p.id, avatarUrls.get(p.avatar_path)!]] : []))),
    [people, avatarUrls],
  );
  const today = todayISO();

  const rows = useMemo(() => {
    const term = search.trim().toLocaleLowerCase("pt-BR");
    // "#252" ou "252" também acha a tarefa pelo código (P50).
    const code = parseTaskCode(term);
    const filtered = tasks.filter(
      (t) =>
        (!term || t.title.toLocaleLowerCase("pt-BR").includes(term) || t.code === code) &&
        (!assignee || t.assignee_id === assignee) &&
        (!category || t.category_id === category) &&
        // Canceladas só aparecem pelo filtro "Canceladas"; "Todos" mostra as demais.
        (status ? t.status === status : t.status !== "cancelled"),
    );
    const value = (t: Task): string | number | null => {
      switch (sort.key) {
        case "code": return t.code;
        case "title": return t.title;
        case "category": return t.category_id ? (cats.get(t.category_id)?.name ?? null) : null;
        case "status": return STATUS_ORDER[t.status];
        case "assignee": return t.assignee_id ? (names.get(t.assignee_id) ?? null) : null;
        case "start": return t.start_date;
        case "due": return t.due_date;
      }
    };
    const sign = sort.dir === "asc" ? 1 : -1;
    // Vazios sempre por último, nas duas direções.
    return filtered.sort((a, b) => {
      const va = value(a);
      const vb = value(b);
      if (va === null || vb === null) return va === vb ? 0 : va === null ? 1 : -1;
      const diff = typeof va === "number" && typeof vb === "number" ? va - vb : collator.compare(String(va), String(vb));
      return diff * sign || a.position - b.position;
    });
  }, [tasks, search, assignee, category, status, sort, cats, names]);

  // Realtime pode encolher a lista: a página nunca passa da última.
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  const current = Math.min(page, pages);
  const visible = rows.slice((current - 1) * pageSize, current * pageSize);

  // Realtime pode remover tarefas: a seleção só conta as que ainda existem.
  const selected = useMemo(() => tasks.filter((t) => picked.has(t.id)).map((t) => t.id), [tasks, picked]);
  const pageIds = visible.map((t) => t.id);
  const pageAll = pageIds.length > 0 && pageIds.every((i) => picked.has(i));
  const pageSome = !pageAll && pageIds.some((i) => picked.has(i));

  const toggleOne = (taskId: string) =>
    setPicked((s) => {
      const n = new Set(s);
      if (n.has(taskId)) n.delete(taskId);
      else n.add(taskId);
      return n;
    });
  const togglePage = () =>
    setPicked((s) => {
      const n = new Set(s);
      for (const i of pageIds) {
        if (pageAll) n.delete(i);
        else n.add(i);
      }
      return n;
    });

  // Troca o status das selecionadas: cada uma vai para o fim da coluna nova, na ordem em que aparece na Lista.
  async function applyStatus() {
    if (!bulkStatus) return;
    const target = bulkStatus;
    const order = new Map(rows.map((t, i) => [t.id, i]));
    const moving = tasks
      .filter((t) => picked.has(t.id) && t.status !== target)
      .sort((a, b) => (order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity) || a.position - b.position);
    setError(null);
    setNotice(null);
    if (!moving.length) {
      setNotice(`As tarefas selecionadas já estão em ${TASK_STATUS_LABEL[target]}.`);
      return;
    }
    setApplying(true);
    const last = Math.max(0, ...tasks.filter((t) => t.status === target).map((t) => t.position));
    const supabase = getSupabase();
    const results = await Promise.all(
      moving.map((t, i) => supabase.from("tasks").update({ status: target, position: last + i + 1 }).eq("id", t.id).select("id")),
    );
    setApplying(false);
    // RLS filtra em silêncio: só conta como alterada a tarefa que voltou na resposta.
    const changed = new Set(results.flatMap((r) => (r.data ?? []).map((x) => x.id)));
    const failed = results.find((r) => r.error)?.error;
    setPicked((s) => new Set([...s].filter((i) => !changed.has(i))));
    if (changed.size) {
      setNotice(`${changed.size} ${changed.size === 1 ? "tarefa alterada" : "tarefas alteradas"} para ${TASK_STATUS_LABEL[target]}.`);
      setBulkStatus("");
    }
    if (changed.size < moving.length) {
      const n = moving.length - changed.size;
      setError(
        `${n} ${n === 1 ? "tarefa não pôde ser alterada" : "tarefas não puderam ser alteradas"} (sem permissão ou já removidas)` +
          (failed ? `: ${failed.message}` : "."),
      );
    }
    onChanged?.();
  }

  async function removeSelected() {
    setDeleting(true);
    setError(null);
    setNotice(null);
    const { data, error: err } = await getSupabase().from("tasks").delete().in("id", selected).select("id");
    setDeleting(false);
    setConfirming(false);
    if (err) return setError(err.message);
    // RLS filtra em silêncio: compara o que saiu com o que foi pedido.
    const gone = new Set((data ?? []).map((r) => r.id));
    setPicked((s) => new Set([...s].filter((i) => !gone.has(i))));
    if (gone.size < selected.length) {
      setError(`${selected.length - gone.size} tarefa(s) não puderam ser excluídas (sem permissão ou já removidas).`);
    }
    onChanged?.();
  }

  const filter = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    setPage(1);
  };
  const toggleSort = (key: SortKey) =>
    setSort((s) => (s.key === key ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key, dir: "asc" }));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          type="search"
          aria-label="Buscar tarefa por título ou código"
          placeholder="Buscar por título ou código"
          className="min-w-56 flex-1"
          value={search}
          onChange={(e) => filter(setSearch)(e.target.value)}
        />
        <Select aria-label="Filtrar por responsável" className={SELECT_CLASS} value={assignee} onChange={(e) => filter(setAssignee)(e.target.value)}>
          <option value="">Todos os responsáveis</option>
          {people.map((p) => (
            <option key={p.id} value={p.id}>{p.name}</option>
          ))}
        </Select>
        <Select aria-label="Filtrar por escopo" className={SELECT_CLASS} value={category} onChange={(e) => filter(setCategory)(e.target.value)}>
          <option value="">Todos os escopos</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </Select>
        <Select
          aria-label="Filtrar por status"
          className={SELECT_CLASS}
          value={status}
          onChange={(e) => filter(setStatus)(e.target.value as TaskStatus | "")}
        >
          <option value="">Todos, menos canceladas</option>
          {BOARD_STATUSES.map((s) => (
            <option key={s} value={s}>{TASK_STATUS_LABEL[s]}</option>
          ))}
          <option value="cancelled">Canceladas</option>
        </Select>
      </div>

      {selectable && selected.length > 0 && (
        <div role="region" aria-label="Ações em lote" className="surface-card flex flex-wrap items-center justify-between gap-3 px-4 py-2">
          <span className="text-sm">
            <span className="num">{selected.length}</span> {selected.length === 1 ? "tarefa selecionada" : "tarefas selecionadas"}
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <Select
              aria-label="Novo status das tarefas selecionadas"
              className={cn(SELECT_CLASS, "h-9")}
              value={bulkStatus}
              disabled={applying}
              onChange={(e) => setBulkStatus(e.target.value as TaskStatus | "")}
            >
              <option value="">Alterar status para…</option>
              {BOARD_STATUSES.map((s) => (
                <option key={s} value={s}>{TASK_STATUS_LABEL[s]}</option>
              ))}
              <option value="cancelled">{TASK_STATUS_LABEL.cancelled}</option>
            </Select>
            <Button type="button" size="sm" disabled={!bulkStatus || applying} onClick={applyStatus}>
              <Check strokeWidth={1.75} aria-hidden /> {applying ? "Aplicando…" : "Aplicar"}
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => setPicked(new Set())}>
              <X strokeWidth={1.75} aria-hidden /> Limpar seleção
            </Button>
            {canBulkDelete && (
              <Button type="button" variant="destructive" size="sm" onClick={() => setConfirming(true)}>
                <Trash2 strokeWidth={1.75} aria-hidden /> Excluir selecionadas
              </Button>
            )}
          </div>
        </div>
      )}
      {notice && <p role="status" className={MSG_OK}>{notice}</p>}
      {error && <p role="alert" className={MSG_ERROR}>{error}</p>}

      {rows.length === 0 ? (
        <p className="surface-card px-4 py-6 text-sm text-muted-foreground">Nenhuma tarefa com esses filtros.</p>
      ) : (
        <div className="surface-card overflow-x-auto">
          <table className="w-full min-w-[50rem] text-left text-sm">
            <thead>
              <tr className="border-b">
                {selectable && (
                  <th scope="col" className="w-10 pl-4">
                    <input
                      type="checkbox"
                      className="size-4 accent-primary"
                      aria-label="Selecionar todas as tarefas desta página"
                      checked={pageAll}
                      ref={(el) => {
                        if (el) el.indeterminate = pageSome;
                      }}
                      onChange={togglePage}
                    />
                  </th>
                )}
                {COLUMNS.map((c) => {
                  const active = sort.key === c.key;
                  const Icon = sort.dir === "asc" ? ArrowUp : ArrowDown;
                  return (
                    <th
                      key={c.key}
                      scope="col"
                      aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}
                      className="px-2 text-sm font-medium text-muted-foreground first:pl-2"
                    >
                      <button
                        type="button"
                        onClick={() => toggleSort(c.key)}
                        className="inline-flex min-h-11 items-center gap-1 rounded-md px-2 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                      >
                        {c.label}
                        {active && <Icon className="size-4" strokeWidth={1.75} aria-hidden />}
                      </button>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {visible.map((t) => {
                const cat = t.category_id ? cats.get(t.category_id) : undefined;
                const overdue = isOpenTask(t.status) && !!t.due_date && t.due_date < today;
                return (
                  <tr key={t.id} className={cn("h-13 border-b last:border-b-0", picked.has(t.id) && "bg-muted/60")}>
                    {selectable && (
                      <td className="w-10 pl-4">
                        <input
                          type="checkbox"
                          className="size-4 accent-primary"
                          aria-label={`Selecionar ${taskCode(t.code)} ${t.title}`}
                          checked={picked.has(t.id)}
                          onChange={() => toggleOne(t.id)}
                        />
                      </td>
                    )}
                    <td className="num px-4 whitespace-nowrap text-muted-foreground">{taskCode(t.code)}</td>
                    <td className="px-2">
                      <button
                        type="button"
                        onClick={() => onOpen(t.id)}
                        className="min-h-11 rounded-md px-2 text-left font-medium text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                      >
                        {t.title}
                      </button>
                      {t.routine_id && (
                        <span className="inline-flex align-middle text-muted-foreground" title="Tarefa de rotina">
                          <Repeat className="size-3.5" strokeWidth={1.75} aria-hidden />
                          <span className="sr-only">Tarefa de rotina</span>
                        </span>
                      )}
                    </td>
                    <td className="px-4">
                      {cat ? (
                        <span className="flex items-center gap-2">
                          <span className="size-2 shrink-0 rounded-full" style={{ background: categoryColor(cat.color) }} aria-hidden />
                          {cat.name}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="px-4">
                      <span className="flex items-center gap-2 whitespace-nowrap">
                        <span className={cn("size-2 shrink-0 rounded-full", TASK_STATUS_DOT[t.status])} aria-hidden />
                        {TASK_STATUS_LABEL[t.status]}
                      </span>
                    </td>
                    <td className="px-4">
                      {t.assignee_id && names.has(t.assignee_id) ? (
                        <span className="flex items-center gap-2 whitespace-nowrap">
                          <UserAvatar name={names.get(t.assignee_id)!} url={photoOf.get(t.assignee_id)} size="xs" />
                          {names.get(t.assignee_id)}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="num px-4 whitespace-nowrap">{t.start_date ? shortDate(t.start_date) : <span className="text-muted-foreground">—</span>}</td>
                    <td className="px-4 whitespace-nowrap">
                      {!t.due_date ? (
                        <span className="text-muted-foreground">—</span>
                      ) : overdue ? (
                        <span className={cn("num rounded-md px-2.5 py-0.5 text-xs", OVERDUE_BADGE)}>vencida {shortDate(t.due_date)}</span>
                      ) : (
                        <span className="num">{shortDate(t.due_date)}</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <ConfirmDialog
        open={confirming}
        title={selected.length === 1 ? "Excluir 1 tarefa?" : `Excluir ${selected.length} tarefas?`}
        description="Comentários, checklists e anexos das tarefas selecionadas também serão removidos. Esta ação não pode ser desfeita."
        confirmLabel={deleting ? "Excluindo…" : "Excluir"}
        destructive
        busy={deleting}
        onConfirm={removeSelected}
        onCancel={() => setConfirming(false)}
      />

      <Pagination page={current} pageSize={pageSize} total={rows.length} onPageChange={setPage} onPageSizeChange={setPageSize} />
    </div>
  );
}
