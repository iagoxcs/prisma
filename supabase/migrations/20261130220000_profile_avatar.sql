-- P18 (Onda 10): foto de perfil.
-- Cada usuário envia, troca ou remove só a própria foto; nem o admin troca a de outra pessoa.
-- Lê a foto quem enxerga o perfil (mesmo critério de profiles_select: o próprio, internos e quem divide projeto).
-- A foto é exibida inline (<img> com URL assinada), exceção à regra de anexos: o bucket só aceita bitmap.

-- ---------------------------------------------------------------------------
-- profiles.avatar_path: caminho no bucket avatars, sempre dentro da pasta do próprio usuário
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column avatar_path text
  constraint profiles_avatar_path_own_folder
  check (avatar_path is null or (split_part(avatar_path, '/', 1) = id::text and length(avatar_path) <= 200));

-- A policy profiles_update_self já limita a atualização à própria linha.
grant update (avatar_path) on public.profiles to authenticated;

-- ---------------------------------------------------------------------------
-- Storage: bucket privado, 1 MB, só bitmap (sem SVG). Caminho: {user_id}/{uuid}.webp
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', false, 1048576, array['image/webp', 'image/jpeg', 'image/png'])
on conflict (id) do update
  set public = false, file_size_limit = 1048576, allowed_mime_types = array['image/webp', 'image/jpeg', 'image/png'];

-- O primeiro segmento do caminho é o id do dono; caminho fora do padrão vira null (nega acesso).
create function public.avatar_owner_id(object_name text)
returns uuid
language plpgsql
immutable
set search_path = ''
as $$
begin
  return (string_to_array(object_name, '/'))[1]::uuid;
exception when others then
  return null;
end;
$$;

create policy avatars_select on storage.objects for select to authenticated
  using (
    bucket_id = 'avatars'
    and (
      public.avatar_owner_id(name) = (select auth.uid())
      or public.is_internal()
      or public.shares_project_with(public.avatar_owner_id(name))
    )
  );
create policy avatars_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and public.avatar_owner_id(name) = (select auth.uid()));
create policy avatars_update on storage.objects for update to authenticated
  using (bucket_id = 'avatars' and public.avatar_owner_id(name) = (select auth.uid()))
  with check (bucket_id = 'avatars' and public.avatar_owner_id(name) = (select auth.uid()));
create policy avatars_delete on storage.objects for delete to authenticated
  using (bucket_id = 'avatars' and public.avatar_owner_id(name) = (select auth.uid()));

-- Privilégios de função (padrão de 20261006002014_hardening_rls_perf.sql)
revoke execute on function public.avatar_owner_id(text) from public, anon;
grant execute on function public.avatar_owner_id(text) to authenticated;
