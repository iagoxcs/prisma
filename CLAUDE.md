@AGENTS.md

# Prisma — Gerenciador de Projetos (Ambiente Consultoria)

Ferramenta interna, **single-tenant** (sem `tenant_id`). Especificação completa: `docs/REQUISITOS.md`.
Decisões e arquitetura: `docs/ARQUITETURA.md`. Fases: `docs/ROADMAP.md`. Deploy: `docs/DEPLOY.md`.
Identidade visual: `docs/IDENTIDADE-VISUAL.md`.
Backlog de melhorias e protocolo de execução: `docs/ROADMAP-MELHORIAS.md`.

## Stack
Next.js (App Router) + TypeScript + Tailwind + shadcn/ui · Supabase (Auth, Postgres+RLS, Storage, Realtime, Edge Functions, pg_cron) · publicação **estática** na KingHost (https://prisma.ambienteconsulta.com.br) via GitHub Actions.

## Regras (inegociáveis)
- **Toda tabela nova nasce com `enable row level security` e policies na mesma migração.**
- **Site estático (`output: "export"`)**: sem SSR, sem API routes, sem middleware, sem Server Actions. Rotas dinâmicas usam query string (`/projeto/?id=`), nunca `[id]`. Páginas com `useSearchParams` ficam dentro de `<Suspense>`.
- Lógica privilegiada (IA, geração de relatórios, notificações agendadas) = Edge Function. `service_role` **nunca** no front nem em variável `NEXT_PUBLIC_*`.
- Schema só por migração (`supabase migration new`); nada no painel do Supabase. Regenerar tipos a cada migração (`npm run db:types`).
- Anexos: bucket privado, URL assinada, sempre download (nunca inline). HTML de relatório: `<iframe sandbox>` sem script.
- A IA opera com o JWT do usuário (RLS aplica); sem SQL arbitrário, sem exclusões; escrita registrada em `ai_actions_log`.
- Autorização vive no banco. Guardas no front (AppShell) são só UX.

## Identidade visual (inegociável, detalhes em `docs/IDENTIDADE-VISUAL.md`)
- Cores **só por token** (`bg-primary`, `text-muted-foreground`, `bg-status-doing`, `text-warning`…). Proibido hex, `rgb()` e cores nomeadas do Tailwind (`blue-600`, `red-500`) em componentes. Valores vivem apenas em `app/globals.css`.
- Status de projeto/tarefa **só** via `lib/theme/status.ts`. Sem vermelho/verde para status; atraso = âmbar (`warning`) + texto.
- Vidro em camadas: `glass-painel` (navegação/painéis) e `glass-lamina` (área de trabalho) têm blur; dentro delas, só `glass-coluna` e `surface-card` (sem blur). **Nunca aninhar `backdrop-filter`; nunca blur em item repetido** (cards, linhas, listas com Realtime). Popovers e diálogos são sólidos.
- Tipografia: Red Hat Display (interface) e Red Hat Mono **só para dados** (utilitário `num`). Sem peso 800+, sem CAIXA-ALTA em rótulos/botões.
- Ícones lucide com `strokeWidth={1.75}`; sem emoji. Marca só via `<PrismaMark />` / `<PrismaWordmark />`.
- Toda tela nova é verificada nos temas claro e escuro e em largura de celular.

## Convenções
- Interface em pt-BR. Colunas/identificadores em inglês (`title`, `due_date`, `assignee_id`).
- Perfis: `admin` (Administrador), `diretoria` (Diretoria), `gestor` (Gestor; no plural, **"Gestores"**), `consultor`, `externo`. "Gerente do projeto" (`manager_id`) é função no projeto, não perfil.
- Acesso só por capacidade: `role_permissions` + `role_can(perm)` no banco e `useAuth().can(perm)` no front (catálogo em `lib/permissions.ts`, matriz em `docs/ARQUITETURA.md`). Nada de `role === "admin"` ou `is_external` como guarda; capacidade nova nasce por migração com o padrão de fábrica.
- Datas/horas: `timestamptz` no banco; exibir em America/Sao_Paulo.
- Dois projetos Supabase: produção (`jipaumhvkldxnmwfdmji`) e homologação (`prisma-hml`, `acdqtnquxnrirqgnygsu`). Migrações chegam aos dois só pelos workflows (homologação: push na branch `homolog`; produção: merge em `main`). Proibido `apply_migration` pelo MCP nos dois.
- Supabase MCP: em produção, só leitura (consultas, logs, advisors, `list_migrations`). Na homologação, também `execute_sql` para dados de teste (insert, update, delete); proibido DDL (create, alter, drop, grant, policy) pelo MCP, porque o schema só muda por migração. Plan mode para schema, permissões e ai-gateway.

## Comandos
```
npm run dev         # servidor local
npm run lint && npm run typecheck && npm run build   # o mesmo que o CI roda; build gera ./out
supabase start      # stack local (requer Docker)
supabase db reset   # reaplica migrações + seed
supabase migration new <nome>
npm run db:types
```
