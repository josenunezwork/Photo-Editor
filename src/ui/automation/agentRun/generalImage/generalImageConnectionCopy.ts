import type { GeneralImageEnginePinSide, GeneralImageEngineRestart } from '@/lib/automation/generalImage/engineProblem';
import { PROJECT_METHOD_AUTHORING_RECIPIENT_NAMES, PROJECT_METHOD_AUTHORING_RECIPIENTS } from '@/lib/automation/generalImage/methodAuthoringLimits';
import { APP_SLUG } from '@/lib/brand';
import { isAppPageOrigin } from '@/lib/platform/host/appPageOrigin';
import { GENERAL_IMAGE_WORKER_ORIGIN } from '@/lib/security/imageWorkerOrigin';
import type { EngineConnection } from './generalImageConnection';
import { generalImageMoney } from './generalImageMoney';
import type { GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { clockTimeText } from '@/lib/shell/timeFormat';

const repositoryFolder = typeof __DEV_ENGINE_REPOSITORY_FOLDER__ === 'undefined' ? null : __DEV_ENGINE_REPOSITORY_FOLDER__;
const FOLDER_TO_REPLACE = `/path/to/${APP_SLUG}`;

export function engineSetupCommand(folder: string | null, script: 'engine' | 'engine:doctor', origin: string | null = typeof window === 'undefined' ? null : window.location.origin, flags = ''): string {
  const quotedFolder = (folder ?? FOLDER_TO_REPLACE).replace(/'/g, "'\\''");
  if (origin !== null && !isAppPageOrigin(origin)) {
    const page = new URL(origin);
    if (!['http:', 'https:'].includes(page.protocol) || page.origin !== origin) throw Error('Invalid editor origin.');
  }
  const port = new URL(GENERAL_IMAGE_WORKER_ORIGIN).port;
  const passed = [origin !== null ? `--origin '${origin.replace(/'/g, "'\\''")}'${port === '48732' ? '' : ` --port ${port}`}` : '', flags].filter(Boolean).join(' ');
  return `cd '${quotedFolder}' && npm run ${script}${passed ? ` -- ${passed}` : ''}`;
}

/** The one builder of a copied start or restart command. */
const startAgain = (carry = '', first = ''): string => engineSetupCommand(repositoryFolder, 'engine', undefined,
  [first, ...carry.split(',')].filter(Boolean).map(entry => `--${entry.replace(':', ' ')}`).join(' '));

const connected = 'The image engine is ready.';

export interface EngineHostMismatch { readonly sentence: string; readonly linkText: string; readonly href: string }

/**
 * The engine pairs with this editor only on its own loopback address (127.0.0.1); a page opened on `localhost` (or the
 * IPv6 loopback) is a different origin and never receives the pairing offer. Returns the same page on the address the
 * engine expects, or null when the page is already there or is not on a loopback name.
 */
export function engineHostMismatch(page: Pick<Location, 'hostname' | 'protocol' | 'port' | 'pathname' | 'search' | 'hash'> | null = typeof window === 'undefined' ? null : window.location): EngineHostMismatch | null {
  if (page === null || !['localhost', '[::1]', '::1'].includes(page.hostname) || !['http:', 'https:'].includes(page.protocol)) return null;
  const expected = new URL(GENERAL_IMAGE_WORKER_ORIGIN).hostname;
  const href = `${page.protocol}//${expected}${page.port ? `:${page.port}` : ''}${page.pathname}${page.search}${page.hash}`;
  return { sentence: `This page is open on ${page.hostname}, but the engine connects through ${expected}.`, linkText: `Open this page on ${expected}`, href };
}

/** Names every planner the engine can set up a look with, in the words the sharing sentence uses for each. */
export function engineMethodUnavailable(): string {
  const names = PROJECT_METHOD_AUTHORING_RECIPIENTS.map(recipient => PROJECT_METHOD_AUTHORING_RECIPIENT_NAMES[recipient]);
  return `Setting up your look needs an image engine whose planner is ${names.slice(0, -1).join(', ')} or ${names.at(-1)}.`;
}

/** Why a connected engine does not set up a look: it said it can't, or its check brought no answer. */
export type EngineMethodRefusal = 'unavailable' | 'no-answer';

export function engineMethodRefusalSentence(refusal: EngineMethodRefusal): string {
  const sentences: Readonly<Record<EngineMethodRefusal, string>> = {
    unavailable: engineMethodUnavailable(),
    'no-answer': 'The image engine didn’t answer whether it can set up your look. Check again, or set it up on this device.',
  };
  return sentences[refusal];
}

export const ENGINE_CONNECTION_COPY = Object.freeze({
  idle: 'Image Engine',
  capacity: 'The engine has too many open connections. Restart it in Terminal.',
  replay: 'The engine replays recorded results without generating images.',
  connected,
  working: 'Image engine working…',
  absent: 'The image engine isn’t reachable on this computer.',
  originRefused: 'Restart the engine with the command below to allow this page address.',
  proofRequired: 'Open the editor link shown by the engine in Terminal to connect.',
  wrongVersion: 'The image engine is a different version from this page. Restart it to match.',
  interrupted: 'The connection to the image engine was interrupted.',
  modelMissing: 'The engine is connected and needs a model provider sign-in.',
  providerLimited: 'The engine’s model is unavailable right now. Restart the engine to carry on.',
  runtimeUnavailable: 'The engine is connected. Check its Terminal output to finish setup.',
  providerSetup: 'Sign in to a model provider for the engine, then check the connection.',
  imageServiceOff: 'The engine can plan edits. Image generation and fill are off.',
  imageServiceSetup: 'To enable image generation, choose an image provider with --image-provider openai (with the OpenAI planner) or --image-provider gemini, and add --image-cost-micros <your per-request ceiling in micro-dollars> to the start command. One dollar is 1000000 micro-dollars. Restart the engine, then check the connection. Sending a photo still requires your choice and a spending limit in the editor.',
  checkAgain: 'Check Connection',
  dismissAriaLabel: 'Close image engine setup',
  showSetup: 'Image Engine…',
  hideSetup: 'Hide Setup',
  setup: 'Start the image engine on this computer',
  prerequisites: 'Requires Docker or a compatible runtime, plus a provider sign-in. Run in Terminal.',
  repositoryLocation: repositoryFolder === null ? `Replace ${FOLDER_TO_REPLACE} with your repository folder’s location.` : null,
  // The worker origin may live in a cyclic chunk; read it when setup is shown, after modules initialize.
  get command() { return engineSetupCommand(repositoryFolder, 'engine'); },
  /** Starts the engine again with the saved settings and the typed ones it can repeat; null when that would be another engine (engineProblem.ts). */
  restartCommand: (restart?: GeneralImageEngineRestart | null): string | null => restart?.omits === 'models' ? null : startAgain(restart?.carry),
  /** The same, accepting the installed build on the side that refused it in place of a fixed version in its settings. */
  acceptInstalledCommand: (side: GeneralImageEnginePinSide, carry?: string) => startAgain(carry, `${side}-executable-profile:installed`),
  copyStart: 'Copy Start Command',
  troubleshooting: 'Image generation and troubleshooting',
  doctor: 'For connection or model setup problems:',
  get doctorCommand() { return engineSetupCommand(repositoryFolder, 'engine:doctor'); },
  copyDoctor: 'Copy Doctor Command',
  copy: 'Copy Command',
  /** The one-command row every state that isn't ready shows, so the fix is never behind a disclosure. */
  fixIt: 'Fix it',
  copyRestart: 'Copy Restart Command',
  copied: 'Copied',
  copyFailed: 'Could not copy. Type the command above in a terminal on this computer.',
  connect: 'Connect Image Engine',
  found: 'The image engine was found on this computer.',
  checking: 'Checking…',
  methodChecking: 'Checking whether the image engine can set up your look…',
  // The recipient list may live in a chunk that initializes later; read it when the sentence is shown.
  get methodUnavailable() { return engineMethodUnavailable(); },
  useOnDevice: 'Use On-Device Steps',
  estimate: (minutes: number | null, cost: number | null) => minutes === null && cost === null ? connected : `${minutes === null ? 'Image engine connected' : `Image engine · about ${minutes <= 1 ? 'a minute' : `${minutes} minutes`}`}${cost === null ? '' : ` · about ${generalImageMoney(cost)}`}`,
  exceeds: 'This request’s estimated cost exceeds your spending limit. Raise it under Limits before sending.',
});

export const ENGINE_SPENDING_COPY = Object.freeze({
  limits: 'Spending limits',
  /** The door's quiet link that opens the limits form: the form's own name, `limits`. */
  limitsLink: 'Spending limits…',
  help: 'Covers planning, review and image edits.',
  session: 'This session (USD)',
  sessionHelp: 'Starts when the engine starts.',
  daily: 'Last 24 hours (USD)',
  dailyHelp: 'Counts the last 24 hours, not the calendar day.',
  save: 'Save',
  loading: 'Reading spending limits…',
  saved: 'Spending limits saved.',
  unavailable: 'Could not read the engine’s spending limits.',
  saveFailed: 'Could not confirm the change. Close and reopen Spending limits to check the current limits.',
  raiseTitle: 'Raise the spending limit?',
  raiseSession: (from: string, to: string) => `Raise the session limit for paid image work from ${from} to ${to}?`,
  raiseDaily: (from: string, to: string) => `Raise the daily limit for paid image work from ${from} to ${to}?`,
  alsoLowersSession: (from: string, to: string) => `The session limit goes down from ${from} to ${to} at the same time.`,
  alsoLowersDaily: (from: string, to: string) => `The daily limit goes down from ${from} to ${to} at the same time.`,
  raiseConfirm: 'Raise limit',
  raiseExpired: 'That question is out of date, so the limits have not changed. Press Save to ask again.',
  raiseOldEngine: 'This image engine is too old to raise a limit from here. Update it, then try again.',
});

/** The single engine state model: what the indicator says and which next step it offers. */
export type EngineConnectionState = 'checking' | 'absent' | 'origin-refused' | 'proof-required' | 'wrong-version' | 'found' | 'model-missing' | 'provider-limited' | 'runtime-unavailable' | 'connected' | 'working' | 'interrupted' | 'capacity' | 'replay';
export type EngineNextStep = 'connect' | 'setup' | 'check' | null;
export const REPLAY_ENGINE_WORKER_ID = 'replay-engine';

export function engineImageServiceOff(connection: EngineConnection): boolean {
  return connection.phase === 'connected' && connection.worker !== null && connection.worker.workerId !== REPLAY_ENGINE_WORKER_ID
    && connection.worker.providerReady && connection.worker.imageService === null;
}

export function engineConnectionState(connection: EngineConnection, working: boolean): EngineConnectionState {
  if (connection.phase === 'interrupted' || connection.phase === 'capacity') return connection.phase;
  if (connection.phase !== 'connected') return connection.phase;
  if (connection.worker?.workerId === REPLAY_ENGINE_WORKER_ID) return 'replay';
  // A known provider state (halt, sign-out) explains a model that isn't ready better than the generic sign-in line.
  // It never replaces 'connected' or 'working': a ready engine keeps every check that depends on those.
  // Only a halt or a sign-out can make a model unready; an advisory quota or rate limit next to it leaves the doctor's sign-in line.
  if (connection.worker !== null && !connection.worker.providerReady) {
    const kind = connection.worker.providerState?.kind;
    return kind === 'halted' || kind === 'signed-out' ? 'provider-limited' : 'model-missing';
  }
  if (connection.worker?.runtime === 'unavailable') return 'runtime-unavailable';
  return working ? 'working' : 'connected';
}

/**
 * The few words a status label may use, shared with Ask's engine chip: on, working, off, or needs a look. `standIn` is the replay engine's own word, so a stand-in is never labelled as a real engine that is on. Which
 * problem it is belongs in the state's sentence and its fix, not in the label. `unknown` is the bare name while a
 * check runs.
 */
export const ENGINE_STATE_WORDS = Object.freeze({ unknown: 'Image Engine', on: 'Image Engine on', working: 'Image Engine working', off: 'Image Engine off', attention: 'Image Engine needs a look', standIn: 'Stand-in engine' });

export const ENGINE_CONNECTION_STATES: Readonly<Record<EngineConnectionState, Readonly<{ label: string; sentence: string; next: EngineNextStep; live: boolean }>>> = Object.freeze({
  checking: { label: ENGINE_STATE_WORDS.unknown, sentence: ENGINE_CONNECTION_COPY.checking, next: null, live: false },
  absent: { label: ENGINE_STATE_WORDS.off, sentence: ENGINE_CONNECTION_COPY.absent, next: 'setup', live: false },
  'origin-refused': { label: ENGINE_STATE_WORDS.attention, sentence: ENGINE_CONNECTION_COPY.originRefused, next: 'setup', live: false },
  'proof-required': { label: ENGINE_STATE_WORDS.attention, sentence: ENGINE_CONNECTION_COPY.proofRequired, next: null, live: false },
  'wrong-version': { label: ENGINE_STATE_WORDS.attention, sentence: ENGINE_CONNECTION_COPY.wrongVersion, next: 'setup', live: false },
  found: { label: ENGINE_STATE_WORDS.attention, sentence: ENGINE_CONNECTION_COPY.found, next: 'connect', live: false },
  'model-missing': { label: ENGINE_STATE_WORDS.attention, sentence: ENGINE_CONNECTION_COPY.modelMissing, next: 'setup', live: false },
  'provider-limited': { label: ENGINE_STATE_WORDS.attention, sentence: ENGINE_CONNECTION_COPY.providerLimited, next: 'setup', live: false },
  'runtime-unavailable': { label: ENGINE_STATE_WORDS.attention, sentence: ENGINE_CONNECTION_COPY.runtimeUnavailable, next: 'setup', live: false },
  connected: { label: ENGINE_STATE_WORDS.on, sentence: ENGINE_CONNECTION_COPY.connected, next: null, live: true },
  working: { label: ENGINE_STATE_WORDS.working, sentence: ENGINE_CONNECTION_COPY.working, next: null, live: true },
  interrupted: { label: ENGINE_STATE_WORDS.attention, sentence: ENGINE_CONNECTION_COPY.interrupted, next: 'check', live: false },
  capacity: { label: ENGINE_STATE_WORDS.attention, sentence: ENGINE_CONNECTION_COPY.capacity, next: 'check', live: false },
  replay: { label: ENGINE_STATE_WORDS.standIn, sentence: ENGINE_CONNECTION_COPY.replay, next: null, live: false },
});

/**
 * Transport phases that re-check by themselves when the window regains focus or shortly after a command is copied,
 * so the person never has to press Check after fixing the engine in Terminal. A connected transport (model missing,
 * runtime unavailable) and an interrupted one already refresh on focus and on a timer.
 */
export const ENGINE_RECHECK_PHASES: ReadonlySet<EngineConnection['phase']> = new Set(['absent', 'origin-refused', 'proof-required', 'wrong-version', 'found', 'capacity']);
/** How long after Copy Command the indicator re-checks, and the shortest gap between two automatic re-checks. */
export const ENGINE_RECHECK_AFTER_COPY_MS = 4_000;
export const ENGINE_RECHECK_DEBOUNCE_MS = 2_000;

/** Planner providers in the words generalImageDisplayNames uses for them. */
const PROVIDER_STATE_NAMES: Readonly<Record<string, string>> = Object.freeze({
  gemini: 'Gemini', openai: 'OpenAI', anthropic: 'Anthropic', 'claude-cli': 'Claude', 'codex-cli': 'Codex', 'agy-cli': 'Antigravity',
});

/** Provider ids joined with a comma ("openai, gemini") as the names a person knows; an id with no name stays as it is. */
export function engineProviderNames(recipients: string): string {
  return recipients.split(',').map(id => { const key = id.trim(); return Object.hasOwn(PROVIDER_STATE_NAMES, key) ? PROVIDER_STATE_NAMES[key] : key; }).join(', ');
}

/**
 * What the engine's provider state means for the person, naming the provider when the planner and critic share one.
 * Null when the engine reports no provider state. This module stays free of runtime imports from the engine's
 * routing and display-name modules: either one put this connection copy in a cyclic production chunk.
 */
export function engineProviderStateSentence(
  worker: Pick<GeneralImageWorkerStatus, 'provider' | 'modelRouting' | 'providerState'> | null | undefined,
  locale?: string,
): string | null {
  const state = worker?.providerState;
  if (!worker || !state) return null;
  const planner = worker.modelRouting ? worker.modelRouting.plannerProvider : worker.provider;
  const routing = worker.modelRouting;
  const shared = !routing || [routing.critic.provider, routing['expert-critic']?.provider].every(provider => (provider ?? planner) === planner);
  const name = (shared && Object.hasOwn(PROVIDER_STATE_NAMES, planner) ? PROVIDER_STATE_NAMES[planner] : null) ?? 'The model';
  switch (state.kind) {
    case 'quota': return `${name} has used up its usage quota. Restart the engine with a different model to carry on now.`;
    case 'rate-limited': return `${name} is busy. Try again in a few minutes.`;
    // A command-line tool's sign-in is read again on every request; a key only when the engine starts.
    case 'signed-out': return ['claude-cli', 'codex-cli', 'agy-cli'].includes(planner) ? `${name} is signed out. Sign in, then send again.` : `${name} is signed out. Sign in, then restart the engine.`;
    case 'halted': return state.until === undefined
      ? `${name} paused after a cleanup problem. Restart the engine to carry on.`
      : `${name} paused after a cleanup problem until ${clockTimeText(state.until, { locale })}.`;
  }
}

/** Says a provider has a newer model the engine cannot price yet. Null when there is none. The engine stays ready. */
export function engineNewerModelSentence(worker: Pick<GeneralImageWorkerStatus, 'newerModels'> | null | undefined): string | null {
  const models = worker?.newerModels;
  if (!models?.length) return null;
  return `The engine is ready. ${models.length === 1 ? 'A newer model is' : 'Newer models are'} available (${models.join(', ')}). The engine keeps using the current one until an update adds the new price.`;
}
