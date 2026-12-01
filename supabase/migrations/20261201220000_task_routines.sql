-- Atividades recorrentes (P29, fatia a): rotinas do projeto que geram a tarefa de cada período.
-- Decisões de Iago (01/12/2026): a tarefa nasce `lead_days` dias antes do prazo, já com o prazo;
-- frequências de semanal a anual (mensal e acima pelo dia do mês ou "último dia do mês");
-- prazo no sábado ou domingo antecipa para sexta (feriados fora); cadastra quem cria tarefa no projeto.

create type public.routine_frequency as enum
  ('weekly', 'biweekly', 'monthly', 'bimonthly', 'quarterly', 'semiannual', 'yearly');

-- Checklist modelo: lista de até 30 textos de 1 a 500 caracteres.
create function public.routine_checklist_ok(v jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select jsonb_typeof(v) = 'array'
    and jsonb_array_length(v) <= 30
    and not exists (
      select 1 from jsonb_array_elements(v) e
      where jsonb_typeof(e) <> 'string' or length(trim(e #>> '{}')) not between 1 and 500)
$$;

-- ---------------------------------------------------------------------------
-- task_routines
-- ---------------------------------------------------------------------------
create table public.task_routines (
  id                uuid primary key default gen_random_uuid(),
  project_id        uuid not null references public.projects (id) on delete cascade,
  title             text not null check (length(trim(title)) between 1 and 200),
  description       text,
  category_id       uuid references public.categories (id) on delete set null,
  assignee_id       uuid references public.profiles (id) on delete set null,
  client_owner      text check (client_owner is null or length(client_owner) <= 200),
  checklist         jsonb not null default '[]'::jsonb check (public.routine_checklist_ok(checklist)),
  frequency         public.routine_frequency not null,
  -- Primeiro prazo: define o dia da semana (semanal/quinzenal) ou o dia do mês e o mês de partida.
  anchor_date       date not null,
  last_day_of_month boolean not null default false,
  lead_days         integer not null default 7 check (lead_days between 0 and 60),
  end_date          date,
  active            boolean not null default true,
  -- Último prazo nominal (antes do ajuste de fim de semana) já gerado. Só a função de geração grava.
  generated_until   date,
  created_by        uuid references public.profiles (id) on delete set null default auth.uid(),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint task_routines_end_check check (end_date is null or end_date >= anchor_date),
  constraint task_routines_last_day_check check (not last_day_of_month or frequency not in ('weekly', 'biweekly'))
);
alter table public.task_routines enable row level security;
create index task_routines_project_idx on public.task_routines (project_id);
create index task_routines_category_idx on public.task_routines (category_id);
create index task_routines_assignee_idx on public.task_routines (assignee_id);
create index task_routines_created_by_idx on public.task_routines (created_by);

create trigger task_routines_set_updated_at
  before update on public.task_routines
  for each row execute function public.set_updated_at();

-- Só equipe interna membro do projeto vê; cria, edita e exclui quem cria tarefa no projeto.
create policy task_routines_select on public.task_routines for select to authenticated
  using (public.is_internal() and public.is_project_member(project_id));
create policy task_routines_insert on public.task_routines for insert to authenticated
  with check (public.is_internal() and public.can_create_in_project(project_id));
create policy task_routines_update on public.task_routines for update to authenticated
  using (public.is_internal() and public.can_create_in_project(project_id))
  with check (public.is_internal() and public.can_create_in_project(project_id));
create policy task_routines_delete on public.task_routines for delete to authenticated
  using (public.is_internal() and public.can_create_in_project(project_id));

-- generated_until, created_by e o projeto não são editáveis pelo usuário.
revoke insert, update on public.task_routines from anon, authenticated;
grant insert (project_id, title, description, category_id, assignee_id, client_owner, checklist,
              frequency, anchor_date, last_day_of_month, lead_days, end_date, active)
  on public.task_routines to authenticated;
grant update (title, description, category_id, assignee_id, client_owner, checklist,
              frequency, anchor_date, last_day_of_month, lead_days, end_date, active)
  on public.task_routines to authenticated;

-- ---------------------------------------------------------------------------
-- Vínculo da tarefa com a rotina. Excluir a rotina mantém as tarefas já criadas.
-- ---------------------------------------------------------------------------
alter table public.tasks
  add column routine_id uuid references public.task_routines (id) on delete set null,
  add column routine_occurrence date,
  add constraint tasks_routine_occurrence_key unique (routine_id, routine_occurrence);

-- ---------------------------------------------------------------------------
-- Calendário da rotina (funções puras; o front espelha em lib/routines.ts)
-- ---------------------------------------------------------------------------
-- Prazo nominal da k-ésima ocorrência (k = 0 é a âncora). Sempre a partir da âncora, sem deriva:
-- 31/01 mensal → 28/02 (ou 29), 31/03, 30/04…
create function public.routine_occurrence(anchor date, freq public.routine_frequency, last_day boolean, k integer)
returns date
language sql
immutable
set search_path = ''
as $$
  select case
    when freq = 'weekly' then anchor + 7 * k
    when freq = 'biweekly' then anchor + 14 * k
    else (
      with m as (
        select k * case freq when 'monthly' then 1 when 'bimonthly' then 2 when 'quarterly' then 3
                             when 'semiannual' then 6 else 12 end as n)
      select case
        when last_day then (date_trunc('month', anchor) + make_interval(months => m.n + 1) - interval '1 day')::date
        else (anchor + make_interval(months => m.n))::date
      end
      from m)
  end
$$;

-- Prazo efetivo: sábado e domingo antecipam para sexta.
create function public.routine_due(d date)
returns date
language sql
immutable
set search_path = ''
as $$
  select case extract(isodow from d) when 6 then d - 1 when 7 then d - 2 else d end
$$;

-- ---------------------------------------------------------------------------
-- Geração das tarefas
-- ---------------------------------------------------------------------------
-- Para cada rotina ativa de projeto não concluído nem cancelado (ou só p_routine), percorre as
-- ocorrências depois de generated_until: pula as de prazo já vencido (criar ou retomar uma rotina
-- não acumula tarefas atrasadas), cria as que já entraram na janela de antecedência e para na
-- primeira futura ou depois de end_date. Idempotente (unique routine_id + routine_occurrence).
-- p_today existe só para a verificação; em produção vale o dia em Brasília.
create function public.generate_routine_tasks(p_routine uuid default null, p_today date default null)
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

-- Ao criar a rotina ou mudar o calendário, a tarefa que já está na janela aparece na hora.
-- Não dispara com a gravação de generated_until (fora da lista de colunas).
create function public.task_routines_generate()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.generate_routine_tasks(new.id);
  return null;
end;
$$;
revoke all on function public.task_routines_generate() from public, anon, authenticated;

create trigger task_routines_generate_insert
  after insert on public.task_routines
  for each row execute function public.task_routines_generate();
create trigger task_routines_generate_update
  after update of frequency, anchor_date, last_day_of_month, lead_days, end_date, active on public.task_routines
  for each row execute function public.task_routines_generate();

-- Todo dia às 07:50 em Brasília (10:50 UTC), antes dos avisos de prazo das 08:00.
select cron.schedule('prisma-routine-tasks', '50 10 * * *', $$select public.generate_routine_tasks()$$);
