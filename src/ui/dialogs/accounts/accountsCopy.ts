// Words for the desktop Accounts dialog (docs/adr/0277-draft-adr-the-desktop-accounts-dialog.md). "Forget" is the verb for a stored key, as in
// ADR 0265: it deletes the key from this computer.

import type {
  DesktopAccountCliId, DesktopEnginePlanner, DesktopEngineSetup, DesktopKeyProvider, DESKTOP_KEY_TEST_RESULTS,
} from '@/lib/platform/host/desktopBridgeContract';

export type KeyTestResult = (typeof DESKTOP_KEY_TEST_RESULTS)[number];

export const ACCOUNTS_COPY = Object.freeze({
  title: 'Accounts',
  description: 'API keys and AI tools this app can use. Keys stay in this Mac’s keychain.',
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
  keep: 'Keep',
  forgetFailed: 'Couldn’t forget this key. Try again.',
  keyUse: 'The image engine may use this key (it can then spend on image generation)',
  restartToUse: 'Restart the engine to use it.',
  forgetSwitchKept: 'This key was forgotten, but the image engine setting for this provider could not be turned off. It will apply to the next key you save.',
  keyUseFailed: 'Couldn’t change this setting. Try again.',
  keysUnreadable: 'Couldn’t read the saved keys.',
  clisHeading: 'AI command-line tools',
  installed: 'Installed',
  signedIn: 'Signed in',
  notSignedIn: 'Not signed in',
  cantTell: 'Can’t tell',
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
  startSandbox: 'Start helper',
  startingSandbox: 'Starting the cut-out helper…',
  sandboxFailed: 'Couldn’t start the cut-out helper.',
  sandboxHowToSummary: 'How to install…',
  sandboxHowTo: 'The helper app is Colima. In Terminal, run: brew install colima docker. Then reopen Accounts.',
  notSignedInPlanner: 'not signed in',
  nativeModels: {
    configured: 'Mac GPU models: set up',
    'not-configured': 'Mac GPU models: not set up; the editor uses its built-in models',
  } satisfies Record<DesktopEngineSetup['nativeModels'], string>,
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
  claude: 'Claude Code', codex: 'Codex', gemini: 'Gemini CLI', agy: 'Antigravity (agy)',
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
  return base;
}

function plannerBaseLabel(planner: DesktopEnginePlanner): string {
  const name = planner === 'claude-cli' ? CLI_NAMES.claude
    : planner === 'codex-cli' ? CLI_NAMES.codex
      : planner === 'agy-cli' ? 'Antigravity'
        : `${PROVIDER_NAMES[planner]} API key`;
  return KEY_PLANNERS.has(planner) ? `${name} · costs per request` : name;
}

export { SANDBOX_COPY } from './sandboxCopy';

/** "Installed · Signed in", or "Not installed". Versions stay out of a person's way. */
export function cliStatusLine(cli: { readonly installed: boolean; readonly version?: string; readonly signedIn: 'yes' | 'no' | 'unknown' }): string {
  if (!cli.installed) return ACCOUNTS_COPY.notInstalled;
  const state = cli.signedIn === 'yes' ? ACCOUNTS_COPY.signedIn : cli.signedIn === 'no' ? ACCOUNTS_COPY.notSignedIn : ACCOUNTS_COPY.cantTell;
  return `${ACCOUNTS_COPY.installed} · ${state}`;
}
