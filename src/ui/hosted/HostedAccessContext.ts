import { createContext, useContext } from 'react';

import type { HostedAccessConfig } from '@/lib/hosted/config';
import type { HostedAccessGrant } from '@/lib/hosted/types';

export interface HostedAccessContextValue {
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

export const HostedAccessContext = createContext<HostedAccessContextValue | null>(null);

export function useHostedAccess(): HostedAccessContextValue {
  const value = useContext(HostedAccessContext);
  if (!value) throw new Error('useHostedAccess must be used inside HostedAccessGate.');
  return value;
}
