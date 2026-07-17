-- Production billing and account-lifecycle hardening.
--
-- This migration keeps every cross-provider workflow fail-closed:
--   * Checkout attempts are serialized per user and own their Stripe
--     idempotency key.
--   * Billing endpoints are throttled in PostgreSQL, not only at the edge.
--   * Webhook storage is a bounded, redacted projection.
--   * Account deletion records survive auth.users deletion so final Stripe
--     events can be acknowledged without resurrecting application state.

-- ---------------------------------------------------------------------------
-- Runtime controls and shared rate limiting
-- ---------------------------------------------------------------------------

insert into public.runtime_config (key, value, description, is_public)
values
  ('checkout_rate_limit_per_minute', to_jsonb(6), 'Per-account Checkout request limit per minute.', false),
  ('portal_rate_limit_per_minute', to_jsonb(6), 'Per-account billing portal request limit per minute.', false),
  ('account_delete_rate_limit_per_minute', to_jsonb(3), 'Per-account deletion request limit per minute.', false),
  ('checkout_attempt_ttl_minutes', to_jsonb(60), 'Lifetime of a reusable open Stripe Checkout attempt.', false),
  ('checkout_attempt_retention_days', to_jsonb(30), 'Terminal Checkout attempt retention.', false),
  ('billing_event_unresolved_retention_days', to_jsonb(30), 'Failed or abandoned webhook ledger retention.', false),
  ('account_deletion_tombstone_retention_days', to_jsonb(400), 'Completed account-deletion tombstone retention.', false)
on conflict (key) do nothing;

alter table public.rate_limit_buckets
  drop constraint rate_limit_buckets_action_valid;

alter table public.rate_limit_buckets
  add constraint rate_limit_buckets_action_valid check (
    action in ('claim', 'heartbeat', 'release', 'checkout', 'portal', 'account_delete')
  );

create or replace function public.control_plane_enforce_rate_limit_for(
  p_user_id uuid,
  p_action text
)
returns void
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_limit integer;
  v_count integer;
begin
  if p_user_id is null then
    raise exception using errcode = '42501', message = 'Authentication is required.';
  end if;

  if p_action not in ('claim', 'heartbeat', 'release', 'checkout', 'portal', 'account_delete') then
    raise exception using errcode = '22023', message = 'Unknown control-plane rate-limit action.';
  end if;

  v_limit := case p_action
    when 'claim' then public.control_plane_config_int('claim_rate_limit_per_minute', 12, 2, 120)
    when 'heartbeat' then public.control_plane_config_int('heartbeat_rate_limit_per_minute', 12, 2, 120)
    when 'release' then public.control_plane_config_int('release_rate_limit_per_minute', 12, 2, 120)
    when 'checkout' then public.control_plane_config_int('checkout_rate_limit_per_minute', 6, 1, 60)
    when 'portal' then public.control_plane_config_int('portal_rate_limit_per_minute', 6, 1, 60)
    else public.control_plane_config_int('account_delete_rate_limit_per_minute', 3, 1, 12)
  end;

  insert into public.rate_limit_buckets as bucket (
    user_id, action, window_started_at, request_count, updated_at
  ) values (
    p_user_id, p_action, v_now, 1, v_now
  )
  on conflict (user_id, action) do update
  set
    window_started_at = case
      when bucket.window_started_at <= v_now - interval '1 minute' then v_now
      else bucket.window_started_at
    end,
    request_count = case
      when bucket.window_started_at <= v_now - interval '1 minute' then 1
      else bucket.request_count + 1
    end,
    updated_at = v_now
  returning bucket.request_count into v_count;

  if v_count > v_limit then
    raise exception using
      errcode = 'P0001',
      message = 'rate_limit_exceeded',
      hint = 'Wait until the current one-minute window resets.';
  end if;
end;
$$;

create or replace function public.control_plane_enforce_rate_limit(p_action text)
returns void
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
begin
  perform public.control_plane_enforce_rate_limit_for(auth.uid(), p_action);
end;
$$;

-- ---------------------------------------------------------------------------
-- Persisted Stripe Checkout state machine
-- ---------------------------------------------------------------------------

create table public.billing_checkout_attempts (
  id uuid primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  provider text not null default 'stripe',
  price_id text not null,
  state text not null default 'creating',
  server_idempotency_key text not null unique,
  provider_customer_id text,
  provider_checkout_session_id text,
  checkout_url text,
  expires_at timestamptz not null,
  completed_at timestamptz,
  failure_code text,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  constraint billing_checkout_attempts_provider_present check (char_length(btrim(provider)) between 1 and 32),
  constraint billing_checkout_attempts_price_present check (char_length(btrim(price_id)) between 1 and 255),
  constraint billing_checkout_attempts_state_valid check (
    state in ('creating', 'open', 'completed', 'expired', 'canceled', 'failed')
  ),
  constraint billing_checkout_attempts_key_present check (
    char_length(server_idempotency_key) between 16 and 255
  ),
  constraint billing_checkout_attempts_customer_id_bounded check (
    provider_customer_id is null
    or char_length(provider_customer_id) between 1 and 255
  ),
  constraint billing_checkout_attempts_session_id_bounded check (
    provider_checkout_session_id is null
    or char_length(provider_checkout_session_id) between 1 and 255
  ),
  constraint billing_checkout_attempts_url_valid check (
    checkout_url is null
    or (char_length(checkout_url) <= 4096 and checkout_url ~ '^https://')
  ),
  constraint billing_checkout_attempts_failure_code_valid check (
    failure_code is null or failure_code ~ '^[a-z][a-z0-9_]{1,79}$'
  ),
  constraint billing_checkout_attempts_expiry_valid check (expires_at > created_at),
  constraint billing_checkout_attempts_session_unique unique (provider, provider_checkout_session_id)
);

comment on table public.billing_checkout_attempts is
  'Service-only Checkout state. One active attempt per user owns a server-generated Stripe idempotency key.';

create unique index billing_checkout_attempts_one_active_user_idx
  on public.billing_checkout_attempts (user_id)
  where state in ('creating', 'open');
create index billing_checkout_attempts_retention_idx
  on public.billing_checkout_attempts (state, updated_at);

create trigger billing_checkout_attempts_set_updated_at
before update on public.billing_checkout_attempts
for each row execute function public.control_plane_set_updated_at();

-- The tombstone table is created before the Checkout RPC so a user who has
-- started deletion can never reserve a new provider workflow.
create table public.account_deletion_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique,
  provider text not null default 'stripe',
  provider_customer_id text,
  provider_subscription_id text,
  provider_checkout_session_ids text[] not null default '{}'::text[],
  state text not null default 'requested',
  attempts integer not null default 1,
  last_error_stage text,
  last_error_code text,
  requested_at timestamptz not null default clock_timestamp(),
  provider_cleanup_completed_at timestamptz,
  auth_deletion_started_at timestamptz,
  auth_deleted_at timestamptz,
  completed_at timestamptz,
  updated_at timestamptz not null default clock_timestamp(),
  constraint account_deletion_provider_present check (char_length(btrim(provider)) between 1 and 32),
  constraint account_deletion_state_valid check (
    state in ('requested', 'provider_cleaned', 'auth_deleting', 'completed')
  ),
  constraint account_deletion_attempts_positive check (attempts > 0),
  constraint account_deletion_customer_id_bounded check (
    provider_customer_id is null
    or char_length(provider_customer_id) between 1 and 255
  ),
  constraint account_deletion_subscription_id_bounded check (
    provider_subscription_id is null
    or char_length(provider_subscription_id) between 1 and 255
  ),
  constraint account_deletion_checkout_sessions_bounded check (
    cardinality(provider_checkout_session_ids) <= 100
    and array_position(provider_checkout_session_ids, null) is null
  ),
  constraint account_deletion_error_stage_valid check (
    last_error_stage is null or last_error_stage in ('billing_provider', 'auth_provider', 'finalization')
  ),
  constraint account_deletion_error_code_valid check (
    last_error_code is null or last_error_code ~ '^[a-z][a-z0-9_]{1,79}$'
  ),
  constraint account_deletion_customer_unique unique (provider, provider_customer_id),
  constraint account_deletion_subscription_unique unique (provider, provider_subscription_id)
);

comment on table public.account_deletion_requests is
  'Service-only deletion request and retained tombstone. No email, document, pixel, or raw provider payload is stored.';

create index account_deletion_retention_idx
  on public.account_deletion_requests (state, completed_at);

create trigger account_deletion_requests_set_updated_at
before update on public.account_deletion_requests
for each row execute function public.control_plane_set_updated_at();

create or replace function public.begin_billing_checkout_attempt(
  p_user_id uuid,
  p_price_id text
)
returns table (
  attempt_id uuid,
  outcome text,
  server_idempotency_key text,
  provider_checkout_session_id text,
  checkout_url text,
  expires_at timestamptz
)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_runtime_price_id text;
  v_ttl_minutes integer;
  v_attempt public.billing_checkout_attempts%rowtype;
  v_attempt_id uuid;
begin
  if p_user_id is null or not exists (
    select 1 from auth.users as app_user where app_user.id = p_user_id
  ) then
    raise exception using errcode = '42501', message = 'Authentication is required.';
  end if;

  perform public.control_plane_enforce_rate_limit_for(p_user_id, 'checkout');

  v_runtime_price_id := public.control_plane_config_text('stripe_paid_price_id');
  if v_runtime_price_id is null or p_price_id is distinct from v_runtime_price_id then
    raise exception using errcode = 'P0001', message = 'billing_price_mismatch';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('gimpshop.billing.checkout:' || p_user_id::text, 0)
  );

  if exists (
    select 1
    from public.account_deletion_requests as deletion
    where deletion.user_id = p_user_id
  ) then
    raise exception using errcode = 'P0001', message = 'account_deletion_in_progress';
  end if;

  if exists (
    select 1
    from public.subscriptions as subscription
    where subscription.user_id = p_user_id
      and subscription.provider = 'stripe'
      and subscription.provider_subscription_id is not null
      and subscription.status not in ('canceled', 'incomplete_expired')
  ) then
    raise exception using errcode = 'P0001', message = 'subscription_already_exists';
  end if;

  update public.billing_checkout_attempts as attempt
  set
    state = case when attempt.state = 'open' then 'expired' else 'failed' end,
    failure_code = case when attempt.state = 'open' then null else 'attempt_expired' end
  where attempt.user_id = p_user_id
    and attempt.state in ('creating', 'open')
    and attempt.expires_at <= v_now;

  select attempt.* into v_attempt
  from public.billing_checkout_attempts as attempt
  where attempt.user_id = p_user_id
    and attempt.state in ('creating', 'open')
  for update;

  if found then
    return query select
      v_attempt.id,
      case when v_attempt.state = 'open' then 'reuse_open'::text else 'create_or_reconcile'::text end,
      v_attempt.server_idempotency_key,
      v_attempt.provider_checkout_session_id,
      v_attempt.checkout_url,
      v_attempt.expires_at;
    return;
  end if;

  -- Stripe requires an explicitly supplied Checkout expiry to be more than 30
  -- minutes in the future. The 31-minute floor leaves transport-time margin.
  v_ttl_minutes := public.control_plane_config_int('checkout_attempt_ttl_minutes', 60, 31, 1440);
  v_attempt_id := gen_random_uuid();

  insert into public.billing_checkout_attempts (
    id,
    user_id,
    price_id,
    state,
    server_idempotency_key,
    expires_at
  ) values (
    v_attempt_id,
    p_user_id,
    p_price_id,
    'creating',
    'gimpshop-checkout-' || v_attempt_id::text,
    v_now + make_interval(mins => v_ttl_minutes)
  )
  returning * into v_attempt;

  return query select
    v_attempt.id,
    'create_or_reconcile'::text,
    v_attempt.server_idempotency_key,
    null::text,
    null::text,
    v_attempt.expires_at;
end;
$$;

create or replace function public.record_billing_checkout_open(
  p_user_id uuid,
  p_attempt_id uuid,
  p_provider_customer_id text,
  p_provider_checkout_session_id text,
  p_checkout_url text,
  p_expires_at timestamptz
)
returns text
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_attempt public.billing_checkout_attempts%rowtype;
begin
  if p_user_id is null
    or p_attempt_id is null
    or nullif(btrim(p_provider_customer_id), '') is null
    or nullif(btrim(p_provider_checkout_session_id), '') is null
    or nullif(btrim(p_checkout_url), '') is null
    or p_checkout_url !~ '^https://'
    or p_expires_at is null
  then
    raise exception using errcode = '22023', message = 'A complete Checkout session projection is required.';
  end if;

  select attempt.* into v_attempt
  from public.billing_checkout_attempts as attempt
  where attempt.id = p_attempt_id
    and attempt.user_id = p_user_id
  for update;

  if not found then
    raise exception using errcode = 'P0001', message = 'checkout_attempt_not_found';
  end if;

  if v_attempt.provider_checkout_session_id is not null
    and v_attempt.provider_checkout_session_id <> p_provider_checkout_session_id
  then
    raise exception using errcode = 'P0001', message = 'checkout_attempt_conflict';
  end if;

  if v_attempt.state = 'completed' then
    return 'completed';
  end if;

  if v_attempt.state not in ('creating', 'open') then
    raise exception using errcode = 'P0001', message = 'checkout_attempt_not_active';
  end if;

  update public.billing_checkout_attempts as attempt
  set
    state = 'open',
    provider_customer_id = p_provider_customer_id,
    provider_checkout_session_id = p_provider_checkout_session_id,
    checkout_url = left(p_checkout_url, 4096),
    expires_at = p_expires_at,
    failure_code = null
  where attempt.id = p_attempt_id;

  return 'open';
end;
$$;

create or replace function public.expire_billing_checkout_attempt(
  p_user_id uuid,
  p_attempt_id uuid,
  p_provider_checkout_session_id text
)
returns text
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_state text;
begin
  update public.billing_checkout_attempts as attempt
  set state = 'expired', failure_code = null
  where attempt.id = p_attempt_id
    and attempt.user_id = p_user_id
    and attempt.provider_checkout_session_id = p_provider_checkout_session_id
    and attempt.state in ('creating', 'open', 'expired')
  returning attempt.state into v_state;

  if not found then
    raise exception using errcode = 'P0001', message = 'checkout_attempt_not_active';
  end if;
  return v_state;
end;
$$;

-- ---------------------------------------------------------------------------
-- Durable provider-first account deletion
-- ---------------------------------------------------------------------------

create or replace function public.begin_account_deletion(p_user_id uuid)
returns table (
  deletion_request_id uuid,
  state text,
  provider_customer_id text,
  provider_subscription_id text,
  provider_checkout_session_ids text[]
)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_subscription public.subscriptions%rowtype;
  v_request public.account_deletion_requests%rowtype;
  v_sessions text[];
  v_now timestamptz := clock_timestamp();
begin
  if p_user_id is null or not exists (
    select 1 from auth.users as app_user where app_user.id = p_user_id
  ) then
    raise exception using errcode = '42501', message = 'Authentication is required.';
  end if;

  perform public.control_plane_enforce_rate_limit_for(p_user_id, 'account_delete');
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('gimpshop.account.delete:' || p_user_id::text, 0)
  );

  select subscription.* into v_subscription
  from public.subscriptions as subscription
  where subscription.user_id = p_user_id
    and subscription.provider = 'stripe'
  for update;

  select coalesce(array_agg(attempt.provider_checkout_session_id order by attempt.created_at), '{}'::text[])
  into v_sessions
  from public.billing_checkout_attempts as attempt
  where attempt.user_id = p_user_id
    and attempt.provider_checkout_session_id is not null
    and attempt.state in ('creating', 'open');

  insert into public.account_deletion_requests as deletion (
    user_id,
    provider,
    provider_customer_id,
    provider_subscription_id,
    provider_checkout_session_ids
  ) values (
    p_user_id,
    'stripe',
    v_subscription.provider_customer_id,
    v_subscription.provider_subscription_id,
    v_sessions
  )
  on conflict (user_id) do update
  set
    provider_customer_id = coalesce(deletion.provider_customer_id, excluded.provider_customer_id),
    provider_subscription_id = coalesce(deletion.provider_subscription_id, excluded.provider_subscription_id),
    provider_checkout_session_ids = (
      select coalesce(array_agg(distinct session_id), '{}'::text[])
      from unnest(deletion.provider_checkout_session_ids || excluded.provider_checkout_session_ids) as sessions(session_id)
    ),
    attempts = deletion.attempts + 1,
    last_error_stage = null,
    last_error_code = null
  returning deletion.* into v_request;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('gimpshop.control_plane.free_capacity', 0)
  );

  update public.access_leases as lease
  set
    released_at = coalesce(lease.released_at, v_now),
    expires_at = greatest(lease.claimed_at + interval '1 millisecond', v_now)
  where lease.user_id = p_user_id;

  update public.billing_checkout_attempts as attempt
  set state = 'canceled', failure_code = null
  where attempt.user_id = p_user_id
    and attempt.state in ('creating', 'open');

  return query select
    v_request.id,
    v_request.state,
    v_request.provider_customer_id,
    v_request.provider_subscription_id,
    v_request.provider_checkout_session_ids;
end;
$$;

create or replace function public.mark_account_deletion_provider_cleaned(p_deletion_request_id uuid)
returns text
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_state text;
begin
  update public.account_deletion_requests as deletion
  set
    state = case when deletion.state = 'requested' then 'provider_cleaned' else deletion.state end,
    provider_cleanup_completed_at = coalesce(deletion.provider_cleanup_completed_at, clock_timestamp()),
    last_error_stage = null,
    last_error_code = null
  where deletion.id = p_deletion_request_id
  returning deletion.state into v_state;

  if not found then
    raise exception using errcode = 'P0001', message = 'account_deletion_not_found';
  end if;
  return v_state;
end;
$$;

create or replace function public.mark_account_deletion_auth_deleting(p_deletion_request_id uuid)
returns text
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_state text;
begin
  update public.account_deletion_requests as deletion
  set
    state = case when deletion.state = 'provider_cleaned' then 'auth_deleting' else deletion.state end,
    auth_deletion_started_at = coalesce(deletion.auth_deletion_started_at, clock_timestamp()),
    last_error_stage = null,
    last_error_code = null
  where deletion.id = p_deletion_request_id
    and deletion.state in ('provider_cleaned', 'auth_deleting', 'completed')
  returning deletion.state into v_state;

  if not found then
    raise exception using errcode = 'P0001', message = 'provider_cleanup_required';
  end if;
  return v_state;
end;
$$;

create or replace function public.complete_account_deletion(p_deletion_request_id uuid)
returns text
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_state text;
begin
  update public.account_deletion_requests as deletion
  set
    state = 'completed',
    auth_deleted_at = coalesce(deletion.auth_deleted_at, clock_timestamp()),
    completed_at = coalesce(deletion.completed_at, clock_timestamp()),
    last_error_stage = null,
    last_error_code = null
  where deletion.id = p_deletion_request_id
    and deletion.state in ('auth_deleting', 'completed')
  returning deletion.state into v_state;

  if not found then
    raise exception using errcode = 'P0001', message = 'auth_deletion_not_started';
  end if;
  return v_state;
end;
$$;

create or replace function public.record_account_deletion_failure(
  p_deletion_request_id uuid,
  p_stage text,
  p_error_code text
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if p_stage not in ('billing_provider', 'auth_provider', 'finalization')
    or p_error_code !~ '^[a-z][a-z0-9_]{1,79}$'
  then
    raise exception using errcode = '22023', message = 'A safe deletion failure code is required.';
  end if;

  update public.account_deletion_requests as deletion
  set last_error_stage = p_stage, last_error_code = p_error_code
  where deletion.id = p_deletion_request_id;

  if not found then
    raise exception using errcode = 'P0001', message = 'account_deletion_not_found';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Redacted, conflict-safe Stripe projection
-- ---------------------------------------------------------------------------

-- Remove any previously stored raw provider objects before the new RPC can be
-- used. Identifiers and state required for reconciliation remain in columns.
update public.billing_events as event
set payload = jsonb_strip_nulls(jsonb_build_object(
  'event_type', event.event_type,
  'redacted_at', clock_timestamp()
));

update public.subscriptions as subscription
set provider_payload = jsonb_strip_nulls(jsonb_build_object(
  'customer_id', subscription.provider_customer_id,
  'subscription_id', subscription.provider_subscription_id,
  'status', subscription.status,
  'price_id', subscription.price_id
));

alter table public.billing_events
  add constraint billing_events_payload_bounded check (octet_length(payload::text) <= 4096);
alter table public.subscriptions
  add constraint subscriptions_payload_bounded check (octet_length(provider_payload::text) <= 4096);

drop function public.apply_stripe_billing_event(
  text, text, timestamptz, boolean, jsonb, uuid, text, text, text, text,
  timestamptz, timestamptz, boolean, timestamptz
);

create function public.apply_stripe_billing_event(
  p_provider_event_id text,
  p_event_type text,
  p_event_created_at timestamptz,
  p_livemode boolean,
  p_user_id uuid,
  p_provider_checkout_session_id text,
  p_provider_customer_id text,
  p_provider_subscription_id text,
  p_status text,
  p_price_id text,
  p_current_period_start timestamptz,
  p_current_period_end timestamptz,
  p_cancel_at_period_end boolean,
  p_canceled_at timestamptz
)
returns text
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_event public.billing_events%rowtype;
  v_subscription public.subscriptions%rowtype;
  v_matches uuid[];
  v_match_count integer;
  v_safe_payload jsonb;
  v_deletion public.account_deletion_requests%rowtype;
begin
  if nullif(btrim(p_provider_event_id), '') is null
    or nullif(btrim(p_event_type), '') is null
    or p_event_created_at is null
  then
    raise exception using errcode = '22023', message = 'Stripe event id, type, and created timestamp are required.';
  end if;

  v_safe_payload := jsonb_strip_nulls(jsonb_build_object(
    'event_type', left(p_event_type, 255),
    'checkout_session_id', left(p_provider_checkout_session_id, 255),
    'customer_id', left(p_provider_customer_id, 255),
    'subscription_id', left(p_provider_subscription_id, 255),
    'status', left(p_status, 64),
    'price_id', left(p_price_id, 255)
  ));

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('stripe:' || p_provider_event_id, 0)
  );

  insert into public.billing_events (
    provider,
    provider_event_id,
    event_type,
    provider_event_created_at,
    livemode,
    payload,
    processing_status,
    attempts,
    last_attempt_at
  ) values (
    'stripe',
    p_provider_event_id,
    p_event_type,
    p_event_created_at,
    coalesce(p_livemode, false),
    v_safe_payload,
    'processing',
    1,
    v_now
  )
  on conflict (provider, provider_event_id) do nothing;

  select event.* into v_event
  from public.billing_events as event
  where event.provider = 'stripe'
    and event.provider_event_id = p_provider_event_id
  for update;

  if v_event.processing_status in ('processed', 'ignored') then
    return 'duplicate';
  end if;

  if v_event.last_attempt_at is distinct from v_now then
    update public.billing_events as event
    set
      attempts = event.attempts + 1,
      processing_status = 'processing',
      last_attempt_at = v_now,
      last_error = null,
      payload = v_safe_payload
    where event.id = v_event.id;
  end if;

  if p_event_type not in (
    'checkout.session.completed',
    'customer.subscription.created',
    'customer.subscription.updated',
    'customer.subscription.deleted'
  ) then
    update public.billing_events as event
    set processing_status = 'ignored', processed_at = v_now, last_error = 'Unsupported event type.'
    where event.id = v_event.id;
    return 'ignored_unsupported';
  end if;

  select deletion.* into v_deletion
  from public.account_deletion_requests as deletion
  where (p_user_id is not null and deletion.user_id = p_user_id)
    or (p_provider_customer_id is not null and deletion.provider_customer_id = p_provider_customer_id)
    or (p_provider_subscription_id is not null and deletion.provider_subscription_id = p_provider_subscription_id)
  order by deletion.requested_at desc
  limit 1;

  if found then
    update public.billing_events as event
    set processing_status = 'ignored', processed_at = v_now, last_error = 'Account deletion owns this provider identity.'
    where event.id = v_event.id;
    return 'ignored_deleted_user';
  end if;

  if p_user_id is null or not exists (
    select 1 from auth.users as app_user where app_user.id = p_user_id
  ) then
    update public.billing_events as event
    set processing_status = 'ignored', processed_at = v_now, last_error = 'No application user id was supplied.'
    where event.id = v_event.id;
    return 'ignored_missing_user';
  end if;

  if p_status is null or p_status not in (
    'incomplete', 'incomplete_expired', 'trialing', 'active',
    'past_due', 'canceled', 'unpaid', 'paused'
  ) then
    update public.billing_events as event
    set processing_status = 'failed', processed_at = v_now, last_error = 'Unsupported subscription status.'
    where event.id = v_event.id;
    return 'invalid_status';
  end if;

  if p_provider_checkout_session_id is not null and exists (
    select 1
    from public.billing_checkout_attempts as attempt
    where attempt.provider = 'stripe'
      and attempt.provider_checkout_session_id = p_provider_checkout_session_id
      and attempt.user_id <> p_user_id
  ) then
    update public.billing_events as event
    set processing_status = 'failed', processed_at = v_now,
        last_error = 'Checkout session belongs to a different application user.'
    where event.id = v_event.id;
    return 'checkout_identity_conflict';
  end if;

  select array_agg(distinct subscription.id)
  into v_matches
  from public.subscriptions as subscription
  where subscription.user_id = p_user_id
    or (
      p_provider_customer_id is not null
      and subscription.provider = 'stripe'
      and subscription.provider_customer_id = p_provider_customer_id
    )
    or (
      p_provider_subscription_id is not null
      and subscription.provider = 'stripe'
      and subscription.provider_subscription_id = p_provider_subscription_id
    );

  v_match_count := coalesce(cardinality(v_matches), 0);
  if v_match_count > 1 then
    update public.billing_events as event
    set processing_status = 'failed', processed_at = v_now,
        last_error = 'User, customer, and subscription identifiers resolve to different accounts.'
    where event.id = v_event.id;
    return 'identity_conflict';
  end if;

  if v_match_count = 1 then
    select subscription.* into v_subscription
    from public.subscriptions as subscription
    where subscription.id = v_matches[1]
    for update;

    if v_subscription.user_id <> p_user_id
      or (
        v_subscription.provider_customer_id is not null
        and p_provider_customer_id is not null
        and v_subscription.provider_customer_id <> p_provider_customer_id
      )
    then
      update public.billing_events as event
      set processing_status = 'failed', processed_at = v_now,
          last_error = 'Stripe identifiers are already owned by a different application user.'
      where event.id = v_event.id;
      return 'identity_conflict';
    end if;

    if v_subscription.provider_event_created_at is not null
      and v_subscription.provider_event_created_at > p_event_created_at
    then
      update public.billing_events as event
      set processing_status = 'ignored', processed_at = v_now,
          last_error = 'A newer subscription event has already been applied.'
      where event.id = v_event.id;
      return 'stale';
    end if;

    if v_subscription.provider_subscription_id is not null
      and p_provider_subscription_id is not null
      and v_subscription.provider_subscription_id <> p_provider_subscription_id
    then
      -- A terminal subscription may be replaced only by a verified Checkout
      -- completion tied to this user's persisted active attempt. Subscription
      -- create/update events without that proof must retry after Checkout.
      if not (
        v_subscription.status in ('canceled', 'incomplete_expired')
        and p_event_type = 'checkout.session.completed'
        and p_provider_checkout_session_id is not null
        and exists (
          select 1
          from public.billing_checkout_attempts as attempt
          where attempt.user_id = p_user_id
            and attempt.provider = 'stripe'
            and attempt.provider_checkout_session_id = p_provider_checkout_session_id
            and attempt.state in ('creating', 'open')
        )
      ) then
        update public.billing_events as event
        set processing_status = 'failed', processed_at = v_now,
            last_error = 'A different Stripe subscription is already projected for this user.'
        where event.id = v_event.id;
        return 'subscription_conflict';
      end if;
    end if;

    update public.subscriptions as subscription
    set
      provider = 'stripe',
      provider_customer_id = coalesce(p_provider_customer_id, subscription.provider_customer_id),
      provider_subscription_id = coalesce(p_provider_subscription_id, subscription.provider_subscription_id),
      provider_event_id = p_provider_event_id,
      provider_event_created_at = p_event_created_at,
      status = p_status,
      price_id = p_price_id,
      current_period_start = p_current_period_start,
      current_period_end = p_current_period_end,
      cancel_at_period_end = coalesce(p_cancel_at_period_end, false),
      canceled_at = p_canceled_at,
      provider_payload = v_safe_payload
    where subscription.id = v_subscription.id;
  else
    insert into public.subscriptions (
      user_id,
      provider,
      provider_customer_id,
      provider_subscription_id,
      provider_event_id,
      provider_event_created_at,
      status,
      price_id,
      current_period_start,
      current_period_end,
      cancel_at_period_end,
      canceled_at,
      provider_payload
    ) values (
      p_user_id,
      'stripe',
      p_provider_customer_id,
      p_provider_subscription_id,
      p_provider_event_id,
      p_event_created_at,
      p_status,
      p_price_id,
      p_current_period_start,
      p_current_period_end,
      coalesce(p_cancel_at_period_end, false),
      p_canceled_at,
      v_safe_payload
    );
  end if;

  if p_provider_checkout_session_id is not null then
    update public.billing_checkout_attempts as attempt
    set
      state = 'completed',
      completed_at = coalesce(attempt.completed_at, v_now),
      provider_customer_id = coalesce(attempt.provider_customer_id, p_provider_customer_id),
      failure_code = null
    where attempt.provider = 'stripe'
      and attempt.provider_checkout_session_id = p_provider_checkout_session_id
      and attempt.user_id = p_user_id;
  end if;

  update public.billing_events as event
  set processing_status = 'processed', processed_at = v_now, last_error = null
  where event.id = v_event.id;

  return 'applied';
end;
$$;

-- ---------------------------------------------------------------------------
-- Finite retention for every provider payload and workflow ledger
-- ---------------------------------------------------------------------------

create or replace function public.cleanup_control_plane_data()
returns table (
  leases_deleted integer,
  billing_events_deleted integer,
  audit_entries_deleted integer
)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_lease_hours integer;
  v_billing_days integer;
  v_unresolved_billing_days integer;
  v_audit_days integer;
  v_checkout_days integer;
  v_deletion_days integer;
  v_leases integer;
  v_events integer;
  v_audit integer;
  v_attempts integer;
  v_deletions integer;
begin
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('gimpshop.control_plane.free_capacity', 0)
  );

  v_lease_hours := public.control_plane_config_int('expired_lease_retention_hours', 24, 1, 8760);
  v_billing_days := public.control_plane_config_int('billing_event_retention_days', 400, 30, 3650);
  v_unresolved_billing_days := public.control_plane_config_int('billing_event_unresolved_retention_days', 30, 7, 365);
  v_audit_days := public.control_plane_config_int('audit_retention_days', 365, 30, 3650);
  v_checkout_days := public.control_plane_config_int('checkout_attempt_retention_days', 30, 1, 365);
  v_deletion_days := public.control_plane_config_int('account_deletion_tombstone_retention_days', 400, 30, 3650);

  update public.access_leases as lease
  set released_at = lease.expires_at
  where lease.released_at is null and lease.expires_at <= v_now;

  delete from public.access_leases as lease
  where lease.released_at is not null
    and lease.expires_at < v_now - make_interval(hours => v_lease_hours);
  get diagnostics v_leases = row_count;

  delete from public.billing_events as event
  where (
    event.processing_status in ('processed', 'ignored')
    and event.received_at < v_now - make_interval(days => v_billing_days)
  ) or (
    event.processing_status in ('received', 'processing', 'failed')
    and event.received_at < v_now - make_interval(days => v_unresolved_billing_days)
  );
  get diagnostics v_events = row_count;

  update public.billing_checkout_attempts as attempt
  set state = case when attempt.state = 'open' then 'expired' else 'failed' end,
      failure_code = case when attempt.state = 'creating' then 'attempt_expired' else attempt.failure_code end
  where attempt.state in ('creating', 'open')
    and attempt.expires_at <= v_now;

  delete from public.billing_checkout_attempts as attempt
  where attempt.state in ('completed', 'expired', 'canceled', 'failed')
    and attempt.updated_at < v_now - make_interval(days => v_checkout_days);
  get diagnostics v_attempts = row_count;

  -- If Auth deletion succeeded but the Edge Function lost its final database
  -- response, converge the durable tombstone without needing the deleted user
  -- to authenticate again.
  update public.account_deletion_requests as deletion
  set
    state = 'completed',
    auth_deleted_at = coalesce(deletion.auth_deleted_at, v_now),
    completed_at = coalesce(deletion.completed_at, v_now),
    last_error_stage = null,
    last_error_code = null
  where deletion.state = 'auth_deleting'
    and not exists (
      select 1 from auth.users as app_user where app_user.id = deletion.user_id
    );

  delete from public.account_deletion_requests as deletion
  where deletion.state = 'completed'
    and deletion.completed_at < v_now - make_interval(days => v_deletion_days);
  get diagnostics v_deletions = row_count;

  delete from public.audit_log as audit
  where audit.created_at < v_now - make_interval(days => v_audit_days);
  get diagnostics v_audit = row_count;

  insert into public.audit_log (actor_user_id, actor_role, action, target_type, target_id, metadata)
  values (
    auth.uid(),
    coalesce(auth.role(), current_user),
    'control_plane.cleanup',
    'control_plane',
    null,
    jsonb_build_object(
      'leases_deleted', v_leases,
      'billing_events_deleted', v_events,
      'checkout_attempts_deleted', v_attempts,
      'deletion_tombstones_deleted', v_deletions,
      'audit_entries_deleted', v_audit
    )
  );

  return query select v_leases, v_events, v_audit;
end;
$$;

-- ---------------------------------------------------------------------------
-- RLS and least privilege
-- ---------------------------------------------------------------------------

alter table public.billing_checkout_attempts enable row level security;
alter table public.account_deletion_requests enable row level security;

revoke all on table public.billing_checkout_attempts from public, anon, authenticated;
revoke all on table public.account_deletion_requests from public, anon, authenticated;
grant all on table public.billing_checkout_attempts to service_role;
grant all on table public.account_deletion_requests to service_role;

revoke all on function public.control_plane_enforce_rate_limit_for(uuid, text) from public, anon, authenticated;
revoke all on function public.begin_billing_checkout_attempt(uuid, text) from public, anon, authenticated;
revoke all on function public.record_billing_checkout_open(uuid, uuid, text, text, text, timestamptz) from public, anon, authenticated;
revoke all on function public.expire_billing_checkout_attempt(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.begin_account_deletion(uuid) from public, anon, authenticated;
revoke all on function public.mark_account_deletion_provider_cleaned(uuid) from public, anon, authenticated;
revoke all on function public.mark_account_deletion_auth_deleting(uuid) from public, anon, authenticated;
revoke all on function public.complete_account_deletion(uuid) from public, anon, authenticated;
revoke all on function public.record_account_deletion_failure(uuid, text, text) from public, anon, authenticated;
revoke all on function public.apply_stripe_billing_event(
  text, text, timestamptz, boolean, uuid, text, text, text, text, text,
  timestamptz, timestamptz, boolean, timestamptz
) from public, anon, authenticated;

grant execute on function public.control_plane_enforce_rate_limit_for(uuid, text) to service_role;
grant execute on function public.begin_billing_checkout_attempt(uuid, text) to service_role;
grant execute on function public.record_billing_checkout_open(uuid, uuid, text, text, text, timestamptz) to service_role;
grant execute on function public.expire_billing_checkout_attempt(uuid, uuid, text) to service_role;
grant execute on function public.begin_account_deletion(uuid) to service_role;
grant execute on function public.mark_account_deletion_provider_cleaned(uuid) to service_role;
grant execute on function public.mark_account_deletion_auth_deleting(uuid) to service_role;
grant execute on function public.complete_account_deletion(uuid) to service_role;
grant execute on function public.record_account_deletion_failure(uuid, text, text) to service_role;
grant execute on function public.apply_stripe_billing_event(
  text, text, timestamptz, boolean, uuid, text, text, text, text, text,
  timestamptz, timestamptz, boolean, timestamptz
) to service_role;
