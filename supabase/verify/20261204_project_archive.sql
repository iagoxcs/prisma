-- Verificação do arquivamento de projeto (20261204160000_project_archive.sql).
-- SÓ NA STACK LOCAL. Rode depois de `supabase db reset`:
--   psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -v ON_ERROR_STOP=1 -f supabase/verify/20261204_project_archive.sql
-- Tudo roda numa transação com ROLLBACK no fim: nada fica gravado. Qualquer falha aborta com a mensagem do caso.
--
-- Perfis: a1 admin · a2 gerente (gestor de b1 e b2) · a3 consultor membro de b1 e b2.
-- Tarefas: d1 (b1, atrasada, de a3, com checklist) · d2 (b2, atrasada, de a3) · d3 (b1, sem prazo) · d4 (b2, sem prazo).
-- Rotina e1 em b1 (mensal, prazo 08/03/2030, 7 dias de antecedência).

begin;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000a1', 'admin@teste.local', '{"name":"Admin"}'),
  ('00000000-0000-0000-0000-0000000000a2', 'gerente@teste.local', '{"name":"Gerente"}'),
  ('00000000-0000-0000-0000-0000000000a3', 'consultor@teste.local', '{"name":"Consultor"}');

update public.profiles set active = true, role = case id
  when '00000000-0000-0000-0000-0000000000a1' then 'admin'
  when '00000000-0000-0000-0000-0000000000a2' then 'diretoria'
  else 'consultor' end::public.user_role
where id::text like '00000000-0000-0000-0000-0000000000a%';

insert into public.projects (id, name, manager_id, status) values
  ('00000000-0000-0000-0000-0000000000b1', 'Projeto B1', '00000000-0000-0000-0000-0000000000a2', 'em_andamento'),
  ('00000000-0000-0000-0000-0000000000b2', 'Projeto B2', '00000000-0000-0000-0000-0000000000a2', 'em_andamento');
insert into public.project_members (project_id, user_id, project_role) values
  ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000a3', 'consultor'),
  ('00000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-0000000000a3', 'consultor');
insert into public.tasks (id, project_id, title, created_by, assignee_id, status, due_date) values
  ('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000b1', 'Tarefa D1',
   '00000000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-0000000000a3', 'todo', (now() at time zone 'America/Sao_Paulo')::date - 1),
  ('00000000-0000-0000-0000-0000000000d2', '00000000-0000-0000-0000-0000000000b2', 'Tarefa D2',
   '00000000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-0000000000a3', 'todo', (now() at time zone 'America/Sao_Paulo')::date - 1),
  ('00000000-0000-0000-0000-0000000000d3', '00000000-0000-0000-0000-0000000000b1', 'Tarefa D3',
   '00000000-0000-0000-0000-0000000000a2', null, 'todo', null),
  ('00000000-0000-0000-0000-0000000000d4', '00000000-0000-0000-0000-0000000000b2', 'Tarefa D4',
   '00000000-0000-0000-0000-0000000000a2', null, 'todo', null);
insert into public.checklist_items (task_id, text) values ('00000000-0000-0000-0000-0000000000d1', 'Item');
insert into public.task_routines (id, project_id, title, frequency, anchor_date, lead_days, checklist, created_by) values
  ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-0000000000b1', 'Mensal', 'monthly', '2030-03-10', 7,
   '[]', '00000000-0000-0000-0000-0000000000a2');

-- ---------------------------------------------------------------------------
-- Gerente arquiva b1: data e autor vêm do banco.
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated"}', true);
set local role authenticated;
do $$
declare n int;
begin
  update public.projects set archived_at = '2000-01-01' where id = '00000000-0000-0000-0000-0000000000b1';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'ARQUIVAR: gerente não arquivou'; end if;
  if not exists (select 1 from public.projects where id = '00000000-0000-0000-0000-0000000000b1'
                 and archived_at > '2026-01-01' and archived_by = '00000000-0000-0000-0000-0000000000a2') then
    raise exception 'ARQUIVAR: archived_at ou archived_by não vieram do banco';
  end if;

  -- Arquivado não aceita edição do próprio projeto.
  begin
    update public.projects set name = 'Outro nome' where id = '00000000-0000-0000-0000-0000000000b1';
    raise exception 'PROJETO: editou o projeto arquivado';
  exception when insufficient_privilege then
    if sqlerrm <> 'Projeto arquivado: desarquive para editar.' then raise exception 'PROJETO: mensagem inesperada: %', sqlerrm; end if;
  end;

  -- Desarquivar junto com outra mudança também não passa.
  begin
    update public.projects set archived_at = null, name = 'Outro nome' where id = '00000000-0000-0000-0000-0000000000b1';
    raise exception 'PROJETO: desarquivou mudando o nome';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- ---------------------------------------------------------------------------
-- Consultor membro: nada grava no projeto arquivado; no ativo, sim.
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a3","role":"authenticated"}', true);
set local role authenticated;
do $$
declare n int;
begin
  begin
    insert into public.tasks (project_id, title) values ('00000000-0000-0000-0000-0000000000b1', 'Nova');
    raise exception 'CONSULTOR: criou tarefa no arquivado';
  exception when insufficient_privilege then
    if sqlerrm <> 'Projeto arquivado: desarquive para editar.' then raise exception 'CONSULTOR (criar): mensagem inesperada: %', sqlerrm; end if;
  end;
  begin
    update public.tasks set status = 'doing' where id = '00000000-0000-0000-0000-0000000000d1';
    raise exception 'CONSULTOR: moveu tarefa no arquivado';
  exception when insufficient_privilege then
    if sqlerrm <> 'Projeto arquivado: desarquive para editar.' then raise exception 'CONSULTOR (mover): mensagem inesperada: %', sqlerrm; end if;
  end;
  begin
    insert into public.comments (task_id, body) values ('00000000-0000-0000-0000-0000000000d1', 'Comentário');
    raise exception 'CONSULTOR: comentou no arquivado';
  exception when insufficient_privilege then
    if sqlerrm <> 'Projeto arquivado: desarquive para editar.' then raise exception 'CONSULTOR (comentar): mensagem inesperada: %', sqlerrm; end if;
  end;
  begin
    update public.checklist_items set done = true where task_id = '00000000-0000-0000-0000-0000000000d1';
    raise exception 'CONSULTOR: marcou checklist no arquivado';
  exception when insufficient_privilege then
    if sqlerrm <> 'Projeto arquivado: desarquive para editar.' then raise exception 'CONSULTOR (checklist): mensagem inesperada: %', sqlerrm; end if;
  end;

  update public.tasks set status = 'doing' where id = '00000000-0000-0000-0000-0000000000d2';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'CONSULTOR: não moveu a tarefa do projeto ativo'; end if;
end $$;
reset role;

-- ---------------------------------------------------------------------------
-- service_role: também barrado.
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
set local role service_role;
do $$ begin
  begin
    update public.tasks set title = 'Outro título' where id = '00000000-0000-0000-0000-0000000000d1';
    raise exception 'SERVICE_ROLE: editou tarefa no arquivado';
  exception when insufficient_privilege then
    if sqlerrm <> 'Projeto arquivado: desarquive para editar.' then raise exception 'SERVICE_ROLE: mensagem inesperada: %', sqlerrm; end if;
  end;
end $$;
reset role;

-- ---------------------------------------------------------------------------
-- Avisos e rotinas: arquivado fica de fora, sem derrubar a execução.
-- ---------------------------------------------------------------------------
do $$
declare n integer;
begin
  delete from public.notifications where type in ('due_soon', 'overdue', 'missing_due_date');
  perform public.generate_deadline_notifications();
  if exists (select 1 from public.notifications where entity_id = '00000000-0000-0000-0000-0000000000d1'
             and type in ('due_soon', 'overdue')) then
    raise exception 'PRAZOS: tarefa do arquivado gerou aviso';
  end if;
  if not exists (select 1 from public.notifications where entity_id = '00000000-0000-0000-0000-0000000000d2' and type = 'overdue') then
    raise exception 'PRAZOS: tarefa atrasada do projeto ativo deveria gerar aviso';
  end if;

  update public.app_settings set value = 'true' where key = 'notify_missing_due_date';
  perform public.generate_missing_due_date_notifications();
  if exists (select 1 from public.notifications where type = 'missing_due_date' and project_id = '00000000-0000-0000-0000-0000000000b1') then
    raise exception 'SEM PRAZO: arquivado gerou lembrete';
  end if;
  if not exists (select 1 from public.notifications where type = 'missing_due_date' and project_id = '00000000-0000-0000-0000-0000000000b2') then
    raise exception 'SEM PRAZO: projeto ativo deveria gerar lembrete';
  end if;

  n := public.generate_routine_tasks('00000000-0000-0000-0000-0000000000e1', '2030-03-01');
  if n <> 0 then raise exception 'ROTINA: gerou % tarefa(s) no arquivado', n; end if;
  n := public.generate_routine_tasks(null, '2030-03-01');
  if exists (select 1 from public.tasks where routine_id = '00000000-0000-0000-0000-0000000000e1') then
    raise exception 'ROTINA: execução geral gerou tarefa no arquivado';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Indicadores (gerente): sem o arquivado.
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated"}', true);
set local role authenticated;
do $$ begin
  if exists (select 1 from public.project_progress where project_id = '00000000-0000-0000-0000-0000000000b1') then
    raise exception 'VIEWS: project_progress trouxe o arquivado';
  end if;
  if not exists (select 1 from public.project_progress where project_id = '00000000-0000-0000-0000-0000000000b2') then
    raise exception 'VIEWS: project_progress perdeu o projeto ativo';
  end if;
  if exists (select 1 from public.workload_by_assignee where project_id = '00000000-0000-0000-0000-0000000000b1')
     or exists (select 1 from public.scope_distribution where project_id = '00000000-0000-0000-0000-0000000000b1')
     or exists (select 1 from public.task_indicator_facts where project_id = '00000000-0000-0000-0000-0000000000b1') then
    raise exception 'VIEWS: indicador de tarefa trouxe o arquivado';
  end if;
  if not exists (select 1 from public.workload_by_assignee where project_id = '00000000-0000-0000-0000-0000000000b2') then
    raise exception 'VIEWS: workload_by_assignee perdeu o projeto ativo';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Gerente desarquiva: volta a gravar e a rotina volta a gerar.
-- ---------------------------------------------------------------------------
do $$
declare n int;
begin
  update public.projects set archived_at = null where id = '00000000-0000-0000-0000-0000000000b1';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'DESARQUIVAR: gerente não desarquivou'; end if;
  if exists (select 1 from public.projects where id = '00000000-0000-0000-0000-0000000000b1'
             and (archived_at is not null or archived_by is not null)) then
    raise exception 'DESARQUIVAR: archived_at ou archived_by ficaram preenchidos';
  end if;
  update public.projects set name = 'B1 reaberto' where id = '00000000-0000-0000-0000-0000000000b1';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'DESARQUIVAR: não editou depois de desarquivar'; end if;
end $$;
reset role;

do $$
declare n integer;
begin
  n := public.generate_routine_tasks('00000000-0000-0000-0000-0000000000e1', '2030-03-01');
  if n <> 1 then raise exception 'ROTINA: esperava 1 tarefa depois de desarquivar, veio %', n; end if;
end $$;

-- ---------------------------------------------------------------------------
-- Admin arquiva b2 e o exclui: a cascata passa pelo bloqueio.
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
set local role authenticated;
do $$
declare n int;
begin
  update public.projects set archived_at = now() where id = '00000000-0000-0000-0000-0000000000b2';
  delete from public.projects where id = '00000000-0000-0000-0000-0000000000b2';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'EXCLUIR: admin não excluiu o projeto arquivado'; end if;
end $$;
reset role;

do $$ begin
  if exists (select 1 from public.tasks where project_id = '00000000-0000-0000-0000-0000000000b2') then
    raise exception 'EXCLUIR: tarefas do projeto excluído ficaram';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Minhas Tarefas: concluded_at ao concluir, limpa ao reabrir.
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a3","role":"authenticated"}', true);
set local role authenticated;
do $$
declare pid uuid;
begin
  insert into public.personal_tasks (title) values ('Pessoal') returning id into pid;
  if (select concluded_at from public.personal_tasks where id = pid) is not null then
    raise exception 'PESSOAL: aberta com concluded_at';
  end if;
  update public.personal_tasks set status = 'done' where id = pid;
  if (select concluded_at from public.personal_tasks where id = pid) is null then
    raise exception 'PESSOAL: concluída sem concluded_at';
  end if;
  update public.personal_tasks set status = 'todo' where id = pid;
  if (select concluded_at from public.personal_tasks where id = pid) is not null then
    raise exception 'PESSOAL: reaberta manteve concluded_at';
  end if;
  insert into public.personal_tasks (title, status) values ('Já feita', 'done') returning id into pid;
  if (select concluded_at from public.personal_tasks where id = pid) is null then
    raise exception 'PESSOAL: criada concluída sem concluded_at';
  end if;
end $$;
reset role;

rollback;
