-- P47a (09/12/2026): perfis Diretoria e Gestor; capacidades detalhadas e todas configuráveis.
--
-- 1. Os valores do enum mudam de nome (gerente → diretoria, lider → gestor). As linhas de profiles e
--    role_permissions seguem sozinhas (mesmo OID do rótulo); só os textos fixos em funções precisam mudar.
-- 2. role_permissions passa de 8 para 36 capacidades. As 8 antigas mantêm o valor gravado; as novas nascem
--    com o comportamento anterior (ninguém ganha nem perde acesso neste deploy).
-- 3. Toda regra de acesso passa por role_can(): sai o atalho do admin, saem as travas das colunas
--    Administrador e Externo, e is_admin()/is_internal() deixam de ser usados em policy, view e função.
--    Única trava: o Administrador não perde "Editar perfis e permissões" (sem ela, ninguém reabre a matriz).
--    O "gerente do projeto" (projects.manager_id) também virou capacidade (project.manage_own).

-- ---------------------------------------------------------------------------
-- Perfis
-- ---------------------------------------------------------------------------
alter type public.user_role rename value 'gerente' to 'diretoria';
alter type public.user_role rename value 'lider' to 'gestor';

-- project_role é descritivo (nenhuma regra o lê): 'gerente' segue = gerente do projeto.
-- A trava de projeto arquivado sai só durante a troca de 'lider' (não há linhas em produção).
alter table public.project_members drop constraint project_members_project_role_check;
alter table public.project_members disable trigger archived_project_lock;
update public.project_members set project_role = 'gestor' where project_role = 'lider';
alter table public.project_members enable trigger archived_project_lock;
alter table public.project_members add constraint project_members_project_role_check
  check (project_role in ('gerente', 'diretoria', 'gestor', 'consultor', 'externo'));

-- Sem os nomes antigos (o texto 'gerente' quebraria a função). Fica só por compatibilidade: nada mais a usa.
create or replace function public.is_internal()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(public.current_user_role() <> 'externo', false)
$$;

-- ---------------------------------------------------------------------------
-- role_permissions: catálogo de 36 capacidades
-- ---------------------------------------------------------------------------
alter table public.role_permissions drop constraint role_permissions_permission_check;
alter table public.role_permissions add constraint role_permissions_permission_check check (permission in (
  -- Projetos
  'project.view_all', 'project.create', 'project.manage_own', 'project.manage_all', 'project.delete', 'members.manage',
  -- Tarefas
  'task.view_all', 'task.create', 'task.edit_assigned', 'task.edit_any', 'task.delete', 'task.share',
  'routine.manage', 'scope.manage', 'comments.internal', 'task.moderate',
  -- Acompanhamento do projeto
  'context.view', 'context.edit', 'updates.view', 'updates.create', 'reports.view', 'reports.create', 'activity.view',
  -- Módulos
  'indicators.view', 'documents.view', 'people.view_all', 'knowledge.view', 'knowledge.manage', 'assistant.use',
  -- Clientes
  'clients.view', 'clients.manage', 'clients.delete',
  -- Administração
  'settings.manage', 'users.manage', 'permissions.manage', 'audit.view'
));

-- Padrão das novas = comportamento anterior. Admin: tudo. "Interno" (antes is_internal()): todos menos externo.
-- Rotinas, atualizações e relatórios dependiam de task.create: copiam o valor atual de cada perfil.
insert into public.role_permissions (role, permission, allowed)
select r, p, case
    when r = 'admin' then true
    when p = 'task.edit_assigned' then true
    when p in ('routine.manage', 'updates.create', 'reports.create') then coalesce((
      select x.allowed from public.role_permissions x where x.role = r and x.permission = 'task.create'
    ), false)
    when p in ('project.manage_own', 'task.view_all', 'task.share', 'comments.internal',
               'context.view', 'context.edit', 'updates.view', 'reports.view', 'activity.view',
               'indicators.view', 'documents.view', 'people.view_all', 'knowledge.view', 'assistant.use')
      then r <> 'externo'
    else false
  end
from unnest(enum_range(null::public.user_role)) as r,
     unnest(array[
       'project.view_all', 'project.manage_own', 'project.manage_all', 'project.delete', 'members.manage',
       'task.view_all', 'task.edit_assigned', 'task.share', 'routine.manage', 'comments.internal', 'task.moderate',
       'context.view', 'context.edit', 'updates.view', 'updates.create', 'reports.view', 'reports.create',
       'activity.view', 'indicators.view', 'documents.view', 'people.view_all', 'knowledge.view', 'assistant.use',
       'clients.delete', 'settings.manage', 'users.manage', 'permissions.manage', 'audit.view'
     ]) as p
on conflict (role, permission) do nothing;

-- Sai a trava das colunas Administrador e Externo; fica só a de permissions.manage do Administrador.
create or replace function public.role_permissions_before_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.role = 'admin' and new.permission = 'permissions.manage' and not new.allowed then
    raise exception 'O Administrador sempre pode editar perfis e permissões' using errcode = '42501';
  end if;
  new.updated_by := auth.uid();
  new.updated_at := now();
  return new;
end;
$$;

drop policy role_permissions_update on public.role_permissions;
create policy role_permissions_update on public.role_permissions for update to authenticated
  using ((select public.role_can('permissions.manage')))
  with check ((select public.role_can('permissions.manage')));

-- ---------------------------------------------------------------------------
-- Helpers: só a tabela decide (perfil inativo ou sem perfil: nada)
-- ---------------------------------------------------------------------------
create or replace function public.role_can(perm text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select rp.allowed from public.role_permissions rp
    where rp.role = public.current_user_role() and rp.permission = perm
  ), false)
$$;

-- Mesma pergunta para um perfil qualquer: triggers e funções que não agem em nome do usuário da sessão.
create function public.role_allows(r public.user_role, perm text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select rp.allowed from public.role_permissions rp where rp.role = r and rp.permission = perm
  ), false)
$$;
revoke execute on function public.role_allows(public.user_role, text) from public, anon;
grant execute on function public.role_allows(public.user_role, text) to authenticated;

-- Gestão do projeto: qualquer projeto (manage_all) ou o de que é gerente (manage_own).
create or replace function public.is_project_manager(pid uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.role_can('project.manage_all')
    or (
      public.role_can('project.manage_own')
      and exists (select 1 from public.projects p where p.id = pid and p.manager_id = auth.uid())
    )
$$;

-- Membro: gestão, "ver todos os projetos" ou convite (project_members).
create or replace function public.is_project_member(pid uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_project_manager(pid)
    or (
      public.current_user_role() is not null
      and (
        public.role_can('project.view_all')
        or exists (select 1 from public.project_members m where m.project_id = pid and m.user_id = auth.uid())
      )
    )
$$;

create or replace function public.can_see_task(tid uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.tasks t
    where t.id = tid
      and public.is_project_member(t.project_id)
      and (public.role_can('task.view_all')
           or t.assignee_id = auth.uid()
           or exists (select 1 from public.task_shares s where s.task_id = t.id and s.user_id = auth.uid())))
$$;

create or replace function public.can_edit_task(tid uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.tasks t
    where t.id = tid
      and (
        public.is_project_manager(t.project_id)
        or (public.role_can('task.edit_any') and public.is_project_member(t.project_id))
        or (public.role_can('task.edit_assigned') and t.assignee_id = auth.uid())
      )
  )
$$;

-- Remover comentário ou anexo de outra pessoa.
create function public.can_moderate_task(tid uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.tasks t
    where t.id = tid
      and (
        public.is_project_manager(t.project_id)
        or (public.role_can('task.moderate') and public.is_project_member(t.project_id))
      )
  )
$$;
revoke execute on function public.can_moderate_task(uuid) from public, anon;
grant execute on function public.can_moderate_task(uuid) to authenticated;

-- (can_manage_knowledge já é role_can('knowledge.manage'); can_create_in_project já usa task.create.)

-- ---------------------------------------------------------------------------
-- Funções com regra de perfil
-- ---------------------------------------------------------------------------
create or replace function public.admin_update_profile(target uuid, new_role public.user_role, new_active boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.role_can('users.manage') then
    raise exception 'sem permissão para gerir usuários' using errcode = '42501';
  end if;
  if (new_role <> 'admin' or not new_active)
     and not exists (select 1 from public.profiles where role = 'admin' and active and id <> target) then
    raise exception 'o sistema precisa manter ao menos um administrador ativo' using errcode = 'P0001';
  end if;
  update public.profiles set role = new_role, active = new_active where id = target;
end;
$$;

create or replace function public.admin_update_profile_details(target uuid, new_name text, new_job_title text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.role_can('users.manage') then
    raise exception 'sem permissão para gerir usuários' using errcode = '42501';
  end if;
  if length(trim(coalesce(new_name, ''))) = 0 then
    raise exception 'o nome é obrigatório';
  end if;
  update public.profiles
     set name = trim(new_name), job_title = nullif(trim(coalesce(new_job_title, '')), '')
   where id = target;
end;
$$;

create or replace function public.tasks_lock_project()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.project_id is distinct from old.project_id and not public.role_can('project.manage_all') then
    raise exception 'Não é possível mover a tarefa para outro projeto.'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

-- Comentário interno só notifica quem pode lê-lo.
create or replace function public.notify_comment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare t public.tasks;
begin
  select * into t from public.tasks where id = new.task_id;
  insert into public.notifications (user_id, type, entity_id, project_id, message)
  select distinct u.id, 'comment', t.id, t.project_id, 'Novo comentário em: ' || t.title
  from public.profiles u
  where u.id in (t.assignee_id, t.created_by)
    and u.id is distinct from new.author_id
    and u.active
    and (not new.is_internal or public.role_allows(u.role, 'comments.internal'));
  return new;
end;
$$;

-- Assistente no Discord: quem tem assistant.use.
create or replace function public.profile_by_discord_id(p_discord_id text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select p.id
  from auth.identities i
  join public.profiles p on p.id = i.user_id
  where i.provider = 'discord'
    and i.provider_id = p_discord_id
    and p.active
    and public.role_allows(p.role, 'assistant.use')
  limit 1
$$;

-- ---------------------------------------------------------------------------
-- Policies: cada regra lê a sua capacidade. Capacidade que não depende da linha vai em (select …).
-- ---------------------------------------------------------------------------

-- Projetos
drop policy projects_insert on public.projects;
create policy projects_insert on public.projects for insert to authenticated
  with check (
    (select public.role_can('project.create'))
    and (manager_id = (select auth.uid()) or (select public.role_can('project.manage_all'))));

drop policy projects_update on public.projects;
create policy projects_update on public.projects for update to authenticated
  using (public.is_project_manager(id))
  with check ((select public.role_can('project.manage_all')) or manager_id = (select auth.uid()));

drop policy projects_delete on public.projects;
create policy projects_delete on public.projects for delete to authenticated
  using ((select public.role_can('project.delete')) and public.is_project_member(id));

drop policy project_members_insert on public.project_members;
drop policy project_members_update on public.project_members;
drop policy project_members_delete on public.project_members;
create policy project_members_insert on public.project_members for insert to authenticated
  with check (public.is_project_manager(project_id)
    or ((select public.role_can('members.manage')) and public.is_project_member(project_id)));
create policy project_members_update on public.project_members for update to authenticated
  using (public.is_project_manager(project_id)
    or ((select public.role_can('members.manage')) and public.is_project_member(project_id)))
  with check (public.is_project_manager(project_id)
    or ((select public.role_can('members.manage')) and public.is_project_member(project_id)));
create policy project_members_delete on public.project_members for delete to authenticated
  using (public.is_project_manager(project_id)
    or ((select public.role_can('members.manage')) and public.is_project_member(project_id)));

-- Tarefas: quem só edita as atribuídas mantém a tarefa atribuída a si (avaliado sobre a linha nova).
drop policy tasks_update on public.tasks;
create policy tasks_update on public.tasks for update to authenticated
  using (public.can_edit_task(id))
  with check (
    public.is_project_manager(project_id)
    or ((select public.role_can('task.edit_any')) and public.is_project_member(project_id))
    or ((select public.role_can('task.edit_assigned')) and assignee_id = (select auth.uid())));

drop policy task_shares_insert on public.task_shares;
drop policy task_shares_update on public.task_shares;
drop policy task_shares_delete on public.task_shares;
create policy task_shares_insert on public.task_shares for insert to authenticated
  with check ((select public.role_can('task.share')) and public.can_edit_task(task_id));
create policy task_shares_update on public.task_shares for update to authenticated
  using ((select public.role_can('task.share')) and public.can_edit_task(task_id))
  with check ((select public.role_can('task.share')) and public.can_edit_task(task_id));
create policy task_shares_delete on public.task_shares for delete to authenticated
  using ((select public.role_can('task.share')) and public.can_edit_task(task_id));

drop policy task_routines_select on public.task_routines;
drop policy task_routines_insert on public.task_routines;
drop policy task_routines_update on public.task_routines;
drop policy task_routines_delete on public.task_routines;
create policy task_routines_select on public.task_routines for select to authenticated
  using ((select public.role_can('task.view_all')) and public.is_project_member(project_id));
create policy task_routines_insert on public.task_routines for insert to authenticated
  with check (public.is_project_manager(project_id)
    or ((select public.role_can('routine.manage')) and public.is_project_member(project_id)));
create policy task_routines_update on public.task_routines for update to authenticated
  using (public.is_project_manager(project_id)
    or ((select public.role_can('routine.manage')) and public.is_project_member(project_id)))
  with check (public.is_project_manager(project_id)
    or ((select public.role_can('routine.manage')) and public.is_project_member(project_id)));
create policy task_routines_delete on public.task_routines for delete to authenticated
  using (public.is_project_manager(project_id)
    or ((select public.role_can('routine.manage')) and public.is_project_member(project_id)));

-- Comentários: interno só com comments.internal; o de outra pessoa sai com gestão ou task.moderate.
drop policy comments_select on public.comments;
drop policy comments_insert on public.comments;
drop policy comments_update on public.comments;
drop policy comments_delete on public.comments;
create policy comments_select on public.comments for select to authenticated
  using (public.can_see_task(task_id) and (not is_internal or (select public.role_can('comments.internal'))));
create policy comments_insert on public.comments for insert to authenticated
  with check (
    public.can_see_task(task_id)
    and author_id = (select auth.uid())
    and (not is_internal or (select public.role_can('comments.internal'))));
create policy comments_update on public.comments for update to authenticated
  using (author_id = (select auth.uid()))
  with check (author_id = (select auth.uid()) and (not is_internal or (select public.role_can('comments.internal'))));
create policy comments_delete on public.comments for delete to authenticated
  using (author_id = (select auth.uid()) or public.can_moderate_task(task_id));

drop policy attachments_update on public.task_attachments;
drop policy attachments_delete on public.task_attachments;
create policy attachments_update on public.task_attachments for update to authenticated
  using (uploaded_by = (select auth.uid()) or public.can_moderate_task(task_id))
  with check (uploaded_by = (select auth.uid()) or public.can_moderate_task(task_id));
create policy attachments_delete on public.task_attachments for delete to authenticated
  using (uploaded_by = (select auth.uid()) or public.can_moderate_task(task_id));

-- Acompanhamento do projeto
drop policy project_context_select on public.project_context_entries;
drop policy project_context_insert on public.project_context_entries;
drop policy project_context_update on public.project_context_entries;
drop policy project_context_delete on public.project_context_entries;
create policy project_context_select on public.project_context_entries for select to authenticated
  using ((select public.role_can('context.view')) and public.is_project_member(project_id));
create policy project_context_insert on public.project_context_entries for insert to authenticated
  with check (
    (select public.role_can('context.edit'))
    and public.is_project_member(project_id)
    and created_by = (select auth.uid()));
create policy project_context_update on public.project_context_entries for update to authenticated
  using (public.is_project_member(project_id)
    and ((created_by = (select auth.uid()) and (select public.role_can('context.edit'))) or public.is_project_manager(project_id)))
  with check (public.is_project_member(project_id)
    and ((created_by = (select auth.uid()) and (select public.role_can('context.edit'))) or public.is_project_manager(project_id)));
create policy project_context_delete on public.project_context_entries for delete to authenticated
  using (public.is_project_member(project_id)
    and ((created_by = (select auth.uid()) and (select public.role_can('context.edit'))) or public.is_project_manager(project_id)));

drop policy project_updates_select on public.project_updates;
drop policy project_updates_insert on public.project_updates;
drop policy project_updates_update on public.project_updates;
drop policy project_updates_delete on public.project_updates;
create policy project_updates_select on public.project_updates for select to authenticated
  using ((select public.role_can('updates.view')) and public.is_project_member(project_id));
create policy project_updates_insert on public.project_updates for insert to authenticated
  with check (
    author_id = (select auth.uid())
    and (public.is_project_manager(project_id)
      or ((select public.role_can('updates.create')) and public.is_project_member(project_id))));
create policy project_updates_update on public.project_updates for update to authenticated
  using ((select public.role_can('project.manage_all')))
  with check ((select public.role_can('project.manage_all')));
create policy project_updates_delete on public.project_updates for delete to authenticated
  using ((select public.role_can('project.manage_all')));

-- Relatórios: de projeto (membros) ou de portfólio (project_id nulo: quem vê todos os projetos).
drop policy reports_select on public.reports;
drop policy reports_insert on public.reports;
drop policy reports_delete on public.reports;
create policy reports_select on public.reports for select to authenticated
  using (
    (select public.role_can('reports.view'))
    and ((project_id is not null and public.is_project_member(project_id))
      or (project_id is null and (select public.role_can('project.view_all')))));
create policy reports_insert on public.reports for insert to authenticated
  with check (
    generated_by = (select auth.uid())
    and ((project_id is not null
          and (public.is_project_manager(project_id)
            or ((select public.role_can('reports.create')) and public.is_project_member(project_id))))
      or (project_id is null
          and (select public.role_can('project.view_all'))
          and (select public.role_can('reports.create')))));
create policy reports_delete on public.reports for delete to authenticated
  using ((select public.role_can('project.manage_all')));

drop policy activity_log_select on public.activity_log;
create policy activity_log_select on public.activity_log for select to authenticated
  using (
    (select public.role_can('audit.view'))
    or (project_id is not null and (select public.role_can('activity.view')) and public.is_project_member(project_id)));

-- Pessoas
drop policy profiles_select on public.profiles;
create policy profiles_select on public.profiles for select to authenticated
  using (
    id = (select auth.uid())
    or (select public.role_can('people.view_all'))
    or public.shares_project_with(id));

drop policy avatars_select on storage.objects;
create policy avatars_select on storage.objects for select to authenticated
  using (
    bucket_id = 'avatars'
    and (
      public.avatar_owner_id(name) = (select auth.uid())
      or (select public.role_can('people.view_all'))
      or public.shares_project_with(public.avatar_owner_id(name))
    )
  );

-- Clientes
drop policy clients_select on public.clients;
drop policy clients_insert on public.clients;
drop policy clients_update on public.clients;
drop policy clients_delete on public.clients;
create policy clients_select on public.clients for select to authenticated
  using ((select public.role_can('clients.view')));
create policy clients_insert on public.clients for insert to authenticated
  with check ((select public.role_can('clients.manage')));
create policy clients_update on public.clients for update to authenticated
  using ((select public.role_can('clients.manage')))
  with check ((select public.role_can('clients.manage')));
create policy clients_delete on public.clients for delete to authenticated
  using ((select public.role_can('clients.delete')));

-- Base de conhecimento: publicado para quem consulta; tudo para quem gere.
drop policy knowledge_items_select on public.knowledge_items;
create policy knowledge_items_select on public.knowledge_items for select to authenticated
  using (((select public.role_can('knowledge.view')) and status = 'publicado') or (select public.can_manage_knowledge()));

drop policy knowledge_files_select on public.knowledge_files;
create policy knowledge_files_select on public.knowledge_files for select to authenticated
  using (
    exists (
      select 1 from public.knowledge_items i
      where i.id = item_id
        and (((select public.role_can('knowledge.view')) and i.status = 'publicado') or (select public.can_manage_knowledge()))
    )
  );

drop policy knowledge_storage_select on storage.objects;
create policy knowledge_storage_select on storage.objects for select to authenticated
  using (
    bucket_id = 'knowledge-files'
    and exists (
      select 1 from public.knowledge_items i
      where i.id = public.knowledge_item_id(name)
        and (((select public.role_can('knowledge.view')) and i.status = 'publicado') or (select public.can_manage_knowledge()))
    )
  );

-- Administração
drop policy app_settings_update on public.app_settings;
create policy app_settings_update on public.app_settings for update to authenticated
  using ((select public.role_can('settings.manage')))
  with check ((select public.role_can('settings.manage')));

drop policy ai_actions_log_select on public.ai_actions_log;
create policy ai_actions_log_select on public.ai_actions_log for select to authenticated
  using (user_id = (select auth.uid()) or (select public.role_can('audit.view')));

drop policy ai_usage_daily_select on public.ai_usage_daily;
create policy ai_usage_daily_select on public.ai_usage_daily for select to authenticated
  using ((select public.role_can('audit.view')));

-- ---------------------------------------------------------------------------
-- Indicadores: mesmas views de 20261204160000_project_archive.sql, com indicators.view no lugar de
-- is_internal(). security_invoker e grants se mantêm no create or replace.
-- ---------------------------------------------------------------------------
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
where (select public.role_can('indicators.view'))
  and p.archived_at is null
group by p.id;

create or replace view public.task_throughput_weekly
with (security_invoker = true)
as
select
  t.project_id,
  date_trunc('week', t.concluded_at at time zone 'America/Sao_Paulo')::date as week_start,
  count(*)                                                                  as done_count
from public.tasks t
where (select public.role_can('indicators.view'))
  and t.status = 'done'
  and t.concluded_at is not null
  and exists (select 1 from public.projects p where p.id = t.project_id and p.archived_at is null)
group by t.project_id, date_trunc('week', t.concluded_at at time zone 'America/Sao_Paulo')::date;

create or replace view public.task_lead_time
with (security_invoker = true)
as
select
  t.project_id,
  t.category_id,
  count(*) as tasks_done,
  round(avg(extract(epoch from (t.concluded_at - t.created_at)) / 86400)::numeric, 1) as avg_days
from public.tasks t
where (select public.role_can('indicators.view'))
  and t.status = 'done'
  and t.concluded_at is not null
  and exists (select 1 from public.projects p where p.id = t.project_id and p.archived_at is null)
group by t.project_id, t.category_id;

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
where (select public.role_can('indicators.view'))
  and t.status = 'done'
  and t.concluded_at is not null
  and t.due_date is not null
  and exists (select 1 from public.projects p where p.id = t.project_id and p.archived_at is null)
group by t.project_id, t.assignee_id;

create or replace view public.workload_by_assignee
with (security_invoker = true)
as
select
  t.assignee_id,
  t.project_id,
  count(*) as open_count,
  count(*) filter (where t.due_date < (now() at time zone 'America/Sao_Paulo')::date) as overdue_count
from public.tasks t
where (select public.role_can('indicators.view'))
  and t.status not in ('done', 'cancelled')
  and exists (select 1 from public.projects p where p.id = t.project_id and p.archived_at is null)
group by t.assignee_id, t.project_id;

create or replace view public.scope_distribution
with (security_invoker = true)
as
select
  t.project_id,
  t.category_id,
  t.status,
  count(*) as task_count
from public.tasks t
where (select public.role_can('indicators.view'))
  and t.status <> 'cancelled'
  and exists (select 1 from public.projects p where p.id = t.project_id and p.archived_at is null)
group by t.project_id, t.category_id, t.status;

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
where (select public.role_can('indicators.view'))
  and t.status <> 'cancelled'
  and exists (select 1 from public.projects p where p.id = t.project_id and p.archived_at is null);
