/**
 * What the sign-in of the person's own `claude` command is paid by. The command takes a Claude plan and a Console account alike, and only the
 * second costs money for each question. Its own `claude auth status` tells them apart; what it does not say is not known, and never taken for a plan.
 */
import { isRecord } from '@/lib/guards';
import type { DesktopAccountCli } from '@/lib/platform/host/desktopBridgeContract';

export type SignIn = NonNullable<DesktopAccountCli['paidBy']>;

/** `apiKeySource` is there when a key answers: one that the sign-in with a Console account made, or one of the person's settings. */
export function signInOf(status: unknown): SignIn | null {
  if (!isRecord(status) || status.loggedIn !== true) return null;
  const { apiKeySource: key, apiProvider: provider, authMethod: method, subscriptionType: plan } = status;
  if ((typeof key === 'string' && key !== 'none') || (typeof provider === 'string' && provider !== 'firstParty')) return 'billed';
  return method === 'claude.ai' && provider === 'firstParty' && typeof plan === 'string' && plan !== '' ? 'plan' : null;
}

/** Said instead of the plan where there is none, or where nobody knows. */
export const SIGN_IN_COPY = {
  first: { billed: 'Claude account billed by use · costs money', unknown: 'Your Claude sign-in · may cost money' },
  /** Of the work in steps. */
  steps: { billed: 'This is billed to your account and costs much more than one program.', unknown: 'If your account is billed by use, this costs much more than one program.' },
  pays: {
    billed: 'Your claude command is signed in with an account that is billed by use, not with a Claude plan. So this costs money, and this app cannot hold it to an amount.',
    unknown: 'This app cannot tell whether your claude command is signed in with a Claude plan. If it is billed by use, this costs money, and this app cannot hold it to an amount.',
  },
} as const;
export const unlessPlan = (signIn: SignIn | null | undefined): 'billed' | 'unknown' => (signIn === 'billed' ? signIn : 'unknown');
