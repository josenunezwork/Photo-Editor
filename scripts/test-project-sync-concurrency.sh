#!/usr/bin/env bash
set -euo pipefail

# PostgreSQL-level concurrency qualification for Cloud backup protocol v2.
# This intentionally targets an isolated local database. It does not exercise
# Supabase Auth/JWT issuance or the Storage HTTP/object-store boundary.

SYNC_DB_URL="${PROJECT_SYNC_TEST_DATABASE_URL:-${DATABASE_URL:-}}"
if [[ -z "${SYNC_DB_URL}" ]]; then
  echo "Set PROJECT_SYNC_TEST_DATABASE_URL to an isolated migrated test database." >&2
  exit 2
fi

if [[ -n "${PSQL_BIN:-}" ]]; then
  SYNC_PSQL="${PSQL_BIN}"
elif command -v psql >/dev/null 2>&1; then
  SYNC_PSQL="$(command -v psql)"
elif [[ -x /opt/homebrew/opt/postgresql@15/bin/psql ]]; then
  SYNC_PSQL=/opt/homebrew/opt/postgresql@15/bin/psql
else
  echo "PostgreSQL psql is required." >&2
  exit 2
fi

SYNC_TMP="$(mktemp -d /private/tmp/gimpshop-sync-concurrency.XXXXXX)"
SYNC_USER_CAP=40000000-0000-4000-8000-000000000001
SYNC_USER_RACE=40000000-0000-4000-8000-000000000002
SYNC_USER_STORAGE=40000000-0000-4000-8000-000000000003

SYNC_LOOPBACK="$("${SYNC_PSQL}" "${SYNC_DB_URL}" -X -Atq -v ON_ERROR_STOP=1 -c \
  "select coalesce(inet_server_addr() << inet '127.0.0.0/8' or inet_server_addr() = inet '::1', true)")"
if [[ "${SYNC_LOOPBACK}" != t ]]; then
  echo "Refusing to run destructive concurrency fixtures against a non-loopback database." >&2
  exit 2
fi

cleanup() {
  "${SYNC_PSQL}" "${SYNC_DB_URL}" -X -q -v ON_ERROR_STOP=1 -c \
    "delete from storage.objects where name like '40000000-0000-4000-8000-%'; delete from auth.users where id in ('${SYNC_USER_CAP}','${SYNC_USER_RACE}','${SYNC_USER_STORAGE}');" \
    >/dev/null 2>&1 || true
  rm -rf "${SYNC_TMP}"
}
trap cleanup EXIT

run_auth_sql() {
  local sync_user_id="$1"
  local sync_statement="$2"
  "${SYNC_PSQL}" "${SYNC_DB_URL}" -X -Atq -v ON_ERROR_STOP=1 -c \
    "begin; set local role authenticated; set local \"request.jwt.claims\" = '{\"sub\":\"${sync_user_id}\",\"role\":\"authenticated\"}'; ${sync_statement}; commit;"
}

read_json_path() {
  local sync_payload="$1"
  local sync_path="$2"
  "${SYNC_PSQL}" "${SYNC_DB_URL}" -X -Atq -v ON_ERROR_STOP=1 \
    -v payload="${sync_payload}" -v json_path="${sync_path}" <<'SQL'
select :'payload'::jsonb #>> string_to_array(:'json_path', ',');
SQL
}

"${SYNC_PSQL}" "${SYNC_DB_URL}" -X -q -v ON_ERROR_STOP=1 -c "
  insert into auth.users (
    id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at
  ) values
    ('${SYNC_USER_CAP}', 'authenticated', 'authenticated', 'sync-cap@example.test', '', clock_timestamp(), '{}', '{}', clock_timestamp(), clock_timestamp()),
    ('${SYNC_USER_RACE}', 'authenticated', 'authenticated', 'sync-race@example.test', '', clock_timestamp(), '{}', '{}', clock_timestamp(), clock_timestamp()),
    ('${SYNC_USER_STORAGE}', 'authenticated', 'authenticated', 'sync-storage@example.test', '', clock_timestamp(), '{}', '{}', clock_timestamp(), clock_timestamp());
"

# Seventeen simultaneous begins must serialize to sixteen admitted capabilities.
for sync_number in $(seq 1 17); do
  sync_operation="41000000-0000-4000-8000-$(printf '%012d' "${sync_number}")"
  run_auth_sql "${SYNC_USER_CAP}" "select public.begin_project_backup_write_v2(jsonb_build_object('version','project-backup-write-v2','operationId','${sync_operation}','projectId','cap-${sync_number}','expected',null,'explicitCreate',true,'manifest','[]'::jsonb))" \
    >"${SYNC_TMP}/cap-${sync_number}.out" 2>"${SYNC_TMP}/cap-${sync_number}.err" &
done
wait || true

SYNC_READY_COUNT="$(rg -l 'outcome.*ready' "${SYNC_TMP}"/cap-*.out | wc -l | tr -d ' ')"
SYNC_CAP_ERROR_COUNT="$(rg -l 'project_backup_prepared_operation_cap_exceeded' "${SYNC_TMP}"/cap-*.err | wc -l | tr -d ' ')"
if [[ "${SYNC_READY_COUNT}" != 16 || "${SYNC_CAP_ERROR_COUNT}" != 1 ]]; then
  echo "prepared-account-cap race failed: ready=${SYNC_READY_COUNT} cap_errors=${SYNC_CAP_ERROR_COUNT}" >&2
  exit 1
fi

# Retained-operation admission uses the same per-account advisory lock. Fill to
# one slot below the 4,096 write-history bound (including the 16 prepares above),
# then race two terminal conflicts; exactly one may consume the final slot.
"${SYNC_PSQL}" "${SYNC_DB_URL}" -X -q -v ON_ERROR_STOP=1 -c "
  insert into public.project_backup_operations (
    user_id, operation_id, project_id, kind, state, request_fingerprint,
    explicit_create, target_generation, target_rev, result_outcome,
    result_generation, result_rev, result_exists, result_payload,
    created_at, expires_at, completed_at
  )
  select
    '${SYNC_USER_CAP}', extensions.gen_random_uuid(), 'cap-1', 'write', 'conflict',
    extensions.digest(convert_to('history-' || n, 'UTF8'), 'sha256'), false,
    fence.generation, fence.rev, 'conflict', fence.generation, fence.rev,
    fence.project_exists, jsonb_build_object(
      'outcome', 'conflict', 'operationId', extensions.gen_random_uuid()::text,
      'current', jsonb_build_object('generation', fence.generation, 'rev', fence.rev, 'exists', fence.project_exists)
    ), clock_timestamp(), clock_timestamp() + interval '15 minutes', clock_timestamp()
  from generate_series(1, 4079) as history(n)
  cross join public.project_backup_fences as fence
  where fence.user_id = '${SYNC_USER_CAP}' and fence.project_id = 'cap-1';
"
for sync_number in 1 2; do
  sync_operation="45000000-0000-4000-8000-$(printf '%012d' "${sync_number}")"
  run_auth_sql "${SYNC_USER_CAP}" "select public.begin_project_backup_write_v2(jsonb_build_object('version','project-backup-write-v2','operationId','${sync_operation}','projectId','cap-1','expected',null,'explicitCreate',true,'manifest','[]'::jsonb))" \
    >"${SYNC_TMP}/history-${sync_number}.out" 2>"${SYNC_TMP}/history-${sync_number}.err" &
done
wait || true
SYNC_HISTORY_CONFLICTS="$(rg -l 'outcome.*conflict' "${SYNC_TMP}"/history-*.out | wc -l | tr -d ' ')"
SYNC_HISTORY_ERRORS="$(rg -l 'project_backup_write_operation_history_cap_exceeded' "${SYNC_TMP}"/history-*.err | wc -l | tr -d ' ')"
if [[ "${SYNC_HISTORY_CONFLICTS}" != 1 || "${SYNC_HISTORY_ERRORS}" != 1 ]]; then
  echo "write-history race failed: conflicts=${SYNC_HISTORY_CONFLICTS} cap_errors=${SYNC_HISTORY_ERRORS}" >&2
  exit 1
fi

# Two begins for one project admit exactly one prepared operation.
for sync_number in 1 2; do
  sync_operation="42000000-0000-4000-8000-$(printf '%012d' "${sync_number}")"
  run_auth_sql "${SYNC_USER_RACE}" "select public.begin_project_backup_write_v2(jsonb_build_object('version','project-backup-write-v2','operationId','${sync_operation}','projectId','same-project','expected',null,'explicitCreate',true,'manifest','[]'::jsonb))" \
    >"${SYNC_TMP}/same-${sync_number}.out" 2>"${SYNC_TMP}/same-${sync_number}.err" &
done
wait || true
SYNC_SAME_READY="$(rg -l 'outcome.*ready' "${SYNC_TMP}"/same-*.out | wc -l | tr -d ' ')"
if [[ "${SYNC_SAME_READY}" != 1 ]]; then
  echo "same-project begin race admitted ${SYNC_SAME_READY} writers" >&2
  exit 1
fi

# Prepare an active row and then race an update commit against exact delete.
SYNC_INITIAL_BEGIN="$(run_auth_sql "${SYNC_USER_RACE}" "select public.begin_project_backup_write_v2(jsonb_build_object('version','project-backup-write-v2','operationId','43000000-0000-4000-8000-000000000001','projectId','commit-delete','expected',null,'explicitCreate',true,'manifest','[]'::jsonb))")"
# Extract JSON with PostgreSQL itself to avoid a jq dependency.
SYNC_INITIAL_GENERATION="$(read_json_path "${SYNC_INITIAL_BEGIN}" 'target,generation')"
run_auth_sql "${SYNC_USER_RACE}" "select public.commit_project_backup_write_v2('43000000-0000-4000-8000-000000000001',jsonb_build_object('id','commit-delete','name','Race','notes','','colorTag',null,'documents','[]'::jsonb,'createdAtMs',1,'updatedAtMs',1))" >/dev/null
run_auth_sql "${SYNC_USER_RACE}" "select public.begin_project_backup_write_v2(jsonb_build_object('version','project-backup-write-v2','operationId','43000000-0000-4000-8000-000000000002','projectId','commit-delete','expected',jsonb_build_object('generation','${SYNC_INITIAL_GENERATION}','rev',1,'exists',true),'explicitCreate',false,'manifest','[]'::jsonb))" >/dev/null

run_auth_sql "${SYNC_USER_RACE}" "select public.commit_project_backup_write_v2('43000000-0000-4000-8000-000000000002',jsonb_build_object('id','commit-delete','name','Race update','notes','','colorTag',null,'documents','[]'::jsonb,'createdAtMs',1,'updatedAtMs',2))" >"${SYNC_TMP}/commit.out" 2>"${SYNC_TMP}/commit.err" &
SYNC_COMMIT_PID=$!
run_auth_sql "${SYNC_USER_RACE}" "select public.delete_project_backup_v2(jsonb_build_object('version','project-backup-delete-v2','operationId','43000000-0000-4000-8000-000000000003','projectId','commit-delete','expected',jsonb_build_object('generation','${SYNC_INITIAL_GENERATION}','rev',1,'exists',true)))" >"${SYNC_TMP}/delete.out" 2>"${SYNC_TMP}/delete.err" &
SYNC_DELETE_PID=$!
wait "${SYNC_COMMIT_PID}" || true
wait "${SYNC_DELETE_PID}" || true

SYNC_COMMIT_OUTCOME="$(read_json_path "$(<"${SYNC_TMP}/commit.out")" 'outcome')"
SYNC_DELETE_OUTCOME="$(read_json_path "$(<"${SYNC_TMP}/delete.out")" 'outcome')"
if [[ "${SYNC_COMMIT_OUTCOME},${SYNC_DELETE_OUTCOME}" != "committed,conflict" && "${SYNC_COMMIT_OUTCOME},${SYNC_DELETE_OUTCOME}" != "conflict,deleted" ]]; then
  echo "commit/delete race produced invalid outcomes: ${SYNC_COMMIT_OUTCOME},${SYNC_DELETE_OUTCOME}" >&2
  exit 1
fi

SYNC_ACTIVE_STATE="$("${SYNC_PSQL}" "${SYNC_DB_URL}" -X -Atq -c "
  select case
    when p.id is null and not f.project_exists and f.rev = 2 then 'deleted'
    when p.id is not null and f.project_exists and p.rev = 2 and p.backup_generation = f.generation then 'updated'
    else 'invalid'
  end
  from public.project_backup_fences f
  left join public.projects p on p.user_id = f.user_id and p.id = f.project_id
  where f.user_id = '${SYNC_USER_RACE}' and f.project_id = 'commit-delete';
")"
if [[ "${SYNC_ACTIVE_STATE}" == invalid || -z "${SYNC_ACTIVE_STATE}" ]]; then
  echo "commit/delete race violated project/fence invariants" >&2
  exit 1
fi

# Hold an admitted Storage metadata INSERT open. Delete must wait, then inventory
# that path and prevent the prepared write from publishing.
SYNC_STORAGE_CREATE="$(run_auth_sql "${SYNC_USER_STORAGE}" "select public.begin_project_backup_write_v2(jsonb_build_object('version','project-backup-write-v2','operationId','44000000-0000-4000-8000-000000000001','projectId','storage-delete','expected',null,'explicitCreate',true,'manifest','[]'::jsonb))")"
SYNC_STORAGE_GENERATION="$(read_json_path "${SYNC_STORAGE_CREATE}" 'target,generation')"
run_auth_sql "${SYNC_USER_STORAGE}" "select public.commit_project_backup_write_v2('44000000-0000-4000-8000-000000000001',jsonb_build_object('id','storage-delete','name','Storage race','notes','','colorTag',null,'documents','[]'::jsonb,'createdAtMs',1,'updatedAtMs',1))" >/dev/null
SYNC_STORAGE_BEGIN="$(run_auth_sql "${SYNC_USER_STORAGE}" "select public.begin_project_backup_write_v2(jsonb_build_object('version','project-backup-write-v2','operationId','44000000-0000-4000-8000-000000000002','projectId','storage-delete','expected',jsonb_build_object('generation','${SYNC_STORAGE_GENERATION}','rev',1,'exists',true),'explicitCreate',false,'manifest',jsonb_build_array(jsonb_build_object('documentId','doc','sha256',repeat('d',64),'byteLength',5))))")"
SYNC_STORAGE_PATH="$(read_json_path "${SYNC_STORAGE_BEGIN}" 'uploads,0,path')"
run_auth_sql "${SYNC_USER_STORAGE}" "insert into storage.objects(bucket_id,name,metadata) values('project-files','${SYNC_STORAGE_PATH}','{\"size\":5}'::jsonb); select pg_sleep(1)" >"${SYNC_TMP}/storage.out" 2>"${SYNC_TMP}/storage.err" &
SYNC_STORAGE_PID=$!
sleep 0.1
run_auth_sql "${SYNC_USER_STORAGE}" "select public.delete_project_backup_v2(jsonb_build_object('version','project-backup-delete-v2','operationId','44000000-0000-4000-8000-000000000003','projectId','storage-delete','expected',jsonb_build_object('generation','${SYNC_STORAGE_GENERATION}','rev',1,'exists',true)))" >"${SYNC_TMP}/storage-delete.out" 2>"${SYNC_TMP}/storage-delete.err" &
SYNC_STORAGE_DELETE_PID=$!
wait "${SYNC_STORAGE_PID}"
wait "${SYNC_STORAGE_DELETE_PID}"

SYNC_STORAGE_INVENTORY="$("${SYNC_PSQL}" "${SYNC_DB_URL}" -X -Atq -c "
  select count(*)
  from public.project_backup_cleanup_items
  where user_id = '${SYNC_USER_STORAGE}' and object_path = '${SYNC_STORAGE_PATH}' and state = 'pending';
")"
if [[ "${SYNC_STORAGE_INVENTORY}" != 1 ]]; then
  echo "upload/delete race did not retain exact cleanup inventory" >&2
  exit 1
fi

echo "project-sync concurrency checks passed: prepared and retained-history caps, per-project admission, commit/delete CAS, upload/delete inventory"
