import {
  createContext,
  useCallback,
  useContext,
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
  Sparkles,
  Trash2,
  Users,
} from 'lucide-react';

import {
  accessSession,
  createBillingPortalSession,
  createCheckoutSession,
  deleteHostedAccount,
} from '@/lib/hosted/api';
import { hostedAccessConfig, type HostedAccessConfig } from '@/lib/hosted/config';
import { eraseLocalWorkspaceData } from '@/lib/hosted/localPrivacy';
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

type GateState =
  | { phase: 'booting' | 'checking' | 'signed-out' }
  | { phase: 'capacity'; capacity: HostedCapacityResponse }
  | { phase: 'error'; message: string; requestId: string | null }
  | ({ phase: 'granted' } & HostedGrantBinding);

interface SessionEnvelope {
  generation: number;
  session: Session | null | undefined;
}

interface HostedAccessContextValue {
  billingBusy: 'checkout' | 'portal' | null;
  config: HostedAccessConfig;
  deleteAccount: (confirmationEmail: string) => Promise<boolean>;
  deleteBusy: boolean;
  enabled: boolean;
  error: string | null;
  grant: HostedAccessGrant | null;
  openBillingPortal: () => Promise<void>;
  retryAccess: () => Promise<void>;
  signOutBusy: boolean;
  signOut: () => Promise<void>;
  startCheckout: () => Promise<void>;
  userEmail: string | null;
}

const HostedAccessContext = createContext<HostedAccessContextValue | null>(null);
const CLIENT_INSTANCE_STORAGE_KEY = 'gimpshop.hosted.client-instance.v1';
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

function billingReturnUrl(intent: 'checkout' | 'portal'): string {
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

export function HostedAccessGate({ children }: { children: ReactNode }) {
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

  const commitSession = useCallback((nextSession: Session | null) => {
    const previous = sessionEnvelopeRef.current;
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
  }, [abortOperations]);

  useEffect(() => {
    if (!client) return undefined;
    let active = true;
    let authEventSeen = false;

    const { data } = client.auth.onAuthStateChange((_event, nextSession) => {
      if (!active) return;
      authEventSeen = true;
      commitSession(nextSession);
    });

    void client.auth.getSession().then(({ data, error }) => {
      if (!active || authEventSeen) return;
      if (error) {
        commitSession(null);
        setGateState({ phase: 'error', message: error.message, requestId: null });
        return;
      }
      commitSession(data.session);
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
        setGateState({
          phase: 'error',
          message: 'The admission service returned an already-expired lease. Reconnect to continue.',
          requestId: result.requestId,
        });
        return false;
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
  }, [currentIdentity]);

  const claimAccess = useCallback(async (
    envelope: SessionEnvelope,
    options: { apply?: boolean; silent?: boolean; timeoutMs?: number } = {},
  ): Promise<HostedAccessGrant | HostedAccessDenialResponse | null> => {
    const expected = identityFor(envelope);
    if (!expected || !sessionIdentityMatches(currentIdentity(), expected)) return null;
    if (!options.silent) setGateState({ phase: 'checking' });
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
      setGateState({ phase: 'error', ...detail });
      return null;
    } finally {
      operation.finish();
    }
  }, [applyClaimResult, beginOperation, config, currentIdentity, identityFor]);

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
      const binding = gateState.phase === 'granted' ? gateState : null;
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
  // gateState is intentionally read but not a dependency: claim/heartbeat updates
  // must not create a claim loop. Session generations are the trigger.
  // eslint-disable-next-line react-hooks/exhaustive-deps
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
        if (sessionIdentityMatches(currentIdentity(), expected) && Date.parse(grant.expiresAt) <= Date.now()) {
          leaseRef.current = null;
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
  }, [applyClaimResult, beginOperation, config, currentIdentity, gateState, identityFor, sessionEnvelope]);

  useEffect(() => {
    const identity = identityFor(sessionEnvelope);
    if (!identity || gateState.phase !== 'granted' || !grantIsCurrent(gateState, identity)) return undefined;
    const { expiresAt, leaseId, requestId } = gateState.grant;
    const expiresAtMs = Date.parse(expiresAt);
    const delayMs = Number.isFinite(expiresAtMs) ? Math.max(0, expiresAtMs - Date.now()) : 0;
    const expiryTimer = window.setTimeout(() => {
      leaseRef.current = null;
      setGateState((current) => {
        if (current.phase !== 'granted' || current.generation !== identity.generation
          || current.grant.leaseId !== leaseId
          || current.grant.expiresAt !== expiresAt) return current;
        return {
          phase: 'error',
          message: 'Your hosted access lease expired before it could be renewed. Reconnect to continue.',
          requestId,
        };
      });
    }, delayMs);

    return () => window.clearTimeout(expiryTimer);
  }, [gateState, identityFor, sessionEnvelope]);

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
            setBillingNoticeText('Signed out, but this browser could not erase every recovery database. Close other GIMPshop tabs and clear this site’s browser data before sharing the device.');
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
      commitSession(null);
      try {
        await clearLocalAuthSession(client);
      } finally {
        setBillingNoticeText('Hosted account deleted. Local documents remain in this browser until you erase or export them.');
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

  const contextValue = useMemo<HostedAccessContextValue>(() => ({
    billingBusy,
    config,
    deleteAccount,
    deleteBusy,
    enabled: config.enabled,
    error: billingError,
    grant: currentGrant,
    openBillingPortal: () => startBilling('portal'),
    retryAccess,
    signOutBusy,
    signOut,
    startCheckout: () => startBilling('checkout'),
    userEmail: sessionEnvelope.session?.user.email ?? null,
  }), [billingBusy, billingError, config, currentGrant, deleteAccount, deleteBusy, retryAccess, sessionEnvelope.session?.user.email, signOut, signOutBusy, startBilling]);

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
        {workspaceActivated ? children : null}
      </div>
      {blocked ? <HostedBlockingOverlay announcement={blockingAnnouncement(gateState)}>{blockingScreen}</HostedBlockingOverlay> : null}
      {!blocked && billingNoticeText ? (
        <div aria-live="polite" className="fixed left-1/2 top-12 z-40 max-w-[520px] -translate-x-1/2 rounded-md border border-accent-muted bg-panel-raised px-4 py-2 text-[11px] text-secondary shadow-lg" role="status">
          {billingNoticeText}
          <button aria-label="Dismiss billing notice" className="focus-ring ml-3 rounded px-1.5 py-0.5 text-muted hover:bg-hover hover:text-primary" onClick={() => setBillingNoticeText(null)} type="button">Dismiss</button>
        </div>
      ) : null}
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
      title="Sign out of this browser?"
    >
      <div className="mt-3 rounded border border-border bg-input p-3 text-[11px] leading-5 text-secondary">
        <strong className="text-primary">Shared-browser warning:</strong> keeping the local workspace means the next person who signs in on this browser can see open documents and crash-recovery snapshots.
      </div>
      <div className="mt-4 grid gap-2">
        <button
          className="focus-ring inline-flex min-h-10 items-center justify-center rounded-md border border-border bg-panel-raised px-3 text-[11px] font-medium text-primary hover:bg-hover disabled:opacity-60"
          disabled={busy}
          onClick={() => onConfirm(false)}
          type="button"
        >
          {busy ? 'Signing out…' : 'Keep local workspace and sign out'}
        </button>
        <button
          className="focus-ring inline-flex min-h-10 items-center justify-center rounded-md border border-danger/60 bg-danger/10 px-3 text-[11px] font-medium text-danger hover:bg-danger/20 disabled:opacity-60"
          disabled={busy}
          onClick={() => onConfirm(true)}
          type="button"
        >
          Erase local workspace and sign out
        </button>
      </div>
      <p className="mt-3 text-[10px] leading-4 text-muted">
        Erase removes the in-memory editor, recovery snapshots, presets, recents, and GIMPshop preferences from this browser. Export anything you need first; this cannot be undone.
      </p>
    </Dialog>
  );
}

export function useHostedAccess(): HostedAccessContextValue {
  const value = useContext(HostedAccessContext);
  if (!value) throw new Error('useHostedAccess must be used inside HostedAccessGate.');
  return value;
}

function HostedFrame({ children }: { children: ReactNode }) {
  return (
    <main className="relative flex h-full min-h-[540px] w-full items-center justify-center overflow-auto bg-app px-4 py-8 text-primary">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 opacity-60 [background-image:radial-gradient(circle_at_50%_0%,color-mix(in_srgb,var(--accent)_24%,transparent),transparent_42%)]" />
      <div className="relative w-full max-w-[470px] overflow-hidden rounded-xl border border-border bg-panel shadow-2xl shadow-black/40">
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
        <h1 className="mt-4 text-[18px] font-semibold">{checking ? 'Finding an available workspace' : 'Securing your workspace'}</h1>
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
          {notice ? <p aria-live="polite" className="mb-4 rounded border border-accent-muted bg-accent-muted/10 px-3 py-2 text-[11px] text-secondary" role="status">{notice}</p> : null}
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
              className="focus-ring mt-1.5 h-10 w-full rounded-md border border-border bg-input px-3 text-[13px] text-primary placeholder:text-muted hover:border-accent-muted"
              id="hosted-sign-in-email"
              onChange={(event) => setEmail(event.target.value)}
              placeholder="you@example.com"
              required
              type="email"
              value={email}
            />
            {error ? <p className="mt-2 text-[11px] text-danger" role="alert">{error}</p> : null}
            <div className="mt-3 min-h-[65px] overflow-hidden rounded border border-border bg-input p-2">
              <TurnstileChallenge key={captchaReset} onTokenChange={setCaptchaToken} siteKey={turnstileSiteKey} />
            </div>
            <button
              className="focus-ring mt-3 inline-flex h-10 w-full items-center justify-center gap-2 rounded-md bg-accent px-4 text-[12px] font-semibold text-white hover:bg-accent-hover disabled:cursor-wait disabled:opacity-60"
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
            <div className="flex gap-1.5 rounded border border-border bg-input/60 p-2.5"><ShieldCheck aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" />Images stay local</div>
            <div className="flex gap-1.5 rounded border border-border bg-input/60 p-2.5"><Clock3 aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" />Seats release automatically</div>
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
      <div className="mt-4 rounded-lg border border-accent-muted bg-accent-muted/15 p-4">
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
      {notice ? <p aria-live="polite" className="mt-3 rounded border border-accent-muted bg-accent-muted/10 px-3 py-2 text-[11px] text-secondary" role="status">{notice}</p> : null}
      {error ? <p className="mt-3 rounded border border-danger/50 bg-danger/10 px-3 py-2 text-[11px] text-danger" role="alert">{error}</p> : null}
      <button
        className="focus-ring mt-4 inline-flex h-10 w-full items-center justify-center gap-2 rounded-md bg-accent px-4 text-[12px] font-semibold text-white hover:bg-accent-hover disabled:cursor-wait disabled:opacity-60"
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

function HostedErrorScreen({ message, onRetry, onSignOut, requestId, supportEmail }: {
  message: string;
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
        <p className="mt-2 text-[12px] leading-5 text-secondary">{message}</p>
        <button className="focus-ring mt-5 inline-flex h-9 items-center justify-center gap-2 rounded-md bg-accent px-4 text-[12px] font-semibold text-white hover:bg-accent-hover" onClick={() => void onRetry()} type="button"><RefreshCw aria-hidden="true" className="h-4 w-4" />Try again</button>
        <button className="focus-ring ml-2 inline-flex h-9 items-center justify-center gap-2 rounded-md border border-border bg-input px-4 text-[12px] text-secondary hover:bg-hover hover:text-primary" onClick={() => void onSignOut()} type="button"><LogOut aria-hidden="true" className="h-4 w-4" />Sign out</button>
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
            <h1 className="text-[18px] font-semibold">Hosted access is not configured</h1>
            <p className="mt-1 text-[12px] leading-5 text-secondary">This production build is intentionally failing closed.</p>
          </div>
        </div>
        <ul className="mt-4 space-y-2 rounded border border-danger/40 bg-danger/10 p-3 text-[11px] text-secondary">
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
      <div aria-label="Security verification" ref={containerRef} />
      {loadError ? (
        <div className="px-1 py-2 text-center">
          <p className="text-[10px] text-danger" role="alert">{loadError}</p>
          <button className="focus-ring mt-1 rounded px-2 py-1 text-[10px] text-accent-hover hover:bg-hover" onClick={() => setRetryGeneration((value) => value + 1)} type="button">Retry security check</button>
        </div>
      ) : null}
    </div>
  );
}

export function HostedAccountButton() {
  const hosted = useHostedAccess();
  const [open, setOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [confirmationEmail, setConfirmationEmail] = useState('');
  const [understandsLocalFiles, setUnderstandsLocalFiles] = useState(false);
  if (!hosted.enabled || !hosted.grant) return null;

  const paid = hosted.grant.access === 'paid';
  const emailMatches = Boolean(
    hosted.userEmail
    && confirmationEmail.trim().toLowerCase() === hosted.userEmail.trim().toLowerCase(),
  );
  const confirmDeletion = async () => {
    if (!emailMatches || !understandsLocalFiles) return;
    if (await hosted.deleteAccount(confirmationEmail)) setDeleteOpen(false);
  };
  return (
    <>
      <button
        aria-label={`Hosted account. ${paid ? 'Pro subscriber' : 'Free seat'}.`}
        className="focus-ring mr-2 inline-flex h-7 shrink-0 items-center gap-1.5 rounded border border-border bg-input px-2 text-[10px] text-secondary hover:bg-hover hover:text-primary"
        onClick={() => setOpen(true)}
        type="button"
      >
        {paid ? <Sparkles aria-hidden="true" className="h-3.5 w-3.5 text-accent" /> : <ShieldCheck aria-hidden="true" className="h-3.5 w-3.5 text-accent" />}
        <span className="hidden min-[1260px]:inline">{paid ? 'Pro' : `${hosted.grant.activeFreeSeats}/${hosted.grant.freeSeatLimit} free`}</span>
      </button>
      <Dialog
        description={hosted.userEmail ?? 'Signed-in hosted account'}
        onOpenChange={setOpen}
        open={open}
        title="Hosted account"
      >
        <div className="flex items-center justify-between rounded border border-border bg-input px-3 py-3">
          <div>
            <div className="text-[12px] font-medium">{paid ? 'Pro access' : 'Free active seat'}</div>
            <div className="mt-0.5 text-[10px] text-muted">{paid ? 'Guaranteed admission' : `${hosted.grant.activeFreeSeats} of ${hosted.grant.freeSeatLimit} free seats active`}</div>
          </div>
          <span className="rounded-full bg-accent-muted px-2 py-1 text-[10px] font-semibold text-accent-hover">{paid ? 'PAID' : 'FREE'}</span>
        </div>
        {hosted.error ? <p className="mt-3 text-[11px] text-danger" role="alert">{hosted.error}</p> : null}
        <button
          className="focus-ring mt-4 inline-flex h-9 w-full items-center justify-center gap-2 rounded bg-accent px-3 text-[11px] font-semibold text-white hover:bg-accent-hover disabled:opacity-60"
          disabled={hosted.billingBusy !== null}
          onClick={() => void (paid ? hosted.openBillingPortal() : hosted.startCheckout())}
          type="button"
        >
          {hosted.billingBusy ? <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" /> : <CreditCard aria-hidden="true" className="h-4 w-4" />}
          {paid ? 'Manage subscription' : 'Review Pro options'}
        </button>
        {!paid ? <p className="mt-2 text-[10px] leading-4 text-muted">The current price, taxes, and renewal terms are shown by Stripe before you pay.</p> : null}
        <div className="mt-3 flex items-center justify-between border-t border-border pt-3">
          <button
            className="focus-ring inline-flex items-center gap-1.5 rounded px-3 py-2 text-[11px] text-danger hover:bg-danger/10 disabled:opacity-60"
            disabled={hosted.deleteBusy || hosted.signOutBusy}
            onClick={() => {
              setOpen(false);
              setConfirmationEmail('');
              setUnderstandsLocalFiles(false);
              setDeleteOpen(true);
            }}
            type="button"
          ><Trash2 aria-hidden="true" className="h-3.5 w-3.5" />Delete account</button>
          <button className="focus-ring inline-flex items-center gap-1.5 rounded px-3 py-2 text-[11px] text-muted hover:bg-hover hover:text-primary disabled:opacity-60" disabled={hosted.signOutBusy} onClick={() => {
            setOpen(false);
            void hosted.signOut();
          }} type="button"><LogOut aria-hidden="true" className="h-3.5 w-3.5" />{hosted.signOutBusy ? 'Signing out…' : 'Sign out'}</button>
        </div>
      </Dialog>
      <Dialog
        description="Permanently delete the hosted identity and billing link for this account."
        dismissable={!hosted.deleteBusy}
        onOpenChange={(next) => {
          if (!hosted.deleteBusy) setDeleteOpen(next);
        }}
        open={deleteOpen}
        role="alertdialog"
        showCloseButton={!hosted.deleteBusy}
        title="Delete hosted account?"
      >
        <div className="mt-3 rounded border border-danger/50 bg-danger/10 p-3 text-[11px] leading-5 text-secondary">
          <strong className="text-danger">This cannot be undone.</strong> Active billing is cleaned up before the hosted account is removed. If provider cleanup fails, your account stays signed in so you can retry or contact support.
        </div>
        <p className="mt-3 text-[11px] leading-5 text-secondary">
          Your pixels and documents were never uploaded. Deleting the hosted account does <strong className="text-primary">not</strong> erase open documents, exports, or crash-recovery data in this browser.
        </p>
        <label className="mt-4 block text-[11px] font-medium text-secondary" htmlFor="hosted-delete-confirmation-email">
          Type {hosted.userEmail ?? 'your signed-in email'} to confirm
        </label>
        <input
          autoComplete="off"
          className="focus-ring mt-1.5 h-10 w-full rounded-md border border-border bg-input px-3 text-[13px] text-primary placeholder:text-muted"
          disabled={hosted.deleteBusy}
          id="hosted-delete-confirmation-email"
          onChange={(event) => setConfirmationEmail(event.target.value)}
          spellCheck={false}
          type="email"
          value={confirmationEmail}
        />
        <label className="mt-3 flex cursor-pointer items-start gap-2 text-[10px] leading-4 text-secondary">
          <input
            checked={understandsLocalFiles}
            className="mt-0.5"
            disabled={hosted.deleteBusy}
            onChange={(event) => setUnderstandsLocalFiles(event.target.checked)}
            type="checkbox"
          />
          I understand local-only documents are not deleted automatically and will remain on this browser.
        </label>
        {hosted.error ? <p className="mt-3 text-[11px] text-danger" role="alert">{hosted.error}</p> : null}
        <button
          className="focus-ring mt-4 inline-flex h-10 w-full items-center justify-center gap-2 rounded-md bg-danger px-3 text-[11px] font-semibold text-white hover:bg-red-500 disabled:cursor-not-allowed disabled:opacity-50"
          disabled={hosted.deleteBusy || !emailMatches || !understandsLocalFiles}
          onClick={() => void confirmDeletion()}
          type="button"
        >
          {hosted.deleteBusy ? <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" /> : <Trash2 aria-hidden="true" className="h-4 w-4" />}
          {hosted.deleteBusy ? 'Deleting hosted account…' : 'Permanently delete hosted account'}
        </button>
      </Dialog>
    </>
  );
}
