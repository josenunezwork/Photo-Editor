# 2. Opt-in Cloud backup of Library projects to Supabase

- **Status:** Accepted
- **Date:** 2026-07-17
- **Deciders:** GIMPshop Web maintainers (owner-authorized policy change)
- **Scope:** The optional hosted control plane only, and only for **signed-in hosted
  users who explicitly opt a project in**. Standalone/static builds
  (`VITE_HOSTED_ACCESS_ENABLED` unset) render zero cloud UI, load zero Supabase code,
  and have no upload path whatsoever. See `AGENTS.md` (the amended "opt-in Cloud
  backup" clause and Guardrails bullet on uploads) and ADR 0001.

## Context

The IMP7 "Projects, Round 2" owner goal adds a full-content Projects browser and,
on top of it, an **opt-in Cloud backup** so a signed-in hosted user can back a
project up to the deployed Supabase environment and restore it from another device.

Until now the contract was an **absolute prohibition** on uploading any Library
content. That prohibition is stated in three places, each of which deliberately
deferred document storage to "a separate design":

- `AGENTS.md` Guardrails — "Do NOT upload image pixels, documents, exports, undo
  history, or recovery data … the `gimpshop-library` and `gimpshop-library-tiles`
  IndexedDB databases … stay on the user's device and are never sent to the hosted
  control plane."
- `docs/ARCHITECTURE.md:53` — "The hosted database contains only account,
  subscription, short-lived lease, rate-limit, configuration, and audit metadata;
  document pixels and project files never cross that boundary."
- `docs/DATABASE_ARCHITECTURE.md:15-18` — the control plane "does **not** store or
  process canvas pixels, layer textures, native `.gimpshop` projects, imported
  files, exports … Supabase Storage is not part of this architecture", and
  `:838-840` — "If uploaded/cloud documents become a product requirement, design a
  separate … object-storage and data-governance architecture. It is explicitly
  outside this control plane."

The owner has explicitly authorized amending the guardrail for this **opt-in**
path. This ADR is the "separate design" those clauses called for: it narrows the
exception to per-project user consent, keeps everything else on-device, and adds
the object-storage and data-governance model that was previously out of scope.

## Decision

Add an **opt-in, per-project Cloud backup** feature named **"Cloud backup"** in all
UI copy (last-write-wins semantics make "backup", not "sync", the honest word).

**Storage model.** Per opted-in project:

- **One Postgres row** in a new owner-scoped `public.projects` table holding the
  project's metadata: `name`, `notes`, `color_tag`, timestamps, and a `documents`
  jsonb of per-document metadata **including the ≤48 KB thumbnails**. The jsonb
  payload is bounded by a **4 MiB** `CHECK` constraint so the metadata row can never
  grow into a bulk-data channel.
- **One Storage object per snapshot-source document** in a new **private** Supabase
  Storage bucket `project-files`, at `project-files/<userId>/<projectId>/<docId>`.
  The artifact is a `.gimpshop` ZIP archive **extended with an optional
  `composite.png` entry**, built CPU-side from the tile snapshot (lossless layers +
  masks + ICC + selection). Each object is capped at **50 MiB** by the bucket's
  `file_size_limit`; oversized documents are skipped with a visible notice.

**What never uploads.** Handle-source documents (the user's own on-disk files) are
**never** uploaded — their metadata/thumbnail appears remotely flagged "file on
original device", and the detail view hints to snapshot them to include them.
Analytics counters, sync bookkeeping, the recents side-table, undo/recovery data,
and `FileSystemFileHandle`s never leave the device.

**Transport: direct supabase-js under RLS, NO new Edge Functions.** The existing
supabase client (from `HostedAccessGateImpl`) is reused; reads and writes go
straight to the `public.projects` table and the `project-files` bucket, both
guarded by **per-user-folder / owner-scoped RLS**. Rationale: there is **zero
server business logic** needed beyond RLS policies, `CHECK`/size constraints, and a
row-count trigger — no seat math, no Stripe reconciliation, no signed-URL brokering.
A signed-URL Edge Function would add a moving part (deploy target, its own
authz surface, more CI) for no correctness gain over RLS on a private bucket. The
existing pgTAP harness (`supabase test db` in CI) covers the new policies and
constraints, matching how the control plane is already proven.

**Quotas / abuse bounds.** Per-object **50 MiB** bucket cap (above), plus a
**100-projects-per-user** trigger on `public.projects` to bound row growth.

**Reconciliation: last-write-wins by client `updated_at_ms`** at project
granularity. A server `rev` counter lets a pull detect that the remote advanced
since our last push: if local is newer we overwrite and surface the informational
**"Cloud copy replaced"** notice; if remote is newer we adopt remote metadata,
reconciling documents by id (matching local refs keep their sources; remote-only
docs become downloadable `placeholder` refs; locally-known docs absent remotely are
removed with their snapshot cascade).

**Delete semantics.** Deleting a backed-up project locally offers a checkbox "Also
delete cloud backup" (default ON); leaving it unchecked keeps an "In cloud" card. A
**remote** deletion never destroys local data — the local project flips to "Cloud
backup removed" and keeps everything. Cloud deletion is **real deletion** (row +
Storage objects). Account deletion cascades the `public.projects` rows via foreign
key, and the existing delete-account function removes the user's `project-files`
storage folder.

## Consequences

**Positive**

- The absolute "no uploads" guarantee still holds for every build that does not
  opt in: standalone builds ship no cloud code, and hosted builds upload only the
  specific projects a signed-in user explicitly enables. On-device-only data
  (analytics, recents, undo, recovery, file handles) stays absolute.
- No new server surface: RLS + constraints + one trigger express the whole policy,
  regression-gated by the same pgTAP net that already guards the control plane. No
  new Edge Function, no new npm dependency.
- Restore-from-another-device works from lossless `.gimpshop` archives, so backed-up
  documents round-trip with layers, masks, ICC, and selection intact.

**Negative / risks / deferred**

- **No per-user aggregate storage quota yet.** Only the per-object 50 MiB cap and the
  100-projects-per-user trigger bound usage; enforcement over aggregate
  `storage.objects` size is **deferred** — revisit if abuse appears.
- **No resumable/chunked uploads.** Single-shot uploads are viable under the 50 MiB
  per-object cap; chunking is deferred.
- **No client-side end-to-end encryption this round.** Encryption is Supabase's
  at-rest default; the private bucket + owner-scoped RLS is the confidentiality
  boundary. E2E encryption is deferred.
- **Last-write-wins loses concurrent multi-device edits silently by design.** This is
  an accepted trade for "backup", not "sync"; the loss is surfaced after the fact via
  the "Cloud copy replaced" notice rather than prevented.

## References

- `AGENTS.md` — amended top clause ("opt-in Cloud backup") and the Guardrails
  uploads bullet (two-part unconditional / opt-in rule) that this ADR governs.
- `docs/adr/0001-hosted-control-plane-database.md` — why the control plane is on
  Supabase Postgres (the substrate this feature reuses).
- `docs/ARCHITECTURE.md:53`, `docs/DATABASE_ARCHITECTURE.md:15-18, :838-840` — the
  prior clauses that gated hosted document storage behind a separate design; this
  ADR is that design.
- `supabase/migrations/*_hosted_project_backup.sql` (IMP7-04) — the `public.projects`
  table, `project-files` bucket, RLS policies, size/jsonb constraints, and the
  100-projects-per-user trigger; with pgTAP coverage in `supabase/tests/`.
- IMP7 "Projects, Round 2" round brief — the binding product + architecture design.
