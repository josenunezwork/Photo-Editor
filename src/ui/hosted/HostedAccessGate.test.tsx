// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const configMock = vi.hoisted(() => ({
  result: {
    config: {
      billingPriceLabel: '$9 / month',
      enabled: false,
      privacyUrl: 'https://privacy.test/policy',
      supabaseAnonKey: 'test-public-key-with-no-live-credential',
      supabaseUrl: 'https://supabase.hosted-ui.test',
      supportEmail: null,
      termsUrl: 'https://terms.test/terms',
      turnstileSiteKey: 'test-turnstile-site-key',
    },
    errors: [] as string[],
  },
}));

const boundaryMock = vi.hoisted(() => {
  type BoundaryModule = { default: () => string };
  let resolveModule: ((module: BoundaryModule) => void) | null = null;
  let modulePromise: Promise<BoundaryModule>;
  const reset = () => {
    modulePromise = new Promise((resolve) => {
      resolveModule = resolve;
    });
  };
  reset();
  return {
    load: () => modulePromise,
    reset,
    resolve: () => resolveModule?.({ default: () => 'Hosted boundary loaded' }),
  };
});

vi.mock('@/lib/hosted/config', () => ({
  hostedAccessConfig: () => configMock.result,
}));

vi.mock('./HostedAccessGateImpl', () => boundaryMock.load());

import type { HostedAccessContextValue } from './HostedAccessContext';

const disabledConfig = { ...configMock.result.config, enabled: false };
let observedContext: HostedAccessContextValue | null = null;

beforeEach(() => {
  observedContext = null;
  configMock.result = { config: { ...disabledConfig }, errors: [] };
  boundaryMock.reset();
  vi.stubEnv('VITE_HOSTED_ACCESS_ENABLED', 'false');
  vi.resetModules();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('HostedAccessGate build boundary', () => {
  it('keeps an offline build usable through an inert, non-authorizing context', async () => {
    const { HostedAccessGate, useHostedAccess } = await import('./HostedAccessGate');
    function ContextProbe() {
      observedContext = useHostedAccess();
      return <p>{observedContext.enabled ? 'Hosted' : 'Offline'} editor</p>;
    }

    render(
      <HostedAccessGate>
        <ContextProbe />
      </HostedAccessGate>,
    );

    expect(screen.getByText('Offline editor')).toBeTruthy();
    expect(observedContext).toMatchObject({
      billingBusy: null,
      deleteBusy: false,
      enabled: false,
      error: null,
      getSyncClient: null,
      grant: null,
      signOutBusy: false,
      userEmail: null,
      userId: null,
    });
    await expect(observedContext?.deleteAccount('nobody@invalid.test')).resolves.toBe(false);
    await expect(observedContext?.openBillingPortal()).resolves.toBeUndefined();
    await expect(observedContext?.retryAccess()).resolves.toBeUndefined();
    await expect(observedContext?.signOut()).resolves.toBeUndefined();
    await expect(observedContext?.startCheckout()).resolves.toBeUndefined();
  });

  it('fails closed when runtime config enables hosted access in a standalone artifact', async () => {
    configMock.result = {
      config: { ...disabledConfig, enabled: true },
      errors: [],
    };
    const { HostedAccessGate } = await import('./HostedAccessGate');
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    expect(() => render(
      <HostedAccessGate>
        <p>Unprotected editor</p>
      </HostedAccessGate>,
    )).toThrowError(
      'Hosted access is enabled at runtime, but this standalone build does not contain the hosted access boundary.',
    );
    expect(screen.queryByText('Unprotected editor')).toBeNull();
    expect(consoleError).toHaveBeenCalled();
  });

  it('holds a hosted artifact behind its lazy boundary until the gate module loads', async () => {
    vi.stubEnv('VITE_HOSTED_ACCESS_ENABLED', 'true');
    vi.resetModules();
    configMock.result = {
      config: { ...disabledConfig, enabled: true },
      errors: [],
    };
    const { HostedAccessGate } = await import('./HostedAccessGate');

    render(
      <HostedAccessGate>
        <p>Unprotected editor</p>
      </HostedAccessGate>,
    );

    // Query by role, not by text: getByText ignores aria-hidden, so it passed
    // while the announcement sat inside an aria-hidden wrapper and reached
    // nobody. The role query honours the accessibility tree. `role="status"`
    // takes no name from its contents, so the sentence is read off textContent
    // rather than through the `name` option.
    expect(screen.getByRole('status').textContent).toBe('Loading hosted workspace access.');
    expect(screen.queryByText('Unprotected editor')).toBeNull();
    await act(async () => boundaryMock.resolve());

    expect(await screen.findByText('Hosted boundary loaded')).toBeTruthy();
    expect(screen.queryByRole('status')).toBeNull();
  });
});
