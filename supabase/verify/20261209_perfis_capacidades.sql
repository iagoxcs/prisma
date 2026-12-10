-- Verificação dos perfis Diretoria/Gestor e das capacidades configuráveis (20261209120000_perfis_capacidades.sql).
-- SÓ NA STACK LOCAL. Rode depois de `supabase db reset`:
--   psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -v ON_ERROR_STOP=1 -f supabase/verify/20261209_perfis_capacidades.sql
-- Tudo roda numa transação com ROLLBACK no fim: nada fica gravado. Qualquer falha aborta com a mensagem do caso.
-- As trocas de capacidade de preparo são feitas como postgres; cada caso roda como o usuário (RLS aplica).
--
-- Perfis: a1 admin · a2 diretoria (fora de b1) · a3 consultor membro de b1 · a4 gestor membro de b1 · a5 externo membro de b1.
-- Projeto b1 (gerente a1). Tarefas: d1 (de a3) · d2 (de a5) · d3 (sem responsável). Comentário interno k1 em d1.

begin;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000a1', 'admin@teste.local', '{"name":"Admin"}'),
  ('00000000-0000-0000-0000-0000000000a2', 'diretoria@teste.local', '{"name":"Diretoria"}'),
  ('00000000-0000-0000-0000-0000000000a3', 'consultor@teste.local', '{"name":"Consultor"}'),
  ('00000000-0000-0000-0000-0000000000a4', 'gestor@teste.local', '{"name":"Gestor"}'),
  ('00000000-0000-0000-0000-0000000000a5', 'externo@teste.local', '{"name":"Externo"}');

update public.profiles set active = true, role = case id
  when '00000000-0000-0000-0000-0000000000a1' then 'admin'
  when '00000000-0000-0000-0000-0000000000a2' then 'diretoria'
  when '00000000-0000-0000-0000-0000000000a3' then 'consultor'
  when '00000000-0000-0000-0000-0000000000a4' then 'gestor'
  else 'externo' end::public.user_role
where id::text like '00000000-0000-0000-0000-0000000000a%';

insert into public.projects (id, name, manager_id) values
  ('00000000-0000-0000-0000-0000000000b1', 'Projeto B1', '00000000-0000-0000-0000-0000000000a1');
insert into public.project_members (project_id, user_id, project_role) values
  ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000a3', 'consultor'),
  ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000a4', 'gestor'),
  ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000a5', 'externo');
insert into public.tasks (id, project_id, title, created_by, assignee_id) values
  ('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000b1', 'Tarefa D1',
   '00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a3'),
  ('00000000-0000-0000-0000-0000000000d2', '00000000-0000-0000-0000-0000000000b1', 'Tarefa D2',
   '00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a5'),
  ('00000000-0000-0000-0000-0000000000d3', '00000000-0000-0000-0000-0000000000b1', 'Tarefa D3',
   '00000000-0000-0000-0000-0000000000a1', null);
insert into public.comments (id, task_id, author_id, body, is_internal) values
  ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000d1',
   '00000000-0000-0000-0000-0000000000a1', 'Só para a equipe', true);
insert into public.clients (id, name) values ('00000000-0000-0000-0000-0000000000c1', 'Cliente C1');

-- ---------------------------------------------------------------------------
-- Renomeação e padrão de fábrica
-- ---------------------------------------------------------------------------
do $$ begin
  if enum_range(null::public.user_role)::text <> '{admin,diretoria,gestor,consultor,externo}' then
    raise exception 'ENUM: esperava admin, diretoria, gestor, consultor, externo; veio %', enum_range(null::public.user_role);
  end if;
  -- 185 = 5 perfis × 37 capacidades (P51: alerts.contract_expiry, que de fábrica o admin não recebe).
  if (select count(*) from public.role_permissions) <> 185 then raise exception 'SEED: esperava 185 linhas'; end if;
  if exists (select 1 from public.role_permissions where role = 'admin' and not allowed and permission <> 'alerts.contract_expiry') then
    raise exception 'SEED: admin sem alguma capacidade';
  end if;
  if (select count(*) from public.role_permissions where role = 'externo' and allowed) <> 1
     or not public.role_allows('externo', 'task.edit_assigned') then
    raise exception 'SEED: externo deveria ter só task.edit_assigned';
  end if;
  if not (public.role_allows('diretoria', 'project.create') and public.role_allows('diretoria', 'knowledge.manage')
          and public.role_allows('diretoria', 'clients.manage') and not public.role_allows('diretoria', 'project.view_all')) then
    raise exception 'SEED: diretoria fora do padrão (era gerente)';
  end if;
  if not (public.role_allows('gestor', 'task.edit_any') and public.role_allows('gestor', 'scope.manage')
          and not public.role_allows('gestor', 'clients.manage')) then
    raise exception 'SEED: gestor fora do padrão (era líder)';
  end if;
  if not (public.role_allows('consultor', 'task.view_all') and public.role_allows('consultor', 'routine.manage')
          and public.role_allows('consultor', 'comments.internal') and public.role_allows('consultor', 'project.manage_own')
          and not public.role_allows('consultor', 'task.delete') and not public.role_allows('consultor', 'users.manage')) then
    raise exception 'SEED: consultor fora do padrão';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- project.view_all: diretoria fora do projeto não vê; com a capacidade, vê o projeto e as tarefas e cria
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated"}', true);
set local role authenticated;
do $$ begin
  if exists (select 1 from public.projects where id = '00000000-0000-0000-0000-0000000000b1') then
    raise exception 'VIEW_ALL: diretoria viu projeto de que não participa';
  end if;
end $$;
reset role;

update public.role_permissions set allowed = true where role = 'diretoria' and permission = 'project.view_all';

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated"}', true);
set local role authenticated;
do $$ begin
  if not exists (select 1 from public.projects where id = '00000000-0000-0000-0000-0000000000b1') then
    raise exception 'VIEW_ALL: diretoria não viu o projeto com project.view_all';
  end if;
  if (select count(*) from public.tasks where project_id = '00000000-0000-0000-0000-0000000000b1') <> 3 then
    raise exception 'VIEW_ALL: diretoria não viu as 3 tarefas';
  end if;
  insert into public.tasks (project_id, title, created_by)
  values ('00000000-0000-0000-0000-0000000000b1', 'Criada pela diretoria', '00000000-0000-0000-0000-0000000000a2');
end $$;
reset role;

-- ---------------------------------------------------------------------------
-- task.view_all e comments.internal: consultor vê tudo com o padrão; sem elas, só a sua e sem o interno
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a3","role":"authenticated"}', true);
set local role authenticated;
do $$ begin
  if (select count(*) from public.tasks where project_id = '00000000-0000-0000-0000-0000000000b1') < 3 then
    raise exception 'TASK.VIEW_ALL: consultor não viu as tarefas do projeto';
  end if;
  if not exists (select 1 from public.comments where id = '00000000-0000-0000-0000-0000000000f1') then
    raise exception 'COMMENTS.INTERNAL: consultor não viu o comentário interno';
  end if;
end $$;
reset role;

update public.role_permissions set allowed = false
where role = 'consultor' and permission in ('task.view_all', 'comments.internal');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a3","role":"authenticated"}', true);
set local role authenticated;
do $$ begin
  if (select array_agg(id) from public.tasks) <> array['00000000-0000-0000-0000-0000000000d1'::uuid] then
    raise exception 'TASK.VIEW_ALL: sem a capacidade, consultor deveria ver só a tarefa atribuída';
  end if;
  if exists (select 1 from public.comments where id = '00000000-0000-0000-0000-0000000000f1') then
    raise exception 'COMMENTS.INTERNAL: consultor viu comentário interno sem a capacidade';
  end if;
  begin
    insert into public.comments (task_id, author_id, body, is_internal)
    values ('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000a3', 'Interno', true);
    raise exception 'COMMENTS.INTERNAL: consultor escreveu comentário interno sem a capacidade';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

update public.role_permissions set allowed = true
where role = 'consultor' and permission in ('task.view_all', 'comments.internal');

-- ---------------------------------------------------------------------------
-- Externo: só a tarefa atribuída, sem interno, sem clientes, sem indicadores (padrão)
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a5","role":"authenticated"}', true);
set local role authenticated;
do $$ begin
  if (select array_agg(id) from public.tasks) <> array['00000000-0000-0000-0000-0000000000d2'::uuid] then
    raise exception 'EXTERNO: deveria ver só a tarefa atribuída';
  end if;
  if exists (select 1 from public.clients) then raise exception 'EXTERNO: viu clientes'; end if;
  if exists (select 1 from public.project_progress) then raise exception 'EXTERNO: viu indicadores'; end if;
  update public.tasks set title = 'Editada pelo externo' where id = '00000000-0000-0000-0000-0000000000d2';
  if not found then raise exception 'EXTERNO: não editou a tarefa atribuída (task.edit_assigned)'; end if;
end $$;
reset role;

-- Comentário interno só notifica quem pode lê-lo (notify_comment → role_allows).
insert into public.comments (task_id, author_id, body, is_internal) values
  ('00000000-0000-0000-0000-0000000000d2', '00000000-0000-0000-0000-0000000000a1', 'Interno 1', true);
do $$ begin
  if exists (select 1 from public.notifications where user_id = '00000000-0000-0000-0000-0000000000a5' and type = 'comment') then
    raise exception 'NOTIFY: externo avisado de comentário interno';
  end if;
end $$;
update public.role_permissions set allowed = true where role = 'externo' and permission = 'comments.internal';
insert into public.comments (task_id, author_id, body, is_internal) values
  ('00000000-0000-0000-0000-0000000000d2', '00000000-0000-0000-0000-0000000000a1', 'Interno 2', true);
do $$ begin
  if not exists (select 1 from public.notifications where user_id = '00000000-0000-0000-0000-0000000000a5' and type = 'comment') then
    raise exception 'NOTIFY: externo com comments.internal não foi avisado';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- indicators.view: consultor vê o projeto nos indicadores; sem a capacidade, não
-- ---------------------------------------------------------------------------
update public.role_permissions set allowed = false where role = 'consultor' and permission = 'indicators.view';
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a3","role":"authenticated"}', true);
set local role authenticated;
do $$ begin
  if exists (select 1 from public.project_progress) or exists (select 1 from public.task_indicator_facts) then
    raise exception 'INDICATORS.VIEW: consultor viu indicadores sem a capacidade';
  end if;
end $$;
reset role;
update public.role_permissions set allowed = true where role = 'consultor' and permission = 'indicators.view';
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a3","role":"authenticated"}', true);
set local role authenticated;
do $$ begin
  if not exists (select 1 from public.project_progress where project_id = '00000000-0000-0000-0000-0000000000b1') then
    raise exception 'INDICATORS.VIEW: consultor não viu o projeto com a capacidade';
  end if;
end $$;
reset role;

-- ---------------------------------------------------------------------------
-- Gerente do projeto (project.manage_own) e members.manage
-- ---------------------------------------------------------------------------
update public.projects set manager_id = '00000000-0000-0000-0000-0000000000a4' where id = '00000000-0000-0000-0000-0000000000b1';

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a4","role":"authenticated"}', true);
set local role authenticated;
do $$ begin
  update public.projects set name = 'B1 pelo gestor' where id = '00000000-0000-0000-0000-0000000000b1';
  if not found then raise exception 'MANAGE_OWN: gestor gerente não editou o próprio projeto'; end if;
end $$;
reset role;

update public.role_permissions set allowed = false where role = 'gestor' and permission = 'project.manage_own';

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a4","role":"authenticated"}', true);
set local role authenticated;
do $$ begin
  update public.projects set name = 'Não deveria' where id = '00000000-0000-0000-0000-0000000000b1';
  if found then raise exception 'MANAGE_OWN: gestor editou o projeto sem a capacidade'; end if;
end $$;
reset role;

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a3","role":"authenticated"}', true);
set local role authenticated;
do $$ begin
  begin
    insert into public.project_members (project_id, user_id, project_role)
    values ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000a2', 'diretoria');
    raise exception 'MEMBERS: consultor adicionou membro sem members.manage';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

update public.role_permissions set allowed = true where role = 'consultor' and permission = 'members.manage';

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a3","role":"authenticated"}', true);
set local role authenticated;
insert into public.project_members (project_id, user_id, project_role)
values ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000a2', 'diretoria');
reset role;

-- ---------------------------------------------------------------------------
-- users.manage: gestor só gere usuários com a capacidade
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a4","role":"authenticated"}', true);
set local role authenticated;
do $$ begin
  begin
    perform public.admin_update_profile('00000000-0000-0000-0000-0000000000a3', 'gestor', true);
    raise exception 'USERS.MANAGE: gestor alterou perfil sem a capacidade';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

update public.role_permissions set allowed = true where role = 'gestor' and permission = 'users.manage';

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a4","role":"authenticated"}', true);
set local role authenticated;
select public.admin_update_profile('00000000-0000-0000-0000-0000000000a3', 'gestor', true);
reset role;

do $$ begin
  if (select role from public.profiles where id = '00000000-0000-0000-0000-0000000000a3') <> 'gestor' then
    raise exception 'USERS.MANAGE: gestor com a capacidade não alterou o perfil';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Administrador sem atalho: sem clients.view, também não vê clientes
-- ---------------------------------------------------------------------------
update public.role_permissions set allowed = false where role = 'admin' and permission = 'clients.view';
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
set local role authenticated;
do $$ begin
  if exists (select 1 from public.clients) then raise exception 'ADMIN: viu clientes sem clients.view'; end if;
end $$;
reset role;

rollback;
