# Hosted Database Architecture

## Purpose and boundary

Creative Gates is still a client-side image editor. The optional hosted database
is a compact **identity, admission, billing, and operations control plane**. It
answers these questions:

1. Who is signed in?
2. Is one of the 10 free concurrent seats available?
3. Does this user have a current paid subscription that bypasses the free pool?
4. Can operators prove what the admission and billing systems did?
5. Can an authenticated user be deleted without leaving a live Stripe charge?
6. When a user explicitly enables Cloud backup for a project, can that project
   use an owner-scoped metadata row and private snapshot storage?

By default it does **not** store or process canvas pixels, layer textures,
native project files, imported files, exports, undo history, clipboard
content, automation image context, or IndexedDB recovery archives — those remain
on the user's device. There is now one deliberate, **opt-in** exception: the
per-project **Cloud backup** feature (IMP7 "Projects, Round 2"). A signed-in
hosted user may back an individual project up to the owner-scoped
`public.projects` table and the private `project-files` Supabase Storage bucket.
Supabase Storage is therefore **part of this architecture, but only for that
opt-in path**; nothing is uploaded without an explicit per-project user opt-in,
and analytics, recents, undo/recovery data, and file handles are never uploaded
even for a backed-up project. The design record is
[adr/0002-hosted-project-backup.md](./adr/0002-hosted-project-backup.md); the
schema, RLS, and cascades are documented under **Opt-in project backup** below.

The implementation is versioned in
`supabase/migrations/20260713000100_hosted_control_plane.sql`,
`supabase/migrations/20260714000100_billing_account_hardening.sql`, the
subsequent hardening migrations, `supabase/migrations/20260718000100_project_sync.sql`,
and the S1a/S1b Cloud backup protocol migrations dated `20260908`, plus
`supabase/functions/`. This document describes the repository implementation;
it is not evidence that any migration has been applied to a hosted project.

## System context

```mermaid
flowchart TB
  subgraph Browser["Untrusted browser"]
    UI["Hosted access gate"]
    Editor["Local React/WebGL2 editor"]
    Local["Local files + IndexedDB"]
    Editor <--> Local
  end

  Pages["Cloudflare Pages\nstatic public assets"]

  subgraph Supabase["Supabase production project"]
    Auth["Auth\nauth.users + JWT"]
    Gateway["Edge gateway"]
    AccessFn["access-session"]
    CheckoutFn["create-checkout-session"]
    PortalFn["create-billing-portal"]
    DeleteFn["delete-account"]
    WebhookFn["stripe-webhook"]
    DB[("PostgreSQL control plane")]
  end

  Stripe["Stripe Checkout / Billing / Portal"]
  SMTP["Custom SMTP"]

  UI --> Pages
  UI --> Auth
  Auth --> SMTP
  UI -->|"JWT + claim / heartbeat / release"| Gateway
  Gateway --> AccessFn
  UI -->|"JWT"| CheckoutFn
  UI -->|"JWT"| PortalFn
  UI -->|"JWT + typed email confirmation"| DeleteFn
  AccessFn -->|"user-scoped atomic RPC"| DB
  CheckoutFn -->|"service-only customer mapping"| DB
  PortalFn -->|"service-only customer lookup"| DB
  DeleteFn -->|"service-only deletion state machine"| DB
  CheckoutFn --> Stripe
  PortalFn --> Stripe
  DeleteFn -->|"expire Checkout + cancel billing + delete customer"| Stripe
  Stripe -->|"signed raw webhook"| WebhookFn
  WebhookFn -->|"service-only atomic projection"| DB

  UI -. "control-plane data only" .-> DB
  UI -->|"explicit per-project backup only"| Storage["Private project-files Storage"]
```

Cloudflare and all `VITE_*` values are public. Supabase Edge Functions are the
only components with Stripe and administrative database credentials. The
browser presents a Supabase JWT, but PostgreSQL recomputes capacity and paid
entitlement on every lease claim/heartbeat; client claims are never trusted.

## Core invariants

The architecture is correct only while all of these remain true:

1. **At most 10 live free users consume seats.** All capacity-changing RPCs
   serialize on the same PostgreSQL transaction advisory lock.
2. **One user consumes at most one seat.** `access_leases.user_id` is the
   primary key even if that account opens several tabs.
3. **Abandoned sessions self-heal.** A lease lasts 90 seconds and the client is
   told to heartbeat every 30 seconds. Expiry, not `beforeunload`, is the
   correctness mechanism.
4. **Paid means an exact current product.** Only a Stripe subscription with
   status `active` or `trialing`, the configured exact Price ID, and a future
   `current_period_end` bypasses the free pool.
5. **Configuration mismatch fails closed.** An empty or different database
   `stripe_paid_price_id` makes every account non-paid even if another Stripe
   product is active.
6. **Stripe webhooks are the billing authority.** A Checkout success redirect
   never grants access by itself.
7. **Webhook delivery is idempotent and ordered.** Provider event IDs are
   unique, and an event older than the last applied subscription event cannot
   overwrite newer state.
8. **The browser cannot write billing or capacity rows directly.** It can call
   narrowly granted authenticated RPCs; billing projection and cleanup are
   service-only.
9. **Editor content stays local unless a user opts in to Cloud backup.** The
   control-plane schema and functions carry account, lease, and Stripe metadata;
   the separate private `project-files` bucket receives only explicitly backed-up
   project snapshot archives and their bounded metadata (including the documented
   small per-document thumbnails).
10. **Hosted gating is optional.** A build without the hosted flag never needs
    this database and retains the original offline editor behavior.
11. **One active Checkout attempt exists per user.** PostgreSQL owns its
    server-generated Stripe idempotency key; caller headers cannot select it.
12. **A user cannot silently acquire a second live subscription.** A different
    provider subscription ID is a projection conflict. The only replacement is
    a verified Checkout completion tied to a persisted attempt after the prior
    subscription is already `canceled` or `incomplete_expired`.
13. **Account deletion is provider-first.** Checkout sessions and Stripe
    billing are cleaned before Supabase Auth is deleted, and a bounded durable
    tombstone handles final provider events.
14. **Webhook persistence is redacted and finite.** The raw signed request is
    used only in memory for verification; PostgreSQL stores a bounded summary.

## Entity relationship model

```mermaid
erDiagram
  AUTH_USERS ||--|| PROFILES : "creates"
  AUTH_USERS ||--o| SUBSCRIPTIONS : "owns"
  AUTH_USERS ||--o| ACCESS_LEASES : "holds"
  AUTH_USERS ||--o{ RATE_LIMIT_BUCKETS : "is throttled by"
  AUTH_USERS ||--o{ BILLING_CHECKOUT_ATTEMPTS : "starts"
  AUTH_USERS ||--o{ PROJECTS : "backs up explicitly"
  AUTH_USERS |o--o| ACCOUNT_DELETION_REQUESTS : "leaves tombstone"
  AUTH_USERS o|--o{ AUDIT_LOG : "may act in"

  AUTH_USERS {
    uuid id PK
    text email "managed by Supabase Auth"
  }
  PROFILES {
    uuid id PK,FK
    text display_name
    text avatar_url
    timestamptz last_seen_at
    timestamptz created_at
    timestamptz updated_at
  }
  SUBSCRIPTIONS {
    uuid id PK
    uuid user_id FK,UK
    text provider
    text provider_customer_id UK
    text provider_subscription_id UK
    text provider_event_id
    timestamptz provider_event_created_at
    text status
    text price_id
    timestamptz current_period_start
    timestamptz current_period_end
    boolean cancel_at_period_end
    timestamptz canceled_at
    jsonb provider_payload
  }
  ACCESS_LEASES {
    uuid user_id PK,FK
    uuid lease_token UK
    uuid client_instance_id
    boolean seat_consuming
    timestamptz claimed_at
    timestamptz heartbeat_at
    timestamptz expires_at
    timestamptz released_at
  }
  RATE_LIMIT_BUCKETS {
    uuid user_id PK,FK
    text action PK
    timestamptz window_started_at
    int request_count
    timestamptz updated_at
  }
  BILLING_CHECKOUT_ATTEMPTS {
    uuid id PK
    uuid user_id FK
    text price_id
    text state
    text server_idempotency_key UK
    text provider_checkout_session_id UK
    text checkout_url
    timestamptz expires_at
    timestamptz completed_at
  }
  ACCOUNT_DELETION_REQUESTS {
    uuid id PK
    uuid user_id UK "deliberately no FK"
    text provider_customer_id UK
    text provider_subscription_id UK
    text_array provider_checkout_session_ids
    text state
    timestamptz provider_cleanup_completed_at
    timestamptz auth_deleted_at
    timestamptz completed_at
  }
  BILLING_EVENTS {
    uuid id PK
    text provider
    text provider_event_id UK
    text event_type
    timestamptz provider_event_created_at
    boolean livemode
    jsonb payload
    text processing_status
    int attempts
    text last_error
    timestamptz received_at
    timestamptz processed_at
  }
  RUNTIME_CONFIG {
    text key PK
    jsonb value
    text description
    boolean is_public
    uuid updated_by FK
  }
  AUDIT_LOG {
    bigint id PK
    uuid actor_user_id FK
    text actor_role
    text action
    text target_type
    text target_id
    jsonb metadata
    timestamptz created_at
  }
  PROJECTS {
    uuid user_id PK,FK
    text id PK
    text name
    jsonb documents
    bigint rev
    uuid backup_generation
  }
```

`billing_events` intentionally has no foreign key to `subscriptions`: Stripe
can send an event before its application user mapping is recoverable, and the
event ledger must retain that fact. Identity resolution occurs atomically in
`apply_stripe_billing_event`.

## Table catalog

### `auth.users`

Owned by Supabase Auth. Its UUID is the canonical application user ID and is
referenced with deletion behavior chosen per table. Password hashes and provider
credentials remain inside the managed Auth schema; application tables do not
duplicate them.

An `AFTER INSERT` trigger calls `control_plane_handle_new_user` to create the
matching profile. The migration also backfills profiles for existing Auth users.

### `profiles`

One row per Auth user. It contains bounded display metadata and `last_seen_at`.
Account deletion cascades to the profile. Authenticated users may select only
their row and update only `display_name` and `avatar_url`; timestamps and
identity remain server-owned.

This is not a media library. `avatar_url` is bounded metadata, not a place to
put editor documents.

### `subscriptions`

One provider projection per application user in the current schema.

Important constraints:

- `user_id` is unique and cascades on account deletion.
- `(provider, provider_customer_id)` and
  `(provider, provider_subscription_id)` are unique.
- Status is restricted to the Stripe subscription states understood by the
  functions.
- Billing periods cannot end before they start.
- The retained provider payload must be a bounded redacted JSON object.

Authenticated users can select safe status and period columns from only their
row. Provider customer/subscription IDs, provider event ordering, and the
service-only provider summary are deliberately omitted from their column grant. All writes are
service-only.

The row is a local projection, not a second billing engine. Operators manage
the subscription through Stripe; the verified webhook synchronizes this table.

### `billing_events`

Service-only Stripe idempotency and investigation ledger.

- `(provider, provider_event_id)` is unique.
- `processing_status` is one of `received`, `processing`, `processed`, `failed`,
  or `ignored`.
- `attempts`, a bounded machine error, provider timestamp,
  receipt/attempt/process times, live/test mode, and a redacted identifier/state
  summary support replay diagnosis.
- Processed and ignored rows have a 400-day default retention.
- Failed, received, or abandoned-processing rows have a 30-day default
  retention, so no provider ledger grows forever.

The signed raw Stripe body is never written to this table. It exists in Edge
Function memory only long enough to verify the signature and normalize current
provider state.

### `billing_checkout_attempts`

Service-only cross-provider state machine. A partial unique index allows at
most one `creating` or `open` row per user. The initial transaction validates
the exact Price, applies the Checkout rate limit, rejects an existing managed
subscription/deletion request, and returns a database-generated attempt UUID
and idempotency key. Concurrent Edge requests therefore submit identical
Stripe parameters under the same key. Once Stripe returns, the session ID,
HTTPS URL, and provider expiry are projected onto that row. An unexpired `open`
attempt is retrieved from Stripe: an open provider session returns its URL, a
complete session waits for the webhook, and an expired session atomically
closes the attempt before reserving a new one. No path makes a second Stripe
create call for an open/completed attempt. Terminal rows are retained for 30
days by default.

### `account_deletion_requests`

Service-only request and tombstone. `user_id` deliberately has no foreign key,
so this row survives deletion from `auth.users`. It stores only provider IDs,
open Checkout session IDs, bounded machine failure codes, and lifecycle
timestamps—never email or raw provider payloads. The state order is
`requested -> provider_cleaned -> auth_deleting -> completed`. A completed
tombstone is retained for 400 days by default so final/retried Stripe events
are acknowledged as `ignored_deleted_user` without recreating a subscription.

### `audit_log`

Append-oriented, service-only evidence. Subscription changes, applied Stripe
events, runtime-configuration value changes, and retention-cleanup outcomes are
recorded with bounded operational metadata. Account deletion sets the actor UUID
to null rather than deleting the operational record. Default retention is 365
days. Service role can select, insert, and retention-delete audit rows, but it
cannot update them in place.

This is an operational audit trail, not an analytics event warehouse. Add only
events needed for security, billing, access, or incident evidence, and never add
image data or secrets.

### `runtime_config`

Typed-at-read operator configuration. Values are JSONB so later migrations can
add keys without a new table, while helper functions clamp numeric values to
safe ranges.

| Key | Default | Public | Meaning |
| --- | ---: | :---: | --- |
| `free_concurrent_user_limit` | `10` | Yes | Maximum live seat-consuming leases |
| `lease_ttl_seconds` | `90` | Yes | Time after claim/heartbeat until expiry |
| `heartbeat_interval_seconds` | `30` | Yes | Client renewal cadence |
| `claim_rate_limit_per_minute` | `12` | No | Maximum lease claims per account/minute |
| `heartbeat_rate_limit_per_minute` | `12` | No | Maximum heartbeats per account/minute |
| `release_rate_limit_per_minute` | `12` | No | Maximum releases per account/minute |
| `checkout_rate_limit_per_minute` | `6` | No | Maximum Checkout attempts per account/minute |
| `portal_rate_limit_per_minute` | `6` | No | Maximum Portal sessions per account/minute |
| `account_delete_rate_limit_per_minute` | `3` | No | Maximum deletion attempts per account/minute |
| `checkout_attempt_ttl_minutes` | `60` | No | Reusable open Checkout lifetime; minimum 31 for Stripe |
| `checkout_attempt_retention_days` | `30` | No | Terminal Checkout attempt retention |
| `expired_lease_retention_hours` | `24` | No | Diagnostic lifetime after release/expiry |
| `billing_event_retention_days` | `400` | No | Processed/ignored webhook retention |
| `billing_event_unresolved_retention_days` | `30` | No | Failed/abandoned webhook retention |
| `account_deletion_tombstone_retention_days` | `400` | No | Completed deletion tombstone retention |
| `audit_retention_days` | `365` | No | Audit-row retention |
| `stripe_paid_price_id` | empty string | No | Exact Stripe Price that grants bypass; empty denies paid bypass |

The table is not a secrets store. Browser roles may read only rows marked
`is_public`; only service-role operators may write. Production configuration
changes should be reviewed, captured as migrations or change records, and
verified after application.

The integer helper clamps:

- free limit to 1-100,000;
- lease TTL to 30-3,600 seconds;
- heartbeat to 10 seconds through TTL minus 5 seconds;
- lease retention to 1-8,760 hours;
- billing/audit retention to 30-3,650 days.

Malformed values fall back to the function's safe default rather than widening
access.

### `access_leases`

One short-lived row per user. The random `lease_token` identifies a particular
lease operation, but it is not sufficient authorization: every RPC also runs
under the matching authenticated user's JWT.

`seat_consuming=true` means a current free session. Paid sessions also receive
a renewable lease row so the UI has one lifecycle, but their row has
`seat_consuming=false` and does not count against 10. `released_at` distinguishes
closed leases, while `expires_at` is the definitive stale-session boundary.

Indexes support live-capacity counts and retention cleanup. No browser role can
select or mutate lease rows directly.

### `rate_limit_buckets`

Private fixed-window counters keyed by user and action. Claims, heartbeats,
releases, Checkout, Portal, and account deletion call the internal limiter inside the same
security-definer transaction, so invoking the PostgreSQL RPC directly cannot
bypass it. Admission defaults to 12 requests/action/minute, Checkout and Portal
to 6, and deletion to 3. Edge Functions translate the database signal into
stable HTTP 429 `rate_limit_exceeded` with `Retry-After: 60`. Counters are never
browser-readable and cascade with account deletion.

## Access state machine

```mermaid
stateDiagram-v2
  [*] --> SignedOut
  SignedOut --> Claiming: "Supabase session established"
  Claiming --> FreeLease: "capacity below 10"
  Claiming --> PaidLease: "current exact-price entitlement"
  Claiming --> CapacityPaywall: "10 free seats occupied"
  CapacityPaywall --> Claiming: "retry or payment webhook arrives"
  FreeLease --> FreeLease: "heartbeat within 90s"
  PaidLease --> PaidLease: "heartbeat within 90s"
  FreeLease --> PaidLease: "subscription becomes entitled"
  PaidLease --> FreeLease: "entitlement ends and capacity exists"
  PaidLease --> CapacityPaywall: "entitlement ends and free pool is full"
  FreeLease --> Expired: "no heartbeat for 90s"
  PaidLease --> Expired: "no heartbeat for 90s"
  FreeLease --> Released: "explicit release"
  PaidLease --> Released: "explicit release"
  Expired --> Claiming: "new claim"
  Released --> Claiming: "new claim"
```

The browser should heartbeat at the server-returned interval rather than
hard-coding 30 seconds. Closing a tab deliberately does not release the
user-scoped lease because another tab or device under the same account may still
be using it. Explicit sign-out releases it; otherwise the 90-second expiry
guarantees eventual recovery when all tabs close, browsers crash, devices sleep,
or packets are lost.

If a heartbeat cannot be renewed before `expiresAt`, the hosted UI must lock
access without destroying the local document. It must not optimistically extend
its own expiry.

## Atomic admission algorithm

`claim_access_lease` performs the entire decision in one transaction:

1. Require `auth.uid()` and consume the account's claim rate-limit bucket.
2. Acquire transaction advisory lock
   `gimpshop.control_plane.free_capacity`.
3. Read clamped limit/TTL/heartbeat settings.
4. Compute paid entitlement from current subscription state and exact Price ID.
5. Mark expired, unreleased leases released.
6. Lock the current user's lease row when it exists.
7. Renew an eligible live row, converting it between paid/non-consuming and
   free/consuming as current entitlement requires.
8. Otherwise count only live, unreleased, seat-consuming rows.
9. Deny a non-paid user when the count is already 10; otherwise upsert one new
   random lease.
10. Recount and return the authoritative state.

`heartbeat_access_lease` takes the same lock and checks both authenticated user
and lease token. It refuses an unknown, released, or expired token. It also
re-evaluates paid entitlement every time, which means upgrades free a seat on
the next heartbeat and expired/canceled entitlements re-enter the free pool
only when capacity exists.

`release_access_lease` takes the same lock and releases only the caller's exact
token. A malicious user cannot release another account's seat by guessing a
UUID.

The single advisory lock deliberately trades a very short serialized critical
section for a strong global limit. It is appropriate for 10 free seats. If
admission volume grows by orders of magnitude, measure lock wait time before
replacing it; do not weaken the invariant based on intuition.

## Paid entitlement policy

`control_plane_has_paid_access(user_id, at)` returns true only when all are true:

```text
provider = stripe
status in (active, trialing)
price_id = runtime_config.stripe_paid_price_id
current_period_end is not null
current_period_end > current time
```

Consequences are intentional:

- `past_due`, `unpaid`, `paused`, `incomplete`, `incomplete_expired`, and
  `canceled` do not bypass capacity.
- A subscription scheduled to cancel at period end remains entitled while
  Stripe still reports it active/trialing and the period end is in the future.
- A different product or legacy Price does not grant access accidentally.
- Missing webhook state or an empty Price config denies paid bypass.

This is a strict revenue-protection policy. If the business later wants a grace
period for `past_due`, implement it explicitly in a reviewed migration, document
the duration, and add state-transition tests. Do not reinterpret statuses in
the browser.

## Edge Function API contracts

### `access-session`

Authenticated `POST` with JSON and exact-origin CORS.

Claim request:

```json
{
  "action": "claim",
  "clientInstanceId": "02b2b048-11ff-4d0d-bdf8-d8d10688cf19"
}
```

Heartbeat or release request:

```json
{
  "action": "heartbeat",
  "leaseId": "02b2b048-11ff-4d0d-bdf8-d8d10688cf18"
}
```

Grant response (HTTP 200):

```json
{
  "granted": true,
  "access": "free",
  "leaseId": "02b2b048-11ff-4d0d-bdf8-d8d10688cf18",
  "expiresAt": "2026-07-14T00:00:00.000Z",
  "activeFreeSeats": 4,
  "freeSeatLimit": 10,
  "heartbeatIntervalSeconds": 30,
  "requestId": "..."
}
```

Full pool response (HTTP 402):

```json
{
  "granted": false,
  "reason": "free_capacity_reached",
  "checkoutRequired": true,
  "activeFreeSeats": 10,
  "freeSeatLimit": 10,
  "heartbeatIntervalSeconds": 30,
  "requestId": "..."
}
```

HTTP 402 tells the UI to offer checkout; it is not proof that creating a charge
will succeed. Invalid or expired leases use conflict responses and must return
to the claim state.

### `create-checkout-session`

Authenticated `POST`. It:

- applies a database-backed six-per-minute account limit;
- fails before any Stripe call unless Edge `STRIPE_PRICE_ID` exactly equals
  `runtime_config.stripe_paid_price_id`;
- rejects an account that already has a managed subscription and directs it to
  the portal;
- atomically creates or reuses the user's single active database attempt;
- creates or reuses one Stripe Customer mapped to the Auth user;
- uses the configured exact recurring Price;
- writes the Supabase user ID into Stripe metadata and client reference;
- ignores caller idempotency headers and uses only the server-generated key
  persisted with the attempt;
- retries an ambiguous provider response with identical parameters/key and
  returns an unexpired open Checkout URL without a second Stripe create call;
- returns only a validated HTTPS hosted Checkout URL.

The success and cancel redirects derive from server-only `APP_URL`; a caller
cannot inject an arbitrary return origin.

### `create-billing-portal`

Authenticated `POST`. It applies a database-backed six-per-minute account
limit, requires an existing provider-customer mapping, uses the optional
restricted Portal configuration, and returns a validated HTTPS Stripe URL
whose return location derives from `APP_URL`.

### `delete-account`

Authenticated `POST` with JSON `{ "confirmationEmail": "signed-in@example.com" }`.
The normalized confirmation must equal the authenticated Supabase email. The
function resumes one durable deletion request and, in strict order:

1. expires all known open Checkout sessions;
2. cancels the projected subscription and any other live subscription on the
   mapped Stripe Customer;
3. deletes the Stripe Customer;
4. records `provider_cleaned` in PostgreSQL;
5. records `auth_deleting`, removes the account's project files from Storage
   and deletes the Supabase Auth user;
6. marks the tombstone `completed`.

Provider calls tolerate already-missing objects, making retries idempotent. A
provider failure returns HTTP 502 `account_provider_cleanup_failed` with
`retryable=true`; Auth remains intact. A DB/Auth administrative failure returns
503 `account_deletion_unavailable`. HTTP 429 uses `rate_limit_exceeded` and
`Retry-After: 60`. Success is HTTP 200 with `deleted=true` and the deletion
request ID. If Auth deletion succeeds but final tombstone marking is temporarily
unavailable, HTTP 202 still reports `deleted=true`; daily cleanup recognizes an
`auth_deleting` row whose Auth user is gone and finalizes it, or leaves it to
`delete-account` while `last_error_code` is `project_files_cleanup_failed`.

### `stripe-webhook`

Public-to-Stripe `POST`, but not an unauthenticated trust path. It:

1. accepts at most 1 MiB by default (operator range 1 KiB-4 MiB);
2. preserves the raw body;
3. verifies `Stripe-Signature` using the endpoint secret;
4. verifies expected test/live mode;
5. handles only Checkout completion and subscription create/update/delete;
6. retrieves current Stripe Subscription state for Checkout and subscription
   events so reordered/same-second deliveries converge on provider state;
7. normalizes the configured Price and known Stripe statuses;
8. calls the service-only atomic billing RPC;
9. stores only a database-built, 4 KiB-bounded summary—not the raw body;
10. returns success for applied, duplicate, stale, deleted-user, unsupported,
    or intentionally ignored missing-user events; retryable projection
    conflicts return non-2xx.

The release pins Stripe SDK 22.3.1 and its `2026-06-24.dahlia` API version. A
webhook endpoint version change requires payload revalidation and a passing
function suite before deployment.

Supabase gateway JWT verification must be disabled **only** for this endpoint.
Stripe signature and mode verification replace JWT at that boundary.

## Webhook transaction and ordering

`apply_stripe_billing_event` keeps the event ledger and subscription projection
in one PostgreSQL transaction:

1. Validate required provider fields and construct a redacted summary from
   normalized identifiers/state; the RPC has no raw-payload argument.
2. Lock on a hash of the Stripe event ID.
3. Insert the idempotency row or load its existing row `FOR UPDATE`.
4. Return `duplicate` when already terminally processed/ignored.
5. Increment attempt state for a retried nonterminal event.
6. Resolve durable deletion tombstones first, then ignore an event with no
   recoverable application user mapping while retaining bounded evidence.
7. Resolve user, customer, and subscription identifiers; reject identity
   conflicts rather than merging accounts.
8. Reject a different second subscription ID instead of overwriting the first;
   allow terminal resubscription only from a verified Checkout attempt.
9. Reject an event older than `provider_event_created_at` as `stale`.
10. Insert/update the one subscription projection and complete a matching
    Checkout attempt in the same transaction.
11. Mark the event processed and append an audit entry.

All writes commit or roll back together. Stripe can deliver events more than
once and out of order; these controls make those cases safe. Stripe timestamps
have finite resolution, so the function retrieves current subscription state
before projection; same-second deliveries may both apply, but they converge on
the same current provider state. Periodic reconciliation should still be added
if the billing model grows more complex.

## PostgreSQL function privileges

| Function | `anon` | `authenticated` | `service_role` | Purpose |
| --- | :---: | :---: | :---: | --- |
| `claim_access_lease` | No | Execute | Execute | Atomic claim/renew |
| `heartbeat_access_lease` | No | Execute | Execute | Renew and re-evaluate entitlement |
| `release_access_lease` | No | Execute | Execute | Close caller's exact lease |
| `get_access_state` | No | Execute | Execute | Read authoritative caller state |
| `begin_billing_checkout_attempt` | No | No | Execute | Serialize/reuse Checkout |
| `record_billing_checkout_open` | No | No | Execute | Persist provider session |
| `control_plane_enforce_rate_limit_for` | No | No | Execute | Edge billing/deletion throttling |
| `begin_account_deletion` | No | No | Execute | Create/resume deletion tombstone |
| deletion transition/failure RPCs | No | No | Execute | Enforce provider-first state order |
| `apply_stripe_billing_event` | No | No | Execute | Atomic webhook projection |
| `cleanup_control_plane_data` | No | No | Execute | Retention and stale-lease cleanup |
| `control_plane_enforce_rate_limit` | No | Internal | Internal | Bound per-account admission traffic |
| Trigger/config/entitlement helpers | No | No | Owner/internal | Implementation only |

Every security-definer function pins `search_path` to `pg_catalog, public`.
Execution is revoked from `PUBLIC` and least-privilege grants are reapplied.
Default function privileges in `public` also revoke future `PUBLIC` execution,
reducing accidental exposure when the schema evolves.

## Row-level security and grants

RLS is enabled on every public application table. The Cloud backup protocol
also has service-only tables; its separate rules are described in
[Opt-in project backup](#opt-in-project-backup).

| Table | Browser access | Service access |
| --- | --- | --- |
| `profiles` | Authenticated user selects own safe columns and updates own name/avatar only | Full |
| `subscriptions` | Authenticated user selects own safe status/period columns only | Full |
| `runtime_config` | Anon/authenticated select only `is_public=true` key/value/description | Full |
| `access_leases` | No direct access; RPC only | Full |
| `rate_limit_buckets` | None; internal helper only | Full |
| `billing_checkout_attempts` | None | Full |
| `account_deletion_requests` | None | Full |
| `billing_events` | None | Full |
| `audit_log` | None | Full |
| `projects` | Authenticated users select only their own opted-in projects; v2 mutation RPCs and owner-scoped Storage policies control writes | Full |

Grants and RLS are separate defenses. A table must pass both. The Supabase
service/secret key bypasses RLS and therefore must never appear in the browser,
Cloudflare build variables, logs, screenshots, support tickets, or committed
files.

Official references: [Supabase Row Level Security](https://supabase.com/docs/guides/database/postgres/row-level-security)
and [securing the Data API](https://supabase.com/docs/guides/api/securing-your-api).

## Retention lifecycle

`cleanup_control_plane_data` is a service-only daily maintenance function. It
takes the same capacity advisory lock before changing leases.

Default behavior:

- mark every expired unreleased lease released;
- delete released lease rows whose expiry is older than 24 hours;
- delete processed/ignored billing events older than 400 days;
- delete failed/received/abandoned-processing events older than 30 days;
- expire stale Checkout attempts and delete terminal attempts after 30 days;
- finalize `auth_deleting` tombstones when the Auth row is already gone and
  delete completed tombstones after 400 days;
- delete audit rows older than 365 days.

Production must schedule this once daily with Supabase Cron. The base migration
does not install `pg_cron`, keeping local and hosted Supabase portability. Alert
when there has been no successful cleanup for 26 hours.

The authenticated `delete-account` function owns account deletion. It performs
Stripe cleanup before Auth deletion; Auth cascades profiles, subscriptions,
Checkout attempts, rate counters, and leases while audit actor IDs become null.
The no-FK tombstone retains only provider reconciliation IDs for its configured
period. Stripe remains responsible for legally required financial records.

## Backup and recovery model

Supabase Pro's daily backup with seven-day retention is the minimum production
baseline. It protects PostgreSQL state, not external systems:

- Auth and control-plane rows are in the database backup.
- Edge Function code and migrations are recovered from Git.
- Function secrets are recovered from the password manager, not the backup.
- Stripe remains the billing-system record.
- Cloudflare deployments and DNS are recovered through Cloudflare/Git.
- Local user documents remain outside the database unless the user explicitly
  creates a Cloud backup; its metadata is in the database and its archives are
  in Storage, which this database backup does not include.

After restoring an older database, keep hosted access closed while reconciling
every Stripe subscription changed after the restore point. Otherwise an older
projection can grant or deny incorrectly. Re-run the 10-seat concurrency test
and paid bypass test before cutover.

## Failure behavior

| Failure | Expected safe behavior | Recovery |
| --- | --- | --- |
| Browser closes without release | Seat remains at most 90 seconds | Expiry reclaims it; daily job later deletes row |
| Heartbeat network failure | Hosted gate locks at server expiry; local work remains | Reconnect and claim again |
| Supabase unavailable | Hosted build fails closed; no fabricated entitlement | Preserve local document, retry with backoff, check vendor status |
| Stripe API unavailable | Existing projected entitlements continue; new checkout/portal fails | Disable new checkout messaging, retry provider later |
| Ambiguous Checkout response | Same persisted attempt/key is retried; no second session/subscription is created | Retry the endpoint; it returns the same open URL |
| Second subscription ID appears | Projection returns `subscription_conflict` and preserves the first ID | Disable Checkout, investigate Stripe Customer, then reconcile deliberately |
| Webhook delayed | Success redirect shows processing; paid bypass waits | Stripe retries; inspect delivery and function logs |
| Duplicate webhook | Returns duplicate without second projection | No operator action unless duplicates mask another failure |
| Older webhook arrives late | Returns stale and retains newer projection | Review event ledger if result is unexpected |
| Stripe/database Price mismatch | Paid access denied | Correct both through controlled config, then retry claim |
| Paid subscription lapses while pool full | Next heartbeat releases paid lease and returns capacity denial | Renew payment or wait for free capacity |
| Cleanup job fails | Admission remains correct; diagnostic rows accumulate | Repair job and run service-only cleanup manually |
| Account provider cleanup fails | Auth user remains; retry resumes the same deletion request | Repair Stripe access and retry; never delete Auth first |
| Auth deletion response is lost | `auth_deleting` tombstone remains | Daily cleanup finalizes it when `auth.users` is absent |
| Browser bundle is modified | Static-client UI gate can be bypassed locally | Treat gate as official-host admission, not DRM; protect all valuable hosted services server-side |

## Observability queries

Run these only from an authorized operator connection. Do not expose them in a
public dashboard.

Current live free capacity:

```sql
select
  count(*) filter (
    where seat_consuming
      and released_at is null
      and expires_at > clock_timestamp()
  ) as free_seats_used,
  max(expires_at) filter (
    where seat_consuming and released_at is null
  ) as latest_free_expiry
from public.access_leases;
```

Webhook health without selecting payloads:

```sql
select processing_status, count(*) as events, max(last_attempt_at) as latest_attempt
from public.billing_events
group by processing_status
order by processing_status;
```

Entitlement distribution without provider identifiers:

```sql
select status, price_id, count(*) as subscriptions
from public.subscriptions
group by status, price_id
order by status, price_id;
```

Retention configuration:

```sql
select key, value, description
from public.runtime_config
order by key;
```

There are no raw webhook payloads in PostgreSQL. Prefer aggregates and event
IDs, and restrict production SQL access.

## Opt-in project backup

The original opt-in schema is in
`supabase/migrations/20260718000100_project_sync.sql`. Protocol v2 is split
between `20260908000100_project_sync_protocol_v2.sql` (S1a) and
`20260908000200_project_sync_legacy_write_barrier.sql` (S1b). S1a adds and
backfills the versioned protocol while legacy direct mutations remain available;
S1b is the atomic mutation barrier. See
[ADR 0002](./adr/0002-hosted-project-backup.md) for the compatibility and
deployment boundary.

### `public.projects` (metadata row per backed-up project)

One row per opted-in project, primary-keyed `(user_id, id)` where `user_id`
references `auth.users(id) on delete cascade`:

- `name text`, `notes text default ''`, `color_tag text` — the project metadata.
- `documents jsonb default '[]'` — per-document metadata including the ≤48 KB
  thumbnails. **No pixels live here**; document bytes are Storage objects.
- `created_at_ms bigint`, `updated_at_ms bigint` — client clocks; `updated_at_ms`
  is the **last-write-wins** key.
- `rev bigint default 1`, `backup_generation uuid`, and
  `server_updated_at timestamptz default now()` — server-owned compare-and-swap
  state. `backup_generation` identifies the live incarnation; its persistent
  fence survives deletion.

`CHECK` constraints bound the row so it cannot become a bulk-data channel: the id
format (`^[A-Za-z0-9_.:-]{1,64}$`), name length (1–200), notes length (≤10,000),
`color_tag` restricted to the eight fixed swatches, and `documents` required to
be a JSON array of ≤64 elements whose `pg_column_size` is ≤4 MiB.

**Fences and operation state.** The v2 protocol stores a persistent fence for
each `(user_id, project_id)` with generation, revision, and existence state; an
operation ledger with separate begin/commit fingerprints; exact upload-manifest
items; and exact cleanup items. The fence makes a deletion a durable tombstone
rather than a missing-row ambiguity. A delete rotates the generation, advances
the revision, invalidates prepared writes, and inventories both current and
pending object paths. Terminal results are data-minimal: they are bounded to
64 KiB and reject a `project` key, so the replay ledger retains no name, notes,
or thumbnail payload.

S1a uses a `SECURITY DEFINER` legacy-DML mirror to preserve project/fence
equality while old direct writes remain possible. It does not grant v2 browser
mutations. S1b then removes authenticated direct table mutation grants and
policies, preserving owner-scoped `SELECT` only. It grants the exact v2 RPCs
only after the broader Storage policies have been replaced and catalog assertions
pass; the capability barrier flips last.

### `project-files` Storage bucket (one archive per snapshot document)

A **private** (`public = false`) bucket capped at **50 MiB per object**
(`file_size_limit = 52428800`), created idempotently (`on conflict do nothing`).
Legacy objects use the former stable owner path for read compatibility. Every
new v2 archive instead has the server-derived immutable path
`<user>/v2/<project>/<generation>/<operation>/<document>/<sha256>.gimpshop`.
The browser cannot choose it and uploads with `upsert: false`. After S1b,
owner-scoped `SELECT` remains, while `INSERT` succeeds only for an unexpired
prepared manifest item and `DELETE` only for a pending cleanup item; there is no
Storage `UPDATE` policy. Handle-source (on-disk) documents are never uploaded.

The protocol permits at most 64 manifest items, 16 prepared operations per
account (one per project), 900 seconds for a prepared upload, and a 30-day
operation-ID retention contract. Terminal rows may be pruned only after 30 days,
only when their cleanup and upload items are no longer pending. Fences and
tombstones never prune. Fresh write admission stops at 4,096 retained writes per
account; new project ids stop at 1,024 persistent fences per account. Existing
fenced ids remain operable. The ordinary delete-history admission threshold is
1,024, but an exact active-project delete remains admitted when it is full.
These are admission thresholds, not a claim that the table can never temporarily
contain more rows. The existing 100-projects-per-user limit and 50 MiB per-object
bucket limit continue to bound the remote footprint.

### Reconciliation, deletion, and cascade

Reconciliation remains **last-write-wins by `updated_at_ms`** for a project's own
fields. The photo list is merged on the device: a photo missing on one side counts as
deleted only when `sync.acknowledgedDocuments` (local, never uploaded) shows both sides
once held it; otherwise it is kept and backed up. Publication is
also fenced by the server generation/revision. Equal timestamps with different
canonical data conflict; an exact identical replay returns `current` without a
revision bump. PostgreSQL validates an admitted object's path and reported size,
not its bytes' SHA-256. The client must hash and length-check v2 bytes before
upload and download; legacy archive reads have no historical digest.

Cloud deletion is real deletion of the active row, but object deletion is
conservative and retryable. Abandon, expiry, conflict, replacement, and delete
create exact cleanup inventory. Completion remains pending while a
`storage.objects` row remains. This cannot be presented as a physical
PostgreSQL/Storage transaction: a losing object may exist briefly, cannot be
published, and is retained for cleanup. Account deletion retains its recursive
per-user Storage traversal before Auth deletion. The pgTAP suite
`supabase/tests/project_sync.test.sql` and
`scripts/test-project-sync-concurrency.sh` exercise the PostgreSQL row/policy
contract; neither alone qualifies Supabase Storage HTTP or an object store.

At the server-protocol layer, a malformed legacy archived entry may be repaired
or deleted, but cleanup authority is emitted only for a fully validated canonical
account/project path. An unprovable legacy object is deliberately not guessed or
deleted by project cleanup; recursive account deletion remains its conservative
backstop. The accepted `deb25fc7` client implementation quarantines a row whose
header and server deletion fence validate but whose historical `documents` value
does not. That descriptor retains display metadata and its exact deletion fence
only: it cannot enter reconciliation, outbound mutation, download, or local
installation. The UI can offer explicit, retryable Delete through the existing
durable v2 operation and cleanup path, while omitting content actions. Once that
delete and cleanup complete, both matching enabled-local remote-card deletion
and coordinated local-plus-cloud deletion evict the unreadable summary.
Malformed top-level identity or fence fields still fail closed; this local-client
work has not qualified live hosted historical data or a deployment.

The browser keeps a separate account/incarnation/consent sidecar and an
operation identity; neither is server consent. A delete request durably disables
that local authority before the remote request and retains its exact
disabled-consent fence for same-account retry. If remote deletion or cleanup
fails, the local project remains and the retry resumes the same durable delete
operation, including cleanup for an already-absent remote row. Auth-user changes,
sign-out, and lease expiry synchronously invalidate the engine before the
account-bound UI projection changes. The projection has an explicit unknown
state while sidecars load, so presentation metadata such as `sync.enabled` is
never upload or delete authority.

For an ambiguous write outcome, the operation sidecar includes the complete
begin identity (operation ID, expected fence, explicit-create choice, and
manifest). A current, exact sidecar can replay that begin request before a
refetch; a changed account, incarnation, consent epoch, or fence rejects the
replay before it makes an RPC. This turns a lost commit response into an
idempotent server lookup, rather than a newly derived mutation.

## Capacity and scale path

At the initial target, the database footprint is tiny: one profile, at most one
subscription, and at most one lease per user, plus bounded event/audit ledgers.
The global advisory lock serializes only the short capacity mutation and is a
feature, not a bottleneck, for a 10-seat free pool.

Scale in this order:

1. Measure claim/heartbeat latency, lock wait, Edge Function invocations,
   database CPU/connections, and webhook backlog.
2. Increase compute only when those measurements justify it.
3. Reduce unnecessary heartbeat traffic only while keeping heartbeat safely
   below TTL; deploy client/server config together.
4. Tune the shipped database-backed per-account rate limits from observed
   traffic, and add network-level/WAF controls before raising the free limit
   substantially.
5. If multi-product or team billing appears, replace the one-subscription-per-
   user invariant with explicit accounts, memberships, products, and
   entitlements in a new migration—do not overload `profiles`.
6. Opt-in project backup (the `public.projects` table + `project-files` bucket,
   see **Opt-in project backup** above) has per-object, active-project,
   persistent-fence, and operation-admission bounds. Add a per-user **aggregate**
   storage quota over `storage.objects`, resumable/chunked uploads, and — if the
   confidentiality bar rises above private-bucket + owner-scoped RLS —
   client-side end-to-end encryption, in that order, if usage justifies it. All
   three are deferred in ADR 0002.

## Architectural limitations

- A public static client cannot provide strong DRM. A determined party can copy
  or modify JavaScript. This architecture enforces admission for the official
  hosted experience and server-protected services.
- One Auth user holds one lease; several tabs/devices under that same account do
  not consume separate free seats. If the business means "browser instance"
  rather than "user," the primary key and abuse model must change.
- Paid access currently recognizes exactly one Stripe Price ID.
- `past_due` has no grace period.
- The database stores only a bounded Stripe event summary until retention
  cleanup; the raw signed body is never persisted.
- There is no server-side document *sync* or collaboration. Opt-in per-project
  Cloud backup exists (last-write-wins "backup", not live merge); concurrent
  multi-device edits are resolved after the fact by last-write-wins, not
  prevented.
- Availability inherits Supabase, Stripe, Cloudflare, DNS, and SMTP provider
  dependencies; the initial plan has no multi-region database failover.

These are deliberate first-production boundaries. Change them through explicit
product decisions, migrations, threat-model review, and acceptance tests—not
through UI-only conditionals.
