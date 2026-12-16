-- Verificação das subtarefas (20261216120000_task_subtasks.sql).
-- SÓ NA STACK LOCAL. Rode depois de `supabase db reset`:
--   psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -v ON_ERROR_STOP=1 -f supabase/verify/20261216_task_subtasks.sql
-- Tudo roda numa transação com ROLLBACK no fim: nada fica gravado. Qualquer falha aborta com a mensagem do caso.
--
-- Perfis: a1 admin · a2 diretoria (gerente de b1 e b2) · a3 consultor membro de b1.
-- Tarefas em b1: d1 e d5 (de a3), d2, d3 e d4 (de a2). Em b2: e1.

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

insert into public.projects (id, name, manager_id) values
  ('00000000-0000-0000-0000-0000000000b1', 'Projeto B1', '00000000-0000-0000-0000-0000000000a2'),
  ('00000000-0000-0000-0000-0000000000b2', 'Projeto B2', '00000000-0000-0000-0000-0000000000a2');
insert into public.project_members (project_id, user_id, project_role) values
  ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000a3', 'consultor');
insert into public.tasks (id, project_id, title, created_by, assignee_id) values
  ('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000b1', 'Tarefa D1',
   '00000000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-0000000000a3'),
  ('00000000-0000-0000-0000-0000000000d2', '00000000-0000-0000-0000-0000000000b1', 'Tarefa D2',
   '00000000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-0000000000a2'),
  ('00000000-0000-0000-0000-0000000000d3', '00000000-0000-0000-0000-0000000000b1', 'Tarefa D3',
   '00000000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-0000000000a2'),
  ('00000000-0000-0000-0000-0000000000d4', '00000000-0000-0000-0000-0000000000b1', 'Tarefa D4',
   '00000000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-0000000000a2'),
  ('00000000-0000-0000-0000-0000000000d5', '00000000-0000-0000-0000-0000000000b1', 'Tarefa D5',
   '00000000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-0000000000a3'),
  ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-0000000000b2', 'Tarefa E1',
   '00000000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-0000000000a2');

-- ---------------------------------------------------------------------------
-- gerente: vincula no mesmo projeto; as regras recusam os vínculos inválidos
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated"}', true);
set local role authenticated;
do $$
declare n int;
begin
  update public.tasks set parent_id = '00000000-0000-0000-0000-0000000000d1'
  where id = '00000000-0000-0000-0000-0000000000d2';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'GERENTE: não vinculou D2 como subtarefa de D1'; end if;

  begin
    update public.tasks set parent_id = '00000000-0000-0000-0000-0000000000e1' where id = '00000000-0000-0000-0000-0000000000d3';
    raise exception 'OUTRO PROJETO: a gravação deveria ter sido recusada';
  exception when raise_exception then
    if sqlerrm <> 'A tarefa-mãe precisa ser do mesmo projeto.' then
      raise exception 'OUTRO PROJETO: mensagem inesperada: %', sqlerrm;
    end if;
  end;
  begin
    update public.tasks set parent_id = '00000000-0000-0000-0000-0000000000d2' where id = '00000000-0000-0000-0000-0000000000d3';
    raise exception 'DOIS NÍVEIS: a gravação deveria ter sido recusada';
  exception when raise_exception then
    if sqlerrm <> 'Uma subtarefa não pode ter subtarefas.' then
      raise exception 'DOIS NÍVEIS: mensagem inesperada: %', sqlerrm;
    end if;
  end;
  begin
    update public.tasks set parent_id = '00000000-0000-0000-0000-0000000000d3' where id = '00000000-0000-0000-0000-0000000000d1';
    raise exception 'MÃE VIRANDO FILHA: a gravação deveria ter sido recusada';
  exception when raise_exception then
    if sqlerrm <> 'Uma tarefa com subtarefas não pode virar subtarefa.' then
      raise exception 'MÃE VIRANDO FILHA: mensagem inesperada: %', sqlerrm;
    end if;
  end;
  begin
    update public.tasks set parent_id = '00000000-0000-0000-0000-0000000000d3' where id = '00000000-0000-0000-0000-0000000000d3';
    raise exception 'ELA MESMA: a gravação deveria ter sido recusada';
  exception when raise_exception then
    if sqlerrm <> 'A tarefa não pode ser subtarefa dela mesma.' then
      raise exception 'ELA MESMA: mensagem inesperada: %', sqlerrm;
    end if;
  end;
  begin
    insert into public.tasks (project_id, title, parent_id) values ('00000000-0000-0000-0000-0000000000b1', 'Neta', '00000000-0000-0000-0000-0000000000d2');
    raise exception 'INSERT EM DOIS NÍVEIS: a gravação deveria ter sido recusada';
  exception when raise_exception then
    if sqlerrm <> 'Uma subtarefa não pode ter subtarefas.' then
      raise exception 'INSERT EM DOIS NÍVEIS: mensagem inesperada: %', sqlerrm;
    end if;
  end;
end $$;
reset role;

-- ---------------------------------------------------------------------------
-- consultor: cria subtarefa e vincula a própria tarefa; não vincula a tarefa de outra pessoa
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a3","role":"authenticated"}', true);
set local role authenticated;
do $$
declare n int;
begin
  insert into public.tasks (id, project_id, title, parent_id, assignee_id) values
    ('00000000-0000-0000-0000-0000000000d6', '00000000-0000-0000-0000-0000000000b1', 'Subtarefa nova',
     '00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000a3');

  update public.tasks set parent_id = '00000000-0000-0000-0000-0000000000d1'
  where id = '00000000-0000-0000-0000-0000000000d5';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'CONSULTOR: não vinculou a própria tarefa D5'; end if;

  update public.tasks set parent_id = '00000000-0000-0000-0000-0000000000d1'
  where id = '00000000-0000-0000-0000-0000000000d4';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'CONSULTOR: vinculou a tarefa D4, de outra pessoa'; end if;
end $$;
reset role;

-- ---------------------------------------------------------------------------
-- admin: não move para outro projeto a tarefa que tem subtarefas
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
set local role authenticated;
do $$ begin
  begin
    update public.tasks set project_id = '00000000-0000-0000-0000-0000000000b2' where id = '00000000-0000-0000-0000-0000000000d1';
    raise exception 'ADMIN MOVE MÃE: a gravação deveria ter sido recusada';
  exception when raise_exception then
    if sqlerrm <> 'Desvincule as subtarefas antes de mover a tarefa para outro projeto.' then
      raise exception 'ADMIN MOVE MÃE: mensagem inesperada: %', sqlerrm;
    end if;
  end;
end $$;
reset role;

-- ---------------------------------------------------------------------------
-- excluir a mãe mantém as subtarefas, sem mãe
-- ---------------------------------------------------------------------------
do $$ begin
  if (select count(*) from public.tasks where parent_id = '00000000-0000-0000-0000-0000000000d1') <> 3 then
    raise exception 'D1 deveria ter 3 subtarefas (D2, D5 e a nova)';
  end if;
  if (select parent_id from public.tasks where id = '00000000-0000-0000-0000-0000000000d4') is not null then
    raise exception 'D4 não deveria ter mãe';
  end if;

  delete from public.tasks where id = '00000000-0000-0000-0000-0000000000d1';

  if exists (select 1 from public.tasks where id in ('00000000-0000-0000-0000-0000000000d2',
      '00000000-0000-0000-0000-0000000000d5', '00000000-0000-0000-0000-0000000000d6') and parent_id is not null) then
    raise exception 'EXCLUSÃO: as subtarefas ficaram com a mãe excluída';
  end if;
  if (select count(*) from public.tasks where id in ('00000000-0000-0000-0000-0000000000d2',
      '00000000-0000-0000-0000-0000000000d5', '00000000-0000-0000-0000-0000000000d6')) <> 3 then
    raise exception 'EXCLUSÃO: subtarefas sumiram junto com a mãe';
  end if;
end $$;

rollback;
