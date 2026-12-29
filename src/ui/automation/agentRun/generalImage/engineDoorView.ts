import { DESKTOP_ENGINE_COPY as DESKTOP_SENTENCE, type DesktopEngineView } from './desktopEngineStart';
import { ENGINE_DOOR_COPY as COPY } from './engineDoorCopy';
import type { EngineConnectionState, EngineHostMismatch, EngineMethodRefusal } from './generalImageConnectionCopy';

/**
 * What the engine door shows for one engine state: one headline, one sentence and exactly one primary action.
 * Pure, so every state × {desktop app, browser} is decided in one table and tested without rendering. The actions
 * only name controls that already exist (Turn On Image Engine, Connect, Reconnect, Restart Image Engine, Accounts, the Terminal
 * commands); the door moves where they are shown, never what they do or what they ask the person first.
 */
export type EngineDoorSurface = 'desktop' | 'browser';

export type EngineDoorAction =
  | Readonly<{ kind: 'start-engine'; label: string; busy: boolean }>
  | Readonly<{ kind: 'restart-engine'; label: string; busy: boolean }>
  | Readonly<{ kind: 'copy-command'; label: string; command: EngineDoorCommand; busy: false }>
  | Readonly<{ kind: 'connect' | 'reconnect' | 'open-accounts' | 'check-again' | 'use-on-device' | 'done'; label: string; busy: boolean }>
  | Readonly<{ kind: 'open-page'; label: string; href: string; busy: false }>;

/** A Terminal command: `display` names the folder by its last segment only; `copy` keeps the full path. */
export interface EngineDoorCommand { readonly display: string; readonly copy: string; readonly which: 'start' | 'restart' | 'check' }

export interface EngineDoorOnDetails {
  /** The planner's display name, or null when the engine names none. */
  readonly planner: string | null;
  /** How long an edit usually takes on this device's record, in minutes; null before the first timed edit. */
  readonly usualMinutes: number | null;
  /** Today's spend against the daily limit, already formatted; null while the engine does not report it. */
  readonly spend: Readonly<{ spent: string; limit: string }> | null;
}

export interface EngineDoorInput {
  readonly state: EngineConnectionState;
  readonly surface: EngineDoorSurface;
  /** The full start and check (doctor) commands, as generalImageConnectionCopy builds them. */
  readonly startCommand: string;
  /** Starts it again with what this start's typed settings allow, null when the saved ones start another engine; and what to say about the rest (engineRestartNote). */
  readonly restartCommand: string | null;
  readonly restartNote: string;
  readonly checkCommand: string;
  /** The page is open on a loopback name the engine does not pair with. */
  readonly hostMismatch?: EngineHostMismatch | null;
  /** The provider's own reason a model is paused or signed out (engineProviderStateSentence). */
  readonly providerSentence?: string | null;
  readonly providerSignedOut?: boolean;
  /**
   * On the desktop app, whether its shell supervises the engine (Start and Restart work). An app without a supervisor
   * never shows Terminal commands; it says to restart the app. Defaults to true.
   */
  readonly supervised?: boolean;
  /** The desktop shell's engine view; null in a browser or before the shell answers. */
  readonly desktop?: Pick<DesktopEngineView, 'state' | 'pending' | 'stopping' | 'pairingFailed' | 'stopFailed'> | null;
  /** A development build that runs the engine from a checkout (its missing engine is set up, not reinstalled). */
  readonly devCheckout?: boolean;
  /** The desktop host can show its Accounts dialog. */
  readonly accounts?: boolean;
  /** This browser has never connected to an engine: the door then says what the engine is and what it costs. */
  readonly firstTime?: boolean;
  /** A live pairing was lost and only the person's Reconnect press pairs again. */
  readonly needsReconnect?: boolean;
  readonly reconnecting?: boolean;
  /** The engine is ready but does not set up the look; when it said it cannot, `useOnDevice` offers the device instead. */
  readonly methodRefusal?: EngineMethodRefusal;
  readonly useOnDevice?: boolean;
  /** What a check in progress says when it is not the plain engine probe (the look-setup readiness check). */
  readonly checkingSentence?: string;
  /** The sentence for `methodRefusal` (it names the planners that can set up a look). */
  readonly methodRefusalSentence?: string;
  /** The engine names an image service. */
  readonly imagesOn?: boolean;
  /** The person turned paid images off in Preferences; it changes the On headline's words only. */
  readonly paidImagesTurnedOff?: boolean;
  readonly on?: EngineDoorOnDetails;
}

export interface EngineDoorView {
  readonly state: EngineConnectionState;
  readonly tone: 'ready' | 'action' | 'checking';
  readonly headline: string;
  /** What the engine is and costs, above the sentence, until this browser first connects; null otherwise. */
  readonly about: string | null;
  readonly sentence: string;
  readonly action: EngineDoorAction;
  /** The engine is on: the door lists its details and the quiet links (Spending Limits, Accounts, Disconnect). */
  readonly on: boolean;
  readonly details: readonly string[];
  /** A fix state: the engine address field may be shown under the action. */
  readonly fix: boolean;
}

/**
 * The command as the door prints it: `cd …/<last folder> && npm run <script>`. The home folder never shows on screen;
 * the copied text (`copy`) keeps the whole path so it runs as pasted.
 */
export function engineDoorDisplayedCommand(command: string): string {
  const match = /^cd '((?:[^']|'\\'')*)' && (npm run [\w:-]+)/.exec(command);
  if (!match) return /npm run [\w:-]+/.exec(command)?.[0] ?? command;
  const folder = match[1]!.replace(/'\\''/g, '\'');
  const last = folder.split(/[\\/]/).filter(Boolean).at(-1) ?? folder;
  return `cd …/${last} && ${match[2]!}`;
}

function command(full: string, which: EngineDoorCommand['which'], label: string): EngineDoorAction {
  return { kind: 'copy-command', label, command: { display: engineDoorDisplayedCommand(full), copy: full, which }, busy: false };
}

const done: EngineDoorAction = Object.freeze({ kind: 'done', label: COPY.action.done, busy: false });

/** The desktop shell's start: busy while it starts, drains or stops; Try Again after a failure; Connect once running. */
function desktopStart(input: EngineDoorInput): Readonly<{ sentence: string; action: EngineDoorAction }> {
  const view = input.desktop;
  const state = view?.pending && view.state !== 'draining' ? 'starting' : view?.state ?? null;
  const busy = Boolean(view?.stopping) || state === 'starting' || state === 'draining';
  const sentence = view?.stopping ? DESKTOP_SENTENCE.stopping
    : state === 'starting' ? DESKTOP_SENTENCE.starting
      : state === 'draining' ? DESKTOP_SENTENCE.draining
        : view?.pairingFailed ? DESKTOP_SENTENCE.pairingFailed
          : state === 'not-configured' && input.devCheckout ? DESKTOP_SENTENCE.devNotConfigured
            : state === 'failed' || state === 'port-busy' || state === 'not-configured' ? DESKTOP_SENTENCE[state]
            : state === 'running' ? DESKTOP_SENTENCE.running : COPY.sentence.offDesktop;
  const label = !busy && (view?.pairingFailed || state === 'failed' || state === 'port-busy') ? DESKTOP_SENTENCE.tryAgain
    : !busy && state === 'running' ? DESKTOP_SENTENCE.connect : COPY.action.start;
  return { sentence, action: { kind: 'start-engine', label, busy } };
}

function desktopRestart(input: EngineDoorInput, sentence: string): Readonly<{ sentence: string; action: EngineDoorAction }> {
  const view = input.desktop;
  const busy = Boolean(view?.stopping || view?.pending || view?.state === 'starting' || view?.state === 'draining');
  const line = view?.stopping ? DESKTOP_SENTENCE.stopping
    : view?.pending || view?.state === 'starting' ? DESKTOP_SENTENCE.starting
      : view?.state === 'draining' ? DESKTOP_SENTENCE.draining
        : view?.stopFailed ? DESKTOP_SENTENCE.stopFailed
          : view?.pairingFailed ? DESKTOP_SENTENCE.pairingFailed : sentence;
  return { sentence: line, action: { kind: 'restart-engine', label: COPY.action.restart, busy } };
}


const UNSUPERVISED_FIX_STATES: ReadonlySet<EngineConnectionState> = new Set(['absent', 'origin-refused', 'proof-required', 'wrong-version', 'interrupted', 'capacity']);
const RECONNECT_STATES: ReadonlySet<EngineConnectionState> = new Set(['checking', 'connected', 'interrupted', 'found', 'working']);

export function engineDoorView(input: EngineDoorInput): EngineDoorView {
  const desktop = input.surface === 'desktop';
  const about = input.firstTime && !input.needsReconnect ? COPY.about : null;
  const offHeadline = input.needsReconnect ? COPY.headline.lost : input.firstTime ? COPY.headline.off : COPY.headline.offAgain;
  const view = (tone: EngineDoorView['tone'], headline: string, sentence: string, action: EngineDoorAction, extra: Partial<Pick<EngineDoorView, 'on' | 'details' | 'fix' | 'about'>> = {}): EngineDoorView =>
    ({ state: input.state, tone, headline, sentence, action, on: false, details: [], fix: false, about: null, ...extra });
  const copyRestart: EngineDoorAction = input.restartCommand === null ? { kind: 'check-again', label: COPY.action.checkAgain, busy: false }
    : command(input.restartCommand, 'restart', COPY.action.copyRestart);
  const fix = (headline: string, sentence: string, action: EngineDoorAction, aboutLine: string | null = null) =>
    view('action', headline, action === copyRestart && input.restartNote ? `${sentence} ${input.restartNote}` : sentence, action, { fix: true, about: aboutLine });

  // A pairing this window lost comes back only through the person's own Reconnect press, whatever the probe says now.
  // A reconnect in flight shows as checking; it stays the Reconnect the person pressed, drawn busy.
  if (input.needsReconnect && RECONNECT_STATES.has(input.state)) {
    const busy = input.reconnecting === true;
    return view(busy ? 'checking' : 'action', COPY.headline.lost, busy ? COPY.sentence.reconnecting : COPY.sentence.reconnect,
      { kind: 'reconnect', label: COPY.action.reconnect, busy }, { fix: true });
  }
  if (input.methodRefusal && (input.state === 'connected' || input.state === 'runtime-unavailable')) {
    return view('action', COPY.headline.fix, input.methodRefusalSentence ?? COPY.sentence.methodUnavailable, input.methodRefusal === 'no-answer'
      ? { kind: 'check-again', label: COPY.action.checkAgain, busy: false } : input.useOnDevice
      ? { kind: 'use-on-device', label: COPY.action.useOnDevice, busy: false } : done);
  }
  // An app whose shell does not supervise the engine can only be restarted as a whole; it never shows a command.
  if (desktop && input.supervised === false && UNSUPERVISED_FIX_STATES.has(input.state)) {
    return fix(input.state === 'absent' ? offHeadline : COPY.headline.fix, COPY.sentence.restartApp, { kind: 'check-again', label: COPY.action.checkAgain, busy: false },
      input.state === 'absent' ? about : null);
  }
  switch (input.state) {
    case 'checking':
      return view('checking', COPY.headline.checking, input.checkingSentence ?? COPY.sentence.checking, { kind: 'check-again', label: COPY.action.checkAgain, busy: true });
    case 'absent': {
      if (desktop) {
        const start = desktopStart(input);
        // A start under way, or one that failed, says so; only a plain "off" gives way to what the engine is or what was lost.
        const sentence = start.sentence !== COPY.sentence.offDesktop ? start.sentence : input.needsReconnect ? COPY.sentence.lostOffDesktop : about ?? start.sentence;
        return fix(offHeadline, sentence, start.action);
      }
      return fix(offHeadline, input.needsReconnect ? COPY.sentence.lostOffBrowser : COPY.sentence.offBrowser, command(input.startCommand, 'start', COPY.action.copyStart), about);
    }
    case 'origin-refused':
    case 'proof-required': {
      if (desktop) {
        const restart = desktopRestart(input, COPY.sentence.restartDesktop);
        return fix(COPY.headline.fix, restart.sentence, restart.action);
      }
      if (input.hostMismatch) return fix(COPY.headline.fix, input.hostMismatch.sentence, { kind: 'open-page', label: input.hostMismatch.linkText, href: input.hostMismatch.href, busy: false });
      const restart = copyRestart;
      if (input.state === 'origin-refused') return fix(COPY.headline.fix, COPY.sentence.pageRefusedBrowser, restart);
      // Nothing is broken: a running engine always asks for the link it printed.
      return input.needsReconnect ? fix(COPY.headline.lost, COPY.sentence.lostLinkRequiredBrowser, restart)
        : fix(COPY.headline.found, COPY.sentence.linkRequiredBrowser, restart, about);
    }
    case 'wrong-version': {
      if (desktop) { const restart = desktopRestart(input, COPY.sentence.wrongVersion); return fix(COPY.headline.fix, restart.sentence, restart.action); }
      return fix(COPY.headline.fix, COPY.sentence.wrongVersionBrowser, copyRestart);
    }
    case 'found':
      return fix(COPY.headline.found, COPY.sentence.found, { kind: 'connect', label: COPY.action.connect, busy: false }, about);
    case 'model-missing':
      return fix(COPY.headline.signIn, COPY.sentence.signIn, desktop && input.accounts
        ? { kind: 'open-accounts', label: COPY.action.accounts, busy: false }
        : command(input.checkCommand, 'check', COPY.action.copyCheck));
    case 'provider-limited': {
      const sentence = input.providerSentence ?? COPY.sentence.signIn;
      if (desktop && input.providerSignedOut && input.accounts) return fix(COPY.headline.paused, sentence, { kind: 'open-accounts', label: COPY.action.accounts, busy: false });
      if (desktop) { const restart = desktopRestart(input, sentence); return fix(COPY.headline.paused, restart.sentence, restart.action); }
      return fix(COPY.headline.paused, sentence, copyRestart);
    }
    case 'runtime-unavailable':
      return fix(COPY.headline.fix, COPY.sentence.sandbox, desktop && input.accounts
        ? { kind: 'open-accounts', label: COPY.action.accounts, busy: false }
        : command(input.checkCommand, 'check', COPY.action.copyCheck));
    case 'interrupted': {
      if (desktop) { const restart = desktopRestart(input, COPY.sentence.restartDesktop); return fix(COPY.headline.lost, restart.sentence, restart.action); }
      return fix(COPY.headline.lost, COPY.sentence.lost, { kind: 'check-again', label: COPY.action.checkAgain, busy: false });
    }
    case 'capacity': {
      if (desktop) { const restart = desktopRestart(input, COPY.sentence.full); return fix(COPY.headline.full, restart.sentence, restart.action); }
      return fix(COPY.headline.full, COPY.sentence.full, copyRestart);
    }
    case 'working':
      return view('ready', COPY.headline.working, input.providerSentence ?? COPY.sentence.working, done, { on: true, details: onDetails(input.on) });
    case 'replay':
      return view('ready', COPY.headline.replay, COPY.sentence.replay, done, { on: true });
    case 'connected':
      return view('ready', input.imagesOn === false ? COPY.headline.onImagesOff
        : input.paidImagesTurnedOff === true ? COPY.headline.onImagesTurnedOff : COPY.headline.onImagesOn, input.providerSentence ?? onSentence(input.on), done,
        { on: true, details: onDetails(input.on) });
  }
}


function onSentence(on: EngineDoorOnDetails | undefined): string {
  return on?.planner ? COPY.planner(on.planner) : COPY.sentence.ready;
}

function onDetails(on: EngineDoorOnDetails | undefined): readonly string[] {
  if (!on) return [];
  return [
    ...(on.usualMinutes !== null ? [COPY.usualTime(on.usualMinutes)] : []),
    ...(on.spend ? [COPY.spend(on.spend.spent, on.spend.limit)] : []),
  ];
}

/** Every engine state, in the order the connection copy declares them; the tests walk this list. */
export const ENGINE_DOOR_STATES: readonly EngineConnectionState[] = Object.freeze([
  'checking', 'absent', 'origin-refused', 'proof-required', 'wrong-version', 'found', 'model-missing', 'provider-limited', 'runtime-unavailable', 'connected', 'working', 'interrupted', 'capacity', 'replay',
]);
