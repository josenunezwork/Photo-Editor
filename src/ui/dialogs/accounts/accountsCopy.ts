// Words for the desktop Accounts dialog (docs/adr/0277-draft-adr-the-desktop-accounts-dialog.md). "Forget" is the verb for a stored key, as in
// ADR 0265: it deletes the key from this computer.

import type {
  DesktopAccountCliId, DesktopEnginePlanner, DesktopEngineSetup, DesktopKeyProvider, DESKTOP_KEY_TEST_RESULTS,
} from '@/lib/platform/host/desktopBridgeContract';

export type KeyTestResult = (typeof DESKTOP_KEY_TEST_RESULTS)[number];

export const ACCOUNTS_COPY = Object.freeze({
  title: 'Accounts',
  description: 'The AI that Ask plans with, AI tools and API keys. Keys stay in this Mac’s keychain.',
  keysHeading: 'API keys',
  keyField: (name: string) => `${name} API key`,
  keyPlaceholder: 'Paste a key',
  saved: (hint: string | null) => hint ? `Saved · ends in ${hint}` : 'Saved',
  notSaved: 'No key saved',
  save: 'Save',
  saving: 'Saving…',
  saveFailed: 'Couldn’t save this key. Check that it is the whole key.',
  test: 'Test',
  testing: 'Testing…',
  forget: 'Forget',
  forgetConfirm: (name: string) => `Forget the ${name} key on this Mac?`,
  /** Cancels a Forget; not 'Keep', which is the editor's word for applying a draft to the photo. */
  keep: 'Don’t forget',
  forgetFailed: 'Couldn’t forget this key. Try again.',
  keyUse: 'Let the image engine use this key',
  /** The switch's second line, read as its description: the cost is said in the open, not in a bracket. */
  keyUseSpend: 'It can then spend with this key: on image generation, and on planning and review when Ask plans with it.',
  restartToUse: 'Restart the engine to use it.',
  forgetSwitchKept: 'This key was forgotten, but the image engine setting for this provider could not be turned off. It will apply to the next key you save.',
  keyUseFailed: 'Couldn’t change this setting. Try again.',
  keysUnreadable: 'Couldn’t read the saved keys.',
  clisHeading: 'AI tools',
  installed: 'Installed',
  signedIn: 'Signed in',
  notSignedIn: 'Not signed in',
  cantTell: 'Sign-in not confirmed',
  notInstalled: 'Not installed',
  signIn: 'Sign in…',
  signInOpened: 'Finish signing in in Terminal, then come back here.',
  signInFailed: 'Couldn’t open Terminal to sign in.',
  checkAgain: 'Check again',
  checking: 'Checking…',
  clisUnreadable: 'Couldn’t check the AI tools on this Mac.',
  engineHeading: 'Image engine',
  plannerLabel: 'Ask plans with',
  plannerNone: 'Choose…',
  plannerFailed: 'Couldn’t change how Ask plans. Try again.',
  startSandbox: 'Start Cut-out Helper',
  startingSandbox: 'Starting…',
  /** Names the helper's row, so its state beside it can be a word or two (HELPER_STATE_COPY). */
  helperLabel: 'Cut-out helper',
  sandboxFailed: 'Couldn’t start the cut-out helper.',
  sandboxHowToSummary: 'How to install',
  sandboxHowTo: 'The cut-out helper runs on Colima. In Terminal, run: brew install colima docker, then choose Check again.',
  sandboxCheckFailed: 'Couldn’t check for the cut-out helper. Try again.',
  notSignedInPlanner: 'not signed in',
  cantTellPlanner: 'sign-in not confirmed',
  // The default (not set up) needs nothing from the person, so it shows nothing.
  nativeModels: {
    configured: 'This Mac’s GPU models are set up.',
    'not-configured': null,
  } satisfies Record<DesktopEngineSetup['nativeModels'], string | null>,
  switchPlanner: (name: string) => `Use ${name}`,
  openPreferences: 'Preferences…',
  close: 'Close',
});

export const PROVIDER_NAMES = Object.freeze({ openai: 'OpenAI', gemini: 'Google Gemini' } satisfies Record<DesktopKeyProvider, string>);

export const KEY_TEST_COPY = Object.freeze({
  ok: 'Works',
  rejected: 'The provider refused this key',
  'rate-limited': 'Too many tries, wait a minute',
  unreachable: 'Couldn’t reach the provider',
  failed: 'Couldn’t check',
} satisfies Record<KeyTestResult, string>);

export const CLI_NAMES = Object.freeze({
  claude: 'Claude Code', codex: 'Codex', gemini: 'Gemini CLI', agy: 'Antigravity',
} satisfies Record<DesktopAccountCliId, string>);

/** Where to get each tool: plain text, never a link or a command the app runs. */
export const CLI_WHERE = Object.freeze({
  claude: 'Get it from claude.com/claude-code.',
  codex: 'Get it from github.com/openai/codex.',
  gemini: 'Get it from github.com/google-gemini/gemini-cli.',
  agy: 'It comes with Google Antigravity, from antigravity.google.',
} satisfies Record<DesktopAccountCliId, string>);

const KEY_PLANNERS: ReadonlySet<DesktopEnginePlanner> = new Set(['openai', 'gemini']);

const PLANNER_CLI: Partial<Record<DesktopEnginePlanner, DesktopAccountCliId>> = { 'claude-cli': 'claude', 'codex-cli': 'codex', 'agy-cli': 'agy' };

/** The command each tool answers to in Terminal, for the "Can’t tell" next step. */
const CLI_COMMAND = Object.freeze({ claude: 'claude', codex: 'codex', gemini: 'gemini', agy: 'agy' } satisfies Record<DesktopAccountCliId, string>);

/** The next step when the app can't tell whether a tool is signed in. */
export function cantTellNextStep(id: DesktopAccountCliId): string {
  return `Open Terminal and run ${CLI_COMMAND[id]} once to sign in.`;
}

/** A planner backed by a tool that is not installed or not signed in says so in the menu. */
export function plannerLabel(planner: DesktopEnginePlanner, clis?: readonly { readonly id: DesktopAccountCliId; readonly installed: boolean; readonly signedIn: 'yes' | 'no' | 'unknown' }[]): string {
  const base = plannerBaseLabel(planner);
  const cliId = PLANNER_CLI[planner];
  const cli = cliId && clis ? clis.find(entry => entry.id === cliId) : undefined;
  if (cli && !cli.installed) return `${base} · ${ACCOUNTS_COPY.notInstalled.toLowerCase()}`;
  if (cli && cli.signedIn === 'no') return `${base} · ${ACCOUNTS_COPY.notSignedInPlanner}`;
  if (cli && cli.signedIn === 'unknown') return `${base} · ${ACCOUNTS_COPY.cantTellPlanner}`;
  return base;
}

type CliState = { readonly id: DesktopAccountCliId; readonly installed: boolean; readonly signedIn: 'yes' | 'no' | 'unknown' };

/**
 * Whether Ask has a planner that is confirmed to work, and if not, why and what the person can do.
 * A CLI planner is confirmed only when its tool reports signed in; a key planner (its switch is on, or the shell would
 * not have chosen it) until a Test in this dialog says the provider refused the key. Nothing here picks a planner:
 * `switchTo` only names a signed-in tool the person may choose with their own click.
 */
export type PlannerReadiness =
  | { readonly kind: 'ready' }
  | { readonly kind: 'checking' }
  | { readonly kind: 'none'; readonly switchTo: DesktopEnginePlanner | null }
  | {
    readonly kind: 'unconfirmed'; readonly planner: DesktopEnginePlanner;
    readonly reason: 'not-installed' | 'not-signed-in' | 'cant-tell' | 'key-refused'; readonly cli: DesktopAccountCliId | null;
    readonly switchTo: DesktopEnginePlanner | null;
  };

export function plannerReadiness(
  planner: DesktopEngineSetup['planner'],
  /** Undefined while loading; null when the host has no tool list or could not read it. */
  clis: readonly CliState[] | null | undefined,
  keyTests: Readonly<Partial<Record<DesktopKeyProvider, KeyTestResult>>> = {},
): PlannerReadiness {
  const signedIn = (choice: DesktopEnginePlanner) => {
    const id = PLANNER_CLI[choice];
    return id !== undefined && (clis ?? []).some(cli => cli.id === id && cli.installed && cli.signedIn === 'yes');
  };
  const chosen = planner.chosen;
  const switchTo = planner.choices.find(choice => choice !== chosen && signedIn(choice)) ?? null;
  if (chosen === null) return { kind: 'none', switchTo };
  if (KEY_PLANNERS.has(chosen)) {
    const result = keyTests[chosen as DesktopKeyProvider];
    return result === 'rejected' ? { kind: 'unconfirmed', planner: chosen, reason: 'key-refused', cli: null, switchTo } : { kind: 'ready' };
  }
  const id = PLANNER_CLI[chosen] ?? null;
  if (clis === undefined) return { kind: 'checking' };
  const cli = id === null ? undefined : (clis ?? []).find(entry => entry.id === id);
  if (cli?.installed && cli.signedIn === 'yes') return { kind: 'ready' };
  const reason = cli === undefined || cli.signedIn === 'unknown' ? 'cant-tell' : !cli.installed ? 'not-installed' : 'not-signed-in';
  return { kind: 'unconfirmed', planner: chosen, reason, cli: id, switchTo };
}

/** The sentence for a planner that is not confirmed working; null when it is (or while the tools are checked). */
export function plannerReadinessLine(readiness: PlannerReadiness): string | null {
  if (readiness.kind === 'ready' || readiness.kind === 'checking') return null;
  if (readiness.kind === 'none') {
    return 'Ask has no AI to plan with yet, so it can’t edit photos. Sign in to one of the AI tools below, or save an API key and let the image engine use it.';
  }
  const name = plannerBaseName(readiness.planner);
  switch (readiness.reason) {
    case 'not-installed': return `Ask is set to plan with ${name}, but ${name} isn’t installed on this Mac, so Ask can’t plan.`;
    case 'not-signed-in': return `Ask is set to plan with ${name}, but ${name} isn’t signed in, so Ask can’t plan yet.`;
    case 'cant-tell': return `Ask is set to plan with ${name}, but this app can’t confirm ${name} is signed in, so Ask may not work. Open Terminal and run ${CLI_COMMAND[readiness.cli ?? 'claude']} once to sign in, then check again.`;
    case 'key-refused': return `Ask is set to plan with your ${name}, but the provider refused that key. Save a new key below.`;
  }
}

/** The planner's name without the cost note, for sentences and the "Use …" button. */
export function plannerBaseName(planner: DesktopEnginePlanner): string {
  return planner === 'claude-cli' ? CLI_NAMES.claude
    : planner === 'codex-cli' ? CLI_NAMES.codex
      : planner === 'agy-cli' ? 'Antigravity'
        : `${PROVIDER_NAMES[planner]} API key`;
}

function plannerBaseLabel(planner: DesktopEnginePlanner): string {
  const name = plannerBaseName(planner);
  return KEY_PLANNERS.has(planner) ? `${name} · costs per request` : name;
}

/** The helper's state beside its row label. The engine panel has no label, so it says SANDBOX_COPY's whole sentences. */
export const HELPER_STATE_COPY = Object.freeze({
  ready: 'Ready',
  stopped: 'Stopped',
  // No repair step: neither Start Cut-out Helper nor an app restart installs the missing part (engineSetup.ts only looks for it).
  'image-missing': 'Incomplete. Ask still works without it.',
  'not-installed': 'Not installed. Ask can still plan and adjust.',
} satisfies Record<DesktopEngineSetup['sandbox'], string>);

export { SANDBOX_COPY } from './sandboxCopy';

/** "Installed · Signed in", or "Not installed". Versions stay out of a person's way. */
export function cliStatusLine(cli: { readonly installed: boolean; readonly version?: string; readonly signedIn: 'yes' | 'no' | 'unknown' }): string {
  if (!cli.installed) return ACCOUNTS_COPY.notInstalled;
  const state = cli.signedIn === 'yes' ? ACCOUNTS_COPY.signedIn : cli.signedIn === 'no' ? ACCOUNTS_COPY.notSignedIn : ACCOUNTS_COPY.cantTell;
  return `${ACCOUNTS_COPY.installed} · ${state}`;
}
