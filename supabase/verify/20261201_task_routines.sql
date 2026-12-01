-- Verificação das rotinas (20261201220000_task_routines.sql).
-- SÓ NA STACK LOCAL. Rode depois de `supabase db reset`:
--   psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -v ON_ERROR_STOP=1 -f supabase/verify/20261201_task_routines.sql
-- Tudo roda numa transação com ROLLBACK no fim: nada fica gravado. Qualquer falha aborta com a mensagem do caso.
--
-- Datas em 2030 (bem no futuro): o gatilho de criação roda com o dia real e não gera nada; cada caso
-- chama generate_routine_tasks(rotina, dia) com o dia simulado.
-- Calendário de 2030: 01/01 terça · 02/02 sábado · 03/02 domingo · 10/03 domingo · 10/04 quarta.
--
-- Perfis: a1 admin (gerente de b1 e b2) · a2 consultor membro de b1 · a3 externo membro de b1
--         a4 consultor fora de b1 · a5 consultor inativo.
-- Projetos: b1 em andamento · b2 concluído.

begin;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000a1', 'admin@teste.local', '{"name":"Admin"}'),
  ('00000000-0000-0000-0000-0000000000a2', 'consultor@teste.local', '{"name":"Consultor"}'),
  ('00000000-0000-0000-0000-0000000000a3', 'externo@teste.local', '{"name":"Externo"}'),
  ('00000000-0000-0000-0000-0000000000a4', 'outro@teste.local', '{"name":"Outro"}'),
  ('00000000-0000-0000-0000-0000000000a5', 'inativo@teste.local', '{"name":"Inativo"}');

update public.profiles set active = id <> '00000000-0000-0000-0000-0000000000a5', role = case id
  when '00000000-0000-0000-0000-0000000000a1' then 'admin'
  when '00000000-0000-0000-0000-0000000000a3' then 'externo'
  else 'consultor' end::public.user_role
where id::text like '00000000-0000-0000-0000-0000000000a%';

insert into public.projects (id, name, manager_id, status) values
  ('00000000-0000-0000-0000-0000000000b1', 'Projeto B1', '00000000-0000-0000-0000-0000000000a1', 'em_andamento'),
  ('00000000-0000-0000-0000-0000000000b2', 'Projeto B2', '00000000-0000-0000-0000-0000000000a1', 'concluido');

insert into public.project_members (project_id, user_id, project_role) values
  ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000a2', 'consultor'),
  ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000a3', 'externo');

-- R1 mensal, primeiro prazo 10/03/2030 (domingo → sexta 08/03), 7 dias de antecedência, com checklist.
-- R2 semanal às segundas desde 07/01/2030, 2 dias. R3 no projeto concluído.
-- R4 mensal dia 15 até 15/02/2030, 60 dias. R5 com responsável inativo.
insert into public.task_routines (id, project_id, title, frequency, anchor_date, lead_days, end_date, assignee_id, checklist, created_by) values
  ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-0000000000b1', 'Relatório GLIC', 'monthly', '2030-03-10', 7, null,
   '00000000-0000-0000-0000-0000000000a2', '["Levantar dados", "Enviar à Ecovias"]', '00000000-0000-0000-0000-0000000000a1'),
  ('00000000-0000-0000-0000-0000000000e2', '00000000-0000-0000-0000-0000000000b1', 'Semanal', 'weekly', '2030-01-07', 2, null,
   null, '[]', '00000000-0000-0000-0000-0000000000a1'),
  ('00000000-0000-0000-0000-0000000000e3', '00000000-0000-0000-0000-0000000000b2', 'Concluído', 'monthly', '2030-03-10', 7, null,
   null, '[]', '00000000-0000-0000-0000-0000000000a1'),
  ('00000000-0000-0000-0000-0000000000e4', '00000000-0000-0000-0000-0000000000b1', 'Com término', 'monthly', '2030-01-15', 60, '2030-02-15',
   null, '[]', '00000000-0000-0000-0000-0000000000a1'),
  ('00000000-0000-0000-0000-0000000000e5', '00000000-0000-0000-0000-0000000000b1', 'Inativo', 'monthly', '2030-03-10', 7, null,
   '00000000-0000-0000-0000-0000000000a5', '[]', '00000000-0000-0000-0000-0000000000a1');

do $$
declare
  n integer;
  t record;
begin
  -- Caso 1: calendário (âncora sem deriva, último dia do mês, fim de semana → sexta).
  if public.routine_occurrence('2030-01-31', 'monthly', false, 1) <> '2030-02-28'
     or public.routine_occurrence('2030-01-31', 'monthly', false, 2) <> '2030-03-31'
     or public.routine_occurrence('2030-01-31', 'monthly', false, 3) <> '2030-04-30' then
    raise exception 'CALENDÁRIO: mensal dia 31 errado';
  end if;
  if public.routine_occurrence('2030-02-28', 'monthly', true, 1) <> '2030-03-31'
     or public.routine_occurrence('2030-02-28', 'monthly', true, 2) <> '2030-04-30' then
    raise exception 'CALENDÁRIO: último dia do mês errado';
  end if;
  if public.routine_occurrence('2030-01-15', 'quarterly', false, 2) <> '2030-07-15'
     or public.routine_occurrence('2030-01-15', 'yearly', false, 1) <> '2031-01-15'
     or public.routine_occurrence('2030-01-15', 'semiannual', false, 1) <> '2030-07-15'
     or public.routine_occurrence('2030-01-15', 'bimonthly', false, 1) <> '2030-03-15'
     or public.routine_occurrence('2030-01-07', 'weekly', false, 2) <> '2030-01-21'
     or public.routine_occurrence('2030-01-07', 'biweekly', false, 2) <> '2030-02-04' then
    raise exception 'CALENDÁRIO: frequência errada';
  end if;
  if public.routine_due('2030-02-02') <> '2030-02-01' or public.routine_due('2030-02-03') <> '2030-02-01'
     or public.routine_due('2030-02-04') <> '2030-02-04' then
    raise exception 'CALENDÁRIO: ajuste de fim de semana errado';
  end if;

  -- Caso 2: o gatilho de criação (dia real) não gerou nada para prazos em 2030.
  if exists (select 1 from public.tasks where routine_id is not null) then
    raise exception 'GATILHO: gerou tarefa fora da janela';
  end if;

  -- Caso 3: janela de antecedência. Prazo 08/03 (sexta) com 7 dias: nada em 28/02, uma em 01/03.
  n := public.generate_routine_tasks('00000000-0000-0000-0000-0000000000e1', '2030-02-28');
  if n <> 0 then raise exception 'JANELA: criou % antes da antecedência', n; end if;
  n := public.generate_routine_tasks('00000000-0000-0000-0000-0000000000e1', '2030-03-01');
  if n <> 1 then raise exception 'JANELA: esperava 1 tarefa em 01/03, veio %', n; end if;
  select * into t from public.tasks where routine_id = '00000000-0000-0000-0000-0000000000e1';
  if t.title <> 'Relatório GLIC – 08/03/2030' or t.due_date <> '2030-03-08' or t.routine_occurrence <> '2030-03-10'
     or t.status <> 'todo' or t.assignee_id is distinct from '00000000-0000-0000-0000-0000000000a2'
     or t.created_by is distinct from '00000000-0000-0000-0000-0000000000a1' then
    raise exception 'TAREFA: campos errados (%, %, %)', t.title, t.due_date, t.assignee_id;
  end if;
  if (select count(*) from public.checklist_items where task_id = t.id) <> 2 then
    raise exception 'TAREFA: checklist não copiado';
  end if;
  if not exists (select 1 from public.notifications where entity_id = t.id and type = 'task_assigned'
                 and user_id = '00000000-0000-0000-0000-0000000000a2') then
    raise exception 'TAREFA: responsável não foi notificado';
  end if;

  -- Caso 4: idempotência e período seguinte (10/04, quarta, nasce em 03/04).
  n := public.generate_routine_tasks('00000000-0000-0000-0000-0000000000e1', '2030-03-01');
  if n <> 0 then raise exception 'IDEMPOTÊNCIA: repetiu % tarefa(s)', n; end if;
  n := public.generate_routine_tasks('00000000-0000-0000-0000-0000000000e1', '2030-04-03');
  if n <> 1 or not exists (select 1 from public.tasks where routine_id = '00000000-0000-0000-0000-0000000000e1' and due_date = '2030-04-10') then
    raise exception 'PERÍODO: tarefa de abril não criada (n = %)', n;
  end if;

  -- Caso 5: âncora no passado não acumula atrasadas; a próxima segunda (04/03) nasce em 02/03.
  n := public.generate_routine_tasks('00000000-0000-0000-0000-0000000000e2', '2030-03-01');
  if n <> 0 then raise exception 'PASSADO: criou % tarefa(s) atrasada(s)', n; end if;
  if (select generated_until from public.task_routines where id = '00000000-0000-0000-0000-0000000000e2') <> '2030-02-25' then
    raise exception 'PASSADO: generated_until não avançou';
  end if;
  n := public.generate_routine_tasks('00000000-0000-0000-0000-0000000000e2', '2030-03-02');
  if n <> 1 then raise exception 'PASSADO: esperava a tarefa de 04/03, veio %', n; end if;

  -- Caso 6: projeto concluído e rotina pausada não geram.
  n := public.generate_routine_tasks('00000000-0000-0000-0000-0000000000e3', '2030-03-05');
  if n <> 0 then raise exception 'CONCLUÍDO: gerou % tarefa(s)', n; end if;
  update public.task_routines set active = false where id = '00000000-0000-0000-0000-0000000000e1';
  n := public.generate_routine_tasks('00000000-0000-0000-0000-0000000000e1', '2030-05-06');
  if n <> 0 then raise exception 'PAUSADA: gerou % tarefa(s)', n; end if;

  -- Caso 7: término. 15/01 e 15/02 entram na janela de 60 dias; 15/03 passa do término.
  n := public.generate_routine_tasks('00000000-0000-0000-0000-0000000000e4', '2030-01-01');
  if n <> 2 then raise exception 'TÉRMINO: esperava 2 tarefas, veio %', n; end if;

  -- Caso 8: responsável inativo → tarefa sem responsável.
  n := public.generate_routine_tasks('00000000-0000-0000-0000-0000000000e5', '2030-03-04');
  if n <> 1 or exists (select 1 from public.tasks where routine_id = '00000000-0000-0000-0000-0000000000e5' and assignee_id is not null) then
    raise exception 'INATIVO: tarefa atribuída a perfil inativo';
  end if;

  -- Caso 9: excluir a rotina mantém as tarefas já criadas.
  delete from public.task_routines where id = '00000000-0000-0000-0000-0000000000e4';
  if (select count(*) from public.tasks where routine_occurrence in ('2030-01-15', '2030-02-15') and routine_id is null) <> 2 then
    raise exception 'EXCLUSÃO: tarefas da rotina excluída sumiram';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- RLS: consultor membro cria e vê; não grava generated_until.
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated"}', true);
set local role authenticated;
do $$
declare n int;
begin
  insert into public.task_routines (project_id, title, frequency, anchor_date)
  values ('00000000-0000-0000-0000-0000000000b1', 'Do consultor', 'weekly', '2030-06-03');
  select count(*) into n from public.task_routines where project_id = '00000000-0000-0000-0000-0000000000b1';
  if n <> 4 then raise exception 'CONSULTOR: esperava ver 4 rotinas de B1 (e1, e2, e5 e a nova), viu %', n; end if;
  begin
    update public.task_routines set generated_until = '2030-01-01' where title = 'Do consultor';
    raise exception 'CONSULTOR: gravou generated_until';
  exception when insufficient_privilege then null;
  end;
end;
$$;
reset role;

-- Externo membro: não vê nem cria.
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a3","role":"authenticated"}', true);
set local role authenticated;
do $$
begin
  if exists (select 1 from public.task_routines) then raise exception 'EXTERNO: viu rotinas'; end if;
  begin
    insert into public.task_routines (project_id, title, frequency, anchor_date)
    values ('00000000-0000-0000-0000-0000000000b1', 'Do externo', 'weekly', '2030-06-03');
    raise exception 'EXTERNO: criou rotina';
  exception when insufficient_privilege then null;
  end;
end;
$$;
reset role;

-- Consultor fora do projeto: não vê nem cria.
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a4","role":"authenticated"}', true);
set local role authenticated;
do $$
begin
  if exists (select 1 from public.task_routines) then raise exception 'NÃO MEMBRO: viu rotinas'; end if;
  begin
    insert into public.task_routines (project_id, title, frequency, anchor_date)
    values ('00000000-0000-0000-0000-0000000000b1', 'De fora', 'weekly', '2030-06-03');
    raise exception 'NÃO MEMBRO: criou rotina';
  exception when insufficient_privilege then null;
  end;
end;
$$;
reset role;

-- Usuário comum não executa a geração.
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated"}', true);
set local role authenticated;
do $$
begin
  perform public.generate_routine_tasks();
  raise exception 'GERAÇÃO: usuário comum executou generate_routine_tasks';
exception when insufficient_privilege then null;
end;
$$;
reset role;

rollback;
