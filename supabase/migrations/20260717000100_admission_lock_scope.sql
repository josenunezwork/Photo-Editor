-- ---------------------------------------------------------------------------
-- Narrow the free-capacity advisory lock so paid users and the nightly cleanup
-- stop serializing behind the one global seat counter.
--
-- Prior state (20260713000100 / 20260714000100):
--   * claim_access_lease and heartbeat_access_lease took
--     pg_advisory_xact_lock('gimpshop.control_plane.free_capacity')
--     UNCONDITIONALLY, before even computing whether the caller is paid. Every
--     paid claim/heartbeat therefore serialized through a lock that exists only
--     to protect the ten-free-seat count.
--   * cleanup_control_plane_data held the same lock across the entire nightly
--     purge — billing_events, billing_checkout_attempts,
--     account_deletion_requests, and audit_log deletes that have nothing to do
--     with seat admission — so a large cleanup blocked every active user's
--     admission RPC.
--
-- This migration replaces those three functions (never editing the applied
-- migrations) so that:
--   * entitlement (control_plane_has_paid_access) is read as a plain,
--     lock-free query BEFORE any lock;
--   * paid paths and pure existing-seat renewals skip the advisory lock and
--     rely on the FOR UPDATE on the caller's own lease row;
--   * only free-seat claims and paid->unpaid transitions take the advisory
--     lock, always BEFORE any row lock (identical advisory-before-row ordering
--     on every locking path, so concurrent same-user calls cannot deadlock);
--   * cleanup runs the billing/checkout/deletion/audit retention passes with no
--     lock at all and acquires the advisory lock only for the short access-lease
--     retention pass.
--
-- The ten-seat invariant is unchanged: every path that can newly consume a free
-- seat still takes the advisory lock before checking capacity and inserting.
-- A subscription lapsing between the entitlement read and the write is benign —
-- the next heartbeat re-evaluates entitlement and converts the lease.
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
  v_pre public.access_leases%rowtype;
  v_pre_found boolean;
  v_pre_renewable boolean;
  v_lock_held boolean := false;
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

  v_limit := public.control_plane_config_int('free_concurrent_user_limit', 10, 1, 100000);
  v_ttl := public.control_plane_config_int('lease_ttl_seconds', 90, 30, 3600);
  v_heartbeat := public.control_plane_config_int('heartbeat_interval_seconds', 30, 10, v_ttl - 5);

  -- Entitlement is a plain read evaluated before any lock so paid users never
  -- serialize on the free-capacity advisory lock. A subscription that lapses
  -- between this check and the write below is benign: the next heartbeat
  -- re-evaluates entitlement and converts the lease to a seat-consuming one.
  v_paid := public.control_plane_has_paid_access(v_user_id, v_now);

  -- Non-locking pre-read of the caller's own lease. This only decides whether
  -- the advisory lock is required; the authoritative read happens under the row
  -- lock below. A pure renewal of an already seat-consuming lease does not
  -- change the global seat count, so it can skip the advisory lock.
  select lease.* into v_pre
  from public.access_leases as lease
  where lease.user_id = v_user_id;
  v_pre_found := found;

  v_pre_renewable := v_pre_found
    and v_pre.released_at is null
    and v_pre.expires_at > v_now
    and v_pre.seat_consuming;

  -- Free-seat claims and paid->unpaid transitions must take the advisory lock
  -- BEFORE any row lock. Paid paths and pure existing-seat renewals skip it and
  -- rely on the FOR UPDATE below. Advisory-before-row ordering is identical on
  -- every locking path, so concurrent same-user calls cannot deadlock.
  if not v_paid and not v_pre_renewable then
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('gimpshop.control_plane.free_capacity', 0)
    );
    v_lock_held := true;
  end if;

  -- The global expired-lease sweep touches other users' rows and maintains the
  -- seat count, so it only runs while the advisory lock is held (serialized).
  -- The seat-count queries below already filter on expires_at > v_now, so the
  -- returned count stays exact even when this sweep is skipped.
  if v_lock_held then
    update public.access_leases as lease
    set released_at = lease.expires_at
    where lease.released_at is null
      and lease.expires_at <= v_now;
  end if;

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
    -- Reaching a free-seat claim without the advisory lock can only happen if
    -- the caller's own lease was concurrently released between the pre-read and
    -- the row lock. Consuming a free seat here would bypass the capacity gate,
    -- so fail closed with a serialization error instead of taking the advisory
    -- lock after a row lock (which could deadlock a concurrent same-user call).
    -- The client's retry re-reads state and takes the lock on the correct path.
    if not v_paid and not v_lock_held then
      raise exception using
        errcode = '40001',
        message = 'admission_serialization_retry',
        hint = 'Concurrent lease mutation detected; retry the claim.';
    end if;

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
  v_pre public.access_leases%rowtype;
  v_pre_found boolean;
  v_lock_held boolean := false;
  v_existing public.access_leases%rowtype;
  v_expires_at timestamptz;
begin
  if v_user_id is null then
    raise exception using errcode = '42501', message = 'Authentication is required to heartbeat an access lease.';
  end if;

  perform public.control_plane_enforce_rate_limit('heartbeat');

  v_limit := public.control_plane_config_int('free_concurrent_user_limit', 10, 1, 100000);
  v_ttl := public.control_plane_config_int('lease_ttl_seconds', 90, 30, 3600);
  v_heartbeat := public.control_plane_config_int('heartbeat_interval_seconds', 30, 10, v_ttl - 5);

  -- Entitlement is read before any lock (see claim_access_lease).
  v_paid := public.control_plane_has_paid_access(v_user_id, v_now);

  -- Non-locking pre-read to decide whether the advisory lock is required. The
  -- only heartbeat path that increases the global seat count is a paid->unpaid
  -- transition: an existing non-seat-consuming (paid) lease that must now take a
  -- free seat. Everything else (paid renewals, free renewals, invalid/expired
  -- leases) leaves the count unchanged and skips the advisory lock.
  select lease.* into v_pre
  from public.access_leases as lease
  where lease.user_id = v_user_id
    and lease.lease_token = p_lease_token;
  v_pre_found := found;

  if not v_paid
    and v_pre_found
    and v_pre.released_at is null
    and v_pre.expires_at > v_now
    and not v_pre.seat_consuming
  then
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('gimpshop.control_plane.free_capacity', 0)
    );
    v_lock_held := true;
  end if;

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

  if not v_paid and not v_existing.seat_consuming then
    -- Paid->unpaid transition: this heartbeat must consume a free seat, which
    -- requires the advisory lock. If the pre-read raced (the lease looked paid
    -- at pre-read but is already unpaid under the row lock), fail closed so the
    -- retry re-evaluates on the locked path rather than bypassing the gate.
    if not v_lock_held then
      raise exception using
        errcode = '40001',
        message = 'admission_serialization_retry',
        hint = 'Concurrent lease mutation detected; retry the heartbeat.';
    end if;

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
  v_lease_hours := public.control_plane_config_int('expired_lease_retention_hours', 24, 1, 8760);
  v_billing_days := public.control_plane_config_int('billing_event_retention_days', 400, 30, 3650);
  v_unresolved_billing_days := public.control_plane_config_int('billing_event_unresolved_retention_days', 30, 7, 365);
  v_audit_days := public.control_plane_config_int('audit_retention_days', 365, 30, 3650);
  v_checkout_days := public.control_plane_config_int('checkout_attempt_retention_days', 30, 1, 365);
  v_deletion_days := public.control_plane_config_int('account_deletion_tombstone_retention_days', 400, 30, 3650);

  -- Billing, Checkout, deletion, and audit retention have nothing to do with
  -- seat admission, so they run WITHOUT the free-capacity advisory lock. A large
  -- nightly purge here no longer blocks active users' claim/heartbeat RPCs.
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

  -- Only the access-lease retention pass touches the seat count, so it is the
  -- only section that needs the advisory lock. Acquiring it here (rather than at
  -- the top of the function) means the lock is held for just this short pass
  -- until commit, not the whole purge above.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('gimpshop.control_plane.free_capacity', 0)
  );

  update public.access_leases as lease
  set released_at = lease.expires_at
  where lease.released_at is null and lease.expires_at <= v_now;

  delete from public.access_leases as lease
  where lease.released_at is not null
    and lease.expires_at < v_now - make_interval(hours => v_lease_hours);
  get diagnostics v_leases = row_count;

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

-- CREATE OR REPLACE preserves existing privileges; re-assert them so the grant
-- contract is explicit and self-contained in this migration.
revoke all on function public.claim_access_lease(uuid) from public, anon;
revoke all on function public.heartbeat_access_lease(uuid) from public, anon;
revoke all on function public.cleanup_control_plane_data() from public, anon, authenticated;

grant execute on function public.claim_access_lease(uuid) to authenticated, service_role;
grant execute on function public.heartbeat_access_lease(uuid) to authenticated, service_role;
grant execute on function public.cleanup_control_plane_data() to service_role;
