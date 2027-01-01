begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(108);

-- Schema and RPC contract.
select has_table('public', 'profiles', 'profiles table exists');
select has_table('public', 'subscriptions', 'subscriptions table exists');
select has_table('public', 'billing_events', 'billing event idempotency ledger exists');
select has_table('public', 'audit_log', 'audit table exists');
select has_table('public', 'runtime_config', 'runtime configuration table exists');
select has_table('public', 'access_leases', 'access lease table exists');
select has_table('public', 'rate_limit_buckets', 'private admission rate-limit buckets exist');
select has_table('public', 'billing_checkout_attempts', 'persisted Checkout attempt state exists');
select has_table('public', 'account_deletion_requests', 'durable account deletion tombstones exist');

select has_function('public', 'claim_access_lease', array['uuid'], 'claim RPC exists');
select has_function('public', 'heartbeat_access_lease', array['uuid'], 'heartbeat RPC exists');
select has_function('public', 'release_access_lease', array['uuid'], 'release RPC exists');
select has_function('public', 'get_access_state', array[]::text[], 'access-state RPC exists');
select has_function('public', 'control_plane_enforce_rate_limit', array['text'], 'rate-limit helper exists');
select has_function('public', 'control_plane_enforce_rate_limit_for', array['uuid', 'text'], 'service rate-limit helper exists');
select has_function('public', 'begin_billing_checkout_attempt', array['uuid', 'text'], 'atomic Checkout reservation RPC exists');
select has_function(
  'public',
  'record_billing_checkout_open',
  array['uuid', 'uuid', 'text', 'text', 'text', 'timestamp with time zone'],
  'Checkout session projection RPC exists'
);
select has_function(
  'public',
  'expire_billing_checkout_attempt',
  array['uuid', 'uuid', 'text'],
  'provider-expired Checkout transition exists'
);
select has_function('public', 'begin_account_deletion', array['uuid'], 'account deletion reservation RPC exists');
select has_function('public', 'mark_account_deletion_provider_cleaned', array['uuid'], 'provider cleanup transition exists');
select has_function('public', 'mark_account_deletion_auth_deleting', array['uuid'], 'Auth deletion transition exists');
select has_function('public', 'complete_account_deletion', array['uuid'], 'deletion tombstone completion RPC exists');
select has_function(
  'public',
  'record_account_deletion_failure',
  array['uuid', 'text', 'text'],
  'safe deletion failure recording RPC exists'
);
select has_function(
  'public',
  'apply_stripe_billing_event',
  array[
    'text', 'text', 'timestamp with time zone', 'boolean', 'uuid', 'text', 'text',
    'text', 'text', 'text', 'timestamp with time zone', 'timestamp with time zone',
    'boolean', 'timestamp with time zone'
  ],
  'atomic Stripe projection RPC exists'
);

select is(
  (select (value #>> '{}')::integer from public.runtime_config where key = 'free_concurrent_user_limit'),
  10,
  'free capacity defaults to ten users'
);
select is(
  (select (value #>> '{}')::integer from public.runtime_config where key = 'lease_ttl_seconds'),
  90,
  'lease TTL defaults to 90 seconds'
);
select is(
  (select (value #>> '{}')::integer from public.runtime_config where key = 'heartbeat_interval_seconds'),
  30,
  'heartbeat cadence defaults to 30 seconds'
);
select is(
  (select (value #>> '{}')::integer from public.runtime_config where key = 'claim_rate_limit_per_minute'),
  12,
  'lease claims default to twelve requests per account per minute'
);
select is(
  (select (value #>> '{}')::integer from public.runtime_config where key = 'checkout_rate_limit_per_minute'),
  6,
  'Checkout defaults to six requests per account per minute'
);
select is(
  (select (value #>> '{}')::integer from public.runtime_config where key = 'portal_rate_limit_per_minute'),
  6,
  'portal defaults to six requests per account per minute'
);
select is(
  (select (value #>> '{}')::integer from public.runtime_config where key = 'checkout_attempt_ttl_minutes'),
  60,
  'Checkout attempts remain reusable for sixty minutes'
);
select is(
  (select (value #>> '{}')::integer from public.runtime_config where key = 'billing_event_unresolved_retention_days'),
  30,
  'unresolved webhook records have finite retention'
);
select is(
  (select value #>> '{}' from public.runtime_config where key = 'stripe_paid_price_id'),
  '',
  'paid price defaults empty so entitlement fails closed'
);

select ok(
  not exists (
    select 1
    from pg_proc as procedure
    join pg_namespace as namespace on namespace.oid = procedure.pronamespace
    where namespace.nspname = 'public'
      and procedure.proname in (
        'control_plane_handle_new_user',
        'control_plane_audit_config_change',
        'control_plane_audit_subscription_change',
        'control_plane_config_int',
        'control_plane_config_text',
        'control_plane_has_paid_access',
        'control_plane_enforce_rate_limit',
        'control_plane_enforce_rate_limit_for',
        'begin_billing_checkout_attempt',
        'record_billing_checkout_open',
        'expire_billing_checkout_attempt',
        'begin_account_deletion',
        'mark_account_deletion_provider_cleaned',
        'mark_account_deletion_auth_deleting',
        'complete_account_deletion',
        'record_account_deletion_failure',
        'claim_access_lease',
        'heartbeat_access_lease',
        'release_access_lease',
        'get_access_state',
        'apply_stripe_billing_event',
        'cleanup_control_plane_data'
      )
      and (
        not procedure.prosecdef
        or not ('search_path=pg_catalog, public' = any(coalesce(procedure.proconfig, '{}'::text[])))
      )
  ),
  'all privileged functions are SECURITY DEFINER with a pinned search_path'
);

-- Grants are deliberately narrower than RLS alone.
select ok(
  has_function_privilege('authenticated', 'public.claim_access_lease(uuid)', 'EXECUTE'),
  'authenticated users can claim leases'
);
select ok(
  not has_function_privilege('anon', 'public.claim_access_lease(uuid)', 'EXECUTE'),
  'anonymous users cannot claim leases'
);
select ok(
  not has_table_privilege('authenticated', 'public.billing_events', 'SELECT'),
  'billing payload ledger is hidden from authenticated users'
);
select ok(
  not has_table_privilege('authenticated', 'public.rate_limit_buckets', 'SELECT'),
  'rate-limit counters are hidden from authenticated users'
);
select ok(
  not has_table_privilege('authenticated', 'public.billing_checkout_attempts', 'SELECT'),
  'Checkout URLs and attempt keys are hidden from authenticated users'
);
select ok(
  not has_table_privilege('authenticated', 'public.account_deletion_requests', 'SELECT'),
  'deletion tombstones are hidden from authenticated users'
);
select ok(
  has_column_privilege('authenticated', 'public.profiles', 'display_name', 'UPDATE'),
  'users may update safe profile presentation fields'
);
select ok(
  not has_column_privilege('authenticated', 'public.profiles', 'last_seen_at', 'UPDATE'),
  'users cannot forge profile activity timestamps'
);
select ok(
  has_column_privilege('anon', 'public.runtime_config', 'value', 'SELECT'),
  'anonymous clients can read RLS-filtered public config values'
);
select ok(
  not has_column_privilege('authenticated', 'public.subscriptions', 'provider_payload', 'SELECT'),
  'raw Stripe payloads are not exposed through subscriptions'
);
select ok(
  has_function_privilege(
    'service_role',
    'public.apply_stripe_billing_event(text,text,timestamp with time zone,boolean,uuid,text,text,text,text,text,timestamp with time zone,timestamp with time zone,boolean,timestamp with time zone)',
    'EXECUTE'
  ),
  'service role can apply Stripe events'
);
select ok(
  not has_function_privilege(
    'authenticated',
    'public.apply_stripe_billing_event(text,text,timestamp with time zone,boolean,uuid,text,text,text,text,text,timestamp with time zone,timestamp with time zone,boolean,timestamp with time zone)',
    'EXECUTE'
  ),
  'browser users cannot apply Stripe events'
);
select ok(
  not has_function_privilege('authenticated', 'public.cleanup_control_plane_data()', 'EXECUTE'),
  'browser users cannot run retention cleanup'
);
select ok(
  has_function_privilege('service_role', 'public.begin_billing_checkout_attempt(uuid,text)', 'EXECUTE'),
  'service role can reserve Checkout attempts'
);
select ok(
  not has_function_privilege('authenticated', 'public.begin_billing_checkout_attempt(uuid,text)', 'EXECUTE'),
  'browser users cannot reserve Checkout attempts directly'
);
select ok(
  has_function_privilege('service_role', 'public.begin_account_deletion(uuid)', 'EXECUTE'),
  'service role can orchestrate account deletion'
);
select ok(
  not has_function_privilege('authenticated', 'public.begin_account_deletion(uuid)', 'EXECUTE'),
  'browser users cannot bypass provider-first account deletion'
);

-- Schema hardening (20260717000200): the append-only audit trail must not be
-- deletable by the caller role; the SECURITY DEFINER purge keeps working.
select ok(
  not has_table_privilege('service_role', 'public.audit_log', 'DELETE'),
  'service role cannot delete from the append-only audit trail'
);
select ok(
  has_function_privilege('service_role', 'public.cleanup_control_plane_data()', 'EXECUTE'),
  'retention cleanup still runs via SECURITY DEFINER rights, no caller DELETE grant needed'
);
-- The write-only ordering index was dropped; it must not silently return.
select hasnt_index(
  'public',
  'subscriptions',
  'subscriptions_event_order_idx',
  'the unused provider_event_created_at ordering index is dropped'
);

-- Create twelve deterministic test users. The auth trigger must create profiles.
insert into auth.users (
  id,
  aud,
  role,
  email,
  encrypted_password,
  email_confirmed_at,
  raw_app_meta_data,
  raw_user_meta_data,
  created_at,
  updated_at
)
select
  ('10000000-0000-0000-0000-' || lpad(user_number::text, 12, '0'))::uuid,
  'authenticated',
  'authenticated',
  'lease-user-' || user_number || '@example.test',
  '',
  clock_timestamp(),
  '{}'::jsonb,
  jsonb_build_object('full_name', 'Lease User ' || user_number),
  clock_timestamp(),
  clock_timestamp()
from generate_series(1, 12) as users(user_number);

select is(
  (select count(*) from public.profiles where id::text like '10000000-0000-0000-0000-%'),
  12::bigint,
  'auth user trigger creates a profile for every user'
);

-- Schema hardening (20260717000200): heartbeat_at must stay inside the lease's
-- own [claimed_at, expires_at] window. A direct write with heartbeat_at past
-- expiry is rejected by the schema, not only by RPC code.
select throws_ok(
  $$insert into public.access_leases
      (user_id, seat_consuming, claimed_at, heartbeat_at, expires_at)
    values (
      '10000000-0000-0000-0000-000000000011',
      true,
      clock_timestamp(),
      clock_timestamp() + interval '10 minutes',
      clock_timestamp() + interval '90 seconds'
    )$$,
  '23514',
  null,
  'a lease heartbeat outside its validity window is rejected by access_leases_heartbeat_range'
);

update public.runtime_config
set value = to_jsonb('price_pro_test'::text)
where key = 'stripe_paid_price_id';

-- Checkout is a persisted one-active-attempt state machine. All retries get
-- the same server-generated Stripe idempotency key and an open session is
-- returned without creating another provider object.
create temporary table checkout_initial on commit drop as
select * from public.begin_billing_checkout_attempt(
  '10000000-0000-0000-0000-000000000012',
  'price_pro_test'
);

select is(
  (select outcome from checkout_initial),
  'create_or_reconcile',
  'first Checkout call reserves a provider attempt'
);
select alike(
  (select server_idempotency_key from checkout_initial),
  'gimpshop-checkout-%',
  'Checkout idempotency is generated from the persisted attempt'
);

create temporary table checkout_retry on commit drop as
select * from public.begin_billing_checkout_attempt(
  '10000000-0000-0000-0000-000000000012',
  'price_pro_test'
);

select is(
  (select attempt_id from checkout_retry),
  (select attempt_id from checkout_initial),
  'concurrent or retried Checkout calls share one active attempt'
);

select is(
  public.record_billing_checkout_open(
    '10000000-0000-0000-0000-000000000012',
    (select attempt_id from checkout_initial),
    'cus_test_12',
    'cs_test_12',
    'https://checkout.stripe.com/c/pay/cs_test_12',
    clock_timestamp() + interval '50 minutes'
  ),
  'open',
  'provider Checkout state is projected onto the reserved attempt'
);

create temporary table checkout_reuse on commit drop as
select * from public.begin_billing_checkout_attempt(
  '10000000-0000-0000-0000-000000000012',
  'price_pro_test'
);

select is(
  (select outcome from checkout_reuse),
  'reuse_open',
  'an open Checkout session is reused'
);
select is(
  (select checkout_url from checkout_reuse),
  'https://checkout.stripe.com/c/pay/cs_test_12',
  'the reusable URL stays service-only in the attempt projection'
);

select throws_ok(
  $$select * from public.begin_billing_checkout_attempt(
    '10000000-0000-0000-0000-000000000010',
    'price_environment_drift'
  )$$,
  'P0001',
  'billing_price_mismatch',
  'Checkout fails before Stripe when environment and runtime Price IDs differ'
);

update public.runtime_config
set value = to_jsonb(2)
where key = 'checkout_rate_limit_per_minute';

select throws_ok(
  $$select * from public.begin_billing_checkout_attempt(
    '10000000-0000-0000-0000-000000000012',
    'price_pro_test'
  )$$,
  'P0001',
  'rate_limit_exceeded',
  'Checkout throttling is enforced atomically in PostgreSQL'
);

update public.runtime_config
set value = to_jsonb(2)
where key = 'portal_rate_limit_per_minute';
select public.control_plane_enforce_rate_limit_for(
  '10000000-0000-0000-0000-000000000012',
  'portal'
);
select public.control_plane_enforce_rate_limit_for(
  '10000000-0000-0000-0000-000000000012',
  'portal'
);
select throws_ok(
  $$select public.control_plane_enforce_rate_limit_for(
    '10000000-0000-0000-0000-000000000012',
    'portal'
  )$$,
  'P0001',
  'rate_limit_exceeded',
  'billing portal throttling is enforced atomically in PostgreSQL'
);

-- Ten distinct free users fill the global capacity. Advisory locking makes the
-- same invariant hold under concurrent requests; this transaction proves the
-- observable count and denial contract.
do $$
declare
  v_user_number integer;
  v_user_id uuid;
  v_result record;
begin
  for v_user_number in 1..10 loop
    v_user_id := ('10000000-0000-0000-0000-' || lpad(v_user_number::text, 12, '0'))::uuid;
    perform set_config('request.jwt.claim.sub', v_user_id::text, true);
    select * into v_result from public.claim_access_lease(null);
    if not v_result.granted or not v_result.seat_consuming then
      raise exception 'Expected free claim % to consume a seat', v_user_number;
    end if;
  end loop;
end;
$$;

select is(
  (select count(*) from public.access_leases where seat_consuming and released_at is null),
  10::bigint,
  'exactly ten free users consume capacity'
);

select set_config('request.jwt.claim.sub', '10000000-0000-0000-0000-000000000011', true);
select is(
  (select granted from public.claim_access_lease(null)),
  false,
  'the eleventh free user is denied'
);
select is(
  (select reason from public.claim_access_lease(null)),
  'capacity_reached',
  'capacity denial has a stable machine-readable reason'
);

insert into public.subscriptions (
  user_id,
  status,
  price_id,
  current_period_start,
  current_period_end
) values (
  '10000000-0000-0000-0000-000000000011',
  'active',
  'price_pro_test',
  clock_timestamp() - interval '1 day',
  clock_timestamp() + interval '30 days'
);

select is(
  (select granted from public.claim_access_lease(null)),
  true,
  'an entitled paid user bypasses full free capacity'
);
select is(
  (select seat_consuming from public.get_access_state()),
  false,
  'a paid lease does not consume a free seat'
);
select is(
  (select count(*) from public.access_leases where seat_consuming and released_at is null),
  10::bigint,
  'paid access leaves free capacity unchanged'
);

-- A paid user can also renew through heartbeat while every free seat is taken.
-- The paid path reads entitlement before any lock and never touches the
-- free-capacity advisory lock, so this must succeed without disturbing the ten
-- occupied seats. (True cross-session non-blocking is proven by the CI
-- concurrent-capacity harness; pgTAP runs in a single session.)
select set_config('request.jwt.claim.sub', '10000000-0000-0000-0000-000000000011', true);
create temporary table paid_heartbeat on commit drop as
select * from public.heartbeat_access_lease(
  (select lease_token from public.access_leases where user_id = '10000000-0000-0000-0000-000000000011')
);

select is(
  (select granted from paid_heartbeat),
  true,
  'a paid user heartbeats successfully while all ten free seats are occupied'
);
select is(
  (select seat_consuming from paid_heartbeat),
  false,
  'the paid heartbeat renews without consuming a free seat'
);
select is(
  (select reason from paid_heartbeat),
  'paid_access',
  'the paid heartbeat reports paid entitlement'
);
select is(
  (select count(*) from public.access_leases where seat_consuming and released_at is null),
  10::bigint,
  'a paid heartbeat at full free capacity leaves the ten seats untouched'
);

insert into public.subscriptions (
  user_id,
  status,
  price_id,
  current_period_start,
  current_period_end
) values (
  '10000000-0000-0000-0000-000000000012',
  'active',
  'price_not_entitled',
  clock_timestamp() - interval '1 day',
  clock_timestamp() + interval '30 days'
);

select set_config('request.jwt.claim.sub', '10000000-0000-0000-0000-000000000012', true);
select is(
  (select granted from public.claim_access_lease(null)),
  false,
  'an active subscription on the wrong Price ID does not bypass capacity'
);

-- The service-only projection is idempotent and ignores older events.
select is(
  public.apply_stripe_billing_event(
    'evt_current',
    'checkout.session.completed',
    '2026-07-13T12:00:00Z',
    true,
    '10000000-0000-0000-0000-000000000012',
    'cs_test_12',
    'cus_test_12',
    'sub_test_12',
    'active',
    'price_pro_test',
    '2026-07-01T00:00:00Z',
    '2030-08-01T00:00:00Z',
    false,
    null
  ),
  'applied',
  'a new Stripe event is applied atomically'
);

select is(
  public.apply_stripe_billing_event(
    'evt_current',
    'checkout.session.completed',
    '2026-07-13T12:00:00Z',
    true,
    '10000000-0000-0000-0000-000000000012',
    'cs_test_12',
    'cus_test_12',
    'sub_test_12',
    'active',
    'price_pro_test',
    '2026-07-01T00:00:00Z',
    '2030-08-01T00:00:00Z',
    false,
    null
  ),
  'duplicate',
  'replaying a completed event is a no-op'
);

select is(
  public.apply_stripe_billing_event(
    'evt_older',
    'customer.subscription.updated',
    '2026-07-12T12:00:00Z',
    true,
    '10000000-0000-0000-0000-000000000012',
    null,
    'cus_test_12',
    'sub_test_12',
    'canceled',
    'price_pro_test',
    '2026-07-01T00:00:00Z',
    '2026-07-12T12:00:00Z',
    true,
    '2026-07-12T12:00:00Z'
  ),
  'stale',
  'an older out-of-order event cannot overwrite current billing state'
);

select is(
  (select status from public.subscriptions where user_id = '10000000-0000-0000-0000-000000000012'),
  'active',
  'stale webhook leaves subscription status unchanged'
);
select is(
  (select processing_status from public.billing_events where provider_event_id = 'evt_current'),
  'processed',
  'applied webhook is terminal in the idempotency ledger'
);
select is(
  (select state from public.billing_checkout_attempts where provider_checkout_session_id = 'cs_test_12'),
  'completed',
  'Checkout completion and subscription projection commit together'
);
select ok(
  not ((select payload from public.billing_events where provider_event_id = 'evt_current') ? 'object'),
  'webhook ledger never stores the raw Stripe object'
);
select is(
  (select payload ->> 'subscription_id' from public.billing_events where provider_event_id = 'evt_current'),
  'sub_test_12',
  'redacted webhook summary retains only reconciliation identifiers'
);
select ok(
  (select octet_length(payload::text) <= 4096 from public.billing_events where provider_event_id = 'evt_current'),
  'database bounds every stored webhook summary'
);

select is(
  public.apply_stripe_billing_event(
    'evt_conflicting_subscription',
    'customer.subscription.updated',
    '2026-07-14T12:00:00Z',
    true,
    '10000000-0000-0000-0000-000000000012',
    null,
    'cus_test_12',
    'sub_second_12',
    'active',
    'price_pro_test',
    '2026-07-01T00:00:00Z',
    '2030-08-01T00:00:00Z',
    false,
    null
  ),
  'subscription_conflict',
  'a second Stripe subscription ID is rejected instead of replacing the projection'
);
select is(
  (select provider_subscription_id from public.subscriptions where user_id = '10000000-0000-0000-0000-000000000012'),
  'sub_test_12',
  'subscription conflict leaves the authoritative provider ID unchanged'
);

insert into public.subscriptions (
  user_id,
  provider_customer_id,
  provider_subscription_id,
  status,
  price_id,
  current_period_start,
  current_period_end
) values (
  '10000000-0000-0000-0000-000000000010',
  'cus_test_10',
  'sub_terminal_10',
  'canceled',
  'price_pro_test',
  '2026-05-01T00:00:00Z',
  '2026-06-01T00:00:00Z'
);

create temporary table resubscribe_attempt on commit drop as
select * from public.begin_billing_checkout_attempt(
  '10000000-0000-0000-0000-000000000010',
  'price_pro_test'
);
select public.record_billing_checkout_open(
  '10000000-0000-0000-0000-000000000010',
  (select attempt_id from resubscribe_attempt),
  'cus_test_10',
  'cs_resubscribe_10',
  'https://checkout.stripe.com/c/pay/cs_resubscribe_10',
  clock_timestamp() + interval '50 minutes'
);

select is(
  public.apply_stripe_billing_event(
    'evt_resubscribe',
    'checkout.session.completed',
    '2026-07-14T13:00:00Z',
    true,
    '10000000-0000-0000-0000-000000000010',
    'cs_resubscribe_10',
    'cus_test_10',
    'sub_replacement_10',
    'active',
    'price_pro_test',
    '2026-07-14T13:00:00Z',
    '2030-08-14T13:00:00Z',
    false,
    null
  ),
  'applied',
  'verified Checkout may replace a terminal subscription without weakening conflict safety'
);
select is(
  (select provider_subscription_id from public.subscriptions where user_id = '10000000-0000-0000-0000-000000000010'),
  'sub_replacement_10',
  'terminal resubscription records the new provider ID'
);

select is(
  (select granted from public.claim_access_lease(null)),
  true,
  'newly synchronized paid user can claim access at full capacity'
);
select is(
  (select count(*) from public.access_leases where seat_consuming and released_at is null),
  10::bigint,
  'synchronized paid user still does not consume free capacity'
);

-- Heartbeat and release require both the authenticated owner and the token.
select set_config('request.jwt.claim.sub', '10000000-0000-0000-0000-000000000001', true);
create temporary table first_user_lease on commit drop as
select * from public.claim_access_lease(null);

select is(
  (select reason from first_user_lease),
  'lease_renewed',
  'claiming an existing free lease renews it without double counting'
);
select is(
  (select granted from public.heartbeat_access_lease((select lease_token from first_user_lease))),
  true,
  'valid owner heartbeat extends the lease'
);
select is(
  public.release_access_lease((select lease_token from first_user_lease)),
  true,
  'valid owner can release its lease'
);
select is(
  (select count(*) from public.access_leases where seat_consuming and released_at is null),
  9::bigint,
  'release immediately returns a free seat'
);

-- Account deletion persists a service-only tombstone, requires provider
-- cleanup first, then allows Auth deletion. Final Stripe events converge on
-- the tombstone without recreating a subscription row.
create temporary table deletion_begin on commit drop as
select * from public.begin_account_deletion(
  '10000000-0000-0000-0000-000000000012'
);

select is(
  (select state from deletion_begin),
  'requested',
  'account deletion starts with a durable provider-cleanup request'
);
select throws_ok(
  format(
    'select public.mark_account_deletion_auth_deleting(%L)',
    (select deletion_request_id from deletion_begin)
  ),
  'P0001',
  'provider_cleanup_required',
  'Auth deletion cannot start before provider cleanup is recorded'
);
select is(
  public.mark_account_deletion_provider_cleaned(
    (select deletion_request_id from deletion_begin)
  ),
  'provider_cleaned',
  'provider cleanup is an idempotent durable transition'
);
select is(
  public.mark_account_deletion_auth_deleting(
    (select deletion_request_id from deletion_begin)
  ),
  'auth_deleting',
  'Auth deletion starts only after provider cleanup'
);

delete from auth.users
where id = '10000000-0000-0000-0000-000000000012';

select is(
  public.complete_account_deletion(
    (select deletion_request_id from deletion_begin)
  ),
  'completed',
  'deletion tombstone is finalized after Auth deletion'
);
select ok(
  exists (
    select 1
    from public.account_deletion_requests
    where user_id = '10000000-0000-0000-0000-000000000012'
      and state = 'completed'
  ),
  'deletion tombstone survives the auth.users cascade'
);
select ok(
  not exists (
    select 1
    from public.subscriptions
    where user_id = '10000000-0000-0000-0000-000000000012'
  ),
  'Auth deletion cascades the live subscription projection'
);
select is(
  public.apply_stripe_billing_event(
    'evt_after_account_deletion',
    'customer.subscription.deleted',
    '2026-07-15T12:00:00Z',
    true,
    '10000000-0000-0000-0000-000000000012',
    null,
    'cus_test_12',
    'sub_test_12',
    'canceled',
    'price_pro_test',
    '2026-07-01T00:00:00Z',
    '2026-07-15T12:00:00Z',
    false,
    '2026-07-15T12:00:00Z'
  ),
  'ignored_deleted_user',
  'final provider events acknowledge the deletion tombstone without resurrection'
);

-- Cleanup keeps active rows and removes only rows past configured retention.
update public.access_leases
set
  claimed_at = clock_timestamp() - interval '3 days',
  heartbeat_at = clock_timestamp() - interval '2 days',
  expires_at = clock_timestamp() - interval '2 days',
  released_at = clock_timestamp() - interval '2 days'
where user_id = '10000000-0000-0000-0000-000000000002';

insert into public.account_deletion_requests (user_id, state, last_error_stage, last_error_code)
values
  ('10000000-0000-0000-0000-0000000000a1', 'auth_deleting', 'finalization', 'project_files_cleanup_failed'),
  ('10000000-0000-0000-0000-0000000000a2', 'auth_deleting', 'finalization', 'tombstone_finalization_failed');

create temporary table cleanup_result on commit drop as
select * from public.cleanup_control_plane_data();
select is(
  (select state from public.account_deletion_requests where user_id = '10000000-0000-0000-0000-0000000000a1'),
  'auth_deleting',
  'daily cleanup leaves a deletion open while its file removal is unfinished'
);
select is(
  (select state from public.account_deletion_requests where user_id = '10000000-0000-0000-0000-0000000000a2'),
  'completed',
  'daily cleanup finalizes any other deletion whose Auth user is gone'
);

select is(
  (select leases_deleted from cleanup_result),
  1,
  'daily cleanup removes leases beyond retention'
);
select ok(
  exists (
    select 1 from public.access_leases
    where user_id = '10000000-0000-0000-0000-000000000003'
      and released_at is null
  ),
  'cleanup preserves active leases'
);

update public.runtime_config
set value = to_jsonb(2)
where key = 'claim_rate_limit_per_minute';

select throws_ok(
  'select * from public.claim_access_lease(null)',
  'P0001',
  'rate_limit_exceeded',
  'database-enforced claim throttling cannot be bypassed through the RPC'
);

select * from finish();
rollback;
