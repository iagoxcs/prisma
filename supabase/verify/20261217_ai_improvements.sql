-- Verificação do registro das melhorias do bot (20261217140000_ai_improvements.sql, P41a).
-- SÓ NA STACK LOCAL. Rode depois de `supabase db reset`:
--   psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -v ON_ERROR_STOP=1 -f supabase/verify/20261217_ai_improvements.sql
-- Tudo roda numa transação com ROLLBACK no fim: nada fica gravado. Qualquer falha aborta com a mensagem do caso.
--
-- Perfis: a1 admin · a2 diretoria · a3 consultor. A gravação é como service_role, como faz o ai-gateway.

begin;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000a1', 'admin@teste.local', '{"name":"Admin"}'),
  ('00000000-0000-0000-0000-0000000000a2', 'diretoria@teste.local', '{"name":"Diretoria"}'),
  ('00000000-0000-0000-0000-0000000000a3', 'consultor@teste.local', '{"name":"Consultor"}');

update public.profiles set active = true, role = case id
  when '00000000-0000-0000-0000-0000000000a1' then 'admin'
  when '00000000-0000-0000-0000-0000000000a2' then 'diretoria'
  else 'consultor' end::public.user_role
where id::text like '00000000-0000-0000-0000-0000000000a%';

-- ---------------------------------------------------------------------------
-- Estrutura: RLS ligada; o usuário só lê e muda status, item e nota; o anon não lê
-- ---------------------------------------------------------------------------
do $$ begin
  if not (select relrowsecurity from pg_class where oid = 'public.ai_improvements'::regclass) then
    raise exception 'ESTRUTURA: ai_improvements sem RLS';
  end if;
  if has_table_privilege('authenticated', 'public.ai_improvements', 'INSERT')
     or has_table_privilege('authenticated', 'public.ai_improvements', 'DELETE') then
    raise exception 'ESTRUTURA: authenticated pode inserir ou apagar';
  end if;
  if not has_column_privilege('authenticated', 'public.ai_improvements', 'status', 'UPDATE')
     or not has_column_privilege('authenticated', 'public.ai_improvements', 'roadmap_item', 'UPDATE')
     or not has_column_privilege('authenticated', 'public.ai_improvements', 'status_note', 'UPDATE') then
    raise exception 'ESTRUTURA: authenticated não muda status, item ou nota';
  end if;
  if has_column_privilege('authenticated', 'public.ai_improvements', 'title', 'UPDATE')
     or has_column_privilege('authenticated', 'public.ai_improvements', 'proposal', 'UPDATE')
     or has_column_privilege('authenticated', 'public.ai_improvements', 'occurrences', 'UPDATE')
     or has_column_privilege('authenticated', 'public.ai_improvements', 'approved_at', 'UPDATE')
     or has_column_privilege('authenticated', 'public.ai_improvements', 'discord_message_id', 'UPDATE') then
    raise exception 'ESTRUTURA: authenticated muda colunas da rotina';
  end if;
  if has_table_privilege('anon', 'public.ai_improvements', 'SELECT') then
    raise exception 'ESTRUTURA: anon lê ai_improvements';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- service_role (rotina pelo ai-gateway): grava, recusa formato inválido, sincroniza o ✅
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
set local role service_role;
do $$
declare r record;
begin
  insert into public.ai_improvements
    (code, day, position, title, category, proposal, evidence, last_seen_on, discord_channel_id, discord_message_id)
  values
    ('M-20261216-1', '2026-12-16', 1, 'Mensagem de erro mais clara', 'erro técnico', 'Explicar o motivo.', 'Hoje: erro genérico.',
     '2026-12-16', '123456789012345678', '223456789012345678'),
    ('M-20261216-2', '2026-12-16', 2, 'Ler o anexo do canal', 'limitação', 'Ler o anexo.', null,
     '2026-12-16', '123456789012345678', '323456789012345678');
  insert into public.ai_improvements (code, day, position, title, category, proposal, last_seen_on, status, approved_at)
  values ('M-20261201-1', '2026-12-01', 1, 'Importada já aprovada', 'entendimento', 'Ajustar o SOUL.', '2026-12-01',
          'aprovada', '2026-12-02 10:00-03');

  begin
    insert into public.ai_improvements (code, day, position, title, category, proposal, last_seen_on)
    values ('M-2026121-3', '2026-12-16', 3, 'x', 'x', 'x', '2026-12-16');
    raise exception 'CÓDIGO: aceitou código fora do formato';
  exception when check_violation then null;
  end;

  begin
    insert into public.ai_improvements (code, day, position, title, category, proposal, last_seen_on)
    values ('M-20261216-9', '2026-12-16', 1, 'x', 'x', 'x', '2026-12-16');
    raise exception 'ÚNICO: aceitou a mesma posição no mesmo dia';
  exception when unique_violation then null;
  end;

  begin
    insert into public.ai_improvements (code, day, position, title, category, proposal, last_seen_on)
    values ('M-20261216-4', '2026-12-16', 4, 'x', 'x', 'x', '2026-12-15');
    raise exception 'VISTA: aceitou last_seen_on antes do dia';
  exception when check_violation then null;
  end;

  -- ✅ de Iago: proposta → aprovada (approved_at preenchido), e a retirada volta para proposta (limpa).
  update public.ai_improvements set status = 'aprovada' where code = 'M-20261216-1';
  select * into r from public.ai_improvements where code = 'M-20261216-1';
  if r.approved_at is null or r.updated_by is not null then
    raise exception 'SYNC: aprovação sem approved_at ou com updated_by (%)', r.updated_by;
  end if;
  update public.ai_improvements set status = 'proposta' where code = 'M-20261216-1';
  if (select approved_at from public.ai_improvements where code = 'M-20261216-1') is not null then
    raise exception 'SYNC: a volta para proposta manteve approved_at';
  end if;
  update public.ai_improvements set status = 'aprovada' where code = 'M-20261216-1';

  -- Repetição: soma ocorrências e avança a última vez vista.
  update public.ai_improvements set occurrences = occurrences + 2, last_seen_on = '2026-12-17' where code = 'M-20261216-2';
  if (select occurrences from public.ai_improvements where code = 'M-20261216-2') <> 3 then
    raise exception 'REPETIÇÃO: ocorrências não somaram';
  end if;
end $$;
reset role;

-- ---------------------------------------------------------------------------
-- consultor e diretoria (sem audit.view de fábrica): não veem nem alteram
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a3","role":"authenticated"}', true);
set local role authenticated;
do $$
declare n int;
begin
  if (select count(*) from public.ai_improvements) <> 0 then
    raise exception 'CONSULTOR: leu ai_improvements';
  end if;
  update public.ai_improvements set status = 'descartada' where code = 'M-20261216-1';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'CONSULTOR: alterou % melhoria(s)', n; end if;
end $$;
reset role;

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated"}', true);
set local role authenticated;
do $$ begin
  if (select count(*) from public.ai_improvements) <> 0 then
    raise exception 'DIRETORIA: leu ai_improvements sem audit.view';
  end if;
end $$;
reset role;

-- ---------------------------------------------------------------------------
-- admin (audit.view): lê, marca o andamento; não muda texto, não insere, não apaga, não volta para proposta
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
set local role authenticated;
do $$
declare
  r record;
  approved timestamptz;
  n int;
begin
  if (select count(*) from public.ai_improvements) <> 3 then
    raise exception 'ADMIN: não leu as 3 melhorias';
  end if;

  approved := (select approved_at from public.ai_improvements where code = 'M-20261216-1');
  update public.ai_improvements set status = 'no_roadmap', roadmap_item = 'P63', status_note = 'Entrou na onda 21'
  where code = 'M-20261216-1';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'ADMIN: não marcou o andamento'; end if;
  select * into r from public.ai_improvements where code = 'M-20261216-1';
  if r.updated_by <> '00000000-0000-0000-0000-0000000000a1' or r.approved_at is distinct from approved then
    raise exception 'ADMIN: updated_by (%) ou approved_at mudou errado', r.updated_by;
  end if;

  update public.ai_improvements set status = 'concluida' where code = 'M-20261216-1';
  update public.ai_improvements set status = 'descartada', status_note = 'Já coberta pelo P24' where code = 'M-20261216-2';
  update public.ai_improvements set status = 'no_roadmap', roadmap_item = 'P41a' where code = 'M-20261201-1';

  begin
    update public.ai_improvements set status = 'no_roadmap', roadmap_item = null where code = 'M-20261216-2';
    raise exception 'ITEM: aceitou no_roadmap sem item do roadmap';
  exception when check_violation then null;
  end;

  begin
    update public.ai_improvements set roadmap_item = 'p63' where code = 'M-20261216-2';
    raise exception 'ITEM: aceitou item fora do formato';
  exception when check_violation then null;
  end;

  begin
    update public.ai_improvements set status = 'proposta' where code = 'M-20261216-2';
    raise exception 'PROPOSTA: o admin voltou uma melhoria para proposta';
  exception when insufficient_privilege then null;
  end;

  begin
    update public.ai_improvements set title = 'Trocado' where code = 'M-20261216-2';
    raise exception 'ADMIN: mudou o título';
  exception when insufficient_privilege then null;
  end;

  begin
    insert into public.ai_improvements (code, day, position, title, category, proposal, last_seen_on)
    values ('M-20261217-1', '2026-12-17', 1, 'x', 'x', 'x', '2026-12-17');
    raise exception 'ADMIN: inseriu direto na tabela';
  exception when insufficient_privilege then null;
  end;

  begin
    delete from public.ai_improvements where code = 'M-20261216-2';
    raise exception 'ADMIN: apagou uma melhoria';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

rollback;
