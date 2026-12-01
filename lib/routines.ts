// Calendário das rotinas (P29). Espelho em TS de public.routine_occurrence, public.routine_due e do laço
// de public.generate_routine_tasks (migração 20261201220000_task_routines.sql), só para a pré-visualização
// na aba Rotinas: quem cria as tarefas é o banco. Datas sempre "YYYY-MM-DD", calculadas em UTC.

export type RoutineFrequency = "weekly" | "biweekly" | "monthly" | "bimonthly" | "quarterly" | "semiannual" | "yearly";

export const ROUTINE_FREQUENCIES: RoutineFrequency[] = ["weekly", "biweekly", "monthly", "bimonthly", "quarterly", "semiannual", "yearly"];

export const FREQUENCY_LABEL: Record<RoutineFrequency, string> = {
  weekly: "Semanal",
  biweekly: "Quinzenal",
  monthly: "Mensal",
  bimonthly: "Bimestral",
  quarterly: "Trimestral",
  semiannual: "Semestral",
  yearly: "Anual",
};

const MONTHS: Partial<Record<RoutineFrequency, number>> = { monthly: 1, bimonthly: 2, quarterly: 3, semiannual: 6, yearly: 12 };

/** Frequência por mês (aceita "último dia do mês"); semanal e quinzenal vão pelo dia da semana. */
export const isMonthly = (f: RoutineFrequency) => f in MONTHS;

const parse = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return { y, m, d };
};
const fmt = (y: number, m: number, d: number) => `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate(); // m de 1 a 12

export function addDays(iso: string, days: number) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** 0 = domingo … 6 = sábado. */
export const weekday = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay();

/** Prazo nominal da k-ésima ocorrência (k = 0 é a âncora), sempre a partir da âncora. */
export function occurrence(anchor: string, freq: RoutineFrequency, lastDay: boolean, k: number) {
  if (freq === "weekly") return addDays(anchor, 7 * k);
  if (freq === "biweekly") return addDays(anchor, 14 * k);
  const { y, m, d } = parse(anchor);
  const total = m - 1 + k * MONTHS[freq]!;
  const ty = y + Math.floor(total / 12);
  const tm = (total % 12) + 1;
  const last = daysIn(ty, tm);
  return fmt(ty, tm, lastDay ? last : Math.min(d, last));
}

/** Prazo efetivo: sábado e domingo antecipam para sexta. */
export function routineDue(iso: string) {
  const w = weekday(iso);
  return w === 6 ? addDays(iso, -1) : w === 0 ? addDays(iso, -2) : iso;
}

export type RoutineSchedule = {
  frequency: RoutineFrequency;
  anchor_date: string;
  last_day_of_month: boolean;
  lead_days: number;
  end_date: string | null;
  generated_until?: string | null;
};

/** Próximas ocorrências ainda não criadas: prazo efetivo e dia em que a tarefa nasce (hoje, se já na janela). */
export function upcoming(r: RoutineSchedule, today: string, count = 3): { due: string; createOn: string }[] {
  const out: { due: string; createOn: string }[] = [];
  for (let k = 0; k <= 2000 && out.length < count; k++) {
    const nominal = occurrence(r.anchor_date, r.frequency, r.last_day_of_month, k);
    if (r.generated_until && nominal <= r.generated_until) continue;
    if (r.end_date && nominal > r.end_date) break;
    const due = routineDue(nominal);
    if (due < today) continue;
    const createOn = addDays(due, -r.lead_days);
    out.push({ due, createOn: createOn < today ? today : createOn });
  }
  return out;
}

const WEEKDAY = ["domingo", "segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado"];
const MONTH_NAME = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

/** "Toda sexta-feira", "Todo mês, dia 10", "A cada 3 meses, último dia", "Todo ano, 10/03". */
export function frequencyText(freq: RoutineFrequency, anchor: string, lastDay: boolean) {
  const { m, d } = parse(anchor);
  const wd = weekday(anchor);
  const day = lastDay ? "último dia" : `dia ${d}`;
  switch (freq) {
    case "weekly":
      return `${wd === 0 || wd === 6 ? "Todo" : "Toda"} ${WEEKDAY[wd]}`;
    case "biweekly":
      return `A cada 2 semanas, ${WEEKDAY[wd]}`;
    case "monthly":
      return `Todo mês, ${day}`;
    case "bimonthly":
      return `A cada 2 meses, ${day}`;
    case "quarterly":
      return `A cada 3 meses, ${day}`;
    case "semiannual":
      return `A cada 6 meses, ${day}`;
    case "yearly":
      return lastDay ? `Todo ano, último dia de ${MONTH_NAME[m - 1]}` : `Todo ano, ${String(d).padStart(2, "0")}/${String(m).padStart(2, "0")}`;
  }
}

/** Checklist modelo: uma linha por item, sem linhas vazias. */
export const checklistLines = (text: string) =>
  text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
