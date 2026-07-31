# 1. Supabase Postgres for the hosted control plane

- **Status:** Accepted
- **Date:** 2026-07-16
- **Deciders:** GIMPshop Web maintainers
- **Scope:** The optional hosted control plane only (identity, 10-seat admission,
  billing, audit, runtime config). The image-processing engine remains 100%
  client-side and offline-first; a normal `npm run build` ships zero cloud config.
  See `AGENTS.md` (the "optional hosted control plane" clause and guardrails).

## Context

The hosted control plane enforces a hard product invariant: **at most 10 free
concurrent users may hold an admission lease at once**, and billing entitlement is
webhook-authoritative (browser redirects never grant access). Getting this right
under concurrency is the whole point of having a server-side database — a naive
implementation races and either over-admits (giving away paid capacity) or
double-charges/double-provisions on Stripe reconciliation.

The schema is deliberately load-bearing on Postgres-specific primitives that the
alternatives below cannot express natively:

- **Transaction-scoped advisory locks for atomic seat admission.** Every
  capacity-changing path serializes on the same `pg_catalog.pg_advisory_xact_lock(...)`
  before it counts live leases and admits or denies:
  `supabase/migrations/20260713000100_hosted_control_plane.sql:515-517, :669-671,
  :772-774` and `supabase/migrations/20260714000100_billing_account_hardening.sql:256-258,
  :458-460, :707-708, :991-993`. This is what makes "exactly 10 granted, 10 denied"
  hold under 20 simultaneous claims.
- **`SECURITY DEFINER` functions with a pinned `search_path`.** Privileged admission
  and billing routines run as `SECURITY DEFINER set search_path = pg_catalog, public`,
  and this is asserted, not just intended: the pgTAP suite fails the build if any
  privileged function is not a definer function with the pinned path
  (`supabase/tests/hosted_control_plane.test.sql:105-141`). The `auth.users` insert
  trigger `public.control_plane_handle_new_user()` provisions the profile row
  (`supabase/migrations/20260713000100_hosted_control_plane.sql:300-327`).
- **Column-level `GRANT`s.** `authenticated` gets `select`/`update` on an explicit,
  narrow column list of `profiles` and read-only access to config, not table-wide
  privileges (`supabase/migrations/20260713000100_hosted_control_plane.sql:1172-1192`).
- **Row Level Security across 9 control-plane tables** (7 in the base migration, 2 in
  the hardening migration) so the browser-facing anon/authenticated roles can only ever
  see their own rows.
- **Typed / bounded `CHECK` constraints on jsonb and text**, e.g. `jsonb_typeof(...) =
  'object'` on payload columns and `char_length(...) between ...` bounds on provider,
  action, and target fields
  (`supabase/migrations/20260713000100_hosted_control_plane.sql:65, :97, :102, :123-125`).
- **A CI-gated correctness net that only runs on Postgres.** The 106-assertion hosted
  control-plane suite (`supabase/tests/hosted_control_plane.test.sql:6`) and the
  41-assertion project-sync suite (`supabase/tests/project_sync.test.sql:6`) run with a
  20-way concurrency race harness (`supabase/tests/concurrent_capacity.mjs`) in the
  `hosted-database` CI job, which executes `supabase test db` and
  `npm run hosted:test:capacity` against a real local Supabase stack.

The decision is which managed database/backend to build this control plane on.

## Decision

**Use Supabase (managed PostgreSQL + bundled Auth + co-located Edge Functions) as the
hosted control plane.** All authorization and admission logic lives in the database as
`SECURITY DEFINER` functions, RLS policies, column grants, and advisory-lock–guarded
transactions, and is proven in CI by pgTAP and the concurrency harness before any deploy.

## Consequences

**Positive**

- The 10-seat invariant and Stripe reconciliation are enforced *inside a single database
  transaction* with an advisory lock — no external lock service, no application-layer
  mutual exclusion, no distributed-consensus glue.
- Authorization is data-local: RLS + column grants + definer functions mean the browser
  can talk to the database directly with the anon/authenticated keys and still cannot
  exceed its rights. Secrets never enter `VITE_*` (per `AGENTS.md` guardrails).
- Correctness is testable *without a live cloud account*: the pgTAP suite and the
  concurrency proof run on an ephemeral local Supabase in CI, so this ADR's guarantees
  are regression-gated.
- Bundled Auth (`auth.users` + the new-user trigger) and co-located Edge Functions remove
  a whole class of integration/ops work that self-hosting would reintroduce.

**Negative / risks**

- **Postgres/Supabase lock-in.** The authorization model is expressed in
  Postgres-specific features; migrating engines would be a rewrite, not a port. This is
  an accepted trade — the invariant *is* the product, and these features are how it is met.
- **Single global admission lock (known operational trade-off).** Every capacity path
  currently serializes on one advisory-lock key,
  `hashtextextended('gimpshop.control_plane.free_capacity', 0)`
  (`supabase/migrations/20260713000100_hosted_control_plane.sql:515-517`). At the current
  10-seat scale the serialized critical section is negligible, and the trade-off is
  documented as deliberate (`docs/DATABASE_ARCHITECTURE.md:465-467`). This is a **usage
  bug (an over-broad lock scope), not a Postgres limitation**, and is addressed by
  narrowing the lock key in the admission-lock-scope-narrowing migration rather than by
  changing engines; measure lock wait time before admission volume grows by orders of
  magnitude.

## Alternatives considered

### Firebase (Firestore + Cloud Functions)

Rejected. Firestore has no server-side cross-table transactions with row-level
authorization and no advisory locks. The 10-seat admission and Stripe reconciliation would
have to move into Cloud Functions coordinated by an **external lock service**, which
reintroduces exactly the races this schema eliminates atomically in one Postgres
transaction. Security rules cannot express the `SECURITY DEFINER` + column-grant + RLS
model we rely on.

### Turso / libSQL (edge SQLite)

Rejected. No RLS and no advisory locks, and weaker concurrent-writer guarantees than a
single-primary Postgres. The seat invariant depends on serialized, transaction-scoped
mutual exclusion plus row-level policy enforcement; libSQL cannot provide either, so the
admission logic would again spill into the application layer.

### PlanetScale (Vitess/MySQL)

Rejected. No RLS and no advisory locks. Sharded MySQL forces all authorization into the
application layer, discarding the "authorization lives in the database, proven by pgTAP"
property that makes the control plane auditable and CI-gated.

### Self-hosted Postgres + PostgREST

Rejected — even though it keeps every database guarantee we depend on (advisory locks,
`SECURITY DEFINER`, RLS, column grants, CHECK constraints). It forfeits the bundled
managed **Auth** (`auth.users` and the `control_plane_handle_new_user` trigger at
`supabase/migrations/20260713000100_hosted_control_plane.sql:300-327`), the co-located
**Edge Functions**, and the CLI / pgTAP / migration tooling that is *already wired into
CI* (`.github/workflows/ci.yml:67-100`). Those are exactly what Supabase provides on top of
the same Postgres, so self-hosting is pure operational overhead for no correctness gain.

## References

- `AGENTS.md` — optional hosted control plane clause + guardrails (no pixels to the server).
- `docs/DATABASE_ARCHITECTURE.md` — hosted schema, admission invariants, RLS, billing flow,
  and the single-advisory-lock trade-off note (`:465-467`).
- `docs/HOSTED_DEPLOYMENT.md` — production deployment, security, and rollback runbook.
- `supabase/migrations/20260713000100_hosted_control_plane.sql`,
  `supabase/migrations/20260714000100_billing_account_hardening.sql` — the schema.
- `supabase/tests/hosted_control_plane.test.sql`, `supabase/tests/concurrent_capacity.mjs` —
  the CI correctness net.
