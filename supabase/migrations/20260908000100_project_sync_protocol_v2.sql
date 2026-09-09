-- Cloud backup protocol v2: additive generation/revision CAS substrate.
--
-- S1a deliberately leaves the legacy table and Storage mutation policies in
-- place. The mirror trigger keeps the persistent fence correct while that
-- legacy path exists, and every v2 mutation RPC remains unavailable to the
-- authenticated browser role until the S1b barrier migration lands.

alter table public.projects
  add column backup_generation uuid not null default extensions.gen_random_uuid();

comment on column public.projects.backup_generation is
  'Server-owned incarnation for Cloud backup CAS. The persistent fence survives project deletion.';

create table public.project_backup_fences (
  user_id uuid not null references auth.users (id) on delete cascade,
  project_id text not null,
  generation uuid not null,
  rev bigint not null check (rev >= 0),
  project_exists boolean not null,
  updated_at timestamptz not null default clock_timestamp(),
  primary key (user_id, project_id),
  constraint project_backup_fences_project_id_format
    check (project_id ~ '^[A-Za-z0-9_.:-]{1,64}$')
);

create table public.project_backup_operations (
  user_id uuid not null references auth.users (id) on delete cascade,
  operation_id uuid not null,
  project_id text not null,
  kind text not null check (kind in ('write', 'delete')),
  state text not null check (state in ('prepared', 'committed', 'conflict', 'abandoned')),
  request_fingerprint bytea not null check (octet_length(request_fingerprint) = 32),
  commit_fingerprint bytea check (commit_fingerprint is null or octet_length(commit_fingerprint) = 32),
  expected_generation uuid,
  expected_rev bigint check (expected_rev is null or expected_rev >= 0),
  expected_exists boolean,
  explicit_create boolean not null default false,
  target_generation uuid not null,
  target_rev bigint not null check (target_rev >= 0),
  result_outcome text check (
    result_outcome is null
    or result_outcome in ('committed', 'current', 'conflict', 'deleted', 'abandoned')
  ),
  result_generation uuid,
  result_rev bigint check (result_rev is null or result_rev >= 0),
  result_exists boolean,
  result_payload jsonb,
  created_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null,
  completed_at timestamptz,
  primary key (user_id, operation_id),
  constraint project_backup_operations_project_id_format
    check (project_id ~ '^[A-Za-z0-9_.:-]{1,64}$'),
  constraint project_backup_operations_expected_fence_complete check (
    (expected_generation is null and expected_rev is null and expected_exists is null)
    or (expected_generation is not null and expected_rev is not null and expected_exists is not null)
  ),
  constraint project_backup_operations_result_fence_complete check (
    (result_generation is null and result_rev is null and result_exists is null)
    or (result_generation is not null and result_rev is not null and result_exists is not null)
  ),
  constraint project_backup_operations_result_payload_bounded check (
    result_payload is null
    or (
      pg_column_size(result_payload) <= 65536
      and not result_payload ? 'project'
    )
  ),
  constraint project_backup_operations_expiry_order check (expires_at > created_at)
);

create table public.project_backup_upload_items (
  user_id uuid not null,
  operation_id uuid not null,
  document_id text not null,
  object_path text not null,
  claimed_sha256 text not null,
  byte_count bigint not null check (byte_count between 1 and 52428800),
  state text not null default 'pending' check (state in ('pending', 'referenced')),
  primary key (user_id, operation_id, document_id),
  unique (user_id, operation_id, object_path),
  foreign key (user_id, operation_id)
    references public.project_backup_operations (user_id, operation_id)
    on delete cascade,
  constraint project_backup_upload_items_document_id_format
    check (document_id ~ '^[A-Za-z0-9_.:-]{1,64}$'),
  constraint project_backup_upload_items_sha256_format
    check (claimed_sha256 ~ '^[0-9a-f]{64}$'),
  constraint project_backup_upload_items_path_length
    check (char_length(object_path) between 1 and 512)
);

create table public.project_backup_cleanup_items (
  user_id uuid not null,
  operation_id uuid not null,
  object_path text not null,
  state text not null default 'pending' check (state in ('pending', 'removed')),
  created_at timestamptz not null default clock_timestamp(),
  removed_at timestamptz,
  primary key (user_id, operation_id, object_path),
  foreign key (user_id, operation_id)
    references public.project_backup_operations (user_id, operation_id)
    on delete cascade,
  constraint project_backup_cleanup_items_path_length
    check (char_length(object_path) between 1 and 512),
  constraint project_backup_cleanup_items_removed_state check (
    (state = 'pending' and removed_at is null)
    or (state = 'removed' and removed_at is not null)
  )
);

create table public.project_backup_protocol_state (
  singleton boolean primary key default true check (singleton),
  protocol_version integer not null check (protocol_version = 2),
  legacy_mutations_denied boolean not null default false,
  updated_at timestamptz not null default clock_timestamp()
);

insert into public.project_backup_protocol_state (
  singleton,
  protocol_version,
  legacy_mutations_denied
) values (true, 2, false);

create unique index project_backup_one_prepared_write_per_project_idx
  on public.project_backup_operations (user_id, project_id)
  where kind = 'write' and state = 'prepared';

create index project_backup_operations_owner_state_idx
  on public.project_backup_operations (user_id, state, expires_at);

create index project_backup_operations_project_state_idx
  on public.project_backup_operations (user_id, project_id, state, operation_id);

create index project_backup_operations_terminal_retention_idx
  on public.project_backup_operations (user_id, kind, completed_at, operation_id)
  where state <> 'prepared';

create index project_backup_cleanup_pending_idx
  on public.project_backup_cleanup_items (user_id, state, created_at, operation_id);

alter table public.project_backup_fences enable row level security;
alter table public.project_backup_operations enable row level security;
alter table public.project_backup_upload_items enable row level security;
alter table public.project_backup_cleanup_items enable row level security;
alter table public.project_backup_protocol_state enable row level security;

revoke all on table public.project_backup_fences from public, anon, authenticated;
revoke all on table public.project_backup_operations from public, anon, authenticated;
revoke all on table public.project_backup_upload_items from public, anon, authenticated;
revoke all on table public.project_backup_cleanup_items from public, anon, authenticated;
revoke all on table public.project_backup_protocol_state from public, anon, authenticated;

grant all on table public.project_backup_fences to service_role;
grant all on table public.project_backup_operations to service_role;
grant all on table public.project_backup_upload_items to service_role;
grant all on table public.project_backup_cleanup_items to service_role;
grant all on table public.project_backup_protocol_state to service_role;

-- Existing rows acquire a matching durable fence before the mirror trigger is
-- installed. This is a metadata-only backfill; no local consent is inferred.
insert into public.project_backup_fences (
  user_id,
  project_id,
  generation,
  rev,
  project_exists,
  updated_at
)
select
  project.user_id,
  project.id,
  project.backup_generation,
  project.rev,
  true,
  project.server_updated_at
from public.projects as project;

create or replace function public.project_backup_mirror_fence_v2()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if tg_op = 'DELETE' then
    -- An auth.users cascade deletes projects and protocol rows together. Do not
    -- recreate a fence whose owning account is already being removed.
    if not exists (select 1 from auth.users as account where account.id = old.user_id) then
      return old;
    end if;
    insert into public.project_backup_fences (
      user_id,
      project_id,
      generation,
      rev,
      project_exists,
      updated_at
    ) values (
      old.user_id,
      old.id,
      extensions.gen_random_uuid(),
      old.rev + 1,
      false,
      clock_timestamp()
    )
    on conflict (user_id, project_id) do update
    set generation = extensions.gen_random_uuid(),
        rev = greatest(public.project_backup_fences.rev, old.rev) + 1,
        project_exists = false,
        updated_at = clock_timestamp();
    return old;
  end if;

  insert into public.project_backup_fences (
    user_id,
    project_id,
    generation,
    rev,
    project_exists,
    updated_at
  ) values (
    new.user_id,
    new.id,
    new.backup_generation,
    new.rev,
    true,
    clock_timestamp()
  )
  on conflict (user_id, project_id) do update
  set generation = excluded.generation,
      rev = excluded.rev,
      project_exists = true,
      updated_at = excluded.updated_at;
  return new;
end;
$$;

create trigger projects_backup_fence_mirror
after insert or update or delete on public.projects
for each row execute function public.project_backup_mirror_fence_v2();

create or replace function public.project_backup_json_has_exact_keys_v2(
  value jsonb,
  allowed_keys text[]
)
returns boolean
language sql
immutable
set search_path = pg_catalog
as $$
  select case
    when jsonb_typeof(value) <> 'object' then false
    else (select count(*) from jsonb_object_keys(value)) = cardinality(allowed_keys)
      and not exists (
        select 1
        from jsonb_object_keys(value) as supplied(key)
        where not supplied.key = any (allowed_keys)
      )
  end;
$$;

create or replace function public.project_backup_write_json_v2(
  project public.projects
)
returns jsonb
language sql
stable
set search_path = pg_catalog, public
as $$
  select jsonb_build_object(
    'id', project.id,
    'name', project.name,
    'notes', project.notes,
    'colorTag', project.color_tag,
    'documents', project.documents,
    'createdAtMs', project.created_at_ms,
    'updatedAtMs', project.updated_at_ms
  );
$$;

create or replace function public.project_backup_fence_json_v2(
  generation uuid,
  rev bigint,
  project_exists boolean
)
returns jsonb
language sql
immutable
set search_path = pg_catalog
as $$
  select jsonb_build_object(
    'generation', generation::text,
    'rev', rev,
    'exists', project_exists
  );
$$;

create or replace function public.project_backup_cleanup_paths_v2(
  owner_id uuid,
  requested_operation_id uuid
)
returns jsonb
language sql
stable
set search_path = pg_catalog, public
as $$
  select coalesce(jsonb_agg(item.object_path order by item.object_path), '[]'::jsonb)
  from public.project_backup_cleanup_items as item
  where item.user_id = owner_id
    and item.operation_id = requested_operation_id
    and item.state = 'pending';
$$;

create or replace function public.project_backup_prune_terminal_operations_v2(
  owner_id uuid
)
returns bigint
language sql
volatile
set search_path = pg_catalog, public
as $$
  with removed as (
    delete from public.project_backup_operations as operation
    where operation.user_id = owner_id
      and operation.state <> 'prepared'
      and operation.completed_at < clock_timestamp() - interval '30 days'
      and not exists (
        select 1
        from public.project_backup_cleanup_items as item
        where item.user_id = operation.user_id
          and item.operation_id = operation.operation_id
          and item.state = 'pending'
      )
      and not exists (
        select 1
        from public.project_backup_upload_items as item
        where item.user_id = operation.user_id
          and item.operation_id = operation.operation_id
          and item.state = 'pending'
      )
    returning 1
  )
  select count(*) from removed;
$$;

create or replace function public.project_backup_safe_cleanup_path_v2(
  owner_id uuid,
  requested_project_id text,
  document jsonb
)
returns text
language plpgsql
immutable
set search_path = pg_catalog, public
as $$
declare
  v_document_id text;
  v_archive jsonb;
  v_path text;
  v_parts text[];
begin
  if jsonb_typeof(document) <> 'object'
    or document ->> 'archived' <> 'true'
    or jsonb_typeof(document -> 'id') <> 'string'
    or (document ->> 'id') !~ '^[A-Za-z0-9_.:-]{1,64}$'
    or requested_project_id !~ '^[A-Za-z0-9_.:-]{1,64}$'
  then
    return null;
  end if;
  v_document_id := document ->> 'id';

  if not document ? 'archive' then
    return owner_id::text || '/' || requested_project_id || '/' || v_document_id;
  end if;
  v_archive := document -> 'archive';
  if jsonb_typeof(v_archive) <> 'object' then
    return null;
  end if;

  if v_archive ->> 'version' = 'legacy' then
    if not public.project_backup_json_has_exact_keys_v2(v_archive, array['version', 'path'])
      or v_archive ->> 'path' <> owner_id::text || '/' || requested_project_id || '/' || v_document_id
    then
      return null;
    end if;
    return v_archive ->> 'path';
  end if;

  if v_archive ->> 'version' <> 'v2'
    or not public.project_backup_json_has_exact_keys_v2(
      v_archive, array['version', 'path', 'sha256', 'byteLength']
    )
    or jsonb_typeof(v_archive -> 'path') <> 'string'
    or char_length(v_archive ->> 'path') not between 1 and 512
    or jsonb_typeof(v_archive -> 'sha256') <> 'string'
    or (v_archive ->> 'sha256') !~ '^[0-9a-f]{64}$'
    or jsonb_typeof(v_archive -> 'byteLength') <> 'number'
    or (v_archive ->> 'byteLength') !~ '^[0-9]+$'
    or (v_archive ->> 'byteLength')::numeric not between 1 and 52428800
  then
    return null;
  end if;

  v_path := v_archive ->> 'path';
  v_parts := string_to_array(v_path, '/');
  if coalesce(array_length(v_parts, 1), 0) <> 7
    or v_parts[1] <> owner_id::text
    or v_parts[2] <> 'v2'
    or v_parts[3] <> requested_project_id
    or v_parts[4] !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    or v_parts[5] !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    or v_parts[6] <> v_document_id
    or v_parts[7] <> (v_archive ->> 'sha256') || '.gimpshop'
  then
    return null;
  end if;
  return v_path;
exception
  when numeric_value_out_of_range or invalid_text_representation then
    return null;
end;
$$;

create or replace function public.project_backup_schedule_upload_cleanup_v2(
  owner_id uuid,
  requested_operation_id uuid
)
returns void
language sql
set search_path = pg_catalog, public
as $$
  insert into public.project_backup_cleanup_items (
    user_id,
    operation_id,
    object_path,
    state
  )
  select item.user_id, item.operation_id, item.object_path, 'pending'
  from public.project_backup_upload_items as item
  where item.user_id = owner_id
    and item.operation_id = requested_operation_id
    and item.state = 'pending'
  on conflict (user_id, operation_id, object_path) do nothing;
$$;

create or replace function public.project_backup_validate_document_v2(
  document jsonb
)
returns boolean
language plpgsql
immutable
set search_path = pg_catalog, public
as $$
declare
  v_allowed text[] := array[
    'id', 'title', 'width', 'height', 'layerCount', 'addedAt', 'kind',
    'archived', 'thumbnail'
  ];
  v_archive jsonb;
begin
  if jsonb_typeof(document) <> 'object' then
    return false;
  end if;
  if document ? 'rating' then
    v_allowed := array_append(v_allowed, 'rating');
  end if;
  if document ? 'flag' then
    v_allowed := array_append(v_allowed, 'flag');
  end if;
  if document ? 'archive' then
    v_allowed := array_append(v_allowed, 'archive');
  end if;
  if not public.project_backup_json_has_exact_keys_v2(document, v_allowed) then
    return false;
  end if;
  if jsonb_typeof(document -> 'id') <> 'string'
    or (document ->> 'id') !~ '^[A-Za-z0-9_.:-]{1,64}$'
    or jsonb_typeof(document -> 'title') <> 'string'
    or char_length(document ->> 'title') > 400
    or jsonb_typeof(document -> 'width') <> 'number'
    or (document ->> 'width') !~ '^[0-9]+$'
    or (document ->> 'width')::bigint not between 1 and 1000000
    or jsonb_typeof(document -> 'height') <> 'number'
    or (document ->> 'height') !~ '^[0-9]+$'
    or (document ->> 'height')::bigint not between 1 and 1000000
    or jsonb_typeof(document -> 'layerCount') <> 'number'
    or (document ->> 'layerCount') !~ '^[0-9]+$'
    or (document ->> 'layerCount')::bigint not between 0 and 100000
    or jsonb_typeof(document -> 'addedAt') <> 'number'
    or (document ->> 'addedAt') !~ '^[0-9]+$'
    or (document ->> 'addedAt')::numeric > 9007199254740991
    or jsonb_typeof(document -> 'kind') <> 'string'
    or document ->> 'kind' not in ('snapshot', 'device-file')
    or jsonb_typeof(document -> 'archived') <> 'boolean'
    or not (
      jsonb_typeof(document -> 'thumbnail') = 'null'
      or (
        jsonb_typeof(document -> 'thumbnail') = 'string'
        and octet_length(convert_to(document ->> 'thumbnail', 'UTF8')) <= 49152
      )
    )
  then
    return false;
  end if;
  if document ? 'rating' and (
    jsonb_typeof(document -> 'rating') <> 'number'
    or (document ->> 'rating') !~ '^[1-5]$'
  ) then
    return false;
  end if;
  if document ? 'flag' and (
    jsonb_typeof(document -> 'flag') <> 'string'
    or document ->> 'flag' not in ('pick', 'reject')
  ) then
    return false;
  end if;

  if document ? 'archive' then
    v_archive := document -> 'archive';
    if document ->> 'kind' <> 'snapshot'
      or document ->> 'archived' <> 'true'
      or jsonb_typeof(v_archive) <> 'object'
    then
      return false;
    end if;
    if v_archive ->> 'version' = 'v2' then
      if not public.project_backup_json_has_exact_keys_v2(
        v_archive,
        array['version', 'path', 'sha256', 'byteLength']
      )
        or jsonb_typeof(v_archive -> 'path') <> 'string'
        or char_length(v_archive ->> 'path') not between 1 and 512
        or jsonb_typeof(v_archive -> 'sha256') <> 'string'
        or (v_archive ->> 'sha256') !~ '^[0-9a-f]{64}$'
        or jsonb_typeof(v_archive -> 'byteLength') <> 'number'
        or (v_archive ->> 'byteLength') !~ '^[0-9]+$'
        or (v_archive ->> 'byteLength')::bigint not between 1 and 52428800
      then
        return false;
      end if;
    elsif v_archive ->> 'version' = 'legacy' then
      if not public.project_backup_json_has_exact_keys_v2(v_archive, array['version', 'path'])
        or jsonb_typeof(v_archive -> 'path') <> 'string'
        or char_length(v_archive ->> 'path') not between 1 and 512
      then
        return false;
      end if;
    else
      return false;
    end if;
  elsif document ->> 'archived' = 'true' then
    return false;
  end if;
  return true;
exception
  when numeric_value_out_of_range or invalid_text_representation then
    return false;
end;
$$;

create or replace function public.get_project_backup_protocol_v2()
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select jsonb_build_object(
    'protocolVersion', protocol.protocol_version,
    'legacyMutationsDenied', protocol.legacy_mutations_denied,
    'maxManifestItems', 64,
    'maxObjectBytes', 52428800,
    'prepareTtlSeconds', 900,
    'idempotencyRetentionSeconds', 2592000
  )
  from public.project_backup_protocol_state as protocol
  where protocol.singleton;
$$;

create or replace function public.begin_project_backup_write_v2(request jsonb)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_operation_id uuid;
  v_project_id text;
  v_expected_generation uuid;
  v_expected_rev bigint;
  v_expected_exists boolean;
  v_explicit_create boolean;
  v_manifest jsonb;
  v_fingerprint bytea;
  v_operation public.project_backup_operations%rowtype;
  v_fence public.project_backup_fences%rowtype;
  v_project public.projects%rowtype;
  v_item jsonb;
  v_document_id text;
  v_sha256 text;
  v_byte_count bigint;
  v_target_generation uuid;
  v_target_rev bigint;
  v_fence_was_absent boolean;
  v_expires_at timestamptz := clock_timestamp() + interval '15 minutes';
  v_result jsonb;
begin
  if v_user_id is null then
    raise exception using errcode = '42501', message = 'project_backup_auth_required';
  end if;
  if not public.project_backup_json_has_exact_keys_v2(
    request,
    array['version', 'operationId', 'projectId', 'expected', 'explicitCreate', 'manifest']
  )
    or request ->> 'version' <> 'project-backup-write-v2'
    or jsonb_typeof(request -> 'operationId') <> 'string'
    or (request ->> 'operationId') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    or jsonb_typeof(request -> 'projectId') <> 'string'
    or (request ->> 'projectId') !~ '^[A-Za-z0-9_.:-]{1,64}$'
    or jsonb_typeof(request -> 'explicitCreate') <> 'boolean'
    or jsonb_typeof(request -> 'manifest') <> 'array'
    or jsonb_array_length(request -> 'manifest') > 64
  then
    raise exception using errcode = '22023', message = 'project_backup_invalid_begin_request';
  end if;

  v_operation_id := (request ->> 'operationId')::uuid;
  v_project_id := request ->> 'projectId';
  v_explicit_create := (request ->> 'explicitCreate')::boolean;
  v_manifest := request -> 'manifest';
  if jsonb_typeof(request -> 'expected') = 'null' then
    v_expected_generation := null;
    v_expected_rev := null;
    v_expected_exists := null;
  elsif public.project_backup_json_has_exact_keys_v2(
    request -> 'expected',
    array['generation', 'rev', 'exists']
  )
    and jsonb_typeof(request #> '{expected,generation}') = 'string'
    and (request #>> '{expected,generation}') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    and jsonb_typeof(request #> '{expected,rev}') = 'number'
    and (request #>> '{expected,rev}') ~ '^[0-9]+$'
    and (request #>> '{expected,rev}')::numeric <= 9223372036854775807
    and jsonb_typeof(request #> '{expected,exists}') = 'boolean'
  then
    v_expected_generation := (request #>> '{expected,generation}')::uuid;
    v_expected_rev := (request #>> '{expected,rev}')::bigint;
    v_expected_exists := (request #>> '{expected,exists}')::boolean;
  else
    raise exception using errcode = '22023', message = 'project_backup_invalid_expected_fence';
  end if;

  if jsonb_array_length(v_manifest) <> (
    select count(distinct item ->> 'documentId')
    from jsonb_array_elements(v_manifest) as entries(item)
  ) then
    raise exception using errcode = '22023', message = 'project_backup_duplicate_manifest_document';
  end if;

  for v_item in select item from jsonb_array_elements(v_manifest) as entries(item)
  loop
    if not public.project_backup_json_has_exact_keys_v2(
      v_item,
      array['documentId', 'sha256', 'byteLength']
    )
      or jsonb_typeof(v_item -> 'documentId') <> 'string'
      or (v_item ->> 'documentId') !~ '^[A-Za-z0-9_.:-]{1,64}$'
      or jsonb_typeof(v_item -> 'sha256') <> 'string'
      or (v_item ->> 'sha256') !~ '^[0-9a-f]{64}$'
      or jsonb_typeof(v_item -> 'byteLength') <> 'number'
      or (v_item ->> 'byteLength') !~ '^[0-9]+$'
      or (v_item ->> 'byteLength')::numeric not between 1 and 52428800
    then
      raise exception using errcode = '22023', message = 'project_backup_invalid_manifest_item';
    end if;
  end loop;

  v_fingerprint := extensions.digest(convert_to(request::text, 'UTF8'), 'sha256');
  perform pg_advisory_xact_lock(hashtextextended(v_user_id::text, 624227311));
  perform public.project_backup_prune_terminal_operations_v2(v_user_id);

  select * into v_fence
  from public.project_backup_fences
  where user_id = v_user_id and project_id = v_project_id
  for update;
  v_fence_was_absent := not found;

  select * into v_operation
  from public.project_backup_operations
  where user_id = v_user_id and operation_id = v_operation_id
  for update;

  if found then
    if v_operation.request_fingerprint <> v_fingerprint or v_operation.kind <> 'write' then
      return jsonb_build_object('outcome', 'operation_mismatch', 'operationId', v_operation_id::text);
    end if;
    if v_operation.state = 'prepared' and v_operation.expires_at <= clock_timestamp() then
      perform 1
      from public.project_backup_upload_items
      where user_id = v_user_id and operation_id = v_operation_id
      order by object_path
      for update;
      perform public.project_backup_schedule_upload_cleanup_v2(v_user_id, v_operation_id);
      select * into v_project
      from public.projects
      where user_id = v_user_id and id = v_operation.project_id
      for update;
      v_result := jsonb_build_object(
        'outcome', 'conflict',
        'operationId', v_operation_id::text,
        'current', public.project_backup_fence_json_v2(
          v_fence.generation, v_fence.rev, v_fence.project_exists
        ),
        'cleanupPaths', public.project_backup_cleanup_paths_v2(v_user_id, v_operation_id)
      );
      update public.project_backup_operations
      set state = 'abandoned',
          result_outcome = 'conflict',
          result_generation = v_fence.generation,
          result_rev = v_fence.rev,
          result_exists = v_fence.project_exists,
          result_payload = v_result,
          completed_at = clock_timestamp()
      where user_id = v_user_id and operation_id = v_operation_id;
      return v_result;
    end if;
    if v_operation.state <> 'prepared' then
      return v_operation.result_payload;
    end if;
    return jsonb_build_object(
      'outcome', 'ready',
      'operationId', v_operation_id::text,
      'target', public.project_backup_fence_json_v2(
        v_operation.target_generation,
        v_operation.target_rev,
        coalesce(v_operation.expected_exists, false)
      ),
      'expiresAt', v_operation.expires_at,
      'uploads', coalesce((
        select jsonb_agg(jsonb_build_object(
          'documentId', item.document_id,
          'path', item.object_path,
          'sha256', item.claimed_sha256,
          'byteLength', item.byte_count
        ) order by item.document_id)
        from public.project_backup_upload_items as item
        where item.user_id = v_user_id and item.operation_id = v_operation_id
      ), '[]'::jsonb)
    );
  end if;

  -- Expired prepared writes on this project no longer occupy its unique slot.
  for v_operation in
    select operation.*
    from public.project_backup_operations as operation
    where operation.user_id = v_user_id
      and operation.project_id = v_project_id
      and operation.kind = 'write'
      and operation.state = 'prepared'
      and operation.expires_at <= clock_timestamp()
    order by operation.operation_id
    for update
  loop
    perform 1
    from public.project_backup_upload_items
    where user_id = v_user_id and operation_id = v_operation.operation_id
    order by object_path
    for update;
    perform public.project_backup_schedule_upload_cleanup_v2(v_user_id, v_operation.operation_id);
    update public.project_backup_operations
    set state = 'abandoned',
        result_outcome = 'abandoned',
        result_generation = v_fence.generation,
        result_rev = v_fence.rev,
        result_exists = v_fence.project_exists,
        result_payload = jsonb_build_object(
          'outcome', 'abandoned',
          'operationId', v_operation.operation_id::text,
          'cleanupPaths', public.project_backup_cleanup_paths_v2(v_user_id, v_operation.operation_id)
        ),
        completed_at = clock_timestamp()
    where user_id = v_user_id and operation_id = v_operation.operation_id;
  end loop;

  if v_fence_was_absent then
    if not v_explicit_create or v_expected_generation is not null then
      raise exception using errcode = '22023', message = 'project_backup_first_create_requires_explicit_null_expected';
    end if;
    if (
      select count(*) from public.project_backup_fences where user_id = v_user_id
    ) >= 1024 then
      raise exception using errcode = '54000', message = 'project_backup_project_id_history_cap_exceeded';
    end if;
    insert into public.project_backup_fences (
      user_id, project_id, generation, rev, project_exists
    ) values (
      v_user_id, v_project_id, extensions.gen_random_uuid(), 0, false
    ) returning * into v_fence;
  end if;

  -- Retained write history is bounded independently from the smaller prepared
  -- capability cap. Exact replays were handled above and do not consume a slot.
  if (
    select count(*)
    from public.project_backup_operations
    where user_id = v_user_id and kind = 'write'
  ) >= 4096 then
    raise exception using errcode = '54000', message = 'project_backup_write_operation_history_cap_exceeded';
  end if;

  if v_explicit_create then
    if v_fence.project_exists
      or (not v_fence_was_absent and v_expected_generation is null)
      or (
        v_expected_generation is not null
        and (v_expected_generation, v_expected_rev, v_expected_exists)
          is distinct from (v_fence.generation, v_fence.rev, v_fence.project_exists)
      )
    then
      v_result := jsonb_build_object(
        'outcome', 'conflict',
        'operationId', v_operation_id::text,
        'current', public.project_backup_fence_json_v2(
          v_fence.generation, v_fence.rev, v_fence.project_exists
        ),
        'cleanupPaths', public.project_backup_cleanup_paths_v2(v_user_id, v_operation_id)
      );
    end if;
  elsif (v_expected_generation, v_expected_rev, v_expected_exists)
    is distinct from (v_fence.generation, v_fence.rev, v_fence.project_exists)
    or not v_fence.project_exists
  then
    v_result := jsonb_build_object(
      'outcome', 'conflict',
      'operationId', v_operation_id::text,
      'current', public.project_backup_fence_json_v2(
        v_fence.generation, v_fence.rev, v_fence.project_exists
      ),
      'cleanupPaths', public.project_backup_cleanup_paths_v2(v_user_id, v_operation_id)
    );
  end if;

  if v_result is not null then
    insert into public.project_backup_operations (
      user_id, operation_id, project_id, kind, state, request_fingerprint,
      expected_generation, expected_rev, expected_exists, explicit_create,
      target_generation, target_rev, result_outcome, result_generation,
      result_rev, result_exists, result_payload, expires_at, completed_at
    ) values (
      v_user_id, v_operation_id, v_project_id, 'write', 'conflict', v_fingerprint,
      v_expected_generation, v_expected_rev, v_expected_exists, v_explicit_create,
      v_fence.generation, v_fence.rev, 'conflict', v_fence.generation,
      v_fence.rev, v_fence.project_exists, v_result, v_expires_at, clock_timestamp()
    );
    return v_result;
  end if;

  -- Prepared upload capabilities have a smaller account-level concurrency cap.
  if (
    select count(*)
    from public.project_backup_operations
    where user_id = v_user_id
      and kind = 'write'
      and state = 'prepared'
      and expires_at > clock_timestamp()
  ) >= 16 then
    raise exception using errcode = '23514', message = 'project_backup_prepared_operation_cap_exceeded';
  end if;

  v_target_generation := v_fence.generation;
  v_target_rev := v_fence.rev;
  insert into public.project_backup_operations (
    user_id, operation_id, project_id, kind, state, request_fingerprint,
    expected_generation, expected_rev, expected_exists, explicit_create,
    target_generation, target_rev, expires_at
  ) values (
    v_user_id, v_operation_id, v_project_id, 'write', 'prepared', v_fingerprint,
    v_expected_generation, v_expected_rev, v_expected_exists, v_explicit_create,
    v_target_generation, v_target_rev, v_expires_at
  );

  for v_item in select item from jsonb_array_elements(v_manifest) as entries(item)
  loop
    v_document_id := v_item ->> 'documentId';
    v_sha256 := v_item ->> 'sha256';
    v_byte_count := (v_item ->> 'byteLength')::bigint;
    insert into public.project_backup_upload_items (
      user_id,
      operation_id,
      document_id,
      object_path,
      claimed_sha256,
      byte_count
    ) values (
      v_user_id,
      v_operation_id,
      v_document_id,
      v_user_id::text || '/v2/' || v_project_id || '/' || v_target_generation::text
        || '/' || v_operation_id::text || '/' || v_document_id || '/' || v_sha256 || '.gimpshop',
      v_sha256,
      v_byte_count
    );
  end loop;

  return jsonb_build_object(
    'outcome', 'ready',
    'operationId', v_operation_id::text,
    'target', public.project_backup_fence_json_v2(
      v_target_generation, v_target_rev, v_fence.project_exists
    ),
    'expiresAt', v_expires_at,
    'uploads', coalesce((
      select jsonb_agg(jsonb_build_object(
        'documentId', item.document_id,
        'path', item.object_path,
        'sha256', item.claimed_sha256,
        'byteLength', item.byte_count
      ) order by item.document_id)
      from public.project_backup_upload_items as item
      where item.user_id = v_user_id and item.operation_id = v_operation_id
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.project_backup_validate_metadata_v2(metadata jsonb)
returns boolean
language plpgsql
immutable
set search_path = pg_catalog, public
as $$
declare
  v_document jsonb;
begin
  if not public.project_backup_json_has_exact_keys_v2(
    metadata,
    array['id', 'name', 'notes', 'colorTag', 'documents', 'createdAtMs', 'updatedAtMs']
  )
    or jsonb_typeof(metadata -> 'id') <> 'string'
    or (metadata ->> 'id') !~ '^[A-Za-z0-9_.:-]{1,64}$'
    or jsonb_typeof(metadata -> 'name') <> 'string'
    or char_length(metadata ->> 'name') not between 1 and 200
    or jsonb_typeof(metadata -> 'notes') <> 'string'
    or char_length(metadata ->> 'notes') > 10000
    or not (
      jsonb_typeof(metadata -> 'colorTag') = 'null'
      or (
        jsonb_typeof(metadata -> 'colorTag') = 'string'
        and metadata ->> 'colorTag' in ('red', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'gray')
      )
    )
    or jsonb_typeof(metadata -> 'documents') <> 'array'
    or jsonb_array_length(metadata -> 'documents') > 64
    or pg_column_size(metadata -> 'documents') > 4194304
    or jsonb_typeof(metadata -> 'createdAtMs') <> 'number'
    or (metadata ->> 'createdAtMs') !~ '^[0-9]+$'
    or (metadata ->> 'createdAtMs')::numeric > 9007199254740991
    or jsonb_typeof(metadata -> 'updatedAtMs') <> 'number'
    or (metadata ->> 'updatedAtMs') !~ '^[0-9]+$'
    or (metadata ->> 'updatedAtMs')::numeric > 9007199254740991
  then
    return false;
  end if;

  if jsonb_array_length(metadata -> 'documents') <> (
    select count(distinct document ->> 'id')
    from jsonb_array_elements(metadata -> 'documents') as documents(document)
  ) then
    return false;
  end if;

  for v_document in
    select document
    from jsonb_array_elements(metadata -> 'documents') as documents(document)
  loop
    if not public.project_backup_validate_document_v2(v_document) then
      return false;
    end if;
  end loop;
  return true;
exception
  when numeric_value_out_of_range or invalid_text_representation then
    return false;
end;
$$;

create or replace function public.commit_project_backup_write_v2(
  operation_id uuid,
  metadata jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_fingerprint bytea;
  v_operation public.project_backup_operations%rowtype;
  v_fence public.project_backup_fences%rowtype;
  v_project public.projects%rowtype;
  v_saved public.projects%rowtype;
  v_item public.project_backup_upload_items%rowtype;
  v_document jsonb;
  v_archive jsonb;
  v_predecessor jsonb;
  v_path text;
  v_result jsonb;
  v_storage_size bigint;
begin
  if v_user_id is null then
    raise exception using errcode = '42501', message = 'project_backup_auth_required';
  end if;
  if not public.project_backup_validate_metadata_v2(metadata) then
    raise exception using errcode = '22023', message = 'project_backup_invalid_metadata';
  end if;
  v_fingerprint := extensions.digest(convert_to(metadata::text, 'UTF8'), 'sha256');
  perform pg_advisory_xact_lock(hashtextextended(v_user_id::text, 624227311));
  perform public.project_backup_prune_terminal_operations_v2(v_user_id);

  select operation.* into v_operation
  from public.project_backup_operations as operation
  where operation.user_id = v_user_id and operation.operation_id = commit_project_backup_write_v2.operation_id;
  if not found or v_operation.kind <> 'write' then
    return jsonb_build_object('outcome', 'operation_mismatch', 'operationId', operation_id::text);
  end if;

  select * into v_fence
  from public.project_backup_fences as fence
  where fence.user_id = v_user_id and fence.project_id = v_operation.project_id
  for update;
  select * into v_operation
  from public.project_backup_operations as operation
  where operation.user_id = v_user_id
    and operation.operation_id = commit_project_backup_write_v2.operation_id
  for update;

  if v_operation.commit_fingerprint is not null then
    if v_operation.commit_fingerprint = v_fingerprint then
      return v_operation.result_payload;
    end if;
    return jsonb_build_object('outcome', 'operation_mismatch', 'operationId', operation_id::text);
  end if;
  if v_operation.state <> 'prepared' then
    return coalesce(
      v_operation.result_payload,
      jsonb_build_object('outcome', 'operation_mismatch', 'operationId', operation_id::text)
    );
  end if;

  perform 1
  from public.project_backup_upload_items as item
  where item.user_id = v_user_id
    and item.operation_id = commit_project_backup_write_v2.operation_id
  order by item.object_path
  for update;
  perform 1
  from public.project_backup_cleanup_items as item
  where item.user_id = v_user_id
    and item.operation_id = commit_project_backup_write_v2.operation_id
  order by item.object_path
  for update;
  select * into v_project
  from public.projects as project
  where project.user_id = v_user_id and project.id = v_operation.project_id
  for update;

  if v_operation.expires_at <= clock_timestamp() then
    perform public.project_backup_schedule_upload_cleanup_v2(v_user_id, operation_id);
    v_result := jsonb_build_object(
      'outcome', 'conflict',
      'operationId', operation_id::text,
      'current', public.project_backup_fence_json_v2(v_fence.generation, v_fence.rev, v_fence.project_exists),
      'cleanupPaths', public.project_backup_cleanup_paths_v2(v_user_id, operation_id)
    );
    update public.project_backup_operations as operation
    set state = 'abandoned', commit_fingerprint = v_fingerprint,
        result_outcome = 'conflict', result_generation = v_fence.generation,
        result_rev = v_fence.rev, result_exists = v_fence.project_exists,
        result_payload = v_result, completed_at = clock_timestamp()
    where operation.user_id = v_user_id
      and operation.operation_id = commit_project_backup_write_v2.operation_id;
    return v_result;
  end if;

  if metadata ->> 'id' <> v_operation.project_id then
    raise exception using errcode = '22023', message = 'project_backup_metadata_project_mismatch';
  end if;

  if (v_fence.generation, v_fence.rev)
    is distinct from (v_operation.target_generation, v_operation.target_rev)
    or v_fence.project_exists is distinct from coalesce(v_operation.expected_exists, false)
  then
    perform public.project_backup_schedule_upload_cleanup_v2(v_user_id, operation_id);
    v_result := jsonb_build_object(
      'outcome', 'conflict',
      'operationId', operation_id::text,
      'current', public.project_backup_fence_json_v2(v_fence.generation, v_fence.rev, v_fence.project_exists),
      'cleanupPaths', public.project_backup_cleanup_paths_v2(v_user_id, operation_id)
    );
    update public.project_backup_operations as operation
    set state = 'conflict', commit_fingerprint = v_fingerprint,
        result_outcome = 'conflict', result_generation = v_fence.generation,
        result_rev = v_fence.rev, result_exists = v_fence.project_exists,
        result_payload = v_result, completed_at = clock_timestamp()
    where operation.user_id = v_user_id
      and operation.operation_id = commit_project_backup_write_v2.operation_id;
    return v_result;
  end if;

  -- Each manifest object must exist at the exact admitted path and report the
  -- admitted byte length. PostgreSQL does not claim to hash object bytes.
  for v_item in
    select item.*
    from public.project_backup_upload_items as item
    where item.user_id = v_user_id and item.operation_id = commit_project_backup_write_v2.operation_id
    order by item.object_path
  loop
    select case
      when object.metadata ->> 'size' ~ '^[0-9]+$' then (object.metadata ->> 'size')::bigint
      else null
    end into v_storage_size
    from storage.objects as object
    where object.bucket_id = 'project-files' and object.name = v_item.object_path;
    if v_storage_size is distinct from v_item.byte_count then
      raise exception using errcode = '23514', message = 'project_backup_manifest_object_missing_or_wrong_size';
    end if;
    if (
      select count(*)
      from jsonb_array_elements(metadata -> 'documents') as documents(document)
      where document ->> 'id' = v_item.document_id
        and document #>> '{archive,version}' = 'v2'
        and document #>> '{archive,path}' = v_item.object_path
        and document #>> '{archive,sha256}' = v_item.claimed_sha256
        and (document #>> '{archive,byteLength}')::bigint = v_item.byte_count
    ) <> 1 then
      raise exception using errcode = '23514', message = 'project_backup_manifest_reference_mismatch';
    end if;
  end loop;

  -- Every archive is either an item admitted for this operation or the exact
  -- predecessor reference for the same document. A new arbitrary legacy path
  -- can never be introduced.
  for v_document in
    select document
    from jsonb_array_elements(metadata -> 'documents') as documents(document)
    where document ? 'archive'
  loop
    v_archive := v_document -> 'archive';
    v_path := v_archive ->> 'path';
    select document into v_predecessor
    from jsonb_array_elements(coalesce(v_project.documents, '[]'::jsonb)) as documents(document)
    where document ->> 'id' = v_document ->> 'id';

    if v_archive ->> 'version' = 'v2' then
      if not exists (
        select 1
        from public.project_backup_upload_items as item
        where item.user_id = v_user_id
          and item.operation_id = commit_project_backup_write_v2.operation_id
          and item.document_id = v_document ->> 'id'
          and item.object_path = v_path
          and item.claimed_sha256 = v_archive ->> 'sha256'
          and item.byte_count = (v_archive ->> 'byteLength')::bigint
      ) and not (
        v_predecessor #> '{archive}' = v_archive
      ) then
        raise exception using errcode = '23514', message = 'project_backup_unadmitted_v2_reference';
      end if;
      select case
        when object.metadata ->> 'size' ~ '^[0-9]+$' then (object.metadata ->> 'size')::bigint
        else null
      end into v_storage_size
      from storage.objects as object
      where object.bucket_id = 'project-files' and object.name = v_path;
      if v_storage_size is distinct from (v_archive ->> 'byteLength')::bigint then
        raise exception using errcode = '23514', message = 'project_backup_archive_object_missing_or_wrong_size';
      end if;
    else
      if v_path <> v_user_id::text || '/' || v_operation.project_id || '/' || (v_document ->> 'id')
        or v_predecessor is null
        or v_predecessor ->> 'archived' <> 'true'
        or (
          v_predecessor ? 'archive'
          and v_predecessor #> '{archive}' <> v_archive
        )
      then
        raise exception using errcode = '23514', message = 'project_backup_unadmitted_legacy_reference';
      end if;
      if not exists (
        select 1 from storage.objects as object
        where object.bucket_id = 'project-files' and object.name = v_path
      ) then
        raise exception using errcode = '23514', message = 'project_backup_legacy_object_missing';
      end if;
    end if;
  end loop;

  if v_project.id is not null and (metadata ->> 'updatedAtMs')::bigint < v_project.updated_at_ms then
    raise exception using errcode = '23514', message = 'project_backup_decreasing_timestamp';
  end if;
  if v_project.id is not null and (metadata ->> 'updatedAtMs')::bigint = v_project.updated_at_ms then
    if metadata = public.project_backup_write_json_v2(v_project) then
      v_result := jsonb_build_object(
        'outcome', 'current',
        'operationId', operation_id::text,
        'generation', v_project.backup_generation::text,
        'rev', v_project.rev,
        'exists', true
      );
      update public.project_backup_operations as operation
      set state = 'committed', commit_fingerprint = v_fingerprint,
          result_outcome = 'current', result_generation = v_project.backup_generation,
          result_rev = v_project.rev, result_exists = true,
          result_payload = v_result, completed_at = clock_timestamp()
      where operation.user_id = v_user_id
        and operation.operation_id = commit_project_backup_write_v2.operation_id;
      return v_result;
    end if;
    perform public.project_backup_schedule_upload_cleanup_v2(v_user_id, operation_id);
    v_result := jsonb_build_object(
      'outcome', 'conflict',
      'operationId', operation_id::text,
      'current', public.project_backup_fence_json_v2(v_fence.generation, v_fence.rev, true),
      'cleanupPaths', public.project_backup_cleanup_paths_v2(v_user_id, operation_id)
    );
    update public.project_backup_operations as operation
    set state = 'conflict', commit_fingerprint = v_fingerprint,
        result_outcome = 'conflict', result_generation = v_fence.generation,
        result_rev = v_fence.rev, result_exists = true,
        result_payload = v_result, completed_at = clock_timestamp()
    where operation.user_id = v_user_id
      and operation.operation_id = commit_project_backup_write_v2.operation_id;
    return v_result;
  end if;

  -- Obsolete predecessor paths become retryable cleanup items on this same
  -- operation before the metadata publication commits.
  if v_project.id is not null then
    for v_predecessor in
      select document
      from jsonb_array_elements(v_project.documents) as documents(document)
      where document ->> 'archived' = 'true'
    loop
      v_path := public.project_backup_safe_cleanup_path_v2(
        v_user_id, v_operation.project_id, v_predecessor
      );
      if v_path is not null and not exists (
        select 1
        from jsonb_array_elements(metadata -> 'documents') as documents(document)
        where document ->> 'id' = v_predecessor ->> 'id'
          and document #>> '{archive,path}' = v_path
      ) then
        insert into public.project_backup_cleanup_items (
          user_id, operation_id, object_path
        ) values (
          v_user_id, operation_id, v_path
        ) on conflict (user_id, operation_id, object_path) do nothing;
      end if;
    end loop;
  end if;

  if v_project.id is null then
    insert into public.projects (
      user_id, id, name, notes, color_tag, documents, created_at_ms,
      updated_at_ms, rev, backup_generation
    ) values (
      v_user_id, v_operation.project_id, metadata ->> 'name', metadata ->> 'notes',
      nullif(metadata ->> 'colorTag', ''), metadata -> 'documents',
      (metadata ->> 'createdAtMs')::bigint, (metadata ->> 'updatedAtMs')::bigint,
      v_operation.target_rev + 1, v_operation.target_generation
    ) returning * into v_saved;
  else
    update public.projects as project
    set name = metadata ->> 'name',
        notes = metadata ->> 'notes',
        color_tag = nullif(metadata ->> 'colorTag', ''),
        documents = metadata -> 'documents',
        created_at_ms = (metadata ->> 'createdAtMs')::bigint,
        updated_at_ms = (metadata ->> 'updatedAtMs')::bigint
    where project.user_id = v_user_id and project.id = v_operation.project_id
    returning * into v_saved;
  end if;

  update public.project_backup_upload_items as item
  set state = 'referenced'
  where item.user_id = v_user_id
    and item.operation_id = commit_project_backup_write_v2.operation_id;

  v_result := jsonb_build_object(
    'outcome', 'committed',
    'operationId', operation_id::text,
    'generation', v_saved.backup_generation::text,
    'rev', v_saved.rev,
    'exists', true
  );
  update public.project_backup_operations as operation
  set state = 'committed', commit_fingerprint = v_fingerprint,
      result_outcome = 'committed', result_generation = v_saved.backup_generation,
      result_rev = v_saved.rev, result_exists = true,
      result_payload = v_result, completed_at = clock_timestamp()
  where operation.user_id = v_user_id
    and operation.operation_id = commit_project_backup_write_v2.operation_id;
  return v_result;
end;
$$;

create or replace function public.abandon_project_backup_write_v2(operation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_operation public.project_backup_operations%rowtype;
  v_fence public.project_backup_fences%rowtype;
  v_result jsonb;
begin
  if v_user_id is null then
    raise exception using errcode = '42501', message = 'project_backup_auth_required';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_user_id::text, 624227311));
  perform public.project_backup_prune_terminal_operations_v2(v_user_id);
  select operation.* into v_operation
  from public.project_backup_operations as operation
  where operation.user_id = v_user_id and operation.operation_id = abandon_project_backup_write_v2.operation_id;
  if not found or v_operation.kind <> 'write' then
    return jsonb_build_object('outcome', 'operation_mismatch', 'operationId', operation_id::text);
  end if;
  select * into v_fence
  from public.project_backup_fences as fence
  where fence.user_id = v_user_id and fence.project_id = v_operation.project_id
  for update;
  select * into v_operation
  from public.project_backup_operations as operation
  where operation.user_id = v_user_id
    and operation.operation_id = abandon_project_backup_write_v2.operation_id
  for update;
  perform 1
  from public.project_backup_upload_items as item
  where item.user_id = v_user_id
    and item.operation_id = abandon_project_backup_write_v2.operation_id
  order by item.object_path
  for update;

  if v_operation.state = 'prepared' then
    perform public.project_backup_schedule_upload_cleanup_v2(v_user_id, operation_id);
    v_result := jsonb_build_object(
      'outcome', 'abandoned',
      'operationId', operation_id::text,
      'cleanupPaths', public.project_backup_cleanup_paths_v2(v_user_id, operation_id)
    );
    update public.project_backup_operations as operation
    set state = 'abandoned', result_outcome = 'abandoned',
        result_generation = v_fence.generation, result_rev = v_fence.rev,
        result_exists = v_fence.project_exists, result_payload = v_result,
        completed_at = clock_timestamp()
    where operation.user_id = v_user_id
      and operation.operation_id = abandon_project_backup_write_v2.operation_id;
    return v_result;
  end if;
  if v_operation.state = 'abandoned' then
    if v_operation.result_outcome = 'abandoned' then
      return v_operation.result_payload;
    end if;
    return jsonb_build_object(
      'outcome', 'current',
      'operationId', operation_id::text,
      'cleanupPaths', public.project_backup_cleanup_paths_v2(v_user_id, operation_id)
    );
  end if;
  return jsonb_build_object(
    'outcome', 'current',
    'operationId', operation_id::text,
    'cleanupPaths', public.project_backup_cleanup_paths_v2(v_user_id, operation_id)
  );
end;
$$;

create or replace function public.delete_project_backup_v2(request jsonb)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_operation_id uuid;
  v_project_id text;
  v_expected_generation uuid;
  v_expected_rev bigint;
  v_expected_exists boolean;
  v_fingerprint bytea;
  v_operation public.project_backup_operations%rowtype;
  v_write public.project_backup_operations%rowtype;
  v_fence public.project_backup_fences%rowtype;
  v_project public.projects%rowtype;
  v_document jsonb;
  v_path text;
  v_result jsonb;
begin
  if v_user_id is null then
    raise exception using errcode = '42501', message = 'project_backup_auth_required';
  end if;
  if not public.project_backup_json_has_exact_keys_v2(
    request,
    array['version', 'operationId', 'projectId', 'expected']
  )
    or request ->> 'version' <> 'project-backup-delete-v2'
    or jsonb_typeof(request -> 'operationId') <> 'string'
    or (request ->> 'operationId') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    or jsonb_typeof(request -> 'projectId') <> 'string'
    or (request ->> 'projectId') !~ '^[A-Za-z0-9_.:-]{1,64}$'
    or not public.project_backup_json_has_exact_keys_v2(
      request -> 'expected', array['generation', 'rev', 'exists']
    )
    or jsonb_typeof(request #> '{expected,generation}') <> 'string'
    or (request #>> '{expected,generation}') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    or jsonb_typeof(request #> '{expected,rev}') <> 'number'
    or (request #>> '{expected,rev}') !~ '^[0-9]+$'
    or (request #>> '{expected,rev}')::numeric > 9223372036854775807
    or jsonb_typeof(request #> '{expected,exists}') <> 'boolean'
  then
    raise exception using errcode = '22023', message = 'project_backup_invalid_delete_request';
  end if;
  v_operation_id := (request ->> 'operationId')::uuid;
  v_project_id := request ->> 'projectId';
  v_expected_generation := (request #>> '{expected,generation}')::uuid;
  v_expected_rev := (request #>> '{expected,rev}')::bigint;
  v_expected_exists := (request #>> '{expected,exists}')::boolean;
  v_fingerprint := extensions.digest(convert_to(request::text, 'UTF8'), 'sha256');
  perform pg_advisory_xact_lock(hashtextextended(v_user_id::text, 624227311));
  perform public.project_backup_prune_terminal_operations_v2(v_user_id);

  select * into v_fence
  from public.project_backup_fences
  where user_id = v_user_id and project_id = v_project_id
  for update;
  if not found then
    raise exception using errcode = '22023', message = 'project_backup_delete_missing_fence';
  end if;

  select * into v_operation
  from public.project_backup_operations
  where user_id = v_user_id and operation_id = v_operation_id
  for update;
  if found then
    if v_operation.kind <> 'delete' or v_operation.request_fingerprint <> v_fingerprint then
      return jsonb_build_object('outcome', 'operation_mismatch', 'operationId', v_operation_id::text);
    end if;
    return v_operation.result_payload;
  end if;

  -- Ordinary no-op/conflicting deletes use a separate retained-history reserve.
  -- An exact active delete bypasses this admission threshold so history churn
  -- cannot prevent an owner from removing live cloud metadata.
  if (
    select count(*)
    from public.project_backup_operations
    where user_id = v_user_id and kind = 'delete'
  ) >= 1024 and not (
    v_fence.project_exists
    and (v_expected_generation, v_expected_rev, v_expected_exists)
      is not distinct from (v_fence.generation, v_fence.rev, v_fence.project_exists)
  ) then
    raise exception using errcode = '54000', message = 'project_backup_delete_operation_history_cap_exceeded';
  end if;

  insert into public.project_backup_operations (
    user_id, operation_id, project_id, kind, state, request_fingerprint,
    expected_generation, expected_rev, expected_exists, explicit_create,
    target_generation, target_rev, expires_at
  ) values (
    v_user_id, v_operation_id, v_project_id, 'delete', 'prepared', v_fingerprint,
    v_expected_generation, v_expected_rev, v_expected_exists, false,
    v_fence.generation, v_fence.rev, clock_timestamp() + interval '15 minutes'
  );

  -- Lock all operations, then all items in deterministic order before the row.
  perform 1
  from public.project_backup_operations
  where user_id = v_user_id and project_id = v_project_id
  order by operation_id
  for update;
  perform 1
  from public.project_backup_upload_items as item
  join public.project_backup_operations as operation
    on operation.user_id = item.user_id and operation.operation_id = item.operation_id
  where operation.user_id = v_user_id and operation.project_id = v_project_id
  order by item.object_path
  for update of item;
  select * into v_project
  from public.projects
  where user_id = v_user_id and id = v_project_id
  for update;

  if (v_expected_generation, v_expected_rev, v_expected_exists)
    is distinct from (v_fence.generation, v_fence.rev, v_fence.project_exists)
  then
    v_result := jsonb_build_object(
      'outcome', 'conflict',
      'operationId', v_operation_id::text,
      'current', public.project_backup_fence_json_v2(v_fence.generation, v_fence.rev, v_fence.project_exists),
      'cleanupPaths', '[]'::jsonb
    );
    update public.project_backup_operations
    set state = 'conflict', result_outcome = 'conflict',
        result_generation = v_fence.generation, result_rev = v_fence.rev,
        result_exists = v_fence.project_exists, result_payload = v_result,
        completed_at = clock_timestamp()
    where user_id = v_user_id and operation_id = v_operation_id;
    return v_result;
  end if;

  if not v_fence.project_exists then
    v_result := jsonb_build_object(
      'outcome', 'current',
      'operationId', v_operation_id::text,
      'generation', v_fence.generation::text,
      'rev', v_fence.rev,
      'exists', false,
      'cleanupPaths', '[]'::jsonb
    );
    update public.project_backup_operations
    set state = 'committed', result_outcome = 'current',
        result_generation = v_fence.generation, result_rev = v_fence.rev,
        result_exists = false, result_payload = v_result,
        completed_at = clock_timestamp()
    where user_id = v_user_id and operation_id = v_operation_id;
    return v_result;
  end if;

  for v_document in
    select document
    from jsonb_array_elements(v_project.documents) as documents(document)
    where document ->> 'archived' = 'true'
  loop
    v_path := public.project_backup_safe_cleanup_path_v2(v_user_id, v_project_id, v_document);
    if v_path is not null then
      insert into public.project_backup_cleanup_items (
        user_id, operation_id, object_path
      ) values (
        v_user_id, v_operation_id, v_path
      ) on conflict (user_id, operation_id, object_path) do nothing;
    end if;
  end loop;

  for v_write in
    select operation.*
    from public.project_backup_operations as operation
    where operation.user_id = v_user_id
      and operation.project_id = v_project_id
      and operation.kind = 'write'
      and operation.state = 'prepared'
    order by operation.operation_id
  loop
    perform public.project_backup_schedule_upload_cleanup_v2(v_user_id, v_write.operation_id);
  end loop;

  delete from public.projects
  where user_id = v_user_id and id = v_project_id;
  select * into v_fence
  from public.project_backup_fences
  where user_id = v_user_id and project_id = v_project_id;

  for v_write in
    select operation.*
    from public.project_backup_operations as operation
    where operation.user_id = v_user_id
      and operation.project_id = v_project_id
      and operation.kind = 'write'
      and operation.state = 'prepared'
    order by operation.operation_id
  loop
    update public.project_backup_operations
    set state = 'abandoned', result_outcome = 'conflict',
        result_generation = v_fence.generation, result_rev = v_fence.rev,
        result_exists = false,
        result_payload = jsonb_build_object(
          'outcome', 'conflict',
          'operationId', v_write.operation_id::text,
          'current', public.project_backup_fence_json_v2(v_fence.generation, v_fence.rev, false),
          'cleanupPaths', public.project_backup_cleanup_paths_v2(v_user_id, v_write.operation_id)
        ),
        completed_at = clock_timestamp()
    where user_id = v_user_id and operation_id = v_write.operation_id;
  end loop;

  v_result := jsonb_build_object(
    'outcome', 'deleted',
    'operationId', v_operation_id::text,
    'generation', v_fence.generation::text,
    'rev', v_fence.rev,
    'exists', false,
    'cleanupPaths', public.project_backup_cleanup_paths_v2(v_user_id, v_operation_id)
  );
  update public.project_backup_operations
  set state = 'committed', result_outcome = 'deleted',
      result_generation = v_fence.generation, result_rev = v_fence.rev,
      result_exists = false, result_payload = v_result,
      completed_at = clock_timestamp()
  where user_id = v_user_id and operation_id = v_operation_id;
  return v_result;
end;
$$;

create or replace function public.list_project_backup_cleanup_v2("limit" integer default 100)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_operation public.project_backup_operations%rowtype;
  v_fence public.project_backup_fences%rowtype;
begin
  if v_user_id is null then
    raise exception using errcode = '42501', message = 'project_backup_auth_required';
  end if;
  if "limit" is null or "limit" not between 1 and 100 then
    raise exception using errcode = '22023', message = 'project_backup_invalid_cleanup_limit';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_user_id::text, 624227311));
  perform public.project_backup_prune_terminal_operations_v2(v_user_id);

  -- Expiry removes upload authority immediately through the policy clock check.
  -- Cleanup discovery also terminalizes every expired prepared operation so its
  -- exact immutable paths stay discoverable even when that project is untouched.
  for v_operation in
    select operation.*
    from public.project_backup_operations as operation
    where operation.user_id = v_user_id
      and operation.kind = 'write'
      and operation.state = 'prepared'
      and operation.expires_at <= clock_timestamp()
    order by operation.project_id, operation.operation_id
  loop
    select fence.* into v_fence
    from public.project_backup_fences as fence
    where fence.user_id = v_user_id and fence.project_id = v_operation.project_id
    for update;
    select operation.* into v_operation
    from public.project_backup_operations as operation
    where operation.user_id = v_user_id
      and operation.operation_id = v_operation.operation_id
    for update;
    if v_operation.state = 'prepared' and v_operation.expires_at <= clock_timestamp() then
      perform 1
      from public.project_backup_upload_items as item
      where item.user_id = v_user_id and item.operation_id = v_operation.operation_id
      order by item.object_path
      for update;
      perform public.project_backup_schedule_upload_cleanup_v2(v_user_id, v_operation.operation_id);
      update public.project_backup_operations as operation
      set state = 'abandoned', result_outcome = 'abandoned',
          result_generation = v_fence.generation, result_rev = v_fence.rev,
          result_exists = v_fence.project_exists,
          result_payload = jsonb_build_object(
            'outcome', 'abandoned',
            'operationId', v_operation.operation_id::text,
            'cleanupPaths', public.project_backup_cleanup_paths_v2(v_user_id, v_operation.operation_id)
          ),
          completed_at = clock_timestamp()
      where operation.user_id = v_user_id
        and operation.operation_id = v_operation.operation_id;
    end if;
  end loop;

  return coalesce((
    with selected as (
      select item.operation_id, item.object_path
      from public.project_backup_cleanup_items as item
      where item.user_id = v_user_id and item.state = 'pending'
      order by item.created_at, item.operation_id, item.object_path
      limit "limit"
    ), grouped as (
      select operation_id,
        jsonb_agg(object_path order by object_path) as paths
      from selected
      group by operation_id
    )
    select jsonb_agg(jsonb_build_object(
      'operationId', operation_id::text,
      'paths', paths
    ) order by operation_id)
    from grouped
  ), '[]'::jsonb);
end;
$$;

create or replace function public.complete_project_backup_cleanup_v2(operation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_operation public.project_backup_operations%rowtype;
  v_fence public.project_backup_fences%rowtype;
begin
  if v_user_id is null then
    raise exception using errcode = '42501', message = 'project_backup_auth_required';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_user_id::text, 624227311));
  perform public.project_backup_prune_terminal_operations_v2(v_user_id);
  select operation.* into v_operation
  from public.project_backup_operations as operation
  where operation.user_id = v_user_id and operation.operation_id = complete_project_backup_cleanup_v2.operation_id;
  if not found then
    return jsonb_build_object('outcome', 'operation_mismatch', 'operationId', operation_id::text);
  end if;
  select * into v_fence
  from public.project_backup_fences as fence
  where fence.user_id = v_user_id and fence.project_id = v_operation.project_id
  for update;
  select * into v_operation
  from public.project_backup_operations as operation
  where operation.user_id = v_user_id
    and operation.operation_id = complete_project_backup_cleanup_v2.operation_id
  for update;
  perform 1
  from public.project_backup_upload_items as item
  where item.user_id = v_user_id
    and item.operation_id = complete_project_backup_cleanup_v2.operation_id
  order by item.object_path
  for update;
  perform 1
  from public.project_backup_cleanup_items as item
  where item.user_id = v_user_id
    and item.operation_id = complete_project_backup_cleanup_v2.operation_id
  order by item.object_path
  for update;
  if exists (
    select 1
    from public.project_backup_cleanup_items as item
    join storage.objects as object
      on object.bucket_id = 'project-files' and object.name = item.object_path
    where item.user_id = v_user_id
      and item.operation_id = complete_project_backup_cleanup_v2.operation_id
      and item.state = 'pending'
  ) then
    return jsonb_build_object('outcome', 'pending', 'operationId', operation_id::text);
  end if;
  update public.project_backup_cleanup_items as item
  set state = 'removed', removed_at = clock_timestamp()
  where item.user_id = v_user_id
    and item.operation_id = complete_project_backup_cleanup_v2.operation_id
    and item.state = 'pending';
  -- A terminal upload item stops blocking retention only after its exact cleanup
  -- row is complete. Missing cleanup inventory therefore remains fail closed.
  delete from public.project_backup_upload_items as upload
  using public.project_backup_cleanup_items as cleanup
  where upload.user_id = v_user_id
    and upload.operation_id = complete_project_backup_cleanup_v2.operation_id
    and upload.state = 'pending'
    and cleanup.user_id = upload.user_id
    and cleanup.operation_id = upload.operation_id
    and cleanup.object_path = upload.object_path
    and cleanup.state = 'removed';
  return jsonb_build_object('outcome', 'cleaned', 'operationId', operation_id::text);
end;
$$;

-- These helpers are referenced by S1b's exact Storage policies. Each obtains a
-- row lock, then rechecks state. This serializes admission/invalidation; a plain
-- EXISTS policy would race delete or abandon.
create or replace function public.project_backup_can_upload_v2(object_path text)
returns boolean
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_operation_id uuid;
  v_operation public.project_backup_operations%rowtype;
  v_item public.project_backup_upload_items%rowtype;
begin
  if v_user_id is null then
    return false;
  end if;
  select item.operation_id into v_operation_id
  from public.project_backup_upload_items as item
  where item.user_id = v_user_id and item.object_path = project_backup_can_upload_v2.object_path;
  if not found then
    return false;
  end if;
  select * into v_operation
  from public.project_backup_operations as operation
  where operation.user_id = v_user_id and operation.operation_id = v_operation_id
  for update;
  select * into v_item
  from public.project_backup_upload_items as item
  where item.user_id = v_user_id and item.operation_id = v_operation_id
    and item.object_path = project_backup_can_upload_v2.object_path
  for update;
  return v_operation.kind = 'write'
    and v_operation.state = 'prepared'
    and v_operation.expires_at > clock_timestamp()
    and v_item.state = 'pending';
end;
$$;

create or replace function public.project_backup_can_delete_v2(object_path text)
returns boolean
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_operation_id uuid;
  v_operation public.project_backup_operations%rowtype;
  v_item public.project_backup_cleanup_items%rowtype;
begin
  if v_user_id is null then
    return false;
  end if;
  select item.operation_id into v_operation_id
  from public.project_backup_cleanup_items as item
  where item.user_id = v_user_id
    and item.object_path = project_backup_can_delete_v2.object_path
    and item.state = 'pending'
  order by item.created_at, item.operation_id
  limit 1;
  if not found then
    return false;
  end if;
  select * into v_operation
  from public.project_backup_operations as operation
  where operation.user_id = v_user_id and operation.operation_id = v_operation_id
  for update;
  select * into v_item
  from public.project_backup_cleanup_items as item
  where item.user_id = v_user_id and item.operation_id = v_operation_id
    and item.object_path = project_backup_can_delete_v2.object_path
  for update;
  return v_item.state = 'pending' and v_operation.user_id = v_user_id;
end;
$$;

comment on function public.project_backup_can_upload_v2(text) is
  'Storage INSERT policy helper. Locks the exact operation and upload item before rechecking admission.';
comment on function public.project_backup_can_delete_v2(text) is
  'Storage DELETE policy helper. Locks the exact operation and cleanup item before rechecking admission.';

revoke all on function public.project_backup_mirror_fence_v2() from public, anon, authenticated;
revoke all on function public.project_backup_json_has_exact_keys_v2(jsonb, text[]) from public, anon, authenticated;
revoke all on function public.project_backup_write_json_v2(public.projects) from public, anon, authenticated;
revoke all on function public.project_backup_fence_json_v2(uuid, bigint, boolean) from public, anon, authenticated;
revoke all on function public.project_backup_cleanup_paths_v2(uuid, uuid) from public, anon, authenticated;
revoke all on function public.project_backup_schedule_upload_cleanup_v2(uuid, uuid) from public, anon, authenticated;
revoke all on function public.project_backup_prune_terminal_operations_v2(uuid) from public, anon, authenticated;
revoke all on function public.project_backup_safe_cleanup_path_v2(uuid, text, jsonb) from public, anon, authenticated;
revoke all on function public.project_backup_validate_document_v2(jsonb) from public, anon, authenticated;
revoke all on function public.project_backup_validate_metadata_v2(jsonb) from public, anon, authenticated;
revoke all on function public.get_project_backup_protocol_v2() from public, anon;
revoke all on function public.begin_project_backup_write_v2(jsonb) from public, anon, authenticated;
revoke all on function public.commit_project_backup_write_v2(uuid, jsonb) from public, anon, authenticated;
revoke all on function public.abandon_project_backup_write_v2(uuid) from public, anon, authenticated;
revoke all on function public.delete_project_backup_v2(jsonb) from public, anon, authenticated;
revoke all on function public.list_project_backup_cleanup_v2(integer) from public, anon, authenticated;
revoke all on function public.complete_project_backup_cleanup_v2(uuid) from public, anon, authenticated;
revoke all on function public.project_backup_can_upload_v2(text) from public, anon, authenticated;
revoke all on function public.project_backup_can_delete_v2(text) from public, anon, authenticated;

grant execute on function public.get_project_backup_protocol_v2() to authenticated, service_role;
grant execute on function public.begin_project_backup_write_v2(jsonb) to service_role;
grant execute on function public.commit_project_backup_write_v2(uuid, jsonb) to service_role;
grant execute on function public.abandon_project_backup_write_v2(uuid) to service_role;
grant execute on function public.delete_project_backup_v2(jsonb) to service_role;
grant execute on function public.list_project_backup_cleanup_v2(integer) to service_role;
grant execute on function public.complete_project_backup_cleanup_v2(uuid) to service_role;
grant execute on function public.project_backup_can_upload_v2(text) to service_role;
grant execute on function public.project_backup_can_delete_v2(text) to service_role;
