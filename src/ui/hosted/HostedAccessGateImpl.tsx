import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';

import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js';
import {
  Box,
  Check,
  CircleAlert,
  Clock3,
  CreditCard,
  LoaderCircle,
  LockKeyhole,
  LogOut,
  Mail,
  RefreshCw,
  ShieldCheck,
  Users,
} from 'lucide-react';

import {
  accessSession,
  createBillingPortalSession,
  createCheckoutSession,
  deleteHostedAccount,
} from '@/lib/hosted/api';
import { hostedAccessConfig } from '@/lib/hosted/config';
import { eraseLocalWorkspaceData } from '@/lib/hosted/localPrivacy';
import { clearProjectSyncConsentsV1 } from '@/lib/library/libraryDb';
import { getProjectSyncBackend, useLibraryStore } from '@/state/libraryStore';
import {
  billingReturnNotice,
  denialMessage,
  grantIsCurrent,
  isCapacityDenial,
  parseHostedBillingReturn,
  sessionIdentityMatches,
  urlWithoutHostedBillingReturn,
  type HostedGrantBinding,
  type HostedSessionIdentity,
} from '@/lib/hosted/sessionState';
import {
  HostedApiError,
  type HostedAccessDenialResponse,
  type HostedAccessGrant,
  type HostedCapacityResponse,
} from '@/lib/hosted/types';
import { Dialog } from '@/ui/primitives/Dialog';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { useOptionalCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { EDITOR_NOTICE_CLASS, EDITOR_NOTICE_MESSAGE_CLASS, EditorNoticeContentContext } from '@/ui/layout/EditorNoticeSeat';

import { HostedAccessContext, type HostedAccessContextValue } from './HostedAccessContext';
import ProjectSyncController from './ProjectSyncController';

type GateState =
  | { phase: 'booting' | 'checking' | 'signed-out' }
  | { phase: 'capacity'; capacity: HostedCapacityResponse }
  | { phase: 'error'; message: string; requestId: string | null }
  | ({ phase: 'granted' } & HostedGrantBinding);

interface SessionEnvelope {
  generation: number;
  session: Session | null | undefined;
}

const CLIENT_INSTANCE_STORAGE_KEY = 'gimpshop.hosted.client-instance.v1';
/**
 * The gate sits above the canvas provider, so it cannot reach the toast host
 * itself. This node is rendered by the editor's notice seat, which is inside the
 * provider: it raises the notice as a toast once, then lets the gate forget it.
 * With no canvas under it (the seat has no provider) it stays a plain banner.
 */
function BillingReturnToast({ message, onDismiss }: { message: string; onDismiss: () => void }) {
  const actions = useOptionalCanvasActions();
  const raisedRef = useRef(null as string | null);
  useEffect(() => {
    if (!actions || raisedRef.current === message) return;
    raisedRef.current = message;
    actions.showToast(message, 'info');
    onDismiss();
  }, [actions, message, onDismiss]);
  if (actions) return null;
  return (
    <div aria-live="polite" className={EDITOR_NOTICE_CLASS + ' border-accent-muted bg-panel-raised'} role="status">
      <span className={EDITOR_NOTICE_MESSAGE_CLASS}>{message}</span>
      <button aria-label="Dismiss billing notice" className="focus-ring pointer-events-auto shrink-0 rounded px-2 text-secondary hover:bg-hover hover:text-primary [@media(pointer:coarse)]:h-11" onClick={onDismiss} type="button">Dismiss</button>
    </div>
  );
}

const BILLING_RECONCILE_ATTEMPTS = 6;
const BILLING_RECONCILE_DELAY_MS = 3_000;
const BILLING_RECONCILE_DEADLINE_MS = 30_000;
const SIGN_OUT_RELEASE_TIMEOUT_MS = 1_500;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
let volatileClientInstanceId: string | null = null;

function clientInstanceId(): string {
  if (volatileClientInstanceId) return volatileClientInstanceId;
  try {
    const existing = window.sessionStorage.getItem(CLIENT_INSTANCE_STORAGE_KEY);
    if (existing && UUID_PATTERN.test(existing)) {
      volatileClientInstanceId = existing;
      return existing;
    }
  } catch {
    // Continue with an in-memory tab identifier when storage is unavailable.
  }

  const generated = globalThis.crypto.randomUUID();
  volatileClientInstanceId = generated;
  try {
    window.sessionStorage.setItem(CLIENT_INSTANCE_STORAGE_KEY, generated);
  } catch {
    // The in-memory ID remains stable for this page lifetime.
  }
  return generated;
}

function billingReturnUrl(_intent: 'checkout' | 'portal'): string {
  const url = new URL(window.location.href);
  url.hash = '';
  url.searchParams.delete('code');
  url.searchParams.set('billing', 'return');
  return url.toString();
}

function displayError(error: unknown): { message: string; requestId: string | null } {
  if (error instanceof HostedApiError) {
    return { message: error.message, requestId: error.requestId };
  }
  if (error instanceof Error) return { message: error.message, requestId: null };
  return { message: 'Something went wrong while checking hosted access.', requestId: null };
}

async function clearLocalAuthSession(client: SupabaseClient | null, timeoutMs = 2_000): Promise<void> {
  if (!client) return;
  let timeout: ReturnType<typeof globalThis.setTimeout> | null = null;
  try {
    await Promise.race([
      client.auth.signOut({ scope: 'local' }).then(() => undefined).catch(() => undefined),
      new Promise<void>((resolve) => {
        timeout = globalThis.setTimeout(resolve, timeoutMs);
      }),
    ]);
  } finally {
    if (timeout !== null) globalThis.clearTimeout(timeout);
  }
}

export default function HostedAccessGateImpl({ children }: { children: ReactNode }) {
  const configResult = useMemo(() => hostedAccessConfig(), []);
  const { config } = configResult;
  const client = useMemo<SupabaseClient | null>(() => {
    if (!config.enabled || configResult.errors.length > 0) return null;
    return createClient(config.supabaseUrl, config.supabaseAnonKey, {
      auth: {
        autoRefreshToken: true,
        detectSessionInUrl: true,
        flowType: 'pkce',
        persistSession: true,
      },
    });
  }, [config, configResult.errors.length]);
  const [sessionEnvelope, setSessionEnvelope] = useState<SessionEnvelope>({ generation: 0, session: undefined });
  const [gateState, setGateState] = useState<GateState>({ phase: 'booting' });
  const [billingBusy, setBillingBusy] = useState<'checkout' | 'portal' | null>(null);
  const [billingError, setBillingError] = useState<string | null>(null);
  const [billingNoticeText, setBillingNoticeText] = useState<string | null>(() => (
    typeof window === 'undefined' ? null : billingReturnNotice(parseHostedBillingReturn(window.location.href))
  ));
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [signOutBusy, setSignOutBusy] = useState(false);
  const [signOutPromptOpen, setSignOutPromptOpen] = useState(false);
  const [workspaceActivated, setWorkspaceActivated] = useState(false);
  const gateStateRef = useRef(gateState);
  gateStateRef.current = gateState;
  const sessionGenerationRef = useRef(0);
  const sessionEnvelopeRef = useRef(sessionEnvelope);
  const operationControllersRef = useRef(new Set<AbortController>());
  const leaseRef = useRef<{ leaseId: string; token: string } | null>(null);
  const billingReturnRef = useRef(typeof window === 'undefined' ? null : parseHostedBillingReturn(window.location.href));
  const billingReconcileGenerationRef = useRef<number | null>(null);
  const workspaceRef = useRef<HTMLDivElement | null>(null);

  const abortOperations = useCallback(() => {
    operationControllersRef.current.forEach((controller) => controller.abort());
    operationControllersRef.current.clear();
  }, []);

  const beginOperation = useCallback(() => {
    const controller = new AbortController();
    operationControllersRef.current.add(controller);
    return {
      controller,
      finish: () => operationControllersRef.current.delete(controller),
    };
  }, []);

  const identityFor = useCallback((envelope: SessionEnvelope): HostedSessionIdentity | null => {
    if (!envelope.session) return null;
    return {
      accessToken: envelope.session.access_token,
      generation: envelope.generation,
      userId: envelope.session.user.id,
    };
  }, []);

  const currentIdentity = useCallback(() => identityFor(sessionEnvelopeRef.current), [identityFor]);

  const revokeProjectSyncAuthority = useCallback(() => {
    getProjectSyncBackend()?.invalidateForAuthChange();
    useLibraryStore.getState().clearSyncAuthorityProjection();
  }, []);

  const isProjectSyncAuthorityCurrent = useCallback((expected: {
    userId: string;
    sessionGeneration: number;
    leaseId: string;
  }) => {
    const identity = currentIdentity();
    const current = gateStateRef.current;
    return identity?.userId === expected.userId
      && identity.generation === expected.sessionGeneration
      && current.phase === 'granted'
      && current.generation === expected.sessionGeneration
      && current.userId === expected.userId
      && current.grant.leaseId === expected.leaseId
      && Date.parse(current.grant.expiresAt) > Date.now();
  }, [currentIdentity]);

  const commitSession = useCallback((nextSession: Session | null) => {
    const previous = sessionEnvelopeRef.current;
    if (previous.session && previous.session.user.id !== nextSession?.user.id) {
      // Auth callbacks can arrive before React tears down the account-bound
      // controller. Fence its owner synchronously before publishing the new
      // identity so the old engine cannot start another request in that gap.
      revokeProjectSyncAuthority();
    }
    abortOperations();
    const generation = sessionGenerationRef.current + 1;
    sessionGenerationRef.current = generation;
    const next = { generation, session: nextSession };
    sessionEnvelopeRef.current = next;
    setSessionEnvelope(next);
    billingReconcileGenerationRef.current = null;
    setBillingBusy(null);

    if (!nextSession) {
      leaseRef.current = null;
      setGateState({ phase: 'signed-out' });
      return;
    }

    const sameUser = previous.session?.user.id === nextSession.user.id;
    setGateState((current) => {
      if (sameUser && current.phase === 'granted' && Date.parse(current.grant.expiresAt) > Date.now()) {
        leaseRef.current = { leaseId: current.grant.leaseId, token: nextSession.access_token };
        return { ...current, generation, userId: nextSession.user.id };
      }
      leaseRef.current = null;
      return { phase: 'checking' };
    });
  }, [abortOperations, revokeProjectSyncAuthority]);

  useEffect(() => {
    if (!client) return undefined;
    let active = true;
    let authEventSeen = false;

    const { data } = client.auth.onAuthStateChange((_event, nextSession) => {
      if (!active) return;
      authEventSeen = true;
      commitSession(nextSession);
    });

    // The boot read can fail two ways: it can report `{ error }`, or it can
    // reject outright when the storage adapter throws on a corrupt persisted
    // session. Both mean the same thing — no session was learned — so both take
    // this path, which leaves the envelope undefined on purpose. Publishing a
    // null session here instead would run the admission effect below, and its
    // `session === null` arm overwrites this phase with `signed-out`, so the
    // person would be offered a sign-in form for a failure that a retry fixes.
    const reportUnreadableSession = (message: string) => {
      if (!active || authEventSeen) return;
      leaseRef.current = null;
      setGateState({ phase: 'error', message, requestId: null });
    };

    void client.auth.getSession().then(({ data, error }) => {
      if (!active || authEventSeen) return;
      if (error) {
        reportUnreadableSession(error.message);
        return;
      }
      commitSession(data.session);
    }, (cause: unknown) => {
      reportUnreadableSession(cause instanceof Error ? cause.message : 'Could not read the hosted session.');
    });

    return () => {
      active = false;
      data.subscription.unsubscribe();
      abortOperations();
    };
  }, [abortOperations, client, commitSession]);

  const applyClaimResult = useCallback((
    result: HostedAccessGrant | HostedAccessDenialResponse,
    expected: HostedSessionIdentity,
  ): boolean => {
    if (!sessionIdentityMatches(currentIdentity(), expected)) return false;

    if (result.granted) {
      if (Date.parse(result.expiresAt) <= Date.now()) {
        leaseRef.current = null;
        revokeProjectSyncAuthority();
        setGateState({
          phase: 'error',
          message: 'The admission service returned an already-expired lease. Reconnect to continue.',
          requestId: result.requestId,
        });
        return false;
      }
      const current = gateStateRef.current;
      if (current.phase !== 'granted' || current.generation !== expected.generation
        || current.userId !== expected.userId || current.grant.leaseId !== result.leaseId) {
        revokeProjectSyncAuthority();
        useLibraryStore.getState().beginSyncAuthorityProjection(expected.userId);
      }
      leaseRef.current = { leaseId: result.leaseId, token: expected.accessToken };
      setBillingError(null);
      setWorkspaceActivated(true);
      setGateState({
        generation: expected.generation,
        grant: result,
        phase: 'granted',
        userId: expected.userId,
      });
      return true;
    }

    leaseRef.current = null;
    revokeProjectSyncAuthority();
    if (isCapacityDenial(result)) {
      setGateState({ capacity: result, phase: 'capacity' });
    } else {
      setGateState({
        message: denialMessage(result),
        phase: 'error',
        requestId: result.requestId,
      });
    }
    return true;
  }, [currentIdentity, revokeProjectSyncAuthority]);

  const claimAccess = useCallback(async (
    envelope: SessionEnvelope,
    options: { apply?: boolean; silent?: boolean; timeoutMs?: number } = {},
  ): Promise<HostedAccessGrant | HostedAccessDenialResponse | null> => {
    const expected = identityFor(envelope);
    if (!expected || !sessionIdentityMatches(currentIdentity(), expected)) return null;
    if (!options.silent) {
      revokeProjectSyncAuthority();
      setGateState({ phase: 'checking' });
    }
    const operation = beginOperation();

    try {
      const result = await accessSession(config, { accessToken: expected.accessToken }, {
        action: 'claim',
        clientInstanceId: clientInstanceId(),
      }, { signal: operation.controller.signal, timeoutMs: options.timeoutMs });
      if (!('granted' in result) || !sessionIdentityMatches(currentIdentity(), expected)) return null;
      if (options.apply !== false) applyClaimResult(result, expected);
      return result;
    } catch (error) {
      if (!sessionIdentityMatches(currentIdentity(), expected)) return null;
      const currentGate = gateStateRef.current;
      if (options.silent && currentGate.phase === 'granted'
        && Date.parse(currentGate.grant.expiresAt) > Date.now()) return null;
      const detail = displayError(error);
      revokeProjectSyncAuthority();
      setGateState({ phase: 'error', ...detail });
      return null;
    } finally {
      operation.finish();
    }
  }, [applyClaimResult, beginOperation, config, currentIdentity, identityFor, revokeProjectSyncAuthority]);

  const consumeBillingReturn = useCallback(() => {
    if (!billingReturnRef.current) return;
    billingReturnRef.current = null;
    try {
      window.history.replaceState(window.history.state, '', urlWithoutHostedBillingReturn(window.location.href));
    } catch {
      // The query is cosmetic; a locked-down browser may reject history updates.
    }
  }, []);

  const reconcileCheckout = useCallback(async (envelope: SessionEnvelope) => {
    const expected = identityFor(envelope);
    if (!expected || billingReconcileGenerationRef.current === expected.generation) return;
    billingReconcileGenerationRef.current = expected.generation;
    const deadline = Date.now() + BILLING_RECONCILE_DEADLINE_MS;
    setBillingNoticeText('Payment received. Confirming your subscription…');

    for (let attempt = 0; attempt < BILLING_RECONCILE_ATTEMPTS; attempt += 1) {
      if (!sessionIdentityMatches(currentIdentity(), expected)) return;
      const remaining = deadline - Date.now();
      if (remaining <= 0) break;
      const result = await claimAccess(envelope, {
        silent: attempt > 0,
        timeoutMs: Math.min(6_000, remaining),
      });
      if (!sessionIdentityMatches(currentIdentity(), expected)) return;
      if (result?.granted && result.access === 'paid') {
        setBillingNoticeText('Subscription confirmed. Pro access is active.');
        consumeBillingReturn();
        return;
      }
      if (attempt + 1 < BILLING_RECONCILE_ATTEMPTS) {
        await new Promise((resolve) => globalThis.setTimeout(resolve, Math.min(BILLING_RECONCILE_DELAY_MS, Math.max(0, deadline - Date.now()))));
      }
    }

    if (!sessionIdentityMatches(currentIdentity(), expected)) return;
    setBillingNoticeText(gateStateRef.current.phase === 'granted'
      ? 'Your payment is still processing. The active workspace will refresh subscription access automatically.'
      : 'Your payment is still processing. Use Try again shortly; access changes only after secure payment confirmation arrives.');
    consumeBillingReturn();
  }, [claimAccess, consumeBillingReturn, currentIdentity, identityFor]);

  useEffect(() => {
    if (!config.enabled || configResult.errors.length > 0) return;
    const { session } = sessionEnvelope;
    if (session === undefined) {
      setGateState({ phase: 'booting' });
    } else if (session === null) {
      leaseRef.current = null;
      setGateState({ phase: 'signed-out' });
    } else {
      const identity = identityFor(sessionEnvelope);
      // The mirrored ref, as at every other claim fence in this file: the
      // effect must read the current grant without a claim/heartbeat update
      // re-running it into a claim loop. Session generations are the trigger.
      const binding = gateStateRef.current.phase === 'granted' ? gateStateRef.current : null;
      const silent = grantIsCurrent(binding, identity);
      const billingReturn = billingReturnRef.current;
      if (billingReturn === 'success') {
        void reconcileCheckout(sessionEnvelope);
      } else {
        if (billingReturn === 'canceled' || billingReturn === 'return') {
          setBillingNoticeText(billingReturnNotice(billingReturn));
          consumeBillingReturn();
        }
        void claimAccess(sessionEnvelope, { silent });
      }
    }
  }, [claimAccess, config.enabled, configResult.errors.length, consumeBillingReturn, identityFor, reconcileCheckout, sessionEnvelope]);

  useEffect(() => {
    const identity = identityFor(sessionEnvelope);
    if (!identity || gateState.phase !== 'granted' || !grantIsCurrent(gateState, identity)) return undefined;
    const { grant } = gateState;
    const expected = identity;
    const intervalMs = Math.max(15, grant.heartbeatIntervalSeconds) * 1_000;
    let heartbeatRunning = false;

    const heartbeat = async () => {
      if (heartbeatRunning || document.visibilityState === 'hidden') return;
      heartbeatRunning = true;
      const operation = beginOperation();
      try {
        const result = await accessSession(config, { accessToken: expected.accessToken }, {
          action: 'heartbeat',
          leaseId: grant.leaseId,
        }, { signal: operation.controller.signal });
        if ('granted' in result) applyClaimResult(result, expected);
      } catch (error) {
        if (sessionIdentityMatches(currentIdentity(), expected)
          && grantIsCurrent(gateStateRef.current.phase === 'granted' ? gateStateRef.current : null, expected)
          && Date.parse(grant.expiresAt) <= Date.now()) {
          leaseRef.current = null;
          revokeProjectSyncAuthority();
          const detail = displayError(error);
          setGateState({ phase: 'error', ...detail });
        }
      } finally {
        operation.finish();
        heartbeatRunning = false;
      }
    };

    const onVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return;
      if (Date.parse(grant.expiresAt) <= Date.now()) {
        leaseRef.current = null;
        revokeProjectSyncAuthority();
        setGateState({
          phase: 'error',
          message: 'Your hosted access lease expired while the app was inactive. Reconnect to continue.',
          requestId: grant.requestId,
        });
        return;
      }
      void heartbeat();
    };
    const interval = window.setInterval(() => void heartbeat(), intervalMs);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [applyClaimResult, beginOperation, config, currentIdentity, gateState, identityFor, revokeProjectSyncAuthority, sessionEnvelope]);

  useEffect(() => {
    const identity = identityFor(sessionEnvelope);
    if (!identity || gateState.phase !== 'granted' || !grantIsCurrent(gateState, identity)) return undefined;
    const { expiresAt, leaseId, requestId } = gateState.grant;
    const expiresAtMs = Date.parse(expiresAt);
    const delayMs = Number.isFinite(expiresAtMs) ? Math.max(0, expiresAtMs - Date.now()) : 0;
    const expiryTimer = window.setTimeout(() => {
      const current = gateStateRef.current;
      if (current.phase !== 'granted' || current.generation !== identity.generation
        || current.grant.leaseId !== leaseId || current.grant.expiresAt !== expiresAt) return;
      leaseRef.current = null;
      revokeProjectSyncAuthority();
      setGateState({
        phase: 'error',
        message: 'Your hosted access lease expired before it could be renewed. Reconnect to continue.',
        requestId,
      });
    }, delayMs);

    return () => window.clearTimeout(expiryTimer);
  }, [gateState, identityFor, revokeProjectSyncAuthority, sessionEnvelope]);

  const retryAccess = useCallback(async () => {
    if (sessionEnvelope.session) {
      await claimAccess(sessionEnvelope);
      return;
    }
    if (!client) return;
    setGateState({ phase: 'booting' });
    const { data, error } = await client.auth.getSession();
    if (error) {
      setGateState({ message: error.message, phase: 'error', requestId: null });
      return;
    }
    commitSession(data.session);
  }, [claimAccess, client, commitSession, sessionEnvelope]);

  const releaseLease = useCallback(async (lease = leaseRef.current, timeoutMs = SIGN_OUT_RELEASE_TIMEOUT_MS) => {
    if (!lease) return;
    try {
      await accessSession(config, { accessToken: lease.token }, {
        action: 'release',
        leaseId: lease.leaseId,
      }, { keepalive: true, timeoutMs });
    } catch {
      // Lease expiry is the safety net if a release request cannot reach the server.
    }
  }, [config]);

  const performSignOut = useCallback(async (eraseLocalData: boolean) => {
    if (signOutBusy) return;
    setSignOutBusy(true);
    const lease = leaseRef.current;
    leaseRef.current = null;
    // Invalidate the session generation before waiting for the best-effort
    // release so delayed claims, heartbeats, and redirects cannot win the race.
    getProjectSyncBackend()?.invalidateForAuthChange();
    commitSession(null);
    if (eraseLocalData) {
      setWorkspaceActivated(false);
      await Promise.resolve();
    }
    try {
      await releaseLease(lease);
    } finally {
      try {
        await clearLocalAuthSession(client);
      } finally {
        commitSession(null);
        setBillingBusy(null);
        setBillingError(null);
        setBillingNoticeText(null);
        if (eraseLocalData) {
          const eraseResult = await eraseLocalWorkspaceData();
          volatileClientInstanceId = null;
          if (!eraseResult.complete) {
            setBillingNoticeText('Signed out, but this browser could not erase every local database. Close other GIMPshop tabs and clear this site’s browser data before sharing the device.');
          }
        }
        setSignOutPromptOpen(false);
        setSignOutBusy(false);
      }
    }
  }, [client, commitSession, releaseLease, signOutBusy]);

  const signOut = useCallback(async () => {
    setSignOutPromptOpen(true);
  }, []);

  const startBilling = useCallback(async (kind: 'checkout' | 'portal') => {
    const expected = identityFor(sessionEnvelope);
    if (!expected) return;
    if (kind === 'portal' && !grantIsCurrent(gateState.phase === 'granted' ? gateState : null, expected)) {
      setBillingError('Reconnect to hosted access before opening billing settings.');
      return;
    }
    setBillingBusy(kind);
    setBillingError(null);
    const operation = beginOperation();
    try {
      let response;
      try {
        response = kind === 'checkout'
          ? await createCheckoutSession(config, { accessToken: expected.accessToken }, billingReturnUrl(kind), { signal: operation.controller.signal })
          : await createBillingPortalSession(config, { accessToken: expected.accessToken }, billingReturnUrl(kind), { signal: operation.controller.signal });
      } catch (error) {
        if (kind !== 'checkout' || !(error instanceof HostedApiError) || !error.details.portalRequired) throw error;
        setBillingBusy('portal');
        response = await createBillingPortalSession(config, { accessToken: expected.accessToken }, billingReturnUrl('portal'), { signal: operation.controller.signal });
      }
      if (!sessionIdentityMatches(currentIdentity(), expected)) return;
      window.location.assign(response.url);
    } catch (error) {
      if (!sessionIdentityMatches(currentIdentity(), expected)) return;
      setBillingError(displayError(error).message);
      setBillingBusy(null);
    } finally {
      operation.finish();
    }
  }, [beginOperation, config, currentIdentity, gateState, identityFor, sessionEnvelope]);

  const deleteAccount = useCallback(async (confirmationEmail: string): Promise<boolean> => {
    const expected = identityFor(sessionEnvelope);
    const email = sessionEnvelope.session?.user.email?.trim() ?? '';
    const binding = gateStateRef.current.phase === 'granted' ? gateStateRef.current : null;
    if (!expected || !email || !grantIsCurrent(binding, expected)) {
      setBillingError('Reconnect to hosted access before deleting this account.');
      return false;
    }
    if (confirmationEmail.trim().toLowerCase() !== email.toLowerCase()) {
      setBillingError('Type the signed-in email address exactly to confirm account deletion.');
      return false;
    }
    setDeleteBusy(true);
    setBillingError(null);
    const operation = beginOperation();
    try {
      const result = await deleteHostedAccount(
        config,
        { accessToken: expected.accessToken },
        confirmationEmail,
        { signal: operation.controller.signal, timeoutMs: 30_000 },
      );
      if (!result.deleted || !sessionIdentityMatches(currentIdentity(), expected)) return false;
      getProjectSyncBackend()?.invalidateForAuthChange();
      const syncCleanupComplete = await clearProjectSyncConsentsV1(expected.userId)
        .then((cleanup) => cleanup.complete, () => false);
      commitSession(null);
      try {
        await clearLocalAuthSession(client);
      } finally {
        setBillingNoticeText(syncCleanupComplete
          ? 'Hosted account deleted. Saved Library projects stay in this browser; erasing the local workspace clears session data but keeps them, so delete them from the Library if you want them gone.'
          : 'Hosted account deleted, but this browser could not clear every Cloud backup setting. Close other GIMPshop tabs and retry local workspace erase before sharing the device.');
      }
      return true;
    } catch (error) {
      if (sessionIdentityMatches(currentIdentity(), expected)) setBillingError(displayError(error).message);
      return false;
    } finally {
      operation.finish();
      setDeleteBusy(false);
    }
  }, [beginOperation, client, commitSession, config, currentIdentity, identityFor, sessionEnvelope]);

  useEffect(() => {
    if (sessionEnvelope.session === null && !signOutBusy && signOutPromptOpen) {
      setSignOutPromptOpen(false);
    }
  }, [sessionEnvelope.session, signOutBusy, signOutPromptOpen]);

  const sessionIdentity = identityFor(sessionEnvelope);
  const grantBinding = gateState.phase === 'granted' ? gateState : null;
  const currentGrant = grantIsCurrent(grantBinding, sessionIdentity) ? grantBinding.grant : null;

  // Expose the live Supabase client as an opaque accessor so the cloud-backup
  // layer can obtain it without pulling supabase-js types into the eager bundle.
  // Consumers narrow the returned value via `asSyncClient`.
  const getSyncClient = useMemo<(() => unknown) | null>(
    () => (client ? () => client : null),
    [client],
  );
  const userId = sessionEnvelope.session?.user.id ?? null;

  const contextValue = useMemo<HostedAccessContextValue>(() => ({
    billingBusy,
    config,
    deleteAccount,
    deleteBusy,
    enabled: config.enabled,
    error: billingError,
    grant: currentGrant,
    userId,
    getSyncClient,
    openBillingPortal: () => startBilling('portal'),
    retryAccess,
    signOutBusy,
    signOut,
    startCheckout: () => startBilling('checkout'),
    userEmail: sessionEnvelope.session?.user.email ?? null,
  }), [billingBusy, billingError, config, currentGrant, deleteAccount, deleteBusy, getSyncClient, retryAccess, sessionEnvelope.session?.user.email, signOut, signOutBusy, startBilling, userId]);

  if (!config.enabled) {
    return <HostedAccessContext.Provider value={contextValue}>{children}</HostedAccessContext.Provider>;
  }

  if (configResult.errors.length > 0) {
    return <HostedConfigurationError errors={configResult.errors} supportEmail={config.supportEmail} />;
  }

  const blocked = currentGrant === null;
  let blockingScreen: ReactNode = null;
  if (gateState.phase === 'signed-out') {
    blockingScreen = <HostedSignIn
      client={client}
      notice={billingNoticeText}
      privacyUrl={config.privacyUrl}
      supportEmail={config.supportEmail}
      termsUrl={config.termsUrl}
      turnstileSiteKey={config.turnstileSiteKey}
    />;
  } else if (gateState.phase === 'capacity') {
    blockingScreen = (
        <HostedCapacityScreen
          billingBusy={billingBusy === 'checkout'}
          capacity={gateState.capacity}
          error={billingError}
          notice={billingNoticeText}
          onRetry={retryAccess}
          onSignOut={signOut}
          onSubscribe={() => startBilling('checkout')}
          privacyUrl={config.privacyUrl}
          termsUrl={config.termsUrl}
          userEmail={sessionEnvelope.session?.user.email ?? null}
        />
    );
  } else if (gateState.phase === 'error') {
    blockingScreen = (
      <HostedErrorScreen
        message={gateState.message}
        notice={billingNoticeText}
        onRetry={retryAccess}
        onSignOut={signOut}
        requestId={gateState.requestId}
        supportEmail={config.supportEmail}
      />
    );
  } else {
    blockingScreen = <HostedLoadingScreen checking={gateState.phase === 'checking'} />;
  }

  return (
    <HostedAccessContext.Provider value={contextValue}>
      <div
        aria-hidden={blocked || undefined}
        className="h-full"
        ref={(element) => {
          workspaceRef.current = element;
          if (element) element.inert = blocked;
        }}
      >
        <EditorNoticeContentContext.Provider value={!blocked && billingNoticeText ? (
          <BillingReturnToast message={billingNoticeText} onDismiss={() => setBillingNoticeText(null)} />
        ) : null}>
          {workspaceActivated ? children : null}
        </EditorNoticeContentContext.Provider>
      </div>
      {currentGrant && grantBinding && sessionIdentity && userId && getSyncClient ? (
        <ProjectSyncController
          getSyncClient={getSyncClient}
          isAuthorityCurrent={isProjectSyncAuthorityCurrent}
          leaseId={currentGrant.leaseId}
          sessionGeneration={sessionIdentity.generation}
          userId={userId}
        />
      ) : null}
      {/*
        * The gate is mounted ABOVE `AppShell` (see `App.tsx`), and `AppShell` is
        * where the editor's `TooltipProvider` lives — so nothing the gate renders
        * itself has a provider above it. Shared primitives reach for one:
        * `Dialog` wraps its close affordance in a `Tooltip`, which throws
        * `Tooltip must be used within TooltipProvider` and drops hosted sign-out
        * into the error boundary before the Erase choice can appear (R61).
        * Give the gate's own surfaces their own provider. `children` stays
        * outside it so `AppShell` keeps owning the editor's tooltip behaviour.
        * Radix's provider renders no DOM node, so the sibling order the blocking
        * overlay and the dialog rely on is unchanged.
        */}
      <TooltipProvider>
        {blocked ? <HostedBlockingOverlay announcement={blockingAnnouncement(gateState)}>{blockingScreen}</HostedBlockingOverlay> : null}
        <SignOutChoiceDialog
          busy={signOutBusy}
          onCancel={() => setSignOutPromptOpen(false)}
          onConfirm={(erase: boolean) => void performSignOut(erase)}
          open={signOutPromptOpen}
        />
      </TooltipProvider>
    </HostedAccessContext.Provider>
  );
}

function blockingAnnouncement(state: GateState): string {
  if (state.phase === 'signed-out') return 'Sign in is required before the editor can be used.';
  if (state.phase === 'capacity') return 'All free workspaces are active. You can retry or subscribe.';
  if (state.phase === 'error') return state.message;
  return state.phase === 'checking' ? 'Checking hosted workspace access.' : 'Securing hosted workspace access.';
}

function HostedBlockingOverlay({ announcement, children }: { announcement: string; children: ReactNode }) {
  const overlayRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const target = overlayRef.current?.querySelector<HTMLElement>('input, button, [href], [tabindex]:not([tabindex="-1"])');
    (target ?? overlayRef.current)?.focus();
  }, [announcement]);

  return (
    <div
      aria-label="Hosted access required"
      aria-modal="true"
      className="fixed inset-0 z-40 bg-app"
      ref={overlayRef}
      role="dialog"
      tabIndex={-1}
    >
      <p aria-live="assertive" className="sr-only" role="status">{announcement}</p>
      {children}
    </div>
  );
}

function SignOutChoiceDialog({ busy, onCancel, onConfirm, open }: {
  busy: boolean;
  onCancel: () => void;
  onConfirm: (eraseLocalData: boolean) => void;
  open: boolean;
}) {
  return (
    <Dialog
      description="Choose what happens to the workspace data that exists only in this browser."
      dismissable={!busy}
      onOpenChange={(next) => {
        if (!next && !busy) onCancel();
      }}
      open={open}
      role="alertdialog"
      showCloseButton={!busy}
      title="Sign Out of This Browser?"
    >
      <div className="mt-3 rounded border border-border bg-input p-3 text-[11px] leading-5 text-secondary">
        <strong className="text-primary">Shared-browser warning:</strong> keeping the local workspace means the next person who signs in on this browser can see open documents and crash-recovery snapshots.
      </div>
      <div className="mt-4 grid gap-2">
        <button
          className="focus-ring inline-flex min-h-10 items-center justify-center rounded border border-border bg-panel-raised px-3 text-[11px] font-medium text-primary hover:bg-hover disabled:opacity-60"
          disabled={busy}
          onClick={() => onConfirm(false)}
          type="button"
        >
          {busy ? 'Signing out…' : 'Keep local workspace and sign out'}
        </button>
        <button
          className="focus-ring inline-flex min-h-10 items-center justify-center rounded border border-danger bg-panel px-3 text-[11px] font-medium text-primary hover:bg-hover disabled:opacity-60"
          disabled={busy}
          onClick={() => onConfirm(true)}
          type="button"
        >
          Erase local workspace and sign out
        </button>
      </div>
      <p className="mt-3 text-[10px] leading-4 text-muted">
        Erase removes the in-memory editor, recovery snapshots, automation history, presets, recents (including their thumbnails and remembered file access), and GIMPshop preferences from this browser. Saved Library projects are kept — delete those from the Library if you also want them gone. Export anything you need first; this cannot be undone.
      </p>
    </Dialog>
  );
}

function HostedFrame({ children }: { children: ReactNode }) {
  return (
    <main className="relative flex h-full min-h-[540px] w-full items-center justify-center overflow-auto bg-app px-4 py-8 text-primary">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 opacity-60 [background-image:radial-gradient(circle_at_50%_0%,color-mix(in_srgb,var(--accent)_24%,transparent),transparent_42%)]" />
      <div className="relative w-full max-w-[470px] overflow-hidden rounded-lg border border-border bg-panel shadow-2xl shadow-black/40">
        <header className="flex items-center gap-3 border-b border-border bg-panel-raised px-5 py-4">
          <div className="grid h-9 w-9 place-items-center rounded-lg border border-accent-muted bg-accent-muted text-accent-hover">
            <Box aria-hidden="true" className="h-5 w-5" />
          </div>
          <div>
            <div className="text-[15px] font-semibold">GIMPshop Web</div>
            <div className="text-[11px] text-secondary">Private pixels · hosted access</div>
          </div>
        </header>
        <div className="p-5 sm:p-6">{children}</div>
      </div>
    </main>
  );
}

function HostedLoadingScreen({ checking }: { checking: boolean }) {
  return (
    <HostedFrame>
      <div aria-live="polite" className="flex flex-col items-center py-8 text-center" role="status">
        <LoaderCircle aria-hidden="true" className="h-8 w-8 animate-spin text-accent" />
        <h1 className="mt-4 text-[19px] font-semibold">{checking ? 'Finding an available workspace' : 'Securing your workspace'}</h1>
        <p className="mt-2 max-w-[330px] text-[12px] leading-5 text-secondary">
          Your images stay in this browser. We only check sign-in, capacity, and subscription status.
        </p>
      </div>
    </HostedFrame>
  );
}

function HostedSignIn({ client, notice, privacyUrl, supportEmail, termsUrl, turnstileSiteKey }: {
  client: SupabaseClient | null;
  notice: string | null;
  privacyUrl: string;
  supportEmail: string | null;
  termsUrl: string;
  turnstileSiteKey: string;
}) {
  const [email, setEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaReset, setCaptchaReset] = useState(0);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!client || !email.trim() || !captchaToken) return;
    setSubmitting(true);
    setError(null);
    try {
      const redirectTo = new URL(import.meta.env.BASE_URL, window.location.href).toString();
      const result = await client.auth.signInWithOtp({
        email: email.trim(),
        options: { captchaToken, emailRedirectTo: redirectTo, shouldCreateUser: true },
      });
      if (result.error) throw result.error;
      setSentTo(email.trim());
    } catch (submitError) {
      setError(displayError(submitError).message);
      setCaptchaToken(null);
      setCaptchaReset((value) => value + 1);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <HostedFrame>
      {sentTo ? (
        <div aria-live="polite" className="text-center">
          <div className="mx-auto grid h-11 w-11 place-items-center rounded-full bg-accent-muted text-accent-hover">
            <Mail aria-hidden="true" className="h-5 w-5" />
          </div>
          <h1 className="mt-4 text-[19px] font-semibold">Check your email</h1>
          <p className="mt-2 text-[12px] leading-5 text-secondary">
            We sent a secure sign-in link to <strong className="text-primary">{sentTo}</strong>.
          </p>
          <p className="mt-3 rounded border border-border bg-input px-3 py-2 text-[11px] leading-4 text-muted">
            You can close this tab after opening the link. The link expires automatically.
          </p>
          <button className="focus-ring mt-5 rounded px-3 py-2 text-[12px] text-secondary hover:bg-hover hover:text-primary" onClick={() => setSentTo(null)} type="button">
            Use a different email
          </button>
        </div>
      ) : (
        <>
          {notice ? <p aria-live="polite" className="mb-4 rounded border border-accent-muted bg-accent-surface px-3 py-2 text-[11px] text-secondary" role="status">{notice}</p> : null}
          <div className="flex items-start gap-3">
            <LockKeyhole aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-accent" />
            <div>
              <h1 className="text-[19px] font-semibold">Open your editing workspace</h1>
              <p className="mt-1 text-[12px] leading-5 text-secondary">
                Sign in by email. The first 10 active users edit free; a subscription guarantees access when those seats are full.
              </p>
            </div>
          </div>
          <form className="mt-5" onSubmit={submit}>
            <label className="block text-[11px] font-medium text-secondary" htmlFor="hosted-sign-in-email">Email address</label>
            <input
              autoComplete="email"
              autoFocus
              className="focus-ring mt-1.5 h-10 w-full rounded border border-border bg-input px-3 text-[13px] text-primary placeholder:text-muted hover:border-accent-muted"
              id="hosted-sign-in-email"
              onChange={(event) => setEmail(event.target.value)}
              placeholder="you@example.com"
              required
              type="email"
              value={email}
            />
            {error ? <p className="mt-2 rounded border border-danger bg-danger-surface px-2 py-1.5 text-[11px] leading-4 text-primary" role="alert">{error}</p> : null}
            <div className="mt-3 min-h-[65px] overflow-hidden rounded border border-border bg-input p-2">
              <TurnstileChallenge key={captchaReset} onTokenChange={setCaptchaToken} siteKey={turnstileSiteKey} />
            </div>
            <button
              className="focus-ring mt-3 inline-flex h-10 w-full items-center justify-center gap-2 rounded bg-action ring-1 ring-inset ring-action-border px-4 text-[12px] font-semibold text-white hover:bg-action-hover disabled:cursor-wait disabled:opacity-60"
              disabled={submitting || !captchaToken}
              type="submit"
            >
              {submitting ? <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" /> : <Mail aria-hidden="true" className="h-4 w-4" />}
              {submitting ? 'Sending secure link…' : captchaToken ? 'Continue with email' : 'Complete the security check'}
            </button>
          </form>
          <p className="mt-3 text-center text-[10px] leading-4 text-muted">
            By continuing, you agree to the <a className="text-accent-hover hover:underline" href={termsUrl} rel="noreferrer" target="_blank">Terms</a> and acknowledge the <a className="text-accent-hover hover:underline" href={privacyUrl} rel="noreferrer" target="_blank">Privacy Notice</a>.
          </p>
          <div className="mt-5 grid grid-cols-2 gap-2 text-[10px] leading-4 text-muted">
            <div className="flex gap-1.5 rounded border border-border bg-input p-2.5"><ShieldCheck aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" />Images stay local</div>
            <div className="flex gap-1.5 rounded border border-border bg-input p-2.5"><Clock3 aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" />Seats release automatically</div>
          </div>
          {supportEmail ? <p className="mt-4 text-center text-[10px] text-muted">Need help? <a className="text-accent-hover hover:underline" href={`mailto:${supportEmail}`}>{supportEmail}</a></p> : null}
        </>
      )}
    </HostedFrame>
  );
}

function HostedCapacityScreen({
  billingBusy,
  capacity,
  error,
  notice,
  onRetry,
  onSignOut,
  onSubscribe,
  privacyUrl,
  termsUrl,
  userEmail,
}: {
  billingBusy: boolean;
  capacity: HostedCapacityResponse;
  error: string | null;
  notice: string | null;
  onRetry: () => Promise<void>;
  onSignOut: () => Promise<void>;
  onSubscribe: () => Promise<void>;
  privacyUrl: string;
  termsUrl: string;
  userEmail: string | null;
}) {
  return (
    <HostedFrame>
      <div className="flex items-start gap-3">
        <div className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-accent-muted text-accent-hover"><Users aria-hidden="true" className="h-5 w-5" /></div>
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-accent-hover">Free capacity reached</p>
          <h1 className="mt-1 text-[19px] font-semibold">All {capacity.freeSeatLimit} free workspaces are active</h1>
        </div>
      </div>
      <p className="mt-4 text-[12px] leading-5 text-secondary">
        Free seats reopen automatically when someone leaves. Upgrade now for guaranteed access without waiting.
      </p>
      <div className="mt-4 rounded-lg border border-accent-muted bg-accent-surface p-4">
        <div className="flex items-baseline justify-between gap-3">
          <span className="text-[14px] font-semibold">Pro access</span>
          <span className="text-[11px] font-semibold text-accent-hover">Current price in checkout</span>
        </div>
        <ul className="mt-3 space-y-2 text-[11px] text-secondary">
          {['Guaranteed access when free seats are full', 'Secure Stripe checkout and self-service billing', 'The same private, local-only image processing'].map((item) => (
            <li className="flex gap-2" key={item}><Check aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-accent" />{item}</li>
          ))}
        </ul>
      </div>
      {notice ? <p aria-live="polite" className="mt-3 rounded border border-accent-muted bg-accent-surface px-3 py-2 text-[11px] text-secondary" role="status">{notice}</p> : null}
      {error ? <p className="mt-3 rounded border border-danger bg-danger-surface px-3 py-2 text-[11px] leading-4 text-primary" role="alert">{error}</p> : null}
      <button
        className="focus-ring mt-4 inline-flex h-10 w-full items-center justify-center gap-2 rounded bg-action ring-1 ring-inset ring-action-border px-4 text-[12px] font-semibold text-white hover:bg-action-hover disabled:cursor-wait disabled:opacity-60"
        disabled={billingBusy}
        onClick={() => void onSubscribe()}
        type="button"
      >
        {billingBusy ? <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" /> : <CreditCard aria-hidden="true" className="h-4 w-4" />}
        {billingBusy ? 'Opening secure checkout…' : 'Get guaranteed access'}
      </button>
      <p className="mt-2 text-center text-[10px] leading-4 text-muted">
        Review the current price, taxes, and renewal terms in secure Stripe Checkout before paying. See the <a className="text-accent-hover hover:underline" href={termsUrl} rel="noreferrer" target="_blank">Terms</a> and <a className="text-accent-hover hover:underline" href={privacyUrl} rel="noreferrer" target="_blank">Privacy Notice</a>.
      </p>
      <div className="mt-3 flex items-center justify-between gap-3">
        <button className="focus-ring inline-flex items-center gap-1.5 rounded px-2 py-1.5 text-[11px] text-secondary hover:bg-hover hover:text-primary" onClick={() => void onRetry()} type="button"><RefreshCw aria-hidden="true" className="h-3.5 w-3.5" />Try a free seat again</button>
        <button className="focus-ring inline-flex items-center gap-1.5 rounded px-2 py-1.5 text-[11px] text-muted hover:bg-hover hover:text-primary" onClick={() => void onSignOut()} type="button"><LogOut aria-hidden="true" className="h-3.5 w-3.5" />Sign out</button>
      </div>
      <p className="mt-4 truncate text-center text-[10px] text-muted">Signed in as {userEmail ?? 'your account'} · Request {capacity.requestId}</p>
    </HostedFrame>
  );
}

function HostedErrorScreen({ message, notice, onRetry, onSignOut, requestId, supportEmail }: {
  message: string;
  notice: string | null;
  onRetry: () => Promise<void>;
  onSignOut: () => Promise<void>;
  requestId: string | null;
  supportEmail: string | null;
}) {
  return (
    <HostedFrame>
      <div className="text-center">
        <CircleAlert aria-hidden="true" className="mx-auto h-9 w-9 text-danger" />
        <h1 className="mt-3 text-[19px] font-semibold">Workspace access needs attention</h1>
        {/*
         * A checkout return that fails its admission claim lands here, and the
         * billing notice is the only sentence that tells a user who has just
         * paid that the payment arrived — the deadline wording even names the
         * Try again button that exists on this screen alone. The two sibling
         * blocking screens already receive it; this one used to drop it.
         */}
        {notice ? <p aria-live="polite" className="mt-3 rounded border border-accent-muted bg-accent-surface px-3 py-2 text-[11px] text-secondary" role="status">{notice}</p> : null}
        <p className="mt-2 text-[12px] leading-5 text-secondary">{message}</p>
        <button className="focus-ring mt-5 inline-flex h-9 items-center justify-center gap-2 rounded bg-action ring-1 ring-inset ring-action-border px-4 text-[12px] font-semibold text-white hover:bg-action-hover" onClick={() => void onRetry()} type="button"><RefreshCw aria-hidden="true" className="h-4 w-4" />Try again</button>
        <button className="focus-ring ml-2 inline-flex h-9 items-center justify-center gap-2 rounded border border-border bg-input px-4 text-[12px] text-secondary hover:bg-hover hover:text-primary" onClick={() => void onSignOut()} type="button"><LogOut aria-hidden="true" className="h-4 w-4" />Sign out</button>
        {requestId ? <p className="mt-4 text-[10px] text-muted">Support request ID: {requestId}</p> : null}
        {supportEmail ? <p className="mt-1 text-[10px] text-muted"><a className="text-accent-hover hover:underline" href={`mailto:${supportEmail}`}>Contact support</a></p> : null}
      </div>
    </HostedFrame>
  );
}

function HostedConfigurationError({ errors, supportEmail }: { errors: string[]; supportEmail: string | null }) {
  return (
    <HostedFrame>
      <div>
        <div className="flex items-start gap-3">
          <CircleAlert aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-danger" />
          <div>
            <h1 className="text-[19px] font-semibold">Hosted access is not configured</h1>
            <p className="mt-1 text-[12px] leading-5 text-secondary">This production build is intentionally failing closed.</p>
          </div>
        </div>
        <ul className="mt-4 space-y-2 rounded border border-danger bg-danger-surface p-3 text-[11px] text-secondary">
          {errors.map((error) => <li key={error}>• {error}</li>)}
        </ul>
        <p className="mt-4 text-[11px] leading-5 text-muted">Follow <code className="rounded bg-input px-1.5 py-0.5 text-secondary">docs/HOSTED_DEPLOYMENT.md</code>, then rebuild. Never put the service-role or Stripe secret in a VITE_ variable.</p>
        {supportEmail ? <p className="mt-2 text-[11px]"><a className="text-accent-hover hover:underline" href={`mailto:${supportEmail}`}>Contact {supportEmail}</a></p> : null}
      </div>
    </HostedFrame>
  );
}

interface TurnstileApi {
  remove: (widgetId: string) => void;
  render: (container: HTMLElement, options: {
    callback: (token: string) => void;
    'error-callback': () => void;
    'expired-callback': () => void;
    'timeout-callback': () => void;
    sitekey: string;
    size: 'flexible';
    theme: 'dark';
  }) => string;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let turnstileScriptPromise: Promise<void> | null = null;

function loadTurnstileScript(): Promise<void> {
  if (window.turnstile) return Promise.resolve();
  if (turnstileScriptPromise) return turnstileScriptPromise;

  turnstileScriptPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[data-gimpshop-turnstile]');
    existing?.remove();
    const script = document.createElement('script');
    const onLoad = () => {
      if (window.turnstile) resolve();
      else reject(new Error('The security check loaded without its verification API.'));
    };
    const onError = () => {
      script.remove();
      reject(new Error('The security check could not be loaded.'));
    };
    script.addEventListener('load', onLoad, { once: true });
    script.addEventListener('error', onError, { once: true });
    script.async = true;
    script.defer = true;
    script.dataset.gimpshopTurnstile = 'true';
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    document.head.appendChild(script);
  }).catch((error: unknown) => {
    turnstileScriptPromise = null;
    throw error;
  });

  return turnstileScriptPromise;
}

function TurnstileChallenge({ onTokenChange, siteKey }: {
  onTokenChange: (token: string | null) => void;
  siteKey: string;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [retryGeneration, setRetryGeneration] = useState(0);

  useEffect(() => {
    let active = true;
    let widgetId: string | null = null;
    onTokenChange(null);
    setLoadError(null);

    void loadTurnstileScript().then(() => {
      if (!active || !containerRef.current || !window.turnstile) return;
      widgetId = window.turnstile.render(containerRef.current, {
        callback: (token) => {
          setLoadError(null);
          onTokenChange(token);
        },
        'error-callback': () => {
          onTokenChange(null);
          setLoadError('Security check failed. Refresh it or try again.');
        },
        'expired-callback': () => {
          onTokenChange(null);
          setLoadError('Security check expired. Run it again to continue.');
        },
        'timeout-callback': () => {
          onTokenChange(null);
          setLoadError('Security check timed out. Check your connection and retry.');
        },
        sitekey: siteKey,
        size: 'flexible',
        theme: 'dark',
      });
    }).catch((error: unknown) => {
      if (active) setLoadError(displayError(error).message);
    });

    return () => {
      active = false;
      onTokenChange(null);
      if (widgetId && window.turnstile) window.turnstile.remove(widgetId);
    };
  }, [onTokenChange, retryGeneration, siteKey]);

  return (
    <div>
      <div aria-label="Security verification" ref={containerRef} role="group" />
      {loadError ? (
        <div className="px-1 py-2 text-center">
          <p className="rounded border border-danger bg-danger-surface px-2 py-1 text-[10px] leading-4 text-primary" role="alert">{loadError}</p>
          <button className="focus-ring mt-1 rounded px-2 py-1 text-[10px] text-accent-hover hover:bg-hover" onClick={() => setRetryGeneration((value) => value + 1)} type="button">Retry security check</button>
        </div>
      ) : null}
    </div>
  );
}
