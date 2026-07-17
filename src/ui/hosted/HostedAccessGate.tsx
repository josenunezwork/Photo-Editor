import { Suspense, lazy, useMemo, type ReactNode } from 'react';

import { hostedAccessConfig } from '@/lib/hosted/config';

import { HostedAccessContext, type HostedAccessContextValue } from './HostedAccessContext';

export { useHostedAccess } from './HostedAccessContext';
export { HostedAccountButton } from './HostedAccountButton';

// The hosted implementation statically imports @supabase/supabase-js. Loading it
// lazily keeps the SDK out of the offline/PWA startup bundle: it is fetched only
// when a synchronous config check reports hosted access is enabled. Vite emits
// the impl and its Supabase dependency as a separate chunk (see the manualChunks
// `hosted-vendor` rule in vite.config.ts).
const HostedAccessGateImpl = lazy(() => import('./HostedAccessGateImpl'));

function HostedGatePending() {
  return (
    <div aria-hidden="true" className="fixed inset-0 z-40 bg-app">
      <p aria-live="assertive" className="sr-only" role="status">Loading hosted workspace access.</p>
    </div>
  );
}

export function HostedAccessGate({ children }: { children: ReactNode }) {
  const { config } = hostedAccessConfig();

  // Offline / self-hosted builds never enable hosted access, so the Supabase SDK
  // and the whole admission gate are never loaded. Provide a disabled context so
  // consumers (e.g. HostedAccountButton) render nothing without throwing.
  const disabledValue = useMemo<HostedAccessContextValue>(() => ({
    billingBusy: null,
    config,
    deleteAccount: () => Promise.resolve(false),
    deleteBusy: false,
    enabled: false,
    error: null,
    grant: null,
    userId: null,
    getSyncClient: null,
    openBillingPortal: () => Promise.resolve(),
    retryAccess: () => Promise.resolve(),
    signOutBusy: false,
    signOut: () => Promise.resolve(),
    startCheckout: () => Promise.resolve(),
    userEmail: null,
  }), [config]);

  if (!config.enabled) {
    return <HostedAccessContext.Provider value={disabledValue}>{children}</HostedAccessContext.Provider>;
  }

  return (
    <Suspense fallback={<HostedGatePending />}>
      <HostedAccessGateImpl>{children}</HostedAccessGateImpl>
    </Suspense>
  );
}
