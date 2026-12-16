-- P62a (16/12/2026, pedido de Iago): subtarefas. Uma tarefa pode ter uma tarefa-mãe (parent_id), que aparece
-- com as subtarefas dentro dela no Quadro e na Lista.
--
-- Regras (decisões de 16/12/2026):
-- * um nível só: subtarefa não tem subtarefa;
-- * mãe e subtarefa no mesmo projeto;
-- * excluir a mãe mantém as subtarefas, que viram tarefas comuns (on delete set null). Excluir junto é escolha
--   de quem exclui, feita no front (apaga as subtarefas antes da mãe);
-- * a subtarefa é uma tarefa completa: status, responsável, prazos, avisos e indicadores como qualquer outra;
-- * a mãe não muda de status sozinha.
-- A RLS não muda: criar uma subtarefa segue tasks_insert (task.create); vincular e desvincular seguem
-- tasks_update (can_edit_task da subtarefa).

alter table public.tasks add column parent_id uuid references public.tasks (id) on delete set null;

-- Cobre a FK (subtarefas da mãe e o set null da exclusão).
create index tasks_parent_idx on public.tasks (parent_id);

comment on column public.tasks.parent_id is
  'Tarefa-mãe (subtarefas, P62). Um nível só e no mesmo projeto (gatilho tasks_parent_check). Excluir a mãe deixa nulo.';

-- Gatilho das regras de vínculo. security definer: lê a mãe e as filhas mesmo quando a RLS as esconde de quem
-- grava (o vínculo vale para o projeto, não para o que cada pessoa enxerga). Erros com P0001: o 23514 já é
-- traduzido pelo front como "prazo anterior ao início".
-- O nome tasks_parent_check o faz rodar depois de tasks_lock_project (gatilhos BEFORE seguem a ordem alfabética):
-- quem não pode trocar a tarefa de projeto recebe primeiro a mensagem da trava.
create function public.tasks_check_parent()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  parent public.tasks;
begin
  if new.parent_id is not null then
    if new.parent_id = new.id then
      raise exception 'A tarefa não pode ser subtarefa dela mesma.' using errcode = 'P0001';
    end if;
    -- for share: duas gravações cruzadas (A vira filha de B enquanto B vira filha de A) não passam juntas.
    select * into parent from public.tasks where id = new.parent_id for share;
    if not found or parent.project_id is distinct from new.project_id then
      raise exception 'A tarefa-mãe precisa ser do mesmo projeto.' using errcode = 'P0001';
    end if;
    if parent.parent_id is not null then
      raise exception 'Uma subtarefa não pode ter subtarefas.' using errcode = 'P0001';
    end if;
    if tg_op = 'UPDATE' and exists (select 1 from public.tasks c where c.parent_id = new.id) then
      raise exception 'Uma tarefa com subtarefas não pode virar subtarefa.' using errcode = 'P0001';
    end if;
  end if;
  if tg_op = 'UPDATE' and new.project_id is distinct from old.project_id
     and exists (select 1 from public.tasks c where c.parent_id = new.id) then
    raise exception 'Desvincule as subtarefas antes de mover a tarefa para outro projeto.' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

revoke execute on function public.tasks_check_parent() from public, anon, authenticated;

create trigger tasks_parent_check
  before insert or update of parent_id, project_id on public.tasks
  for each row execute function public.tasks_check_parent();
