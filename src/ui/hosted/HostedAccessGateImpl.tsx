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
  CircleAlert,
  Clock,
  CreditCard,
  HardDrive,
  Lock,
  LogOut,
  Mail,
  RefreshCw,
  ShieldCheck,
  TriangleAlert,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { APP_NAME, APP_SHORT_NAME } from '@/lib/brand';
import { Trash2 } from '@/ui/icons/startupIcons';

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
import { tabbableElementsIn, trapModalTabKey } from '@/ui/primitives/modalFocusTrap';
import {
  DIALOG_ACTION_HEIGHT_CLASS,
  DIALOG_CANCEL_BUTTON_CLASS,
  DIALOG_PRIMARY_LIFT_CLASS,
  DIALOG_SUBMIT_BUTTON_CLASS,
} from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS, DialogChecklist, DialogDetails, DialogIconTile, type DialogTone } from '@/ui/primitives/dialogParts';
import { DialogChoiceCards } from '@/ui/primitives/dialogChoiceParts';
import { useOptionalCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { EDITOR_NOTICE_CLASS, EDITOR_NOTICE_MESSAGE_CLASS, EditorNoticeContentContext } from '@/ui/layout/EditorNoticeSeat';

import { HostedAccessContext, type HostedAccessContextValue } from './HostedAccessContext';
import ProjectSyncController from './ProjectSyncController';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { TEXT_FIELD_CLASS } from '@/ui/primitives/textFieldClass';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';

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
      <button aria-label="Dismiss billing notice" className="btn btn-ghost focus-ring mo-press pointer-events-auto shrink-0 rounded px-2 font-medium text-secondary hover:bg-button-fill hover:text-primary [@media(pointer:coarse)]:h-11" onClick={onDismiss} type="button">Dismiss</button>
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
            setBillingNoticeText(`Signed out, but some things are still in this browser: ${eraseResult.remaining.join(', ')}. Close other ${APP_SHORT_NAME} tabs, then clear this site’s data in your browser settings before sharing the device. That also deletes your saved projects.`);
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
        // Shown on the sign-in page, which covers the editor: it may name nothing that needs the editor open.
        setBillingNoticeText('Your account is deleted. Your projects are still in this browser; sign in to open or delete them.'
          + (syncCleanupComplete ? '' : ' Some Cloud backup settings could not be cleared here; without the account they do nothing.'));
      }
      return true;
    } catch (error) {
      if (sessionIdentityMatches(currentIdentity(), expected)) {
        // The app stopped waiting, the service may not have: whether the account is still there is unknown here.
        // Signing in creates an account where there is none, so it is no way to find out.
        setBillingError(error instanceof HostedApiError && error.code === 'request_timeout'
          ? 'This takes longer than usual and may still finish. If you are asked to sign in again in the next few minutes, '
            + 'your account is gone. Signing in then would make a new one.'
          : displayError(error).message);
      }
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
      {blocked ? <HostedBlockingOverlay announcement={blockingAnnouncement(gateState)}>{blockingScreen}</HostedBlockingOverlay> : null}
      <SignOutChoiceDialog
        busy={signOutBusy}
        onCancel={() => setSignOutPromptOpen(false)}
        onConfirm={(erase: boolean) => void performSignOut(erase)}
        open={signOutPromptOpen}
      />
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
    const target = tabbableElementsIn(overlayRef.current)[0] ?? overlayRef.current;
    target?.focus();
  }, [announcement]);

  return (
    <div
      aria-label="Hosted access required"
      aria-modal="true"
      className="fixed inset-0 z-cover bg-app"
      onKeyDown={(event) => {
        trapModalTabKey(event, overlayRef.current);
      }}
      ref={overlayRef}
      role="dialog"
      tabIndex={-1}
    >
      <p aria-live="assertive" className="sr-only" role="status">{announcement}</p>
      {children}
    </div>
  );
}

type SignOutWorkspaceChoice = 'keep' | 'erase';

const SIGN_OUT_CHOICES = [
  {
    value: 'keep' as const,
    label: 'Keep local workspace',
    hint: 'Documents and recovery stay in this browser.',
    icon: HardDrive,
  },
  {
    value: 'erase' as const,
    label: 'Erase local workspace',
    hint: 'Deletes everything here except saved projects.',
    icon: Trash2,
  },
] as const;

const SIGN_OUT_DANGER_BUTTON_CLASS =
  `btn btn-solid btn-danger focus-ring-danger mo-press ${DIALOG_ACTION_HEIGHT_CLASS} inline-flex items-center justify-center rounded border border-transparent bg-danger-action px-3 text-[12px] font-medium text-white ${DIALOG_PRIMARY_LIFT_CLASS} transition-[color,background-color,box-shadow,transform] duration-[var(--motion-fast)] ease-pro hover:bg-danger-action-hover`;

const HOSTED_PRIMARY_BUTTON_CLASS =
  `btn btn-solid focus-ring mo-press inline-flex h-10 w-full items-center justify-center gap-2 rounded border border-action-border bg-action px-4 text-[13px] font-medium text-on-action ${DIALOG_PRIMARY_LIFT_CLASS} transition-[color,background-color,box-shadow,transform] duration-[var(--motion-fast)] ease-pro hover:bg-action-hover`;

const PRO_ACCESS_FACTS = [
  { label: 'Guaranteed access when free seats are full', tone: 'success' as const },
  { label: 'Secure Stripe checkout and self-service billing', tone: 'success' as const },
  { label: 'The same editor: your photos are edited on your device', tone: 'success' as const },
] as const;

function SignOutChoiceDialog({ busy, onCancel, onConfirm, open }: {
  busy: boolean;
  onCancel: () => void;
  onConfirm: (eraseLocalData: boolean) => void;
  open: boolean;
}) {
  const [choice, setChoice] = useState<SignOutWorkspaceChoice>('keep');
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setChoice('keep');
  }
  const erasing = choice === 'erase';

  return (
    <Dialog
      dismissable={!busy}
      footer={(
        <>
          <button
            className={DIALOG_CANCEL_BUTTON_CLASS}
            disabled={busy}
            onClick={onCancel}
            type="button"
          >
            Cancel
          </button>
          <button
            className={erasing ? SIGN_OUT_DANGER_BUTTON_CLASS : DIALOG_SUBMIT_BUTTON_CLASS}
            disabled={busy}
            onClick={() => onConfirm(erasing)}
            type="button"
          >
            {busy
              ? 'Signing out…'
              : erasing
                ? 'Erase local workspace and sign out'
                : 'Keep local workspace and sign out'}
          </button>
        </>
      )}
      icon={LogOut}
      onOpenChange={(next) => {
        if (!next && !busy) onCancel();
      }}
      open={open}
      role="alertdialog"
      showCloseButton={!busy}
      subtitle="Choose what happens to local workspace data."
      surfaceWidthClass="w-[min(460px,calc(100vw-24px))]"
      title="Sign Out of This Browser?"
      tone="warn"
    >
      <div className="flex flex-col gap-4">
        <DialogChoiceCards
          choices={SIGN_OUT_CHOICES}
          label="Local workspace"
          onChange={setChoice}
          value={choice}
        />
        <div className="flex items-start gap-2.5 rounded-floating border border-warn-border bg-warn-surface px-3 py-2.5 text-[12px] leading-5 text-primary">
          <TriangleAlert aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-warn" strokeWidth={2} />
          <p>
            <strong className="font-semibold text-primary">Shared-browser warning:</strong> keeping the local workspace means the next person who signs in on this browser can see open documents and crash-recovery snapshots.
          </p>
        </div>
        <DialogDetails summary="What gets erased">
          <p className="rounded-floating bg-control-fill px-3 py-2.5 text-[11px] leading-5 text-secondary">
            Erase deletes from this browser: open photos and their undo history, crash recovery copies, runs with their prepared photos and activity, photo previews and cutouts, imported originals of photos you removed from projects, Ask conversations and what Ask remembers, saved looks, reference pictures, Check Consistency results, presets, brand kits, export destinations and folder access, recents, AI provider keys, and your preferences.
          </p>
          <p className="mt-2 rounded-floating bg-control-fill px-3 py-2.5 text-[11px] leading-5 text-secondary">
            Saved projects stay, with their photos, edits, saved versions, films and any original files imported into them. Delete those from the Library if you also want them gone. Downloaded on-device models and the app’s own files stay too; they hold nothing of yours. Photo files and exports on your computer are never touched.
          </p>
          <p className="mt-2 px-3 text-[11px] leading-5 text-secondary">
            Close other {APP_SHORT_NAME} tabs first, and export anything you need. This cannot be undone.
          </p>
        </DialogDetails>
      </div>
    </Dialog>
  );
}

function HostedFrame({
  children,
  footer,
  icon,
  subtitle,
  title,
  tone = 'tool',
}: {
  children: ReactNode;
  footer?: ReactNode;
  icon?: LucideIcon;
  subtitle?: string;
  title?: string;
  tone?: DialogTone;
}) {
  return (
    <main className="relative flex h-full min-h-[540px] w-full items-center justify-center overflow-auto bg-app px-4 py-8 text-primary">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 opacity-60 [background-image:radial-gradient(circle_at_50%_0%,color-mix(in_srgb,var(--accent)_24%,transparent),transparent_42%)]" />
      <div className="relative flex w-full max-w-[460px] flex-col overflow-hidden rounded-dialog bg-elevated text-primary [box-shadow:var(--shadow-dialog)]">
        {title ? (
          <header className="flex items-start gap-3 px-6 pb-0 pt-5">
            {icon ? <DialogIconTile icon={icon} tone={tone} /> : null}
            <div className="min-w-0 flex-1">
              <h1 className="text-[20px] font-semibold leading-6 text-primary">{title}</h1>
              {subtitle ? <p className="mt-0.5 text-[12px] leading-4 text-secondary">{subtitle}</p> : null}
            </div>
          </header>
        ) : null}
        <div className="px-6 py-5">{children}</div>
        {footer ? (
          <footer className="flex items-center justify-between gap-2 border-t border-hairline bg-dialog-footer px-6 py-3">
            {footer}
          </footer>
        ) : null}
      </div>
    </main>
  );
}

function HostedLoadingScreen({ checking }: { checking: boolean }) {
  return (
    <HostedFrame
      footer={(
        <p className="w-full text-center text-[11px] leading-4 text-muted">
          {APP_NAME} · Private pixels, hosted access
        </p>
      )}
    >
      <div aria-live="polite" className="flex flex-col items-center py-6 text-center" role="status">
        <span aria-hidden="true" className="flex h-12 w-12 items-center justify-center rounded-full bg-accent-surface text-accent">
          <BusyMark size={24} />
        </span>
        <h1 className="mt-4 text-[20px] font-semibold leading-6 text-primary">
          {checking ? 'Finding an available workspace' : 'Securing your workspace'}
        </h1>
        <p className="mt-2 max-w-[330px] text-[12px] leading-5 text-secondary">
          We are checking your sign-in, the free seats and your subscription. Your photos are edited in this browser. They leave it only if you send one or turn on Cloud backup.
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

  if (sentTo) {
    return (
      <HostedFrame
        footer={(
          <div className="flex w-full justify-end">
            <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={() => setSentTo(null)} type="button">
              Use a different email
            </button>
          </div>
        )}
        icon={Mail}
        subtitle={`${APP_NAME} · Sign-in link sent`}
        title="Check your email"
        tone="success"
      >
        <div aria-live="polite" className="flex flex-col gap-3">
          <p className="text-[13px] leading-5 text-secondary">
            We sent a secure sign-in link to <strong className="font-medium text-primary">{sentTo}</strong>.
          </p>
          <p className="rounded-floating bg-control-fill px-3 py-2.5 text-[12px] leading-5 text-secondary">
            You can close this tab after opening the link. The link expires automatically.
          </p>
        </div>
      </HostedFrame>
    );
  }

  return (
    <HostedFrame
      footer={supportEmail ? (
        <p className="w-full text-center text-[11px] leading-4 text-muted">
          Need help?{' '}
          <a className="focus-ring rounded text-primary underline underline-offset-2 hover:decoration-2" href={`mailto:${supportEmail}`}>
            {supportEmail}
          </a>
        </p>
      ) : undefined}
      icon={Lock}
      subtitle={`${APP_NAME} · Private pixels, hosted access`}
      title="Open your editing workspace"
      tone="tool"
    >
      {notice ? (
        <p aria-live="polite" className="mb-4 rounded-floating border border-accent-muted bg-accent-surface px-3 py-2 text-[12px] leading-5 text-primary" role="status">
          {notice}
        </p>
      ) : null}
      <p className="text-[12px] leading-5 text-secondary">
        Sign in by email. The first 10 active users edit free; a subscription guarantees access when those seats are full.
      </p>
      <form className="mt-4" onSubmit={submit}>
        <label className={`block ${DIALOG_SECTION_LABEL_CLASS}`} htmlFor="hosted-sign-in-email">
          Email address
        </label>
        <input
          autoComplete="email"
          autoFocus
          className={TEXT_FIELD_CLASS.dialog + ' mt-1.5'}
          id="hosted-sign-in-email"
          onChange={(event) => setEmail(event.target.value)}
          placeholder="you@example.com"
          required
          type="email"
          value={email}
        />
        {error ? (
          <p className="mt-2 rounded-floating border border-danger bg-danger-surface px-3 py-2 text-[11px] leading-4 text-primary" role="alert">
            {error}
          </p>
        ) : null}
        <div className="mt-3 min-h-[65px] overflow-hidden rounded-floating bg-control-fill p-2 shadow-[inset_0_0_0_1px_var(--hairline)]">
          <TurnstileChallenge key={captchaReset} onTokenChange={setCaptchaToken} siteKey={turnstileSiteKey} />
        </div>
        <button
          className={`mt-3 ${HOSTED_PRIMARY_BUTTON_CLASS}`}
          disabled={submitting || !captchaToken}
          type="submit"
        >
          {submitting ? <span aria-hidden="true" className="inline-flex h-4 w-4 items-center justify-center"><BusyMark size={16} /></span> : <Mail aria-hidden="true" className="h-4 w-4" />}
          <SteadyLabel busy={submitting} rest={captchaToken ? 'Continue with email' : 'Complete the security check'} working="Sending secure link…" />
        </button>
      </form>
      <p className="mt-3 text-center text-[11px] leading-4 text-muted">
        By continuing, you agree to the{' '}
        <a className="focus-ring rounded text-primary underline underline-offset-2 hover:decoration-2" href={termsUrl} rel="noreferrer" target="_blank">Terms</a>
        {' '}and acknowledge the{' '}
        <a className="focus-ring rounded text-primary underline underline-offset-2 hover:decoration-2" href={privacyUrl} rel="noreferrer" target="_blank">Privacy Notice</a>.
      </p>
      <div className="mt-4 grid grid-cols-2 gap-2 text-[11px] leading-4 text-secondary">
        <div className="flex items-center gap-2 rounded-floating bg-control-fill px-3 py-2.5">
          <ShieldCheck aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-accent" strokeWidth={2} />
          <span>Edits run on your device</span>
        </div>
        <div className="flex items-center gap-2 rounded-floating bg-control-fill px-3 py-2.5">
          <Clock aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-accent" strokeWidth={2} />
          <span>Seats release automatically</span>
        </div>
      </div>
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
    <HostedFrame
      footer={(
        <>
          <button
            className={`${DIALOG_CANCEL_BUTTON_CLASS} inline-flex items-center gap-1.5`}
            onClick={() => void onRetry()}
            type="button"
          >
            <RefreshCw aria-hidden="true" className="h-3.5 w-3.5" />
            Try a free seat again
          </button>
          <button
            className={`${DIALOG_CANCEL_BUTTON_CLASS} inline-flex items-center gap-1.5`}
            onClick={() => void onSignOut()}
            type="button"
          >
            <LogOut aria-hidden="true" className="h-3.5 w-3.5" />
            Sign out
          </button>
        </>
      )}
      icon={Users}
      subtitle={`Free capacity reached · ${APP_NAME}`}
      title={`All ${capacity.freeSeatLimit} free workspaces are active`}
      tone="warn"
    >
      <p className="text-[12px] leading-5 text-secondary">
        Free seats reopen automatically when someone leaves. Upgrade now for guaranteed access without waiting.
      </p>
      <div className="mt-4">
        <div className="mb-2 flex items-baseline justify-between gap-3">
          <span className={DIALOG_SECTION_LABEL_CLASS}>Pro access</span>
          <span className="text-[11px] font-medium text-accent-hover">Current price in checkout</span>
        </div>
        <DialogChecklist facts={PRO_ACCESS_FACTS} label="Pro access benefits" />
      </div>
      {notice ? (
        <p aria-live="polite" className="mt-3 rounded-floating border border-accent-muted bg-accent-surface px-3 py-2 text-[12px] leading-5 text-primary" role="status">
          {notice}
        </p>
      ) : null}
      {error ? (
        <p className="mt-3 rounded-floating border border-danger bg-danger-surface px-3 py-2 text-[11px] leading-4 text-primary" role="alert">
          {error}
        </p>
      ) : null}
      <button
        className={`mt-4 ${HOSTED_PRIMARY_BUTTON_CLASS}`}
        disabled={billingBusy}
        onClick={() => void onSubscribe()}
        type="button"
      >
        {billingBusy ? <span aria-hidden="true" className="inline-flex h-4 w-4 items-center justify-center"><BusyMark size={16} /></span> : <CreditCard aria-hidden="true" className="h-4 w-4" />}
        <SteadyLabel busy={billingBusy} rest="Get guaranteed access" working="Opening secure checkout…" />
      </button>
      <p className="mt-2.5 text-center text-[11px] leading-4 text-muted">
        Review the current price, taxes, and renewal terms in secure Stripe Checkout before paying. See the{' '}
        <a className="focus-ring rounded text-primary underline underline-offset-2 hover:decoration-2" href={termsUrl} rel="noreferrer" target="_blank">Terms</a>
        {' '}and{' '}
        <a className="focus-ring rounded text-primary underline underline-offset-2 hover:decoration-2" href={privacyUrl} rel="noreferrer" target="_blank">Privacy Notice</a>.
      </p>
      <div className="mt-3">
        <DialogDetails summary="Account & support details">
          <div className="space-y-1 rounded-floating bg-control-fill px-3 py-2 text-[11px] leading-4 text-secondary">
            <p className="truncate">Signed in as <span className="text-primary">{userEmail ?? 'your account'}</span></p>
            <p className="break-all font-mono text-muted">Request {capacity.requestId}</p>
          </div>
        </DialogDetails>
      </div>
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
    <HostedFrame
      footer={(
        <>
          {supportEmail ? (
            <a className="focus-ring mr-auto rounded px-1 py-0.5 text-[12px] text-primary underline underline-offset-2 hover:decoration-2" href={`mailto:${supportEmail}`}>
              Contact support
            </a>
          ) : null}
          <div className="ml-auto flex items-center gap-2">
            <button
              className={`${DIALOG_CANCEL_BUTTON_CLASS} inline-flex items-center justify-center gap-1.5`}
              onClick={() => void onSignOut()}
              type="button"
            >
              <LogOut aria-hidden="true" className="h-3.5 w-3.5" />
              Sign out
            </button>
            <button
              className={`${DIALOG_SUBMIT_BUTTON_CLASS} inline-flex items-center justify-center gap-1.5`}
              onClick={() => void onRetry()}
              type="button"
            >
              <RefreshCw aria-hidden="true" className="h-3.5 w-3.5" />
              Try again
            </button>
          </div>
        </>
      )}
      icon={CircleAlert}
      subtitle={`${APP_NAME} · Hosted access`}
      title="Workspace access needs attention"
      tone="danger"
    >
      {/*
       * A checkout return that fails its admission claim lands here, and the
       * billing notice is the only sentence that tells a user who has just
       * paid that the payment arrived — the deadline wording even names the
       * Try again button that exists on this screen alone. The two sibling
       * blocking screens already receive it; this one used to drop it.
       */}
      {notice ? (
        <p aria-live="polite" className="mb-3 rounded-floating border border-accent-muted bg-accent-surface px-3 py-2 text-[12px] leading-5 text-primary" role="status">
          {notice}
        </p>
      ) : null}
      <p className="text-[13px] leading-5 text-secondary">{message}</p>
      {requestId ? (
        <div className="mt-4">
          <DialogDetails summary="Support details">
            <p className="break-all rounded-floating bg-control-fill px-3 py-2 font-mono text-[11px] leading-4 text-secondary">
              Support request ID: {requestId}
            </p>
          </DialogDetails>
        </div>
      ) : null}
    </HostedFrame>
  );
}

function HostedConfigurationError({ errors, supportEmail }: { errors: string[]; supportEmail: string | null }) {
  return (
    <HostedFrame
      footer={supportEmail ? (
        <p className="w-full text-center text-[11px] leading-4 text-muted">
          <a className="focus-ring rounded text-primary underline underline-offset-2 hover:decoration-2" href={`mailto:${supportEmail}`}>
            Contact {supportEmail}
          </a>
        </p>
      ) : undefined}
      icon={CircleAlert}
      subtitle="This production build is intentionally failing closed."
      title="Hosted access is not configured"
      tone="danger"
    >
      <DialogChecklist
        facts={errors.map((error) => ({ glyph: CircleAlert, label: error, tone: 'danger' as const }))}
        label="Hosted configuration issues"
      />
      <p className="mt-4 text-[11px] leading-5 text-muted">
        Follow <code className="rounded bg-control-fill px-1.5 py-0.5 text-secondary">docs/HOSTED_DEPLOYMENT.md</code>, then rebuild. Never put the service-role or Stripe secret in a VITE_ variable.
      </p>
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
          <p className="rounded border border-danger bg-danger-surface px-2.5 py-1.5 text-[11px] leading-4 text-primary" role="alert">{loadError}</p>
          <button className="btn btn-ghost focus-ring mo-press mt-1.5 rounded px-2.5 py-1 text-[11px] font-medium text-accent-hover transition-colors duration-150 ease-pro hover:bg-button-fill" onClick={() => setRetryGeneration((value) => value + 1)} type="button">Retry security check</button>
        </div>
      ) : null}
    </div>
  );
}
