begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(41);

-- ---------------------------------------------------------------------------
-- Structure
-- ---------------------------------------------------------------------------

select has_table('public', 'projects', 'project backup metadata table exists');
select has_column('public', 'projects', 'user_id', 'projects.user_id exists');
select has_column('public', 'projects', 'id', 'projects.id exists');
select has_column('public', 'projects', 'name', 'projects.name exists');
select has_column('public', 'projects', 'notes', 'projects.notes exists');
select has_column('public', 'projects', 'color_tag', 'projects.color_tag exists');
select has_column('public', 'projects', 'documents', 'projects.documents exists');
select has_column('public', 'projects', 'created_at_ms', 'projects.created_at_ms exists');
select has_column('public', 'projects', 'updated_at_ms', 'projects.updated_at_ms exists');
select has_column('public', 'projects', 'rev', 'projects.rev exists');
select has_column('public', 'projects', 'server_updated_at', 'projects.server_updated_at exists');

select is(
  (select relrowsecurity from pg_class where oid = 'public.projects'::regclass),
  true,
  'row level security is enabled on projects'
);

-- The four owner-scoped table policies.
select ok(
  exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'projects' and policyname = 'projects_select_own'
  ),
  'projects_select_own policy exists'
);
select ok(
  exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'projects' and policyname = 'projects_insert_own'
  ),
  'projects_insert_own policy exists'
);
select ok(
  exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'projects' and policyname = 'projects_update_own'
  ),
  'projects_update_own policy exists'
);
select ok(
  exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'projects' and policyname = 'projects_delete_own'
  ),
  'projects_delete_own policy exists'
);

-- The four owner-scoped Storage policies.
select ok(
  exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects' and policyname = 'project_files_select_own'
  ),
  'project_files_select_own storage policy exists'
);
select ok(
  exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects' and policyname = 'project_files_insert_own'
  ),
  'project_files_insert_own storage policy exists'
);
select ok(
  exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects' and policyname = 'project_files_update_own'
  ),
  'project_files_update_own storage policy exists'
);
select ok(
  exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects' and policyname = 'project_files_delete_own'
  ),
  'project_files_delete_own storage policy exists'
);

select has_trigger('public', 'projects', 'projects_touch', 'rev/server_updated_at touch trigger exists');
select has_trigger('public', 'projects', 'projects_enforce_cap', 'per-account cap trigger exists');

select is(
  (select file_size_limit from storage.buckets where id = 'project-files'),
  52428800::bigint,
  'project-files bucket exists and caps objects at 50 MiB'
);

-- ---------------------------------------------------------------------------
-- Grants: deliberately narrower than RLS alone.
-- ---------------------------------------------------------------------------

select ok(
  has_table_privilege('authenticated', 'public.projects', 'SELECT'),
  'authenticated users can read their own projects'
);
select ok(
  not has_column_privilege('authenticated', 'public.projects', 'rev', 'UPDATE'),
  'clients cannot forge the server-owned rev counter'
);
select ok(
  not has_column_privilege('authenticated', 'public.projects', 'server_updated_at', 'UPDATE'),
  'clients cannot forge the server update clock'
);
select ok(
  not has_column_privilege('authenticated', 'public.projects', 'rev', 'INSERT'),
  'clients cannot seed rev at insert time'
);
select ok(
  not has_column_privilege('authenticated', 'public.projects', 'user_id', 'UPDATE'),
  'clients cannot reassign a project backup to another owner'
);
select ok(
  not has_table_privilege('anon', 'public.projects', 'SELECT'),
  'anonymous users have no access to project backups'
);
select ok(
  has_table_privilege('service_role', 'public.projects', 'DELETE'),
  'service role can administer project backups'
);

-- ---------------------------------------------------------------------------
-- Session-simulated behavioral tests. Two authenticated users, an owner (A)
-- and a stranger (B), plus a capacity user (C). We switch to the authenticated
-- role so RLS is actually enforced (superuser bypasses it), stash the observed
-- outcome in a transaction-local custom GUC, then assert as the superuser so
-- pgTAP never runs under the restricted role.
-- ---------------------------------------------------------------------------

insert into auth.users (
  id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
)
select
  ('20000000-0000-0000-0000-' || lpad(user_number::text, 12, '0'))::uuid,
  'authenticated', 'authenticated',
  'project-user-' || user_number || '@example.test',
  '', clock_timestamp(), '{}'::jsonb,
  jsonb_build_object('full_name', 'Project User ' || user_number),
  clock_timestamp(), clock_timestamp()
from generate_series(1, 3) as users(user_number);

-- Owner A inserts and reads back its own project under RLS.
set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object('sub', '20000000-0000-0000-0000-000000000001', 'role', 'authenticated')::text,
  true
);
insert into public.projects (user_id, id, name, notes, color_tag, created_at_ms, updated_at_ms)
values (
  '20000000-0000-0000-0000-000000000001',
  'alpha',
  'Alpha',
  'first project',
  'blue',
  1000,
  1000
);
select set_config('gimpshop_test.a_rows', (select count(*)::text from public.projects), true);
reset role;

select is(
  current_setting('gimpshop_test.a_rows')::integer,
  1,
  'an owner can insert and read back its own project under RLS'
);

-- Stranger B cannot see, update, or delete A's project. The write statements
-- run at the top level of a plpgsql block (a data-modifying CTE is not allowed
-- inside a sub-select), and GET DIAGNOSTICS records how many rows RLS exposed.
set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object('sub', '20000000-0000-0000-0000-000000000002', 'role', 'authenticated')::text,
  true
);
do $$
declare
  v_visible integer;
  v_updated integer;
  v_deleted integer;
begin
  select count(*) into v_visible from public.projects;
  update public.projects set name = 'hijacked';
  get diagnostics v_updated = row_count;
  delete from public.projects;
  get diagnostics v_deleted = row_count;
  perform set_config('gimpshop_test.b_visible', v_visible::text, true);
  perform set_config('gimpshop_test.b_updated', v_updated::text, true);
  perform set_config('gimpshop_test.b_deleted', v_deleted::text, true);
end;
$$;
reset role;

select is(
  current_setting('gimpshop_test.b_visible')::integer,
  0,
  'a stranger cannot see another user''s project rows'
);
select is(
  current_setting('gimpshop_test.b_updated')::integer,
  0,
  'a stranger''s update touches zero foreign rows under RLS'
);
select is(
  current_setting('gimpshop_test.b_deleted')::integer,
  0,
  'a stranger''s delete touches zero foreign rows under RLS'
);

-- The touch trigger advances rev and refreshes the server clock. Seed an old
-- server_updated_at and rev directly (as superuser) so the change is observable
-- inside this single transaction, where now() is constant.
insert into public.projects (
  user_id, id, name, created_at_ms, updated_at_ms, rev, server_updated_at
) values (
  '20000000-0000-0000-0000-000000000001',
  'rev-probe',
  'Rev Probe',
  1,
  1,
  41,
  timestamptz '2000-01-01T00:00:00Z'
);

update public.projects
set name = 'Rev Probe v2'
where user_id = '20000000-0000-0000-0000-000000000001' and id = 'rev-probe';

select is(
  (select rev from public.projects
    where user_id = '20000000-0000-0000-0000-000000000001' and id = 'rev-probe'),
  42::bigint,
  'an owner update increments the server-owned rev by one'
);
select is(
  (select server_updated_at from public.projects
    where user_id = '20000000-0000-0000-0000-000000000001' and id = 'rev-probe'),
  now(),
  'an owner update refreshes server_updated_at to now()'
);

-- Capacity user C fills the 100-project cap; the 101st insert is rejected.
insert into public.projects (user_id, id, name, created_at_ms, updated_at_ms)
select
  '20000000-0000-0000-0000-000000000003',
  'cap-' || n,
  'Capacity ' || n,
  1,
  1
from generate_series(1, 100) as series(n);

select throws_ok(
  $$insert into public.projects (user_id, id, name, created_at_ms, updated_at_ms)
    values ('20000000-0000-0000-0000-000000000003', 'cap-overflow', 'Overflow', 1, 1)$$,
  '23514',
  null,
  'the 101st backed-up project for one account is rejected'
);

-- Column bounds are enforced by check constraints, not only by the client.
select throws_ok(
  format(
    $$insert into public.projects (user_id, id, name, notes, created_at_ms, updated_at_ms)
      values ('20000000-0000-0000-0000-000000000001', 'too-many-notes', 'Notes', %L, 1, 1)$$,
    repeat('x', 10001)
  ),
  '23514',
  null,
  'notes longer than 10,000 characters are rejected'
);
select throws_ok(
  format(
    $$insert into public.projects (user_id, id, name, created_at_ms, updated_at_ms)
      values ('20000000-0000-0000-0000-000000000001', 'too-long-name', %L, 1, 1)$$,
    repeat('n', 201)
  ),
  '23514',
  null,
  'a name longer than 200 characters is rejected'
);
select throws_ok(
  $$insert into public.projects (user_id, id, name, documents, created_at_ms, updated_at_ms)
    values (
      '20000000-0000-0000-0000-000000000001',
      'too-many-docs',
      'Docs',
      (select jsonb_agg(jsonb_build_object('id', n)) from generate_series(1, 65) as series(n)),
      1,
      1
    )$$,
  '23514',
  null,
  'a documents array with more than 64 entries is rejected'
);

-- Storage RLS rejects an object written under another user's folder prefix.
set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object('sub', '20000000-0000-0000-0000-000000000001', 'role', 'authenticated')::text,
  true
);
do $$
begin
  begin
    insert into storage.objects (bucket_id, name)
    values (
      'project-files',
      '20000000-0000-0000-0000-000000000002/proj/doc'
    );
    perform set_config('gimpshop_test.storage_foreign_rejected', 'false', true);
  exception
    when insufficient_privilege then
      perform set_config('gimpshop_test.storage_foreign_rejected', 'true', true);
  end;
end;
$$;
reset role;

select is(
  current_setting('gimpshop_test.storage_foreign_rejected'),
  'true',
  'a storage object under another user''s folder prefix is rejected by RLS'
);

select * from finish();
rollback;
