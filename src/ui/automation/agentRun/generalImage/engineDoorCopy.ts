import { APP_SHORT_NAME } from '@/lib/brand';

/**
 * The shortest time a check the person started shows as checking, so a 20 ms local probe is still seen. Here, not in
 * EngineDoor.tsx, because the door's body loads on demand and the status and fix rows read it without loading the door.
 */
export const ENGINE_CHECK_MIN_MS = 400;

const RECONNECT_LABEL = 'Reconnect';
const CHECK_AGAIN_LABEL = 'Check Again';
/** A lost connection, said one way in both branches; the last sentence names that branch's own button. */
const lostSentence = (buttonLabel: string) =>
  `The connection to the image engine was lost. Your photo is unchanged. ${buttonLabel} to carry on.`;

/**
 * The words of the engine door (EngineDoor.tsx): one headline, one sentence and one button for each engine state. Every
 * sentence names "the image engine"; the title and buttons say "Image Engine".
 */
export const ENGINE_DOOR_COPY = Object.freeze({
  title: 'Image Engine',
  /** The one row a menu or a refusal shows to open the door. */
  entry: 'Image Engine…',
  headline: Object.freeze({
    checking: 'Checking the engine…',
    /** For a browser that has never connected, so it names what to do rather than a state the person never saw. */
    off: 'Turn on the image engine',
    /** For a browser that has connected before. */
    offAgain: 'Image Engine off',
    found: 'Image Engine found',
    fix: 'Image Engine needs a fix',
    signIn: 'Image Engine needs a sign-in',
    paused: 'Image Engine paused',
    full: 'Image Engine full',
    lost: 'Image Engine connection lost',
    working: 'Image Engine working',
    onImagesOn: 'Engine on · paid images on',
    /** The engine names no image service: nothing to turn on, so it never says the person turned anything off. */
    onImagesOff: 'Engine on · no image service',
    /** Only when the person turned "Allow paid images" off in Preferences. */
    onImagesTurnedOff: 'Engine on · paid images off',
    replay: 'Stand-in engine · replay',
  }),
  sentence: Object.freeze({
    checking: 'Looking for the image engine on this computer.',
    offDesktop: 'Turn it on when you need a bigger edit.',
    /** The engine pairs only through the link it prints, so no wording may promise that it connects by itself. */
    offBrowser: 'Run the start command in Terminal, then open the link it shows.',
    /** The engine went away after this tab was connected to it. */
    lostOffDesktop: lostSentence('Turn it on'),
    lostOffBrowser: 'The connection to the image engine was lost. Your photo is unchanged. Start it again, then open the link it shows in Terminal.',
    found: 'The image engine is running on this computer. Connect to use it here.',
    pageRefusedBrowser: 'The image engine doesn’t accept this page yet. Restart it with this page’s address.',
    linkRequiredBrowser: 'The image engine is running. Open the link it shows in Terminal to connect, or restart it for a new link.',
    lostLinkRequiredBrowser: 'Your photo is unchanged. The image engine is running. Open the link it shows in Terminal to connect, or restart it for a new link.',
    wrongVersion: 'The image engine is a different version from this page. Restart it to match.',
    /** A restarted engine takes a browser back only through its new link, and discovery cannot tell that it restarted. */
    wrongVersionBrowser: 'The image engine is a different version from this page. Restart it to match, then open the link it shows in Terminal.',
    restartDesktop: 'Restart the image engine to connect it to this window again.',
    restartApp: `The image engine isn’t running. Restart ${APP_SHORT_NAME} to start it.`,
    signIn: 'The image engine is running and needs a model sign-in.',
    sandbox: 'The image engine is running, but its cut-out helper isn’t ready.',
    lost: lostSentence(CHECK_AGAIN_LABEL),
    full: 'The image engine has too many open connections. Restart it to carry on.',
    working: 'Ask is using the image engine.',
    reconnect: lostSentence(RECONNECT_LABEL),
    reconnecting: 'Reconnecting to the image engine…',
    methodUnavailable: 'The image engine’s planner can’t set up your look.',
    replay: 'The image engine replays recorded results without generating images.',
    ready: 'The image engine is ready.',
  }),
  action: Object.freeze({
    start: 'Turn On Image Engine',
    copyStart: 'Copy Start Command',
    copyRestart: 'Copy Restart Command',
    copyCheck: 'Copy Check Command',
    /** Shows the Terminal command beside a copy button; the door shows it unasked only when copying fails. */
    showCommand: 'Show Command',
    /** The pairing button's existing words. */
    connect: 'Connect Image Engine',
    reconnect: RECONNECT_LABEL,
    restart: 'Restart Image Engine',
    accounts: 'Open Power…',
    checkAgain: CHECK_AGAIN_LABEL,
    useOnDevice: 'Use On-Device Steps',
    done: 'Done',
  }),
  /** The line under the button once a start command is copied; the door re-checks after a moment and on focus. */
  waiting: 'Waiting for the image engine…',
  /** Said with the drawn tick when the engine connects while the door waits; the door closes itself after a moment. */
  connected: 'Engine on',
  planner: (name: string) => `Planner: ${name}`,
  usualTime: (minutes: number) => `An edit usually takes about ${minutes <= 1 ? 'a minute' : `${String(minutes)} minutes`}.`,
  spend: (spent: string, limit: string) => `Last 24 hours: ${spent} of ${limit}`,
  accounts: 'Power…',
  disconnect: 'Disconnect',
  /** The engine address field, kept only inside a fix state of the door. */
  address: 'Image Engine Address',
  /**
   * What the engine is, what leaves this computer and what it costs, for a browser that has never connected to one.
   * Every planner is a hosted service, so "runs on this computer" may never stand without saying what is sent out.
   */
  about: 'The image engine runs on this computer and uses an online AI service for bigger edits, such as removing an object. Sending an edit sends your words there. It can send your photo too, and you choose that before you send. Turning it on is free; an edit can cost money, and you set the spending limit.',
  /** Below a rule while the engine is not on: what Ask does without the engine. */
  withoutEngine: 'Without the image engine, Ask still edits on this device: color, light, crop, white or blurred backgrounds.',
  close: 'Close',
});
