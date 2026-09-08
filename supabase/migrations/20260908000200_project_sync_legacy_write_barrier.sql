-- Cloud backup protocol v2 legacy mutation barrier.
--
-- This migration is intentionally atomic and fail closed. The capability row
-- flips only after broad table/Storage mutation authority is gone, the exact
-- operation-qualified policies exist, and grants have been asserted.

begin;

revoke all on table public.projects from authenticated;
grant select on table public.projects to authenticated;

drop policy if exists projects_insert_own on public.projects;
drop policy if exists projects_update_own on public.projects;
drop policy if exists projects_delete_own on public.projects;

drop policy if exists project_files_insert_own on storage.objects;
drop policy if exists project_files_update_own on storage.objects;
drop policy if exists project_files_delete_own on storage.objects;

create policy project_files_insert_v2_exact
on storage.objects for insert to authenticated
with check (
  bucket_id = 'project-files'
  and (storage.foldername(name))[1] = (select auth.uid())::text
  and public.project_backup_can_upload_v2(name)
);

create policy project_files_delete_v2_exact
on storage.objects for delete to authenticated
using (
  bucket_id = 'project-files'
  and (storage.foldername(name))[1] = (select auth.uid())::text
  and public.project_backup_can_delete_v2(name)
);

grant execute on function public.begin_project_backup_write_v2(jsonb) to authenticated;
grant execute on function public.commit_project_backup_write_v2(uuid, jsonb) to authenticated;
grant execute on function public.abandon_project_backup_write_v2(uuid) to authenticated;
grant execute on function public.delete_project_backup_v2(jsonb) to authenticated;
grant execute on function public.list_project_backup_cleanup_v2(integer) to authenticated;
grant execute on function public.complete_project_backup_cleanup_v2(uuid) to authenticated;
grant execute on function public.project_backup_can_upload_v2(text) to authenticated;
grant execute on function public.project_backup_can_delete_v2(text) to authenticated;

do $$
declare
  v_unexpected_policy_count integer;
  v_missing_policy_count integer;
  v_direct_mutation_grants integer;
  v_missing_function_grants integer;
begin
  select count(*) into v_unexpected_policy_count
  from pg_policies
  where schemaname = 'storage'
    and tablename = 'objects'
    and policyname in (
      'project_files_insert_own',
      'project_files_update_own',
      'project_files_delete_own'
    );
  if v_unexpected_policy_count <> 0 then
    raise exception 'project_backup_legacy_storage_policy_remains';
  end if;

  select count(*) into v_missing_policy_count
  from (values
    ('public', 'projects', 'projects_select_own', 'SELECT'),
    ('storage', 'objects', 'project_files_select_own', 'SELECT'),
    ('storage', 'objects', 'project_files_insert_v2_exact', 'INSERT'),
    ('storage', 'objects', 'project_files_delete_v2_exact', 'DELETE')
  ) as required(schemaname, tablename, policyname, command)
  where not exists (
    select 1
    from pg_policies as policy
    where policy.schemaname = required.schemaname
      and policy.tablename = required.tablename
      and policy.policyname = required.policyname
      and policy.cmd = required.command
  );
  if v_missing_policy_count <> 0 then
    raise exception 'project_backup_required_policy_missing';
  end if;

  select count(*) into v_direct_mutation_grants
  from information_schema.role_table_grants
  where grantee = 'authenticated'
    and table_schema = 'public'
    and table_name = 'projects'
    and privilege_type in ('INSERT', 'UPDATE', 'DELETE');
  v_direct_mutation_grants := v_direct_mutation_grants + (
    select count(*)
    from information_schema.role_column_grants
    where grantee = 'authenticated'
      and table_schema = 'public'
      and table_name = 'projects'
      and privilege_type in ('INSERT', 'UPDATE')
  );
  if v_direct_mutation_grants <> 0 then
    raise exception 'project_backup_direct_project_mutation_grant_remains';
  end if;

  select count(*) into v_missing_function_grants
  from (values
    ('begin_project_backup_write_v2(jsonb)'),
    ('commit_project_backup_write_v2(uuid,jsonb)'),
    ('abandon_project_backup_write_v2(uuid)'),
    ('delete_project_backup_v2(jsonb)'),
    ('list_project_backup_cleanup_v2(integer)'),
    ('complete_project_backup_cleanup_v2(uuid)'),
    ('project_backup_can_upload_v2(text)'),
    ('project_backup_can_delete_v2(text)')
  ) as required(signature)
  where not has_function_privilege(
    'authenticated',
    'public.' || required.signature,
    'EXECUTE'
  );
  if v_missing_function_grants <> 0 then
    raise exception 'project_backup_v2_function_grant_missing';
  end if;
end;
$$;

update public.project_backup_protocol_state
set legacy_mutations_denied = true,
    updated_at = clock_timestamp()
where singleton and protocol_version = 2;

commit;
