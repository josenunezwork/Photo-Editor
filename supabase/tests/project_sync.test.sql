begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

-- Final-state schema, RLS, policies, and grants.
select has_column('public', 'projects', 'backup_generation', 'projects has a server generation');
select has_table('public', 'project_backup_fences', 'persistent project fences exist');
select has_table('public', 'project_backup_operations', 'one operation ledger exists');
select has_table('public', 'project_backup_upload_items', 'exact upload manifest exists');
select has_table('public', 'project_backup_cleanup_items', 'retryable cleanup inventory exists');
select has_table('public', 'project_backup_protocol_state', 'protocol barrier state exists');
select is(
  (select count(*) from pg_class where oid in (
    'public.project_backup_fences'::regclass,
    'public.project_backup_operations'::regclass,
    'public.project_backup_upload_items'::regclass,
    'public.project_backup_cleanup_items'::regclass,
    'public.project_backup_protocol_state'::regclass
  ) and relrowsecurity),
  5::bigint,
  'all protocol tables have RLS enabled'
);
select ok(
  not has_table_privilege('authenticated', 'public.project_backup_fences', 'SELECT')
  and not has_table_privilege('authenticated', 'public.project_backup_operations', 'SELECT')
  and not has_table_privilege('authenticated', 'public.project_backup_upload_items', 'SELECT')
  and not has_table_privilege('authenticated', 'public.project_backup_cleanup_items', 'SELECT'),
  'authenticated users have no direct protocol-table reads'
);
select ok(
  has_table_privilege('authenticated', 'public.projects', 'SELECT')
  and not has_table_privilege('authenticated', 'public.projects', 'INSERT')
  and not has_table_privilege('authenticated', 'public.projects', 'UPDATE')
  and not has_table_privilege('authenticated', 'public.projects', 'DELETE'),
  'legacy project mutations are revoked while owner reads remain'
);
select ok(
  exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'projects' and policyname = 'projects_select_own')
  and not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'projects' and policyname in ('projects_insert_own', 'projects_update_own', 'projects_delete_own')),
  'only owner project SELECT policy remains'
);
select ok(
  exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'project_files_select_own')
  and exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'project_files_insert_v2_exact')
  and exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'project_files_delete_v2_exact')
  and not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname in ('project_files_insert_own', 'project_files_update_own', 'project_files_delete_own')),
  'Storage keeps owner reads and only exact v2 mutations'
);
select is(
  public.get_project_backup_protocol_v2(),
  jsonb_build_object(
    'protocolVersion', 2, 'legacyMutationsDenied', true,
    'maxManifestItems', 64, 'maxObjectBytes', 52428800,
    'prepareTtlSeconds', 900, 'idempotencyRetentionSeconds', 2592000
  ),
  'capability flips to the exact v2 barrier contract'
);

insert into auth.users (
  id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
)
select
  ('30000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid,
  'authenticated', 'authenticated', 'project-v2-' || n || '@example.test',
  '', clock_timestamp(), '{}'::jsonb, '{}'::jsonb, clock_timestamp(), clock_timestamp()
from generate_series(1, 5) as users(n);

-- The S1a mirror remains defense in depth for privileged maintenance DML.
insert into public.projects (user_id, id, name, created_at_ms, updated_at_ms)
values ('30000000-0000-4000-8000-000000000001', 'mirror', 'Mirror', 1, 1);
select is(
  (select jsonb_build_object('generation', f.generation, 'rev', f.rev, 'exists', f.project_exists) from public.project_backup_fences f
   where f.user_id = '30000000-0000-4000-8000-000000000001' and f.project_id = 'mirror'),
  (select jsonb_build_object('generation', p.backup_generation, 'rev', p.rev, 'exists', true) from public.projects p
   where p.user_id = '30000000-0000-4000-8000-000000000001' and p.id = 'mirror'),
  'legacy insert mirrors the active generation and revision'
);
update public.projects set name = 'Mirror two'
where user_id = '30000000-0000-4000-8000-000000000001' and id = 'mirror';
select is(
  (select rev from public.project_backup_fences
   where user_id = '30000000-0000-4000-8000-000000000001' and project_id = 'mirror'),
  2::bigint,
  'legacy update mirrors one revision advance'
);
select set_config('gimpshop_test.old_generation', (
  select backup_generation::text from public.projects
  where user_id = '30000000-0000-4000-8000-000000000001' and id = 'mirror'
), true);
delete from public.projects
where user_id = '30000000-0000-4000-8000-000000000001' and id = 'mirror';
select ok((
  select not project_exists and rev = 3
    and generation::text <> current_setting('gimpshop_test.old_generation')
  from public.project_backup_fences
  where user_id = '30000000-0000-4000-8000-000000000001' and project_id = 'mirror'
), 'legacy delete leaves a rotated generation tombstone');

-- Historical rows could satisfy the legacy table constraint while carrying an
-- archived entry without enough information to derive a safe object path.
insert into public.projects (user_id, id, name, documents, created_at_ms, updated_at_ms)
values
  ('30000000-0000-4000-8000-000000000002', 'legacy-bad-repair', 'Repair', '[{"archived":true}]'::jsonb, 1, 1),
  ('30000000-0000-4000-8000-000000000002', 'legacy-bad-delete', 'Delete', jsonb_build_array(jsonb_build_object(
    'id', 'doc', 'archived', true,
    'archive', jsonb_build_object(
      'version', 'v2', 'path', repeat('x', 513), 'sha256', repeat('a', 64),
      'byteLength', 1e100000::numeric
    )
  )), 1, 1);
select set_config('gimpshop_test.legacy_repair_generation', (
  select backup_generation::text from public.projects
  where user_id = '30000000-0000-4000-8000-000000000002' and id = 'legacy-bad-repair'
), true);
select set_config('gimpshop_test.legacy_delete_generation', (
  select backup_generation::text from public.projects
  where user_id = '30000000-0000-4000-8000-000000000002' and id = 'legacy-bad-delete'
), true);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"30000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
select public.begin_project_backup_write_v2(jsonb_build_object(
  'version', 'project-backup-write-v2', 'operationId', 'e1000000-0000-4000-8000-000000000001',
  'projectId', 'legacy-bad-repair',
  'expected', jsonb_build_object('generation', current_setting('gimpshop_test.legacy_repair_generation'), 'rev', 1, 'exists', true),
  'explicitCreate', false, 'manifest', '[]'::jsonb
));
select set_config('gimpshop_test.legacy_repair', public.commit_project_backup_write_v2(
  'e1000000-0000-4000-8000-000000000001',
  jsonb_build_object(
    'id', 'legacy-bad-repair', 'name', 'Repaired', 'notes', '', 'colorTag', null,
    'documents', '[]'::jsonb, 'createdAtMs', 1, 'updatedAtMs', 2
  )
)::text, true);
select set_config('gimpshop_test.legacy_delete', public.delete_project_backup_v2(jsonb_build_object(
  'version', 'project-backup-delete-v2', 'operationId', 'e2000000-0000-4000-8000-000000000001',
  'projectId', 'legacy-bad-delete',
  'expected', jsonb_build_object('generation', current_setting('gimpshop_test.legacy_delete_generation'), 'rev', 1, 'exists', true)
))::text, true);
reset role;
select is(current_setting('gimpshop_test.legacy_repair')::jsonb ->> 'outcome', 'committed', 'v2 commit repairs a malformed legacy archived entry');
select is(current_setting('gimpshop_test.legacy_delete')::jsonb ->> 'outcome', 'deleted', 'v2 delete removes a malformed legacy archived entry');
select is(jsonb_array_length(current_setting('gimpshop_test.legacy_delete')::jsonb -> 'cleanupPaths'), 0, 'malformed legacy entries never create arbitrary cleanup authority');

-- Anonymous RPC use, old table DML, and old stable-path Storage writes fail closed.
set local role anon;
do $$
begin
  begin
    perform public.begin_project_backup_write_v2('{}'::jsonb);
    perform set_config('gimpshop_test.anon_denied', 'false', true);
  exception when insufficient_privilege then
    perform set_config('gimpshop_test.anon_denied', 'true', true);
  end;
end;
$$;
reset role;
select is(current_setting('gimpshop_test.anon_denied'), 'true', 'anonymous mutation RPC is denied');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"30000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
do $$
declare
  v_insert boolean := false;
  v_update boolean := false;
  v_delete boolean := false;
  v_storage boolean := false;
begin
  begin
    insert into public.projects (user_id, id, name, created_at_ms, updated_at_ms)
    values ('30000000-0000-4000-8000-000000000001', 'old-client', 'Old', 1, 1);
  exception when insufficient_privilege then v_insert := true; end;
  begin update public.projects set name = 'Old update' where id = 'old-client';
  exception when insufficient_privilege then v_update := true; end;
  begin delete from public.projects where id = 'old-client';
  exception when insufficient_privilege then v_delete := true; end;
  begin
    insert into storage.objects (bucket_id, name, metadata)
    values ('project-files', '30000000-0000-4000-8000-000000000001/old-client/doc', '{"size":3}'::jsonb);
  exception when insufficient_privilege then v_storage := true; end;
  perform set_config(
    'gimpshop_test.old_dml',
    jsonb_build_array(v_insert, v_update, v_delete, v_storage)::text,
    true
  );
end;
$$;
reset role;
select is(
  current_setting('gimpshop_test.old_dml')::jsonb,
  '[true,true,true,true]'::jsonb,
  'old project and stable-path mutations are denied'
);

-- First create, exact replay, and divergent operation-id replay.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"30000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select set_config('gimpshop_test.begin_one', public.begin_project_backup_write_v2(jsonb_build_object(
  'version', 'project-backup-write-v2',
  'operationId', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
  'projectId', 'alpha', 'expected', null, 'explicitCreate', true,
  'manifest', jsonb_build_array(jsonb_build_object(
    'documentId', 'doc-one', 'sha256', repeat('a', 64), 'byteLength', 3
  ))
))::text, true);
select set_config('gimpshop_test.path_one', current_setting('gimpshop_test.begin_one')::jsonb #>> '{uploads,0,path}', true);
select set_config('gimpshop_test.begin_replay', public.begin_project_backup_write_v2(jsonb_build_object(
  'version', 'project-backup-write-v2',
  'operationId', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
  'projectId', 'alpha', 'expected', null, 'explicitCreate', true,
  'manifest', jsonb_build_array(jsonb_build_object(
    'documentId', 'doc-one', 'sha256', repeat('a', 64), 'byteLength', 3
  ))
))::text, true);
select set_config('gimpshop_test.begin_mismatch', public.begin_project_backup_write_v2(jsonb_build_object(
  'version', 'project-backup-write-v2',
  'operationId', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
  'projectId', 'alpha', 'expected', null, 'explicitCreate', true, 'manifest', '[]'::jsonb
))::text, true);
reset role;
select is(current_setting('gimpshop_test.begin_one')::jsonb ->> 'outcome', 'ready', 'first explicit create is prepared');
select alike(
  current_setting('gimpshop_test.path_one'),
  '30000000-0000-4000-8000-000000000001/v2/alpha/%/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1/doc-one/%',
  'begin derives the immutable owner/generation/operation path'
);
select is(
  current_setting('gimpshop_test.begin_replay')::jsonb #>> '{uploads,0,path}',
  current_setting('gimpshop_test.path_one'),
  'exact begin replay returns the same path'
);
select is(current_setting('gimpshop_test.begin_mismatch')::jsonb ->> 'outcome', 'operation_mismatch', 'divergent begin replay is rejected');

-- Exact Storage policy: admitted INSERT only, never UPDATE or arbitrary INSERT.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"30000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
insert into storage.objects (bucket_id, name, metadata)
values ('project-files', current_setting('gimpshop_test.path_one'), '{"size":3}'::jsonb);
do $$
declare
  v_wrong boolean := false;
  v_update boolean := false;
  v_update_rows bigint := 0;
begin
  begin
    insert into storage.objects (bucket_id, name, metadata)
    values ('project-files', '30000000-0000-4000-8000-000000000001/v2/alpha/wrong', '{"size":3}'::jsonb);
  exception when insufficient_privilege then v_wrong := true; end;
  begin
    update storage.objects set name = name || '-changed'
    where bucket_id = 'project-files' and name = current_setting('gimpshop_test.path_one');
    get diagnostics v_update_rows = row_count;
    v_update := v_update_rows = 0;
  exception when insufficient_privilege then v_update := true; end;
  perform set_config('gimpshop_test.storage_exact', jsonb_build_array(v_wrong, v_update)::text, true);
end;
$$;
reset role;
select is(
  current_setting('gimpshop_test.storage_exact')::jsonb,
  '[true,true]'::jsonb,
  'Storage rejects unmanifested INSERT and every UPDATE'
);

-- Commit verifies the exact object row and persists the archive reference.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"30000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select set_config('gimpshop_test.metadata_one', jsonb_build_object(
  'id', 'alpha', 'name', 'Alpha', 'notes', '', 'colorTag', null,
  'documents', jsonb_build_array(jsonb_build_object(
    'id', 'doc-one', 'title', 'One', 'width', 10, 'height', 10, 'layerCount', 1,
    'addedAt', 1, 'kind', 'snapshot', 'archived', true, 'thumbnail', null,
    'archive', jsonb_build_object(
      'version', 'v2', 'path', current_setting('gimpshop_test.path_one'),
      'sha256', repeat('a', 64), 'byteLength', 3
    )
  )), 'createdAtMs', 1000, 'updatedAtMs', 1000
)::text, true);
select set_config('gimpshop_test.commit_one', public.commit_project_backup_write_v2(
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', current_setting('gimpshop_test.metadata_one')::jsonb
)::text, true);
select set_config('gimpshop_test.commit_replay', public.commit_project_backup_write_v2(
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', current_setting('gimpshop_test.metadata_one')::jsonb
)::text, true);
select set_config('gimpshop_test.commit_mismatch', public.commit_project_backup_write_v2(
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
  jsonb_set(current_setting('gimpshop_test.metadata_one')::jsonb, '{name}', '"Changed"'::jsonb)
)::text, true);
select set_config('gimpshop_test.begin_terminal_replay', public.begin_project_backup_write_v2(jsonb_build_object(
  'version', 'project-backup-write-v2',
  'operationId', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
  'projectId', 'alpha', 'expected', null, 'explicitCreate', true,
  'manifest', jsonb_build_array(jsonb_build_object(
    'documentId', 'doc-one', 'sha256', repeat('a', 64), 'byteLength', 3
  ))
))::text, true);
reset role;
select is(current_setting('gimpshop_test.commit_one')::jsonb ->> 'outcome', 'committed', 'prepared create commits');
select is((current_setting('gimpshop_test.commit_one')::jsonb ->> 'rev')::bigint, 1::bigint, 'first create advances revision once');
select is(current_setting('gimpshop_test.commit_replay')::jsonb, current_setting('gimpshop_test.commit_one')::jsonb, 'exact commit replay returns stored result');
select is(
  current_setting('gimpshop_test.begin_terminal_replay')::jsonb,
  current_setting('gimpshop_test.commit_one')::jsonb,
  'exact begin replay returns the stored terminal write result'
);
select ok(
  not (current_setting('gimpshop_test.commit_one')::jsonb ? 'project'),
  'terminal replay stores no historical project metadata'
);
select is(current_setting('gimpshop_test.commit_mismatch')::jsonb ->> 'outcome', 'operation_mismatch', 'divergent commit replay is rejected');
select is(
  (select jsonb_build_object('generation', f.generation, 'rev', f.rev, 'exists', f.project_exists) from public.project_backup_fences f
   where f.user_id = '30000000-0000-4000-8000-000000000001' and f.project_id = 'alpha'),
  (select jsonb_build_object('generation', p.backup_generation, 'rev', p.rev, 'exists', true) from public.projects p
   where p.user_id = '30000000-0000-4000-8000-000000000001' and p.id = 'alpha'),
  'committed project and persistent fence match'
);

-- Both initial begin-write conflict branches match the client's exact wire contract.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"30000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select set_config('gimpshop_test.create_conflict', public.begin_project_backup_write_v2(jsonb_build_object(
  'version', 'project-backup-write-v2',
  'operationId', 'a9000000-0000-4000-8000-000000000001',
  'projectId', 'alpha', 'expected', null, 'explicitCreate', true,
  'manifest', '[]'::jsonb
))::text, true);
select set_config('gimpshop_test.create_conflict_replay', public.begin_project_backup_write_v2(jsonb_build_object(
  'version', 'project-backup-write-v2',
  'operationId', 'a9000000-0000-4000-8000-000000000001',
  'projectId', 'alpha', 'expected', null, 'explicitCreate', true,
  'manifest', '[]'::jsonb
))::text, true);
select set_config('gimpshop_test.fence_conflict', public.begin_project_backup_write_v2(jsonb_build_object(
  'version', 'project-backup-write-v2',
  'operationId', 'a9000000-0000-4000-8000-000000000002',
  'projectId', 'alpha',
  'expected', jsonb_build_object(
    'generation', (select backup_generation::text from public.projects where user_id = auth.uid() and id = 'alpha'),
    'rev', 0,
    'exists', true
  ),
  'explicitCreate', false,
  'manifest', '[]'::jsonb
))::text, true);
select set_config('gimpshop_test.fence_conflict_replay', public.begin_project_backup_write_v2(jsonb_build_object(
  'version', 'project-backup-write-v2',
  'operationId', 'a9000000-0000-4000-8000-000000000002',
  'projectId', 'alpha',
  'expected', jsonb_build_object(
    'generation', (select backup_generation::text from public.projects where user_id = auth.uid() and id = 'alpha'),
    'rev', 0,
    'exists', true
  ),
  'explicitCreate', false,
  'manifest', '[]'::jsonb
))::text, true);
reset role;
select is(
  current_setting('gimpshop_test.create_conflict')::jsonb,
  jsonb_build_object(
    'outcome', 'conflict',
    'operationId', 'a9000000-0000-4000-8000-000000000001',
    'current', jsonb_build_object(
      'generation', (select backup_generation::text from public.projects
        where user_id = '30000000-0000-4000-8000-000000000001' and id = 'alpha'),
      'rev', 1,
      'exists', true
    ),
    'cleanupPaths', '[]'::jsonb
  ),
  'explicit-create begin conflict has the exact client wire shape'
);
select is(
  current_setting('gimpshop_test.fence_conflict')::jsonb,
  jsonb_build_object(
    'outcome', 'conflict',
    'operationId', 'a9000000-0000-4000-8000-000000000002',
    'current', jsonb_build_object(
      'generation', (select backup_generation::text from public.projects
        where user_id = '30000000-0000-4000-8000-000000000001' and id = 'alpha'),
      'rev', 1,
      'exists', true
    ),
    'cleanupPaths', '[]'::jsonb
  ),
  'stale-fence begin conflict has the exact client wire shape'
);
select is(
  current_setting('gimpshop_test.create_conflict_replay')::jsonb,
  current_setting('gimpshop_test.create_conflict')::jsonb,
  'explicit-create begin conflict exact replay preserves the client wire shape'
);
select is(
  current_setting('gimpshop_test.fence_conflict_replay')::jsonb,
  current_setting('gimpshop_test.fence_conflict')::jsonb,
  'stale-fence begin conflict exact replay preserves the client wire shape'
);

-- Stranger isolation covers metadata and operation-qualified paths.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"30000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
select set_config('gimpshop_test.stranger_projects', (select count(*)::text from public.projects where id = 'alpha'), true);
select set_config('gimpshop_test.stranger_path', public.project_backup_can_upload_v2(current_setting('gimpshop_test.path_one'))::text, true);
reset role;
select is(current_setting('gimpshop_test.stranger_projects'), '0', 'project SELECT remains owner isolated');
select is(current_setting('gimpshop_test.stranger_path'), 'false', 'another account cannot use an admitted path');

-- Equal timestamp exact payload is current; divergent payload conflicts.
select set_config('gimpshop_test.alpha_generation', (
  select backup_generation::text from public.projects
  where user_id = '30000000-0000-4000-8000-000000000001' and id = 'alpha'
), true);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"30000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select public.begin_project_backup_write_v2(jsonb_build_object(
  'version', 'project-backup-write-v2', 'operationId', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
  'projectId', 'alpha', 'expected', jsonb_build_object('generation', current_setting('gimpshop_test.alpha_generation'), 'rev', 1, 'exists', true),
  'explicitCreate', false, 'manifest', '[]'::jsonb
));
select set_config('gimpshop_test.equal_current', public.commit_project_backup_write_v2(
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2', current_setting('gimpshop_test.metadata_one')::jsonb
)::text, true);
select public.begin_project_backup_write_v2(jsonb_build_object(
  'version', 'project-backup-write-v2', 'operationId', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3',
  'projectId', 'alpha', 'expected', jsonb_build_object('generation', current_setting('gimpshop_test.alpha_generation'), 'rev', 1, 'exists', true),
  'explicitCreate', false, 'manifest', '[]'::jsonb
));
select set_config('gimpshop_test.equal_conflict', public.commit_project_backup_write_v2(
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3',
  jsonb_set(current_setting('gimpshop_test.metadata_one')::jsonb, '{name}', '"Divergent"'::jsonb)
)::text, true);
reset role;
select is(current_setting('gimpshop_test.equal_current')::jsonb ->> 'outcome', 'current', 'equal timestamp identical payload is current');
select is(current_setting('gimpshop_test.equal_conflict')::jsonb ->> 'outcome', 'conflict', 'equal timestamp divergent payload conflicts');
select is((select rev from public.projects where user_id = '30000000-0000-4000-8000-000000000001' and id = 'alpha'), 1::bigint, 'equal timestamp does not advance revision');

-- Decreasing timestamp rejection and explicit abandon.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"30000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select public.begin_project_backup_write_v2(jsonb_build_object(
  'version', 'project-backup-write-v2', 'operationId', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4',
  'projectId', 'alpha', 'expected', jsonb_build_object('generation', current_setting('gimpshop_test.alpha_generation'), 'rev', 1, 'exists', true),
  'explicitCreate', false, 'manifest', '[]'::jsonb
));
do $$
begin
  begin
    perform public.commit_project_backup_write_v2(
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4',
      jsonb_set(current_setting('gimpshop_test.metadata_one')::jsonb, '{updatedAtMs}', '999'::jsonb)
    );
    perform set_config('gimpshop_test.decreasing', 'false', true);
  exception when check_violation then perform set_config('gimpshop_test.decreasing', 'true', true); end;
end;
$$;
select public.abandon_project_backup_write_v2('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4');
reset role;
select is(current_setting('gimpshop_test.decreasing'), 'true', 'decreasing client timestamp is rejected');

-- Delete rotates the fence, invalidates a prepared writer, and cannot resurrect.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"30000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select public.begin_project_backup_write_v2(jsonb_build_object(
  'version', 'project-backup-write-v2', 'operationId', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa5',
  'projectId', 'alpha', 'expected', jsonb_build_object('generation', current_setting('gimpshop_test.alpha_generation'), 'rev', 1, 'exists', true),
  'explicitCreate', false, 'manifest', '[]'::jsonb
));
select set_config('gimpshop_test.delete_one', public.delete_project_backup_v2(jsonb_build_object(
  'version', 'project-backup-delete-v2', 'operationId', 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1',
  'projectId', 'alpha', 'expected', jsonb_build_object('generation', current_setting('gimpshop_test.alpha_generation'), 'rev', 1, 'exists', true)
))::text, true);
select set_config('gimpshop_test.stale_commit', public.commit_project_backup_write_v2(
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa5',
  jsonb_set(current_setting('gimpshop_test.metadata_one')::jsonb, '{updatedAtMs}', '2000'::jsonb)
)::text, true);
select set_config(
  'gimpshop_test.stale_abandon',
  public.abandon_project_backup_write_v2('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa5')::text,
  true
);
select set_config('gimpshop_test.delete_replay', public.delete_project_backup_v2(jsonb_build_object(
  'version', 'project-backup-delete-v2', 'operationId', 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1',
  'projectId', 'alpha', 'expected', jsonb_build_object('generation', current_setting('gimpshop_test.alpha_generation'), 'rev', 1, 'exists', true)
))::text, true);
reset role;
select is(current_setting('gimpshop_test.delete_one')::jsonb ->> 'outcome', 'deleted', 'exact delete succeeds');
select is(current_setting('gimpshop_test.stale_commit')::jsonb ->> 'outcome', 'conflict', 'delete terminally invalidates a prepared writer');
select is(current_setting('gimpshop_test.stale_abandon')::jsonb ->> 'outcome', 'current', 'abandon reports current after another operation terminally invalidates a writer');
select is((select count(*) from public.projects where user_id = '30000000-0000-4000-8000-000000000001' and id = 'alpha'), 0::bigint, 'stale commit cannot resurrect the row');
select is(current_setting('gimpshop_test.delete_replay')::jsonb, current_setting('gimpshop_test.delete_one')::jsonb, 'exact delete replay returns stored result');
select ok(
  current_setting('gimpshop_test.delete_one')::jsonb ->> 'generation' <> current_setting('gimpshop_test.alpha_generation')
  and (current_setting('gimpshop_test.delete_one')::jsonb ->> 'rev')::bigint = 2,
  'delete rotates generation and advances revision once'
);

-- Recreate requires the tombstone fence and continues monotonic revision.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"30000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select public.begin_project_backup_write_v2(jsonb_build_object(
  'version', 'project-backup-write-v2', 'operationId', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa6',
  'projectId', 'alpha', 'expected', jsonb_build_object(
    'generation', current_setting('gimpshop_test.delete_one')::jsonb ->> 'generation', 'rev', 2, 'exists', false
  ), 'explicitCreate', true, 'manifest', '[]'::jsonb
));
select set_config('gimpshop_test.recreate', public.commit_project_backup_write_v2(
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa6',
  jsonb_build_object(
    'id', 'alpha', 'name', 'Alpha recreated', 'notes', '', 'colorTag', null,
    'documents', '[]'::jsonb, 'createdAtMs', 3000, 'updatedAtMs', 3000
  )
)::text, true);
reset role;
select is((current_setting('gimpshop_test.recreate')::jsonb ->> 'rev')::bigint, 3::bigint, 'recreate advances from tombstone revision');
select is((select rev from public.project_backup_fences where user_id = '30000000-0000-4000-8000-000000000001' and project_id = 'alpha'), 3::bigint, 'recreated row and fence retain monotonic revision');

-- Abandon produces cleanup; completion waits for exact Storage absence.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"30000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select set_config('gimpshop_test.abandon_begin', public.begin_project_backup_write_v2(jsonb_build_object(
  'version', 'project-backup-write-v2', 'operationId', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1',
  'projectId', 'cleanup', 'expected', null, 'explicitCreate', true,
  'manifest', jsonb_build_array(jsonb_build_object('documentId', 'doc', 'sha256', repeat('b', 64), 'byteLength', 4))
))::text, true);
insert into storage.objects (bucket_id, name, metadata)
values ('project-files', current_setting('gimpshop_test.abandon_begin')::jsonb #>> '{uploads,0,path}', '{"size":4}'::jsonb);
select set_config('gimpshop_test.abandoned', public.abandon_project_backup_write_v2('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1')::text, true);
select set_config('gimpshop_test.cleanup_pending', public.complete_project_backup_cleanup_v2('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1')::text, true);
-- `storage.protect_delete()` (storage migration `0055-prevent-direct-deletes.sql`) raises 42501 on any
-- direct delete from `storage.objects` unless `storage.allow_delete_query` is the string 'true'; that
-- setting is the bypass the migration itself defines. This assertion needs exact object absence, which
-- the Storage API cannot produce from inside the suite's transaction, so the flag is opened with `set
-- local` and closed again on the next statement: the fence still covers every later delete in the file,
-- and the trigger itself is never disabled or dropped.
set local storage.allow_delete_query = 'true';
delete from storage.objects
where bucket_id = 'project-files' and name = current_setting('gimpshop_test.abandon_begin')::jsonb #>> '{uploads,0,path}';
set local storage.allow_delete_query = 'false';
select set_config('gimpshop_test.cleanup_done', public.complete_project_backup_cleanup_v2('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1')::text, true);
reset role;
select is(current_setting('gimpshop_test.abandoned')::jsonb ->> 'outcome', 'abandoned', 'abandon records retryable cleanup');
select is(current_setting('gimpshop_test.cleanup_pending')::jsonb ->> 'outcome', 'pending', 'cleanup remains pending while object exists');
select is(current_setting('gimpshop_test.cleanup_done')::jsonb ->> 'outcome', 'cleaned', 'cleanup completes after exact object absence');
update public.project_backup_operations
set completed_at = clock_timestamp() - interval '31 days'
where user_id = '30000000-0000-4000-8000-000000000001'
  and operation_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"30000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select public.list_project_backup_cleanup_v2(100);
reset role;
select is(
  (select count(*) from public.project_backup_operations
   where user_id = '30000000-0000-4000-8000-000000000001'
     and operation_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1'),
  0::bigint,
  'a real abandoned write prunes after exact cleanup completes and retention elapses'
);

-- Strict validators reject unknown or incomplete metadata.
select is(public.project_backup_validate_metadata_v2('{"id":"bad"}'::jsonb), false, 'incomplete metadata is rejected');
select is(public.project_backup_validate_document_v2(jsonb_build_object(
  'id', 'doc', 'title', 'x', 'width', 1, 'height', 1, 'layerCount', 0,
  'addedAt', 0, 'kind', 'snapshot', 'archived', false, 'thumbnail', null, 'unknown', true
)), false, 'unknown document keys are rejected');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"30000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
do $$
declare v_duplicate boolean := false; v_oversize boolean := false;
begin
  begin
    perform public.begin_project_backup_write_v2(jsonb_build_object(
      'version', 'project-backup-write-v2', 'operationId', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2',
      'projectId', 'duplicate', 'expected', null, 'explicitCreate', true,
      'manifest', jsonb_build_array(
        jsonb_build_object('documentId', 'doc', 'sha256', repeat('c', 64), 'byteLength', 1),
        jsonb_build_object('documentId', 'doc', 'sha256', repeat('d', 64), 'byteLength', 1)
      )
    ));
  exception when invalid_parameter_value then v_duplicate := true; end;
  begin
    perform public.begin_project_backup_write_v2(jsonb_build_object(
      'version', 'project-backup-write-v2', 'operationId', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3',
      'projectId', 'oversize', 'expected', null, 'explicitCreate', true,
      'manifest', jsonb_build_array(jsonb_build_object(
        'documentId', 'doc', 'sha256', repeat('c', 64), 'byteLength', 52428801
      ))
    ));
  exception when invalid_parameter_value then v_oversize := true; end;
  perform set_config('gimpshop_test.bad_manifests', jsonb_build_array(v_duplicate, v_oversize)::text, true);
end;
$$;
reset role;
select is(
  current_setting('gimpshop_test.bad_manifests')::jsonb,
  '[true,true]'::jsonb,
  'duplicate and oversized manifests reject before admission'
);

-- Commit refuses a missing Storage object without consuming retry authority.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"30000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
select set_config('gimpshop_test.missing_begin', public.begin_project_backup_write_v2(jsonb_build_object(
  'version', 'project-backup-write-v2', 'operationId', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb4',
  'projectId', 'missing-object', 'expected', null, 'explicitCreate', true,
  'manifest', jsonb_build_array(jsonb_build_object('documentId', 'doc', 'sha256', repeat('e', 64), 'byteLength', 2))
))::text, true);
do $$
begin
  begin
    perform public.commit_project_backup_write_v2(
      'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb4',
      jsonb_build_object(
        'id', 'missing-object', 'name', 'Missing', 'notes', '', 'colorTag', null,
        'documents', jsonb_build_array(jsonb_build_object(
          'id', 'doc', 'title', 'Doc', 'width', 1, 'height', 1, 'layerCount', 1,
          'addedAt', 1, 'kind', 'snapshot', 'archived', true, 'thumbnail', null,
          'archive', jsonb_build_object(
            'version', 'v2',
            'path', current_setting('gimpshop_test.missing_begin')::jsonb #>> '{uploads,0,path}',
            'sha256', repeat('e', 64), 'byteLength', 2
          )
        )), 'createdAtMs', 1, 'updatedAtMs', 1
      )
    );
    perform set_config('gimpshop_test.missing_rejected', 'false', true);
  exception when check_violation then
    perform set_config('gimpshop_test.missing_rejected', 'true', true);
  end;
end;
$$;
select public.abandon_project_backup_write_v2('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb4');
reset role;
select is(current_setting('gimpshop_test.missing_rejected'), 'true', 'commit rejects a missing manifest object');

-- Expired prepares are denied and become discoverable cleanup during listing.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"30000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
select set_config('gimpshop_test.expired_begin', public.begin_project_backup_write_v2(jsonb_build_object(
  'version', 'project-backup-write-v2', 'operationId', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb5',
  'projectId', 'expired', 'expected', null, 'explicitCreate', true,
  'manifest', jsonb_build_array(jsonb_build_object('documentId', 'doc', 'sha256', repeat('f', 64), 'byteLength', 2))
))::text, true);
reset role;
update public.project_backup_operations
set created_at = clock_timestamp() - interval '20 minutes',
    expires_at = clock_timestamp() - interval '1 second'
where user_id = '30000000-0000-4000-8000-000000000002'
  and operation_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb5';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"30000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
select set_config('gimpshop_test.expired_cleanup', public.list_project_backup_cleanup_v2(100)::text, true);
reset role;
select is(
  (select state from public.project_backup_operations
   where user_id = '30000000-0000-4000-8000-000000000002'
     and operation_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb5'),
  'abandoned',
  'cleanup discovery terminalizes an expired prepared operation'
);
select ok(
  current_setting('gimpshop_test.expired_cleanup')::jsonb @> jsonb_build_array(jsonb_build_object(
    'operationId', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb5',
    'paths', jsonb_build_array(current_setting('gimpshop_test.expired_begin')::jsonb #>> '{uploads,0,path}')
  )),
  'expired manifest path remains discoverable for retryable cleanup'
);

-- Retention pruning keeps live cleanup, bounds fresh write-operation churn,
-- and admits new work after old cleanup becomes complete.
insert into public.project_backup_fences (user_id, project_id, generation, rev, project_exists)
values ('30000000-0000-4000-8000-000000000004', 'history', '44000000-0000-4000-8000-000000000001', 0, false);
insert into public.project_backup_operations (
  user_id, operation_id, project_id, kind, state, request_fingerprint,
  explicit_create, target_generation, target_rev, result_outcome,
  result_generation, result_rev, result_exists, result_payload,
  created_at, expires_at, completed_at
)
select
  '30000000-0000-4000-8000-000000000004', extensions.gen_random_uuid(),
  'history', 'write', 'conflict',
  extensions.digest(convert_to('recent-' || n, 'UTF8'), 'sha256'), false,
  '44000000-0000-4000-8000-000000000001', 0, 'conflict',
  '44000000-0000-4000-8000-000000000001', 0, false,
  jsonb_build_object('outcome', 'conflict', 'operationId', extensions.gen_random_uuid()::text,
    'current', jsonb_build_object('generation', '44000000-0000-4000-8000-000000000001', 'rev', 0, 'exists', false)),
  clock_timestamp(), clock_timestamp() + interval '15 minutes', clock_timestamp()
from generate_series(1, 4093) as churn(n);
insert into public.project_backup_operations (
  user_id, operation_id, project_id, kind, state, request_fingerprint,
  explicit_create, target_generation, target_rev, result_outcome,
  result_generation, result_rev, result_exists, result_payload,
  created_at, expires_at, completed_at
) values
  ('30000000-0000-4000-8000-000000000004', 'f1000000-0000-4000-8000-000000000001', 'history', 'write', 'abandoned',
   extensions.digest(convert_to('old-clean', 'UTF8'), 'sha256'), false, '44000000-0000-4000-8000-000000000001', 0,
   'abandoned', '44000000-0000-4000-8000-000000000001', 0, false,
   '{"outcome":"abandoned","operationId":"f1000000-0000-4000-8000-000000000001","cleanupPaths":[]}'::jsonb,
   clock_timestamp() - interval '31 days', clock_timestamp() - interval '31 days' + interval '15 minutes', clock_timestamp() - interval '31 days'),
  ('30000000-0000-4000-8000-000000000004', 'f1000000-0000-4000-8000-000000000002', 'history', 'write', 'abandoned',
   extensions.digest(convert_to('old-pending', 'UTF8'), 'sha256'), false, '44000000-0000-4000-8000-000000000001', 0,
   'abandoned', '44000000-0000-4000-8000-000000000001', 0, false,
   '{"outcome":"abandoned","operationId":"f1000000-0000-4000-8000-000000000002","cleanupPaths":["30000000-0000-4000-8000-000000000004/history/pending"]}'::jsonb,
   clock_timestamp() - interval '31 days', clock_timestamp() - interval '31 days' + interval '15 minutes', clock_timestamp() - interval '31 days'),
  ('30000000-0000-4000-8000-000000000004', 'f1000000-0000-4000-8000-000000000005', 'history', 'write', 'abandoned',
   extensions.digest(convert_to('old-upload', 'UTF8'), 'sha256'), false, '44000000-0000-4000-8000-000000000001', 0,
   'abandoned', '44000000-0000-4000-8000-000000000001', 0, false,
   '{"outcome":"abandoned","operationId":"f1000000-0000-4000-8000-000000000005","cleanupPaths":[]}'::jsonb,
   clock_timestamp() - interval '31 days', clock_timestamp() - interval '31 days' + interval '15 minutes', clock_timestamp() - interval '31 days');
insert into public.project_backup_cleanup_items (user_id, operation_id, object_path)
values (
  '30000000-0000-4000-8000-000000000004',
  'f1000000-0000-4000-8000-000000000002',
  '30000000-0000-4000-8000-000000000004/history/pending'
);
insert into public.project_backup_upload_items (
  user_id, operation_id, document_id, object_path, claimed_sha256, byte_count
) values (
  '30000000-0000-4000-8000-000000000004',
  'f1000000-0000-4000-8000-000000000005',
  'pending-upload',
  '30000000-0000-4000-8000-000000000004/v2/history/44000000-0000-4000-8000-000000000001/f1000000-0000-4000-8000-000000000005/pending-upload/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.gimpshop',
  repeat('a', 64),
  1
);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"30000000-0000-4000-8000-000000000004","role":"authenticated"}', true);
select public.list_project_backup_cleanup_v2(100);
reset role;
select is((select count(*) from public.project_backup_operations where user_id = '30000000-0000-4000-8000-000000000004' and operation_id = 'f1000000-0000-4000-8000-000000000001'), 0::bigint, 'terminal rows older than 30 days prune after cleanup is complete');
select is((select count(*) from public.project_backup_operations where user_id = '30000000-0000-4000-8000-000000000004' and operation_id = 'f1000000-0000-4000-8000-000000000002'), 1::bigint, 'old terminal rows with pending cleanup remain retained');
select is((select count(*) from public.project_backup_operations where user_id = '30000000-0000-4000-8000-000000000004' and operation_id = 'f1000000-0000-4000-8000-000000000005'), 1::bigint, 'old terminal rows with a pending upload remain retained');
insert into public.project_backup_operations (
  user_id, operation_id, project_id, kind, state, request_fingerprint,
  explicit_create, target_generation, target_rev, result_outcome,
  result_generation, result_rev, result_exists, result_payload,
  created_at, expires_at, completed_at
) values (
  '30000000-0000-4000-8000-000000000004', 'f1000000-0000-4000-8000-000000000004', 'history', 'write', 'conflict',
  extensions.digest(convert_to('cap-edge', 'UTF8'), 'sha256'), false, '44000000-0000-4000-8000-000000000001', 0,
  'conflict', '44000000-0000-4000-8000-000000000001', 0, false,
  '{"outcome":"conflict","operationId":"f1000000-0000-4000-8000-000000000004","current":{"generation":"44000000-0000-4000-8000-000000000001","rev":0,"exists":false}}'::jsonb,
  clock_timestamp(), clock_timestamp() + interval '15 minutes', clock_timestamp()
);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"30000000-0000-4000-8000-000000000004","role":"authenticated"}', true);
do $$
begin
  begin
    perform public.begin_project_backup_write_v2(jsonb_build_object(
      'version', 'project-backup-write-v2', 'operationId', 'f1000000-0000-4000-8000-000000000003',
      'projectId', 'history',
      'expected', jsonb_build_object('generation', '44000000-0000-4000-8000-000000000001', 'rev', 0, 'exists', false),
      'explicitCreate', true, 'manifest', '[]'::jsonb
    ));
    perform set_config('gimpshop_test.history_cap', 'false', true);
  exception when sqlstate '54000' then
    perform set_config('gimpshop_test.history_cap', 'true', true);
  end;
end;
$$;
reset role;
select is(current_setting('gimpshop_test.history_cap'), 'true', 'fresh write admission stops at 4096 retained write operations');
update public.project_backup_cleanup_items
set state = 'removed', removed_at = clock_timestamp()
where user_id = '30000000-0000-4000-8000-000000000004'
  and operation_id = 'f1000000-0000-4000-8000-000000000002';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"30000000-0000-4000-8000-000000000004","role":"authenticated"}', true);
select set_config('gimpshop_test.history_retry', public.begin_project_backup_write_v2(jsonb_build_object(
  'version', 'project-backup-write-v2', 'operationId', 'f1000000-0000-4000-8000-000000000003',
  'projectId', 'history',
  'expected', jsonb_build_object('generation', '44000000-0000-4000-8000-000000000001', 'rev', 0, 'exists', false),
  'explicitCreate', true, 'manifest', '[]'::jsonb
))::text, true);
reset role;
select is(current_setting('gimpshop_test.history_retry')::jsonb ->> 'outcome', 'ready', 'completed old cleanup permits pruning and fresh admission');
select is((select count(*) from public.project_backup_operations where user_id = '30000000-0000-4000-8000-000000000004' and operation_id = 'f1000000-0000-4000-8000-000000000005'), 1::bigint, 'fresh admission cannot prune an unresolved upload obligation');

-- Tombstones remain lifetime ABA fences. New IDs stop at 1024, while existing
-- fenced IDs remain writable and an active project remains deletable even when
-- the separate 1024-row delete history reserve is full.
insert into public.project_backup_fences (user_id, project_id, generation, rev, project_exists)
select '30000000-0000-4000-8000-000000000005', 'fence-' || n,
  extensions.gen_random_uuid(), 0, false
from generate_series(1, 1024) as fences(n);
select set_config('gimpshop_test.fence_one_generation', (
  select generation::text from public.project_backup_fences
  where user_id = '30000000-0000-4000-8000-000000000005' and project_id = 'fence-1'
), true);
select set_config('gimpshop_test.fence_two_generation', (
  select generation::text from public.project_backup_fences
  where user_id = '30000000-0000-4000-8000-000000000005' and project_id = 'fence-2'
), true);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"30000000-0000-4000-8000-000000000005","role":"authenticated"}', true);
do $$
begin
  begin
    perform public.begin_project_backup_write_v2(jsonb_build_object(
      'version', 'project-backup-write-v2', 'operationId', 'f2000000-0000-4000-8000-000000000001',
      'projectId', 'fence-new', 'expected', null, 'explicitCreate', true, 'manifest', '[]'::jsonb
    ));
    perform set_config('gimpshop_test.fence_cap', 'false', true);
  exception when sqlstate '54000' then
    perform set_config('gimpshop_test.fence_cap', 'true', true);
  end;
end;
$$;
select set_config('gimpshop_test.existing_fence_begin', public.begin_project_backup_write_v2(jsonb_build_object(
  'version', 'project-backup-write-v2', 'operationId', 'f2000000-0000-4000-8000-000000000002',
  'projectId', 'fence-1', 'expected', jsonb_build_object(
    'generation', current_setting('gimpshop_test.fence_one_generation'),
    'rev', 0, 'exists', false
  ), 'explicitCreate', true, 'manifest', '[]'::jsonb
))::text, true);
select set_config('gimpshop_test.existing_fence_commit', public.commit_project_backup_write_v2(
  'f2000000-0000-4000-8000-000000000002',
  jsonb_build_object('id', 'fence-1', 'name', 'Existing', 'notes', '', 'colorTag', null,
    'documents', '[]'::jsonb, 'createdAtMs', 1, 'updatedAtMs', 1)
)::text, true);
reset role;
select is(current_setting('gimpshop_test.fence_cap'), 'true', 'new project IDs stop at 1024 persistent fences');
select is(current_setting('gimpshop_test.existing_fence_commit')::jsonb ->> 'outcome', 'committed', 'existing tombstone IDs remain writable at the fence cap');
insert into public.project_backup_operations (
  user_id, operation_id, project_id, kind, state, request_fingerprint,
  explicit_create, target_generation, target_rev, result_outcome,
  result_generation, result_rev, result_exists, result_payload,
  created_at, expires_at, completed_at
)
select
  '30000000-0000-4000-8000-000000000005', extensions.gen_random_uuid(),
  'fence-2', 'delete', 'conflict', extensions.digest(convert_to('delete-' || n, 'UTF8'), 'sha256'), false,
  (select generation from public.project_backup_fences where user_id = '30000000-0000-4000-8000-000000000005' and project_id = 'fence-2'),
  0, 'conflict',
  (select generation from public.project_backup_fences where user_id = '30000000-0000-4000-8000-000000000005' and project_id = 'fence-2'),
  0, false, jsonb_build_object('outcome', 'conflict', 'operationId', extensions.gen_random_uuid()::text,
    'current', jsonb_build_object('generation', (select generation::text from public.project_backup_fences where user_id = '30000000-0000-4000-8000-000000000005' and project_id = 'fence-2'), 'rev', 0, 'exists', false),
    'cleanupPaths', '[]'::jsonb),
  clock_timestamp(), clock_timestamp() + interval '15 minutes', clock_timestamp()
from generate_series(1, 1024) as deletes(n);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"30000000-0000-4000-8000-000000000005","role":"authenticated"}', true);
do $$
begin
  begin
    perform public.delete_project_backup_v2(jsonb_build_object(
      'version', 'project-backup-delete-v2', 'operationId', 'f3000000-0000-4000-8000-000000000001',
      'projectId', 'fence-2', 'expected', jsonb_build_object(
        'generation', current_setting('gimpshop_test.fence_two_generation'),
        'rev', 0, 'exists', false
      )
    ));
    perform set_config('gimpshop_test.delete_cap', 'false', true);
  exception when sqlstate '54000' then
    perform set_config('gimpshop_test.delete_cap', 'true', true);
  end;
end;
$$;
select set_config('gimpshop_test.delete_at_cap', public.delete_project_backup_v2(jsonb_build_object(
  'version', 'project-backup-delete-v2', 'operationId', 'f3000000-0000-4000-8000-000000000002',
  'projectId', 'fence-1', 'expected', jsonb_build_object(
    'generation', current_setting('gimpshop_test.existing_fence_commit')::jsonb ->> 'generation',
    'rev', 1, 'exists', true
  )
))::text, true);
reset role;
select is(current_setting('gimpshop_test.delete_cap'), 'true', 'nonmutating delete churn stops at the 1024-row reserve');
select is(current_setting('gimpshop_test.delete_at_cap')::jsonb ->> 'outcome', 'deleted', 'an active project remains deletable when delete history is full');

-- Serial test of the account cap; the separate multi-session script races it.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"30000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
do $$
declare v_number integer; v_ready integer := 0; v_rejected integer := 0;
begin
  for v_number in 1..17 loop
    begin
      perform public.begin_project_backup_write_v2(jsonb_build_object(
        'version', 'project-backup-write-v2',
        'operationId', 'cccccccc-cccc-4ccc-8ccc-' || lpad(v_number::text, 12, '0'),
        'projectId', 'cap-' || v_number, 'expected', null,
        'explicitCreate', true, 'manifest', '[]'::jsonb
      ));
      v_ready := v_ready + 1;
    exception when check_violation then v_rejected := v_rejected + 1;
    end;
  end loop;
  perform set_config('gimpshop_test.prepared_cap', v_ready || ',' || v_rejected, true);
end;
$$;
reset role;
select is(current_setting('gimpshop_test.prepared_cap'), '16,1', 'only 16 prepared operations are admitted per account');

-- Leave one active project so auth.users cascade exercises the project AFTER
-- DELETE mirror as well as direct protocol-table cascades.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"30000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
select public.commit_project_backup_write_v2(
  'cccccccc-cccc-4ccc-8ccc-000000000001',
  jsonb_build_object(
    'id', 'cap-1', 'name', 'Cascade project', 'notes', '', 'colorTag', null,
    'documents', '[]'::jsonb, 'createdAtMs', 1, 'updatedAtMs', 1
  )
);
reset role;
select is(
  (select count(*) from public.projects
   where user_id = '30000000-0000-4000-8000-000000000003'),
  1::bigint,
  'account cascade fixture includes an active project'
);

delete from auth.users where id = '30000000-0000-4000-8000-000000000003';
select is(
  (select count(*) from public.project_backup_fences where user_id = '30000000-0000-4000-8000-000000000003')
  + (select count(*) from public.project_backup_operations where user_id = '30000000-0000-4000-8000-000000000003')
  + (select count(*) from public.project_backup_upload_items where user_id = '30000000-0000-4000-8000-000000000003')
  + (select count(*) from public.project_backup_cleanup_items where user_id = '30000000-0000-4000-8000-000000000003'),
  0::bigint,
  'account deletion cascades all protocol rows'
);

select * from finish();
rollback;
