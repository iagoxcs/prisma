-- P51a (10/12/2026, pedido de Iago): alertas de vencimento de contrato.
--
-- O vencimento do contrato é o prazo final do projeto (projects.end_date); não há cadastro de contrato.
-- Aos 90, 60, 45 e 30 dias, quem tem a capacidade nova "alerts.contract_expiry" recebe um aviso no sino
-- (e por e-mail, P51b). De fábrica, só a Diretoria; o Administrador pode se incluir na matriz.
--
-- Faixas pelos dias que faltam: 61–90 → aviso de 90; 46–60 → de 60; 31–45 → de 45; 0–30 → de 30.
-- Cada faixa avisa uma vez por pessoa, projeto e data de vencimento: se o cron falhar num dia, o aviso sai no
-- seguinte; projeto cadastrado já dentro de uma faixa recebe só o aviso dela; mudar o prazo final recomeça os
-- avisos para a data nova. Fora: projeto arquivado, concluído, cancelado, sem prazo ou com prazo vencido.

-- ---------------------------------------------------------------------------
-- role_permissions: 37 capacidades (alerts.contract_expiry no grupo Projetos: vale para todos os projetos)
-- ---------------------------------------------------------------------------
alter table public.role_permissions drop constraint role_permissions_permission_check;
alter table public.role_permissions add constraint role_permissions_permission_check check (permission in (
  -- Projetos
  'project.view_all', 'project.create', 'project.manage_own', 'project.manage_all', 'project.delete', 'members.manage',
  'alerts.contract_expiry',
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

-- Padrão de fábrica: só a Diretoria recebe.
insert into public.role_permissions (role, permission, allowed)
select r, 'alerts.contract_expiry', r = 'diretoria'
from unnest(enum_range(null::public.user_role)) as r
on conflict (role, permission) do nothing;

-- ---------------------------------------------------------------------------
-- Notificação: tipo novo, no índice de e-mails pendentes (deadline-emails, P51b)
-- ---------------------------------------------------------------------------
alter table public.notifications
  drop constraint notifications_type_check,
  add constraint notifications_type_check
    check (type in ('task_assigned', 'due_soon', 'overdue', 'comment', 'mention', 'missing_due_date', 'contract_expiry'));

drop index public.notifications_email_pending_idx;
create index notifications_email_pending_idx on public.notifications (created_at)
  where emailed_at is null and type in ('due_soon', 'overdue', 'missing_due_date', 'contract_expiry');

-- ---------------------------------------------------------------------------
-- Geração. p_today simula o dia (verify); sem ele, vale o dia de hoje em Brasília.
-- Mensagem: "Contrato de Projeto - Cliente vence em 20/02/2027: faltam 72 dias (aviso de 90 dias)".
-- O "vence em DD/MM/AAAA:" e o "(aviso de N dias)" fazem a deduplicação, como em generate_deadline_notifications.
-- ---------------------------------------------------------------------------
create function public.generate_contract_expiry_notifications(p_today date default null)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  today date := coalesce(p_today, (now() at time zone 'America/Sao_Paulo')::date);
  n integer;
begin
  insert into public.notifications (user_id, type, entity_type, entity_id, project_id, message)
  select u.id, 'contract_expiry', 'project', p.id, p.id,
         'Contrato de ' || p.name || coalesce(' - ' || nullif(trim(c.name), ''), '')
           || ' vence em ' || to_char(p.end_date, 'DD/MM/YYYY') || ': '
           || case d.days when 0 then 'é hoje' when 1 then 'falta 1 dia' else 'faltam ' || d.days || ' dias' end
           || ' (aviso de ' || b.band || ' dias)'
  from public.projects p
  left join public.clients c on c.id = p.client_id
  cross join lateral (select p.end_date - today as days) d
  cross join lateral (
    select case
      when d.days between 61 and 90 then 90
      when d.days between 46 and 60 then 60
      when d.days between 31 and 45 then 45
      when d.days between 0 and 30 then 30
    end as band) b
  cross join public.profiles u
  where p.end_date is not null
    and p.archived_at is null
    and p.status not in ('concluido', 'cancelado')
    and b.band is not null
    and u.active
    and public.role_allows(u.role, 'alerts.contract_expiry')
    and not exists (
      select 1 from public.notifications x
      where x.user_id = u.id and x.entity_id = p.id and x.type = 'contract_expiry'
        and x.message like '%vence em ' || to_char(p.end_date, 'DD/MM/YYYY') || ':%(aviso de ' || b.band || ' dias)');
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke all on function public.generate_contract_expiry_notifications(date) from public, anon, authenticated;

-- Todo dia às 08:00 em Brasília (11:00 UTC), antes do e-mail das 08:05 (prisma-deadline-emails).
select cron.schedule('prisma-contract-expiry', '0 11 * * *', $$select public.generate_contract_expiry_notifications()$$);
