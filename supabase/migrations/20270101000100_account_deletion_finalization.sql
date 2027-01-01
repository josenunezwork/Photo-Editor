-- ---------------------------------------------------------------------------
-- Daily cleanup finalizes an account deletion only when its file removal is not
-- recorded as unfinished. The delete-account function finalizes those itself.
-- cleanup_control_plane_data is otherwise as in 20260717000100.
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
    and deletion.last_error_code is distinct from 'project_files_cleanup_failed'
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

revoke all on function public.cleanup_control_plane_data() from public, anon, authenticated;
grant execute on function public.cleanup_control_plane_data() to service_role;
