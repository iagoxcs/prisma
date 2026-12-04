-- E6a: arquivar projeto (decisões de 04/12/2026).
-- Qualquer status pode ser arquivado; arquiva e desarquiva quem edita o projeto (policy projects_update).
-- Arquivado é só leitura até desarquivar: o próprio projeto e tudo que pertence a ele recusam escrita, também
-- para service_role e funções security definer. Avisos, rotinas e indicadores ignoram arquivados.
-- Inclui personal_tasks.concluded_at, para o Concluído de Minhas Tarefas ordenar pela conclusão (P35).

alter table public.projects
  add column archived_at timestamptz,
  add column archived_by uuid references public.profiles (id) on delete set null;

-- ---------------------------------------------------------------------------
-- Projeto: quem arquiva e quando vêm do banco; arquivado só aceita o desarquivamento.
-- ---------------------------------------------------------------------------
create function public.projects_archive_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.archived_at is null then
    if new.archived_at is not null then
      new.archived_at = now();
      new.archived_by = auth.uid();
    else
      new.archived_by = null;
    end if;
    return new;
  end if;
  -- Já arquivado: só passa o update que desarquiva e não muda mais nada.
  if new.archived_at is not null
     or (to_jsonb(new) - 'archived_at' - 'archived_by' - 'updated_at')
        is distinct from (to_jsonb(old) - 'archived_at' - 'archived_by' - 'updated_at') then
    raise exception 'Projeto arquivado: desarquive para editar.' using errcode = '42501';
  end if;
  new.archived_by = null;
  return new;
end;
$$;
revoke all on function public.projects_archive_guard() from public, anon, authenticated;

create trigger projects_archive_guard
  before update on public.projects
  for each row execute function public.projects_archive_guard();

-- ---------------------------------------------------------------------------
-- Tabelas do projeto: recusam insert, update e delete enquanto o projeto estiver arquivado.
-- TG_ARGV[0] = 'project' (coluna project_id) ou 'task' (coluna task_id → tasks.project_id).
-- Na exclusão em cascata do projeto o pai já saiu da tabela, a busca não o encontra e a exclusão passa.
-- ---------------------------------------------------------------------------
create function public.project_is_archived(pid uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select p.archived_at is not null from public.projects p where p.id = pid), false)
$$;
revoke all on function public.project_is_archived(uuid) from public, anon, authenticated;

create function public.block_archived_project_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  rows jsonb[] := array[]::jsonb[];
  r jsonb;
  pid uuid;
begin
  if tg_op <> 'INSERT' then rows := rows || to_jsonb(old); end if;
  if tg_op <> 'DELETE' then rows := rows || to_jsonb(new); end if;
  foreach r in array rows loop
    if tg_argv[0] = 'task' then
      select t.project_id into pid from public.tasks t where t.id = (r ->> 'task_id')::uuid;
    else
      pid := (r ->> 'project_id')::uuid;
    end if;
    if pid is not null and public.project_is_archived(pid) then
      raise exception 'Projeto arquivado: desarquive para editar.' using errcode = '42501';
    end if;
  end loop;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
revoke all on function public.block_archived_project_write() from public, anon, authenticated;

create trigger archived_project_lock before insert or update or delete on public.categories
  for each row execute function public.block_archived_project_write('project');
create trigger archived_project_lock before insert or update or delete on public.tasks
  for each row execute function public.block_archived_project_write('project');
create trigger archived_project_lock before insert or update or delete on public.task_routines
  for each row execute function public.block_archived_project_write('project');
create trigger archived_project_lock before insert or update or delete on public.project_members
  for each row execute function public.block_archived_project_write('project');
create trigger archived_project_lock before insert or update or delete on public.project_context_entries
  for each row execute function public.block_archived_project_write('project');
create trigger archived_project_lock before insert or update or delete on public.project_updates
  for each row execute function public.block_archived_project_write('project');
create trigger archived_project_lock before insert or update or delete on public.reports
  for each row execute function public.block_archived_project_write('project');
create trigger archived_project_lock before insert or update or delete on public.comments
  for each row execute function public.block_archived_project_write('task');
create trigger archived_project_lock before insert or update or delete on public.checklist_items
  for each row execute function public.block_archived_project_write('task');
create trigger archived_project_lock before insert or update or delete on public.task_attachments
  for each row execute function public.block_archived_project_write('task');
create trigger archived_project_lock before insert or update or delete on public.task_shares
  for each row execute function public.block_archived_project_write('task');

-- ---------------------------------------------------------------------------
-- Avisos e rotinas: arquivado fica de fora (sem o filtro, o bloqueio acima derrubaria o cron).
-- Cada função repete a versão vigente e só acrescenta o filtro.
-- ---------------------------------------------------------------------------

-- Alertas de prazo (versão de 20261119230100_task_cancelled_excluded.sql).
create or replace function public.generate_deadline_notifications()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  today date := (now() at time zone 'America/Sao_Paulo')::date;
  warn_days integer := coalesce((select (value #>> '{}')::integer from public.app_settings where key = 'deadline_warning_days'), 1);
  want_soon boolean := coalesce((select (value #>> '{}')::boolean from public.app_settings where key = 'notify_due_soon'), true);
  want_overdue boolean := coalesce((select (value #>> '{}')::boolean from public.app_settings where key = 'notify_overdue'), true);
  n integer := 0;
  c integer;
begin
  if want_soon then
    insert into public.notifications (user_id, type, entity_id, project_id, message)
    select t.assignee_id, 'due_soon', t.id, t.project_id,
           'Prazo próximo (' || to_char(t.due_date, 'DD/MM') || '): ' || t.title
    from public.tasks t
    join public.profiles u on u.id = t.assignee_id and u.active
    join public.projects p on p.id = t.project_id and p.archived_at is null
    where t.status not in ('done', 'cancelled') and t.due_date between today and today + warn_days
      and not exists (
        select 1 from public.notifications x
        where x.user_id = t.assignee_id and x.entity_id = t.id and x.type = 'due_soon'
          and x.message like '%(' || to_char(t.due_date, 'DD/MM') || ')%');
    get diagnostics c = row_count; n := n + c;
  end if;

  if want_overdue then
    insert into public.notifications (user_id, type, entity_id, project_id, message)
    select t.assignee_id, 'overdue', t.id, t.project_id,
           'Prazo vencido (' || to_char(t.due_date, 'DD/MM') || '): ' || t.title
    from public.tasks t
    join public.profiles u on u.id = t.assignee_id and u.active
    join public.projects p on p.id = t.project_id and p.archived_at is null
    where t.status not in ('done', 'cancelled') and t.due_date < today
      and not exists (
        select 1 from public.notifications x
        where x.user_id = t.assignee_id and x.entity_id = t.id and x.type = 'overdue'
          and x.message like '%(' || to_char(t.due_date, 'DD/MM') || ')%');
    get diagnostics c = row_count; n := n + c;
  end if;
  return n;
end;
$$;

-- Lembrete de tarefas sem prazo (versão de 20261119230100_task_cancelled_excluded.sql).
create or replace function public.generate_missing_due_date_notifications()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  n integer;
begin
  if not coalesce((select (value #>> '{}')::boolean from public.app_settings
                   where key = 'notify_missing_due_date'), true) then
    return 0;
  end if;

  insert into public.notifications (user_id, type, entity_type, entity_id, project_id, message)
  select p.manager_id, 'missing_due_date', 'project', p.id, p.id,
         c.n || ' tarefa(s) sem prazo em ' || p.name
  from public.projects p
  join public.profiles u on u.id = p.manager_id and u.active
  cross join lateral (
    select count(*) as n from public.tasks t
    where t.project_id = p.id and t.status not in ('done', 'cancelled') and t.due_date is null) c
  where p.status in ('planejamento', 'em_andamento', 'pausado') and p.archived_at is null and c.n > 0;
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke all on function public.generate_missing_due_date_notifications() from public, anon, authenticated;

-- Rotinas (versão de 20261201220000_task_routines.sql).
create or replace function public.generate_routine_tasks(p_routine uuid default null, p_today date default null)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  today date := coalesce(p_today, (now() at time zone 'America/Sao_Paulo')::date);
  r record;
  nominal date;
  due date;
  last_nominal date;
  new_id uuid;
  pos double precision;
  n integer := 0;
begin
  for r in
    select tr.*, case when u.active then tr.assignee_id end as live_assignee
    from public.task_routines tr
    join public.projects p on p.id = tr.project_id
    left join public.profiles u on u.id = tr.assignee_id
    where tr.active
      and p.status not in ('concluido', 'cancelado')
      and p.archived_at is null
      and (p_routine is null or tr.id = p_routine)
  loop
    last_nominal := r.generated_until;
    -- Semanal: até ~38 anos de ocorrências; o laço termina bem antes, na primeira futura.
    for k in 0..2000 loop
      nominal := public.routine_occurrence(r.anchor_date, r.frequency, r.last_day_of_month, k);
      continue when r.generated_until is not null and nominal <= r.generated_until;
      exit when r.end_date is not null and nominal > r.end_date;
      due := public.routine_due(nominal);
      exit when due - r.lead_days > today;
      -- Prazo já vencido: não cria, mas conta como percorrida para não ser revista todo dia.
      last_nominal := nominal;
      continue when due < today;

      select coalesce(max(t.position), 0) + 1 into pos
      from public.tasks t where t.project_id = r.project_id and t.status = 'todo';

      insert into public.tasks (project_id, category_id, title, description, status, assignee_id, client_owner,
                                due_date, position, created_by, routine_id, routine_occurrence)
      values (r.project_id, r.category_id, left(trim(r.title), 200) || ' – ' || to_char(due, 'DD/MM/YYYY'),
              r.description, 'todo', r.live_assignee, r.client_owner, due, pos, r.created_by, r.id, nominal)
      on conflict (routine_id, routine_occurrence) do nothing
      returning id into new_id;

      if new_id is not null then
        insert into public.checklist_items (task_id, text, position)
        select new_id, trim(e.value), e.ord::integer
        from jsonb_array_elements_text(r.checklist) with ordinality as e(value, ord);
        n := n + 1;
        new_id := null;
      end if;
    end loop;

    if last_nominal is distinct from r.generated_until then
      update public.task_routines set generated_until = last_nominal where id = r.id;
    end if;
  end loop;
  return n;
end;
$$;
revoke all on function public.generate_routine_tasks(uuid, date) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Indicadores e Documentos: sem projeto arquivado. Mesmas colunas da versão vigente; security_invoker e grants
-- se mantêm no create or replace. Quem vê a tarefa é membro do projeto, então enxerga o projeto (projects_select).
-- ---------------------------------------------------------------------------

-- Versão de 20261119230100_task_cancelled_excluded.sql.
create or replace view public.project_progress
with (security_invoker = true)
as
select
  p.id                                                          as project_id,
  count(t.id) filter (where t.status <> 'cancelled')            as total,
  count(*) filter (where t.status = 'done')                     as done,
  count(*) filter (where t.status not in ('done', 'cancelled')) as open,
  count(*) filter (
    where t.status not in ('done', 'cancelled')
      and t.due_date < (now() at time zone 'America/Sao_Paulo')::date
  )                                                             as overdue,
  round(100.0 * count(*) filter (where t.status = 'done')
        / nullif(count(t.id) filter (where t.status <> 'cancelled'), 0), 1) as completion_pct
from public.projects p
left join public.tasks t on t.project_id = p.id
where (select public.is_internal())
  and p.archived_at is null
group by p.id;

-- Versão de 20261020203101_project_indicators_views.sql.
create or replace view public.task_throughput_weekly
with (security_invoker = true)
as
select
  t.project_id,
  date_trunc('week', t.concluded_at at time zone 'America/Sao_Paulo')::date as week_start,
  count(*)                                                                  as done_count
from public.tasks t
where (select public.is_internal())
  and t.status = 'done'
  and t.concluded_at is not null
  and exists (select 1 from public.projects p where p.id = t.project_id and p.archived_at is null)
group by t.project_id, date_trunc('week', t.concluded_at at time zone 'America/Sao_Paulo')::date;

-- Versão de 20261020203101_project_indicators_views.sql.
create or replace view public.task_lead_time
with (security_invoker = true)
as
select
  t.project_id,
  t.category_id,
  count(*) as tasks_done,
  round(avg(extract(epoch from (t.concluded_at - t.created_at)) / 86400)::numeric, 1) as avg_days
from public.tasks t
where (select public.is_internal())
  and t.status = 'done'
  and t.concluded_at is not null
  and exists (select 1 from public.projects p where p.id = t.project_id and p.archived_at is null)
group by t.project_id, t.category_id;

-- Versão de 20261020203101_project_indicators_views.sql.
create or replace view public.deadline_adherence
with (security_invoker = true)
as
select
  t.project_id,
  t.assignee_id,
  count(*) as done_total,
  count(*) filter (
    where (t.concluded_at at time zone 'America/Sao_Paulo')::date <= t.due_date
  )        as done_on_time
from public.tasks t
where (select public.is_internal())
  and t.status = 'done'
  and t.concluded_at is not null
  and t.due_date is not null
  and exists (select 1 from public.projects p where p.id = t.project_id and p.archived_at is null)
group by t.project_id, t.assignee_id;

-- Versão de 20261119230100_task_cancelled_excluded.sql.
create or replace view public.workload_by_assignee
with (security_invoker = true)
as
select
  t.assignee_id,
  t.project_id,
  count(*) as open_count,
  count(*) filter (where t.due_date < (now() at time zone 'America/Sao_Paulo')::date) as overdue_count
from public.tasks t
where (select public.is_internal())
  and t.status not in ('done', 'cancelled')
  and exists (select 1 from public.projects p where p.id = t.project_id and p.archived_at is null)
group by t.assignee_id, t.project_id;

-- Versão de 20261119230100_task_cancelled_excluded.sql.
create or replace view public.scope_distribution
with (security_invoker = true)
as
select
  t.project_id,
  t.category_id,
  t.status,
  count(*) as task_count
from public.tasks t
where (select public.is_internal())
  and t.status <> 'cancelled'
  and exists (select 1 from public.projects p where p.id = t.project_id and p.archived_at is null)
group by t.project_id, t.category_id, t.status;

-- Versão de 20261119230100_task_cancelled_excluded.sql.
create or replace view public.task_indicator_facts
with (security_invoker = true)
as
select
  t.id                                                        as task_id,
  t.project_id,
  t.category_id,
  t.assignee_id,
  t.status,
  t.due_date,
  case when t.status = 'done'
    then (t.concluded_at at time zone 'America/Sao_Paulo')::date
  end                                                         as concluded_on,
  coalesce(t.status <> 'done'
    and t.due_date < (now() at time zone 'America/Sao_Paulo')::date, false) as is_overdue,
  case when t.status = 'done' and t.concluded_at is not null and t.due_date is not null
    then (t.concluded_at at time zone 'America/Sao_Paulo')::date <= t.due_date
  end                                                         as on_time,
  case when t.status = 'done' and t.concluded_at is not null
    then round((extract(epoch from (t.concluded_at - t.created_at)) / 86400)::numeric, 2)
  end                                                         as lead_days
from public.tasks t
where (select public.is_internal())
  and t.status <> 'cancelled'
  and exists (select 1 from public.projects p where p.id = t.project_id and p.archived_at is null);

-- Versão de 20261020123202_document_category.sql.
create or replace view public.project_documents
with (security_invoker = true)
as
select
  a.id,
  a.task_id,
  a.storage_path,
  a.file_name,
  a.size_bytes,
  a.mime_type,
  a.uploaded_by,
  a.created_at,
  a.doc_category,
  t.title       as task_title,
  t.project_id,
  t.category_id,
  p.name        as project_name,
  p.client_id,
  c.name        as client_name,
  cat.name      as category_name,
  u.name        as uploader_name
from public.task_attachments a
join public.tasks t on t.id = a.task_id
join public.projects p on p.id = t.project_id
left join public.clients c on c.id = p.client_id
left join public.categories cat on cat.id = t.category_id
left join public.profiles u on u.id = a.uploaded_by
where p.archived_at is null;

-- ---------------------------------------------------------------------------
-- Minhas Tarefas (P35): data de conclusão, como em tasks. As já concluídas ficam com a última alteração.
-- ---------------------------------------------------------------------------
alter table public.personal_tasks add column concluded_at timestamptz;

alter table public.personal_tasks disable trigger personal_tasks_set_updated_at;
update public.personal_tasks set concluded_at = updated_at where status = 'done';
alter table public.personal_tasks enable trigger personal_tasks_set_updated_at;

create trigger personal_tasks_concluded_at
  before insert or update of status on public.personal_tasks
  for each row execute function public.tasks_set_concluded_at();
