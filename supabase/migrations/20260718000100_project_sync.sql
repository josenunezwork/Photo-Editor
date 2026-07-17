-- Opt-in cloud backup of GIMPshop projects.
--
-- The editor stays offline-first. This migration adds the *optional* server side
-- of project backup: one metadata row per opted-in project and one Storage
-- object per snapshot-source document. It is strictly additive — no existing
-- object is altered — and follows the least-privilege RLS style established in
-- 20260713000100_hosted_control_plane.sql (enable RLS -> owner-scoped policies
-- to authenticated -> revoke everything from the browser roles -> re-grant only
-- the exact columns clients may write -> grant all to service_role).

-- ---------------------------------------------------------------------------
-- Project backup metadata
-- ---------------------------------------------------------------------------

create table public.projects (
  user_id uuid not null references auth.users (id) on delete cascade,
  id text not null,
  name text not null,
  notes text not null default '',
  color_tag text,
  documents jsonb not null default '[]'::jsonb,
  created_at_ms bigint not null,
  updated_at_ms bigint not null,
  rev bigint not null default 1,
  server_updated_at timestamptz not null default now(),
  primary key (user_id, id),
  constraint projects_id_format check (id ~ '^[A-Za-z0-9_.:-]{1,64}$'),
  constraint projects_name_length check (char_length(name) between 1 and 200),
  constraint projects_notes_length check (char_length(notes) <= 10000),
  constraint projects_color_tag_valid check (
    color_tag is null
    or color_tag in ('red', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'gray')
  ),
  constraint projects_documents_shape check (
    jsonb_typeof(documents) = 'array'
    and jsonb_array_length(documents) <= 64
    and pg_column_size(documents) <= 4194304
  )
);

comment on table public.projects is
  'Opt-in project backup metadata (name, notes, color, per-document metadata + thumbnails). Pixels live only in the project-files Storage bucket; locally-derived analytics counters are never stored here. Last-write-wins by client updated_at_ms; rev is server-owned drift detection.';

-- ---------------------------------------------------------------------------
-- Triggers. Plain (SECURITY INVOKER) triggers suffice: clients use direct
-- table/storage access under RLS this round, so there are no RPCs here.
-- ---------------------------------------------------------------------------

-- The server owns rev and server_updated_at. Clients have no update grant on
-- either column, so the counter cannot be forged from the browser; every owner
-- update advances it and refreshes the server clock.
create or replace function public.projects_touch()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  new.rev := old.rev + 1;
  new.server_updated_at := now();
  return new;
end;
$$;

create trigger projects_touch
before update on public.projects
for each row execute function public.projects_touch();

-- Bound the per-account backup footprint. Counting the owner's own rows is
-- visible under the select policy (and to service_role, which bypasses RLS).
create or replace function public.projects_enforce_cap()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  v_count integer;
begin
  select count(*)
  into v_count
  from public.projects as project
  where project.user_id = new.user_id;

  if v_count >= 100 then
    raise exception using
      errcode = '23514',
      message = 'project_backup_cap_exceeded',
      hint = 'Each account can back up at most 100 projects.';
  end if;

  return new;
end;
$$;

create trigger projects_enforce_cap
before insert on public.projects
for each row execute function public.projects_enforce_cap();

-- ---------------------------------------------------------------------------
-- Row-level security and least-privilege grants
-- ---------------------------------------------------------------------------

alter table public.projects enable row level security;

create policy projects_select_own
on public.projects for select to authenticated
using ((select auth.uid()) = user_id);

create policy projects_insert_own
on public.projects for insert to authenticated
with check ((select auth.uid()) = user_id);

create policy projects_update_own
on public.projects for update to authenticated
using ((select auth.uid()) = user_id)
with check ((select auth.uid()) = user_id);

create policy projects_delete_own
on public.projects for delete to authenticated
using ((select auth.uid()) = user_id);

revoke all on table public.projects from anon, authenticated;

grant select on table public.projects to authenticated;
grant insert (user_id, id, name, notes, color_tag, documents, created_at_ms, updated_at_ms)
  on table public.projects to authenticated;
grant update (name, notes, color_tag, documents, updated_at_ms)
  on table public.projects to authenticated;
grant delete on table public.projects to authenticated;

grant all on table public.projects to service_role;

revoke all on function public.projects_touch() from public, anon, authenticated;
revoke all on function public.projects_enforce_cap() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Private Storage bucket for the lossless .gimpshop archives (+ optional
-- composite.png), capped at 50 MiB per object by the bucket itself.
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit)
values ('project-files', 'project-files', false, 52428800)
on conflict (id) do nothing;

-- Owner-scoped access: the first path segment must be the caller's user id, so
-- objects live under project-files/<userId>/<projectId>/<docId>.
create policy project_files_select_own
on storage.objects for select to authenticated
using (
  bucket_id = 'project-files'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

create policy project_files_insert_own
on storage.objects for insert to authenticated
with check (
  bucket_id = 'project-files'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

create policy project_files_update_own
on storage.objects for update to authenticated
using (
  bucket_id = 'project-files'
  and (storage.foldername(name))[1] = (select auth.uid())::text
)
with check (
  bucket_id = 'project-files'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

create policy project_files_delete_own
on storage.objects for delete to authenticated
using (
  bucket_id = 'project-files'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);
