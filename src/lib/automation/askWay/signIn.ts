/**
 * What the sign-in of the person's own `claude` command is paid by. The command takes a Claude plan and a Console account alike, and only the
 * second costs money for each question. Its own `claude auth status` tells them apart (desktop/src/cliAccounts.ts, paidByFrom); what it does not say is not known, and never taken for a plan.
 */
import type { DesktopAccountCli } from '@/lib/platform/host/desktopBridgeContract';

export type SignIn = NonNullable<DesktopAccountCli['paidBy']>;
/** What pays for what Claude does, as a card says it. */
export type Pays = SignIn | 'key' | 'unknown';

/** Said instead of the plan where there is none, or where nobody knows. */
export const SIGN_IN_COPY = {
  first: { billed: 'Claude account billed by use · costs money', unknown: 'Your Claude sign-in · may cost money' },
  /** Of the work in steps. */
  steps: { billed: 'This is billed to your account and costs much more than one program.', unknown: 'If your account is billed by use, this costs much more than one program.' },
  /** A person can switch usage credits on, and then the command goes on past the limit and is paid for it. Its `auth status` says nothing of that, so it is never ruled out. */
  pastPlan: 'If usage credits are switched on for your account, it may cost money past your plan’s limit.',
  pays: {
    billed: 'Your claude command is signed in with an account that is billed by use, not with a Claude plan. So this costs money, and this app cannot hold it to an amount.',
    unknown: 'This app cannot tell whether your claude command is signed in with a Claude plan. If it is billed by use, this costs money, and this app cannot hold it to an amount.',
  },
} as const;
/** The sign-in changed between the card and a question. Whoever hears it shows the card anew (deskRoad.ts): the desk hands on only a sentence, and it is this one. `OTHER_SIGN_IN_LATER`: something of the wish had gone before. */
const IS_OTHER = 'Your Claude sign-in is paid for in another way than this card said, so nothing';
export const OTHER_SIGN_IN = `${IS_OTHER} was sent`, OTHER_SIGN_IN_LATER = `${IS_OTHER} more was sent`;
export const isOtherSignIn = (why: string | null): boolean => why?.includes(IS_OTHER) === true;
export const unlessPlan = (signIn: SignIn | null | undefined): 'billed' | 'unknown' => (signIn === 'billed' ? signIn : 'unknown');
/** What work over the signed-in command cost, as far as anybody knows it. */
export const SIGN_IN_COST = { plan: 'It used your Claude plan. Past its limit that costs money, where usage credits are switched on.', billed: 'It was billed to the account that your claude command is signed in with.', unknown: 'It went through the sign-in of your claude command. If that is billed by use, it cost money.' } as const;
/** The same where a question went out and no answer came: it may have been worked on, and nobody says for how much. */
export const SIGN_IN_MAY_HAVE_COST = { plan: 'No answer came. It may still have used your Claude plan, and past its limit that costs money, where usage credits are switched on. See it on claude.ai, in Settings under Usage.', billed: 'No answer came, and it may still have cost something. See it in the Claude Console under Usage.', unknown: 'No answer came. If the sign-in of your claude command is billed by use, it may still have cost something. See it in the Claude Console under Usage.' } as const;
