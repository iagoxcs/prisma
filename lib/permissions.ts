import type { UserRole } from "@/types/domain";

// Capacidades por perfil (tabela role_permissions), todas editáveis em Configurações → Perfis e permissões.
// As chaves nascem por migração (20261209120000_perfis_capacidades); o banco aplica as regras via role_can().
// Aqui só a interface: o que a tela mostra e esconde segue a mesma tabela.

export const PERMISSION_GROUPS = [
  { id: "projetos", label: "Projetos" },
  { id: "tarefas", label: "Tarefas", note: "Nos projetos de que é membro" },
  { id: "acompanhamento", label: "Acompanhamento do projeto", note: "Nos projetos de que é membro" },
  { id: "modulos", label: "Módulos" },
  { id: "clientes", label: "Clientes" },
  { id: "administracao", label: "Administração" },
] as const;

export type PermissionGroup = (typeof PERMISSION_GROUPS)[number]["id"];

export const PERMISSIONS = [
  // Projetos
  { key: "project.view_all", group: "projetos", label: "Ver todos os projetos", note: "Entra em qualquer projeto como membro, sem convite; inclui relatórios de portfólio" },
  { key: "project.create", group: "projetos", label: "Criar projetos", note: "Quem cria passa a ser o gerente do projeto" },
  { key: "project.manage_own", group: "projetos", label: "Gerir os projetos de que é gerente", note: "Dados, status, arquivamento, membros, escopos, tarefas, rotinas e contexto" },
  { key: "project.manage_all", group: "projetos", label: "Gerir qualquer projeto", note: "Os poderes de gerente em todos os projetos; também move tarefas entre projetos" },
  { key: "project.delete", group: "projetos", label: "Excluir projetos", note: "Nos projetos que acessa" },
  // P51: todos os projetos (não só os de que é membro), por isso fica em Projetos e não em Acompanhamento.
  { key: "alerts.contract_expiry", group: "projetos", label: "Receber alertas de vencimento de contrato", note: "De todos os projetos, pelo prazo final: aos 90, 60, 45 e 30 dias, no sino e por e-mail" },
  { key: "members.manage", group: "projetos", label: "Adicionar e remover membros", note: "Nos projetos de que é membro" },
  // Tarefas
  { key: "task.view_all", group: "tarefas", label: "Ver todas as tarefas do projeto", note: "Sem esta, vê só as atribuídas ou compartilhadas com a pessoa" },
  { key: "task.create", group: "tarefas", label: "Criar tarefas" },
  { key: "task.edit_assigned", group: "tarefas", label: "Editar as tarefas atribuídas a si" },
  { key: "task.edit_any", group: "tarefas", label: "Editar qualquer tarefa" },
  { key: "task.delete", group: "tarefas", label: "Excluir tarefas", note: "Uma a uma ou em lote, na Lista" },
  { key: "task.share", group: "tarefas", label: "Compartilhar tarefas", note: "Dar acesso a uma tarefa a quem não a vê" },
  { key: "routine.manage", group: "tarefas", label: "Criar e editar rotinas" },
  { key: "scope.manage", group: "tarefas", label: "Criar e editar escopos" },
  { key: "comments.internal", group: "tarefas", label: "Ver e escrever comentários internos" },
  { key: "task.moderate", group: "tarefas", label: "Remover comentários e anexos de outras pessoas" },
  // Acompanhamento do projeto
  { key: "context.view", group: "acompanhamento", label: "Ver o contexto do projeto", note: "Atas, decisões e referências" },
  { key: "context.edit", group: "acompanhamento", label: "Registrar contexto", note: "Cada um edita o que registrou; o gerente edita tudo" },
  { key: "updates.view", group: "acompanhamento", label: "Ver atualizações de status" },
  { key: "updates.create", group: "acompanhamento", label: "Publicar atualizações de status" },
  { key: "reports.view", group: "acompanhamento", label: "Ver relatórios" },
  { key: "reports.create", group: "acompanhamento", label: "Gerar relatórios" },
  { key: "activity.view", group: "acompanhamento", label: "Ver o histórico do projeto" },
  // Módulos
  { key: "indicators.view", group: "modulos", label: "Acessar Indicadores" },
  { key: "documents.view", group: "modulos", label: "Acessar Documentos" },
  { key: "people.view_all", group: "modulos", label: "Ver todas as pessoas", note: "Sem esta, vê só quem participa dos mesmos projetos" },
  { key: "knowledge.view", group: "modulos", label: "Consultar a base de conhecimento" },
  { key: "knowledge.manage", group: "modulos", label: "Gerir a base de conhecimento", note: "Inclui ver itens não publicados" },
  { key: "assistant.use", group: "modulos", label: "Usar o assistente no Discord" },
  // Clientes
  { key: "clients.view", group: "clientes", label: "Ver clientes" },
  { key: "clients.manage", group: "clientes", label: "Criar e editar clientes" },
  { key: "clients.delete", group: "clientes", label: "Excluir clientes" },
  // Administração
  { key: "settings.manage", group: "administracao", label: "Editar parâmetros" },
  { key: "users.manage", group: "administracao", label: "Gerir usuários", note: "Criar, ativar, mudar o perfil (inclusive para Administrador) e excluir" },
  { key: "permissions.manage", group: "administracao", label: "Editar perfis e permissões" },
  { key: "audit.view", group: "administracao", label: "Ver auditoria e uso do assistente" },
] as const satisfies readonly { key: string; group: PermissionGroup; label: string; note?: string }[];

export type Permission = (typeof PERMISSIONS)[number]["key"];

export const ROLE_ORDER: UserRole[] = ["admin", "diretoria", "gestor", "consultor", "externo"];

// Única trava (também no banco): sem ela, ninguém conseguiria reabrir a matriz.
export const LOCKED_CELL = {
  role: "admin" as UserRole,
  permission: "permissions.manage" as Permission,
  reason: "O Administrador sempre pode editar perfis e permissões",
};

export type PermissionRow = { role: UserRole; permission: Permission; allowed: boolean };

// Espelho do padrão de fábrica da migração: usado só se a leitura falhar, para a interface não sumir com botões.
const INTERNAL: Permission[] = [
  "project.manage_own", "task.view_all", "task.create", "task.edit_assigned", "task.share", "routine.manage",
  "comments.internal", "context.view", "context.edit", "updates.view", "updates.create", "reports.view",
  "reports.create", "activity.view", "indicators.view", "documents.view", "people.view_all", "knowledge.view",
  "assistant.use", "clients.view",
];
const DEFAULT_GRANTS: Record<UserRole, Permission[]> = {
  // P51: os alertas de vencimento de contrato nascem só para a Diretoria (o Administrador pode se incluir).
  admin: PERMISSIONS.map((p) => p.key).filter((k) => k !== "alerts.contract_expiry"),
  diretoria: [...INTERNAL, "project.create", "clients.manage", "knowledge.manage", "alerts.contract_expiry"],
  gestor: [...INTERNAL, "scope.manage", "task.edit_any"],
  consultor: INTERNAL,
  externo: ["task.edit_assigned"],
};
export const DEFAULT_ROWS: PermissionRow[] = Object.entries(DEFAULT_GRANTS).flatMap(([role, perms]) =>
  perms.map((permission) => ({ role: role as UserRole, permission, allowed: true })),
);

// Abas de Configurações, na ordem da tela, e a capacidade que abre cada uma.
export const SETTINGS_TABS = [
  { id: "conhecimento", label: "Conhecimento", perm: "knowledge.view" },
  { id: "clientes", label: "Clientes", perm: "clients.view" },
  { id: "geral", label: "Parâmetros", perm: "settings.manage" },
  { id: "usuarios", label: "Usuários", perm: "users.manage" },
  { id: "permissoes", label: "Perfis e permissões", perm: "permissions.manage" },
  { id: "auditoria", label: "Auditoria", perm: "audit.view" },
] as const satisfies readonly { id: string; label: string; perm: Permission }[];
// Quem gere a base também a consulta pela aba, mesmo sem knowledge.view.
export const SETTINGS_PERMS: readonly Permission[] = [...SETTINGS_TABS.map((t) => t.perm), "knowledge.manage"];

type Can = (perm: Permission) => boolean;

/** Poderes de gerente no projeto (espelha is_project_manager): qualquer projeto, ou o de que é o gerente. */
export function isProjectManager(can: Can, profileId: string | undefined, managerId: string | null | undefined): boolean {
  return can("project.manage_all") || (can("project.manage_own") && !!profileId && managerId === profileId);
}

/** Vê o portfólio inteiro (espelha is_project_member com project.view_all ou project.manage_all). */
export const seesAllProjects = (can: Can) => can("project.view_all") || can("project.manage_all");

// Sem atalho para o Administrador: vale só o que está marcado, como no banco.
export function permissionSet(rows: PermissionRow[], role: UserRole | undefined): Set<Permission> {
  if (!role) return new Set();
  return new Set(rows.filter((r) => r.role === role && r.allowed).map((r) => r.permission));
}
