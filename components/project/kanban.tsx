"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  closestCorners,
  DndContext,
  pointerWithin,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  useDroppable,
  useSensor,
  useSensors,
  type Announcements,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  type UniqueIdentifier,
} from "@dnd-kit/core";
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ArrowDownUp, CalendarDays, GripVertical, ListTree, Plus, Repeat } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useAuth } from "@/components/auth-provider";
import { TaskImport } from "@/components/project/task-import";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { shortDate, taskCode } from "@/lib/format";
import { useAvatarUrls } from "@/lib/avatar";
import { UserAvatar } from "@/components/ui/user-avatar";
import { getSupabase } from "@/lib/supabase/client";
import { categoryColor, OVERDUE_BADGE, TASK_STATUS_DOT } from "@/lib/theme/status";
import { MSG_ERROR, SEGMENT_ITEM, SELECT_CLASS } from "@/lib/ui";
import { cn } from "@/lib/utils";
import { columnOrder } from "@/lib/board";
import { childrenByParent, isRoot, subtaskProgress } from "@/lib/subtasks";
import { BOARD_STATUSES, isOpenTask, TASK_STATUS_LABEL, todayISO, type Category, type Person, type Task, type TaskStatus } from "@/types/domain";
import { Select } from "@/components/ui/select";

// Cancelada não é coluna do Quadro: aparece só na Lista, pelo filtro "Canceladas".
const COLUMNS: TaskStatus[] = [...BOARD_STATUSES];
const MIN_GAP = 1e-6;
const MOTION_MS = 180;

// "cancelled" existe no tipo, mas nunca é coluna: fica sempre vazio aqui.
type Order = Record<TaskStatus, string[]>;
// Estado otimista: `items` é exibido enquanto arrasta, enquanto salva e até chegar uma lista nova do servidor
// (referência diferente de `until`). Assim o Realtime não sobrescreve o arraste em andamento.
type Override = { items: Task[]; until: Task[]; saving: boolean };

const isColumn = (id: UniqueIdentifier): id is TaskStatus => (COLUMNS as UniqueIdentifier[]).includes(id);
const byPosition = (a: Task, b: Task) => a.position - b.position;

// Colisão do Quadro: vale a coluna sob o ponteiro. A coluna vazia recebe o card (o closestCorners puro media os
// cantos da coluna inteira, que estica até a altura da maior, e perdia para os cards da coluna vizinha). Na coluna com
// cards, o mais próximo dela. Fora de qualquer coluna (e no teclado, sem ponteiro), o closestCorners de sempre.
// A coluna de cada card vem do SortableContext (data.sortable.containerId), sem ler o estado durante o render.
type Droppable = Parameters<CollisionDetection>[0]["droppableContainers"][number];
const columnOfDroppable = (c: Droppable): UniqueIdentifier | undefined => (isColumn(c.id) ? c.id : c.data.current?.sortable?.containerId);
export const boardCollision: CollisionDetection = (args) => {
  const byId = new Map(args.droppableContainers.map((c) => [c.id, c]));
  const col = pointerWithin(args)
    .map((hit) => byId.get(hit.id))
    .map((c) => c && columnOfDroppable(c))
    .find(Boolean);
  if (!col) return closestCorners(args);
  const inCol = args.droppableContainers.filter((c) => !isColumn(c.id) && columnOfDroppable(c) === col);
  return inCol.length ? closestCorners({ ...args, droppableContainers: inCol }) : [{ id: col }];
};

// Concluído se ordena sozinho: os cards não abrem espaço ao passar o card por cima.
export const noShift = () => null;

// Durante o arraste, a coluna de destino fica destacada e a coluna vazia mostra onde soltar.
export function columnClass(target: boolean) {
  return cn("glass-coluna flex min-h-40 flex-col gap-2.5 p-3.5 transition-shadow duration-150", target && "ring-2 ring-ring");
}

export function EmptyColumn({ status, dragging }: { status: TaskStatus; dragging: boolean }) {
  return dragging ? (
    <p className="flex min-h-20 items-center justify-center rounded-lg border-2 border-dashed border-ring/60 px-3 text-center text-[0.8125rem] text-muted-foreground">
      Solte aqui para mover para {TASK_STATUS_LABEL[status]}
    </p>
  ) : (
    <p className="px-1 text-[0.8125rem] text-muted-foreground">Nenhuma tarefa aqui.</p>
  );
}

export function ColumnTitle({ status, count }: { status: TaskStatus; count: number }) {
  return (
    <div className="px-1 pb-1">
      <h3 className="flex items-center gap-2">
        <span className={cn("size-2 rounded-full", TASK_STATUS_DOT[status])} />
        {TASK_STATUS_LABEL[status]}
        <span className="num ml-auto text-sm font-normal text-muted-foreground">{count}</span>
      </h3>
      {status === "done" && <p className="text-xs text-muted-foreground">Conclusão mais recente primeiro</p>}
    </div>
  );
}

// Descrição no card (P59), também usada nas Minhas Tarefas: até 3 linhas, preservando as quebras.
export function CardDescription({ text }: { text: string }) {
  return <span className="line-clamp-3 text-[0.8125rem] whitespace-pre-line wrap-anywhere text-muted-foreground">{text.trim()}</span>;
}

// Toque fica com o TouchSensor (com atraso); o PointerSensor atende mouse e caneta.
class MousePointerSensor extends PointerSensor {
  static activators = [
    {
      eventName: "onPointerDown" as const,
      handler: ({ nativeEvent: e }: { nativeEvent: PointerEvent }) => e.pointerType !== "touch" && e.isPrimary && e.button === 0,
    },
  ];
}

const noSubscribe = () => () => {};

// O card arrastado (DragOverlay) usa position: fixed. Dentro da lâmina de vidro, o backdrop-filter vira o bloco de
// contenção do fixed e o card aparece deslocado para a direita e para baixo; no body ele acompanha o ponteiro.
export function BodyPortal({ children }: { children: ReactNode }) {
  const client = useSyncExternalStore(noSubscribe, () => true, () => false);
  return client ? createPortal(children, document.body) : null;
}

function useReducedMotion() {
  return useSyncExternalStore(
    (cb) => {
      const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
      mq.addEventListener("change", cb);
      return () => mq.removeEventListener("change", cb);
    },
    () => window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    () => false,
  );
}

// Nova position do item movido, considerando TODAS as tarefas da coluna (`full`, sem o item, ordenada),
// a partir dos vizinhos visíveis na ordem final (`visible`, com o item). Se o espaço acabar, renumera a coluna.
export function placeInColumn(full: { id: string; position: number }[], visible: string[], movedId: string): { position: number; renumber?: string[] } {
  type Item = (typeof full)[number];
  if (full.length === 0) return { position: 1 };
  const idx = visible.indexOf(movedId);
  const prevVis = visible[idx - 1];
  const nextVis = visible[idx + 1];
  let before: Item | undefined;
  let after: Item | undefined;
  if (prevVis) {
    const i = full.findIndex((t) => t.id === prevVis);
    [before, after] = [full[i], full[i + 1]];
  } else if (nextVis) {
    const j = full.findIndex((t) => t.id === nextVis);
    [before, after] = [full[j - 1], full[j]];
  } else {
    before = full[full.length - 1];
  }
  if (before && !after) return { position: before.position + 1 };
  if (!before && after) return { position: after.position - 1 };
  const mid = (before!.position + after!.position) / 2;
  if (mid - before!.position < MIN_GAP || after!.position - mid < MIN_GAP) {
    const ids = full.map((t) => t.id);
    ids.splice(ids.indexOf(before!.id) + 1, 0, movedId);
    return { position: ids.indexOf(movedId) + 1, renumber: ids };
  }
  return { position: mid };
}

export function Kanban({
  projectId,
  tasks,
  categories,
  people,
  canCreate,
  canManageScopes,
  readOnly = false,
  onOpen,
  onChanged,
}: {
  projectId: string;
  tasks: Task[];
  categories: Category[];
  people: Person[];
  canCreate: boolean;
  canManageScopes: boolean;
  /** Projeto arquivado (E6): sem arrastar; a criação vem desligada por canCreate. */
  readOnly?: boolean;
  onOpen: (id: string) => void;
  onChanged: () => void;
}) {
  const [title, setTitle] = useState("");
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [override, setOverride] = useState<Override | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [order, setOrder] = useState<Order | null>(null);
  const orderRef = useRef<Order | null>(null);
  const endMsgRef = useRef<string | null>(null);
  const tasksRef = useRef(tasks);
  const reducedMotion = useReducedMotion();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { profile } = useAuth();

  useEffect(() => {
    tasksRef.current = tasks;
  }, [tasks]);

  const nameOf = useMemo(() => new Map(people.map((p) => [p.id, p.name])), [people]);
  // Foto de perfil (P18) no lugar das iniciais; sem foto, o avatar mostra as iniciais.
  const avatarUrls = useAvatarUrls(people.map((p) => p.avatar_path));
  const photoOf = useMemo(
    () => new Map(people.flatMap((p) => (p.avatar_path && avatarUrls.has(p.avatar_path) ? [[p.id, avatarUrls.get(p.avatar_path)!]] : []))),
    [people, avatarUrls],
  );
  const category = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const today = todayISO();

  // Filtros vivem na URL (?assignee=, ?scope=, ?mine=1, ?overdue=1); valores inválidos são ignorados.
  const paramAssignee = searchParams.get("assignee") ?? "";
  const paramScope = searchParams.get("scope") ?? "";
  const filterAssignee = nameOf.has(paramAssignee) ? paramAssignee : "";
  const filterCategory = category.has(paramScope) ? paramScope : "";
  const filterMine = searchParams.get("mine") === "1" && !!profile;
  const filterOverdue = searchParams.get("overdue") === "1";
  const myId = profile?.id ?? "";
  const filtering = !!filterAssignee || !!filterCategory || filterMine || filterOverdue;

  const setParams = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(searchParams.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };
  const clearFilters = () => setParams({ assignee: null, scope: null, mine: null, overdue: null });

  const base = override && (activeId || override.saving || tasks === override.until) ? override.items : tasks;
  const byId = useMemo(() => new Map(base.map((t) => [t.id, t])), [base]);
  // Subtarefas (P62) não viram card: aparecem dentro do card da mãe.
  const ids = useMemo(() => new Set(base.map((t) => t.id)), [base]);
  const kids = useMemo(() => childrenByParent(base), [base]);
  const rootCount = useMemo(() => base.filter((t) => isRoot(t, ids)).length, [base, ids]);
  const matches = (t: Task) =>
    (!filterAssignee || t.assignee_id === filterAssignee) &&
    (!filterCategory || t.category_id === filterCategory) &&
    (!filterMine || t.assignee_id === myId) &&
    (!filterOverdue || (!!t.due_date && isOpenTask(t.status) && t.due_date < today));
  const visibleOrder: Order = useMemo(() => {
    const o: Order = { todo: [], doing: [], done: [], cancelled: [] };
    // Com filtro, a mãe aparece se ela ou alguma subtarefa dela casar.
    const shows = (t: Task) => matches(t) || (kids.get(t.id) ?? []).some(matches);
    for (const c of COLUMNS) o[c] = columnOrder(base.filter((t) => t.status === c && isRoot(t, ids) && shows(t)), c);
    return o;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base, ids, kids, filterAssignee, filterCategory, filterMine, filterOverdue, myId, today]);
  const shown = order ?? visibleOrder;
  const visibleCount = COLUMNS.reduce((n, c) => n + visibleOrder[c].length, 0);
  const noResults = filtering && visibleCount === 0;

  const sensors = useSensors(
    useSensor(MousePointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const writeOrder = (next: Order | null) => {
    orderRef.current = next;
    setOrder(next);
  };
  const containerOf = (id: UniqueIdentifier | undefined): TaskStatus | undefined => {
    if (id === undefined) return undefined;
    if (isColumn(id)) return id;
    const o = orderRef.current ?? visibleOrder;
    return COLUMNS.find((c) => o[c].includes(String(id)));
  };
  // Posição (1-based) e total do item na coluna, para os anúncios.
  const slot = (activeKey: UniqueIdentifier, overKey: UniqueIdentifier | undefined) => {
    const col = containerOf(overKey) ?? containerOf(activeKey);
    if (!col) return null;
    const list = (orderRef.current ?? visibleOrder)[col];
    const at = overKey !== undefined && !isColumn(overKey) ? list.indexOf(String(overKey)) : list.indexOf(String(activeKey));
    const n = list.includes(String(activeKey)) ? list.length : list.length + 1;
    return { col, pos: (at < 0 ? n - 1 : at) + 1, n };
  };
  // Código e título (P50): "#252 Relatório mensal".
  const titleOf = (id: UniqueIdentifier) => {
    const t = byId.get(String(id));
    return t ? `${taskCode(t.code)} ${t.title}` : "";
  };

  const announcements: Announcements = {
    onDragStart: ({ active }) => `Tarefa ${titleOf(active.id)} selecionada.`,
    onDragOver: ({ active, over }) => {
      const s = slot(active.id, over?.id);
      return s ? `Tarefa ${titleOf(active.id)} sobre ${TASK_STATUS_LABEL[s.col]}, posição ${s.pos} de ${s.n}.` : `Tarefa ${titleOf(active.id)} fora de uma coluna.`;
    },
    // Calculado em onDragEnd (a ordem provisória já foi descartada quando o anúncio é emitido).
    onDragEnd: ({ active }) => endMsgRef.current ?? `Tarefa ${titleOf(active.id)} solta fora de uma coluna. Nada mudou.`,
    onDragCancel: ({ active }) => `Movimento cancelado. Tarefa ${titleOf(active.id)} voltou ao lugar.`,
  };

  function onDragStart({ active }: DragStartEvent) {
    setError(null);
    setActiveId(String(active.id));
    // Congela a lista atual: eventos do Realtime durante o arraste não mexem no quadro.
    setOverride({ items: base, until: tasks, saving: false });
    writeOrder(visibleOrder);
  }

  // Entre colunas: o card passa para a outra lista assim que entra nela.
  function onDragOver({ active, over }: DragOverEvent) {
    const from = containerOf(active.id);
    const to = containerOf(over?.id);
    const o = orderRef.current;
    if (!o || !from || !to || from === to || !over) return;
    const id = String(active.id);
    const target = o[to].filter((x) => x !== id);
    // Em Concluído entra no topo: é a conclusão mais recente.
    const at = to === "done" ? 0 : isColumn(over.id) ? target.length : Math.max(0, target.indexOf(String(over.id)));
    target.splice(at, 0, id);
    writeOrder({ ...o, [from]: o[from].filter((x) => x !== id), [to]: target });
  }

  function onDragCancel() {
    setActiveId(null);
    writeOrder(null);
    setOverride(null);
  }

  function onDragEnd({ active, over }: DragEndEvent) {
    const id = String(active.id);
    const col = containerOf(over?.id);
    let o = orderRef.current;
    endMsgRef.current = null;
    if (!o || !col || !over) return onDragCancel();
    if (col !== "done" && !isColumn(over.id) && over.id !== active.id) {
      const from = o[col].indexOf(id);
      const to = o[col].indexOf(String(over.id));
      if (from >= 0 && to >= 0) o = { ...o, [col]: arrayMove(o[col], from, to) };
    }
    endMsgRef.current = `Tarefa ${titleOf(id)} movida para ${TASK_STATUS_LABEL[col]}, posição ${o[col].indexOf(id) + 1} de ${o[col].length}.`;
    setActiveId(null);
    writeOrder(null);
    commit(id, col, o[col]);
  }

  async function commit(id: string, status: TaskStatus, visibleIds: string[]) {
    const items = override?.items ?? base;
    const moved = items.find((t) => t.id === id);
    if (!moved) return setOverride(null);
    const before = visibleOrder[status];
    if (moved.status === status && before.join() === visibleIds.join()) return setOverride(null);

    const full = items.filter((t) => t.status === status && t.id !== id).sort(byPosition);
    // Concluído não usa a ordem manual: o card vai para o fim por position, e a tela ordena pela conclusão.
    const { position, renumber } = status === "done" ? { position: Math.max(0, ...full.map((t) => t.position)) + 1, renumber: undefined } : placeInColumn(full, visibleIds, id);
    const nextPos = new Map(renumber ? renumber.map((x, i) => [x, i + 1]) : [[id, position]]);
    const concluded_at = status !== "done" ? null : moved.status === "done" ? moved.concluded_at : new Date().toISOString();
    const next = items.map((t) =>
      t.id === id ? { ...t, status, concluded_at, position: nextPos.get(id)! } : nextPos.has(t.id) ? { ...t, position: nextPos.get(t.id)! } : t,
    );
    setOverride({ items: next, until: tasksRef.current, saving: true });

    const supabase = getSupabase();
    const results = renumber
      ? await Promise.all(renumber.map((x, i) => supabase.from("tasks").update(x === id ? { status, position: i + 1 } : { position: i + 1 }).eq("id", x)))
      : [await supabase.from("tasks").update({ status, position }).eq("id", id)];
    const failed = results.find((r) => r.error)?.error;
    if (failed) {
      setOverride(null); // volta ao estado anterior (lista do servidor)
      setError(`Não foi possível mover a tarefa: ${failed.message}`);
      if (renumber) onChanged(); // parte do lote pode ter sido gravada
      return;
    }
    setOverride((cur) => cur && { ...cur, saving: false, until: tasksRef.current });
    onChanged();
  }

  async function add(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const max = Math.max(0, ...tasks.filter((t) => t.status === "todo").map((t) => t.position));
    const { error } = await getSupabase()
      .from("tasks")
      .insert({ project_id: projectId, title: title.trim(), position: max + 1 });
    if (error) return setError(error.message);
    setTitle("");
    onChanged();
  }

  // Criação pelo rodapé da coluna: entra ao final e herda os filtros ativos, para continuar visível.
  async function addToColumn(status: TaskStatus, text: string): Promise<string | null> {
    const max = Math.max(0, ...tasks.filter((t) => t.status === status).map((t) => t.position));
    const { error } = await getSupabase()
      .from("tasks")
      .insert({
        project_id: projectId,
        title: text,
        status,
        position: max + 1,
        ...((filterAssignee || (filterMine && myId)) && { assignee_id: filterAssignee || myId }),
        ...(filterCategory && { category_id: filterCategory }),
      });
    if (error) return error.message;
    onChanged();
    return null;
  }

  const activeTask = activeId ? byId.get(activeId) : undefined;
  const card = { category, nameOf, photoOf, today, kids };
  const targetColumn = activeId ? COLUMNS.find((c) => shown[c].includes(activeId)) : undefined;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        {canCreate && (
          <form onSubmit={add} className="flex min-w-64 flex-1 gap-2">
            <Input placeholder="Nova tarefa" required value={title} onChange={(e) => setTitle(e.target.value)} />
            <Button type="submit">Adicionar</Button>
          </form>
        )}
        <Button type="button" variant="outline" onClick={() => setImporting(true)}>
          <ArrowDownUp strokeWidth={1.75} aria-hidden /> Importar / Exportar
        </Button>
        <Select aria-label="Filtrar por responsável" className={SELECT_CLASS} value={filterAssignee} onChange={(e) => setParams({ assignee: e.target.value || null })}>
          <option value="">Todos os responsáveis</option>
          {people.map((p) => (
            <option key={p.id} value={p.id}>{p.name}</option>
          ))}
        </Select>
        <Select aria-label="Filtrar por escopo" className={SELECT_CLASS} value={filterCategory} onChange={(e) => setParams({ scope: e.target.value || null })}>
          <option value="">Todos os escopos</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </Select>
        {profile && (
          <button type="button" aria-pressed={filterMine} className={SEGMENT_ITEM} onClick={() => setParams({ mine: filterMine ? null : "1" })}>
            Minhas
          </button>
        )}
        <button type="button" aria-pressed={filterOverdue} className={SEGMENT_ITEM} onClick={() => setParams({ overdue: filterOverdue ? null : "1" })}>
          Atrasadas
        </button>
        {filtering && (
          <Button type="button" variant="ghost" onClick={clearFilters}>
            Limpar filtros
          </Button>
        )}
        <p aria-live="polite" className="num ml-auto text-sm text-muted-foreground">
          {visibleCount} de {rootCount} tarefas
        </p>
      </div>
      {error && <p role="alert" className={MSG_ERROR}>{error}</p>}
      {importing && (
        <TaskImport
          projectId={projectId}
          tasks={tasks}
          categories={categories}
          people={people}
          canManageScopes={canManageScopes}
          canImport={canCreate}
          initialTab="import"
          filtering={filtering}
          filteredTasks={tasks.filter(matches)}
          onClose={() => setImporting(false)}
          onImported={onChanged}
        />
      )}

      <DndContext
        id={`kanban-${projectId}`}
        sensors={sensors}
        collisionDetection={boardCollision}
        accessibility={{
          announcements,
          screenReaderInstructions: {
            draggable: "Para mover a tarefa, pressione espaço ou Enter. Use as setas para trocar de posição ou de coluna e pressione espaço ou Enter para soltar. Esc cancela.",
          },
        }}
        onDragStart={onDragStart}
        onDragOver={onDragOver}
        onDragEnd={onDragEnd}
        onDragCancel={onDragCancel}
      >
        {noResults && (
          <div className="glass-coluna flex flex-col items-start gap-3 p-5">
            <p className="text-sm text-muted-foreground">Nenhuma tarefa com esses filtros.</p>
            <Button type="button" variant="outline" onClick={clearFilters}>
              Limpar filtros
            </Button>
          </div>
        )}
        <div className={cn("grid gap-4 lg:grid-cols-3", noResults && "hidden")}>
          {COLUMNS.map((status) => (
            <Column key={status} status={status} target={targetColumn === status}>
              <ColumnTitle status={status} count={shown[status].length} />
              <SortableContext id={status} items={shown[status]} strategy={status === "done" ? noShift : verticalListSortingStrategy}>
                <ul className="flex flex-col gap-2.5">
                  {shown[status].map((id) => {
                    const t = byId.get(id);
                    return t ? <SortableTask key={id} task={t} status={status} onOpen={onOpen} reducedMotion={reducedMotion} readOnly={readOnly} {...card} /> : null;
                  })}
                </ul>
              </SortableContext>
              {shown[status].length === 0 && <EmptyColumn status={status} dragging={!!activeId} />}
              {canCreate && <ColumnAdd status={status} onAdd={addToColumn} />}
            </Column>
          ))}
        </div>
        <BodyPortal>
          <DragOverlay dropAnimation={reducedMotion ? null : { duration: MOTION_MS, easing: "ease-out" }}>
            {activeTask && <TaskCard task={activeTask} status={COLUMNS.find((c) => shown[c].includes(activeTask.id)) ?? activeTask.status} overlay {...card} />}
          </DragOverlay>
        </BodyPortal>
      </DndContext>
    </div>
  );
}

function Column({ status, target, children }: { status: TaskStatus; target: boolean; children: ReactNode }) {
  const { setNodeRef } = useDroppable({ id: status });
  return (
    <section ref={setNodeRef} aria-label={TASK_STATUS_LABEL[status]} className={columnClass(target)}>
      {children}
    </section>
  );
}

// Rodapé da coluna: botão que vira campo. Enter cria, Esc cancela; nos dois casos o foco volta ao botão.
function ColumnAdd({ status, onAdd }: { status: TaskStatus; onAdd: (status: TaskStatus, title: string) => Promise<string | null> }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);

  useEffect(() => {
    if (!open && restoreFocus.current) {
      restoreFocus.current = false;
      buttonRef.current?.focus();
    }
  }, [open]);

  const close = () => {
    restoreFocus.current = true;
    setValue("");
    setError(null);
    setOpen(false);
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    const text = value.trim();
    if (!text || busy) return;
    setBusy(true);
    setError(null);
    const failure = await onAdd(status, text);
    setBusy(false);
    if (failure) return setError(failure);
    close();
  }

  if (!open)
    return (
      <Button ref={buttonRef} type="button" variant="ghost" size="sm" className="justify-start text-muted-foreground" onClick={() => setOpen(true)}>
        <Plus strokeWidth={1.75} aria-hidden /> Adicionar tarefa
      </Button>
    );

  return (
    <form onSubmit={submit} className="space-y-1.5">
      <Input
        autoFocus
        aria-label={`Nova tarefa em ${TASK_STATUS_LABEL[status]}`}
        placeholder="Título da tarefa"
        value={value}
        readOnly={busy}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            close();
          }
        }}
      />
      {error && <p role="alert" className={MSG_ERROR}>{error}</p>}
    </form>
  );
}

type CardContext = { category: Map<string, Category>; nameOf: Map<string, string>; photoOf: Map<string, string>; today: string; kids: Map<string, Task[]> };

function SortableTask({
  task,
  status,
  onOpen,
  reducedMotion,
  readOnly,
  ...ctx
}: { task: Task; status: TaskStatus; onOpen: (id: string) => void; reducedMotion: boolean; readOnly: boolean } & CardContext) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id: task.id,
    disabled: readOnly,
    transition: reducedMotion ? null : { duration: MOTION_MS, easing: "ease-out" },
  });
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Translate.toString(transform), transition }} className={cn(isDragging && "opacity-40")}>
      <TaskCard
        task={task}
        status={status}
        onOpen={onOpen}
        handle={
          readOnly ? (
            <span className="w-3 shrink-0" aria-hidden />
          ) : (
            <button
              ref={setActivatorNodeRef}
              type="button"
              aria-label="Arrastar tarefa"
              {...attributes}
              {...listeners}
              className="flex w-8 shrink-0 cursor-grab touch-none items-center justify-center rounded-l-lg text-muted-foreground hover:bg-accent hover:text-foreground active:cursor-grabbing"
            >
              <GripVertical className="size-4" strokeWidth={1.75} aria-hidden />
            </button>
          )
        }
        {...ctx}
      />
    </li>
  );
}

// Card sem blur (surface-card). A alça e o botão que abre o drawer são irmãos, nunca aninhados.
function TaskCard({
  task: t,
  status,
  onOpen,
  handle,
  overlay = false,
  category,
  nameOf,
  photoOf,
  today,
  kids,
}: { task: Task; status: TaskStatus; onOpen?: (id: string) => void; handle?: ReactNode; overlay?: boolean } & CardContext) {
  // Canceladas ficam fora do Quadro também como subtarefa (aparecem na Lista, pelo filtro "Canceladas").
  const subs = (kids.get(t.id) ?? []).filter((s) => s.status !== "cancelled");
  const progress = subtaskProgress(subs);
  const cat = t.category_id ? category.get(t.category_id) : undefined;
  const overdue = !!t.due_date && status !== "done" && t.due_date < today;
  const assignee = t.assignee_id ? nameOf.get(t.assignee_id) : undefined;
  const body = (
    <>
      {cat && (
        <span className="flex items-center gap-1.5 text-[0.8125rem] font-semibold text-brand-mid">
          <span className="size-2 shrink-0 rounded-full" style={{ background: categoryColor(cat.color) }} />
          {cat.name}
        </span>
      )}
      <span className={cn("text-[0.9375rem] font-medium", status === "done" && "text-muted-foreground")}>
        <span className="num mr-1.5 text-[0.8125rem] font-normal text-muted-foreground">{taskCode(t.code)}</span>
        {t.title}
      </span>
      {/* Descrição (P59): texto puro, até 3 linhas; os links ficam no painel (não dá para aninhar link no botão). */}
      {t.description?.trim() && <CardDescription text={t.description} />}
      <span className="flex flex-wrap items-center gap-2 text-[0.8125rem] text-muted-foreground">
        {assignee ? (
          <UserAvatar name={assignee} url={photoOf.get(t.assignee_id!)} />
        ) : (
          <span>Sem responsável</span>
        )}
        {t.routine_id && (
          <span className="flex shrink-0 items-center" title="Tarefa de rotina">
            <Repeat className="size-3.5" strokeWidth={1.75} aria-hidden />
            <span className="sr-only">Tarefa de rotina</span>
          </span>
        )}
        {t.due_date &&
          (overdue ? (
            <span className={cn("num ml-auto rounded-md px-2.5 py-0.5 text-xs whitespace-nowrap", OVERDUE_BADGE)}>vencida {shortDate(t.due_date)}</span>
          ) : (
            <span className="num ml-auto flex items-center gap-1 text-xs whitespace-nowrap">
              <CalendarDays className="size-3.5" strokeWidth={1.75} aria-hidden />
              {shortDate(t.due_date)}
            </span>
          ))}
      </span>
    </>
  );
  return (
    <div className={cn("surface-card flex min-h-11 text-left transition-colors duration-150", overlay ? "cursor-grabbing ring-2 ring-ring" : "hover:bg-accent")}>
      {overlay ? (
        <span className="flex w-8 shrink-0 items-center justify-center text-muted-foreground" aria-hidden>
          <GripVertical className="size-4" strokeWidth={1.75} />
        </span>
      ) : (
        handle
      )}
      {overlay ? (
        <div className="flex min-w-0 flex-1 flex-col gap-2.5 py-4 pr-4 pl-1">
          {body}
          {subs.length > 0 && <SubtaskSummary done={progress.done} total={progress.total} />}
        </div>
      ) : (
        <div className="flex min-w-0 flex-1 flex-col">
          <button
            type="button"
            onClick={() => onOpen?.(t.id)}
            className={cn("flex min-w-0 flex-col gap-2.5 py-4 pr-4 pl-1 text-left outline-offset-2", subs.length ? "rounded-tr-lg pb-3" : "flex-1 rounded-r-lg")}
          >
            {body}
          </button>
          {/* Subtarefas (P62): irmãs do botão do card, nunca aninhadas; cada uma abre o próprio painel. */}
          {subs.length > 0 && (
            <div className="space-y-1 border-t border-border pt-2 pr-2 pb-2.5">
              <SubtaskSummary done={progress.done} total={progress.total} />
              <ul className="space-y-0.5">
                {subs.map((s) => (
                  <li key={s.id}>
                    <SubtaskItem task={s} onOpen={onOpen} nameOf={nameOf} photoOf={photoOf} today={today} />
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function SubtaskSummary({ done, total }: { done: number; total: number }) {
  return (
    <p className="flex items-center gap-1.5 px-1 text-xs text-muted-foreground">
      <ListTree className="size-3.5" strokeWidth={1.75} aria-hidden />
      Subtarefas
      <span className="num">
        {done}/{total}
      </span>
      <span className="sr-only">feitas</span>
    </p>
  );
}

// Linha da subtarefa dentro do card da mãe: status, código, título, responsável e prazo.
function SubtaskItem({
  task: s,
  onOpen,
  nameOf,
  photoOf,
  today,
}: { task: Task; onOpen?: (id: string) => void } & Pick<CardContext, "nameOf" | "photoOf" | "today">) {
  const done = s.status === "done";
  const overdue = !!s.due_date && isOpenTask(s.status) && s.due_date < today;
  const assignee = s.assignee_id ? nameOf.get(s.assignee_id) : undefined;
  return (
    <button
      type="button"
      onClick={() => onOpen?.(s.id)}
      className="flex min-h-11 w-full items-center gap-2 rounded-md px-1.5 text-left text-[0.8125rem] outline-offset-2 hover:bg-muted md:min-h-9"
    >
      <span className={cn("size-2 shrink-0 rounded-full", TASK_STATUS_DOT[s.status])} aria-hidden />
      <span className="sr-only">{TASK_STATUS_LABEL[s.status]}:</span>
      <span className="num shrink-0 text-xs text-muted-foreground">{taskCode(s.code)}</span>
      <span className={cn("min-w-0 flex-1 truncate", done && "text-muted-foreground line-through")}>{s.title}</span>
      {assignee && <UserAvatar name={assignee} url={photoOf.get(s.assignee_id!)} size="xs" />}
      {s.due_date &&
        (overdue ? (
          <span className={cn("num shrink-0 rounded-md px-1.5 py-0.5 text-xs whitespace-nowrap", OVERDUE_BADGE)}>vencida {shortDate(s.due_date)}</span>
        ) : (
          <span className="num shrink-0 text-xs whitespace-nowrap text-muted-foreground">{shortDate(s.due_date)}</span>
        ))}
    </button>
  );
}
