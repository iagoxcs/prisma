-- P41a (17/12/2026, decisão de Iago): registro das melhorias do bot P20.
--
-- O bot de melhorias (rotina --job melhorias, 01:00) propõe até 8 melhorias por dia e manda cada uma numa DM
-- para Iago; aprovar é reagir com ✅. Até aqui nada guardava as propostas nem lia o ✅. Esta tabela guarda cada
-- melhoria com um código (M-AAAAMMDD-n, pelo dia das conversas analisadas), o status e o item do roadmap.
--
-- Quem grava: só o service_role (ai-gateway), para a rotina registrar as propostas, sincronizar o ✅ de Iago
-- (proposta ↔ aprovada) e somar as repetições. Quem lê e muda o andamento: quem tem audit.view (de fábrica, só
-- o Administrador), pelo assistente na DM, com prévia e ✅. O usuário só muda status, item do roadmap e nota.
--
-- Status: proposta (aguarda o ✅ de Iago) → aprovada → no_roadmap (virou item, ex.: P63) → concluida; ou
-- descartada. "proposta" é só da rotina: quem volta uma melhoria para proposta é a retirada do ✅ na DM.

create table public.ai_improvements (
  id                 uuid        primary key default gen_random_uuid(),
  code               text        not null unique check (code ~ '^M-[0-9]{8}-[0-9]{1,2}$'),
  day                date        not null,
  position           smallint    not null check (position between 1 and 20),
  title              text        not null check (char_length(title) between 1 and 120),
  category           text        not null check (char_length(category) between 1 and 40),
  proposal           text        not null check (char_length(proposal) between 1 and 800),
  evidence           text        check (char_length(evidence) <= 400),
  occurrences        integer     not null default 1 check (occurrences >= 1),
  last_seen_on       date        not null,
  status             text        not null default 'proposta'
                       check (status in ('proposta', 'aprovada', 'no_roadmap', 'concluida', 'descartada')),
  roadmap_item       text        check (roadmap_item ~ '^[A-Z]{1,2}[0-9]{1,3}[a-z]?$'),
  status_note        text        check (char_length(status_note) <= 300),
  approved_at        timestamptz,
  discord_channel_id text        check (discord_channel_id ~ '^[0-9]{17,20}$'),
  discord_message_id text        check (discord_message_id ~ '^[0-9]{17,20}$'),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  updated_by         uuid        references public.profiles (id) on delete set null,
  unique (day, position),
  constraint ai_improvements_roadmap_item_required check (status <> 'no_roadmap' or roadmap_item is not null),
  constraint ai_improvements_last_seen check (last_seen_on >= day)
);

create index ai_improvements_status_day_idx on public.ai_improvements (status, day desc);

-- ---------------------------------------------------------------------------
-- RLS: leitura e andamento por audit.view; sem policy de insert nem de delete (só o service_role grava)
-- ---------------------------------------------------------------------------
alter table public.ai_improvements enable row level security;

create policy ai_improvements_select on public.ai_improvements for select to authenticated
  using ((select public.role_can('audit.view')));

create policy ai_improvements_update on public.ai_improvements for update to authenticated
  using ((select public.role_can('audit.view')))
  with check ((select public.role_can('audit.view')));

-- O usuário só lê e muda o andamento; título, proposta, contagens e IDs do Discord ficam com a rotina.
revoke all on table public.ai_improvements from anon, authenticated;
grant select on table public.ai_improvements to authenticated;
grant update (status, roadmap_item, status_note) on table public.ai_improvements to authenticated;

-- ---------------------------------------------------------------------------
-- Antes do update: carimbo, autor da mudança, data da aprovação e "proposta" só pela rotina
-- ---------------------------------------------------------------------------
create function public.ai_improvements_before_update()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if (select auth.uid()) is not null and new.status = 'proposta' and old.status <> 'proposta' then
    raise exception 'Só a retirada do ✅ na DM volta uma melhoria para proposta' using errcode = '42501';
  end if;
  if new.status = 'aprovada' and old.status = 'proposta' then
    new.approved_at := coalesce(new.approved_at, now());
  elsif new.status = 'proposta' then
    new.approved_at := null;
  end if;
  new.updated_at := now();
  new.updated_by := coalesce((select auth.uid()), old.updated_by);
  return new;
end;
$$;

revoke execute on function public.ai_improvements_before_update() from public, anon, authenticated;

create trigger ai_improvements_before_update
  before update on public.ai_improvements
  for each row execute function public.ai_improvements_before_update();
