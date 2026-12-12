// Words for the desktop Accounts dialog (docs/adr/draft-desk-accounts-ui.md). "Forget" is the verb for a stored key, as in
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
  forgetFailed: 'Couldn’t forget this key. Try again.',
  keyUse: 'The image engine may use this key (it can then spend on image generation)',
  restartToUse: 'Restart the engine to use it.',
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
  startSandbox: 'Start sandbox',
  startingSandbox: 'Starting the sandbox…',
  sandboxFailed: 'Couldn’t start the sandbox.',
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

export function plannerLabel(planner: DesktopEnginePlanner): string {
  const name = planner === 'claude-cli' ? CLI_NAMES.claude
    : planner === 'codex-cli' ? CLI_NAMES.codex
      : planner === 'agy-cli' ? 'Antigravity'
        : `${PROVIDER_NAMES[planner]} API key`;
  return KEY_PLANNERS.has(planner) ? `${name} · costs per request` : name;
}

export const SANDBOX_COPY = Object.freeze({
  ready: 'Sandbox ready',
  stopped: 'Sandbox stopped',
  'image-missing': 'Sandbox image missing: the engine runs without it',
  'not-installed': 'Not installed: Ask can still plan and adjust; cut-outs and tools it writes need Colima (brew install colima docker)',
} satisfies Record<DesktopEngineSetup['sandbox'], string>);

/** "Installed · v1.2 · Signed in", or "Not installed". */
export function cliStatusLine(cli: { readonly installed: boolean; readonly version?: string; readonly signedIn: 'yes' | 'no' | 'unknown' }): string {
  if (!cli.installed) return ACCOUNTS_COPY.notInstalled;
  const state = cli.signedIn === 'yes' ? ACCOUNTS_COPY.signedIn : cli.signedIn === 'no' ? ACCOUNTS_COPY.notSignedIn : ACCOUNTS_COPY.cantTell;
  return [ACCOUNTS_COPY.installed, cli.version ? `v${cli.version}` : null, state].filter(Boolean).join(' · ');
}
