// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';


const hostedMocks = vi.hoisted(() => ({
  accessSession: vi.fn(),
  createBillingPortalSession: vi.fn(),
  createCheckoutSession: vi.fn(),
  createClient: vi.fn(),
  clearProjectSyncConsentsV1: vi.fn(),
  deleteHostedAccount: vi.fn(),
  eraseLocalWorkspaceData: vi.fn(),
  hostedAccessConfig: vi.fn(),
  syncController: vi.fn(),
}));

vi.mock('@supabase/supabase-js', () => ({
  createClient: hostedMocks.createClient,
}));

vi.mock('@/lib/hosted/api', () => ({
  accessSession: hostedMocks.accessSession,
  createBillingPortalSession: hostedMocks.createBillingPortalSession,
  createCheckoutSession: hostedMocks.createCheckoutSession,
  deleteHostedAccount: hostedMocks.deleteHostedAccount,
}));

vi.mock('@/lib/hosted/config', () => ({
  hostedAccessConfig: hostedMocks.hostedAccessConfig,
}));

vi.mock('@/lib/hosted/localPrivacy', () => ({
  eraseLocalWorkspaceData: hostedMocks.eraseLocalWorkspaceData,
}));

vi.mock('@/lib/library/libraryDb', () => ({
  clearProjectSyncConsentsV1: hostedMocks.clearProjectSyncConsentsV1,
}));

vi.mock('./ProjectSyncController', () => ({
  default: (props: unknown) => {
    hostedMocks.syncController(props);
    return 'Project sync active';
  },
}));

import type { HostedAccessConfig } from '@/lib/hosted/config';
import { billingReturnNotice } from '@/lib/hosted/sessionState';
import { HostedApiError, type HostedAccessGrant, type HostedCapacityResponse } from '@/lib/hosted/types';
import { dialogCloseMeta } from '@/lib/shell/dialogMeta';
import { registerProjectSyncBackend, type ProjectSyncBackend } from '@/state/libraryStore';
import { CanvasActionsProvider, useCanvasActionsRegistry, type CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { EditorNoticeContentContext } from '@/ui/layout/EditorNoticeSeat';

import { useHostedAccess } from './HostedAccessContext';
import HostedAccessGateImpl from './HostedAccessGateImpl';

interface TestSession {
  access_token: string;
  user: {
    email: string;
    id: string;
  };
}

type AuthStateListener = (event: string, session: TestSession | null) => void;
type SessionResult = {
  data: { session: TestSession | null };
  error: Error | null;
};

const validConfig: HostedAccessConfig = {
  billingPriceLabel: '$9 / month',
  enabled: true,
  privacyUrl: 'https://privacy.test/policy',
  supabaseAnonKey: 'test-public-key-with-no-live-credential',
  supabaseUrl: 'https://supabase.hosted-ui.test',
  supportEmail: 'support@gimpshop.test',
  termsUrl: 'https://terms.test/terms',
  turnstileSiteKey: 'test-turnstile-site-key',
};

const signedInSession: TestSession = {
  access_token: 'test-session-token',
  user: { email: 'artist@gimpshop.test', id: 'user-test-1' },
};

function accessGrant(overrides: Partial<HostedAccessGrant> = {}): HostedAccessGrant {
  return {
    access: 'paid',
    activeFreeSeats: 4,
    expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
    freeSeatLimit: 10,
    granted: true,
    heartbeatIntervalSeconds: 30,
    leaseId: '02b2b048-11ff-4d0d-bdf8-d8d10688cf18',
    requestId: 'request-granted',
    ...overrides,
  };
}

function capacityDenial(): HostedCapacityResponse {
  return {
    activeFreeSeats: 10,
    checkoutRequired: true,
    freeSeatLimit: 10,
    granted: false,
    heartbeatIntervalSeconds: 30,
    reason: 'free_capacity_reached',
    requestId: 'request-capacity',
  };
}

function installClient(result: Promise<SessionResult> | SessionResult) {
  let authListener: AuthStateListener | null = null;
  const unsubscribe = vi.fn();
  const signInWithOtp = vi.fn(async () => ({ data: {}, error: null }));
  const signOut = vi.fn(async () => ({ error: null }));
  const auth = {
    getSession: vi.fn(() => Promise.resolve(result)),
    onAuthStateChange: vi.fn((listener: AuthStateListener) => {
      authListener = listener;
      return { data: { subscription: { unsubscribe } } };
    }),
    signInWithOtp,
    signOut,
  };
  const client = { auth };
  hostedMocks.createClient.mockReturnValue(client);
  return {
    auth,
    client,
    emitAuth: (session: TestSession | null) => authListener?.('SIGNED_IN', session),
    signInWithOtp,
    signOut,
    unsubscribe,
  };
}

function WorkspaceProbe() {
  const access = useHostedAccess();
  return (
    <div>
      <p>Editor workspace</p>
      <p>{access.grant ? `${access.grant.access} access for ${access.userEmail}` : 'No current grant'}</p>
    </div>
  );
}

function GateActionProbe() {
  const access = useHostedAccess();
  return (
    <div>
      <p role="status">Billing state: {access.billingBusy ?? 'idle'}</p>
      {access.error ? <p role="alert">{access.error}</p> : null}
      <button onClick={() => void access.startCheckout()} type="button">Start checkout</button>
      <button onClick={() => void access.openBillingPortal()} type="button">Open billing portal</button>
      <button onClick={() => void access.signOut()} type="button">Request sign out</button>
      <button onClick={() => void access.deleteAccount('artist@gimpshop.test')} type="button">Delete through gate</button>
    </div>
  );
}

/*
 * Render the gate exactly as `App.tsx` composes it: `<HostedAccessGate>` wraps
 * `<AppShell/>`, and `AppShell` is where `TooltipProvider` is mounted — so the
 * gate's own surfaces have no provider above them in production. This helper
 * deliberately supplies none. It used to wrap the gate in a `TooltipProvider`
 * the real tree never provides, which is why the sign-out choice dialog could
 * crash hosted sign-out with `Tooltip` must be used within `TooltipProvider`
 * while this suite stayed green (R61).
 */
function renderGate(children: ReactNode = <WorkspaceProbe />) {
  return render(
    <HostedAccessGateImpl>
      {children}
    </HostedAccessGateImpl>,
  );
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, reject, resolve };
}

beforeEach(() => {
  registerProjectSyncBackend(null);
  hostedMocks.accessSession.mockReset();
  hostedMocks.createBillingPortalSession.mockReset();
  hostedMocks.createCheckoutSession.mockReset();
  hostedMocks.createClient.mockReset();
  hostedMocks.clearProjectSyncConsentsV1.mockReset();
  hostedMocks.clearProjectSyncConsentsV1.mockResolvedValue({ complete: true, changedProjects: [] });
  hostedMocks.deleteHostedAccount.mockReset();
  hostedMocks.eraseLocalWorkspaceData.mockReset();
  hostedMocks.hostedAccessConfig.mockReset();
  hostedMocks.syncController.mockReset();
  hostedMocks.hostedAccessConfig.mockReturnValue({ config: validConfig, errors: [] });
  hostedMocks.eraseLocalWorkspaceData.mockResolvedValue({ complete: true });
  window.history.replaceState(null, '', '/');
  window.sessionStorage.clear();
  window.sessionStorage.setItem(
    'gimpshop.hosted.client-instance.v1',
    '02b2b048-11ff-4d0d-bdf8-d8d10688cf19',
  );
  window.turnstile = undefined;
});

afterEach(() => {
  registerProjectSyncBackend(null);
  cleanup();
  vi.useRealTimers();
  window.turnstile = undefined;
  vi.restoreAllMocks();
});

describe('HostedAccessGateImpl admission states', () => {
  it('keeps the editor closed while the auth session is still indeterminate', () => {
    installClient(new Promise<SessionResult>(() => undefined));

    renderGate();

    expect(screen.getByRole('heading', { name: 'Securing your workspace' })).toBeTruthy();
    expect(screen.getByRole('dialog', { name: 'Hosted access required' })).toBeTruthy();
    expect(screen.queryByText('Editor workspace')).toBeNull();
    expect(hostedMocks.accessSession).not.toHaveBeenCalled();
    expect(hostedMocks.syncController).not.toHaveBeenCalled();
  });

  // The boot session read fails two ways, and neither may leave the person on a
  // screen they cannot act from: the loading screen has no control at all, and
  // the sign-in form asks for a password that was never the problem. Both must
  // reach the error screen, whose Try again re-reads.
  // Each failure is built inside its case: a rejected promise created at
  // collection time is unhandled until the case runs, and Vitest reports that.
  for (const [label, failedRead] of [
    ['rejects', (): Promise<SessionResult> => Promise.reject(new Error('Session storage is unreadable.'))],
    ['reports an error', (): SessionResult => ({ data: { session: null }, error: new Error('Session storage is unreadable.') })],
  ] as const) {
    it(`surfaces the error screen when the session read ${label}`, async () => {
      installClient(failedRead());

      renderGate();

      expect(await screen.findByRole('heading', { name: 'Workspace access needs attention' })).toBeTruthy();
      expect(screen.getAllByText('Session storage is unreadable.').length).toBeGreaterThan(0);
      expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
      expect(screen.queryByRole('heading', { name: 'Securing your workspace' })).toBeNull();
      expect(screen.queryByRole('heading', { name: /Sign in by email/ })).toBeNull();
      expect(screen.queryByText('Editor workspace')).toBeNull();
    });
  }

  it('shows the signed-out email flow and submits only after security verification', async () => {
    const user = userEvent.setup();
    const client = installClient({ data: { session: null }, error: null });
    let completeChallenge: ((token: string) => void) | null = null;
    window.turnstile = {
      remove: vi.fn(),
      render: vi.fn((_container, options) => {
        completeChallenge = options.callback;
        return 'test-widget';
      }),
    };

    renderGate();

    expect(await screen.findByRole('heading', { name: 'Open your editing workspace' })).toBeTruthy();
    const submit = screen.getByRole('button', { name: 'Complete the security check' });
    expect((submit as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByText('Editor workspace')).toBeNull();
    await user.type(screen.getByRole('textbox', { name: 'Email address' }), 'artist@gimpshop.test');
    await waitFor(() => expect(window.turnstile?.render).toHaveBeenCalledTimes(1));
    expect(window.turnstile?.render).toHaveBeenCalledWith(
      expect.any(HTMLElement),
      expect.objectContaining({
        sitekey: validConfig.turnstileSiteKey,
        size: 'flexible',
        theme: 'dark',
      }),
    );
    act(() => completeChallenge?.('test-captcha-token'));
    const verifiedSubmit = screen.getByRole('button', { name: 'Continue with email' });
    expect((verifiedSubmit as HTMLButtonElement).disabled).toBe(false);
    await user.click(verifiedSubmit);

    expect(await screen.findByRole('heading', { name: 'Check your email' })).toBeTruthy();
    expect(client.signInWithOtp).toHaveBeenCalledWith({
      email: 'artist@gimpshop.test',
      options: expect.objectContaining({
        captchaToken: 'test-captcha-token',
        shouldCreateUser: true,
      }),
    });
    expect(hostedMocks.accessSession).not.toHaveBeenCalled();
  });

  it('keeps a signed-in user blocked while the admission claim is pending', async () => {
    installClient({ data: { session: signedInSession }, error: null });
    hostedMocks.accessSession.mockReturnValue(new Promise(() => undefined));

    renderGate();

    expect(await screen.findByRole('heading', { name: 'Finding an available workspace' })).toBeTruthy();
    expect(screen.queryByText('Editor workspace')).toBeNull();
    expect(hostedMocks.syncController).not.toHaveBeenCalled();
    expect(hostedMocks.accessSession).toHaveBeenCalledTimes(1);
  });

  it('reveals the workspace and starts project sync only after a current entitlement grant', async () => {
    const installed = installClient({ data: { session: signedInSession }, error: null });
    hostedMocks.accessSession.mockResolvedValue(accessGrant());

    renderGate();

    expect(await screen.findByText('Editor workspace')).toBeTruthy();
    expect(screen.getByText('paid access for artist@gimpshop.test')).toBeTruthy();
    expect(screen.queryByRole('dialog', { name: 'Hosted access required' })).toBeNull();
    expect(hostedMocks.syncController).toHaveBeenCalled();
    const syncCalls = hostedMocks.syncController.mock.calls;
    const syncProps = syncCalls[syncCalls.length - 1]?.[0] as {
      getSyncClient: () => unknown;
      userId: string;
    };
    expect(syncProps.userId).toBe('user-test-1');
    expect(syncProps.getSyncClient()).toBe(installed.client);
  });

  it('re-claims the same identity silently, leaving the granted workspace on screen', async () => {
    const installed = installClient({ data: { session: signedInSession }, error: null });
    hostedMocks.accessSession
      .mockResolvedValueOnce(accessGrant())
      .mockReturnValueOnce(new Promise(() => undefined));

    renderGate();
    expect(await screen.findByText('Editor workspace')).toBeTruthy();

    // A refreshed auth session for the SAME identity re-runs the admission
    // effect. It reads the live grant through the mirrored ref, so the claim
    // is silent: while the second claim is still in flight the workspace stays
    // on screen instead of falling back to a blocking admission screen.
    act(() => installed.emitAuth(signedInSession));
    await waitFor(() => expect(hostedMocks.accessSession).toHaveBeenCalledTimes(2));

    expect(screen.getByText('Editor workspace')).toBeTruthy();
    expect(screen.queryByRole('dialog', { name: 'Hosted access required' })).toBeNull();
  });

  it('ignores a stale claim that resolves after the signed-in identity changes', async () => {
    const oldClaim = deferred<HostedAccessGrant>();
    const installed = installClient({ data: { session: signedInSession }, error: null });
    hostedMocks.accessSession
      .mockReturnValueOnce(oldClaim.promise)
      .mockReturnValueOnce(new Promise(() => undefined));

    renderGate();

    expect(await screen.findByRole('heading', { name: 'Finding an available workspace' })).toBeTruthy();
    act(() => installed.emitAuth({
      access_token: 'new-user-session-token',
      user: { email: 'second@gimpshop.test', id: 'user-test-2' },
    }));
    await waitFor(() => expect(hostedMocks.accessSession).toHaveBeenCalledTimes(2));
    await act(async () => {
      oldClaim.resolve(accessGrant({ requestId: 'stale-old-user-grant' }));
      await oldClaim.promise;
    });

    expect(screen.getByRole('heading', { name: 'Finding an available workspace' })).toBeTruthy();
    expect(screen.queryByText('Editor workspace')).toBeNull();
    expect(screen.queryByText('Project sync active')).toBeNull();
  });

  it('revokes the current grant and sync boundary immediately after an auth sign-out event', async () => {
    const installed = installClient({ data: { session: signedInSession }, error: null });
    hostedMocks.accessSession.mockResolvedValue(accessGrant());

    renderGate();

    const editor = await screen.findByText('Editor workspace');
    expect(screen.getByText('Project sync active')).toBeTruthy();
    act(() => installed.emitAuth(null));

    expect(await screen.findByRole('heading', { name: 'Open your editing workspace' })).toBeTruthy();
    const workspaceBoundary = editor.parentElement?.parentElement as HTMLElement | null;
    expect(workspaceBoundary?.getAttribute('aria-hidden')).toBe('true');
    expect(workspaceBoundary?.inert).toBe(true);
    expect(screen.queryByText('Project sync active')).toBeNull();
  });

  it('synchronously invalidates the registered sync owner before an auth identity transition', async () => {
    const installed = installClient({ data: { session: signedInSession }, error: null });
    hostedMocks.accessSession.mockResolvedValue(accessGrant());
    const invalidateForAuthChange = vi.fn();
    registerProjectSyncBackend({
      canMutateCloud: true,
      refresh: vi.fn(),
      enableBackup: vi.fn(),
      disableBackup: vi.fn(),
      backupNow: vi.fn(),
      downloadRemoteProject: vi.fn(),
      downloadRemoteDocument: vi.fn(),
      recoverRemoteDocument: vi.fn(async () => ({ status: 'refused' as const })),
      deleteRemoteProject: vi.fn(),
      deleteLocalAndCloudProject: vi.fn(),
      invalidateForAuthChange,
    } satisfies ProjectSyncBackend);
    renderGate();
    await screen.findByText('Editor workspace');
    invalidateForAuthChange.mockClear();

    act(() => installed.emitAuth({
      access_token: 'new-user-session-token',
      user: { email: 'second@gimpshop.test', id: 'user-test-2' },
    }));

    expect(invalidateForAuthChange).toHaveBeenCalled();
  });

  it('fails closed when an active hosted lease expires while the page is visible', async () => {
    const expiresAt = new Date(Date.now() + 60_000).toISOString();
    installClient({ data: { session: signedInSession }, error: null });
    hostedMocks.accessSession.mockResolvedValue(accessGrant({
      expiresAt,
      requestId: 'request-active-expiry',
    }));

    renderGate();

    const editor = await screen.findByText('Editor workspace');
    expect(screen.getByText('Project sync active')).toBeTruthy();
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse(expiresAt) + 1);
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    act(() => document.dispatchEvent(new Event('visibilitychange')));

    const expiryMessages = await screen.findAllByText(
      'Your hosted access lease expired while the app was inactive. Reconnect to continue.',
    );
    expect(expiryMessages).toHaveLength(2);
    const workspaceBoundary = editor.parentElement?.parentElement as HTMLElement | null;
    expect(workspaceBoundary?.getAttribute('aria-hidden')).toBe('true');
    expect(workspaceBoundary?.inert).toBe(true);
    expect(screen.queryByText('Project sync active')).toBeNull();
  });

  it('revokes a visible workspace when the active lease reaches its expiry timer', async () => {
    const now = Date.parse('2026-08-21T12:00:00.000Z');
    vi.useFakeTimers();
    vi.setSystemTime(now);
    const expiresAt = new Date(now + 60_000).toISOString();
    installClient({ data: { session: signedInSession }, error: null });
    hostedMocks.accessSession.mockResolvedValue(accessGrant({
      expiresAt,
      heartbeatIntervalSeconds: 3_600,
      requestId: 'request-timer-expiry',
    }));

    renderGate();

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    const editor = screen.getByText('Editor workspace');
    expect(screen.getByText('Project sync active')).toBeTruthy();
    await act(async () => vi.advanceTimersByTimeAsync(60_001));

    const expiryMessages = screen.getAllByText(
      'Your hosted access lease expired before it could be renewed. Reconnect to continue.',
    );
    expect(expiryMessages).toHaveLength(2);
    const workspaceBoundary = editor.parentElement?.parentElement as HTMLElement | null;
    expect(workspaceBoundary?.getAttribute('aria-hidden')).toBe('true');
    expect(workspaceBoundary?.inert).toBe(true);
    expect(screen.queryByText('Project sync active')).toBeNull();
  });

  it('renders capacity as unentitled and retries without exposing the editor early', async () => {
    const user = userEvent.setup();
    installClient({ data: { session: signedInSession }, error: null });
    hostedMocks.accessSession
      .mockResolvedValueOnce(capacityDenial())
      .mockResolvedValueOnce(accessGrant({ access: 'free' }));

    renderGate();

    expect(await screen.findByRole('heading', { name: 'All 10 free workspaces are active' })).toBeTruthy();
    expect(screen.getByText('Request request-capacity').closest('details')).toBeTruthy();
    expect(screen.queryByText('Editor workspace')).toBeNull();
    expect(hostedMocks.syncController).not.toHaveBeenCalled();
    const retry = screen.getByRole('button', { name: 'Try a free seat again' });
    expect((retry as HTMLButtonElement).disabled).toBe(false);
    await user.click(retry);

    expect(await screen.findByText('free access for artist@gimpshop.test')).toBeTruthy();
    expect(hostedMocks.accessSession).toHaveBeenCalledTimes(2);
    expect(hostedMocks.syncController).toHaveBeenCalled();
  });

  it('fails closed on a hosted API error and exposes its stable support request id', async () => {
    installClient({ data: { session: signedInSession }, error: null });
    hostedMocks.accessSession.mockRejectedValue(new HostedApiError({
      code: 'hosted_request_failed',
      message: 'Admission could not be verified.',
      requestId: 'request-error-7',
      status: 503,
    }));

    renderGate();

    expect(await screen.findByRole('heading', { name: 'Workspace access needs attention' })).toBeTruthy();
    const errorMessages = screen.getAllByText('Admission could not be verified.');
    expect(errorMessages).toHaveLength(2);
    expect(errorMessages.some((message) => message.getAttribute('role') === 'status')).toBe(true);
    expect(errorMessages.some((message) => message.getAttribute('role') === null)).toBe(true);
    const requestIdEl = screen.getByText('Support request ID: request-error-7');
    expect(requestIdEl).toBeTruthy();
    expect(requestIdEl.closest('details')).toBeTruthy();
    expect(screen.queryByText('Editor workspace')).toBeNull();
    expect(hostedMocks.syncController).not.toHaveBeenCalled();
  });

  it('hands a dismissible billing return notice to the admitted editor', async () => {
    window.history.replaceState(null, '', '/?billing=canceled');
    installClient({ data: { session: signedInSession }, error: null });
    hostedMocks.accessSession.mockResolvedValue(accessGrant());
    renderGate(<EditorNoticeContentContext.Consumer>{notice => <section aria-label="Notice seat">{notice}</section>}</EditorNoticeContentContext.Consumer>);

    const message = billingReturnNotice('canceled')!;
    expect((await screen.findByText(message)).closest('section')).toBe(screen.getByRole('region', { name: 'Notice seat' }));
    await userEvent.setup().click(screen.getByRole('button', { name: 'Dismiss billing notice' }));
    expect(screen.queryByText(message)).toBeNull();
  });

  it('raises the billing return notice as a toast when the editor has a canvas, and drops the banner', async () => {
    window.history.replaceState(null, '', '/?billing=canceled');
    installClient({ data: { session: signedInSession }, error: null });
    hostedMocks.accessSession.mockResolvedValue(accessGrant());
    const showToast = vi.fn();
    function Seat() {
      const { setActions } = useCanvasActionsRegistry();
      useEffect(() => { setActions({ showToast } as unknown as CanvasActions); }, [setActions]);
      return <EditorNoticeContentContext.Consumer>{notice => <section aria-label="Notice seat">{notice}</section>}</EditorNoticeContentContext.Consumer>;
    }
    renderGate(<CanvasActionsProvider><Seat /></CanvasActionsProvider>);

    const message = billingReturnNotice('canceled')!;
    await waitFor(() => expect(showToast).toHaveBeenCalledWith(message, 'info'));
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(message)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Dismiss billing notice' })).toBeNull();
  });

  it('keeps the billing notice on the error screen when a checkout return fails its admission claim', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse('2026-09-14T12:00:00.000Z'));
    window.history.replaceState(null, '', '/?billing=success&checkout_session_id=cs_test_reconcile');
    installClient({ data: { session: signedInSession }, error: null });
    hostedMocks.accessSession.mockRejectedValue(new HostedApiError({
      code: 'hosted_request_failed',
      message: 'Admission could not be verified.',
      requestId: 'request-billing-error',
      status: 503,
    }));

    renderGate();

    await act(async () => vi.advanceTimersByTimeAsync(0));
    expect(screen.getByRole('heading', { name: 'Workspace access needs attention' })).toBeTruthy();
    expect(screen.getByText(billingReturnNotice('success') as string)).toBeTruthy();

    // Drive the reconcile loop past its deadline: the closing sentence names
    // Try again, a button that exists on this screen and nowhere else.
    await act(async () => vi.advanceTimersByTimeAsync(20_000));
    expect(screen.getByRole('heading', { name: 'Workspace access needs attention' })).toBeTruthy();
    expect(screen.getByText(
      'Your payment is still processing. Use Try again shortly; access changes only after secure payment confirmation arrives.',
    )).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(screen.queryByText('Editor workspace')).toBeNull();
  });

  it('rejects an already-expired grant instead of briefly activating the workspace', async () => {
    installClient({ data: { session: signedInSession }, error: null });
    hostedMocks.accessSession.mockResolvedValue(accessGrant({
      expiresAt: new Date(Date.now() - 1_000).toISOString(),
      requestId: 'request-expired',
    }));

    renderGate();

    const expiredMessages = await screen.findAllByText(
      'The admission service returned an already-expired lease. Reconnect to continue.',
    );
    expect(expiredMessages).toHaveLength(2);
    expect(expiredMessages.some((message) => message.getAttribute('role') === 'status')).toBe(true);
    expect(expiredMessages.some((message) => message.getAttribute('role') === null)).toBe(true);
    expect(screen.queryByText('Editor workspace')).toBeNull();
    expect(hostedMocks.syncController).not.toHaveBeenCalled();
  });

  it('fails closed on invalid hosted configuration without constructing an auth client', () => {
    hostedMocks.hostedAccessConfig.mockReturnValue({
      config: validConfig,
      errors: ['VITE_SUPABASE_URL must be a reviewed hosted project URL.'],
    });

    renderGate();

    expect(screen.getByRole('heading', { name: 'Hosted access is not configured' })).toBeTruthy();
    expect(screen.getByText('This production build is intentionally failing closed.')).toBeTruthy();
    expect(screen.getByText(/VITE_SUPABASE_URL must be a reviewed hosted project URL/)).toBeTruthy();
    expect(screen.queryByText('Editor workspace')).toBeNull();
    expect(hostedMocks.createClient).not.toHaveBeenCalled();
    expect(hostedMocks.accessSession).not.toHaveBeenCalled();
  });
});

describe('HostedAccessGateImpl account action wiring', () => {
  it('passes the current session to checkout and exposes busy and error state through context', async () => {
    const user = userEvent.setup();
    const checkout = deferred<{ requestId: string; url: string }>();
    installClient({ data: { session: signedInSession }, error: null });
    hostedMocks.accessSession.mockResolvedValue(accessGrant());
    hostedMocks.createCheckoutSession.mockReturnValue(checkout.promise);

    renderGate(<GateActionProbe />);

    await screen.findByText('Project sync active');
    await user.click(screen.getByRole('button', { name: 'Start checkout' }));
    await waitFor(() => expect(hostedMocks.createCheckoutSession).toHaveBeenCalledTimes(1));
    expect(screen.getByText('Billing state: checkout')).toBeTruthy();
    expect(hostedMocks.createCheckoutSession).toHaveBeenCalledWith(
      validConfig,
      { accessToken: 'test-session-token' },
      expect.stringContaining('billing=return'),
      { signal: expect.any(AbortSignal) },
    );
    act(() => checkout.reject(new Error('Checkout boundary unavailable.')));

    expect((await screen.findByRole('alert')).textContent).toBe('Checkout boundary unavailable.');
    expect(screen.getByText('Billing state: idle')).toBeTruthy();
  });

  it('navigates to the exact reviewed checkout URL after a successful billing response', async () => {
    const user = userEvent.setup();
    const redirectUrl = `${window.location.origin}${window.location.pathname}#billing-success`;
    installClient({ data: { session: signedInSession }, error: null });
    hostedMocks.accessSession.mockResolvedValue(accessGrant());
    hostedMocks.createCheckoutSession.mockResolvedValue({
      requestId: 'request-checkout-success',
      url: redirectUrl,
    });

    renderGate(<GateActionProbe />);

    await screen.findByText('Project sync active');
    await user.click(screen.getByRole('button', { name: 'Start checkout' }));

    await waitFor(() => expect(window.location.href).toBe(redirectUrl));
    expect(hostedMocks.createCheckoutSession).toHaveBeenCalledTimes(1);
  });

  it('passes a current paid grant to the billing portal and clears busy state on failure', async () => {
    const user = userEvent.setup();
    const portal = deferred<{ requestId: string; url: string }>();
    installClient({ data: { session: signedInSession }, error: null });
    hostedMocks.accessSession.mockResolvedValue(accessGrant({ access: 'paid' }));
    hostedMocks.createBillingPortalSession.mockReturnValue(portal.promise);

    renderGate(<GateActionProbe />);

    await screen.findByText('Project sync active');
    await user.click(screen.getByRole('button', { name: 'Open billing portal' }));
    await waitFor(() => expect(hostedMocks.createBillingPortalSession).toHaveBeenCalledTimes(1));
    expect(screen.getByText('Billing state: portal')).toBeTruthy();
    expect(hostedMocks.createBillingPortalSession).toHaveBeenCalledWith(
      validConfig,
      { accessToken: 'test-session-token' },
      expect.stringContaining('billing=return'),
      { signal: expect.any(AbortSignal) },
    );
    act(() => portal.reject(new Error('Billing portal unavailable.')));

    expect((await screen.findByRole('alert')).textContent).toBe('Billing portal unavailable.');
    expect(screen.getByText('Billing state: idle')).toBeTruthy();
  });

  it('binds account deletion to the current session and clears local auth only after confirmation', async () => {
    const user = userEvent.setup();
    const installed = installClient({ data: { session: signedInSession }, error: null });
    hostedMocks.accessSession.mockResolvedValue(accessGrant());
    hostedMocks.deleteHostedAccount.mockResolvedValue({
      deleted: true,
      deletionRequestId: '02b2b048-11ff-4d0d-bdf8-d8d10688cf20',
      requestId: 'request-delete-account',
    });

    renderGate(<GateActionProbe />);

    await screen.findByText('Project sync active');
    await user.click(screen.getByRole('button', { name: 'Delete through gate' }));

    await waitFor(() => expect(hostedMocks.deleteHostedAccount).toHaveBeenCalledTimes(1));
    expect(hostedMocks.deleteHostedAccount).toHaveBeenCalledWith(
      validConfig,
      { accessToken: 'test-session-token' },
      'artist@gimpshop.test',
      { signal: expect.any(AbortSignal), timeoutMs: 30_000 },
    );
    expect(await screen.findByRole('heading', { name: 'Open your editing workspace' })).toBeTruthy();
    expect(installed.signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(hostedMocks.clearProjectSyncConsentsV1).toHaveBeenCalledWith('user-test-1');
    expect(screen.queryByText('Project sync active')).toBeNull();
  });

  it('has words of its own for a deletion the app stopped waiting for, and keeps the session', async () => {
    const user = userEvent.setup();
    installClient({ data: { session: signedInSession }, error: null });
    hostedMocks.accessSession.mockResolvedValue(accessGrant());
    const fails = (code: string) => hostedMocks.deleteHostedAccount.mockRejectedValueOnce(
      new HostedApiError({ code, message: `General words for ${code}.`, status: 0 }),
    );
    fails('request_timeout');
    fails('network_unavailable');

    renderGate(<GateActionProbe />);

    await screen.findByText('Project sync active');
    await user.click(screen.getByRole('button', { name: 'Delete through gate' }));
    expect((await screen.findByRole('alert')).textContent).not.toContain('General words');
    expect(hostedMocks.clearProjectSyncConsentsV1).not.toHaveBeenCalled();
    expect(screen.getByText('Project sync active')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Delete through gate' }));
    expect(await screen.findByText('General words for network_unavailable.')).toBeTruthy();
  });

  /*
   * R61 regression guard. `renderGate` supplies no `TooltipProvider`, matching
   * `App.tsx`, where the gate sits above the `AppShell` that mounts one. The
   * shared `Dialog` renders its close affordance inside a `Tooltip` whenever
   * `showCloseButton` is true, so without a provider of the gate's own this
   * throws and hosted sign-out never reaches the Erase choice. Asserting the
   * close control specifically is the point: it is the only element in the
   * dialog that needs the provider, and the two choice arms below would still
   * pass if `showCloseButton` were silently turned off instead of fixed.
   */
  it('renders the sign-out choice, close affordance included, with no tooltip provider above the gate', async () => {
    const user = userEvent.setup();
    installClient({ data: { session: signedInSession }, error: null });
    hostedMocks.accessSession.mockResolvedValue(accessGrant());

    renderGate(<GateActionProbe />);

    await screen.findByText('Project sync active');
    await user.click(screen.getByRole('button', { name: 'Request sign out' }));

    const prompt = await screen.findByRole('alertdialog', { name: 'Sign Out of This Browser?' });
    expect(prompt).toBeTruthy();
    expect(
      screen.getByRole('button', { name: dialogCloseMeta('Sign Out of This Browser?').ariaLabel }),
    ).toBeTruthy();
    const keepChoice = screen.getByRole('radio', { name: /Keep local workspace/ });
    const eraseChoice = screen.getByRole('radio', { name: /Erase local workspace/ });
    expect(keepChoice.getAttribute('aria-checked')).toBe('true');
    expect(eraseChoice.getAttribute('aria-checked')).toBe('false');
    expect(screen.getByRole('button', { name: 'Keep local workspace and sign out' })).toBeTruthy();
    await user.click(eraseChoice);
    expect(eraseChoice.getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('button', { name: 'Erase local workspace and sign out' })).toBeTruthy();
  });

  it('supports keyboard selection in the sign-out choice cards and resets to Keep on reopen', async () => {
    const user = userEvent.setup();
    installClient({ data: { session: signedInSession }, error: null });
    hostedMocks.accessSession.mockResolvedValue(accessGrant());

    renderGate(<GateActionProbe />);

    await screen.findByText('Project sync active');
    await user.click(screen.getByRole('button', { name: 'Request sign out' }));
    expect(await screen.findByRole('alertdialog', { name: 'Sign Out of This Browser?' })).toBeTruthy();

    const keepChoice = screen.getByRole('radio', { name: /Keep local workspace/ });
    keepChoice.focus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('radio', { name: /Erase local workspace/ }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('button', { name: 'Erase local workspace and sign out' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog', { name: 'Sign Out of This Browser?' })).toBeNull());
    expect(screen.getByText('Project sync active')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Request sign out' }));
    expect(await screen.findByRole('alertdialog', { name: 'Sign Out of This Browser?' })).toBeTruthy();
    expect(screen.getByRole('radio', { name: /Keep local workspace/ }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('button', { name: 'Keep local workspace and sign out' })).toBeTruthy();
  });

  it.each([
    { choiceName: /Keep local workspace/, erase: false, label: 'Keep local workspace and sign out' },
    { choiceName: /Erase local workspace/, erase: true, label: 'Erase local workspace and sign out' },
  ])('releases the lease and honors the "$label" choice', async ({ choiceName, erase, label }) => {
    const user = userEvent.setup();
    const installed = installClient({ data: { session: signedInSession }, error: null });
    hostedMocks.accessSession.mockResolvedValue(accessGrant());

    renderGate(<GateActionProbe />);

    await screen.findByText('Project sync active');
    await user.click(screen.getByRole('button', { name: 'Request sign out' }));
    expect(await screen.findByRole('alertdialog', { name: 'Sign Out of This Browser?' })).toBeTruthy();
    await user.click(screen.getByRole('radio', { name: choiceName }));
    await user.click(screen.getByRole('button', { name: label }));

    expect(await screen.findByRole('heading', { name: 'Open your editing workspace' })).toBeTruthy();
    expect(hostedMocks.accessSession).toHaveBeenCalledWith(
      validConfig,
      { accessToken: 'test-session-token' },
      {
        action: 'release',
        leaseId: '02b2b048-11ff-4d0d-bdf8-d8d10688cf18',
      },
      { keepalive: true, timeoutMs: 1_500 },
    );
    expect(installed.signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(hostedMocks.eraseLocalWorkspaceData).toHaveBeenCalledTimes(erase ? 1 : 0);
    expect(screen.queryByText('Project sync active')).toBeNull();
  });

  it('traps Tab and Shift+Tab inside the hosted blocking overlay', async () => {
    installClient({ data: { session: null }, error: null });

    renderGate(<WorkspaceProbe />);

    const dialog = await screen.findByRole('dialog', { name: 'Hosted access required' });
    const emailInput = await screen.findByLabelText('Email address');
    const supportLink = screen.getByRole('link', { name: 'support@gimpshop.test' });
    expect(dialog.contains(emailInput)).toBe(true);
    expect(dialog.contains(supportLink)).toBe(true);

    await waitFor(() => {
      expect(document.activeElement).toBe(emailInput);
    });

    const shiftTab = new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true });
    emailInput.dispatchEvent(shiftTab);
    expect(shiftTab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(supportLink);

    const forwardTab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    supportLink.dispatchEvent(forwardTab);
    expect(forwardTab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(emailInput);
  });
});
