// Words and pure decisions for the desktop Power screen (docs/adr/2082-draft-adr-one-screen-says-what-drives-the-mac-app.md).
// "Forget" is the verb for a stored key, as in ADR 0265: it deletes the key from this computer.

import { AGY_PLAN_USE, agyImageVersionRefusal } from '@/lib/shell/agyPlan';
import type {
  DesktopAccountCliId, DesktopEngineConfigure, DesktopEnginePictures, DesktopEnginePlanner, DesktopEngineSetup, DesktopKeyProvider, DesktopPicturesReport, DesktopPictureService, DESKTOP_KEY_TEST_RESULTS,
} from '@/lib/platform/host/desktopBridgeContract';

export type KeyTestResult = (typeof DESKTOP_KEY_TEST_RESULTS)[number];

export const ACCOUNTS_COPY = Object.freeze({
  title: 'Power',
  description: 'Choose what does the thinking and what makes pictures. Keys stay in this Mac’s keychain.',
  accountsHeading: 'Your accounts',
  macHeading: 'On this Mac',
  thinking: 'Thinking',
  pictures: 'Pictures',
  thinkingQuestion: 'What should do the thinking?',
  picturesQuestion: 'What should make pictures?',
  nothingChosen: 'Nothing chosen yet',
  choose: 'Choose…',
  inUse: 'In use',
  /** Instead of that, while the running engine still does something else. */
  chosen: 'Chosen',
  addKey: 'Add a Key',
  replaceKey: 'Replace Key',
  /** The one question before a key may be spent, said for the job it would pay for. */
  thinkingSpend: 'Thinking will be paid for with this key, every time you ask.',
  picturesSpend: 'Pictures will be paid for with this key.',
  /** Said with that question when the same save stops another key from being used. */
  otherKeyStops: (name: string) => `The ${name} will no longer be used.`,
  useKey: 'Use This Key',
  useAntigravity: 'Use Antigravity',
  notNow: 'Not Now',
  useSetup: 'Use This Setup',
  choiceFailed: 'Couldn’t save this choice. Try again.',
  savingChoice: 'Saving…',
  restarting: 'Restarting…',
  nextStart: 'Your change applies the next time the engine starts.',
  keyHeld: 'The engine keeps using this key until it restarts.',
  oldKeyHeld: 'The engine keeps using the old key until it restarts.',
  restartEngine: 'Restart Engine',
  /** Beside that button, when it could not restart. */
  engineBusy: 'The engine is busy. Your change applies the next time it starts.',
  restartLater: 'This window can’t restart the engine now. Your change applies the next time it starts.',
  restartAloneFailed: 'The image engine didn’t restart. Turn it on again from Ask.',
  restartFailed: 'Saved, but the image engine didn’t restart. Turn it on again from Ask.',
  picturesNoKey: 'Its key is gone, so pictures are off',
  picturesNotAllowed: 'Not allowed to spend yet, so pictures are off',
  picturesNoTool: (name: string) => `${name} isn’t ready on this Mac, so pictures are off`,
  /** The engine is starting, or has not decided whether it can use the choice. */
  picturesChecking: 'Checking what makes pictures…',
  picturesUnknown: 'The engine didn’t say what makes pictures',
  /** The engine has the choice and does not use it, and a restart would not change that. */
  picturesNotUsed: 'The engine isn’t making pictures with this. Choose a source again.',
  /** Added to why the installed version of a tool is refused for pictures: on the card when it is chosen, in the list when it is not. */
  picturesOffRefused: 'Pictures are off until you choose another source or install a checked version.',
  agyNextStep: 'Install a checked version, or wait for an app update.',
  /** The Preferences switch “Allow paid images” is off, which applies on top of the choice here. */
  paidImagesOff: 'Paid images are off in Preferences',
  backup: (name: string) => `${name} if it fails`,
  more: (name: string) => `More for ${name}`,
  keyRefusedNext: 'Forget it from the … menu, then paste a new one.',
  keyField: (name: string) => `${name} API key`,
  keyPlaceholder: 'Paste a key',
  saved: (hint: string | null) => hint ? `Saved · ends in ${hint}` : 'Saved',
  ready: 'Ready',
  endsIn: (hint: string) => `Ends in ${hint}`,
  notSaved: 'No key saved',
  keyRefused: 'Key refused',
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
  forgetSwitchKept: 'This key was forgotten, but the image engine setting for this provider could not be turned off. It will apply to the next key you save.',
  keysUnreadable: 'Couldn’t read the saved keys.',
  keyUnreadable: 'Couldn’t read this key',
  installed: 'Installed',
  signedIn: 'Signed in',
  notSignedIn: 'Not signed in',
  cantTell: 'Sign-in not confirmed',
  notInstalled: 'Not installed',
  refusedTool: 'Can’t be used',
  /** `at` is a folder, or now and then a file or link: the words fit each. Finder, not chmod: its list also holds access-list entries. */
  refusedToolWhy: (at: string) => `It is on this Mac, but other accounts can change ${at}. In Finder, choose Go > Go to Folder and enter that path, then choose File > Get Info and, under Sharing & Permissions, set everyone except you to Read only.`,
  signIn: 'Sign In…',
  signInOpened: 'Finish signing in in Terminal, then come back here.',
  signInFailed: 'Couldn’t open Terminal to sign in.',
  checkAgain: 'Check Again',
  checking: 'Checking…',
  clisUnreadable: 'Couldn’t check the AI tools on this Mac.',
  startSandbox: 'Start Cut-out Helper',
  startingSandbox: 'Starting…',
  /** Names the helper's row, so its state beside it can be a word or two (HELPER_STATE_COPY). */
  helperLabel: 'Cut-out helper',
  sandboxFailed: 'Couldn’t start the cut-out helper.',
  sandboxHowToSummary: 'How to install',
  sandboxHowTo: 'The cut-out helper runs on Colima. In Terminal, run: brew install colima docker, then choose Check Again.',
  sandboxCheckFailed: 'Couldn’t check for the cut-out helper. Try again.',
  // The default (not set up) needs nothing from the person, so it shows nothing.
  nativeModels: {
    configured: 'This Mac’s GPU models are set up.',
    'not-configured': null,
  } satisfies Record<DesktopEngineSetup['nativeModels'], string | null>,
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

type CliState = { readonly id: DesktopAccountCliId; readonly installed: boolean; readonly version?: string; readonly signedIn: 'yes' | 'no' | 'unknown'; readonly refusedAt?: string };

/**
 * Whether Ask has a planner that is confirmed to work, and if not, why and what the person can do.
 * A CLI planner is confirmed only when its tool reports signed in; a key planner (its switch is on, or the shell would
 * not have chosen it) until a Test in this dialog says the provider refused the key. Nothing here picks a planner.
 */
export type PlannerReadiness =
  | { readonly kind: 'ready' }
  | { readonly kind: 'checking' }
  | { readonly kind: 'none' }
  | {
    readonly kind: 'unconfirmed'; readonly planner: DesktopEnginePlanner;
    readonly reason: 'not-installed' | 'not-signed-in' | 'cant-tell' | 'key-refused'; readonly cli: DesktopAccountCliId | null;
  };

export function plannerReadiness(
  planner: DesktopEngineSetup['planner'],
  /** Undefined while loading; null when the host has no tool list or could not read it. */
  clis: readonly CliState[] | null | undefined,
  keyTests: Readonly<Partial<Record<DesktopKeyProvider, KeyTestResult>>> = {},
): PlannerReadiness {
  const chosen = planner.chosen;
  if (chosen === null) return { kind: 'none' };
  if (KEY_PLANNERS.has(chosen)) {
    const result = keyTests[chosen as DesktopKeyProvider];
    return result === 'rejected' ? { kind: 'unconfirmed', planner: chosen, reason: 'key-refused', cli: null } : { kind: 'ready' };
  }
  const id = PLANNER_CLI[chosen] ?? null;
  if (clis === undefined) return { kind: 'checking' };
  const cli = id === null ? undefined : (clis ?? []).find(entry => entry.id === id);
  if (cli?.installed && cli.signedIn === 'yes') return { kind: 'ready' };
  const reason = cli === undefined || cli.signedIn === 'unknown' ? 'cant-tell' : !cli.installed ? 'not-installed' : 'not-signed-in';
  return { kind: 'unconfirmed', planner: chosen, reason, cli: id };
}

/** The sentence for a planner that is not confirmed working; null when it is (or while the tools are checked). */
export function plannerReadinessLine(readiness: PlannerReadiness): string | null {
  if (readiness.kind === 'ready' || readiness.kind === 'checking') return null;
  if (readiness.kind === 'none') {
    return 'Ask has no AI to plan with yet, so it can’t edit photos. Sign in to one of the accounts below, then choose it for Thinking.';
  }
  const name = plannerBaseName(readiness.planner);
  switch (readiness.reason) {
    case 'not-installed': return `Ask is set to plan with ${name}, but ${name} isn’t installed on this Mac, so Ask can’t plan.`;
    case 'not-signed-in': return `Ask is set to plan with ${name}, but ${name} isn’t signed in, so Ask can’t plan yet.`;
    case 'cant-tell': return `Ask is set to plan with ${name}, but this app can’t confirm ${name} is signed in, so Ask may not work. Open Terminal and run ${CLI_COMMAND[readiness.cli ?? 'claude']} once to sign in, then check again.`;
    case 'key-refused': return `Ask is set to plan with your ${name}, but the provider refused that key. Forget it below and save a new one.`;
  }
}

/** The planner's name without the cost note, for sentences and the "Use …" button. */
export function plannerBaseName(planner: DesktopEnginePlanner): string {
  return planner === 'claude-cli' ? CLI_NAMES.claude
    : planner === 'codex-cli' ? CLI_NAMES.codex
      : planner === 'agy-cli' ? 'Antigravity'
        : KEY_NAMES[planner];
}

export const KEY_NAMES = Object.freeze({ openai: 'OpenAI key', gemini: 'Google Gemini key' } satisfies Record<DesktopKeyProvider, string>);

/** The account behind a source: a stored key, a signed-in tool, or nothing. */
export type SourceAccount = { readonly key: DesktopKeyProvider } | { readonly cli: DesktopAccountCliId } | null;
export interface PowerSource<Id extends string> { readonly id: Id; readonly name: string; readonly cost: string; readonly account: SourceAccount;
  /** For a source with no key to spend: what the person must know before choosing it, the first line first, and the button that says yes. */
  readonly consent?: { readonly lines: readonly string[]; readonly yes: string };
}

const SUBSCRIPTION = 'Your subscription · no extra cost';
const PER_REQUEST = 'You pay for each request';

/** Every planner, tools first: a key is the last thing offered for thinking, because each request costs money. */
export const THINKING_SOURCES: readonly PowerSource<DesktopEnginePlanner>[] = Object.freeze([
  { id: 'claude-cli', name: CLI_NAMES.claude, cost: SUBSCRIPTION, account: { cli: 'claude' } },
  { id: 'codex-cli', name: CLI_NAMES.codex, cost: SUBSCRIPTION, account: { cli: 'codex' } },
  { id: 'agy-cli', name: CLI_NAMES.agy, cost: SUBSCRIPTION, account: { cli: 'agy' } },
  { id: 'gemini', name: KEY_NAMES.gemini, cost: PER_REQUEST, account: { key: 'gemini' } },
  { id: 'openai', name: KEY_NAMES.openai, cost: PER_REQUEST, account: { key: 'openai' } },
]);

/**
 * Words for each entry of the contract's `DESKTOP_ENGINE_PICTURES`; the list and its order come from the shell's reply.
 * The Gemini price is the owner's rounded figure for a whole photo (2026-12-23), not a quote: the engine's own limit and
 * receipt say what a picture did cost. OpenAI's depends on size and quality, so no figure is given.
 * Antigravity's lines follow Google's terms and plans page as read on 2026-12-24 (docs/adr/2110-draft-adr-the-mac-app-offers-the-person-s-own-antigravity.md).
 */
export const PICTURE_SOURCES = Object.freeze({
  gemini: { id: 'gemini', name: KEY_NAMES.gemini, cost: 'About $0.16 a picture', account: { key: 'gemini' } },
  openai: { id: 'openai', name: KEY_NAMES.openai, cost: 'You pay for each picture', account: { key: 'openai' } },
  agy: { id: 'agy', name: CLI_NAMES.agy, cost: 'Uses your plan · best for small edits', account: { cli: 'agy' }, consent: {
    lines: [
      'When you send a request, Ask can send your photo or parts of it, and an instruction based on your words, to Google through your Antigravity account.',
      'Your own Antigravity rules and hooks also apply. Antigravity keeps its own copy of the conversation on this Mac, and Google keeps one as your settings there allow.',
      `Google may review what is sent and use it to improve its products unless you opt out in Antigravity’s settings. ${AGY_PLAN_USE}`,
    ],
    yes: ACCOUNTS_COPY.useAntigravity,
  } },
  none: { id: 'none', name: 'Off', cost: 'Only free tools on this Mac', account: null },
} satisfies { readonly [Id in DesktopEnginePictures]: PowerSource<Id> });

export type SourceState = 'ready' | 'unconfirmed' | 'not-signed-in' | 'not-installed' | 'refused' | 'no-key' | 'key-refused' | 'unreadable' | 'checking';
export const SOURCE_STATE_COPY = Object.freeze({
  ready: ACCOUNTS_COPY.ready,
  unconfirmed: ACCOUNTS_COPY.cantTell,
  'not-signed-in': ACCOUNTS_COPY.notSignedIn,
  'not-installed': ACCOUNTS_COPY.notInstalled,
  refused: ACCOUNTS_COPY.refusedTool,
  'no-key': ACCOUNTS_COPY.notSaved,
  'key-refused': ACCOUNTS_COPY.keyRefused,
  unreadable: ACCOUNTS_COPY.keyUnreadable,
  checking: ACCOUNTS_COPY.checking,
} satisfies Record<SourceState, string>);
/** Only these may be chosen; every other state shows its one next step instead. */
export const canChoose = (state: SourceState): boolean => state === 'ready' || state === 'unconfirmed';

export interface AccountFacts {
  /** Undefined while loading; null when the host has no tool list or could not read it. */
  readonly clis: readonly CliState[] | null | undefined;
  /** Undefined while loading; null when the key list could not be read. */
  readonly savedKeys: ReadonlySet<DesktopKeyProvider> | null | undefined;
  readonly keyTests: Readonly<Partial<Record<DesktopKeyProvider, KeyTestResult>>>;
}

export function accountState(account: SourceAccount, facts: AccountFacts): SourceState {
  if (account === null) return 'ready';
  if ('key' in account) {
    if (facts.savedKeys == null) return facts.savedKeys === null ? 'unreadable' : 'checking';
    return !facts.savedKeys.has(account.key) ? 'no-key' : facts.keyTests[account.key] === 'rejected' ? 'key-refused' : 'ready';
  }
  if (facts.clis === undefined) return 'checking';
  const cli = facts.clis?.find(entry => entry.id === account.cli);
  if (cli === undefined) return 'unconfirmed';
  return !cli.installed ? (cli.refusedAt === undefined ? 'not-installed' : 'refused') : cli.signedIn === 'yes' ? 'ready' : cli.signedIn === 'no' ? 'not-signed-in' : 'unconfirmed';
}

/**
 * Why the installed Antigravity makes no pictures, or null when it may or is not there. The shell gives no version for a
 * launcher script or a tool that did not answer; the engine refuses both, so an unknown version is refused here too.
 */
export function agyPicturesRefusal(id: DesktopEnginePictures | null, facts: AccountFacts): string | null {
  const agy = id === 'agy' ? facts.clis?.find(cli => cli.id === 'agy' && cli.installed) : undefined;
  return agy === undefined ? null : agyImageVersionRefusal(agy.version);
}

/**
 * How the running engine differs from the saved choice. `now` is the engine's own report (`null` when it gave none), and
 * `next` what a restart would bring, which the app can only work out; it is never said to be happening now.
 */
export interface PicturesHeld { readonly now: DesktopPicturesReport | null; readonly next: readonly DesktopPictureService[] }

/** The running engine's own report, or null while it has none to give. The only source of what makes pictures now. */
export function picturesReport(setup: DesktopEngineSetup | null): DesktopPicturesReport | null {
  const report = setup?.picturesInUse;
  return report == null || typeof report === 'string' ? null : report;
}

/** What a restarted engine would make pictures with. */
function picturesNext(setup: DesktopEngineSetup, facts: AccountFacts, now: DesktopPicturesReport): readonly DesktopPictureService[] {
  const { chosen, saved } = setup.pictures ?? { chosen: null, saved: null };
  if (chosen === 'agy') return now.uses.includes('agy') || agyPicturesRefusal(chosen, facts) === null ? ['agy'] : [];
  if (saved !== null) return chosen === null || chosen === 'none' ? [] : [chosen];
  // From before there was a choice: the engine tries Gemini, then OpenAI, with the keys that are allowed. It also looks for
  // keys itself, so one it has without this app, or does not use though this app gave it, stays so after a restart.
  return (['gemini', 'openai'] as const).filter(key => {
    const given = setup.keysInUse?.includes(key) ?? false, used = now.uses.includes(key);
    return given === used ? chosen !== null && setup.keyUse[key] && (facts.savedKeys?.has(key) ?? true) : used;
  });
}

/** Null while the saved choice and the engine agree, no engine runs, or a fact that could make them agree is still being read. */
export function picturesHeld(setup: DesktopEngineSetup, facts: AccountFacts): PicturesHeld | null {
  if (setup.picturesInUse === 'unknown') return { now: null, next: [] };
  const now = picturesReport(setup);
  if (now === null) return null;
  const next = picturesNext(setup, facts, now);
  if (now.uses.join() === next.join() && !(now.holds.includes('agy') && !now.uses.includes('agy') && !next.includes('agy'))) return null;
  const reading = setup.pictures?.chosen === 'agy' ? facts.clis === undefined && now.uses.length === 0
    : setup.pictures?.saved === null && facts.savedKeys === undefined && now.uses[0] === next[0];
  return reading ? null : { now, next };
}

const pictureNames = (services: readonly DesktopPictureService[]) => services.map(id => id === 'agy' ? CLI_NAMES.agy : `the ${KEY_NAMES[id]}`).join(' and ');
const agyStopped = ({ now, next }: PicturesHeld) => now !== null && now.uses.length === 0 && now.holds.includes('agy') && !next.includes('agy');
/** What the running engine does, for the card. */
export function picturesHeldLine(held: PicturesHeld): string {
  if (held.now === null) return ACCOUNTS_COPY.picturesUnknown;
  if (held.now.uses.length > 0) return `Still using ${pictureNames(held.now.uses)} until the engine restarts`;
  return agyStopped(held) ? 'No new pictures go to Antigravity' : 'Pictures stay off until the engine restarts';
}
/** The same beside Restart Engine, with what the restart is for. */
export function picturesHeldText(held: PicturesHeld): string {
  const more = held.now === null ? ' Restart it to use the choice here.'
    : agyStopped(held) ? ` One already started may finish. Restart the engine to ${held.next.length === 0 ? 'finish switching' : `make pictures with ${pictureNames(held.next)}`}.` : '';
  return `${picturesHeldLine(held)}.${more}`;
}
/** Keys the engine found by itself (its own key session), while nobody has chosen what makes pictures here. */
export const picturesFoundLine = (uses: readonly DesktopPictureService[]) => `Using ${pictureNames(uses)}, found outside this app`;

/**
 * The one save for choosing `id` to do the thinking. A key for thinking turns on a switch that pictures share, so while
 * nobody has chosen what makes pictures, what makes them now is saved with it: a yes to paid thinking is not a yes to
 * paid pictures.
 */
export function thinkingRequest(id: DesktopEnginePlanner, setup: DesktopEngineSetup): DesktopEngineConfigure {
  if (id !== 'openai' && id !== 'gemini') return { planner: id };
  return {
    planner: id, keyUse: { provider: id, allowed: true },
    ...(setup.pictures !== undefined && setup.pictures.saved === null ? { pictures: setup.pictures.chosen ?? 'none' as const } : {}),
  };
}

export function picturesRequest(id: DesktopEnginePictures): DesktopEngineConfigure {
  const account: SourceAccount = PICTURE_SOURCES[id].account;
  return { pictures: id, ...(account !== null && 'key' in account ? { keyUse: { provider: account.key, allowed: true } } : {}) };
}

/** The saved keys that `request` stops from being used: allowed now, and paying for neither job after it (as the shell's `nextPreferences`). */
export function keysStopped(request: DesktopEngineConfigure, setup: DesktopEngineSetup, facts: AccountFacts): readonly DesktopKeyProvider[] {
  const planner = request.planner ?? setup.planner.saved ?? null;
  const pictures = request.pictures ?? setup.pictures?.saved ?? null;
  if (pictures === null) return [];
  return (['gemini', 'openai'] as const).filter(key => setup.keyUse[key] && facts.savedKeys?.has(key) && planner !== key && pictures !== key);
}

/** What the engine would run with; a save that leaves this the same needs no restart. */
export function engineInputs(setup: DesktopEngineSetup | null): string {
  return JSON.stringify(setup === null ? null : [setup.planner.chosen, setup.pictures?.chosen ?? null, setup.keyUse.openai, setup.keyUse.gemini]);
}

/** The sources a suggestion may name, in the order the list shows them. */
const KEY_PICTURES = [PICTURE_SOURCES.gemini, PICTURE_SOURCES.openai] as const;

export interface PowerSuggestion { readonly line: string; readonly spend: string | null; readonly request: DesktopEngineConfigure }

/**
 * One setup built from what is ready, while either job has nothing. Thinking is only ever a signed-in tool, never a key;
 * a key is only ever suggested for pictures, with what it costs beside the button that says yes to it. Antigravity is
 * never suggested for pictures: the person asks for it by name.
 */
export function powerSuggestion(setup: DesktopEngineSetup, facts: AccountFacts): PowerSuggestion | null {
  const needsThinking = setup.planner.chosen === null;
  const needsPictures = setup.pictures !== undefined && setup.pictures.saved === null && setup.pictures.chosen === null;
  if (!needsThinking && !needsPictures) return null;
  const signedIn = THINKING_SOURCES.filter(source => source.account !== null && 'cli' in source.account
    && setup.planner.choices.includes(source.id) && accountState(source.account, facts) === 'ready');
  const thinking = needsThinking ? signedIn[0] : signedIn.find(source => source.id === setup.planner.chosen);
  if (needsThinking && thinking === undefined) return null;
  const pictures = needsPictures
    ? KEY_PICTURES.filter(source => setup.pictures?.choices.includes(source.id)).find(source => accountState(source.account, facts) === 'ready')
    : undefined;
  if (pictures === undefined) {
    return needsThinking && thinking ? { line: `Use ${thinking.name} for thinking`, spend: null, request: thinkingRequest(thinking.id, setup) } : null;
  }
  const key = pictures.account.key === 'gemini' ? 'your Gemini key' : 'your OpenAI key';
  return {
    line: thinking ? `Use ${thinking.name} for thinking and ${key} for pictures` : `Use ${key} for pictures`,
    spend: `${ACCOUNTS_COPY.picturesSpend} ${pictures.cost}.`,
    request: { ...(thinking ? { planner: thinking.id } : {}), ...picturesRequest(pictures.id) },
  };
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
