import { describe, expect, it } from 'vitest';
import { ENGINE_DOOR_COPY as COPY } from './engineDoorCopy';
import { ENGINE_FAILURE_COPY } from './engineProblemFixCopy';
import { ENGINE_DOOR_STATES, engineDoorDisplayedCommand, engineDoorView, type EngineDoorInput, type EngineDoorSurface } from './engineDoorView';
import { engineSetupCommand } from './generalImageConnectionCopy';

const HOME = '/Users/dev/Projects/gimpshop-web';
const startCommand = engineSetupCommand(HOME, 'engine', 'http://127.0.0.1:5173');
const checkCommand = engineSetupCommand(HOME, 'engine:doctor', 'http://127.0.0.1:5173');
const base = { startCommand, checkCommand, accounts: true } as const;
const SURFACES: readonly EngineDoorSurface[] = ['desktop', 'browser'];
// Anything that reads as a folder: a slash, a backslash or a home tilde.
const PATH = /[\\/~]/;

describe('engineDoorView', () => {
  it('covers all fourteen engine states', () => {
    expect(new Set(ENGINE_DOOR_STATES).size).toBe(14);
  });

  for (const surface of SURFACES) {
    for (const state of ENGINE_DOOR_STATES) {
      it(`${state} on the ${surface} gives one headline, one path-free sentence and exactly one primary action`, () => {
        const view = engineDoorView({ ...base, state, surface });
        expect(view.headline.trim()).not.toBe('');
        expect(view.sentence.trim()).not.toBe('');
        expect(view.sentence).not.toMatch(PATH);
        // One action object, never a list: the door draws exactly one filled button from it.
        expect(Array.isArray(view.action)).toBe(false);
        expect(view.action.label.trim()).not.toBe('');
        if (view.action.kind === 'copy-command') {
          expect(view.action.command.display).not.toContain(HOME);
          expect(view.action.command.display).not.toContain('/Users/');
          expect(view.action.command.copy).toContain(HOME);
        }
      });
    }
  }

  it('off on the desktop app of someone who has used the engine offers Turn On Image Engine', () => {
    const view = engineDoorView({ ...base, state: 'absent', surface: 'desktop', desktop: { state: 'stopped', pending: false, stopping: false, pairingFailed: false, stopFailed: false } });
    expect(view.sentence).toBe(COPY.sentence.offDesktop);
    expect(view.action).toMatchObject({ kind: 'start-engine', label: COPY.action.start, busy: false });
  });

  it('off in a browser offers Copy Start Command shown as npm run engine with the folder elided', () => {
    const view = engineDoorView({ ...base, state: 'absent', surface: 'browser' });
    expect(view.sentence).toBe(COPY.sentence.offBrowser);
    expect(view.action.kind).toBe('copy-command');
    if (view.action.kind !== 'copy-command') return;
    expect(view.action.label).toBe(COPY.action.copyStart);
    expect(view.action.command.display).toBe('cd …/gimpshop-web && npm run engine');
    expect(view.action.command.copy).toBe(startCommand);
  });

  it('an app whose shell does not supervise the engine says to restart the app and never shows a command', () => {
    for (const state of ['absent', 'origin-refused', 'proof-required', 'interrupted', 'capacity'] as const) {
      const view = engineDoorView({ ...base, state, surface: 'desktop', supervised: false });
      expect(view.sentence).toBe(COPY.sentence.restartApp);
      expect(view.action.kind).not.toBe('copy-command');
      expect(view.action.kind).not.toBe('start-engine');
    }
  });

  it('a desktop engine running but not paired here offers Connect', () => {
    const view = engineDoorView({ ...base, state: 'absent', surface: 'desktop', desktop: { state: 'running', pending: false, stopping: false, pairingFailed: false, stopFailed: false } });
    expect(view.action).toMatchObject({ kind: 'start-engine', label: 'Connect' });
  });

  it('found and link required connect through the existing pairing', () => {
    expect(engineDoorView({ ...base, state: 'found', surface: 'browser' }).action.kind).toBe('connect');
    expect(engineDoorView({ ...base, state: 'found', surface: 'desktop' }).action.kind).toBe('connect');
  });

  it('a page on the wrong loopback name is fixed by opening it on the engine’s address', () => {
    const hostMismatch = { sentence: 'This page is open on localhost, but the engine connects through 127.0.0.1.', linkText: 'Open this page on 127.0.0.1', href: 'http://127.0.0.1:5173/' };
    const view = engineDoorView({ ...base, state: 'proof-required', surface: 'browser', hostMismatch });
    expect(view.action).toMatchObject({ kind: 'open-page', href: hostMismatch.href });
    expect(view.fix).toBe(true);
  });

  it('a lost pairing asks for Reconnect whatever the probe says now', () => {
    for (const state of ['connected', 'interrupted', 'found'] as const) {
      expect(engineDoorView({ ...base, state, surface: 'browser', needsReconnect: true }).action.kind).toBe('reconnect');
    }
  });

  it('says a lost connection one way, that the photo is unchanged, and names its own button in both branches', () => {
    const reconnect = engineDoorView({ ...base, state: 'connected', surface: 'browser', needsReconnect: true });
    expect(reconnect.headline).toBe('Image Engine connection lost');
    expect(reconnect.action.label).toBe('Reconnect');
    expect(reconnect.sentence).toBe('The connection to the image engine was lost. Your photo is unchanged. Reconnect to carry on.');
    // The desktop app's lost connection offers its own restart; the browser's says Check Again.
    const lost = engineDoorView({ ...base, state: 'interrupted', surface: 'browser' });
    expect(lost.headline).toBe('Image Engine connection lost');
    expect(lost.action.label).toBe('Check Again');
    expect(lost.sentence).toBe('The connection to the image engine was lost. Your photo is unchanged. Check Again to carry on.');
    expect(ENGINE_FAILURE_COPY.interrupted).toBe('The connection to the image engine was lost before it finished.');
  });

  it('on lists the planner, the usual time and today’s spend, with no fix', () => {
    const input: EngineDoorInput = { ...base, state: 'connected', surface: 'browser', imagesOn: true, on: { planner: 'Gemini', usualMinutes: 2, spend: { spent: '$0.40', limit: '$5.00' } } };
    const view = engineDoorView(input);
    expect(view.headline).toBe(COPY.headline.onImagesOn);
    expect(view.on).toBe(true);
    expect(view.fix).toBe(false);
    expect(view.sentence).toBe(COPY.planner('Gemini'));
    expect(view.details).toEqual([COPY.usualTime(2), COPY.spend('$0.40', '$5.00')]);
    expect(view.details[1]).toBe('Last 24 hours: $0.40 of $5.00');
    expect(engineDoorView({ ...input, imagesOn: false }).headline).toBe(COPY.headline.onImagesOff);
    // "paid images off" is the person's own choice; an engine with no image service says so instead, whatever the choice.
    expect(engineDoorView({ ...input, paidImagesTurnedOff: true }).headline).toBe(COPY.headline.onImagesTurnedOff);
    expect(engineDoorView({ ...input, imagesOn: false, paidImagesTurnedOff: true }).headline).toBe(COPY.headline.onImagesOff);
  });

  it('never shows the home folder, whatever the folder is called', () => {
    expect(engineDoorDisplayedCommand(engineSetupCommand('/home/a b/it\'s here/web', 'engine', null))).toBe('cd …/web && npm run engine');
    expect(engineDoorDisplayedCommand(engineSetupCommand(null, 'engine:doctor', null))).toBe('cd …/gimpshop-web && npm run engine:doctor');
  });
});

it('titles a never-connected engine with what to do, not "Engine off"', () => {
  const view = engineDoorView({ ...base, state: 'absent', surface: 'browser', firstTime: true });
  expect(view.headline).toBe('Turn on the image engine');
  expect(view.headline).not.toMatch(/\boff\b/u);
});

describe('the first meeting, and coming back', () => {
  const ABOUT = 'The image engine runs on this computer and uses an online AI service for bigger edits, such as removing an object. Sending an edit sends your words there. It can send your photo too, and you choose that before you send. Turning it on is free; an edit can cost money, and you set the spending limit.';
  const stopped = { state: 'stopped', pending: false, stopping: false, pairingFailed: false, stopFailed: false } as const;

  it('says what the engine is and what it costs before the first connection, once per door', () => {
    expect(COPY.about).toBe(ABOUT);
    for (const state of ['absent', 'proof-required', 'found'] as const) {
      expect(engineDoorView({ ...base, state, surface: 'browser', firstTime: true }).about, state).toBe(ABOUT);
      expect(engineDoorView({ ...base, state, surface: 'browser' }).about, state).toBeNull();
    }
    const desktop = engineDoorView({ ...base, state: 'absent', surface: 'desktop', desktop: stopped, firstTime: true });
    expect([desktop.about, desktop.sentence]).toEqual([null, ABOUT]);
    // A start that failed says so instead.
    expect(engineDoorView({ ...base, state: 'absent', surface: 'desktop', desktop: { ...stopped, state: 'failed' }, firstTime: true }).sentence).toBe('The image engine couldn’t start.');
  });

  it('never promises that a browser connects by itself: starting it and opening its link are both said', () => {
    expect(engineDoorView({ ...base, state: 'absent', surface: 'browser', firstTime: true }).sentence).toBe('Run the start command in Terminal, then open the link it shows.');
    const waitingForLink = engineDoorView({ ...base, state: 'proof-required', surface: 'browser', firstTime: true });
    expect(waitingForLink.headline).toBe('Image Engine found');
    expect(waitingForLink.sentence).toBe('The image engine is running. Open the link it shows in Terminal to connect, or restart it for a new link.');
    expect(waitingForLink.action).toMatchObject({ kind: 'copy-command', label: 'Copy Restart Command' });
  });

  it('reads as off, not as a first invitation, to someone who has used the engine', () => {
    for (const surface of SURFACES) expect(engineDoorView({ ...base, state: 'absent', surface }).headline).toBe('Image Engine off');
  });

  it('a connection lost because the engine went away says so, that the photo is unchanged, and how to start it again', () => {
    const browser = engineDoorView({ ...base, state: 'absent', surface: 'browser', needsReconnect: true });
    expect(browser.headline).toBe('Image Engine connection lost');
    expect(browser.sentence).toBe('The connection to the image engine was lost. Your photo is unchanged. Start it again, then open the link it shows in Terminal.');
    expect(browser.action.label).toBe('Copy Start Command');
    const desktop = engineDoorView({ ...base, state: 'absent', surface: 'desktop', desktop: stopped, needsReconnect: true });
    expect(desktop.headline).toBe('Image Engine connection lost');
    expect(desktop.sentence).toBe('The connection to the image engine was lost. Your photo is unchanged. Turn it on to carry on.');
    expect(desktop.action.kind).toBe('start-engine');
    const restarted = engineDoorView({ ...base, state: 'proof-required', surface: 'browser', needsReconnect: true });
    expect(restarted.headline).toBe('Image Engine connection lost');
    expect(restarted.sentence).toContain('Your photo is unchanged.');
  });

  it('an engine of another version is restarted, never reported as off or offered a link', () => {
    const browser = engineDoorView({ ...base, state: 'wrong-version', surface: 'browser', needsReconnect: true });
    expect(browser.sentence).toBe('The image engine is a different version from this page. Restart it to match, then open the link it shows in Terminal.');
    expect(browser.action.label).toBe('Copy Restart Command');
    expect(engineDoorView({ ...base, state: 'wrong-version', surface: 'desktop', desktop: { ...stopped, state: 'running' } }).action.kind).toBe('restart-engine');
  });
});
