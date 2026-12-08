"use client";

import { useId, useState, type FormEvent } from "react";
import { ChevronDown, Pause, Play, Plus, Repeat, Trash2 } from "lucide-react";
import { TextLinks } from "@/components/linked-text";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { ErrorState } from "@/components/ui/error-state";
import { Input } from "@/components/ui/input";
import { SaveStatus } from "@/components/ui/save-status";
import { Select } from "@/components/ui/select";
import { SkeletonList } from "@/components/ui/skeleton";
import { brDate, shortDate } from "@/lib/format";
import {
  checklistLines,
  FREQUENCY_LABEL,
  frequencyText,
  isMonthly,
  ROUTINE_FREQUENCIES,
  upcoming,
  weekday,
  type RoutineFrequency,
  type RoutineSchedule,
} from "@/lib/routines";
import { getSupabase } from "@/lib/supabase/client";
import { MSG_ERROR, MSG_OK, ROW_LIST, SELECT_CLASS, TEXTAREA_CLASS } from "@/lib/ui";
import { useAutosave } from "@/lib/use-autosave";
import { useQuery } from "@/lib/use-query";
import { cn } from "@/lib/utils";
import { todayISO, type Category, type Person, type TaskRoutine } from "@/types/domain";

const COLS =
  "id, project_id, title, description, category_id, assignee_id, client_owner, checklist, frequency, anchor_date, last_day_of_month, lead_days, end_date, active, generated_until";
const FIELD = "block text-[0.8125rem] font-medium text-muted-foreground";
const WEEKDAY_SHORT = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
const TITLE_MAX = 200;

type Form = {
  title: string;
  description: string;
  category_id: string;
  assignee_id: string;
  client_owner: string;
  frequency: RoutineFrequency;
  anchor_date: string;
  last_day_of_month: boolean;
  lead_days: string;
  end_date: string;
  checklist: string;
};

const emptyForm = (): Form => ({
  title: "",
  description: "",
  category_id: "",
  assignee_id: "",
  client_owner: "",
  frequency: "monthly",
  anchor_date: "",
  last_day_of_month: false,
  lead_days: "7",
  end_date: "",
  checklist: "",
});

const fromRoutine = (r: TaskRoutine): Form => ({
  title: r.title,
  description: r.description ?? "",
  category_id: r.category_id ?? "",
  assignee_id: r.assignee_id ?? "",
  client_owner: r.client_owner ?? "",
  frequency: r.frequency,
  anchor_date: r.anchor_date,
  last_day_of_month: r.last_day_of_month,
  lead_days: String(r.lead_days),
  end_date: r.end_date ?? "",
  checklist: (r.checklist ?? []).join("\n"),
});

function formError(f: Form): string | null {
  const title = f.title.trim();
  if (!title) return "Informe o título da rotina para salvar.";
  if (title.length > TITLE_MAX) return `O título deve ter até ${TITLE_MAX} caracteres.`;
  if (!f.anchor_date) return "Informe o primeiro prazo para salvar.";
  const lead = Number(f.lead_days);
  if (f.lead_days.trim() === "" || !Number.isInteger(lead) || lead < 0 || lead > 60) return "A antecedência vai de 0 a 60 dias.";
  if (f.end_date && f.end_date < f.anchor_date) return "O término não pode ser anterior ao primeiro prazo.";
  if (f.client_owner.trim().length > 200) return "O responsável no cliente deve ter até 200 caracteres.";
  const items = checklistLines(f.checklist);
  if (items.length > 30) return "O checklist aceita até 30 itens.";
  if (items.some((i) => i.length > 500)) return "Cada item do checklist deve ter até 500 caracteres.";
  return null;
}

const toPayload = (f: Form) => ({
  title: f.title.trim(),
  description: f.description.trim() || null,
  category_id: f.category_id || null,
  assignee_id: f.assignee_id || null,
  client_owner: f.client_owner.trim() || null,
  frequency: f.frequency,
  anchor_date: f.anchor_date,
  last_day_of_month: isMonthly(f.frequency) && f.last_day_of_month,
  lead_days: Number(f.lead_days),
  end_date: f.end_date || null,
  checklist: checklistLines(f.checklist),
});

const scheduleOf = (f: Form, generatedUntil: string | null = null): RoutineSchedule => ({
  ...toPayload(f),
  generated_until: generatedUntil,
});

function saveError(error: { code?: string; message: string }) {
  if (error.code === "PGRST116" || error.code === "42501") return "sem permissão para cadastrar rotinas neste projeto.";
  if (error.code === "23503") return "o escopo ou o responsável escolhido não existe mais.";
  if (error.code === "23514") return "confira o primeiro prazo, o término, a antecedência e o checklist.";
  return error.message;
}

const dueLabel = (iso: string) => `${brDate(iso)} (${WEEKDAY_SHORT[weekday(iso)]})`;

// Próximos prazos calculados no navegador (espelho do banco em lib/routines.ts).
function Preview({ schedule }: { schedule: RoutineSchedule }) {
  if (!schedule.anchor_date) return null;
  const today = todayISO();
  const next = upcoming(schedule, today, 3);
  return (
    <div className="space-y-1 text-[0.8125rem]">
      <p className="font-medium text-muted-foreground">Próximos prazos</p>
      {next.length === 0 ? (
        <p className="text-muted-foreground">Nenhum prazo futuro até o término.</p>
      ) : (
        <ul className="space-y-0.5">
          {next.map((n) => (
            <li key={n.due}>
              <span className="num">{dueLabel(n.due)}</span>
              <span className="text-muted-foreground">
                {" "}
                · {n.createOn <= today ? "tarefa criada hoje" : <>tarefa criada em <span className="num">{shortDate(n.createOn)}</span></>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function RoutineFields({
  form,
  set,
  categories,
  people,
}: {
  form: Form;
  set: <K extends keyof Form>(k: K, v: Form[K]) => void;
  categories: Category[];
  people: Person[];
}) {
  const id = useId();
  return (
    <div className="space-y-4">
      <label className="block space-y-1.5">
        <span className={FIELD}>Título</span>
        <Input required maxLength={TITLE_MAX} placeholder="Ex.: Relatório mensal do GLIC" value={form.title} onChange={(e) => set("title", e.target.value)} />
      </label>
      <div className="flex flex-wrap items-end gap-3">
        <label className="space-y-1.5">
          <span className={FIELD}>Frequência</span>
          <Select className={SELECT_CLASS} value={form.frequency} onChange={(e) => set("frequency", e.target.value as RoutineFrequency)}>
            {ROUTINE_FREQUENCIES.map((f) => (
              <option key={f} value={f}>{FREQUENCY_LABEL[f]}</option>
            ))}
          </Select>
        </label>
        <label className="space-y-1.5">
          <span className={FIELD}>Primeiro prazo</span>
          <Input type="date" required className="num" value={form.anchor_date} onChange={(e) => set("anchor_date", e.target.value)} />
        </label>
        <label className="space-y-1.5">
          <span className={FIELD}>Criar com antecedência (dias)</span>
          <Input
            type="number"
            inputMode="numeric"
            min={0}
            max={60}
            step={1}
            className="num w-28"
            value={form.lead_days}
            onChange={(e) => set("lead_days", e.target.value)}
          />
        </label>
        <label className="space-y-1.5">
          <span className={FIELD}>Término (opcional)</span>
          <Input type="date" className="num" value={form.end_date} onChange={(e) => set("end_date", e.target.value)} />
        </label>
      </div>
      {isMonthly(form.frequency) && (
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="size-4 accent-primary"
            checked={form.last_day_of_month}
            onChange={(e) => set("last_day_of_month", e.target.checked)}
          />
          Prazo no último dia do mês
        </label>
      )}
      <div className="flex flex-wrap items-end gap-3">
        <label className="space-y-1.5">
          <span className={FIELD}>Escopo</span>
          <Select className={SELECT_CLASS} value={form.category_id} onChange={(e) => set("category_id", e.target.value)}>
            <option value="">Sem escopo</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </Select>
        </label>
        <label className="space-y-1.5">
          <span className={FIELD}>Responsável</span>
          <Select className={SELECT_CLASS} value={form.assignee_id} onChange={(e) => set("assignee_id", e.target.value)}>
            <option value="">Sem responsável</option>
            {people.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </Select>
        </label>
        <label className="min-w-48 flex-1 space-y-1.5">
          <span className={FIELD}>Responsável no cliente</span>
          <Input maxLength={200} value={form.client_owner} onChange={(e) => set("client_owner", e.target.value)} />
        </label>
      </div>
      <label className="block space-y-1.5">
        <span className={FIELD}>Descrição</span>
        <textarea rows={3} className={TEXTAREA_CLASS} value={form.description} onChange={(e) => set("description", e.target.value)} />
      </label>
      <TextLinks text={form.description} />
      <label className="block space-y-1.5">
        <span className={FIELD}>Checklist de cada tarefa</span>
        <textarea
          rows={3}
          aria-describedby={`${id}-checklist`}
          className={TEXTAREA_CLASS}
          placeholder={"Levantar os dados\nRevisar\nEnviar ao cliente"}
          value={form.checklist}
          onChange={(e) => set("checklist", e.target.value)}
        />
        <span id={`${id}-checklist`} className="block text-[0.8125rem] text-muted-foreground">Um item por linha, até 30.</span>
      </label>
    </div>
  );
}

function NewRoutine({
  projectId,
  categories,
  people,
  onCreated,
  onCancel,
}: {
  projectId: string;
  categories: Category[];
  people: Person[];
  onCreated: (message: string) => void;
  onCancel: () => void;
}) {
  const [form, setForm] = useState<Form>(emptyForm);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    const invalid = formError(form);
    if (invalid) return setError(invalid);
    setSaving(true);
    setError(null);
    const { error: err } = await getSupabase().from("task_routines").insert({ project_id: projectId, ...toPayload(form) });
    setSaving(false);
    if (err) return setError(`Não foi possível criar a rotina: ${saveError(err)}`);
    const first = upcoming(scheduleOf(form), todayISO(), 1)[0];
    onCreated(
      first && first.createOn <= todayISO()
        ? `Rotina criada. A tarefa com prazo em ${brDate(first.due)} já está no Quadro.`
        : "Rotina criada.",
    );
  }

  return (
    <form onSubmit={submit} className="glass-coluna space-y-4 p-5">
      <h3>Nova rotina</h3>
      <RoutineFields form={form} set={set} categories={categories} people={people} />
      <Preview schedule={scheduleOf(form)} />
      {error && <p role="alert" className={MSG_ERROR}>{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={saving}>{saving ? "Criando…" : "Criar rotina"}</Button>
        <Button type="button" variant="ghost" onClick={onCancel}>Cancelar</Button>
      </div>
    </form>
  );
}

// Edição com salvamento automático (mesmo padrão do Editar projeto): envia só os campos alterados.
function RoutineEditor({
  routine,
  categories,
  people,
  onSaved,
}: {
  routine: TaskRoutine;
  categories: Category[];
  people: Person[];
  onSaved: () => void;
}) {
  const [form, setForm] = useState<Form>(() => fromRoutine(routine));
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));
  const autosave = useAutosave(form, {
    valid: (f) => formError(f) === null,
    save: async (f, prev) => {
      const next = toPayload(f);
      const before = toPayload(prev);
      const changes = Object.fromEntries(
        Object.entries(next).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(before[k as keyof typeof before])),
      );
      if (Object.keys(changes).length === 0) return null;
      const { error } = await getSupabase().from("task_routines").update(changes).eq("id", routine.id).select("id").single();
      if (error) return saveError(error);
      onSaved();
      return null;
    },
  });

  return (
    <form
      className="space-y-4 border-t border-border pt-4"
      onSubmit={(e) => {
        e.preventDefault();
        void autosave.flush();
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) void autosave.flush();
      }}
    >
      <RoutineFields form={form} set={set} categories={categories} people={people} />
      <Preview schedule={scheduleOf(form, routine.generated_until)} />
      <p className="text-[0.8125rem] text-muted-foreground">Mudanças valem para as próximas tarefas; as já criadas não mudam.</p>
      <SaveStatus state={autosave.state} error={autosave.error} invalidText={formError(form) ?? undefined} />
    </form>
  );
}

/** Aba Rotinas do projeto (P29): atividades recorrentes que geram a tarefa de cada período. */
export function RoutinesPanel({
  projectId,
  categories,
  people,
  canManage,
}: {
  projectId: string;
  categories: Category[];
  people: Person[];
  canManage: boolean;
}) {
  const routines = useQuery<TaskRoutine[]>(
    () => getSupabase().from("task_routines").select(COLS).eq("project_id", projectId).order("title"),
    [projectId],
  );
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [removing, setRemoving] = useState<TaskRoutine | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const names = new Map(people.map((p) => [p.id, p.name]));
  const today = todayISO();

  async function toggleActive(r: TaskRoutine) {
    setError(null);
    setNotice(null);
    const { error: err } = await getSupabase().from("task_routines").update({ active: !r.active }).eq("id", r.id).select("id").single();
    if (err) return setError(`Não foi possível ${r.active ? "pausar" : "retomar"} a rotina: ${saveError(err)}`);
    setNotice(r.active ? `Rotina "${r.title}" pausada.` : `Rotina "${r.title}" retomada. Prazos já vencidos não geram tarefa.`);
    routines.reload();
  }

  async function remove() {
    if (!removing) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    const { data, error: err } = await getSupabase().from("task_routines").delete().eq("id", removing.id).select("id");
    setBusy(false);
    if (err) setError(`Não foi possível excluir a rotina: ${saveError(err)}`);
    else if (!data?.length) setError("Não foi possível excluir a rotina: sem permissão ou já removida.");
    else setNotice(`Rotina "${removing.title}" excluída. As tarefas já criadas continuam no projeto.`);
    setRemoving(null);
    routines.reload();
  }

  if (routines.loading) return <SkeletonList count={3} label="Carregando as rotinas…" />;
  if (routines.error) return <ErrorState what="as rotinas do projeto" detail={routines.error} onRetry={routines.reload} />;
  const list = routines.data ?? [];

  return (
    <div className="max-w-3xl space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="max-w-xl text-sm text-muted-foreground">
          Atividades que se repetem, como relatórios mensais. O Prisma cria a tarefa de cada período sozinho, com a antecedência
          escolhida; prazo no sábado ou domingo vai para a sexta.
        </p>
        {canManage && !creating && (
          <Button
            type="button"
            onClick={() => {
              setCreating(true);
              setNotice(null);
            }}
          >
            <Plus strokeWidth={1.75} aria-hidden /> Nova rotina
          </Button>
        )}
      </div>

      {creating && (
        <NewRoutine
          projectId={projectId}
          categories={categories}
          people={people}
          onCancel={() => setCreating(false)}
          onCreated={(msg) => {
            setCreating(false);
            setNotice(msg);
            routines.reload();
          }}
        />
      )}
      {notice && <p role="status" className={MSG_OK}>{notice}</p>}
      {error && <p role="alert" className={MSG_ERROR}>{error}</p>}

      {list.length === 0 && !creating ? (
        <p className="surface-card px-4 py-6 text-sm text-muted-foreground">
          Nenhuma rotina cadastrada.{canManage && " Use \"Nova rotina\" para cadastrar a primeira."}
        </p>
      ) : (
        <ul className={ROW_LIST}>
          {list.map((r) => {
            const next = r.active ? upcoming(r, today, 1)[0] : undefined;
            const open = editing === r.id;
            const editorId = `rotina-${r.id}`;
            return (
              <li key={r.id} className="surface-card space-y-3 px-4 py-3 text-sm">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <p className="flex items-center gap-2 font-medium">
                      <Repeat className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden />
                      <span className="min-w-0 break-words">{r.title}</span>
                      {!r.active && <span className="rounded-md bg-muted px-2 py-0.5 text-xs font-normal text-muted-foreground">Pausada</span>}
                    </p>
                    <p className="text-[0.8125rem] text-muted-foreground">
                      {frequencyText(r.frequency, r.anchor_date, r.last_day_of_month)}
                      {" · "}
                      {r.assignee_id && names.has(r.assignee_id) ? names.get(r.assignee_id) : "sem responsável"}
                      {" · "}
                      {r.active ? (
                        next ? (
                          <>
                            próximo prazo <span className="num text-foreground">{dueLabel(next.due)}</span>
                            {r.lead_days > 0 && <>, criada <span className="num">{r.lead_days}</span> {r.lead_days === 1 ? "dia" : "dias"} antes</>}
                          </>
                        ) : (
                          "sem próximos prazos"
                        )
                      ) : (
                        "não gera tarefas enquanto pausada"
                      )}
                    </p>
                  </div>
                  {canManage && (
                    <div className="-mr-2 flex flex-wrap gap-1">
                      <Button type="button" variant="ghost" size="sm" aria-expanded={open} aria-controls={editorId} onClick={() => setEditing(open ? null : r.id)}>
                        Editar
                        <ChevronDown strokeWidth={1.75} aria-hidden className={cn("transition-transform duration-150 motion-reduce:transition-none", open && "rotate-180")} />
                      </Button>
                      <Button type="button" variant="ghost" size="sm" onClick={() => toggleActive(r)}>
                        {r.active ? <Pause strokeWidth={1.75} aria-hidden /> : <Play strokeWidth={1.75} aria-hidden />}
                        {r.active ? "Pausar" : "Retomar"}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={`Excluir rotina ${r.title}`}
                        title="Excluir rotina"
                        className="text-muted-foreground hover:text-destructive"
                        onClick={() => setRemoving(r)}
                      >
                        <Trash2 strokeWidth={1.75} />
                      </Button>
                    </div>
                  )}
                </div>
                {open && (
                  <div id={editorId}>
                    <RoutineEditor key={r.id} routine={r} categories={categories} people={people} onSaved={routines.reload} />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <ConfirmDialog
        open={!!removing}
        title={removing ? `Excluir a rotina "${removing.title}"?` : "Excluir rotina?"}
        description="Nenhuma tarefa nova será criada por ela. As tarefas já criadas continuam no projeto."
        confirmLabel={busy ? "Excluindo…" : "Excluir"}
        destructive
        busy={busy}
        onConfirm={remove}
        onCancel={() => setRemoving(null)}
      />
    </div>
  );
}
