-- Optional hosted control plane for GIMPshop Web.
--
-- The editor remains offline-first: this schema stores accounts, billing state,
-- and short-lived access leases only. Image/document contents never belong here.

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------------
-- Core account and billing data
-- ---------------------------------------------------------------------------

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text,
  avatar_url text,
  last_seen_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  constraint profiles_display_name_length check (
    display_name is null or char_length(display_name) between 1 and 80
  ),
  constraint profiles_avatar_url_length check (
    avatar_url is null or char_length(avatar_url) <= 2048
  )
);

comment on table public.profiles is
  'Hosted account metadata only. User images and editor documents remain local.';

create table public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users (id) on delete cascade,
  provider text not null default 'stripe',
  provider_customer_id text,
  provider_subscription_id text,
  provider_event_id text,
  provider_event_created_at timestamptz,
  status text not null default 'incomplete',
  price_id text,
  current_period_start timestamptz,
  current_period_end timestamptz,
  cancel_at_period_end boolean not null default false,
  canceled_at timestamptz,
  provider_payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  constraint subscriptions_provider_present check (char_length(btrim(provider)) between 1 and 32),
  constraint subscriptions_status_valid check (
    status in (
      'incomplete',
      'incomplete_expired',
      'trialing',
      'active',
      'past_due',
      'canceled',
      'unpaid',
      'paused'
    )
  ),
  constraint subscriptions_period_valid check (
    current_period_start is null
    or current_period_end is null
    or current_period_end >= current_period_start
  ),
  constraint subscriptions_payload_object check (jsonb_typeof(provider_payload) = 'object'),
  constraint subscriptions_provider_customer_unique unique (provider, provider_customer_id),
  constraint subscriptions_provider_subscription_unique unique (provider, provider_subscription_id)
);

comment on table public.subscriptions is
  'Provider-synchronized subscription projection. Clients may read only their safe status columns.';

create index subscriptions_entitlement_lookup_idx
  on public.subscriptions (user_id, provider, status, price_id, current_period_end);
create index subscriptions_event_order_idx
  on public.subscriptions (provider_event_created_at desc nulls last);

create table public.billing_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null default 'stripe',
  provider_event_id text not null,
  event_type text not null,
  provider_event_created_at timestamptz,
  livemode boolean not null default false,
  payload jsonb not null,
  processing_status text not null default 'received',
  attempts integer not null default 0,
  last_error text,
  received_at timestamptz not null default clock_timestamp(),
  last_attempt_at timestamptz,
  processed_at timestamptz,
  updated_at timestamptz not null default clock_timestamp(),
  constraint billing_events_provider_present check (char_length(btrim(provider)) between 1 and 32),
  constraint billing_events_provider_event_present check (
    char_length(btrim(provider_event_id)) between 1 and 255
  ),
  constraint billing_events_event_type_present check (char_length(btrim(event_type)) between 1 and 255),
  constraint billing_events_status_valid check (
    processing_status in ('received', 'processing', 'processed', 'failed', 'ignored')
  ),
  constraint billing_events_attempts_nonnegative check (attempts >= 0),
  constraint billing_events_payload_object check (jsonb_typeof(payload) = 'object'),
  constraint billing_events_provider_event_unique unique (provider, provider_event_id)
);

comment on table public.billing_events is
  'Idempotency ledger for billing webhooks. Payload access is service-role only.';

create index billing_events_status_attempt_idx
  on public.billing_events (processing_status, last_attempt_at);
create index billing_events_retention_idx
  on public.billing_events (received_at);

create table public.audit_log (
  id bigint generated always as identity primary key,
  actor_user_id uuid references auth.users (id) on delete set null,
  actor_role text not null default current_user,
  action text not null,
  target_type text not null,
  target_id text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default clock_timestamp(),
  constraint audit_log_action_present check (char_length(btrim(action)) between 1 and 120),
  constraint audit_log_target_present check (char_length(btrim(target_type)) between 1 and 80),
  constraint audit_log_metadata_object check (jsonb_typeof(metadata) = 'object')
);

comment on table public.audit_log is
  'Append-oriented security and operations audit trail; never exposed to browser roles.';

create index audit_log_created_at_idx on public.audit_log (created_at desc);
create index audit_log_target_idx on public.audit_log (target_type, target_id, created_at desc);
create index audit_log_actor_idx on public.audit_log (actor_user_id, created_at desc)
  where actor_user_id is not null;

create table public.runtime_config (
  key text primary key,
  value jsonb not null,
  description text not null,
  is_public boolean not null default false,
  updated_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  constraint runtime_config_key_format check (key ~ '^[a-z][a-z0-9_]{1,63}$'),
  constraint runtime_config_description_present check (char_length(btrim(description)) > 0)
);

comment on table public.runtime_config is
  'Operator-controlled feature and retention configuration. Secret values must never be stored here.';

insert into public.runtime_config (key, value, description, is_public)
values
  ('free_concurrent_user_limit', to_jsonb(10), 'Maximum concurrent free users across the deployment.', true),
  ('lease_ttl_seconds', to_jsonb(90), 'Access lease lifetime after claim or heartbeat.', true),
  ('heartbeat_interval_seconds', to_jsonb(30), 'Recommended browser heartbeat cadence.', true),
  ('claim_rate_limit_per_minute', to_jsonb(12), 'Per-account access lease claim limit per minute.', false),
  ('heartbeat_rate_limit_per_minute', to_jsonb(12), 'Per-account access heartbeat limit per minute.', false),
  ('release_rate_limit_per_minute', to_jsonb(12), 'Per-account access lease release limit per minute.', false),
  ('expired_lease_retention_hours', to_jsonb(24), 'How long released/expired lease rows remain for diagnostics.', false),
  ('billing_event_retention_days', to_jsonb(400), 'Processed billing webhook idempotency retention.', false),
  ('audit_retention_days', to_jsonb(365), 'Audit trail retention period.', false),
  ('stripe_paid_price_id', to_jsonb(''::text), 'Exact Stripe Price ID that grants paid capacity bypass; empty fails closed.', false)
on conflict (key) do nothing;

create table public.access_leases (
  user_id uuid primary key references auth.users (id) on delete cascade,
  lease_token uuid not null unique default gen_random_uuid(),
  client_instance_id uuid,
  seat_consuming boolean not null,
  claimed_at timestamptz not null default clock_timestamp(),
  heartbeat_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null,
  released_at timestamptz,
  constraint access_leases_expiry_after_claim check (expires_at > claimed_at),
  constraint access_leases_release_after_claim check (
    released_at is null or released_at >= claimed_at
  )
);

comment on table public.access_leases is
  'One short-lived lease per user. Only live seat_consuming leases count toward the free-user cap.';

create index access_leases_capacity_idx
  on public.access_leases (seat_consuming, released_at, expires_at);
create index access_leases_cleanup_idx
  on public.access_leases (expires_at, released_at);

create table public.rate_limit_buckets (
  user_id uuid not null references auth.users (id) on delete cascade,
  action text not null,
  window_started_at timestamptz not null,
  request_count integer not null,
  updated_at timestamptz not null default clock_timestamp(),
  primary key (user_id, action),
  constraint rate_limit_buckets_action_valid check (action in ('claim', 'heartbeat', 'release')),
  constraint rate_limit_buckets_count_positive check (request_count > 0)
);

comment on table public.rate_limit_buckets is
  'Private fixed-window counters that limit authenticated admission abuse.';

-- ---------------------------------------------------------------------------
-- Shared trigger helpers
-- ---------------------------------------------------------------------------

create or replace function public.control_plane_set_updated_at()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  new.updated_at := clock_timestamp();
  return new;
end;
$$;

create trigger profiles_set_updated_at
before update on public.profiles
for each row execute function public.control_plane_set_updated_at();

create trigger subscriptions_set_updated_at
before update on public.subscriptions
for each row execute function public.control_plane_set_updated_at();

create trigger billing_events_set_updated_at
before update on public.billing_events
for each row execute function public.control_plane_set_updated_at();

create trigger runtime_config_set_updated_at
before update on public.runtime_config
for each row execute function public.control_plane_set_updated_at();

create or replace function public.control_plane_audit_config_change()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  insert into public.audit_log (actor_user_id, actor_role, action, target_type, target_id, metadata)
  values (
    auth.uid(),
    coalesce(auth.role(), current_user),
    'runtime_config.updated',
    'runtime_config',
    new.key,
    jsonb_build_object('old_value', old.value, 'new_value', new.value)
  );
  return new;
end;
$$;

create trigger runtime_config_audit_update
after update on public.runtime_config
for each row
when (old.value is distinct from new.value)
execute function public.control_plane_audit_config_change();

create or replace function public.control_plane_audit_subscription_change()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_subscription public.subscriptions%rowtype;
  v_action text;
begin
  v_subscription := case when tg_op = 'DELETE' then old else new end;
  v_action := case tg_op
    when 'INSERT' then 'subscription.created'
    when 'UPDATE' then 'subscription.updated'
    else 'subscription.deleted'
  end;

  insert into public.audit_log (actor_user_id, actor_role, action, target_type, target_id, metadata)
  values (
    auth.uid(),
    coalesce(auth.role(), current_user),
    v_action,
    'subscription',
    v_subscription.id::text,
    jsonb_build_object(
      'user_id', v_subscription.user_id,
      'provider', v_subscription.provider,
      'status', v_subscription.status,
      'price_id', v_subscription.price_id,
      'provider_event_id', v_subscription.provider_event_id
    )
  );

  return v_subscription;
end;
$$;

create trigger subscriptions_audit_change
after insert or update or delete on public.subscriptions
for each row execute function public.control_plane_audit_subscription_change();

create or replace function public.control_plane_handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_display_name text;
  v_avatar_url text;
begin
  v_display_name := nullif(
    left(btrim(coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', '')), 80),
    ''
  );
  v_avatar_url := nullif(left(btrim(coalesce(new.raw_user_meta_data ->> 'avatar_url', '')), 2048), '');

  insert into public.profiles (id, display_name, avatar_url)
  values (new.id, v_display_name, v_avatar_url)
  on conflict (id) do nothing;

  return new;
end;
$$;

drop trigger if exists control_plane_on_auth_user_created on auth.users;
create trigger control_plane_on_auth_user_created
after insert on auth.users
for each row execute function public.control_plane_handle_new_user();

insert into public.profiles (id, display_name, avatar_url, created_at, updated_at)
select
  users.id,
  nullif(left(btrim(coalesce(users.raw_user_meta_data ->> 'full_name', users.raw_user_meta_data ->> 'name', '')), 80), ''),
  nullif(left(btrim(coalesce(users.raw_user_meta_data ->> 'avatar_url', '')), 2048), ''),
  coalesce(users.created_at, clock_timestamp()),
  clock_timestamp()
from auth.users as users
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- Private helpers. These remain in public so Supabase migrations work without
-- an extra exposed schema, but EXECUTE is revoked from browser roles below.
-- ---------------------------------------------------------------------------

create or replace function public.control_plane_config_int(
  p_key text,
  p_default integer,
  p_min integer,
  p_max integer
)
returns integer
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_text text;
  v_value integer;
begin
  select config.value #>> '{}'
  into v_text
  from public.runtime_config as config
  where config.key = p_key;

  begin
    v_value := coalesce(v_text::integer, p_default);
  exception when invalid_text_representation or numeric_value_out_of_range then
    v_value := p_default;
  end;

  return least(p_max, greatest(p_min, v_value));
end;
$$;

create or replace function public.control_plane_config_text(p_key text)
returns text
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select nullif(btrim(config.value #>> '{}'), '')
  from public.runtime_config as config
  where config.key = p_key
$$;

create or replace function public.control_plane_has_paid_access(
  p_user_id uuid,
  p_at timestamptz
)
returns boolean
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_paid_price_id text;
begin
  v_paid_price_id := public.control_plane_config_text('stripe_paid_price_id');

  if v_paid_price_id is null then
    return false;
  end if;

  return exists (
    select 1
    from public.subscriptions as subscription
    where subscription.user_id = p_user_id
      and subscription.provider = 'stripe'
      and subscription.status in ('active', 'trialing')
      and subscription.price_id = v_paid_price_id
      and subscription.current_period_end is not null
      and subscription.current_period_end > p_at
  );
end;
$$;

create or replace function public.control_plane_enforce_rate_limit(p_action text)
returns void
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_now timestamptz := clock_timestamp();
  v_limit integer;
  v_count integer;
begin
  if v_user_id is null then
    raise exception using errcode = '42501', message = 'Authentication is required.';
  end if;

  if p_action not in ('claim', 'heartbeat', 'release') then
    raise exception using errcode = '22023', message = 'Unknown control-plane rate-limit action.';
  end if;

  v_limit := case p_action
    when 'claim' then public.control_plane_config_int('claim_rate_limit_per_minute', 12, 2, 120)
    when 'heartbeat' then public.control_plane_config_int('heartbeat_rate_limit_per_minute', 12, 2, 120)
    else public.control_plane_config_int('release_rate_limit_per_minute', 12, 2, 120)
  end;

  insert into public.rate_limit_buckets as bucket (
    user_id, action, window_started_at, request_count, updated_at
  ) values (
    v_user_id, p_action, v_now, 1, v_now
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
      hint = 'Wait until the current one-minute access window resets.';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Atomic access lease RPCs
-- ---------------------------------------------------------------------------

create or replace function public.claim_access_lease(
  p_client_instance_id uuid default null
)
returns table (
  granted boolean,
  reason text,
  lease_token uuid,
  seat_consuming boolean,
  expires_at timestamptz,
  free_seats_used integer,
  free_seat_limit integer,
  heartbeat_interval_seconds integer
)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_now timestamptz := clock_timestamp();
  v_limit integer;
  v_ttl integer;
  v_heartbeat integer;
  v_used integer;
  v_paid boolean;
  v_existing public.access_leases%rowtype;
  v_has_existing boolean;
  v_token uuid;
  v_expires_at timestamptz;
  v_reason text;
begin
  if v_user_id is null then
    raise exception using errcode = '42501', message = 'Authentication is required to claim an access lease.';
  end if;

  perform public.control_plane_enforce_rate_limit('claim');

  -- Every capacity-changing path uses the same transaction-scoped advisory lock.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('gimpshop.control_plane.free_capacity', 0)
  );

  v_limit := public.control_plane_config_int('free_concurrent_user_limit', 10, 1, 100000);
  v_ttl := public.control_plane_config_int('lease_ttl_seconds', 90, 30, 3600);
  v_heartbeat := public.control_plane_config_int('heartbeat_interval_seconds', 30, 10, v_ttl - 5);
  v_paid := public.control_plane_has_paid_access(v_user_id, v_now);

  update public.access_leases as lease
  set released_at = lease.expires_at
  where lease.released_at is null
    and lease.expires_at <= v_now;

  select lease.*
  into v_existing
  from public.access_leases as lease
  where lease.user_id = v_user_id
  for update;
  v_has_existing := found;

  if v_has_existing
    and v_existing.released_at is null
    and v_existing.expires_at > v_now
    and (v_paid or v_existing.seat_consuming)
  then
    update public.access_leases as lease
    set
      client_instance_id = coalesce(p_client_instance_id, lease.client_instance_id),
      seat_consuming = not v_paid,
      heartbeat_at = v_now,
      expires_at = v_now + make_interval(secs => v_ttl)
    where lease.user_id = v_user_id
    returning lease.lease_token, lease.expires_at
    into v_token, v_expires_at;

    v_reason := case when v_paid then 'paid_access' else 'lease_renewed' end;
  else
    select count(*)::integer
    into v_used
    from public.access_leases as lease
    where lease.seat_consuming
      and lease.released_at is null
      and lease.expires_at > v_now;

    if not v_paid and v_used >= v_limit then
      if v_has_existing then
        update public.access_leases as lease
        set released_at = v_now,
            expires_at = greatest(lease.claimed_at + interval '1 millisecond', v_now)
        where lease.user_id = v_user_id;
      end if;

      return query select
        false,
        'capacity_reached'::text,
        null::uuid,
        true,
        null::timestamptz,
        v_used,
        v_limit,
        v_heartbeat;
      return;
    end if;

    v_token := gen_random_uuid();
    v_expires_at := v_now + make_interval(secs => v_ttl);
    v_reason := case when v_paid then 'paid_access' else 'free_seat_claimed' end;

    insert into public.access_leases as lease (
      user_id,
      lease_token,
      client_instance_id,
      seat_consuming,
      claimed_at,
      heartbeat_at,
      expires_at,
      released_at
    ) values (
      v_user_id,
      v_token,
      p_client_instance_id,
      not v_paid,
      v_now,
      v_now,
      v_expires_at,
      null
    )
    on conflict (user_id) do update
    set
      lease_token = excluded.lease_token,
      client_instance_id = excluded.client_instance_id,
      seat_consuming = excluded.seat_consuming,
      claimed_at = excluded.claimed_at,
      heartbeat_at = excluded.heartbeat_at,
      expires_at = excluded.expires_at,
      released_at = null;

    update public.profiles as profile
    set last_seen_at = v_now
    where profile.id = v_user_id;
  end if;

  select count(*)::integer
  into v_used
  from public.access_leases as lease
  where lease.seat_consuming
    and lease.released_at is null
    and lease.expires_at > v_now;

  return query select
    true,
    v_reason,
    v_token,
    not v_paid,
    v_expires_at,
    v_used,
    v_limit,
    v_heartbeat;
end;
$$;

create or replace function public.heartbeat_access_lease(p_lease_token uuid)
returns table (
  granted boolean,
  reason text,
  lease_token uuid,
  seat_consuming boolean,
  expires_at timestamptz,
  free_seats_used integer,
  free_seat_limit integer,
  heartbeat_interval_seconds integer
)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_now timestamptz := clock_timestamp();
  v_limit integer;
  v_ttl integer;
  v_heartbeat integer;
  v_used integer;
  v_paid boolean;
  v_existing public.access_leases%rowtype;
  v_expires_at timestamptz;
begin
  if v_user_id is null then
    raise exception using errcode = '42501', message = 'Authentication is required to heartbeat an access lease.';
  end if;

  perform public.control_plane_enforce_rate_limit('heartbeat');

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('gimpshop.control_plane.free_capacity', 0)
  );

  v_limit := public.control_plane_config_int('free_concurrent_user_limit', 10, 1, 100000);
  v_ttl := public.control_plane_config_int('lease_ttl_seconds', 90, 30, 3600);
  v_heartbeat := public.control_plane_config_int('heartbeat_interval_seconds', 30, 10, v_ttl - 5);

  select lease.*
  into v_existing
  from public.access_leases as lease
  where lease.user_id = v_user_id
    and lease.lease_token = p_lease_token
  for update;

  if not found then
    select count(*)::integer into v_used
    from public.access_leases as lease
    where lease.seat_consuming and lease.released_at is null and lease.expires_at > v_now;

    return query select false, 'invalid_lease'::text, null::uuid, null::boolean,
      null::timestamptz, v_used, v_limit, v_heartbeat;
    return;
  end if;

  if v_existing.released_at is not null or v_existing.expires_at <= v_now then
    update public.access_leases as lease
    set released_at = coalesce(lease.released_at, lease.expires_at)
    where lease.user_id = v_user_id;

    select count(*)::integer into v_used
    from public.access_leases as lease
    where lease.seat_consuming and lease.released_at is null and lease.expires_at > v_now;

    return query select false, 'lease_expired'::text, null::uuid, v_existing.seat_consuming,
      null::timestamptz, v_used, v_limit, v_heartbeat;
    return;
  end if;

  v_paid := public.control_plane_has_paid_access(v_user_id, v_now);

  if not v_paid and not v_existing.seat_consuming then
    select count(*)::integer into v_used
    from public.access_leases as lease
    where lease.seat_consuming and lease.released_at is null and lease.expires_at > v_now;

    if v_used >= v_limit then
      update public.access_leases as lease
      set released_at = v_now,
          expires_at = greatest(lease.claimed_at + interval '1 millisecond', v_now)
      where lease.user_id = v_user_id;

      return query select false, 'capacity_reached'::text, null::uuid, true,
        null::timestamptz, v_used, v_limit, v_heartbeat;
      return;
    end if;
  end if;

  v_expires_at := v_now + make_interval(secs => v_ttl);

  update public.access_leases as lease
  set
    seat_consuming = not v_paid,
    heartbeat_at = v_now,
    expires_at = v_expires_at
  where lease.user_id = v_user_id;

  update public.profiles as profile
  set last_seen_at = v_now
  where profile.id = v_user_id;

  select count(*)::integer into v_used
  from public.access_leases as lease
  where lease.seat_consuming and lease.released_at is null and lease.expires_at > v_now;

  return query select true,
    case when v_paid then 'paid_access'::text else 'lease_renewed'::text end,
    p_lease_token,
    not v_paid,
    v_expires_at,
    v_used,
    v_limit,
    v_heartbeat;
end;
$$;

create or replace function public.release_access_lease(p_lease_token uuid)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_now timestamptz := clock_timestamp();
  v_released boolean;
begin
  if v_user_id is null then
    raise exception using errcode = '42501', message = 'Authentication is required to release an access lease.';
  end if;

  perform public.control_plane_enforce_rate_limit('release');

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('gimpshop.control_plane.free_capacity', 0)
  );

  update public.access_leases as lease
  set
    released_at = v_now,
    expires_at = greatest(lease.claimed_at + interval '1 millisecond', v_now)
  where lease.user_id = v_user_id
    and lease.lease_token = p_lease_token
    and lease.released_at is null;

  v_released := found;
  return v_released;
end;
$$;

create or replace function public.get_access_state()
returns table (
  granted boolean,
  reason text,
  lease_token uuid,
  seat_consuming boolean,
  expires_at timestamptz,
  free_seats_used integer,
  free_seat_limit integer,
  heartbeat_interval_seconds integer
)
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_now timestamptz := statement_timestamp();
  v_limit integer;
  v_ttl integer;
  v_heartbeat integer;
  v_used integer;
  v_paid boolean;
  v_existing public.access_leases%rowtype;
  v_has_existing boolean;
begin
  if v_user_id is null then
    raise exception using errcode = '42501', message = 'Authentication is required to read access state.';
  end if;

  v_limit := public.control_plane_config_int('free_concurrent_user_limit', 10, 1, 100000);
  v_ttl := public.control_plane_config_int('lease_ttl_seconds', 90, 30, 3600);
  v_heartbeat := public.control_plane_config_int('heartbeat_interval_seconds', 30, 10, v_ttl - 5);
  v_paid := public.control_plane_has_paid_access(v_user_id, v_now);

  select lease.* into v_existing
  from public.access_leases as lease
  where lease.user_id = v_user_id
    and lease.released_at is null
    and lease.expires_at > v_now;
  v_has_existing := found;

  select count(*)::integer into v_used
  from public.access_leases as lease
  where lease.seat_consuming and lease.released_at is null and lease.expires_at > v_now;

  if v_has_existing then
    return query select true,
      case when v_paid then 'paid_access'::text else 'active_lease'::text end,
      v_existing.lease_token,
      v_existing.seat_consuming,
      v_existing.expires_at,
      v_used,
      v_limit,
      v_heartbeat;
  elsif v_paid then
    return query select true, 'paid_access_no_lease'::text, null::uuid, false,
      null::timestamptz, v_used, v_limit, v_heartbeat;
  else
    return query select false, 'lease_required'::text, null::uuid, true,
      null::timestamptz, v_used, v_limit, v_heartbeat;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Atomic Stripe projection. The event ledger, ordering check, subscription
-- projection, and terminal event state commit or roll back together.
-- ---------------------------------------------------------------------------

create or replace function public.apply_stripe_billing_event(
  p_provider_event_id text,
  p_event_type text,
  p_event_created_at timestamptz,
  p_livemode boolean,
  p_payload jsonb,
  p_user_id uuid,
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
begin
  if nullif(btrim(p_provider_event_id), '') is null
    or nullif(btrim(p_event_type), '') is null
    or p_event_created_at is null
    or p_payload is null
    or jsonb_typeof(p_payload) <> 'object'
  then
    raise exception using errcode = '22023', message = 'Stripe event id, type, created timestamp, and object payload are required.';
  end if;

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
    p_payload,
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
      payload = p_payload
    where event.id = v_event.id;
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

    if v_subscription.user_id <> p_user_id then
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
      provider_payload = p_payload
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
      p_payload
    );
  end if;

  update public.billing_events as event
  set processing_status = 'processed', processed_at = v_now, last_error = null
  where event.id = v_event.id;

  return 'applied';
end;
$$;

-- ---------------------------------------------------------------------------
-- Retention cleanup. Schedule this service-only function daily from Supabase
-- Cron or another trusted scheduler. It deliberately takes the capacity lock.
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
  v_audit_days integer;
  v_leases integer;
  v_events integer;
  v_audit integer;
begin
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('gimpshop.control_plane.free_capacity', 0)
  );

  v_lease_hours := public.control_plane_config_int('expired_lease_retention_hours', 24, 1, 8760);
  v_billing_days := public.control_plane_config_int('billing_event_retention_days', 400, 30, 3650);
  v_audit_days := public.control_plane_config_int('audit_retention_days', 365, 30, 3650);

  update public.access_leases as lease
  set released_at = lease.expires_at
  where lease.released_at is null and lease.expires_at <= v_now;

  delete from public.access_leases as lease
  where lease.released_at is not null
    and lease.expires_at < v_now - make_interval(hours => v_lease_hours);
  get diagnostics v_leases = row_count;

  delete from public.billing_events as event
  where event.processing_status in ('processed', 'ignored')
    and event.received_at < v_now - make_interval(days => v_billing_days);
  get diagnostics v_events = row_count;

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
      'audit_entries_deleted', v_audit
    )
  );

  return query select v_leases, v_events, v_audit;
end;
$$;

-- ---------------------------------------------------------------------------
-- Row-level security and least-privilege grants
-- ---------------------------------------------------------------------------

alter table public.profiles enable row level security;
alter table public.subscriptions enable row level security;
alter table public.billing_events enable row level security;
alter table public.audit_log enable row level security;
alter table public.runtime_config enable row level security;
alter table public.access_leases enable row level security;
alter table public.rate_limit_buckets enable row level security;

create policy profiles_select_own
on public.profiles for select to authenticated
using ((select auth.uid()) = id);

create policy profiles_update_own
on public.profiles for update to authenticated
using ((select auth.uid()) = id)
with check ((select auth.uid()) = id);

create policy subscriptions_select_own
on public.subscriptions for select to authenticated
using ((select auth.uid()) = user_id);

create policy runtime_config_read_public
on public.runtime_config for select to anon, authenticated
using (is_public);

revoke all on table public.profiles from anon, authenticated;
revoke all on table public.subscriptions from anon, authenticated;
revoke all on table public.billing_events from anon, authenticated;
revoke all on table public.audit_log from anon, authenticated;
revoke all on table public.runtime_config from anon, authenticated;
revoke all on table public.access_leases from anon, authenticated;
revoke all on table public.rate_limit_buckets from anon, authenticated;

grant select (id, display_name, avatar_url, last_seen_at, created_at, updated_at)
  on public.profiles to authenticated;
grant update (display_name, avatar_url)
  on public.profiles to authenticated;

grant select (
  id,
  user_id,
  provider,
  status,
  price_id,
  current_period_start,
  current_period_end,
  cancel_at_period_end,
  canceled_at,
  created_at,
  updated_at
) on public.subscriptions to authenticated;

grant select (key, value, description)
  on public.runtime_config to anon, authenticated;

grant all on table public.profiles to service_role;
grant all on table public.subscriptions to service_role;
grant all on table public.billing_events to service_role;
grant select, insert, delete on table public.audit_log to service_role;
grant all on table public.runtime_config to service_role;
grant all on table public.access_leases to service_role;
grant all on table public.rate_limit_buckets to service_role;
grant usage, select on sequence public.audit_log_id_seq to service_role;

revoke all on function public.control_plane_set_updated_at() from public, anon, authenticated;
revoke all on function public.control_plane_handle_new_user() from public, anon, authenticated;
revoke all on function public.control_plane_audit_config_change() from public, anon, authenticated;
revoke all on function public.control_plane_audit_subscription_change() from public, anon, authenticated;
revoke all on function public.control_plane_config_int(text, integer, integer, integer) from public, anon, authenticated;
revoke all on function public.control_plane_config_text(text) from public, anon, authenticated;
revoke all on function public.control_plane_has_paid_access(uuid, timestamptz) from public, anon, authenticated;
revoke all on function public.control_plane_enforce_rate_limit(text) from public, anon, authenticated;
revoke all on function public.claim_access_lease(uuid) from public, anon;
revoke all on function public.heartbeat_access_lease(uuid) from public, anon;
revoke all on function public.release_access_lease(uuid) from public, anon;
revoke all on function public.get_access_state() from public, anon;
revoke all on function public.apply_stripe_billing_event(
  text, text, timestamptz, boolean, jsonb, uuid, text, text, text, text,
  timestamptz, timestamptz, boolean, timestamptz
) from public, anon, authenticated;
revoke all on function public.cleanup_control_plane_data() from public, anon, authenticated;

grant execute on function public.claim_access_lease(uuid) to authenticated, service_role;
grant execute on function public.heartbeat_access_lease(uuid) to authenticated, service_role;
grant execute on function public.release_access_lease(uuid) to authenticated, service_role;
grant execute on function public.get_access_state() to authenticated, service_role;
grant execute on function public.apply_stripe_billing_event(
  text, text, timestamptz, boolean, jsonb, uuid, text, text, text, text,
  timestamptz, timestamptz, boolean, timestamptz
) to service_role;
grant execute on function public.cleanup_control_plane_data() to service_role;

-- Ensure direct DDL-created function privileges cannot drift through PUBLIC.
alter default privileges in schema public revoke execute on functions from public;
