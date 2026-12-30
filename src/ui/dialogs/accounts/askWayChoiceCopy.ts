// Words for "How Ask runs" (AskWayChoice.tsx). What the dialog already says elsewhere comes from accountsCopy.ts.

import { cantTellNextStep, plannerBaseName, type KeyTestResult, type PlannerReadiness } from './accountsCopy';

export const ASK_WAY_CHOICE_COPY = Object.freeze({
  heading: 'How Ask runs',
  description: 'Keys stay in this Mac’s keychain.',
  /** The closed part below: what only the image engine uses. */
  engineHeading: 'Image engine',
  engineNeeds: 'Needs a look',
  names: { plan: 'Claude plan', key: 'API key' },
  lines: { plan: 'Uses your plan’s limits.', key: 'You pay for each request. Many photos go faster.' },
  keyField: 'Claude API key',
  addKey: 'Add Key',
  adding: 'Adding…',
  keyPlaceholder: 'Paste a Claude key',
  more: 'More for your API key',
  usedAtOnce: 'Ask then uses it, and you pay for each request.',
  readFailed: 'Couldn’t read how Ask runs.',
  forget: 'Forget this key on this Mac?',
  /** While the new Ask is off (SavedClaudeKey.tsx). */
  newAskOff: 'For the new Ask, which is off',
  forgetNamed: 'Forget the Claude API key',
  forgotten: 'The Claude key is gone from this Mac.',
  forgetChosen: 'Forget this key on this Mac? Ask then can’t run until you add another one or pick your Claude plan.',
  keyGone: 'You picked your API key, but there is none. Ask can’t run until you add one or pick your Claude plan.',
  keyGoneNoPlan: 'You picked your API key, but there is none. Ask can’t run until you add one, or sign in to Claude and pick your plan.',
  planGone: 'Ask can’t use your Claude plan until you sign in.',
  planNotHere: 'Ask can’t use your Claude plan until Claude Code is ready on this Mac.',
  orPickKey: 'Or pick your API key. Nothing is paid with it until you do.',
  neither: 'Sign in to your plan, or add an API key from the Claude Console.',
  neitherNotHere: 'Get Claude Code ready on this Mac, or add an API key from the Claude Console.',
  savedAndUsed: 'Key added. Ask uses it now, and you pay for each request.',
  savedForChoice: 'Key added. Ask uses it again.',
  savedPlanStays: 'Key added. Ask still uses your Claude plan. Pick API key to change that.',
  savedPickIt: 'Key added. Pick API key to use it.',
  tests: {
    ok: 'This key works.',
    rejected: 'Claude refused this key. Forget it, then add another one.',
    'rate-limited': 'Too many tries. Wait a minute, then test again.',
    unreachable: 'Claude can’t be reached. Look at your connection, then test again.',
    failed: 'The test didn’t finish. Try again.',
  } satisfies Record<KeyTestResult, string>,
});

/** Beside "How Ask runs", the Thinking card's trouble is the image engine's alone: Ask itself may well run. */
export function enginePlannerLine(readiness: PlannerReadiness): string | null {
  if (readiness.kind === 'none') return 'The image engine has nothing to think with yet. Sign in to one of the accounts below, then choose it for Thinking.';
  if (readiness.kind !== 'unconfirmed') return null;
  const name = plannerBaseName(readiness.planner);
  switch (readiness.reason) {
    case 'not-installed': return `The image engine is set to think with ${name}, which isn’t installed on this Mac.`;
    case 'not-signed-in': return `The image engine is set to think with ${name}, which isn’t signed in yet.`;
    case 'cant-tell': return `The image engine is set to think with ${name}, but this app can’t confirm that it is signed in.${readiness.cli === null ? '' : ` ${cantTellNextStep(readiness.cli)}`}`;
    case 'key-refused': return `The image engine is set to think with your ${name}, but the provider refused that key. Forget it below and save a new one.`;
  }
}
