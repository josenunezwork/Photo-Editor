# 2. Opt-in Cloud backup of Library projects to Supabase

- **Status:** Accepted
- **Date:** 2026-07-17 (amended 2026-09-08)
- **Deciders:** GIMPshop Web maintainers (owner-authorized policy change)
- **Scope:** The optional hosted control plane and a signed-in hosted user's
  explicitly enabled Library project. Standalone/static builds
  (`VITE_HOSTED_ACCESS_ENABLED` unset) have no Cloud backup upload path.

## Context

Cloud backup is the narrowly scoped exception to the product's local-first
storage boundary. It stores an explicitly enabled project's bounded metadata and
snapshot archives so that the owner can retrieve them on another device. It is a
backup service, not collaboration or a live merge service.

The original direct owner-scoped writes to `public.projects` and stable
owner-prefix Storage paths could not safely coexist with a client that needs
delete/recreate protection, idempotent ambiguous retries, and exact cleanup.
The protocol therefore advances in two migrations: S1a creates and backfills the
version-2 substrate while preserving the legacy read/write path; S1b replaces all
browser mutation authority atomically. This decision governs the data and
authority boundary. It does not authorize a deployment.

## Decision

### Explicit local authority

Cloud backup starts only when the user explicitly enables it for one local
project. The durable local sidecar binds the project id to its local
incarnation, the signed-in account, and a consent epoch. A missing or malformed
sidecar, an account or incarnation mismatch, or the old `sync.enabled` flag is
**Local only** and cannot upload.

Enabling always creates a fresh account binding and consent epoch. Disabling
rotates that durable consent before an older runner is awaited. Signing out
invalidates active work; a changed Auth user or expired lease does the same
before the session/projection changes. Account deletion and erase clear the
relevant sidecars. Controller setup is also tied to the exact session and lease
generation, so a delayed setup cannot register an old account's engine.
A downloaded project is installed Local only: a remote row, a download, a
sign-in, or server protocol capability never creates upload consent. A remote
tombstone requires an explicit recreate attempt against its returned fence.

Before its first v2 write begin request, the browser durably records the exact
request identity: operation ID, expected fence, explicit-create choice, and
manifest. If a commit response is lost, the same current account, incarnation,
and consent epoch replay that exact begin request before it refetches or derives
new input. The fence is checked immediately before the replay RPC, so a stale
sidecar cannot turn a delayed retry into a write.

An explicit cloud delete first writes a same-account disabled-consent postimage
and durable delete-operation identity. If its remote deletion or cleanup fails,
the local project remains, the failure remains visible, and the same account can
retry the exact disabled operation and its pending cleanup even when the remote
row is already absent. Local-plus-cloud deletion does not remove the local
project until remote cleanup reaches a terminal result. A presentation projection
has three states: loading/unknown, enabled, and Local only. It is account-bound
and cannot be replaced by a raw `project.sync.enabled` read; unknown blocks Cloud
mutation admission until the sidecars are loaded.

### Bounded data model

Each enabled project has one owner-scoped `public.projects` row. Its bounded
metadata includes name, notes, colour tag, timestamps, and a `documents` JSON
array (at most 64 items and 4 MiB). Snapshot-source documents may have an
archive in the private `project-files` bucket; handle-source documents do not
upload their source files. The bucket limits an individual object to 50 MiB.
Recents, analytics, undo/recovery data, local file handles, and other Library
side tables stay on the device.

Version 2 adds a persistent generation/revision fence per `(user_id,
project_id)`, an operation ledger, an exact upload manifest, and a retryable
cleanup inventory. The fence survives deletion, so delete/recreate cannot
silently reuse an old generation. The operation ledger is bounded (at most 16
prepared operations per account, one per project) and uses an operation UUID
that the client persists before its first request. It retains no project
payload: terminal results are capped at 64 KiB and reject a `project` key, so
delete and retry records do not retain names, notes, or thumbnails.

The server derives every new archive path from the authenticated account, target
generation, operation id, document id, and claimed SHA-256:

```text
<user-id>/v2/<project-id>/<generation>/<operation-id>/<document-id>/<sha256>.gimpshop
```

The client cannot select this path and uploads with `upsert: false`. An archive
must be between 1 byte and 50 MiB; a manifest has at most 64 unique documents.
Prepared uploads expire after 900 seconds. Retry operation IDs have a 30-day
retention contract. Terminal rows may be pruned only after their `completed_at`
is older than 30 days and they have neither pending cleanup nor a pending upload
item. Persistent fences and tombstones are never pruned.

History admission is bounded without turning the bounds into a deletion escape
hatch. Fresh write admission stops at 4,096 retained write operations per
account. New project ids stop at 1,024 persistent fences per account, while an
existing fenced id can still write, recreate, delete, and clean up. Ordinary
no-op/conflict delete admission stops at 1,024 retained delete operations; an
exact active-project delete bypasses that threshold. These are admission
thresholds, not absolute retained-row counts. The server reports each threshold
as SQLSTATE `54000` with a specific history-cap reason.

### S1a compatibility and S1b mutation barrier

S1a is additive. It backfills fences and mirrors legacy project mutations so
that fences remain correct while existing direct writes still exist. The v2
mutation RPCs remain unavailable to browser clients during this phase. Reads of
legacy rows and legacy objects remain owner-scoped and available.

S1b is one database transaction. It revokes direct authenticated
`INSERT`/`UPDATE`/`DELETE` access to `public.projects`, removes the broad Storage
write policies, installs only exact operation-qualified Storage `INSERT` and
`DELETE` policies (with no update policy), grants the fixed v2 RPC set, asserts
the resulting grants and policies, and sets `legacyMutationsDenied` last. If an
earlier step fails, the transaction rolls back and the capability remains false.

The client enables its mutation adapter only when the capability response is
exactly protocol version 2, `legacyMutationsDenied: true`, 64 manifest items,
52,428,800 maximum object bytes, a 900-second prepare TTL, and a 2,592,000-second
idempotency retention value. Otherwise it exposes read compatibility only; it
does not fall back to legacy mutations. Old clients can still read legacy data
but their direct writes and stable-path overwrites fail after S1b. An old client
is not promised to download newly written v2 paths.

### Publication, integrity, conflicts, and cleanup

All v2 mutations use authenticated, fixed-search-path RPCs that derive the
account from `auth.uid()`. A write begins with the expected fence, creates an
exact prepared manifest, uploads the server-returned paths, then commits against
the same generation/revision. Commit requires each new archive reference to
match that operation's manifest and a Storage metadata row with the reported
size. It may retain an existing reference only when the locked predecessor row
already referenced that same document.

PostgreSQL verifies path membership and reported size; it does **not** hash the
object bytes. The client hashes and length-checks each archive before upload and
checks both again before decoding a v2 download. Legacy archives have no
historical digest and retain only their existing decode validation. This is a
client integrity check, not a server-side proof of stored-byte content.

Project metadata remains last-write-wins by `updated_at_ms`, with generation and
revision compare-and-swap protecting publication. Equal timestamps with identical
canonical data return `current`; equal timestamps with different data conflict.
A conflict does not grant authority or silently retry: the client rereads its
local fence and the returned remote fence, then explicitly adopts, stops, or
starts a new operation.

Abandon, expiry, conflict, replacement, and delete retain exact object paths in
the cleanup inventory. Cleanup only removes those admitted paths and completion
remains pending while a Storage metadata row exists. This is deliberately
conservative because Storage bytes and PostgreSQL metadata are not a physical
transaction: a losing object can exist briefly, cannot be published, and remains
unreachable until cleanup or account-deletion traversal removes it. Account
deletion remains responsible for recursively clearing the account's Storage
prefix before deleting its Auth user.

At the server-protocol layer, malformed legacy archived entries are repairable
and deletable. The server creates cleanup authority only for fully validated
canonical account/project paths; it deliberately leaves an unprovable legacy
path out of the cleanup inventory. The accepted client implementation at
`deb25fc7` treats a row with valid identity and deletion-fence fields but
unreadable historical `documents` as a delete-only descriptor. It retains only
bounded display metadata and the exact server fence: it exposes no document
metadata or Storage paths, does not reconcile, upload, download, or install the
project, and cannot silently act on it. Other valid rows remain listable. An
explicit Delete uses the exact durable v2 operation and cleanup retry path; it
does not infer cleanup paths from malformed document data. After verified v2
deletion and cleanup, both a remote-card Delete with matching enabled local
authority and a coordinated local-plus-cloud deletion evict the unreadable
summary. Malformed top-level identity or fence fields still reject the response.
Local client tests do not establish that historical hosted data has been
exercised or that the path has been deployed. Recursive account deletion remains
the backstop for unprovable orphan bytes.

### Deployment and rollback boundary

Before a v2 static client is published, apply and canary S1a and S1b server-first.
The intended mixed-version interval is fail-closed for mutations: legacy clients
retain reads and receive write failures. A deployment review must separately test
old-client denials, v2 upload/commit/delete/ambiguous retry, resumed cleanup,
download digest failure, account switching, and account cleanup.

Rollback never restores broad table DML or owner-prefix Storage writes. Keep the
two migrations and redeploy a compatible v2 client, or withdraw Cloud backup
mutations while preserving reads. Reverting to a pre-v2 client yields safe write
failures; it is not a working mutation rollback. Keep protocol rows and sidecar
decoders until the retention window has passed and pending cleanup is complete.

## Consequences

- The opt-in exception remains per project and positive local consent remains
  the sole local upload authority.
- Storage remains private and owner-scoped. Direct browser table/object writes
  are replaced by the bounded RPC/manifest path after S1b.
- Concurrent edits remain last-write-wins backup behavior, not a collaboration
  guarantee. Aggregate storage quotas, resumable uploads, and client-side
  end-to-end encryption remain deferred.
- The implementation has local PostgreSQL qualification with Auth and Storage
  compatibility doubles. It does not establish Supabase Auth, PostgREST, Storage
  HTTP/object-store, Edge Function, live deployment, or production guarantees.

## References

- `supabase/migrations/20260718000100_project_sync.sql` — original opt-in table,
  bucket, bounds, and read policies.
- `supabase/migrations/20260908000100_project_sync_protocol_v2.sql` — S1a fence,
  operation, manifest, cleanup, and RPC substrate.
- `supabase/migrations/20260908000200_project_sync_legacy_write_barrier.sql` —
  S1b atomic legacy mutation denial and exact grants/policies.
- `src/lib/hosted/projectSync.ts` and `src/lib/hosted/syncEngine.ts` — capability
  gating, immutable archive transport, digest checks, local authority, and
  cleanup orchestration.
- [Database architecture](../DATABASE_ARCHITECTURE.md) and
  [Hosted deployment](../HOSTED_DEPLOYMENT.md) — schema and operator boundaries.
