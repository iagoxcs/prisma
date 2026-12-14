-- Verificação da conta Microsoft 365 do assistente (20261214120000_m365_connections.sql).
-- SÓ NA STACK LOCAL. Rode depois de `supabase db reset`:
--   psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -v ON_ERROR_STOP=1 -f supabase/verify/20261214_m365_connections.sql
-- Tudo roda numa transação com ROLLBACK no fim: nada fica gravado. Qualquer falha aborta com a mensagem do caso.
--
-- Perfis: a1 admin · a2 consultor (com conexão) · a3 consultor (com conexão).

begin;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000a1', 'admin@teste.local', '{"name":"Admin"}'),
  ('00000000-0000-0000-0000-0000000000a2', 'consultor2@teste.local', '{"name":"Consultor 2"}'),
  ('00000000-0000-0000-0000-0000000000a3', 'consultor3@teste.local', '{"name":"Consultor 3"}');

update public.profiles set active = true, role = case id
  when '00000000-0000-0000-0000-0000000000a1' then 'admin'
  else 'consultor' end::public.user_role
where id::text like '00000000-0000-0000-0000-0000000000a%';

-- Gravação como faz o service_role (m365-link).
insert into public.m365_connections (user_id, ms_user_id, tenant_id, email, display_name, scopes, refresh_token_enc) values
  ('00000000-0000-0000-0000-0000000000a2', 'ms-a2', 'tenant-1', 'a2@ambiente.local', 'Consultor 2', 'Mail.Read', 'cifrado-a2'),
  ('00000000-0000-0000-0000-0000000000a3', 'ms-a3', 'tenant-1', 'a3@ambiente.local', 'Consultor 3', 'Mail.Read', 'cifrado-a3');

-- ---------------------------------------------------------------------------
-- Estrutura: RLS ligada, só select e delete para o usuário, nenhum acesso do anon
-- ---------------------------------------------------------------------------
do $$ begin
  if not (select relrowsecurity from pg_class where oid = 'public.m365_connections'::regclass) then
    raise exception 'ESTRUTURA: m365_connections sem RLS';
  end if;
  if has_table_privilege('authenticated', 'public.m365_connections', 'INSERT')
     or has_table_privilege('authenticated', 'public.m365_connections', 'UPDATE') then
    raise exception 'ESTRUTURA: authenticated pode inserir ou alterar';
  end if;
  if not has_table_privilege('authenticated', 'public.m365_connections', 'DELETE') then
    raise exception 'ESTRUTURA: authenticated não pode desconectar';
  end if;
  if has_column_privilege('authenticated', 'public.m365_connections', 'refresh_token_enc', 'SELECT')
     or has_column_privilege('authenticated', 'public.m365_connections', 'access_token_enc', 'SELECT') then
    raise exception 'ESTRUTURA: authenticated lê os tokens cifrados';
  end if;
  if has_table_privilege('anon', 'public.m365_connections', 'SELECT')
     or has_column_privilege('anon', 'public.m365_connections', 'email', 'SELECT') then
    raise exception 'ESTRUTURA: anon lê m365_connections';
  end if;
end $$;

-- Uma conta Microsoft liga a um só perfil.
do $$ begin
  insert into public.m365_connections (user_id, ms_user_id, tenant_id, email, refresh_token_enc)
  values ('00000000-0000-0000-0000-0000000000a1', 'ms-a2', 'tenant-1', 'a2@ambiente.local', 'cifrado-a1');
  raise exception 'ÚNICO: a mesma conta Microsoft ligou a dois perfis';
exception when unique_violation then null;
end $$;

-- ---------------------------------------------------------------------------
-- a3: vê só a própria conexão, não apaga a de a2, não lê tokens, não grava
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a3","role":"authenticated"}', true);
set local role authenticated;
do $$
declare n int;
begin
  select count(*) into n from public.m365_connections;
  if n <> 1 then raise exception 'A3: vê % conexões (esperado 1, a própria)', n; end if;
  if (select email from public.m365_connections) <> 'a3@ambiente.local' then
    raise exception 'A3: vê a conexão de outra pessoa';
  end if;

  delete from public.m365_connections where user_id = '00000000-0000-0000-0000-0000000000a2';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'A3: apagou a conexão de a2'; end if;

  begin
    perform refresh_token_enc from public.m365_connections;
    raise exception 'A3: leu o refresh token cifrado';
  exception when insufficient_privilege then null;
  end;

  begin
    perform * from public.m365_connections;
    raise exception 'A3: select * passou (inclui os tokens)';
  exception when insufficient_privilege then null;
  end;

  begin
    insert into public.m365_connections (user_id, ms_user_id, tenant_id, email, refresh_token_enc)
    values ('00000000-0000-0000-0000-0000000000a3', 'ms-x', 'tenant-1', 'x@ambiente.local', 'forjado');
    raise exception 'A3: inseriu uma conexão';
  exception when insufficient_privilege then null;
  end;

  begin
    update public.m365_connections set email = 'trocado@ambiente.local'
    where user_id = '00000000-0000-0000-0000-0000000000a3';
    raise exception 'A3: alterou a própria conexão';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- ---------------------------------------------------------------------------
-- admin: sem conexão própria, não vê as dos outros
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
set local role authenticated;
do $$
declare n int;
begin
  select count(*) into n from public.m365_connections;
  if n <> 0 then raise exception 'ADMIN: vê % conexões de outras pessoas', n; end if;
end $$;
reset role;

-- ---------------------------------------------------------------------------
-- a2: desconecta (apaga a própria linha)
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated"}', true);
set local role authenticated;
do $$
declare n int;
begin
  delete from public.m365_connections where user_id = '00000000-0000-0000-0000-0000000000a2';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'A2: não conseguiu desconectar (% linhas)', n; end if;
end $$;
reset role;

-- ---------------------------------------------------------------------------
-- Usuário excluído: a conexão sai junto (P4)
-- ---------------------------------------------------------------------------
do $$
declare n int;
begin
  delete from auth.users where id = '00000000-0000-0000-0000-0000000000a3';
  select count(*) into n from public.m365_connections where user_id = '00000000-0000-0000-0000-0000000000a3';
  if n <> 0 then raise exception 'CASCATA: a conexão ficou depois de excluir o usuário'; end if;
end $$;

rollback;
