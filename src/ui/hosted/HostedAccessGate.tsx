import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import { Suspense, useMemo, type ReactNode } from 'react';

import { hostedAccessConfig } from '@/lib/hosted/config';

import { HostedAccessContext, type HostedAccessContextValue } from './HostedAccessContext';

export { useHostedAccess } from './HostedAccessContext';
export { HostedAccountButton } from './HostedAccountButton';

// The hosted implementation statically imports @supabase/supabase-js. Keep the
// dynamic import behind the compile-time mode flag so Rollup omits the entire
// implementation and SDK from standalone/PWA artifacts. In hosted builds the
// implementation remains lazy and is fetched only after configuration enables
// the admission boundary.
const hostedBuild = import.meta.env.VITE_HOSTED_ACCESS_ENABLED?.trim().toLowerCase() === 'true';
const HostedAccessGateImpl = hostedBuild
  ? retryableSurface(() => import('./HostedAccessGateImpl'), 'Access', 'inline')
  : null;

// The wrapper holds nothing but the live region, so it must NOT be aria-hidden:
// an aria-hidden ancestor removes the whole subtree from the accessibility tree,
// and this is a hosted deployment's first screen. HostedBlockingOverlay in
// HostedAccessGateImpl is the shipped sibling and marks no ancestor hidden.
function HostedGatePending() {
  return (
    <div className="fixed inset-0 z-cover bg-app">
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

  if (!HostedAccessGateImpl) {
    throw new Error('Hosted access is enabled at runtime, but this standalone build does not contain the hosted access boundary.');
  }

  return (
    <Suspense fallback={<HostedGatePending />}>
      <HostedAccessGateImpl>{children}</HostedAccessGateImpl>
    </Suspense>
  );
}
