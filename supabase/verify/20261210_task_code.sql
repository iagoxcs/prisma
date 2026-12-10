-- Verificação do código sequencial da tarefa (20261210130000_task_code.sql).
-- SÓ NA STACK LOCAL. Rode depois de `supabase db reset`:
--   psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -v ON_ERROR_STOP=1 -f supabase/verify/20261210_task_code.sql
-- Tudo roda numa transação com ROLLBACK no fim: nada fica gravado. Qualquer falha aborta com a mensagem do caso.
-- A sequência não volta com o ROLLBACK, então os casos comparam números relativos, nunca absolutos.
--
-- Perfis: a1 admin (gerente de b1).
-- Projetos: b1 em andamento.

begin;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000a1', 'admin@teste.local', '{"name":"Admin"}');

update public.profiles set active = true, role = 'admin'
where id = '00000000-0000-0000-0000-0000000000a1';

insert into public.projects (id, name, manager_id, status) values
  ('00000000-0000-0000-0000-0000000000b1', 'Projeto B1', '00000000-0000-0000-0000-0000000000a1', 'em_andamento');

-- ---------------------------------------------------------------------------
-- Estrutura: identidade "always", obrigatória e única; tarefa pessoal sem código; Documentos com task_code
-- ---------------------------------------------------------------------------
do $$ begin
  if not exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'tasks' and column_name = 'code'
                   and is_nullable = 'NO' and is_identity = 'YES' and identity_generation = 'ALWAYS') then
    raise exception 'ESTRUTURA: tasks.code não é identidade "always" obrigatória';
  end if;
  if not exists (select 1 from pg_constraint where conname = 'tasks_code_key' and contype = 'u') then
    raise exception 'ESTRUTURA: falta o unique tasks_code_key';
  end if;
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'personal_tasks' and column_name = 'code') then
    raise exception 'ESTRUTURA: tarefa pessoal ganhou código';
  end if;
  if not exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'project_documents' and column_name = 'task_code') then
    raise exception 'ESTRUTURA: project_documents sem task_code';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Admin cria tarefas pela RLS: cada uma recebe o próximo número, na ordem do insert
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
set local role authenticated;

insert into public.tasks (id, project_id, title, position) values
  ('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000b1', 'Tarefa D1', 1),
  ('00000000-0000-0000-0000-0000000000d2', '00000000-0000-0000-0000-0000000000b1', 'Tarefa D2', 2),
  ('00000000-0000-0000-0000-0000000000d3', '00000000-0000-0000-0000-0000000000b1', 'Tarefa D3', 3);

do $$
declare
  c1 bigint := (select code from public.tasks where id = '00000000-0000-0000-0000-0000000000d1');
  c2 bigint := (select code from public.tasks where id = '00000000-0000-0000-0000-0000000000d2');
  c3 bigint := (select code from public.tasks where id = '00000000-0000-0000-0000-0000000000d3');
  c4 bigint;
begin
  if c1 is null or c2 <> c1 + 1 or c3 <> c2 + 1 then
    raise exception 'SEQUÊNCIA: códigos fora de ordem no insert (%, %, %)', c1, c2, c3;
  end if;

  insert into public.tasks (id, project_id, title)
  values ('00000000-0000-0000-0000-0000000000d4', '00000000-0000-0000-0000-0000000000b1', 'Tarefa D4')
  returning code into c4;
  if c4 <> c3 + 1 then raise exception 'SEQUÊNCIA: tarefa nova com % depois de %', c4, c3; end if;

  -- Ninguém altera o código.
  begin
    update public.tasks set code = c1 + 1000 where id = '00000000-0000-0000-0000-0000000000d1';
    raise exception 'FIXO: o código da tarefa mudou';
  exception when others then
    if sqlstate <> '428C9' then raise exception 'FIXO: erro inesperado (%: %)', sqlstate, sqlerrm; end if;
  end;

  -- Ninguém escolhe o código.
  begin
    insert into public.tasks (project_id, title, code)
    values ('00000000-0000-0000-0000-0000000000b1', 'Com código', c4 + 1000);
    raise exception 'FIXO: aceitou código escolhido no insert';
  exception when others then
    if sqlstate <> '428C9' then raise exception 'FIXO: erro inesperado no insert (%: %)', sqlstate, sqlerrm; end if;
  end;

  -- Editar a tarefa não mexe no código.
  update public.tasks set title = 'Tarefa D1 editada', status = 'doing' where id = '00000000-0000-0000-0000-0000000000d1';
  if (select code from public.tasks where id = '00000000-0000-0000-0000-0000000000d1') <> c1 then
    raise exception 'FIXO: a edição trocou o código';
  end if;
end $$;
reset role;

-- ---------------------------------------------------------------------------
-- Excluir não libera o número; a tarefa gerada por rotina também recebe código
-- ---------------------------------------------------------------------------
do $$
declare
  c4 bigint := (select code from public.tasks where id = '00000000-0000-0000-0000-0000000000d4');
  c5 bigint;
  cr bigint;
  n integer;
begin
  delete from public.tasks where id = '00000000-0000-0000-0000-0000000000d4';
  insert into public.tasks (project_id, title) values ('00000000-0000-0000-0000-0000000000b1', 'Depois da exclusão')
  returning code into c5;
  if c5 <= c4 then raise exception 'REUSO: código % reaproveitado (excluída tinha %)', c5, c4; end if;

  -- Prazo semanal às segundas desde 07/01/2030, 2 dias de antecedência: nasce em 05/01/2030.
  insert into public.task_routines (id, project_id, title, frequency, anchor_date, lead_days, created_by) values
    ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-0000000000b1', 'Semanal', 'weekly', '2030-01-07', 2,
     '00000000-0000-0000-0000-0000000000a1');
  n := public.generate_routine_tasks('00000000-0000-0000-0000-0000000000e1', '2030-01-05');
  if n <> 1 then raise exception 'ROTINA: esperava 1 tarefa, veio %', n; end if;
  select code into cr from public.tasks where routine_id = '00000000-0000-0000-0000-0000000000e1';
  if cr is null or cr <= c5 then raise exception 'ROTINA: tarefa gerada com código % (anterior %)', cr, c5; end if;

  if (select count(*) from public.tasks) <> (select count(distinct code) from public.tasks) then
    raise exception 'ÚNICO: há códigos repetidos';
  end if;
end $$;

rollback;
