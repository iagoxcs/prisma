-- Verificação da foto de perfil (20261130220000_profile_avatar.sql).
-- SÓ NA STACK LOCAL. Rode depois de `supabase db reset`:
--   psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -v ON_ERROR_STOP=1 -f supabase/verify/20261130_profile_avatar.sql
-- Tudo roda numa transação com ROLLBACK no fim: nada fica gravado. Qualquer falha aborta com a mensagem do caso.
--
-- Perfis: a1 admin · a2 consultor (dono da foto) · a3 externo sem projeto em comum com a2.

begin;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000a1', 'admin@teste.local', '{"name":"Admin"}'),
  ('00000000-0000-0000-0000-0000000000a2', 'consultor@teste.local', '{"name":"Consultor"}'),
  ('00000000-0000-0000-0000-0000000000a3', 'externo@teste.local', '{"name":"Externo"}');

update public.profiles set active = true, role = case id
  when '00000000-0000-0000-0000-0000000000a1' then 'admin'
  when '00000000-0000-0000-0000-0000000000a2' then 'consultor'
  else 'externo' end::public.user_role
where id::text like '00000000-0000-0000-0000-0000000000a%';

-- ---------------------------------------------------------------------------
-- consultor: grava a própria foto e aponta o perfil para ela; não usa a pasta de outro
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated"}', true);
set local role authenticated;
do $$
declare n int;
begin
  insert into storage.objects (bucket_id, name, owner)
  values ('avatars', '00000000-0000-0000-0000-0000000000a2/foto.webp', '00000000-0000-0000-0000-0000000000a2');

  update public.profiles set avatar_path = '00000000-0000-0000-0000-0000000000a2/foto.webp'
  where id = '00000000-0000-0000-0000-0000000000a2';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'CONSULTOR: não gravou avatar_path no próprio perfil'; end if;

  begin
    update public.profiles set avatar_path = '00000000-0000-0000-0000-0000000000a1/foto.webp'
    where id = '00000000-0000-0000-0000-0000000000a2';
    raise exception 'CONSULTOR: apontou o perfil para a pasta de outro usuário';
  exception when check_violation then null;
  end;

  begin
    insert into storage.objects (bucket_id, name, owner)
    values ('avatars', '00000000-0000-0000-0000-0000000000a1/intruso.webp', '00000000-0000-0000-0000-0000000000a2');
    raise exception 'CONSULTOR: gravou foto na pasta de outro usuário';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- ---------------------------------------------------------------------------
-- admin: vê a foto, mas não troca a de outra pessoa (nem no Storage, nem no perfil)
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
set local role authenticated;
do $$
declare n int;
begin
  select count(*) into n from storage.objects where bucket_id = 'avatars';
  if n <> 1 then raise exception 'ADMIN: deveria ver a foto do consultor (viu %)', n; end if;

  begin
    insert into storage.objects (bucket_id, name, owner)
    values ('avatars', '00000000-0000-0000-0000-0000000000a2/outra.webp', '00000000-0000-0000-0000-0000000000a1');
    raise exception 'ADMIN: gravou foto na pasta do consultor';
  exception when insufficient_privilege then null;
  end;

  update storage.objects set metadata = '{"x":1}'
  where bucket_id = 'avatars' and name = '00000000-0000-0000-0000-0000000000a2/foto.webp';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'ADMIN: alterou a foto do consultor no Storage'; end if;

  update public.profiles set avatar_path = null where id = '00000000-0000-0000-0000-0000000000a2';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'ADMIN: removeu a foto do perfil do consultor'; end if;
end $$;
reset role;

-- ---------------------------------------------------------------------------
-- externo sem projeto em comum: não vê a foto do consultor
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a3","role":"authenticated"}', true);
set local role authenticated;
do $$
declare n int;
begin
  select count(*) into n from storage.objects where bucket_id = 'avatars';
  if n <> 0 then raise exception 'EXTERNO: viu a foto de quem não divide projeto'; end if;
end $$;
reset role;

-- ---------------------------------------------------------------------------
-- bucket: privado, 1 MB, só bitmap
-- ---------------------------------------------------------------------------
do $$ begin
  if not exists (
    select 1 from storage.buckets
    where id = 'avatars' and not public and file_size_limit = 1048576
      and allowed_mime_types = array['image/webp', 'image/jpeg', 'image/png']
  ) then
    raise exception 'BUCKET: avatars fora da configuração esperada';
  end if;
end $$;

rollback;
