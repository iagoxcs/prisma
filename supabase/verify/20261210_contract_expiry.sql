-- Verificação dos alertas de vencimento de contrato (20261210140000_contract_expiry_alerts.sql).
-- SÓ NA STACK LOCAL. Rode depois de `supabase db reset`:
--   psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -v ON_ERROR_STOP=1 -f supabase/verify/20261210_contract_expiry.sql
-- Tudo roda numa transação com ROLLBACK no fim: nada fica gravado. Qualquer falha aborta com a mensagem do caso.
--
-- Dia simulado: 10/01/2030 (generate_contract_expiry_notifications('2030-01-10')).
-- Perfis: a1 admin · a2 diretoria · a3 diretoria inativa · a4 gestor · a5 consultor.
-- Projetos (prazo final → dias que faltam):
--   b1 em andamento, 01/03/2030 (50 → aviso de 60) · b2 arquivado, 01/03 · b3 concluído, 01/03 · b4 sem prazo
--   b5 planejamento, 10/04/2030 (90 → aviso de 90) · b6 pausado, 10/01/2030 (0 → aviso de 30, "é hoje")
--   b7 em andamento, 09/01/2030 (vencido) · b8 em andamento, 11/04/2030 (91; no dia 11, 90) · b9 cancelado, 01/03.

begin;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000a1', 'admin@teste.local', '{"name":"Admin"}'),
  ('00000000-0000-0000-0000-0000000000a2', 'diretoria@teste.local', '{"name":"Diretoria"}'),
  ('00000000-0000-0000-0000-0000000000a3', 'inativa@teste.local', '{"name":"Diretoria inativa"}'),
  ('00000000-0000-0000-0000-0000000000a4', 'gestor@teste.local', '{"name":"Gestor"}'),
  ('00000000-0000-0000-0000-0000000000a5', 'consultor@teste.local', '{"name":"Consultor"}');

update public.profiles set active = id <> '00000000-0000-0000-0000-0000000000a3', role = case id
  when '00000000-0000-0000-0000-0000000000a1' then 'admin'
  when '00000000-0000-0000-0000-0000000000a2' then 'diretoria'
  when '00000000-0000-0000-0000-0000000000a3' then 'diretoria'
  when '00000000-0000-0000-0000-0000000000a4' then 'gestor'
  else 'consultor' end::public.user_role
where id::text like '00000000-0000-0000-0000-0000000000a%';

insert into public.clients (id, name) values ('00000000-0000-0000-0000-0000000000c1', 'Cliente C1');

insert into public.projects (id, name, client_id, manager_id, status, end_date, archived_at) values
  ('00000000-0000-0000-0000-0000000000b1', 'Projeto B1', '00000000-0000-0000-0000-0000000000c1',
   '00000000-0000-0000-0000-0000000000a4', 'em_andamento', '2030-03-01', null),
  ('00000000-0000-0000-0000-0000000000b2', 'Projeto B2', null, null, 'em_andamento', '2030-03-01', now()),
  ('00000000-0000-0000-0000-0000000000b3', 'Projeto B3', null, null, 'concluido', '2030-03-01', null),
  ('00000000-0000-0000-0000-0000000000b4', 'Projeto B4', null, null, 'em_andamento', null, null),
  ('00000000-0000-0000-0000-0000000000b5', 'Projeto B5', null, null, 'planejamento', '2030-04-10', null),
  ('00000000-0000-0000-0000-0000000000b6', 'Projeto B6', null, null, 'pausado', '2030-01-10', null),
  ('00000000-0000-0000-0000-0000000000b7', 'Projeto B7', null, null, 'em_andamento', '2030-01-09', null),
  ('00000000-0000-0000-0000-0000000000b8', 'Projeto B8', null, null, 'em_andamento', '2030-04-11', null),
  ('00000000-0000-0000-0000-0000000000b9', 'Projeto B9', null, null, 'cancelado', '2030-03-01', null);

-- ---------------------------------------------------------------------------
-- Padrão de fábrica e segurança da função
-- ---------------------------------------------------------------------------
do $$ begin
  if not public.role_allows('diretoria', 'alerts.contract_expiry') then raise exception 'FÁBRICA: diretoria sem a capacidade'; end if;
  if public.role_allows('admin', 'alerts.contract_expiry') or public.role_allows('gestor', 'alerts.contract_expiry')
     or public.role_allows('consultor', 'alerts.contract_expiry') or public.role_allows('externo', 'alerts.contract_expiry') then
    raise exception 'FÁBRICA: perfil além da diretoria com a capacidade';
  end if;
  if has_function_privilege('authenticated', 'public.generate_contract_expiry_notifications(date)', 'execute') then
    raise exception 'SEGURANÇA: authenticated executa a geração';
  end if;
  if not exists (select 1 from cron.job where jobname = 'prisma-contract-expiry' and schedule = '0 11 * * *') then
    raise exception 'CRON: prisma-contract-expiry não agendado às 11:00 UTC';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Primeira execução: só a diretoria ativa, só b1, b5 e b6, com a faixa certa
-- ---------------------------------------------------------------------------
do $$
declare
  n integer;
  msg text;
begin
  n := public.generate_contract_expiry_notifications('2030-01-10');
  if n <> 3 then raise exception 'GERAÇÃO: esperava 3 avisos, veio %', n; end if;

  if exists (select 1 from public.notifications where type = 'contract_expiry'
             and user_id <> '00000000-0000-0000-0000-0000000000a2') then
    raise exception 'DESTINO: aviso para quem não é da diretoria ativa';
  end if;

  select message into msg from public.notifications
  where type = 'contract_expiry' and entity_id = '00000000-0000-0000-0000-0000000000b1';
  if msg is distinct from 'Contrato de Projeto B1 - Cliente C1 vence em 01/03/2030: faltam 50 dias (aviso de 60 dias)' then
    raise exception 'MENSAGEM B1: %', msg;
  end if;
  if not exists (select 1 from public.notifications where type = 'contract_expiry'
                 and entity_id = '00000000-0000-0000-0000-0000000000b1' and entity_type = 'project'
                 and project_id = '00000000-0000-0000-0000-0000000000b1' and not read and emailed_at is null) then
    raise exception 'CAMPOS B1: entity_type, project_id, read ou emailed_at errados';
  end if;

  select message into msg from public.notifications
  where type = 'contract_expiry' and entity_id = '00000000-0000-0000-0000-0000000000b5';
  if msg is distinct from 'Contrato de Projeto B5 vence em 10/04/2030: faltam 90 dias (aviso de 90 dias)' then
    raise exception 'MENSAGEM B5: %', msg;
  end if;

  select message into msg from public.notifications
  where type = 'contract_expiry' and entity_id = '00000000-0000-0000-0000-0000000000b6';
  if msg is distinct from 'Contrato de Projeto B6 vence em 10/01/2030: é hoje (aviso de 30 dias)' then
    raise exception 'MENSAGEM B6: %', msg;
  end if;

  -- Segunda execução no mesmo dia: nada novo.
  n := public.generate_contract_expiry_notifications('2030-01-10');
  if n <> 0 then raise exception 'REPETIÇÃO: % aviso(s) repetido(s) no mesmo dia', n; end if;

  -- Dia seguinte: b1 e b5 seguem na mesma faixa (nada novo); b8 chega a 90 dias e recebe o aviso de 90.
  n := public.generate_contract_expiry_notifications('2030-01-11');
  if n <> 1 or not exists (select 1 from public.notifications where type = 'contract_expiry'
                           and entity_id = '00000000-0000-0000-0000-0000000000b8'
                           and message like '%faltam 90 dias (aviso de 90 dias)') then
    raise exception 'LIMITE: esperava só o aviso de 90 de B8 no dia 11 (n = %)', n;
  end if;

  -- Faixa seguinte: b1 com 45 dias (15/01) recebe o aviso de 45; b5 (85) e b8 (86) continuam no de 90; b6 venceu.
  n := public.generate_contract_expiry_notifications('2030-01-15');
  if n <> 1 or not exists (select 1 from public.notifications where type = 'contract_expiry'
                           and entity_id = '00000000-0000-0000-0000-0000000000b1'
                           and message like '%faltam 45 dias (aviso de 45 dias)') then
    raise exception 'FAIXA: esperava só o aviso de 45 de B1 (n = %)', n;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Capacidade ligada para o Administrador: passa a receber; mudar o prazo final recomeça os avisos
-- ---------------------------------------------------------------------------
update public.role_permissions set allowed = true where role = 'admin' and permission = 'alerts.contract_expiry';
update public.projects set end_date = '2030-03-20' where id = '00000000-0000-0000-0000-0000000000b1';

do $$
declare n integer;
begin
  -- 15/01: b1 (novo prazo, 64 dias → aviso de 90) para a1 e a2; b5 e b8 só para a1 (a2 já recebeu); b6 venceu.
  n := public.generate_contract_expiry_notifications('2030-01-15');
  if n <> 4 then raise exception 'ADMIN E PRAZO NOVO: esperava 4 avisos, veio %', n; end if;
  if (select count(*) from public.notifications where type = 'contract_expiry'
      and user_id = '00000000-0000-0000-0000-0000000000a1') <> 3 then
    raise exception 'ADMIN: com a capacidade, deveria receber B1, B5 e B8';
  end if;
  if not exists (select 1 from public.notifications where type = 'contract_expiry'
                 and user_id = '00000000-0000-0000-0000-0000000000a2'
                 and message = 'Contrato de Projeto B1 - Cliente C1 vence em 20/03/2030: faltam 64 dias (aviso de 90 dias)') then
    raise exception 'PRAZO NOVO: diretoria sem o aviso da data nova';
  end if;
end $$;

rollback;
