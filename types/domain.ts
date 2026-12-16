import type { RoutineFrequency } from "@/lib/routines";

// Tipos de domínio escritos à mão enquanto types/database.ts (gerado) não existe.
// Depois do `supabase link`: npm run db:types  → substitua estes pelos tipos gerados.

export type UserRole = "admin" | "diretoria" | "gestor" | "consultor" | "externo";
export type ProjectStatus = "planejamento" | "em_andamento" | "pausado" | "concluido" | "cancelado";
export type TaskStatus = "todo" | "doing" | "done" | "cancelled";
/** Status do Quadro (colunas). Cancelada não é coluna: aparece só na Lista, pelo filtro "Canceladas". */
export const BOARD_STATUSES = ["todo", "doing", "done"] as const satisfies readonly TaskStatus[];
export type BoardStatus = (typeof BOARD_STATUSES)[number];
/** Tarefa ainda por fazer: nem feita nem cancelada (é o que conta para atraso e prazos). */
export const isOpenTask = (status: TaskStatus) => status !== "done" && status !== "cancelled";

// Perfis de acesso (P47, 09/12/2026): Gerente virou Diretoria e Líder virou Gestor (no plural, "Gestores").
export const ROLE_LABEL: Record<UserRole, string> = {
  admin: "Administrador",
  diretoria: "Diretoria",
  gestor: "Gestor",
  consultor: "Consultor",
  externo: "Externo",
};

export const PROJECT_STATUS_LABEL: Record<ProjectStatus, string> = {
  planejamento: "Planejamento",
  em_andamento: "Em andamento",
  pausado: "Pausado",
  concluido: "Concluído",
  cancelado: "Cancelado",
};

export const TASK_STATUS_LABEL: Record<TaskStatus, string> = {
  todo: "A Fazer",
  doing: "Fazendo",
  done: "Feito",
  cancelled: "Cancelada",
};

export type ProjectHealth = "on_track" | "at_risk" | "off_track";

export const HEALTH_LABEL: Record<ProjectHealth, string> = {
  on_track: "No prazo",
  at_risk: "Em risco",
  off_track: "Fora do prazo",
};

export interface Profile {
  id: string;
  name: string;
  job_title: string | null;
  role: UserRole;
  is_external: boolean;
  active: boolean;
}

export interface Client {
  id: string;
  name: string;
  status: "ativo" | "inativo";
}

export interface Category {
  id: string;
  project_id: string;
  name: string;
  color: string;
}

export interface Task {
  id: string;
  code: number; // P50: código sequencial único em todo o Prisma (exibido como #252 por taskCode)
  project_id: string;
  category_id: string | null;
  title: string;
  description: string | null;
  status: TaskStatus;
  assignee_id: string | null;
  client_owner: string | null;
  start_date: string | null;
  due_date: string | null;
  position: number;
  routine_id?: string | null; // P29: tarefa gerada por uma rotina do projeto
  parent_id?: string | null; // P62: tarefa-mãe (subtarefa); um nível só, no mesmo projeto
  concluded_at?: string | null; // preenchido pelo banco ao concluir; ordena a coluna Concluído do Quadro
}

/** Rotina do projeto (P29): gera a tarefa de cada período `lead_days` antes do prazo. */
export interface TaskRoutine {
  id: string;
  project_id: string;
  title: string;
  description: string | null;
  category_id: string | null;
  assignee_id: string | null;
  client_owner: string | null;
  checklist: string[];
  frequency: RoutineFrequency;
  anchor_date: string;
  last_day_of_month: boolean;
  lead_days: number;
  end_date: string | null;
  active: boolean;
  generated_until: string | null;
}

export interface ChecklistItem {
  id: string;
  task_id: string;
  text: string;
  done: boolean;
  position: number;
}

export interface Attachment {
  id: string;
  task_id: string;
  storage_path: string;
  file_name: string;
  size_bytes: number;
  uploaded_by: string | null;
  doc_category: DocCategory | null;
}

export interface TaskComment {
  id: string;
  task_id: string;
  author_id: string | null;
  body: string;
  is_internal: boolean;
  created_at: string;
  profiles?: { name: string } | null;
}

export interface Person {
  id: string;
  name: string;
  avatar_path?: string | null; // foto de perfil (P18), no bucket avatars
}

export const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024; // RF-09

export interface Project {
  id: string;
  client_id: string | null;
  name: string;
  status: ProjectStatus;
  manager_id: string | null;
  start_date: string | null;
  end_date: string | null;
  discord_channel_id?: string | null; // só carregado na página do projeto (editor)
  archived_at?: string | null; // E6: arquivado = só leitura, fora das listas (carregado em Projetos e no projeto)
  clients?: { name: string } | null;
}

export interface AppNotification {
  id: string;
  type: "task_assigned" | "due_soon" | "overdue" | "comment" | "mention" | "missing_due_date" | "contract_expiry";
  entity_id: string;
  project_id: string | null;
  message: string;
  read: boolean;
  created_at: string;
}

// missing_due_date aponta para o projeto (lista de tarefas); contract_expiry (P51), para o projeto; os demais
// tipos, para a tarefa.
export const notificationHref = (n: Pick<AppNotification, "type" | "project_id" | "entity_id">) =>
  !n.project_id
    ? "/"
    : n.type === "missing_due_date"
      ? `/projeto/?id=${n.project_id}&tab=lista`
      : n.type === "contract_expiry"
        ? `/projeto/?id=${n.project_id}`
        : `/projeto/?id=${n.project_id}&task=${n.entity_id}`;

// Data de hoje (YYYY-MM-DD) no fuso de Brasília.
export const todayISO = () => new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });

// GED: anexos de tarefas indexados por projeto (view project_documents, security_invoker).
// Nomes podem vir nulos quando a RLS esconde a linha relacionada (ex.: cliente para externos).
export interface ProjectDocument {
  id: string;
  task_id: string;
  storage_path: string;
  file_name: string;
  size_bytes: number;
  mime_type: string | null;
  uploaded_by: string | null;
  created_at: string;
  doc_category: DocCategory | null;
  task_title: string;
  project_id: string;
  category_id: string | null;
  project_name: string;
  client_id: string | null;
  client_name: string | null;
  category_name: string | null;
  uploader_name: string | null;
}

// Categoria do documento (lista fixa, check em task_attachments.doc_category). Nulo = sem categoria.
export type DocCategory =
  | "politica"
  | "pop"
  | "ata"
  | "relatorio"
  | "proposta_contrato"
  | "planilha"
  | "evidencia"
  | "apresentacao"
  | "outros";

export const DOC_CATEGORY_LABEL: Record<DocCategory, string> = {
  politica: "Política",
  pop: "POP",
  ata: "Ata",
  relatorio: "Relatório",
  proposta_contrato: "Proposta/Contrato",
  planilha: "Planilha",
  evidencia: "Evidência",
  apresentacao: "Apresentação",
  outros: "Outros",
};

// Base de Conhecimento: metodologias (Markdown), modelos de projeto vinculados (planilha de fases) e
// conhecimento organizacional (Markdown, como a metodologia, sem modelos).
export type KnowledgeKind = "metodologia" | "modelo" | "organizacional";
export type KnowledgeStatus = "rascunho" | "publicado";
export type PrismaStage = "processos" | "resultados" | "indicadores" | "sistemas" | "melhoria" | "alinhamento";

export const KNOWLEDGE_KIND_LABEL: Record<KnowledgeKind, string> = {
  metodologia: "Metodologia",
  modelo: "Modelo",
  organizacional: "Conhecimento organizacional",
};

export const KNOWLEDGE_STATUS_LABEL: Record<KnowledgeStatus, string> = {
  rascunho: "Rascunho",
  publicado: "Publicado",
};

export const PRISMA_STAGE_LABEL: Record<PrismaStage, string> = {
  processos: "Processos",
  resultados: "Resultados",
  indicadores: "Indicadores",
  sistemas: "Sistemas",
  melhoria: "Melhoria",
  alinhamento: "Alinhamento",
};

// `search` (tsvector) fica de fora: selecione colunas explícitas.
export interface KnowledgeItem {
  id: string;
  title: string;
  kind: KnowledgeKind;
  methodology_id: string | null; // modelo → metodologia a que pertence
  prisma_stage: PrismaStage | null;
  tags: string[];
  summary: string | null;
  body: string | null; // Markdown (metodologia, organizacional; orientações no modelo)
  source_file_name: string | null; // .md de origem do corpo
  template_csv: string | null; // planilha de fases (modelo), no formato da importação de tarefas
  template_file_name: string | null;
  status: KnowledgeStatus;
  version: number;
  created_by: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface KnowledgeFile {
  id: string;
  item_id: string;
  storage_path: string;
  file_name: string;
  size_bytes: number;
  mime_type: string | null;
  uploaded_by: string | null;
  created_at: string;
}

// Contexto do projeto (reuniões). Só internos membros do projeto.
// "discord": resumo diário do canal do projeto, gravado só pela rotina (não aparece na criação manual).
export type ContextKind = "transcricao" | "ata" | "anotacao" | "discord";

export const CONTEXT_KIND_LABEL: Record<ContextKind, string> = {
  transcricao: "Transcrição",
  ata: "Ata",
  anotacao: "Anotação",
  discord: "Discord",
};

export interface ProjectContextEntry {
  id: string;
  project_id: string;
  kind: ContextKind;
  title: string;
  meeting_date: string | null;
  participants: string | null;
  body: string;
  source_file_name: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

// Indicadores de projeto (REQUISITOS §9): views security_invoker, só leitura. Externo recebe 0 linhas.
// Só ids; nomes vêm de projects, categories e profiles. Datas em America/Sao_Paulo.
// category_id nulo = "sem escopo"; assignee_id nulo = "sem responsável".
export interface ProjectProgress {
  project_id: string;
  total: number;
  done: number;
  open: number;
  overdue: number;
  completion_pct: number | null; // nulo em projeto sem tarefas
}

export interface TaskThroughputWeekly {
  project_id: string;
  week_start: string; // segunda-feira, YYYY-MM-DD
  done_count: number;
}

export interface TaskLeadTime {
  project_id: string;
  category_id: string | null;
  tasks_done: number;
  avg_days: number; // dias entre created_at e concluded_at
}

export interface DeadlineAdherence {
  project_id: string;
  assignee_id: string | null;
  done_total: number; // concluídas com due_date
  done_on_time: number;
}

// Parcial para quem não é admin: conta só as tarefas dos projetos visíveis ao usuário.
export interface WorkloadByAssignee {
  assignee_id: string | null;
  project_id: string;
  open_count: number;
  overdue_count: number;
}

export interface ScopeDistribution {
  project_id: string;
  category_id: string | null;
  status: TaskStatus;
  task_count: number;
}
