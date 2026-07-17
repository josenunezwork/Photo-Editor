-- ---------------------------------------------------------------------------
-- Schema hardening: tighten audit-trail privileges, encode a lease invariant in
-- the schema, and drop a write-only index with no query consumer.
--
-- Prior state (20260713000100):
--   * service_role held DELETE on public.audit_log (:1197), so any compromised
--     or buggy Edge Function running as service_role could erase the
--     append-only security/operations trail. The sanctioned purge path,
--     cleanup_control_plane_data(), is SECURITY DEFINER and deletes via its
--     owner's rights — it never needs a caller-side DELETE grant.
--   * access_leases (:165-186) constrains expiry/release ordering but never
--     relates heartbeat_at to [claimed_at, expires_at]. That invariant only
--     lived in RPC code; a direct service_role write could persist a lease
--     whose heartbeat sits outside its own validity window.
--   * subscriptions_event_order_idx (:75-76) orders by provider_event_created_at
--     but no query anywhere scans/orders by that column — the only reads are
--     single-row locked comparisons keyed by user_id (apply_stripe_billing_event
--     in 20260713000100 / 20260714000100). It is pure write amplification on
--     every Stripe webhook projection.
--
-- All statements are idempotent and safe to re-apply. Nothing here touches the
-- already-applied migrations.
-- ---------------------------------------------------------------------------

-- (1) The append-only audit trail must not be deletable by the caller role.
-- cleanup_control_plane_data() keeps working through its SECURITY DEFINER owner.
revoke delete on table public.audit_log from service_role;

-- (2) Encode the heartbeat-window invariant in the schema, not just in RPC code.
-- NOT VALID first so applying against production cannot fail on a historical
-- row; VALIDATE runs the full scan separately (it only takes SHARE UPDATE
-- EXCLUSIVE, not ACCESS EXCLUSIVE). Guarded so the migration is re-appliable —
-- Postgres has no ADD CONSTRAINT IF NOT EXISTS for CHECK constraints.
do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.access_leases'::regclass
      and conname = 'access_leases_heartbeat_range'
  ) then
    alter table public.access_leases
      add constraint access_leases_heartbeat_range
      check (heartbeat_at >= claimed_at and heartbeat_at <= expires_at)
      not valid;
  end if;
end
$$;

-- Idempotent: validating an already-valid constraint is a fast no-op.
alter table public.access_leases
  validate constraint access_leases_heartbeat_range;

-- (3) Drop the write-only ordering index. It should only return alongside a real
-- consumer (e.g. an admin dashboard that lists webhook events newest-first); do
-- not re-add it speculatively — it costs a write on every Stripe webhook.
drop index if exists public.subscriptions_event_order_idx;
