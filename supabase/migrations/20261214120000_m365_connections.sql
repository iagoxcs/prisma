-- P54, fatia a: conta Microsoft 365 (Outlook e Teams) ligada ao assistente do Prisma.
-- Cada pessoa liga a própria conta em Minha conta (Edge Function m365-link, fatia b). O ai-gateway usa o token
-- dela para ler a agenda e os e-mails e para mudar a agenda com prévia (fatias d e e), sempre em nome do autor
-- da mensagem no Discord (S1). Os tokens ficam cifrados (AES-256-GCM; a chave M365_TOKEN_KEY existe só nas
-- Edge Functions) e só o service_role os lê ou grava. A pessoa vê só a própria conexão, sem os tokens (grant por
-- coluna), e pode apagá-la (Desconectar).

create table public.m365_connections (
  user_id           uuid        primary key references public.profiles (id) on delete cascade,
  ms_user_id        text        not null check (char_length(ms_user_id) between 1 and 100),
  tenant_id         text        not null check (char_length(tenant_id) between 1 and 100),
  email             text        not null check (char_length(email) between 3 and 320),
  display_name      text        not null default '' check (char_length(display_name) <= 200),
  scopes            text        not null default '' check (char_length(scopes) <= 2000),
  refresh_token_enc text        not null check (char_length(refresh_token_enc) between 1 and 20000),
  access_token_enc  text                 check (char_length(access_token_enc) <= 20000),
  access_expires_at timestamptz,
  linked_at         timestamptz not null default now(),
  last_used_at      timestamptz
);

-- Uma conta Microsoft liga a um só perfil do Prisma.
create unique index m365_connections_ms_user_key on public.m365_connections (tenant_id, ms_user_id);

alter table public.m365_connections enable row level security;

-- Sem policy de insert nem de update: só o service_role (m365-link e ai-gateway) grava.
create policy m365_connections_select_own on public.m365_connections for select to authenticated
  using (user_id = (select auth.uid()));
create policy m365_connections_delete_own on public.m365_connections for delete to authenticated
  using (user_id = (select auth.uid()));

-- Os tokens cifrados nunca chegam ao front, nem para a própria pessoa.
revoke all on table public.m365_connections from anon, authenticated;
grant select (user_id, email, display_name, linked_at, last_used_at) on table public.m365_connections to authenticated;
grant delete on table public.m365_connections to authenticated;

comment on table public.m365_connections is
  'P54: conta Microsoft 365 de cada pessoa para o assistente (agenda e e-mail). Tokens cifrados; só o service_role grava.';
