"use client";

import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  type UniqueIdentifier,
} from "@dnd-kit/core";
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { CalendarDays, GripVertical, ListChecks, Plus, X } from "lucide-react";
import { LinkedText, TextLinks } from "@/components/linked-text";
import { BodyPortal, boardCollision, CardDescription, ColumnTitle, columnClass, EmptyColumn, noShift, placeInColumn } from "@/components/project/kanban";
import { columnOrder } from "@/lib/board";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { SaveStatus } from "@/components/ui/save-status";
import { shortDate } from "@/lib/format";
import { useAutosave } from "@/lib/use-autosave";
import { getSupabase } from "@/lib/supabase/client";
import { OVERDUE_BADGE, TASK_STATUS_DOT } from "@/lib/theme/status";
import { DIALOG, MSG_ERROR, OVERLAY, restoreFocus, TEXTAREA_CLASS, trapFocus } from "@/lib/ui";
import { cn } from "@/lib/utils";
import { BOARD_STATUSES, TASK_STATUS_LABEL, todayISO, type TaskStatus } from "@/types/domain";
import type { Json } from "@/types/database";

export type PersonalTask = {
  id: string;
  title: string;
  status: TaskStatus;
  due_date: string | null;
  position: number;
  notes: string | null;
  checklist: Json;
  concluded_at?: string | null; // preenchido pelo banco ao concluir; ordena a coluna Concluído (P35)
};
type ChecklistItem = { id: string; text: string; done: boolean };

const MAX_NOTES = 5000;
const MAX_ITEMS = 100;

// A coluna é jsonb: valida o formato ao ler, descartando o que não for item de checklist.
function readChecklist(raw: Json): ChecklistItem[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((x) => {
    if (!x || typeof x !== "object" || Array.isArray(x)) return [];
    const { id, text, done } = x;
    return typeof id === "string" && typeof text === "string" ? [{ id, text, done: done === true }] : [];
  });
}

const COLUMNS: TaskStatus[] = [...BOARD_STATUSES];
// "cancelled" existe no tipo, mas nunca é coluna: fica sempre vazio aqui.
type Order = Record<TaskStatus, string[]>;

const isColumn = (id: UniqueIdentifier): id is TaskStatus => (COLUMNS as UniqueIdentifier[]).includes(id);
const byPosition = (a: PersonalTask, b: PersonalTask) => a.position - b.position;

// Kanban individual (Minhas Tarefas): sem projeto, só do próprio usuário. Mesmo comportamento do kanban de projetos.
export function PersonalKanban({ tasks, onChanged }: { tasks: PersonalTask[]; onChanged: () => void }) {
  const [items, setItems] = useState(tasks);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [order, setOrder] = useState<Order | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const orderRef = useRef<Order | null>(null);
  const today = todayISO();

  // Lista nova do servidor substitui a local, exceto durante um arraste.
  useEffect(() => {
    if (!orderRef.current) setItems(tasks);
  }, [tasks]);

  const byId = useMemo(() => new Map(items.map((t) => [t.id, t])), [items]);
  const baseOrder: Order = useMemo(() => {
    const o: Order = { todo: [], doing: [], done: [], cancelled: [] };
    for (const c of COLUMNS) o[c] = columnOrder(items.filter((t) => t.status === c), c);
    return o;
  }, [items]);
  const shown = order ?? baseOrder;

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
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
    const o = orderRef.current ?? baseOrder;
    return COLUMNS.find((c) => o[c].includes(String(id)));
  };

  function onDragStart({ active }: DragStartEvent) {
    setError(null);
    setActiveId(String(active.id));
    writeOrder(baseOrder);
  }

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

  function cancelDrag() {
    setActiveId(null);
    writeOrder(null);
  }

  function onDragEnd({ active, over }: DragEndEvent) {
    const id = String(active.id);
    const col = containerOf(over?.id);
    let o = orderRef.current;
    if (!o || !col || !over) return cancelDrag();
    if (col !== "done" && !isColumn(over.id) && over.id !== active.id) {
      const from = o[col].indexOf(id);
      const to = o[col].indexOf(String(over.id));
      if (from >= 0 && to >= 0) o = { ...o, [col]: arrayMove(o[col], from, to) };
    }
    const ids = o[col];
    setActiveId(null);
    void commit(id, col, ids);
  }

  async function commit(id: string, status: TaskStatus, ids: string[]) {
    const moved = items.find((t) => t.id === id);
    if (!moved || (moved.status === status && baseOrder[status].join() === ids.join())) return writeOrder(null);

    const full = items.filter((t) => t.status === status && t.id !== id).sort(byPosition);
    // Concluído não usa a ordem manual: o card vai para o fim por position, e a tela ordena pela conclusão.
    const { position, renumber } = status === "done" ? { position: Math.max(0, ...full.map((t) => t.position)) + 1, renumber: undefined } : placeInColumn(full, ids, id);
    const nextPos = new Map(renumber ? renumber.map((x, i) => [x, i + 1]) : [[id, position]]);
    const concluded_at = status !== "done" ? null : moved.status === "done" ? moved.concluded_at : new Date().toISOString();
    setItems(
      items.map((t) =>
        t.id === id ? { ...t, status, concluded_at, position: nextPos.get(id)! } : nextPos.has(t.id) ? { ...t, position: nextPos.get(t.id)! } : t,
      ),
    );
    writeOrder(null);

    const supabase = getSupabase();
    const results = renumber
      ? await Promise.all(renumber.map((x, i) => supabase.from("personal_tasks").update(x === id ? { status, position: i + 1 } : { position: i + 1 }).eq("id", x)))
      : [await supabase.from("personal_tasks").update({ status, position }).eq("id", id)];
    const failed = results.find((r) => r.error)?.error;
    if (failed) setError(`Não foi possível mover a tarefa: ${failed.message}`);
    onChanged();
  }

  // Seletor no card (celular): leva a tarefa para o fim da coluna escolhida, sem arrastar.
  function changeStatus(id: string, status: TaskStatus) {
    if (byId.get(id)?.status === status) return;
    setError(null);
    void commit(id, status, [...baseOrder[status], id]);
  }

  async function addToColumn(status: TaskStatus, title: string): Promise<string | null> {
    const max = Math.max(0, ...items.filter((t) => t.status === status).map((t) => t.position));
    const { error } = await getSupabase().from("personal_tasks").insert({ title, status, position: max + 1 });
    if (error) return error.message;
    onChanged();
    return null;
  }

  const activeTask = activeId ? byId.get(activeId) : undefined;
  const editingTask = editing ? byId.get(editing) : undefined;

  return (
    <div className="space-y-4">
      {error && <p role="alert" className={MSG_ERROR}>{error}</p>}
      <DndContext
        id="kanban-pessoal"
        sensors={sensors}
        collisionDetection={boardCollision}
        accessibility={{
          screenReaderInstructions: {
            draggable: "Para mover a tarefa, pressione espaço ou Enter. Use as setas para trocar de posição ou de coluna e pressione espaço ou Enter para soltar. Esc cancela.",
          },
        }}
        onDragStart={onDragStart}
        onDragOver={onDragOver}
        onDragEnd={onDragEnd}
        onDragCancel={cancelDrag}
      >
        <div className="grid gap-4 lg:grid-cols-3">
          {COLUMNS.map((status) => (
            <Column key={status} status={status} target={!!activeId && shown[status].includes(activeId)}>
              <ColumnTitle status={status} count={shown[status].length} />
              <SortableContext id={status} items={shown[status]} strategy={status === "done" ? noShift : verticalListSortingStrategy}>
                <ul className="flex flex-col gap-2.5">
                  {shown[status].map((id) => {
                    const t = byId.get(id);
                    return t ? <SortableTask key={id} task={t} status={status} today={today} onOpen={setEditing} onStatus={changeStatus} /> : null;
                  })}
                </ul>
              </SortableContext>
              {shown[status].length === 0 && <EmptyColumn status={status} dragging={!!activeId} />}
              <ColumnAdd status={status} onAdd={addToColumn} />
            </Column>
          ))}
        </div>
        <BodyPortal>
          <DragOverlay>{activeTask && <TaskCard task={activeTask} status={activeTask.status} today={today} overlay />}</DragOverlay>
        </BodyPortal>
      </DndContext>
      {editingTask && (
        <EditDialog
          key={editingTask.id}
          task={editingTask}
          onClose={() => setEditing(null)}
          onChanged={onChanged}
        />
      )}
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

function ColumnAdd({ status, onAdd }: { status: TaskStatus; onAdd: (status: TaskStatus, title: string) => Promise<string | null> }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const restore = useRef(false);

  useEffect(() => {
    if (!open && restore.current) {
      restore.current = false;
      buttonRef.current?.focus();
    }
  }, [open]);

  const close = () => {
    restore.current = true;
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

function SortableTask({
  task,
  status,
  today,
  onOpen,
  onStatus,
}: {
  task: PersonalTask;
  status: TaskStatus;
  today: string;
  onOpen: (id: string) => void;
  onStatus: (id: string, status: TaskStatus) => void;
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: task.id });
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Translate.toString(transform), transition }} className={cn(isDragging && "opacity-40")}>
      <TaskCard
        task={task}
        status={status}
        today={today}
        onOpen={onOpen}
        onStatus={onStatus}
        handle={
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
        }
      />
    </li>
  );
}

function TaskCard({
  task: t,
  status,
  today,
  onOpen,
  onStatus,
  handle,
  overlay = false,
}: {
  task: PersonalTask;
  status: TaskStatus;
  today: string;
  onOpen?: (id: string) => void;
  onStatus?: (id: string, status: TaskStatus) => void;
  handle?: ReactNode;
  overlay?: boolean;
}) {
  const overdue = !!t.due_date && status !== "done" && t.due_date < today;
  const items = readChecklist(t.checklist);
  const doneCount = items.filter((i) => i.done).length;
  const body = (
    <>
      <span className={cn("text-[0.9375rem] font-medium", status === "done" && "text-muted-foreground")}>{t.title}</span>
      {t.notes?.trim() && <CardDescription text={t.notes} />}
      {t.due_date &&
        (overdue ? (
          <span className={cn("num rounded-md px-2.5 py-0.5 text-xs whitespace-nowrap self-start", OVERDUE_BADGE)}>vencida {shortDate(t.due_date)}</span>
        ) : (
          <span className="num flex items-center gap-1 text-xs whitespace-nowrap text-muted-foreground">
            <CalendarDays className="size-3.5" strokeWidth={1.75} aria-hidden />
            {shortDate(t.due_date)}
          </span>
        ))}
      {items.length > 0 && (
        <span className="num flex items-center gap-1 text-xs whitespace-nowrap text-muted-foreground">
          <ListChecks className="size-3.5" strokeWidth={1.75} aria-hidden />
          {doneCount}/{items.length}
        </span>
      )}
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
        <div className="flex min-w-0 flex-1 flex-col gap-2 py-4 pr-4 pl-1">{body}</div>
      ) : (
        <div className="flex min-w-0 flex-1 flex-col">
          <button type="button" onClick={() => onOpen?.(t.id)} className="flex min-w-0 flex-col gap-2 rounded-tr-lg pt-4 pr-4 pb-2.5 pl-1 text-left outline-offset-2">
            {body}
          </button>
          {/* Status direto no card: no celular, trocar de coluna sem arrastar. Fora do botão (sem controle aninhado). */}
          <div className="pr-4 pb-3 pl-1">
            <Select
              value={status}
              onChange={(e) => onStatus?.(t.id, e.target.value as TaskStatus)}
              aria-label={`Status de ${t.title}`}
              className="h-8 rounded-md border border-input bg-surface-card px-2.5 text-xs text-foreground outline-none focus-visible:border-ring"
            >
              {BOARD_STATUSES.map((s) => (
                <option key={s} value={s}>
                  <span className="flex items-center gap-1.5">
                    <span className={cn("size-2 shrink-0 rounded-full", TASK_STATUS_DOT[s])} aria-hidden />
                    {TASK_STATUS_LABEL[s]}
                  </span>
                </option>
              ))}
            </Select>
          </div>
        </div>
      )}
    </div>
  );
}

// Edição: título, prazo, observações, checklist e exclusão (só da própria tarefa pessoal).
// Salvamento automático: cada alteração é gravada após uma pausa; fechar grava o que faltar.
function EditDialog({ task, onClose, onChanged }: { task: PersonalTask; onClose: () => void; onChanged: () => void }) {
  const [title, setTitle] = useState(task.title);
  const [due, setDue] = useState(task.due_date ?? "");
  const [notes, setNotes] = useState(task.notes ?? "");
  const [items, setItems] = useState(() => readChecklist(task.checklist));
  const [newItem, setNewItem] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [closeRequested, setCloseRequested] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();

  useEffect(() => {
    const opener = document.activeElement;
    return () => restoreFocus(opener);
  }, []);

  const autosave = useAutosave(
    { title: title.trim(), due_date: due || null, notes: notes.trim() || null, checklist: items },
    {
      valid: (v) => v.title !== "",
      save: async (v) => {
        const { error } = await getSupabase().from("personal_tasks").update(v).eq("id", task.id);
        if (error) return error.message;
        onChanged();
        return null;
      },
    },
  );

  // Fechar: o item digitado e ainda não confirmado entra no checklist; depois de renderizar
  // (o autosave já recebeu o valor novo), grava o pendente e fecha. Sem conseguir gravar, pergunta.
  function requestClose() {
    const pending = newItem.trim();
    if (pending && items.length < MAX_ITEMS) {
      setItems([...items, { id: crypto.randomUUID(), text: pending, done: false }]);
      setNewItem("");
    }
    setCloseRequested(true);
  }
  const { flush, cancel } = autosave;
  useEffect(() => {
    if (!closeRequested) return;
    let active = true;
    flush().then((ok) => {
      if (!active) return;
      setCloseRequested(false);
      if (ok) onClose();
      else setConfirmDiscard(true);
    });
    return () => {
      active = false;
    };
  }, [closeRequested, flush, onClose]);

  function addItem() {
    const text = newItem.trim();
    if (!text || items.length >= MAX_ITEMS) return;
    setItems([...items, { id: crypto.randomUUID(), text, done: false }]);
    setNewItem("");
  }

  async function remove() {
    setBusy(true);
    const { error } = await getSupabase().from("personal_tasks").delete().eq("id", task.id);
    setBusy(false);
    setConfirming(false);
    if (error) return setError(error.message);
    cancel();
    onChanged();
    onClose();
  }

  return createPortal(
    <div className={cn(OVERLAY, "z-50 items-center justify-center p-4")} onMouseDown={(e) => e.target === e.currentTarget && requestClose()}>
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={cn(DIALOG, "max-h-[90dvh] overflow-y-auto")}
        onKeyDown={(e) => {
          if (e.key === "Escape" && !confirming && !confirmDiscard) requestClose();
          trapFocus(e, ref.current);
        }}
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void flush();
          }}
        >
          <h2 id={titleId}>Editar tarefa</h2>
          <label className="block space-y-1.5 text-sm">
            <span className="text-muted-foreground">Título</span>
            <Input autoFocus required value={title} onChange={(e) => setTitle(e.target.value)} />
          </label>
          <label className="block space-y-1.5 text-sm">
            <span className="text-muted-foreground">Prazo</span>
            <Input type="date" value={due} onChange={(e) => setDue(e.target.value)} />
          </label>
          <fieldset className="space-y-2 text-sm">
            <legend className="text-muted-foreground">
              Checklist{items.length > 0 && <span className="num"> ({items.filter((i) => i.done).length}/{items.length})</span>}
            </legend>
            {items.length > 0 && (
              <ul className="space-y-1">
                {items.map((it) => (
                  <li key={it.id} className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      aria-label={`Concluir: ${it.text}`}
                      className="size-4 shrink-0 accent-primary"
                      checked={it.done}
                      onChange={() => setItems(items.map((x) => (x.id === it.id ? { ...x, done: !x.done } : x)))}
                    />
                    <span className={cn("min-w-0 flex-1 wrap-anywhere", it.done && "text-muted-foreground line-through")}>
                      <LinkedText text={it.text} />
                    </span>
                    <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remover item: ${it.text}`} onClick={() => setItems(items.filter((x) => x.id !== it.id))}>
                      <X strokeWidth={1.75} aria-hidden />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            <div className="flex gap-2">
              <Input
                aria-label="Novo item do checklist"
                placeholder="Adicionar item"
                maxLength={200}
                value={newItem}
                onChange={(e) => setNewItem(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addItem();
                  }
                }}
              />
              <Button type="button" variant="outline" onClick={addItem} disabled={!newItem.trim() || items.length >= MAX_ITEMS}>
                <Plus strokeWidth={1.75} aria-hidden /> Adicionar
              </Button>
            </div>
          </fieldset>
          <label className="block space-y-1.5 text-sm">
            <span className="text-muted-foreground">Observações</span>
            <textarea className={cn(TEXTAREA_CLASS, "min-h-24")} maxLength={MAX_NOTES} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </label>
          <TextLinks text={notes} className="-mt-2" />
          {error && <p role="alert" className={MSG_ERROR}>{error}</p>}
          <SaveStatus state={autosave.state} error={autosave.error} invalidText="Informe o título para salvar." />
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="ghost" onClick={() => setConfirming(true)} disabled={busy}>
              Excluir
            </Button>
            <Button type="button" className="ml-auto" onClick={requestClose} disabled={closeRequested}>
              Fechar
            </Button>
          </div>
        </form>
      </div>
      <ConfirmDialog
        open={confirming}
        title="Excluir tarefa?"
        description="Esta tarefa pessoal será removida."
        confirmLabel="Excluir"
        destructive
        busy={busy}
        onConfirm={remove}
        onCancel={() => setConfirming(false)}
      />
      <ConfirmDialog
        open={confirmDiscard}
        title="Descartar alterações?"
        description="As últimas alterações desta tarefa não puderam ser salvas (título vazio ou erro ao gravar) e serão perdidas."
        confirmLabel="Descartar"
        cancelLabel="Continuar editando"
        destructive
        onConfirm={() => {
          cancel();
          onClose();
        }}
        onCancel={() => setConfirmDiscard(false)}
      />
    </div>,
    document.body,
  );
}
