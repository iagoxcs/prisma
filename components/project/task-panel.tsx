"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent, type RefObject } from "react";
import { createPortal } from "react-dom";
import { CornerLeftUp, Download, Paperclip, Repeat, Unlink, X } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { DocCategoryField, useCanCategorize } from "@/components/documents/doc-category";
import { PreviewButton } from "@/components/files/file-preview";
import { LinkedText, TextLinks } from "@/components/linked-text";
import { SubtaskDeleteChoice } from "@/components/project/task-list";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { downloadFile, formatSize } from "@/lib/attachments";
import { dateTime, shortDate, taskCode } from "@/lib/format";
import { getSupabase } from "@/lib/supabase/client";
import { OVERDUE_BADGE, TASK_STATUS_COLOR, TASK_STATUS_DOT } from "@/lib/theme/status";
import { MSG_ERROR, OVERLAY, SELECT_CLASS as BASE_SELECT, TEXTAREA_CLASS, restoreFocus, trapFocus } from "@/lib/ui";
import { useAutosave } from "@/lib/use-autosave";
import { useQuery } from "@/lib/use-query";
import { SaveStatus } from "@/components/ui/save-status";
import { UserAvatar } from "@/components/ui/user-avatar";
import { useAvatarUrls } from "@/lib/avatar";
import { subtaskProgress } from "@/lib/subtasks";
import { cn } from "@/lib/utils";
import {
  isOpenTask,
  MAX_ATTACHMENT_BYTES,
  TASK_STATUS_LABEL,
  todayISO,
  type Attachment,
  type Category,
  type ChecklistItem,
  type Person,
  type Task,
  type TaskComment,
  type TaskStatus,
} from "@/types/domain";
import { Select } from "@/components/ui/select";

const BUCKET = "task-attachments";
const SELECT_CLASS = `${BASE_SELECT} w-full`;

// Atalhos do cabeçalho: o id fica num invólucro, para não mexer nas seções em si.
// Subtarefas (P62) só aparece em tarefa-raiz: subtarefa não tem subtarefa.
const SECTIONS = [
  { id: "subtarefas", label: "Subtarefas" },
  { id: "checklist", label: "Checklist" },
  { id: "anexos", label: "Anexos" },
  { id: "comentarios", label: "Comentários" },
];

// Com prefers-reduced-motion, o salto é instantâneo.
function scrollToSection(id: string) {
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  document.getElementById(id)?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
}

/** Ações da tarefa que dependem do perfil: criar subtarefa, excluir, remover anexo de outra pessoa, comentário interno. */
export type TaskPowers = { create: boolean; delete: boolean; moderate: boolean; internalComments: boolean };

export function TaskPanel({
  taskId,
  task,
  tasks,
  onOpen,
  categories,
  people,
  powers,
  readOnly = false,
  onClose,
  onChanged,
}: {
  taskId: string;
  task: Task | undefined;
  /** Tarefas do projeto: mãe, subtarefas e candidatas a vínculo (P62). */
  tasks: Task[];
  /** Abre outra tarefa no mesmo painel (mãe ou subtarefa). */
  onOpen: (id: string) => void;
  categories: Category[];
  people: Person[];
  /** O que o perfil pode nesta tarefa (capacidades, calculadas pela página do projeto). Só UX: a RLS decide. */
  powers: TaskPowers;
  /** Projeto arquivado (E6): tudo desligado, exceto ler, baixar e pré-visualizar anexos. */
  readOnly?: boolean;
  onClose: () => void;
  onChanged: () => void;
}) {
  const asideRef = useRef<HTMLElement>(null);
  const saverRef = useRef<SaverHandle | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  // Tarefa a abrir depois de descartar (troca para mãe ou subtarefa); nulo = fechar o painel.
  const [pendingOpen, setPendingOpen] = useState<string | null>(null);
  const closing = useRef(false);
  const hasTask = !!task;

  // Ao abrir, o foco entra no drawer; ao desmontar, volta para quem o abriu (card do Kanban, barra do Gantt).
  useEffect(() => {
    if (!hasTask) return;
    const opener = document.activeElement;
    asideRef.current?.focus();
    return () => restoreFocus(opener);
  }, [hasTask]);

  // Trocar de tarefa no painel (mãe ↔ subtarefa): volta ao topo e o foco fica no drawer.
  useEffect(() => {
    asideRef.current?.scrollTo({ top: 0 });
    asideRef.current?.focus();
  }, [taskId]);

  // Esc, véu e X passam por aqui: grava na hora o que estiver pendente em Details e fecha.
  // Se não der para gravar (título vazio ou erro), pede confirmação antes de descartar.
  const requestClose = async () => {
    if (closing.current) return;
    closing.current = true;
    const ok = (await saverRef.current?.flush()) ?? true;
    closing.current = false;
    if (ok) onClose();
    else {
      setPendingOpen(null);
      setConfirmDiscard(true);
    }
  };

  // Abrir a mãe ou uma subtarefa: grava antes o que estiver pendente, como ao fechar.
  const switchTo = async (id: string) => {
    if (closing.current) return;
    closing.current = true;
    const ok = (await saverRef.current?.flush()) ?? true;
    closing.current = false;
    if (ok) onOpen(id);
    else {
      setPendingOpen(id);
      setConfirmDiscard(true);
    }
  };

  if (!task) return null;
  const overdue = !!task.due_date && isOpenTask(task.status) && task.due_date < todayISO();
  const parent = task.parent_id ? tasks.find((t) => t.id === task.parent_id) : undefined;
  const sections = task.parent_id ? SECTIONS.filter((s) => s.id !== "subtarefas") : SECTIONS;
  // Portal para o <body>: a lâmina (<main>) tem backdrop-filter, que prenderia o position: fixed dentro dela.
  // O drawer é sólido (bg-popover), como os diálogos: vidro sobre o Kanban comprometia a leitura dos campos.
  // key força o formulário a reinicializar ao trocar de tarefa.
  return (
    <>
      {createPortal(
        <div className={`${OVERLAY} z-40 justify-end p-0 md:p-5`} onClick={requestClose}>
          <aside
            ref={asideRef}
            role="dialog"
            aria-modal="true"
            aria-label={`Detalhes da tarefa ${taskCode(task.code)}: ${task.title}`}
            tabIndex={-1}
            className="h-full w-full max-w-xl space-y-7 overflow-y-auto border-glass-edge bg-popover p-6 text-popover-foreground shadow-[var(--glass-shadow)] outline-none md:rounded-2xl md:border md:p-7"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (e.key === "Escape") requestClose();
              trapFocus(e, asideRef.current);
            }}
          >
            {/* Fixo no topo da rolagem; as margens negativas anulam o padding do aside para cobrir a borda. */}
            <header className="sticky top-0 z-10 -mx-6 -mt-6 space-y-2 border-b border-border bg-popover px-6 pt-6 pb-3 md:-mx-7 md:-mt-7 md:px-7 md:pt-7">
              <div className="flex items-center gap-3">
                <h2 className="min-w-0 flex-1 truncate text-base font-semibold" title={task.title}>{task.title}</h2>
                <Button variant="ghost" size="icon" aria-label="Fechar" className="shrink-0" onClick={requestClose}>
                  <X strokeWidth={1.75} />
                </Button>
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.8125rem]">
                <span className="num text-muted-foreground" title="Código da tarefa">{taskCode(task.code)}</span>
                <span className="flex items-center gap-1.5 text-muted-foreground">
                  <span className="size-2 shrink-0 rounded-full" style={{ background: TASK_STATUS_COLOR[task.status] }} aria-hidden />
                  {TASK_STATUS_LABEL[task.status]}
                </span>
                {overdue && <span className={cn("num rounded-md px-2.5 py-0.5 text-xs", OVERDUE_BADGE)}>vencida {shortDate(task.due_date!)}</span>}
                {task.routine_id && (
                  <span className="flex items-center gap-1.5 text-muted-foreground">
                    <Repeat className="size-3.5" strokeWidth={1.75} aria-hidden /> Tarefa de rotina
                  </span>
                )}
                <nav aria-label="Seções da tarefa" className="ml-auto flex flex-wrap gap-1">
                  {sections.map((s) => (
                    <a
                      key={s.id}
                      href={`#${s.id}`}
                      className="rounded-md px-2 py-1 font-medium text-muted-foreground hover:bg-accent hover:text-foreground"
                      onClick={(e) => {
                        e.preventDefault();
                        scrollToSection(s.id);
                      }}
                    >
                      {s.label}
                    </a>
                  ))}
                </nav>
              </div>
              {parent && (
                <button
                  type="button"
                  onClick={() => switchTo(parent.id)}
                  className="-ml-1 flex min-h-9 max-w-full items-center gap-1.5 rounded-md px-1 text-left text-[0.8125rem] text-muted-foreground hover:bg-accent hover:text-foreground"
                >
                  <CornerLeftUp className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden />
                  <span className="shrink-0">Subtarefa de</span>
                  <span className="num shrink-0">{taskCode(parent.code)}</span>
                  <span className="min-w-0 truncate font-medium text-foreground">{parent.title}</span>
                </button>
              )}
            </header>
            {readOnly && <p className="text-sm text-muted-foreground">Projeto arquivado: a tarefa fica só para consulta.</p>}
            {/* fieldset disabled desliga de uma vez campos e checklist do projeto arquivado. */}
            <fieldset disabled={readOnly} className="m-0 min-w-0 space-y-7 border-0 p-0">
              <Details
                key={taskId}
                task={task}
                tasks={tasks}
                categories={categories}
                people={people}
                canDelete={powers.delete}
                onChanged={onChanged}
                onClose={onClose}
                saverRef={saverRef}
              />
            </fieldset>
            {/* Fora do fieldset: no projeto arquivado, as subtarefas ainda abrem para consulta. */}
            {!task.parent_id && (
              <div id="subtarefas" className="scroll-mt-28">
                <Subtasks task={task} tasks={tasks} people={people} canCreate={powers.create} readOnly={readOnly} onOpen={switchTo} onChanged={onChanged} />
              </div>
            )}
            <fieldset disabled={readOnly} className="m-0 min-w-0 space-y-7 border-0 p-0">
              <div id="checklist" className="scroll-mt-28">
                <Checklist taskId={taskId} />
              </div>
            </fieldset>
            <div id="anexos" className="scroll-mt-28">
              <Attachments taskId={taskId} projectId={task.project_id} canModerate={powers.moderate} readOnly={readOnly} />
            </div>
            <div id="comentarios" className="scroll-mt-28">
              <Comments taskId={taskId} canInternal={powers.internalComments} readOnly={readOnly} />
            </div>
          </aside>
        </div>,
        document.body,
      )}
      <ConfirmDialog
        open={confirmDiscard}
        title="Descartar alterações?"
        description="As últimas alterações nos detalhes desta tarefa não puderam ser salvas (título vazio ou erro ao gravar) e serão perdidas."
        confirmLabel="Descartar"
        cancelLabel="Continuar editando"
        destructive
        onConfirm={() => {
          saverRef.current?.cancel();
          setConfirmDiscard(false);
          if (pendingOpen) onOpen(pendingOpen);
          else onClose();
        }}
        onCancel={() => setConfirmDiscard(false)}
      />
    </>
  );
}

function formFromTask(task: Task) {
  return {
    title: task.title,
    description: task.description ?? "",
    status: task.status,
    assignee_id: task.assignee_id ?? "",
    client_owner: task.client_owner ?? "",
    category_id: task.category_id ?? "",
    start_date: task.start_date ?? "",
    due_date: task.due_date ?? "",
    parent_id: task.parent_id ?? "",
  };
}

type TaskForm = ReturnType<typeof formFromTask>;

function taskPayload(f: TaskForm) {
  return {
    title: f.title.trim(),
    description: f.description || null,
    status: f.status,
    assignee_id: f.assignee_id || null,
    client_owner: f.client_owner.trim() || null,
    category_id: f.category_id || null,
    start_date: f.start_date || null,
    due_date: f.due_date || null,
    parent_id: f.parent_id || null,
  };
}

type SaverHandle = { flush: () => Promise<boolean>; cancel: () => void };

function Details({
  task,
  tasks,
  categories,
  people,
  canDelete,
  onChanged,
  onClose,
  saverRef,
}: {
  task: Task;
  tasks: Task[];
  categories: Category[];
  people: Person[];
  canDelete: boolean;
  onChanged: () => void;
  onClose: () => void;
  saverRef: RefObject<SaverHandle | null>;
}) {
  // O formulário nasce da tarefa e não é sobrescrito pelos recarregamentos (Realtime) enquanto está aberto.
  const [form, setForm] = useState(() => formFromTask(task));
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteKids, setDeleteKids] = useState(false);
  // Subtarefas (P62): todas, inclusive canceladas (entram na escolha da exclusão).
  const childIds = useMemo(() => tasks.filter((t) => t.parent_id === task.id).map((t) => t.id), [tasks, task.id]);
  // Candidatas a mãe: tarefas-raiz do projeto, sem a própria; a mãe atual fica mesmo se cancelada.
  const parentOptions = useMemo(
    () => tasks.filter((t) => !t.parent_id && t.id !== task.id && (t.status !== "cancelled" || t.id === task.parent_id)),
    [tasks, task.id, task.parent_id],
  );

  // Salvamento automático: envia só os campos que mudaram desde a última gravação.
  const autosave = useAutosave(form, {
    valid: (f) => f.title.trim() !== "",
    save: async (f, prev) => {
      const payload = taskPayload(f);
      const before = taskPayload(prev);
      const changes = Object.fromEntries(Object.entries(payload).filter(([k, v]) => v !== before[k as keyof typeof before]));
      if (Object.keys(changes).length === 0) return null;
      const { error } = await getSupabase().from("tasks").update(changes).eq("id", task.id);
      if (error) return error.code === "23514" ? "o prazo não pode ser anterior ao início." : error.message;
      onChanged();
      return null;
    },
  });
  const { flush, cancel } = autosave;
  useEffect(() => {
    saverRef.current = { flush, cancel };
    return () => {
      saverRef.current = null;
    };
  });

  async function remove() {
    setDeleting(true);
    // Sem marcar "excluir também", as subtarefas ficam no projeto, sem mãe (on delete set null).
    const ids = deleteKids ? [task.id, ...childIds] : [task.id];
    const { data, error } = await getSupabase().from("tasks").delete().in("id", ids).select("id");
    setDeleting(false);
    if (error || !data?.some((r) => r.id === task.id)) {
      setConfirmDelete(false);
      return setError(error?.message ?? "Sem permissão para excluir esta tarefa.");
    }
    cancel();
    onChanged();
    onClose();
  }

  const set = (k: keyof typeof form, v: string) => setForm((f) => ({ ...f, [k]: v }));

  // Enter num campo ou sair do formulário grava na hora, sem esperar a pausa.
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        void flush();
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) void flush();
      }}
    >
      <Input aria-label="Título" className="h-12 text-lg font-semibold md:text-lg" required value={form.title} onChange={(e) => set("title", e.target.value)} />
      <textarea
        aria-label="Descrição"
        placeholder="Descrição"
        rows={4}
        className={TEXTAREA_CLASS}
        value={form.description}
        onChange={(e) => set("description", e.target.value)}
      />
      <TextLinks text={form.description} className="-mt-2" />
      <div className="grid grid-cols-1 gap-4 rounded-xl bg-secondary p-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="t-status">Status</Label>
          <Select id="t-status" className={SELECT_CLASS} value={form.status} onChange={(e) => set("status", e.target.value as TaskStatus)}>
            {(Object.keys(TASK_STATUS_LABEL) as TaskStatus[]).map((s) => (
              <option key={s} value={s}>{TASK_STATUS_LABEL[s]}</option>
            ))}
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="t-assignee">Responsável</Label>
          <Select id="t-assignee" className={SELECT_CLASS} value={form.assignee_id} onChange={(e) => set("assignee_id", e.target.value)}>
            <option value="">Sem responsável</option>
            {people.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </Select>
        </div>
        <div className="space-y-1.5 sm:col-span-2">
          <Label htmlFor="t-client-owner">Responsável no Cliente</Label>
          <Input id="t-client-owner" maxLength={120} placeholder="Nome de quem acompanha no cliente" value={form.client_owner} onChange={(e) => set("client_owner", e.target.value)} />
        </div>
        <div className="space-y-1.5 sm:col-span-2">
          <Label htmlFor="t-scope">Escopo</Label>
          <Select id="t-scope" className={SELECT_CLASS} value={form.category_id} onChange={(e) => set("category_id", e.target.value)}>
            <option value="">Sem escopo</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </Select>
        </div>
        <div className="space-y-1.5 sm:col-span-2">
          <Label htmlFor="t-parent">Tarefa-mãe</Label>
          <Select id="t-parent" className={SELECT_CLASS} value={form.parent_id} disabled={childIds.length > 0} onChange={(e) => set("parent_id", e.target.value)}>
            <option value="">Nenhuma (tarefa principal)</option>
            {form.parent_id && !parentOptions.some((p) => p.id === form.parent_id) && <option value={form.parent_id}>Tarefa-mãe atual</option>}
            {parentOptions.map((p) => (
              <option key={p.id} value={p.id}>{`${taskCode(p.code)} ${p.title}`}</option>
            ))}
          </Select>
          {childIds.length > 0 && (
            <p className="text-[0.8125rem] text-muted-foreground">Esta tarefa tem subtarefas, por isso não pode virar subtarefa.</p>
          )}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="t-start">Início</Label>
          <Input id="t-start" type="date" className="num" value={form.start_date} onChange={(e) => set("start_date", e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="t-due">Prazo</Label>
          <Input id="t-due" type="date" className="num" value={form.due_date} onChange={(e) => set("due_date", e.target.value)} />
        </div>
      </div>
      {error && <p role="alert" className={MSG_ERROR}>{error}</p>}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SaveStatus state={autosave.state} error={autosave.error} invalidText="Informe o título para salvar." />
        {canDelete && (
          <Button type="button" variant="ghost" className="text-destructive hover:text-destructive" onClick={() => setConfirmDelete(true)}>Excluir tarefa</Button>
        )}
      </div>
      <ConfirmDialog
        open={confirmDelete}
        title="Excluir tarefa?"
        description="Esta ação não pode ser desfeita."
        confirmLabel="Excluir tarefa"
        destructive
        busy={deleting}
        onConfirm={remove}
        onCancel={() => {
          setConfirmDelete(false);
          setDeleteKids(false);
        }}
      >
        {childIds.length > 0 && (
          <SubtaskDeleteChoice count={childIds.length} deleteKids={deleteKids} onChange={setDeleteKids} name={`excluir-subtarefas-${task.id}`} />
        )}
      </ConfirmDialog>
    </form>
  );
}

// Subtarefas (P62): progresso, lista (abrir e desvincular), criação e vínculo de tarefa existente.
// A RLS decide: criar pede task.create; vincular e desvincular pedem edição na subtarefa.
function Subtasks({
  task,
  tasks,
  people,
  canCreate,
  readOnly,
  onOpen,
  onChanged,
}: {
  task: Task;
  tasks: Task[];
  people: Person[];
  canCreate: boolean;
  readOnly: boolean;
  onOpen: (id: string) => void;
  onChanged: () => void;
}) {
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const children = useMemo(() => tasks.filter((t) => t.parent_id === task.id).sort((a, b) => a.position - b.position), [tasks, task.id]);
  // Vincular: tarefas-raiz do projeto que não têm subtarefas (um nível só), sem a própria e sem as canceladas.
  const candidates = useMemo(() => {
    const parents = new Set(tasks.flatMap((t) => (t.parent_id ? [t.parent_id] : [])));
    return tasks.filter((t) => !t.parent_id && t.id !== task.id && t.status !== "cancelled" && !parents.has(t.id));
  }, [tasks, task.id]);
  const names = useMemo(() => new Map(people.map((p) => [p.id, p.name])), [people]);
  const avatarUrls = useAvatarUrls(people.map((p) => p.avatar_path));
  const photoOf = (id: string) => {
    const path = people.find((p) => p.id === id)?.avatar_path;
    return path ? avatarUrls.get(path) : undefined;
  };
  const { done, total } = subtaskProgress(children);
  const today = todayISO();

  async function add(e: FormEvent) {
    e.preventDefault();
    const text = title.trim();
    if (!text || busy) return;
    setBusy(true);
    setError(null);
    // Herda o escopo da mãe e entra no fim de A Fazer.
    const max = Math.max(0, ...tasks.filter((t) => t.status === "todo").map((t) => t.position));
    const { error } = await getSupabase()
      .from("tasks")
      .insert({ project_id: task.project_id, title: text, parent_id: task.id, category_id: task.category_id, position: max + 1 });
    setBusy(false);
    if (error) return setError(error.message);
    setTitle("");
    onChanged();
  }

  async function setParent(id: string, parentId: string | null) {
    setError(null);
    const { data, error } = await getSupabase().from("tasks").update({ parent_id: parentId }).eq("id", id).select("id");
    if (error) return setError(error.message);
    if (!data?.length) return setError("Sem permissão para alterar essa tarefa.");
    onChanged();
  }

  return (
    <section className="space-y-3">
      <h3 className="flex items-center gap-2">
        Subtarefas
        {total > 0 && (
          <span className="num text-sm font-normal text-muted-foreground">
            {done}/{total}
          </span>
        )}
      </h3>
      {total > 0 && (
        <div className="h-1 overflow-hidden rounded-full bg-brand-shallow" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done} aria-label="Progresso das subtarefas">
          <div className="h-full rounded-full bg-status-doing transition-[width] duration-200" style={{ width: `${(done / total) * 100}%` }} />
        </div>
      )}
      {children.length > 0 ? (
        <ul className="space-y-0.5">
          {children.map((c) => {
            const late = !!c.due_date && isOpenTask(c.status) && c.due_date < today;
            const assignee = c.assignee_id ? names.get(c.assignee_id) : undefined;
            return (
              <li key={c.id} className="flex min-h-11 items-center gap-1 text-sm">
                <button
                  type="button"
                  onClick={() => onOpen(c.id)}
                  className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-md px-1.5 text-left hover:bg-accent"
                >
                  <span className={cn("size-2 shrink-0 rounded-full", TASK_STATUS_DOT[c.status])} aria-hidden />
                  <span className="sr-only">{TASK_STATUS_LABEL[c.status]}:</span>
                  <span className="num shrink-0 text-xs text-muted-foreground">{taskCode(c.code)}</span>
                  <span className={cn("min-w-0 flex-1 truncate", (c.status === "done" || c.status === "cancelled") && "text-muted-foreground line-through")}>
                    {c.title}
                  </span>
                  {assignee && <UserAvatar name={assignee} url={photoOf(c.assignee_id!)} size="xs" />}
                  {c.due_date &&
                    (late ? (
                      <span className={cn("num shrink-0 rounded-md px-1.5 py-0.5 text-xs whitespace-nowrap", OVERDUE_BADGE)}>vencida {shortDate(c.due_date)}</span>
                    ) : (
                      <span className="num shrink-0 text-xs whitespace-nowrap text-muted-foreground">{shortDate(c.due_date)}</span>
                    ))}
                </button>
                {!readOnly && (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Desvincular ${taskCode(c.code)} ${c.title}`}
                    title="Desvincular (vira tarefa comum)"
                    className="shrink-0 text-muted-foreground"
                    onClick={() => setParent(c.id, null)}
                  >
                    <Unlink strokeWidth={1.75} />
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-[0.8125rem] text-muted-foreground">Nenhuma subtarefa.</p>
      )}
      {!readOnly && canCreate && (
        <form onSubmit={add} className="flex gap-2">
          <Input placeholder="Nova subtarefa" aria-label="Título da nova subtarefa" required value={title} readOnly={busy} onChange={(e) => setTitle(e.target.value)} />
          <Button type="submit" variant="outline" disabled={busy}>
            Adicionar
          </Button>
        </form>
      )}
      {!readOnly && candidates.length > 0 && (
        <Select aria-label="Vincular tarefa existente como subtarefa" className={SELECT_CLASS} value="" onChange={(e) => e.target.value && setParent(e.target.value, task.id)}>
          <option value="">Vincular tarefa existente…</option>
          {candidates.map((c) => (
            <option key={c.id} value={c.id}>{`${taskCode(c.code)} ${c.title}`}</option>
          ))}
        </Select>
      )}
      {error && <p role="alert" className={MSG_ERROR}>{error}</p>}
    </section>
  );
}

function Checklist({ taskId }: { taskId: string }) {
  const items = useQuery<ChecklistItem[]>(
    () => getSupabase().from("checklist_items").select("id, task_id, text, done, position").eq("task_id", taskId).order("position").order("created_at"),
    [taskId],
  );
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const list = items.data ?? [];
  const doneCount = list.filter((i) => i.done).length;

  async function add(e: FormEvent) {
    e.preventDefault();
    const { error } = await getSupabase()
      .from("checklist_items")
      .insert({ task_id: taskId, text: text.trim(), position: list.length });
    if (error) return setError(error.message);
    setText("");
    items.reload();
  }

  async function toggle(i: ChecklistItem) {
    const { error } = await getSupabase().from("checklist_items").update({ done: !i.done }).eq("id", i.id);
    if (error) setError(error.message);
    items.reload();
  }

  async function remove(id: string) {
    const { error } = await getSupabase().from("checklist_items").delete().eq("id", id);
    if (error) setError(error.message);
    items.reload();
  }

  return (
    <section className="space-y-3">
      <h3 className="flex items-center gap-2">
        Checklist
        {list.length > 0 && <span className="num text-sm font-normal text-muted-foreground">{doneCount}/{list.length}</span>}
      </h3>
      {list.length > 0 && (
        <div className="h-1 overflow-hidden rounded-full bg-brand-shallow" role="progressbar" aria-valuemin={0} aria-valuemax={list.length} aria-valuenow={doneCount} aria-label="Progresso do checklist">
          <div className="h-full rounded-full bg-status-doing transition-[width] duration-200" style={{ width: `${(doneCount / list.length) * 100}%` }} />
        </div>
      )}
      <ul className="space-y-0.5">
        {list.map((i) => (
          <li key={i.id} className="flex min-h-11 items-center gap-3 text-sm">
            <input type="checkbox" className="size-4 accent-primary" checked={i.done} onChange={() => toggle(i)} aria-label={i.text} />
            <span className={cn("min-w-0 flex-1 wrap-anywhere", i.done && "text-muted-foreground line-through")}>
              <LinkedText text={i.text} />
            </span>
            <Button variant="ghost" size="icon-sm" aria-label={`Remover item ${i.text}`} className="text-muted-foreground hover:text-destructive" onClick={() => remove(i.id)}>
              <X strokeWidth={1.75} />
            </Button>
          </li>
        ))}
      </ul>
      <form onSubmit={add} className="flex gap-2">
        <Input placeholder="Novo item" aria-label="Novo item do checklist" required value={text} onChange={(e) => setText(e.target.value)} />
        <Button type="submit" variant="outline">Adicionar</Button>
      </form>
      {(error || items.error) && <p role="alert" className={MSG_ERROR}>{error ?? items.error}</p>}
    </section>
  );
}

function Attachments({ taskId, projectId, canModerate, readOnly }: { taskId: string; projectId: string; canModerate: boolean; readOnly: boolean }) {
  const { profile } = useAuth();
  const canCategorize = useCanCategorize();
  const list = useQuery<Attachment[]>(
    () =>
      getSupabase()
        .from("task_attachments")
        .select("id, task_id, storage_path, file_name, size_bytes, uploaded_by, doc_category")
        .eq("task_id", taskId)
        .order("created_at"),
    [taskId],
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function upload(file: File) {
    setError(null);
    if (file.size > MAX_ATTACHMENT_BYTES) return setError("O arquivo excede o limite de 20 MB.");
    if (file.size === 0) return setError("O arquivo está vazio.");
    setBusy(true);
    const supabase = getSupabase();
    const safe = file.name.replace(/[^\w.\-]+/g, "_").slice(-120);
    const path = `${projectId}/${taskId}/${crypto.randomUUID()}-${safe}`;
    const up = await supabase.storage.from(BUCKET).upload(path, file, { contentType: "application/octet-stream" });
    if (up.error) {
      setBusy(false);
      return setError(up.error.message);
    }
    const ins = await supabase.from("task_attachments").insert({
      task_id: taskId,
      storage_path: path,
      file_name: file.name,
      size_bytes: file.size,
      mime_type: file.type || null,
    });
    if (ins.error) {
      await supabase.storage.from(BUCKET).remove([path]); // não deixa arquivo órfão
      setError(ins.error.message);
    }
    setBusy(false);
    list.reload();
  }

  async function download(a: Attachment) {
    const err = await downloadFile(BUCKET, a.storage_path, a.file_name);
    if (err) setError(err);
  }

  async function remove(a: Attachment) {
    if (!confirm(`Remover "${a.file_name}"?`)) return;
    const supabase = getSupabase();
    const del = await supabase.from("task_attachments").delete().eq("id", a.id);
    if (del.error) return setError(del.error.message);
    await supabase.storage.from(BUCKET).remove([a.storage_path]);
    list.reload();
  }

  return (
    <section className="space-y-3">
      <h3>Anexos</h3>
      <ul className="flex flex-col gap-2 text-sm">
        {(list.data ?? []).map((a) => (
          <li key={a.id} className="surface-card flex min-h-11 flex-wrap items-center justify-between gap-2 py-1 pr-1 pl-3">
            <button type="button" className="flex min-w-0 flex-1 items-center gap-2 text-left font-medium hover:underline" onClick={() => download(a)}>
              <Download className="size-4 shrink-0 text-brand-mid" strokeWidth={1.75} aria-hidden />
              <span className="truncate">{a.file_name}</span>
            </button>
            <span className="flex shrink-0 items-center gap-1 text-muted-foreground">
              <PreviewButton bucket={BUCKET} path={a.storage_path} fileName={a.file_name} onDownload={() => download(a)} />
              <span className="text-xs">
                <DocCategoryField
                  id={a.id}
                  fileName={a.file_name}
                  value={a.doc_category}
                  editable={!readOnly && canCategorize(projectId, a.uploaded_by)}
                  onSaved={() => {
                    setError(null);
                    list.reload();
                  }}
                  onError={setError}
                  className="w-auto text-xs"
                />
              </span>
              <span className="num text-xs">{formatSize(a.size_bytes)}</span>
              {profile && (a.uploaded_by === profile.id || canModerate) && !readOnly && (
                <Button variant="ghost" size="icon-sm" aria-label={`Remover anexo ${a.file_name}`} className="hover:text-destructive" onClick={() => remove(a)}>
                  <X strokeWidth={1.75} />
                </Button>
              )}
            </span>
          </li>
        ))}
      </ul>
      {readOnly ? (
        !(list.data ?? []).length && <p className="text-[0.8125rem] text-muted-foreground">Nenhum anexo.</p>
      ) : (
        <>
          <label className="surface-card flex min-h-11 cursor-pointer items-center gap-2 px-3 text-sm font-medium hover:bg-accent has-disabled:cursor-not-allowed has-disabled:opacity-50 has-focus-visible:outline-2 has-focus-visible:outline-ring">
            <Paperclip className="size-4 text-brand-mid" strokeWidth={1.75} aria-hidden />
            {busy ? "Enviando…" : "Adicionar anexo"}
            <input
              type="file"
              disabled={busy}
              className="sr-only"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) upload(f);
                e.target.value = "";
              }}
            />
          </label>
          <p className="text-[0.8125rem] text-muted-foreground">Qualquer formato, até 20 MB. TXT, PDF, Word, Excel, HTML e BPMN têm pré-visualização; o arquivo em si é sempre baixado.</p>
        </>
      )}
      {(error || list.error) && <p role="alert" className={MSG_ERROR}>{error ?? list.error}</p>}
    </section>
  );
}

function Comments({ taskId, canInternal, readOnly }: { taskId: string; canInternal: boolean; readOnly: boolean }) {
  const list = useQuery<TaskComment[]>(
    () =>
      getSupabase()
        .from("comments")
        .select("id, task_id, author_id, body, is_internal, created_at, profiles(name)")
        .eq("task_id", taskId)
        .order("created_at")
        .then((r) => ({ data: r.data as unknown as TaskComment[] | null, error: r.error })),
    [taskId],
  );
  const [body, setBody] = useState("");
  const [internal, setInternal] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function add(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const { error } = await getSupabase().from("comments").insert({ task_id: taskId, body: body.trim(), is_internal: internal });
    if (error) return setError(error.message);
    setBody("");
    list.reload();
  }

  return (
    <section className="space-y-3">
      <h3>Comentários</h3>
      <ul className="flex flex-col gap-2">
        {(list.data ?? []).map((c) => (
          <li key={c.id} className="surface-card space-y-1.5 p-4 text-sm">
            <div className="flex flex-wrap items-center gap-2 text-[0.8125rem] text-muted-foreground">
              <span className="font-semibold text-foreground">{c.profiles?.name ?? "—"}</span>
              {c.is_internal && <span className="rounded-md bg-secondary px-2 text-xs font-medium text-secondary-foreground">Interno</span>}
              <time dateTime={c.created_at} className="num ml-auto text-xs">{dateTime(c.created_at)}</time>
            </div>
            <p className="whitespace-pre-wrap wrap-anywhere">
              <LinkedText text={c.body} />
            </p>
          </li>
        ))}
        {list.data?.length === 0 && (
          <li className="text-sm text-muted-foreground">{readOnly ? "Sem comentários." : "Sem comentários. Escreva o primeiro abaixo."}</li>
        )}
      </ul>
      {!readOnly && (
        <form onSubmit={add} className="space-y-2">
          <textarea aria-label="Novo comentário" placeholder="Escreva um comentário" required rows={2} className={TEXTAREA_CLASS} value={body} onChange={(e) => setBody(e.target.value)} />
          <div className="flex items-center justify-between gap-2">
            {canInternal ? (
              <label className="flex min-h-11 items-center gap-2 text-[0.8125rem]">
                <input type="checkbox" className="size-4 accent-primary" checked={internal} onChange={(e) => setInternal(e.target.checked)} /> Interno (só para quem vê comentários internos)
              </label>
            ) : (
              <span />
            )}
            <Button type="submit" variant="outline">Comentar</Button>
          </div>
        </form>
      )}
      {(error || list.error) && <p role="alert" className={MSG_ERROR}>{error ?? list.error}</p>}
    </section>
  );
}
