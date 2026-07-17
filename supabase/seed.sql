-- Deterministic local defaults for `supabase db reset`.
-- Production values are created by the migration and should be changed through
-- a privileged SQL session or deployment automation. In particular, set
-- stripe_paid_price_id before enabling paid checkout.

insert into public.runtime_config (key, value, description, is_public)
values
  ('free_concurrent_user_limit', to_jsonb(10), 'Maximum concurrent free users across the deployment.', true),
  ('lease_ttl_seconds', to_jsonb(90), 'Access lease lifetime after claim or heartbeat.', true),
  ('heartbeat_interval_seconds', to_jsonb(30), 'Recommended browser heartbeat cadence.', true),
  ('checkout_rate_limit_per_minute', to_jsonb(6), 'Per-account Checkout request limit per minute.', false),
  ('portal_rate_limit_per_minute', to_jsonb(6), 'Per-account billing portal request limit per minute.', false),
  ('account_delete_rate_limit_per_minute', to_jsonb(3), 'Per-account deletion request limit per minute.', false),
  ('checkout_attempt_ttl_minutes', to_jsonb(60), 'Lifetime of a reusable open Stripe Checkout attempt.', false),
  ('checkout_attempt_retention_days', to_jsonb(30), 'Terminal Checkout attempt retention.', false),
  ('expired_lease_retention_hours', to_jsonb(24), 'How long released/expired lease rows remain for diagnostics.', false),
  ('billing_event_retention_days', to_jsonb(400), 'Processed billing webhook idempotency retention.', false),
  ('billing_event_unresolved_retention_days', to_jsonb(30), 'Failed or abandoned webhook ledger retention.', false),
  ('account_deletion_tombstone_retention_days', to_jsonb(400), 'Completed account-deletion tombstone retention.', false),
  ('audit_retention_days', to_jsonb(365), 'Audit trail retention period.', false),
  ('stripe_paid_price_id', to_jsonb(''::text), 'Exact Stripe Price ID that grants paid capacity bypass; empty fails closed.', false)
on conflict (key) do nothing;
