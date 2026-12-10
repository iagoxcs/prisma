-- P50a (10/12/2026, pedido de Iago): código sequencial da tarefa, único em todo o Prisma (exibido como #252).
--
-- 1. As tarefas existentes recebem o código pela ordem de criação. created_at empata nas tarefas criadas na
--    mesma transação (importação, lote do assistente, rotinas), por isso position e id desempatam.
--    Durante a carga saem três gatilhos: a trava de projeto arquivado (recusaria as tarefas dele, até para o
--    postgres), o log de atividade (gravaria uma linha por tarefa) e o updated_at (a carga não é edição).
-- 2. Depois da carga a coluna vira identidade "generated always": a tarefa nova recebe o próximo número e
--    ninguém escolhe nem altera o código (o banco recusa com 428C9). A sequência não volta, então um código
--    nunca é reaproveitado; insert recusado ou rotina repetida deixam buracos na numeração.
-- 3. Tarefa pessoal (personal_tasks) fica sem código.

alter table public.tasks add column code bigint;

alter table public.tasks disable trigger archived_project_lock;
alter table public.tasks disable trigger tasks_activity;
alter table public.tasks disable trigger tasks_set_updated_at;

update public.tasks t
set code = o.n
from (select id, row_number() over (order by created_at, position, id) as n from public.tasks) o
where o.id = t.id;

alter table public.tasks enable trigger archived_project_lock;
alter table public.tasks enable trigger tasks_activity;
alter table public.tasks enable trigger tasks_set_updated_at;

alter table public.tasks alter column code set not null;
alter table public.tasks alter column code add generated always as identity;

do $$
declare
  next_code bigint := (select coalesce(max(code), 0) + 1 from public.tasks);
begin
  execute format('alter table public.tasks alter column code restart with %s', next_code);
end $$;

alter table public.tasks add constraint tasks_code_key unique (code);

comment on column public.tasks.code is
  'Código sequencial da tarefa, único em todo o Prisma (exibido como #252). Gerado pelo banco: não muda nem se reaproveita.';

-- ---------------------------------------------------------------------------
-- Documentos: o código da tarefa do anexo. Versão de 20261204160000_project_archive.sql com task_code no fim.
-- ---------------------------------------------------------------------------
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
  u.name        as uploader_name,
  t.code        as task_code
from public.task_attachments a
join public.tasks t on t.id = a.task_id
join public.projects p on p.id = t.project_id
left join public.clients c on c.id = p.client_id
left join public.categories cat on cat.id = t.category_id
left join public.profiles u on u.id = a.uploaded_by
where p.archived_at is null;
