# Hosted Production Deployment

This runbook deploys GIMPshop Web as a static Cloudflare Pages application with
an optional Supabase and Stripe control plane. The hosted build admits up to 10
simultaneous free sessions. When those seats are occupied, another free user is
shown the paid upgrade flow; a current paid subscriber bypasses the free pool.

The editor processes and stores images locally by default. The only content
exception is a signed-in user's explicit per-project **Cloud backup** choice:
that project may store bounded metadata and snapshot archives in the private
`project-files` bucket. Exports, undo history, IndexedDB recovery data, recents,
analytics, and local file handles do not upload. Local builds remain offline-first
because hosted access is off unless `VITE_HOSTED_ACCESS_ENABLED=true` is present
at build time.

Read these companion documents first:

- [Database architecture](./DATABASE_ARCHITECTURE.md)
- [Cost model](./HOSTED_COSTS.md)

## Production topology

```mermaid
flowchart LR
  B["Browser: React + WebGL2 editor"]
  CF["Cloudflare Pages: static dist/"]
  A["Supabase Auth"]
  F["Supabase Edge Functions"]
  DB["Supabase Postgres"]
  Storage["Private project-files Storage\n(explicit Cloud backup only)"]
  S["Stripe Checkout, Billing, and Portal"]
  E["Custom SMTP provider"]

  B -->|"HTML, JS, CSS, hosted assets"| CF
  B -->|"sign up and session refresh"| A
  B -->|"Bearer JWT: claim, heartbeat, release"| F
  F -->|"atomic RPCs"| DB
  F -->|"create Checkout or Portal session"| S
  S -->|"signed subscription webhooks"| F
  A -->|"confirmation and recovery email"| E
  B -->|"explicit per-project backup only"| Storage
```

The trust boundary matters: Cloudflare and every `VITE_*` value are public.
Stripe keys, the webhook secret, and Supabase administrative credentials exist
only in Supabase Edge Function secrets. PostgreSQL and verified Stripe
webhooks—not the browser—decide whether a user is paid.

## What is ready in the repository

- Versioned SQL migrations under `supabase/migrations/`.
- `access-session` with `claim`, `heartbeat`, and `release` actions.
- `create-checkout-session` for a hosted recurring Stripe Checkout.
- `create-billing-portal` for subscription self-service.
- `delete-account` for provider cleanup, per-user `project-files` Storage folder
  removal, and Auth-user deletion.
- `stripe-webhook` with raw-body signature verification, event idempotency, and
  stale-event protection.
- Opt-in project backup: the `public.projects` metadata table, private
  `project-files` Storage bucket, and version-2 S1a/S1b protocol migrations.
  They support only explicitly enabled projects and are not evidence of a live
  migration or deployed Cloud backup service.
- A hosted client configuration and admission UI that stay disabled in ordinary
  offline builds.

External accounts, live keys, a domain, SMTP DNS records, and production vendor
settings cannot be created by this repository. Complete every launch gate below
before calling a deployment production.

## 1. Prerequisites and ownership

Create or identify:

1. A production Supabase organization and **Pro** project.
2. A Stripe account activated for live payments.
3. A Cloudflare account and Pages project.
4. A custom domain. `pages.dev` is acceptable only for a pilot.
5. A transactional SMTP provider and a sending subdomain such as
   `auth.example.com`.
6. A private Git repository with protected `main` requiring the `build-and-test`
   and `hosted-database` CI checks and disallowing force-pushes (see
   [Repository setup](#repository-setup-one-time-after-first-push)).
7. A password manager or secrets vault shared by at least two authorized
   operators.
8. Separate owner and day-to-day operator accounts with MFA enabled for GitHub,
   Supabase, Stripe, Cloudflare, the registrar, and SMTP provider.

Assign an owner and backup owner for billing, database recovery, DNS, and
incident response. Do not leave production recoverable by only one person's
account.

The commands below assume Node 20+, npm, Git, the Supabase CLI, and optionally
the Stripe CLI. Run them from the repository root.

## 2. Choose canonical production values

Record these in the password manager before configuring vendors:

| Value | Example | Rule |
| --- | --- | --- |
| Application URL | `https://app.example.com` | HTTPS origin; no query or fragment |
| Supabase project ref | `abcdefghijklmnopqrst` | Production project only |
| Stripe product | `GIMPshop Web Pro` | One product for this entitlement |
| Stripe recurring price | `$9 USD monthly` | Must match the UI label and business decision |
| Stripe Price ID | `price_...` | The same ID must be in the database and Edge Function secret |
| Support address | `support@example.com` | Monitored by a person |
| Auth sender | `no-reply@auth.example.com` | Custom SMTP, separate from marketing |

The code's default display label is `$9 / month`, but Stripe is the charging
authority. Changing only the display label does not change the Stripe price.

## 3. Configure Stripe in test mode first

In the Stripe Dashboard's **test mode**:

1. Create the product and a recurring monthly Price. Copy its `price_...` ID.
2. Configure the Customer Portal to allow payment-method updates, invoice
   history, and cancellation. Decide whether cancellation is immediate or at
   period end and ensure support policy matches it.
3. Leave promotion codes off unless the business intends to support them.
4. Leave automatic tax off until registrations and product tax codes have been
   reviewed with a qualified tax professional. Enabling calculation does not by
   itself register, file, or remit taxes.
5. Keep test and live IDs/secrets in distinct password-manager entries.

Do not create paid access from a Checkout success URL. The success redirect is
only user feedback; the signed webhook is the entitlement authority.

After the complete staging acceptance test passes, switch Stripe to live mode
and repeat the product, recurring Price, Portal, tax, promotion, branding,
support, statement-descriptor, and cancellation settings deliberately. Activate
the account and payout bank details. Live and test objects have different IDs;
copy the new live Price ID for the production database and secrets.

Official references: [Stripe Checkout subscriptions](https://docs.stripe.com/payments/checkout/build-subscriptions)
and [Customer Portal integration](https://docs.stripe.com/customer-management/integrate-customer-portal).

## 4. Create and harden Supabase

Create the production project in the region nearest the expected users. Select
the Pro plan and default Micro compute initially. Store the generated database
password in the password manager even if daily operation uses the CLI token.

In the Supabase Dashboard:

1. **Authentication > URL Configuration**
   - Site URL: the exact production application URL.
   - Redirect allow list: the exact production root URL used by the magic-link
     client. Do not use a production `*` wildcard.
2. **Authentication > Providers**
   - Enable Email. The shipped UI uses passwordless email OTP/magic links with
     PKCE and creates the account on first successful sign-in.
   - Do not advertise password or OAuth sign-in unless a later release adds and
     tests those controls.
   - Disable anonymous sign-in unless the product intentionally supports it.
3. **Authentication > Rate Limits**
   - Start with conservative signup, login, recovery, and OTP limits.
   - Revisit only after measuring legitimate traffic.
4. **Authentication > Bot and Abuse Protection**
   - Create a Cloudflare Turnstile widget for the exact production hostname.
   - Copy its **site key** to the public `VITE_TURNSTILE_SITE_KEY` build
     variable and its **secret key** only to Supabase CAPTCHA settings.
   - Enable Turnstile in Supabase. The shipped sign-in form renders the widget
     and passes its token as `captchaToken` to `signInWithOtp`; the hosted build
     fails closed when the site key is missing.
5. **Project Settings > API**
   - Copy the Project URL and browser-safe publishable/anon key.
   - Never copy the secret/service-role key into Cloudflare or a `VITE_*`
     variable.
6. Keep network restrictions, SSL enforcement, and security advisories enabled.

Supabase's bundled email sender is for demos, not production. Configure **Auth >
SMTP Settings** with the external provider, verify SPF/DKIM/DMARC for the auth
subdomain, customize confirmation/recovery templates, and send an end-to-end
test to an address outside the Supabase team.

Official guidance: [Supabase production checklist](https://supabase.com/docs/guides/deployment/going-into-prod),
[custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp), and
[CAPTCHA protection](https://supabase.com/docs/guides/auth/auth-captcha).

## 5. Validate and deploy the database

With Docker running, prove the migration from an empty local database before
touching production:

```bash
npx supabase@2.109.1 start
npx supabase@2.109.1 db reset
npx supabase@2.109.1 test db
set -a; eval "$(npx supabase@2.109.1 status -o env)"; set +a   # the CLI prints NAME="value", not exports
npm run hosted:test:capacity
```

The pgTAP suite must report its declared plan passing. It covers schema, grants,
capacity, rate-limit isolation, exact-Price paid bypass, webhook
ordering/idempotency, Checkout reservation, account deletion,
heartbeat/release, profile creation, cleanup, and the Cloud backup protocol.
The capacity harness creates 20 local Auth users and races their claims; exactly
10 must receive live, seat-consuming leases and all generated users must be
removed. It refuses every non-loopback target and never prints its generated
credentials. Stop here on any failure.

For a first-time operator review, authenticate and link the repository to the
production project, then inspect migration state without changing it:

```bash
export SUPABASE_PROJECT_REF='replace-with-production-project-ref'
npx supabase@2.109.1 login
npx supabase@2.109.1 link --project-ref "$SUPABASE_PROJECT_REF"
npx supabase@2.109.1 migration list
npx supabase@2.109.1 db push --dry-run
```

Replace every `replace-with...`, `REPLACE...`, and angle-bracket placeholder in
this guide with the recorded environment value before running its command.
Project refs and publishable keys are public configuration; passwords and
provider secrets still belong only in the vault/vendor secret fields.

Read the dry run. It must contain only the reviewed migrations in this
repository. Take or confirm a backup before any production schema change. In
the normal production path, stop here: the ordered GitHub release previews and
applies these migrations with its pinned CLI only after CI succeeds for the
exact `main` SHA. Manual `db push` is reserved for a documented recovery or a
separate staging project.

Do not make production schema changes in the Dashboard SQL editor or Table
Editor. Create a migration, test `supabase db reset` locally, review the diff,
and apply through `db push`. Supabase's migration guide explicitly warns that
manual remote changes bypass migration history.

The migration intentionally seeds `stripe_paid_price_id` as an empty string so
no subscription can accidentally grant access. The production workflow reads
the reviewed `STRIPE_PRICE_ID` GitHub environment secret, updates this runtime
row through a self-verifying linked SQL command, and writes the same value to
the Edge Function secret before deploying functions. A mismatch therefore
fails the release before the frontend is published.

The following audited SQL is for break-glass recovery only; replace the
placeholder from the vault and use it only when the release automation cannot
be restored in time:

```sql
begin;

update public.runtime_config
set value = to_jsonb('price_REPLACE_WITH_LIVE_ID'::text)
where key = 'stripe_paid_price_id'
returning key, value;

commit;
```

The returned value must be the live recurring Price created for this
deployment. Updating runtime config is audited. Do not edit the schema in the
Dashboard, store an `sk_...` secret in this table, or reuse a test Price ID.

After the migration, verify in the Dashboard SQL editor using read-only checks:

```sql
select key, value
from public.runtime_config
where key in ('free_concurrent_user_limit', 'lease_ttl_seconds',
              'heartbeat_interval_seconds', 'stripe_paid_price_id')
order by key;

select schemaname, tablename, rowsecurity
from pg_tables
where schemaname = 'public'
  and tablename in (
    'access_leases', 'account_deletion_requests', 'audit_log',
    'billing_checkout_attempts', 'billing_events', 'profiles',
    'projects', 'rate_limit_buckets', 'runtime_config', 'subscriptions'
  )
order by tablename;

-- Opt-in project backup: confirm the private bucket exists and is not public.
select id, public, file_size_limit
from storage.buckets
where id = 'project-files';
```

Expected results:

- `free_concurrent_user_limit` is 10.
- Lease TTL and heartbeat values match [DATABASE_ARCHITECTURE.md](./DATABASE_ARCHITECTURE.md).
- `stripe_paid_price_id` is the exact Stripe Price ID for this environment.
- RLS is enabled on every application table exposed in `public`, including the
  opt-in `projects` backup table.
- The `project-files` bucket exists, `public` is `false`, and `file_size_limit`
  is `52428800` (50 MiB per object). It is created by the migration, so no manual
  bucket setup is needed.

The database `stripe_paid_price_id` and Edge Function `STRIPE_PRICE_ID` must be
identical. This is intentionally fail-closed: a mismatch prevents paid bypass
rather than granting the wrong product.

### Stage Cloud backup protocol v2 before its client

The Cloud backup protocol is a server-first compatibility change. Review the
three ordered migrations together:

1. `20260718000100_project_sync.sql` creates the original opt-in table, private
   bucket, bounds, and owner-scoped reads.
2. `20260908000100_project_sync_protocol_v2.sql` (S1a) adds/backfills persistent
   generation/revision fences, idempotent operation state, exact manifests, and
   cleanup inventory. It deliberately leaves legacy browser mutation authority
   in place and keeps v2 browser mutation RPCs revoked.
3. `20260908000200_project_sync_legacy_write_barrier.sql` (S1b) must apply as one
   transaction before publishing a v2 client. It removes direct authenticated
   project and broad Storage mutations, installs only exact prepared-upload and
   cleanup-delete Storage policies, grants the fixed v2 RPC surface, checks the
   resulting catalog, then sets `legacyMutationsDenied` last.

The server prunes terminal operation history only after 30 days and only when
the operation has neither pending cleanup nor a pending upload; persistent
fences and tombstones remain. Release qualification must cover the bounded
admission behavior: 4,096 retained writes per account, 1,024 persistent project
ids, and the 1,024 ordinary delete-history threshold. An exact delete of a
current project remains available when delete history is at its threshold. Treat
these as admission limits, not as a guarantee that a table always has fewer rows.
At the server-protocol layer, malformed legacy archive metadata may be repaired
or deleted, but project cleanup may remove only fully validated canonical paths;
account deletion is the final recursive cleanup backstop for unprovable legacy
objects. The accepted `deb25fc7` client implementation quarantines a row with a
valid display header and deletion fence but malformed historical `documents` as
delete-only: content actions are unavailable, while explicit Delete retains the
exact v2 fence, durable operation, cleanup retry, and visible retry failure. It
does not derive Storage paths from malformed data. A verified deletion and
cleanup evicts the unreadable summary for both matching enabled-local remote-card
deletion and coordinated local-plus-cloud deletion. Before release, run an actual
hosted canary with historical malformed rows; local tests do not qualify Supabase
HTTP/object behavior, live data, browser behavior, or a deployment.

Do not publish the v2 client before S1b is present. Its mutation adapter remains
disabled unless the server returns the exact version-2 capability and barrier;
reads remain compatible when it does not. During the required mixed-version
interval, old clients can still read legacy rows and objects but their writes
fail closed. This is intentional. A pre-v2 client rollback is therefore a
read-compatible, write-disabled state, not a usable Cloud backup mutation
rollback.

Use the Docker-backed Supabase stack for release qualification:

```bash
npx supabase@2.109.1 start
npx supabase@2.109.1 db reset
npx supabase@2.109.1 test db
set -a; eval "$(npx supabase@2.109.1 status -o env)"; set +a
PROJECT_SYNC_TEST_DATABASE_URL="$DB_URL" bash scripts/test-project-sync-concurrency.sh
```

The final command is destructive only to its isolated loopback fixture database;
it refuses a non-loopback server. It exercises database-level account-cap,
same-project admission, commit/delete, and upload/delete serialization. It does
not prove Supabase Auth/JWT issuance, PostgREST, Storage HTTP/object bytes, Edge
Functions, or a deployed service. Run the actual local client canary as well:
verify old-client table/Storage mutation denial, v2 upload/commit/ambiguous retry,
delete/recreate, resumed cleanup, download hash failure, account switching, and
account deletion traversal.

Rollback must retain S1a/S1b's denial barrier and the v2/legacy sidecar decoders.
Redeploy a compatible v2 client or withdraw Cloud backup mutations while keeping
reads. Never re-grant direct table DML or owner-prefix Storage writes merely to
make an older client work.

### Schedule mandatory retention cleanup

The migration deliberately does not install `pg_cron`, keeping local and hosted
Supabase environments portable. Production must schedule cleanup separately:

1. Open **Integrations > Cron** in the Supabase Dashboard and enable the Cron
   Postgres Module.
2. Create a job named `cleanup-hosted-control-plane`.
3. Schedule it once daily, for example `17 3 * * *` (03:17 UTC).
4. Choose an SQL snippet and enter:

   ```sql
   select * from public.cleanup_control_plane_data();
   ```

5. Run it once, then inspect the result and Cron history. Expected columns are
   `leases_deleted`, `billing_events_deleted`, and `audit_entries_deleted`.

The service-only function marks stale leases released under the same capacity
lock, deletes released/expired lease rows after 24 hours, processed/ignored
billing events after 400 days, failed/abandoned webhook rows after 30 days,
terminal Checkout attempts after 30 days, completed deletion tombstones after
400 days, and audit rows after 365 days. It also finalizes an `auth_deleting`
tombstone when Auth deletion succeeded but the function lost its last database
response. Alert if the daily job fails or has no successful run for 26 hours.

Official reference: [Supabase Cron](https://supabase.com/docs/guides/cron).

Official reference: [Supabase database migrations](https://supabase.com/docs/guides/deployment/database-migrations).

## Local hosted-mode development

Iterate on the hosted sign-in, admission, and billing UI against a local
Supabase stack — no cloud project required. This needs Docker (for
`supabase start`); the CLI's local stack is what the CI `hosted-database` job
also uses.

Start the local control plane and read its generated connection values:

```bash
npx supabase@2.109.1 start
npx supabase@2.109.1 status          # human-readable
npx supabase@2.109.1 status -o env   # API URL and keys as NAME="value" lines (not exports: wrap in set -a … set +a)
```

The **Vite mode caveat matters here.** `npm run dev` runs Vite in *development*
mode and loads `.env.development.local` (plus `.env` and `.env.development`). It
**never** loads `.env.production.local`. That file is read only by *production*-mode
commands — `npm run build` and `npm run preview`. So the `.env.hosted.example`
template, which is copied to `.env.production.local`, only wires up a local
*production* hosted build; running `npm run dev` with it present will still start
the ordinary offline editor because Vite ignored it.

To run the dev server (with HMR) against the local gate, put the same variables
in **`.env.development.local`** instead. Use the `API URL` and `anon key` from
`supabase status`:

```bash
# .env.development.local  (git-ignored; for `npm run dev`)
VITE_HOSTED_ACCESS_ENABLED=true
VITE_SUPABASE_URL=http://127.0.0.1:54321
VITE_SUPABASE_ANON_KEY=<anon key from `supabase status`>
VITE_TURNSTILE_SITE_KEY=1x00000000000000000000AA   # Cloudflare Turnstile always-passes TEST key
VITE_BILLING_PRICE_LABEL=$9 / month
VITE_SUPPORT_EMAIL=support@example.com
VITE_PRIVACY_URL=http://localhost:5173/privacy
VITE_TERMS_URL=http://localhost:5173/terms
```

The hosted build fails closed when any of the Supabase, Turnstile site-key,
support, privacy, or terms values is missing, so populate all of them. For a
local *production* build/preview instead, copy `.env.hosted.example` to
`.env.production.local` (its documented target) and run `npm run build` /
`npm run preview`. Never commit either `*.local` file; both are git-ignored.

## 6. Configure Edge Function secrets

Supabase injects project URL and browser/admin keys into hosted Edge Functions.
Do not manually export those reserved `SUPABASE_*` names. Set these application
secrets in **Edge Functions > Secrets**:

| Secret | Required | Production value |
| --- | --- | --- |
| `APP_URL` | Yes | Exact HTTPS application URL |
| `ALLOWED_ORIGINS` | No | Comma-separated additional exact origins; omit when only `APP_URL` is allowed |
| `STRIPE_SECRET_KEY` | Yes | Live `sk_live_...` in production |
| `STRIPE_WEBHOOK_SECRET` | Yes after webhook registration | Live endpoint's `whsec_...` |
| `STRIPE_PRICE_ID` | Yes | Live monthly `price_...` ID; must match database config |
| `STRIPE_EXPECT_LIVEMODE` | Strongly recommended | `true` in production, `false` in test/staging |
| `STRIPE_ALLOW_PROMOTION_CODES` | No | `false` unless intentionally supported |
| `STRIPE_AUTOMATIC_TAX` | No | `false` until tax setup is complete |
| `STRIPE_BILLING_PORTAL_CONFIGURATION_ID` | No | A restricted `bpc_...` configuration when used |
| `STRIPE_WEBHOOK_MAX_BYTES` | No | Defaults to 1 MiB; accepted range is 1 KiB-4 MiB |

The ordered production workflow synchronizes `APP_URL`, `STRIPE_PRICE_ID`, and
`STRIPE_EXPECT_LIVEMODE=true` from its reviewed GitHub environment immediately
before deploying functions. Configure the remaining Stripe secrets directly in
Supabase, and never duplicate their values into browser or Cloudflare build
variables.

Using the Dashboard avoids putting live values in shell history. If automation
requires the CLI, create a mode-0600 env file outside the repository, load it
from the secret manager, run `npx supabase@2.109.1 secrets set --env-file
/secure/path`, and destroy the temporary file. Never commit an env file.

List secret *names* after configuration:

```bash
npx supabase@2.109.1 secrets list
```

Supabase documents that secrets become available without a function redeploy:
[Edge Function secrets](https://supabase.com/docs/guides/functions/secrets).

## 7. Validate and deploy Edge Functions

Run static checks and unit tests:

```bash
npx -y deno@2.5.6 task --config supabase/functions/deno.json verify
```

The verifier must finish formatting, lint, type checks, and all Edge Function
tests before deployment continues.

Deploy authenticated functions normally; each independently verifies the
Bearer token and current user:

```bash
npx supabase@2.109.1 functions deploy access-session
npx supabase@2.109.1 functions deploy create-checkout-session
npx supabase@2.109.1 functions deploy create-billing-portal
npx supabase@2.109.1 functions deploy delete-account
```

The Stripe endpoint cannot require a Supabase JWT because Stripe calls it.
`supabase/config.toml` source-controls JWT verification as disabled only for
that function, so the ordinary deploy command is safe:

```bash
npx supabase@2.109.1 functions deploy stripe-webhook
```

If an operator deploys outside this repository config, the equivalent explicit
command is `supabase functions deploy stripe-webhook --no-verify-jwt`. Never
use that flag for the other four functions. Do not make `access-session` or
`delete-account` public. The deployed URLs are:

```text
https://<project-ref>.supabase.co/functions/v1/access-session
https://<project-ref>.supabase.co/functions/v1/create-checkout-session
https://<project-ref>.supabase.co/functions/v1/create-billing-portal
https://<project-ref>.supabase.co/functions/v1/delete-account
https://<project-ref>.supabase.co/functions/v1/stripe-webhook
```

These individual commands are useful for staging and incident recovery. The
canonical production workflow deploys every checked-in function in one CLI
operation after applying migrations, then runs the CORS/availability smoke
before the static frontend can be published. This prevents a newly published
client from racing ahead of its database or functions.

An unsigned probe of the webhook should return the function's
`missing_signature` error—not a Supabase JWT error and never a success:

```bash
curl -i -X POST \
  "https://$SUPABASE_PROJECT_REF.supabase.co/functions/v1/stripe-webhook" \
  -H 'Content-Type: application/json' \
  --data '{}'
```

Expected status: HTTP 400 with error code `missing_signature`.

Official reference: [deploying Supabase Edge Functions](https://supabase.com/docs/guides/functions/deploy).

### Optional: hosted Agent Run provider proxy (ADR 0029) — owner decision

The canonical workflow deploys the checked-in `agent-provider-turn` source with
the other functions, but the standard launch leaves it inert: it does not apply
the quota migration or supply a Gemini key. That is an explicit owner/ops
decision (see [`docs/adr/0029-hosted-agent-provider-proxy.md`](./adr/0029-hosted-agent-provider-proxy.md)).
Until every step below is complete, hosted clients continue to use the shipped
keyless planner and the function refuses before a provider call. Enabling it
creates real per-turn Gemini spend; use the dated planning estimate in
[`HOSTED_COSTS.md`](./HOSTED_COSTS.md) only after re-checking the vendor price.

Enablement steps, in order:

1. **Apply the quota migration.** The function refuses every turn with 503
   until its atomic per-user daily quota RPC exists — it can never dispatch
   unmetered provider calls. Create a normal dated migration containing:

   ```sql
   create table public.agent_turn_quota_buckets (
     user_id uuid not null primary key references auth.users (id) on delete cascade,
     window_started_at timestamptz not null,
     turn_count integer not null,
     updated_at timestamptz not null default clock_timestamp(),
     constraint agent_turn_quota_count_positive check (turn_count > 0)
   );

   comment on table public.agent_turn_quota_buckets is
     'Private fixed-window daily counters for hosted Agent Run provider turns (ADR 0029).';

   alter table public.agent_turn_quota_buckets enable row level security;

   insert into public.runtime_config (key, value, description, is_public)
   values ('agent_turn_daily_limit', to_jsonb(200),
           'Per-user daily hosted Agent Run provider-turn quota.', false)
   on conflict (key) do nothing;

   create or replace function public.consume_agent_provider_turn_quota()
   returns void
   language plpgsql
   volatile
   security definer
   set search_path = pg_catalog, public
   as $$
   declare
     v_user_id uuid := auth.uid();
     v_now timestamptz := clock_timestamp();
     v_window timestamptz := date_trunc('day', v_now);
     v_limit integer := public.control_plane_config_int(
       'agent_turn_daily_limit', 200, 1, 100000);
     v_count integer;
   begin
     if v_user_id is null then
       raise exception using errcode = '42501',
         message = 'Authentication is required.';
     end if;

     insert into public.agent_turn_quota_buckets as bucket (
       user_id, window_started_at, turn_count, updated_at
     ) values (
       v_user_id, v_window, 1, v_now
     )
     on conflict (user_id) do update
     set
       window_started_at = case
         when bucket.window_started_at < v_window then v_window
         else bucket.window_started_at
       end,
       turn_count = case
         when bucket.window_started_at < v_window then 1
         else bucket.turn_count + 1
       end,
       updated_at = v_now
     returning bucket.turn_count into v_count;

     if v_count > v_limit then
       raise exception using
         errcode = 'P0001',
         message = 'agent_turn_quota_exceeded',
         hint = 'The per-user daily hosted Agent Run allowance resets at midnight UTC.';
     end if;
   end;
   $$;

   revoke all on function public.consume_agent_provider_turn_quota() from public;
   grant execute on function public.consume_agent_provider_turn_quota() to authenticated;
   ```

   The default of **200 turns/user/day** is deliberately generous (about ten
   full default-budget runs); tune it later through the
   `agent_turn_daily_limit` runtime-config row without redeploying.

2. **Set the provider secret.** Add `GEMINI_API_KEY` (or `GOOGLE_API_KEY`)
   in **Edge Functions > Secrets**, following the same handling rules as the
   Stripe secrets above. It is read server-side only and appears in no
   response or log.

3. **Regenerate and verify.** If `src/lib/automation/provider/` or the agent
   protocol changed since the vendored bundle was last generated, rebuild it
   and re-run the function gates:

   ```bash
   npx -y deno@2.5.6 task --config supabase/functions/deno.json bundle:agent-provider-turn
   npx -y deno@2.5.6 task --config supabase/functions/deno.json verify
   ```

4. **Deploy or confirm deployment** like the other authenticated functions
   (never with `--no-verify-jwt`). The canonical workflow's unqualified
   `supabase functions deploy` already deploys every checked-in function; use
   this command after a source-only change or when enabling it outside that
   release path:

   ```bash
   npx supabase@2.109.1 functions deploy agent-provider-turn
   ```

5. **Smoke-test fail-closed behavior.** An unauthenticated probe must return
   401 `authentication_required`; an authenticated POST with `{}` must return
   400 without consuming provider budget; the function's logs must show only
   `agent-provider-turn outcome=<code> providerRequests=<n>` lines — never
   goal text or payloads.

**Kill-path:** delete the function (or its key secret, or the quota RPC).
Hosted clients classify the dead route as `companion-unavailable` — the same
code today's absent local companion produces — and fall back to the keyless
planner immediately, with no frontend redeploy.

## 8. Register the Stripe webhook

In Stripe **Workbench > Webhooks**, create an account webhook endpoint:

```text
https://<project-ref>.supabase.co/functions/v1/stripe-webhook
```

Subscribe only to the events the implementation handles:

- `checkout.session.completed`
- `customer.subscription.created`
- `customer.subscription.updated`
- `customer.subscription.deleted`

Set the endpoint API version to **`2026-06-24.dahlia`**, matching the pinned
Stripe SDK 22.3.1 default used by this release. If Stripe no longer offers that
version, stop and revalidate the normalized Checkout/subscription payload and
function test suite against the chosen version before launch; do not silently
select "latest."

Copy this endpoint's live `whsec_...` secret to Supabase as
`STRIPE_WEBHOOK_SECRET`. A test endpoint and live endpoint have different
secrets; never reuse one across modes. Set `STRIPE_EXPECT_LIVEMODE=true` in
production so a mode mismatch fails closed.

Send a test event from Stripe. Confirm a 200 response and inspect the
`stripe-webhook` logs. Signature verification uses the unmodified raw request
body and Stripe's official library. The database transaction records every
provider event ID so retries are idempotent and older events cannot overwrite a
newer subscription state.

Official reference: [Stripe webhooks and signature verification](https://docs.stripe.com/webhooks).

## 9. Configure the canonical Cloudflare Pages deployment

Create a **Direct Upload** Cloudflare Pages project named for the product. The
checked-in `.github/workflows/deploy.yml` is the only canonical production
publisher. It is triggered only after the complete `CI` workflow succeeds for a
push to `main`, checks out the exact verified commit, builds and inspects the
fail-closed hosted bundle, and only then calls Wrangler. Do not enable Cloudflare
Git integration or a second publisher for the same project.

### Repository setup (one-time, after first push)

`deploy.yml` runs only after the `CI` workflow succeeds for the exact `main` SHA
and keys its checkout to `github.event.workflow_run.head_sha`. That chain is only
trustworthy if `main` cannot be force-pushed or merged while red. After the first
push that registers the workflows, harden `main` in **Settings > Branches >
Branch protection rules** (or a ruleset) for the `main` branch:

1. **Require status checks to pass before merging**, and mark these two CI jobs
   as required by name:
   - `build-and-test` — the verdict job of `.github/workflows/ci.yml`: it
     needs the static checks, the eight unit shards and `hosted-database`, and
     fails when any of them did.
   - `hosted-database` — the local-Supabase pgTAP suite and the 20-client
     ten-seat concurrency race.

   `build-and-test` is the display name of the `verdict` job (kept so this
   rule and the digest-pinned browser-proof helper stay valid); both must be
   green before a merge, and `deploy.yml`'s `workflow_run` gate keys on that
   same CI run's conclusion. Coverage thresholds, the production-build
   qualification and the bundle budget run nightly (`nightly.yml`), not per
   push, since CI10; both Playwright suites run there too since CI11, so the
   browser proof behind a merge is the Mac's `npm run gate` on the frozen
   tree, not a Linux job of the required check.
2. **Require branches to be up to date before merging** so a merge cannot land
   against a stale base that CI never tested.
3. **Do not allow force pushes** and **do not allow deletions** on `main`. A
   force-push would rewrite the `head_sha` the release job checked out and
   verified, breaking the CI-tested-commit-to-production guarantee.
4. Optionally require a pull-request review and linear history.

### Bootstrap the GitHub `production` environment

`deploy.yml` targets a GitHub Environment literally named `production` (see its
`environment.name: production`). That environment does not exist on a fresh
repository; the variable and secret tables below have nowhere to live until you
create it. As a one-time step in the repository's GitHub settings:

1. Open **Settings > Environments** and choose **New environment**. Name it
   exactly `production` (any other spelling silently detaches the release job's
   variables and secrets).
2. Under **Deployment protection rules**, add **Required reviewers** (the release
   owner and backup owner). The release job pauses for their approval before it
   touches production.
3. Optionally restrict deployment branches to `main`.

These variables and secrets are *environment*-scoped, not repository-wide, so
preview and CI jobs never see the production release credentials. In the
`production` environment, set:

| GitHub variable | Value | Public? |
| --- | --- | --- |
| `VITE_HOSTED_ACCESS_ENABLED` | `true` | Yes |
| `VITE_SUPABASE_URL` | `https://<project-ref>.supabase.co` | Yes |
| `VITE_SUPABASE_ANON_KEY` | Supabase publishable/anon browser key | Yes |
| `VITE_TURNSTILE_SITE_KEY` | Cloudflare Turnstile public site key | Yes |
| `VITE_BILLING_PRICE_LABEL` | `$9 / month` or exact approved display label | Yes |
| `VITE_SUPPORT_EMAIL` | Monitored support address | Yes |
| `VITE_PRIVACY_URL` | Published HTTPS privacy notice | Yes |
| `VITE_TERMS_URL` | Published HTTPS terms including cancellation/refund policy | Yes |
| `CLOUDFLARE_PAGES_PROJECT` | Direct Upload project name | Yes |
| `HOSTED_FRESH_ORIGIN_CONFIRMED` | `true` only after the fresh-origin check below | No |
| `HOSTED_APP_URL` | Exact canonical HTTPS application origin; must match the Edge Function `APP_URL` origin | Yes |
| `SUPABASE_PROJECT_REF` | Production project's 20-character ref; must match `VITE_SUPABASE_URL` | Yes |

Set these GitHub environment **secrets**:

| Secret | Purpose |
| --- | --- |
| `CLOUDFLARE_ACCOUNT_ID` | Target Cloudflare account |
| `CLOUDFLARE_API_TOKEN` | Least-privilege token allowed to deploy this Pages project |
| `SUPABASE_ACCESS_TOKEN` | Supabase CLI personal access token held by the production release owner |
| `SUPABASE_DB_PASSWORD` | Production project's database password used only by migration automation |
| `STRIPE_PRICE_ID` | Reviewed live recurring `price_...` ID; automation synchronizes the database and Edge Function secret |

Every `VITE_*` value is embedded in downloaded JavaScript. Never put a Stripe
secret, webhook secret, database password, Supabase service-role/secret key,
SMTP password, or Cloudflare token in one.

The release preflight rejects example/replace/fake values, Cloudflare Turnstile
test keys, malformed Cloudflare identifiers, Supabase `sb_secret_...` keys, and
legacy Supabase JWTs whose decoded role is `service_role`. It also requires the
checked-out SHA to equal the exact `main` commit that the successful CI run
reported, validates the Supabase CLI credentials are production-shaped, and
requires the CLI project ref to match the browser project URL. This is defense
in depth; still copy the publishable key from the
Supabase browser-key field rather than relying on the checker to identify every
future provider key format.

The workflow no longer uses `actions/deploy-pages`; it replaced the historical
ungated GitHub Pages publisher. The old Pages site may remain online after the
workflow is changed, so disable GitHub Pages in repository settings before
commercial launch. Leaving that copy online defeats the official-host capacity
policy. Also inventory old preview URLs and downloadable releases; an already
installed offline PWA cannot be converted into strong DRM.

### Use a fresh production origin

The commercial hostname must never previously have served the installable
offline edition. An old service worker can answer a navigation from its cache
before new JavaScript has an opportunity to unregister it. Use a new production
subdomain when there is any doubt; clearing an operator's browser is not evidence
for every returning client. Set `HOSTED_FRESH_ORIGIN_CONFIRMED=true` only after
DNS/deployment history has been reviewed and the hostname is confirmed fresh.

The hosted build adds two further defenses: it removes the web manifest and
installable-app metadata, and replaces `sw.js` with a no-fetch kill switch that
clears historical GIMPshop caches and unregisters itself. The root HTML,
`index.html`, and kill-switch worker are served `no-store`. `npm run
hosted:inspect:dist` proves these properties before upload. These controls help a
returning browser converge safely; they do not replace the fresh-origin launch
requirement.

Keep preview deployments connected to a separate staging Supabase project and
test-mode Stripe configuration. Do not give untrusted pull requests production
build variables. If that isolation is not ready, disable Cloudflare preview
builds for untrusted branches.

Push a reviewed commit to `main`. The entire CI workflow must finish first,
including dependency audit, documentation validation, hosted wiring, Edge
Function verification, the sharded unit corpus, and the local-Supabase pgTAP
and 20-client capacity-race jobs (coverage thresholds, browser E2E and the
production-build qualification run nightly; the Mac gate runs the browser
suites before the push, and `deploy.yml` itself builds, budgets and inspects
the release bytes). Only a successful `push` run can trigger production;
there is no `workflow_dispatch` or direct push deploy path. The release job then:

1. validates all production release inputs, then builds and inspects the exact
   hosted artifact without changing production; server-only release credentials
   are scoped to the preflight and Supabase steps and are absent from the Vite
   build environment;
2. links only the reviewed `SUPABASE_PROJECT_REF`, previews and applies pending
   migrations with the pinned Supabase CLI;
3. synchronizes the same reviewed live Stripe Price ID into the database and
   Edge Function environment, plus the canonical app origin and live-mode
   assertion;
4. deploys every checked-in Edge Function, including `delete-account`, the
   non-JWT Stripe webhook, and the inert-by-default `agent-provider-turn`
   source according to `supabase/config.toml`;
5. confirms the four authenticated endpoints allow only the configured
   production origin and confirms the unsigned webhook returns
   `missing_signature`; and
6. publishes the static Cloudflare artifact last.

Any failure after a database or function step leaves the previous frontend
canonical; operators must investigate and forward-fix before rerunning the same
commit. Never bypass the failed smoke merely to publish the client.

Do not upload a directory produced by plain `npm run build`; that command
intentionally creates the offline/installable edition. Do not run Wrangler
manually against production. If release automation is unavailable, repair it or
promote an already verified gated Cloudflare deployment. This preserves the
chain from the exact CI-tested `main` SHA to the production artifact.

Do not mix Direct Upload and Git integration; Cloudflare documents that a
Direct Upload project cannot later be converted to Git integration.

Official references: [Pages build configuration](https://developers.cloudflare.com/pages/configuration/build-configuration/)
and [Direct Upload](https://developers.cloudflare.com/pages/get-started/direct-upload/).

## 10. Attach the domain and TLS

In Cloudflare **Workers & Pages > project > Custom domains**:

1. Select **Set up a domain** and enter the production hostname.
2. For an apex domain, add the zone and use Cloudflare nameservers. For a
   subdomain on external DNS, add the requested CNAME to `<project>.pages.dev`.
3. Wait for Cloudflare to issue TLS and show the domain as active.
4. Verify HTTP redirects to HTTPS.
5. Optionally create a Bulk Redirect from `<project>.pages.dev` to the canonical
   domain while preserving paths and query strings.
6. Enable DNSSEC and domain auto-renewal.

Associate the hostname in the Pages dashboard *before* manually adding a CNAME;
Cloudflare warns that skipping that association can produce a 522 response.

Official reference: [Cloudflare Pages custom domains](https://developers.cloudflare.com/pages/configuration/custom-domains/).

## 11. Pre-launch acceptance tests

Run all repository checks from a clean install:

```bash
npm ci
npm run typecheck
npm run test:coverage
npm run build
npm run test:e2e
npm run docs:check
npm run hosted:check
npm run hosted:functions:verify
npm run hosted:test:db
```

Then test the deployed system with **test-mode Stripe and a staging Supabase
project**, followed by one low-value live transaction in production.

### Authentication

- A new external email can request one magic link, return to the exact canonical
  origin through PKCE, refresh the app, sign out, and sign in again.
- A used or expired magic link cannot be replayed, and an unauthorized redirect
  origin is rejected.
- The public flow renders Turnstile, passes its token to Supabase, and rejects a
  missing, expired, or wrong-host token.
- Expired and malformed JWTs receive 401 and never acquire a lease.
- Another origin receives 403 from authenticated Edge Functions.
- Browser developer tools contain no secret/service-role or Stripe key.

### Ten-free-seat concurrency

Use 11 separate users in isolated browser profiles or an automated harness;
several tabs under one user are not a sufficient test.

1. Claim a free lease for users 1-10 and keep heartbeats running.
2. Confirm every grant reports `freeSeatLimit: 10` and no more than 10 active
   seat-consuming leases exist in PostgreSQL.
3. User 11 must receive HTTP 402 with `reason: free_capacity_reached` and a
   visible upgrade action. The editor must not unlock before admission.
4. Release one of users 1-10. User 11 retries and is admitted free.
5. Kill one browser without releasing. After the configured lease TTL, another
   user can claim the reclaimed seat.
6. Stop a client's network. It must lock when it can no longer renew, without
   deleting or uploading the user's local document.
7. Race at least 20 claims against an empty pool. Exactly 10 may consume free
   seats; the atomic database function, not response timing, is the proof.
   CI runs this exact race with `npm run hosted:test:capacity` against an
   isolated local Supabase stack on every release candidate.

### Billing and paid bypass

1. Fill all 10 free seats.
2. User 11 starts Checkout. Repeated/concurrent requests ignore caller
   idempotency headers, reuse one database attempt and server-generated Stripe
   key, and return the same open URL rather than creating simultaneous managed
   subscriptions. Confirm a deliberate database/Edge Price mismatch fails
   before any Stripe request.
3. Complete a Stripe test subscription. The success page may show processing
   until the verified webhook commits entitlement.
4. Retry admission. The paid user is granted without consuming a free seat.
5. Open the billing portal and update a payment method.
6. Cancel according to the configured policy and verify access changes only
   when the webhook-updated status/period says it should.
7. Replay the same webhook event. It returns a duplicate outcome and does not
   duplicate or regress state.
8. Deliver an older subscription event after a newer one. It returns stale and
   cannot roll entitlement backward.
9. Send an event signed with the wrong secret and a test event to the live-mode
   deployment. Both fail.
10. Verify that the database and Edge Function Stripe Price IDs must match.
11. Attempt to project a different second Stripe subscription ID for the same
    user. The webhook must return non-2xx, persist `subscription_conflict`, and
    leave the original subscription ID unchanged.
12. Exceed Checkout and Portal request limits. Both must return stable HTTP 429
    `rate_limit_exceeded` with `Retry-After: 60`.

### Provider-first account deletion

1. In staging, create a user with an open Checkout session and a test
   subscription; type the signed-in email in the destructive confirmation.
2. Confirm Stripe Checkout is expired, every live subscription on the mapped
   customer is canceled, and the customer is deleted before `auth.users`.
3. Force Stripe cleanup to fail. The function must return
   `account_provider_cleanup_failed`, leave Auth intact, and safely resume the
   same deletion request on retry.
4. After success, confirm profile/subscription/lease rows cascade, while a
   service-only `completed` tombstone remains without email or raw payload. If
   the user had backed up any projects, also confirm the `public.projects` rows
   cascaded and that `project-files/<userId>/` holds no remaining Storage objects
   (the function removes the folder before deleting the Auth user).
5. Replay the final `customer.subscription.deleted` event. It must return
   `ignored_deleted_user` and must not recreate an Auth or subscription row.

### Privacy and offline behavior

- Absent an explicit per-project **Cloud backup** opt-in, network inspection
  shows no image, native project, export, undo, recovery, or canvas pixel payload
  reaching Supabase, Stripe, or Cloudflare APIs. Enabling Cloud backup on a
  project uploads only that project's metadata and its snapshot documents'
  `.gimpshop` archives to the private `project-files` bucket; recents, analytics,
  undo, recovery, and on-disk file handles still never leave the device.
- A build without `VITE_HOSTED_ACCESS_ENABLED=true` starts normally and makes no
  hosted admission calls.
- `npm run hosted:build` passes `hosted:inspect:dist`: no manifest exists, hosted
  HTML has no installable-PWA metadata, `sw.js` is the non-fetching unregister
  kill switch, and `/`, `/index.html`, and `/sw.js` are configured `no-store`.
- The production hostname is a confirmed fresh origin that never served the
  offline PWA. The hosted runtime and kill switch still unregister old workers
  and clear legacy GIMPshop caches as defense in depth.
- A hosted production build requires a current online lease; the default
  self-hosted build remains the installable offline PWA.
- The hosted commercial gate is not described as DRM. A downloadable static
  client can be copied or modified; admission is enforced for the official
  hosted experience and any protected hosted service, not against a determined
  party running altered code.

## 12. Launch sequence

Use this order to avoid a partially configured paywall:

1. Freeze and tag a release candidate.
2. Confirm production backup and vendor-owner access.
3. Review the pending database migrations and function changes; do not apply
   this release manually ahead of its exact frontend commit.
4. Verify runtime config and RLS.
5. Configure live Edge Function secrets, including the webhook secret after
   registering the live Stripe endpoint.
6. Confirm the GitHub production environment has the Supabase release token,
   database password, matching project ref, canonical app origin, reviewed live
   Stripe Price ID, and Cloudflare credentials.
7. Send and verify a live-mode webhook test against the currently deployed
   control plane.
8. Disable or gate every alternate public deployment, including the historical
    GitHub Pages workflow/site.
9. Confirm the canonical hostname is a fresh origin, set the production
    attestation, and push the reviewed release commit to `main`.
10. Wait for both CI jobs to pass and for the ordered release workflow to build
    and inspect, apply migrations, synchronize server runtime configuration,
    deploy the core five functions plus the inert provider-proxy source, pass
    the remote smoke, then publish that exact
    frontend commit. Never dispatch or upload another ref.
11. Run authentication, one free-seat claim, one live low-value subscription,
    portal access, cancellation-policy, and webhook checks.
12. Run the signed-in account-deletion flow and verify its documented billing
    behavior in staging before repeating only the approved production check.
13. Monitor continuously for the first hour, then daily for the first week.

Never expose an ungated previous static deployment as an emergency rollback
after commercial launch without an explicit business decision.

## Monitoring and alerting

### Daily during launch

- Cloudflare Pages: deployment status, TLS, 4xx/5xx anomalies, and canonical
  domain availability.
- Supabase: database CPU/memory/connections/disk, Auth errors, Edge Function
  errors/latency/invocations, log retention, and upcoming invoice.
- PostgreSQL: active seat-consuming leases, expired-row cleanup, rejected
  claims, subscription status distribution, and webhook failures.
- Stripe: failed webhook deliveries, subscription changes, failed payments,
  disputes, and live/test mode separation.
- SMTP: bounces, complaints, suppression list, and SPF/DKIM/DMARC status.

### Suggested alert conditions

- Canonical URL unavailable for two consecutive probes.
- `access-session` 5xx rate above 1% for five minutes.
- Any webhook delivery failing repeatedly or oldest pending delivery over five
  minutes.
- Ten free seats reported occupied when database-active leases disagree.
- Database disk, Edge Function invocations, egress, or MAU at 50%, 75%, or 90%
  of plan allowance.
- Supabase CPU/memory saturation or connection exhaustion.
- Auth email bounce/complaint spike.
- Domain or payment method within 30 days of expiry.

Do not log JWTs, authorization headers, email addresses, Stripe payloads,
document names, or image-derived data. Preserve `requestId`, Stripe event ID,
function deployment ID, outcome, status, and latency for correlation.

### Production log access

Retrieve Edge Function logs from the Dashboard (**Edge Functions > your
function > Logs**) or the CLI:

```bash
npx supabase@2.109.1 functions logs stripe-webhook --project-ref "$SUPABASE_PROJECT_REF"
```

Every function correlates on a **request id**. `_shared/http.ts` echoes a
client-supplied `x-request-id` header when it matches `^[A-Za-z0-9._:-]{1,128}$`
and otherwise generates a UUID; that id is returned in the JSON response body as
`requestId` and prefixes every server log line as `[<id>]` (including the
`configuration error` and `unhandled function error` paths). To investigate a
user-reported failure, take the `requestId` from the client response and grep the
function logs for `[<id>]` — no PII or secret is needed to trace a single request
end to end.

Supabase log **retention is plan-limited** and short on lower tiers, so treat the
dashboard/CLI history as a rolling window: alert on failures in real time (see the
conditions above) and export anything you must keep for audit rather than relying
on long-lived server-side retention. The functions already omit JWTs, emails,
Stripe payloads, and image-derived data from logs; preserve that hygiene in any
added logging.

Official reference: [Edge Function logs](https://supabase.com/docs/guides/functions/logging).

## Backups and recovery

Supabase Pro takes daily database backups and retains seven days. Verify the
Backups page after upgrading; a plan name alone is not evidence that a current
backup exists. Database backups do **not** include Storage objects. The
`public.projects` metadata rows are in the database backup, but the opt-in
project-backup **archives** in the `project-files` bucket are not — Cloud backup
is itself the user's durable copy of those documents, and a database-only restore
would leave `public.projects` rows referencing archives that a Storage-level
incident could have lost. If you need Storage durability guarantees, replicate
the `project-files` bucket separately; the control plane does not do it for you.

Production practice:

1. Confirm daily backup freshness.
2. Create a monthly encrypted logical export with `supabase db dump` and keep it
   in a separate access-controlled account according to the retention policy.
3. Test restore into a **non-production** project quarterly (see the concrete
   drill below).
4. Keep migrations, functions, frontend, and vendor configuration notes in Git
   or the password manager; database backups do not restore those systems.
5. After a database restore, reconcile subscriptions from Stripe before opening
   paid access. The Stripe Dashboard is the billing-system record; restored
   entitlement rows may be older than current subscriptions.

### Quarterly dump-and-restore drill

Get each project's pooler/direct connection string from **Project Settings >
Database > Connection string** (the Supabase CLI, `supabase db dump`, and `psql`
are the only tools involved; this is a live-account operation and cannot be
CI-verified). Never point `$TARGET_URL` at production.

```bash
# 1. Logical dump of the SOURCE (production) database.
PROD_URL='postgresql://postgres:<prod-db-password>@<prod-host>:5432/postgres'
npx supabase@2.109.1 db dump --db-url "$PROD_URL" -f backup.sql

# 2. Restore into a SEPARATE, non-production target (a scratch/staging project
#    or a fresh `supabase start` local stack). This must NOT be production.
TARGET_URL='postgresql://postgres:<target-db-password>@<target-host>:5432/postgres'
psql "$TARGET_URL" -f backup.sql
```

Then prove the restore is sound by running the **section 5 verification queries**
against `$TARGET_URL` — the `runtime_config` row check (`free_concurrent_user_limit`,
`lease_ttl_seconds`, `heartbeat_interval_seconds`, `stripe_paid_price_id`) and the
`pg_tables` RLS check — and confirm the same expected results: seat limit 10,
matching TTL/heartbeat values, the correct Price ID, and RLS enabled on every
`public` application table. Discard the scratch target afterward, and delete the
local `backup.sql` (it contains control-plane rows) when the drill is complete.

For a small metadata control plane, daily backups plus a tested logical export
are the baseline. Supabase PITR is an optional $100/month add-on that also
requires at least Small compute; justify it using recovery-point objectives,
not habit.

Official reference: [Supabase database backups](https://supabase.com/docs/guides/platform/backups).

## Rollback

### Static frontend

Cloudflare keeps deployments immutable. Promote the last known-good *hosted,
gated* deployment in the Pages dashboard, verify its build-time Supabase values,
then run the smoke test. Do not roll back to a build that lacks the admission
gate unless the owner explicitly chooses free access.

### Edge Functions

Check out the known-good release tag and redeploy the affected function. After a
verified production deploy, `deploy.yml` pushes an annotated rollback anchor tag
named `release-YYYYMMDD-<short-sha>` (UTC date plus the 7-character `main` SHA,
e.g. `release-20260716-b7d49b3`) — but only *after* the live deployment passed its
smoke, so every such tag marks a known-good release. List them with
`git tag --list 'release-*'`, then `git checkout <tag>` and redeploy:

```bash
git checkout release-YYYYMMDD-<short-sha>
npx supabase@2.109.1 functions deploy <function-name> --project-ref "$SUPABASE_PROJECT_REF"
```

Keep the same secrets unless the incident involves a leaked credential. Confirm
the function's deployment ID and run the endpoint smoke test.

### Database

Prefer a reviewed forward-fix migration. SQL migrations can be irreversible and
code rollback cannot remove columns or restore deleted data. For a destructive
incident, stop the frontend, snapshot current state, restore into a separate
project first, reconcile Stripe, validate, and then cut over. Never experiment
with production using `migration repair`.

### Stripe

Do not delete a live Price or webhook while users depend on it. Disable new
checkout in the application, preserve existing subscription processing, repair
the endpoint, replay failed deliveries from Stripe, and verify entitlements.

## Security checklist

- [ ] MFA and backup owners configured for every vendor and registrar.
- [ ] Production and staging projects, Stripe modes, secrets, and origins are
      separate.
- [ ] No ungated GitHub Pages, preview, legacy domain, or alternate public
      deployment remains discoverable as the official product.
- [ ] Only browser-safe Supabase values use the `VITE_*` prefix.
- [ ] RLS is enabled and direct grants are least-privilege.
- [ ] Administrative keys exist only inside Edge Functions/secrets vault.
- [ ] CORS allows exact origins; no wildcard with authorization.
- [ ] Auth redirect URLs are exact and HTTPS.
- [ ] Public magic-link signup has end-to-end CAPTCHA; otherwise signup is
      invite-only.
- [ ] Custom SMTP is configured with SPF, DKIM, and DMARC.
- [ ] Stripe webhook validates the raw body and `Stripe-Signature`.
- [ ] Webhook event IDs are idempotent and stale events cannot regress state.
- [ ] Stripe live/test mode and Price ID mismatches fail closed.
- [ ] Signup, checkout, portal, and admission endpoints have vendor and
      application rate limits appropriate to measured traffic.
- [ ] No image or project-file payload crosses the hosted boundary without a
      user enabling Cloud backup for that specific project; its private Storage
      path, deletion, and retention behavior have been verified.
- [ ] Privacy policy, terms, refund/cancellation policy, support route, and
      account-deletion process are published before taking payment.
- [ ] A dependency/security scan and secret scan are clean for the release tag.
- [ ] Backup restore and credential rotation have named owners and rehearsal
      dates.
- [ ] Follow-up (deferred, not a launch blocker): remove `style-src
      'unsafe-inline'` from the single-source CSP in
      `src/lib/security/cspPolicy.ts` (which feeds both `public/_headers` and the
      injected `<meta>` CSP) once a manual browser click-through pass confirms no
      runtime path depends on inline styles.

## Incident checklist

1. Declare severity, start an incident log, assign incident lead and
   communications owner, and record UTC times.
2. Preserve request IDs, deployment IDs, Stripe event IDs, database metrics,
   and vendor status-page evidence. Do not paste secrets or customer payloads.
3. Decide whether document confidentiality is implicated. Identity/billing data
   and Cloud-backup archives are separate incident classes; ordinary editor
   files remain local unless the affected user opted a project into backup.
4. Contain the smallest component:
   - leaked browser key: review RLS/grants, rotate publishable key if needed;
   - leaked service/Stripe/webhook secret: rotate immediately, update Supabase,
     redeploy or confirm live secret propagation, and inspect audit logs;
   - admission failure: stop new claims or promote the known-good gated build;
   - webhook failure: keep existing entitlements, disable new checkout, repair,
     then replay deliveries;
   - database corruption: stop writes, snapshot, restore separately, reconcile.
5. Verify ten-seat and paid-bypass invariants before reopening.
6. Notify affected users and regulators when policy or law requires it. Do not
   invent certainty before scope is known.
7. Rotate temporary credentials, end elevated access, and monitor recurrence.
8. Publish a blameless post-incident review with root cause, timeline, customer
   impact, recovery evidence, and owned corrective actions.

## Go-live record

Complete and store this table with the release evidence:

| Evidence | Value |
| --- | --- |
| Git release/tag | |
| Cloudflare deployment ID | |
| Supabase project ref and region | |
| Latest migration timestamp | |
| Edge Function deployment IDs | |
| Stripe live Price ID suffix | |
| Stripe webhook endpoint ID | |
| Last verified daily backup | |
| Concurrency-test report | |
| Live checkout/portal test time (UTC) | |
| Domain/TLS expiry checks | |
| Incident lead and backup | |
| Next cost review date | |
