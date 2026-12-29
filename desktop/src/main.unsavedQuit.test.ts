import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  app: {
    enableSandbox: vi.fn(), commandLine: { appendSwitch: vi.fn() }, getPath: () => '/tmp/none', setPath: vi.fn(), setName: vi.fn(),
    requestSingleInstanceLock: () => false, quit: vi.fn(), on: vi.fn(),
  },
  protocol: { registerSchemesAsPrivileged: vi.fn() },
  BrowserWindow: {}, ipcMain: {}, session: {}, shell: {}, Menu: {}, dialog: {}, Notification: {},
}));

import { stopSections, type LoadedSections } from './ipcRouter';
import { ENGINE_DRAIN_WAIT_MS } from './engineSupervisor';
import { createSection as createAwakeSection } from './sections/awake';
import { aliveReason, quitSheet, type AliveReason } from './stayAlive';
import {
  ANSWER_PAGE_WAIT_MS,
  ENGINE_STOP_SETTLE_MS,
  HUNG_PAGE_SHEET,
  KEEP_EDITS_WAIT_MS,
  SECTION_STOP_SETTLE_MS,
  createHungPageHandler,
  createStopThenQuitHandler,
  createUnloadGuard,
  createWindowCloseHandler,
  quitAnswerScript,
  runPageScriptWithin,
  showHiddenWindow,
  stopSectionsWithin,
  unsavedChangesMessage,
  type HungPageWindowLike,
  type UnloadKind,
} from './main';

const event = () => ({ preventDefault: vi.fn() });

/**
 * A fake of Electron's quit order: `before-quit`, then each window's `close`, then its
 * `beforeunload`, which refuses while there are unsaved edits; a refusal goes to
 * `will-prevent-unload`, and the quit goes on to `will-quit` only if that handler prevents it.
 */
function fakeApp(answer: boolean, unsaved = true) {
  const asked: UnloadKind[] = [];
  const log: string[] = [];
  let finishStop = () => undefined as void;
  const guard = createUnloadGuard({ confirm: (kind) => { asked.push(kind); return answer; } });
  const willQuit = createStopThenQuitHandler({
    stop: () => { log.push('stop'); return new Promise<void>((resolve) => { finishStop = resolve; }); },
    hideWindows: () => { log.push('hide'); },
    app: { exit: (code) => { log.push(`exit ${String(code)}`); } },
  });
  const unload = (): boolean => {
    if (!unsaved) return true;
    const refusal = event();
    guard.willPreventUnload(refusal);
    return refusal.preventDefault.mock.calls.length > 0;
  };
  return {
    asked, log, guard, willQuit,
    finishStop: () => finishStop(),
    /** Cmd+Q. Returns whether the quit reached `will-quit`. */
    quit(): boolean {
      guard.beforeQuit();
      guard.windowClose();
      if (!unload()) { log.push('quit-cancelled'); return false; }
      log.push('window-closed');
      willQuit(event());
      return true;
    },
    /** The red close button or Cmd+W. */
    close(): boolean { guard.windowClose(); return unload(); },
    reload(): boolean { return unload(); },
  };
}

describe('quitting with unsaved edits', () => {
  it('Cmd+Q asks once with a Quit sheet; Cancel hides nothing and stops nothing', () => {
    const app = fakeApp(false);
    expect(app.quit()).toBe(false);
    expect(app.asked).toEqual(['quit']);
    expect(app.log).toEqual(['quit-cancelled']);
  });

  it('Quit Anyway lets the page unload, then stops the sections and exits once', async () => {
    const app = fakeApp(true);
    expect(app.quit()).toBe(true);
    expect(app.asked).toEqual(['quit']);
    expect(app.log).toEqual(['window-closed', 'hide', 'stop']);
    // A second Cmd+Q while the engine drains is ignored.
    const again = event();
    app.willQuit(again);
    expect(again.preventDefault).toHaveBeenCalledTimes(1);
    app.finishStop();
    await vi.waitFor(() => expect(app.log).toEqual(['window-closed', 'hide', 'stop', 'exit 0']));
  });

  it('with nothing unsaved there is no sheet', () => {
    const app = fakeApp(false, false);
    expect(app.quit()).toBe(true);
    expect(app.asked).toEqual([]);
  });

  it('a close says Close, a reload says Reload, and a cancelled quit does not make a later close a quit', () => {
    const app = fakeApp(false);
    expect(app.close()).toBe(false);
    expect(app.quit()).toBe(false);
    expect(app.close()).toBe(false);
    expect(app.reload()).toBe(false);
    expect(app.asked).toEqual(['close', 'quit', 'close', 'reload']);
    expect(app.log).toEqual(['quit-cancelled']);
  });

  it('the sheet is a warning with Cancel as the default and the Escape answer', () => {
    expect(unsavedChangesMessage('quit')).toEqual({
      type: 'warning',
      message: 'You have unsaved changes',
      detail: 'If you quit now, your unsaved edits are lost.',
      buttons: ['Quit Anyway', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
    });
    expect(unsavedChangesMessage('close').buttons).toEqual(['Close Anyway', 'Cancel']);
    expect(unsavedChangesMessage('close').detail).toBe('If you close now, your unsaved edits are lost.');
  });
});

/**
 * A fake of Electron's own quit bookkeeping (shell/browser/browser.cc, Electron 45): `app.quit()` is
 * ignored while a quit is in progress; `will-quit` is emitted from inside that quit, and promise
 * callbacks run before the emit returns to C++ (Node drains microtasks on the way out); only then,
 * if the listener prevented it, is the quit marked as no longer in progress. `exit` shuts down.
 */
function fakeElectron(stop: () => Promise<void>) {
  const log: string[] = [];
  let quitting = false;
  let shutdown = false;
  const app = {
    quit(): void {
      if (shutdown || quitting) { log.push('quit-ignored'); return; }
      quitting = true;
      log.push('before-quit');
      emitWillQuit();
    },
    exit(code: number): void { if (!shutdown) { shutdown = true; log.push(`exit ${String(code)}`); } },
  };
  let settled = Promise.resolve();
  const emitWillQuit = (): void => {
    let prevented = false;
    willQuit({ preventDefault: () => { prevented = true; } });
    settled = (async () => {
      // The microtask checkpoint inside the emit: a stop with nothing to drain settles here.
      for (let tick = 0; tick < 50; tick += 1) await null;
      if (prevented) { quitting = false; return; }
      shutdown = true;
      log.push('shutdown');
    })();
  };
  const willQuit = createStopThenQuitHandler({ stop, hideWindows: () => { log.push('hide'); }, app });
  return { app, log, isShutdown: () => shutdown, settled: () => settled };
}

describe('one quit ends the process (Electron quit bookkeeping)', () => {
  it('a stop that settles inside the will-quit emit still ends the process on the first quit', async () => {
    const stop = vi.fn((): Promise<void> => stopSections({ names: ['a', 'b'], sections: new Map([['a', { stop: async () => undefined }], ['b', {}]]) } as unknown as LoadedSections));
    const electron = fakeElectron(stop);
    electron.app.quit();
    await electron.settled();
    await vi.waitFor(() => expect(electron.isShutdown()).toBe(true));
    expect(stop).toHaveBeenCalledTimes(1);
    expect(electron.log).toEqual(['before-quit', 'hide', 'exit 0']);
  });

  it('a slow stop ignores a second quit, then ends the process once it settles', async () => {
    let finish = () => undefined as void;
    const stop = vi.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
    const electron = fakeElectron(stop);
    electron.app.quit();
    await electron.settled();
    electron.app.quit();
    await electron.settled();
    expect(electron.isShutdown()).toBe(false);
    expect(stop).toHaveBeenCalledTimes(1);
    finish();
    await vi.waitFor(() => expect(electron.isShutdown()).toBe(true));
    expect(stop).toHaveBeenCalledTimes(1);
    expect(electron.log).toEqual(['before-quit', 'hide', 'before-quit', 'exit 0']);
  });
});

describe('a stop that never settles (bounded wait)', () => {
  afterEach(() => { vi.useRealTimers(); });

  const hang = () => new Promise<void>(() => undefined);
  const loadedOf = (stops: Record<string, (() => Promise<void>) | undefined>) => ({
    names: Object.keys(stops),
    sections: new Map(Object.entries(stops).map(([name, stop]) => [name, stop === undefined ? {} : { stop }])),
  }) as unknown as LoadedSections;

  /** Will-quit wired as main.ts wires it, with the given sections and a recorded stderr. */
  function quitWith(stops: Record<string, (() => Promise<void>) | undefined>) {
    const log: string[] = [];
    const loaded = loadedOf(stops);
    const willQuit = createStopThenQuitHandler({
      stop: async () => { await stopSectionsWithin(loaded, { onHung: name => log.push(`hung ${name}`) }); },
      hideWindows: () => { log.push('hide'); },
      app: { exit: (code) => { log.push(`exit ${String(code)}`); } },
    });
    return { log, willQuit };
  }

  it('the engine budget covers its ledger drain; other sections get a few seconds', () => {
    expect(ENGINE_STOP_SETTLE_MS).toBeGreaterThanOrEqual(ENGINE_DRAIN_WAIT_MS + 10_000);
    expect(SECTION_STOP_SETTLE_MS).toBeLessThanOrEqual(10_000);
  });

  it('a hung section stop exits after its budget, logs that section, and asks the engine to stop once', async () => {
    vi.useFakeTimers();
    const engine = vi.fn(async () => undefined);
    const awake = vi.fn(hang);
    const { log, willQuit } = quitWith({ engine, awake, files: undefined });
    willQuit(event());
    // A second Cmd+Q while waiting is ignored.
    const again = event();
    willQuit(again);
    expect(again.preventDefault).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(SECTION_STOP_SETTLE_MS - 1);
    expect(log).toEqual(['hide']);
    await vi.advanceTimersByTimeAsync(1);
    expect(log).toEqual(['hide', 'hung awake', 'exit 0']);
    expect(engine).toHaveBeenCalledTimes(1);
    expect(awake).toHaveBeenCalledTimes(1);
  });

  it('a draining engine is waited for up to its own budget, never cut at the few-second mark', async () => {
    vi.useFakeTimers();
    const engine = vi.fn(hang);
    const { log, willQuit } = quitWith({ engine, awake: async () => undefined });
    willQuit(event());
    await vi.advanceTimersByTimeAsync(ENGINE_STOP_SETTLE_MS - 1);
    expect(log).toEqual(['hide']);
    willQuit(event());
    await vi.advanceTimersByTimeAsync(1);
    expect(log).toEqual(['hide', 'hung engine', 'exit 0']);
    expect(engine).toHaveBeenCalledTimes(1);
  });

  it('an engine that drains in time exits as soon as it settles, with nothing logged and no timer left', async () => {
    vi.useFakeTimers();
    let drained = () => undefined as void;
    const engine = vi.fn(() => new Promise<void>((resolve) => { drained = resolve; }));
    const { log, willQuit } = quitWith({ engine, awake: async () => { throw new Error('x'); } });
    willQuit(event());
    await vi.advanceTimersByTimeAsync(60_000);
    expect(log).toEqual(['hide']);
    drained();
    await vi.advanceTimersByTimeAsync(0);
    expect(log).toEqual(['hide', 'exit 0']);
    expect(vi.getTimerCount()).toBe(0);
    expect(engine).toHaveBeenCalledTimes(1);
  });

  it('a stop that throws synchronously counts as settled', async () => {
    vi.useFakeTimers();
    const loaded = loadedOf({ engine: (() => { throw new Error('sync'); }) as () => Promise<void> });
    const result = stopSectionsWithin(loaded);
    await vi.advanceTimersByTimeAsync(0);
    expect(await result).toEqual([]);
  });

  it('Cancel in the unsaved sheet still keeps the app: nothing hidden, nothing stopped', () => {
    const app = fakeApp(false);
    expect(app.quit()).toBe(false);
    expect(app.log).toEqual(['quit-cancelled']);
  });
});

describe('Dock icon', () => {
  const win = (visible: boolean, destroyed = false) => ({ isDestroyed: () => destroyed, isVisible: () => visible, show: vi.fn() });

  it('shows a hidden window and leaves a visible, destroyed or missing one alone', () => {
    const hidden = win(false);
    showHiddenWindow(hidden);
    expect(hidden.show).toHaveBeenCalledTimes(1);
    const visible = win(true);
    showHiddenWindow(visible);
    expect(visible.show).not.toHaveBeenCalled();
    const gone = win(false, true);
    showHiddenWindow(gone);
    expect(gone.show).not.toHaveBeenCalled();
    expect(() => showHiddenWindow(null)).not.toThrow();
  });
});

/**
 * The app kept alive by a run: a real awake section (fake power blocker) answers why, wired as main.ts
 * wires it. A quit runs `before-quit`, then the window's `close`, then the page's `beforeunload`, which
 * refuses while a run works; `close` alone is the red button or Cmd+W.
 */
function aliveApp(options: { answer: boolean; pageRefuses?: boolean }) {
  const awake = createAwakeSection({} as never, { blocker: { start: () => 1, stop: () => undefined }, onWindowClosed: () => undefined });
  const hold = () => (awake.handlers['awake.hold'] as unknown as () => { id: string })();
  const release = (id: string) => (awake.handlers['awake.release'] as unknown as (r: { id: string }) => null)({ id });
  const reason = (): AliveReason | null => aliveReason([awake]);
  const sheets: Array<ReturnType<typeof quitSheet>> = [];
  const log: string[] = [];
  const guard = createUnloadGuard({ reason, confirm: (kind, why) => { sheets.push(quitSheet({ reason: why, kind })); return options.answer; } });
  const onClose = createWindowCloseHandler({
    reason,
    isQuitting: guard.isQuitting,
    hide: () => { log.push('hide'); },
    notify: (why) => { log.push(`notice ${why}`); },
    windowClose: () => { log.push('close'); guard.windowClose(); },
  });
  const unload = (): boolean => {
    if (options.pageRefuses !== true) return true;
    const refusal = event();
    guard.willPreventUnload(refusal);
    return refusal.preventDefault.mock.calls.length > 0;
  };
  return {
    hold, release, sheets, log, awake,
    /** Returns whether the window really closed. */
    close(): boolean {
      const closing = event();
      onClose(closing);
      if (closing.preventDefault.mock.calls.length > 0) return false;
      return unload();
    },
    /** Cmd+Q. Returns whether the quit reached `will-quit`. */
    quit(): boolean {
      const beforeQuit = event();
      guard.beforeQuit(beforeQuit);
      if (beforeQuit.preventDefault.mock.calls.length > 0) { log.push('quit-cancelled'); return false; }
      const closing = event();
      onClose(closing);
      if (closing.preventDefault.mock.calls.length > 0) { log.push('quit-turned-into-hide'); return false; }
      if (!unload()) { log.push('quit-cancelled'); return false; }
      log.push('quit');
      return true;
    },
  };
}

/**
 * Cmd+Q as main.ts wires it, with a page that refuses unload for a run until it is told the work sheet was answered,
 * and for unsaved edits always. `quit` from the guard is Electron's `app.quit()`: it starts the quit again.
 */
async function toldQuit(options: { answers: boolean[]; edits: boolean }) {
  const awake = createAwakeSection({} as never, { blocker: { start: () => 1, stop: () => undefined }, onWindowClosed: () => undefined });
  (awake.handlers['awake.hold'] as unknown as () => { id: string })();
  const reason = (): AliveReason | null => aliveReason([awake]);
  const sheets: Array<ReturnType<typeof quitSheet>> = [];
  const told: boolean[] = [];
  let answered = false;
  let requested = 0;
  const guard = createUnloadGuard({
    reason,
    confirm: (kind, why) => { sheets.push(quitSheet({ reason: why, kind })); return options.answers.shift() ?? false; },
    answerPage: async (answer) => { answered = answer; told.push(answer); },
    quit: () => { requested += 1; },
  });
  const onClose = createWindowCloseHandler({ reason, isQuitting: guard.isQuitting, hide: () => undefined, notify: () => undefined, windowClose: guard.windowClose });
  const unloads = (): boolean => {
    if (!options.edits && answered) return true;
    const refusal = event();
    guard.willPreventUnload(refusal);
    return refusal.preventDefault.mock.calls.length > 0;
  };
  const attempt = (): 'quit' | 'cancelled' | 'asked-page' => {
    const before = requested;
    const beforeQuit = event();
    guard.beforeQuit(beforeQuit);
    if (beforeQuit.preventDefault.mock.calls.length > 0) return requested > before || told.length > 0 ? 'asked-page' : 'cancelled';
    const closing = event();
    onClose(closing);
    if (closing.preventDefault.mock.calls.length > 0) return 'cancelled';
    return unloads() ? 'quit' : 'cancelled';
  };
  let result = attempt();
  if (result === 'asked-page') {
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    expect(requested).toBe(1);
    result = attempt();
  }
  return {
    result, sheets, told,
    close(): 'hidden' | 'closed' { const closing = event(); onClose(closing); return closing.preventDefault.mock.calls.length > 0 ? 'hidden' : 'closed'; },
  };
}

describe('the app stays alive while a run works', () => {
  it('a close with a live hold is prevented and hides the window; the notice shows once a launch', () => {
    const app = aliveApp({ answer: false, pageRefuses: true });
    app.hold();
    expect(app.close()).toBe(false);
    expect(app.close()).toBe(false);
    expect(app.log).toEqual(['hide', 'notice work', 'hide']);
    expect(app.sheets).toEqual([]);
  });

  it('a close with nothing on goes through as before', () => {
    const app = aliveApp({ answer: false });
    const { id } = app.hold();
    app.release(id);
    expect(app.close()).toBe(true);
    expect(app.log).toEqual(['close']);
  });

  it('Cmd+Q with a live hold shows the work sheet; a page that could not be told then gets the unsaved-changes sheet', () => {
    const app = aliveApp({ answer: true, pageRefuses: true });
    app.hold();
    expect(app.quit()).toBe(true);
    expect(app.sheets).toEqual([quitSheet({ reason: 'work', kind: 'quit' }), unsavedChangesMessage('quit')]);
    expect(app.sheets[0]!.message).toBe('Photos are still being worked on');
    expect(app.log).toEqual(['close', 'quit']);
  });

  it('Cmd+Q with a live hold asks even when the page does not refuse unload', () => {
    const app = aliveApp({ answer: false, pageRefuses: false });
    app.hold();
    expect(app.quit()).toBe(false);
    expect(app.sheets.map(sheet => sheet.message)).toEqual(['Photos are still being worked on']);
  });

  it('Cancel leaves the run and the window alone, and a later close still hides', () => {
    const app = aliveApp({ answer: false, pageRefuses: true });
    app.hold();
    expect(app.quit()).toBe(false);
    expect(app.log).toEqual(['quit-cancelled']);
    expect(app.awake.keepsAppAlive?.()).toBe('work');
    expect(app.close()).toBe(false);
    expect(app.log).toEqual(['quit-cancelled', 'hide', 'notice work']);
  });

  it('a quit is never turned into a hide', () => {
    const app = aliveApp({ answer: true, pageRefuses: false });
    app.hold();
    expect(app.quit()).toBe(true);
    expect(app.log).not.toContain('quit-turned-into-hide');
    expect(app.log).not.toContain('hide');
  });

  it('Cmd+Q with a live hold and unsaved edits gives the same choice as with no run: Quit Anyway or Cancel to save', async () => {
    const quits = await toldQuit({ answers: [true, true], edits: true });
    expect(quits.result).toBe('quit');
    expect(quits.sheets).toEqual([quitSheet({ reason: 'work', kind: 'quit' }), unsavedChangesMessage('quit')]);
    expect(quits.told).toEqual([true]);

    const cancels = await toldQuit({ answers: [true, false], edits: true });
    expect(cancels.result).toBe('cancelled');
    expect(cancels.sheets).toEqual([quitSheet({ reason: 'work', kind: 'quit' }), unsavedChangesMessage('quit')]);
    // The page's run refuses the unload again, and a later close still hides while the run works.
    expect(cancels.told).toEqual([true, false]);
    expect(cancels.close()).toBe('hidden');
  });

  it('tells the page with the event names its run listens for', () => {
    // Literal copies of DESKTOP_QUIT_*_EVENT in src/automationRuntime/AutomationJobCoordinatorProvider.tsx.
    expect(quitAnswerScript(true)).toBe("window.dispatchEvent(new Event('gimpshop-desktop-quit-answered')); true");
    expect(quitAnswerScript(false)).toBe("window.dispatchEvent(new Event('gimpshop-desktop-quit-withdrawn')); true");
  });

  it('Cmd+Q with a live hold and no unsaved edits shows only the work sheet, as before', async () => {
    const quits = await toldQuit({ answers: [true], edits: false });
    expect(quits.result).toBe('quit');
    expect(quits.sheets).toEqual([quitSheet({ reason: 'work', kind: 'quit' })]);
    const cancels = await toldQuit({ answers: [false], edits: false });
    expect(cancels.result).toBe('cancelled');
    expect(cancels.told).toEqual([]);
  });

  it('with unsaved edits and no work on, the quit sheet is the unsaved-changes sheet', () => {
    const app = aliveApp({ answer: false, pageRefuses: true });
    expect(app.quit()).toBe(false);
    expect(app.sheets).toEqual([unsavedChangesMessage('quit')]);
  });
});

describe('leaving with unsaved edits that can be kept', () => {
  const setUp = (kept: boolean, answer: boolean) => {
    const asked: unknown[] = [];
    const calls: string[] = [];
    const guard = createUnloadGuard({
      confirm: (kind, _reason, keptNow) => { asked.push([kind, keptNow]); return answer; },
      keepEdits: async () => { calls.push('keep'); return kept; },
      quit: () => calls.push('quit'),
      close: () => calls.push('close'),
    });
    /** One unload the page refuses; true when it is let through. */
    const unload = () => { let through = false; guard.willPreventUnload({ preventDefault: () => { through = true; } }); return through; };
    return { asked, calls, guard, unload };
  };

  it('stores a copy first, asks once, and lets the second quit through without another question', async () => {
    const s = setUp(true, true);
    s.guard.beforeQuit();
    expect(s.unload()).toBe(false);
    expect(s.unload()).toBe(false);
    await vi.waitFor(() => expect(s.calls).toEqual(['keep', 'quit']));
    expect(s.asked).toEqual([['quit', true]]);
    expect(s.unload()).toBe(true);
    expect(s.asked).toHaveLength(1);
  });

  it('says when the copy failed, and after Cancel asks again on the next close', async () => {
    const s = setUp(false, false);
    s.guard.windowClose();
    expect(s.unload()).toBe(false);
    await vi.waitFor(() => expect(s.asked).toEqual([['close', false]]));
    expect(s.calls).toEqual(['keep']);
    s.guard.windowClose();
    expect(s.unload()).toBe(false);
    await vi.waitFor(() => expect(s.asked).toHaveLength(2));
  });
});

describe('hung page at quit and unresponsive sheet', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('bounds answerPage at 2 s alongside keepEdits at 10 s, clearing timers and catching crashes', async () => {
    vi.useFakeTimers();
    expect(ANSWER_PAGE_WAIT_MS).toBe(2_000);
    expect(KEEP_EDITS_WAIT_MS).toBe(10_000);

    const hanging = {
      isDestroyed: () => false,
      webContents: { isCrashed: () => false, executeJavaScript: vi.fn(() => new Promise<unknown>(() => undefined)) },
    };
    let done = false;
    const waited = runPageScriptWithin(hanging, quitAnswerScript(true), ANSWER_PAGE_WAIT_MS, 'timed-out', () => 'ok')
      .then((value) => { done = true; return value; });
    await vi.advanceTimersByTimeAsync(ANSWER_PAGE_WAIT_MS - 1);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await waited).toBe('timed-out');
    expect(vi.getTimerCount()).toBe(0);

    const crashed = {
      isDestroyed: () => false,
      webContents: { isCrashed: () => true, executeJavaScript: vi.fn(() => Promise.resolve(true)) },
    };
    expect(await runPageScriptWithin(crashed, quitAnswerScript(true), ANSWER_PAGE_WAIT_MS, false, value => value === true)).toBe(false);
    expect(crashed.webContents.executeJavaScript).not.toHaveBeenCalled();

    const failing = {
      isDestroyed: () => false,
      webContents: { isCrashed: () => false, executeJavaScript: vi.fn(() => Promise.reject(new Error('gone'))) },
    };
    expect(await runPageScriptWithin(failing, quitAnswerScript(true), ANSWER_PAGE_WAIT_MS, false, value => value === true)).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('Quit Anyway on a hung page quits after 2 s without a second Cmd+Q, giving unsaved edits their chance first', async () => {
    vi.useFakeTimers();
    const order: string[] = [];
    const answers = [true, true];
    let pageRefuses = true;
    const willQuit = createStopThenQuitHandler({
      stop: async () => { order.push('stop'); },
      hideWindows: () => { order.push('hide'); },
      app: { exit: (code) => { order.push(`exit ${String(code)}`); } },
    });
    const runQuit = (): void => {
      order.push('quit');
      const before = event();
      guard.beforeQuit(before);
      if (before.preventDefault.mock.calls.length > 0) return;
      guard.windowClose();
      if (pageRefuses) {
        const refusal = event();
        guard.willPreventUnload(refusal);
        if (refusal.preventDefault.mock.calls.length === 0) return;
        order.push('unload-allowed');
      }
      willQuit(event());
    };
    const guard = createUnloadGuard({
      reason: () => 'work',
      confirm: (kind, why, kept) => {
        order.push(why === 'work' ? 'sheet:work' : `sheet:${kind}:kept=${String(kept)}`);
        return answers.shift() ?? false;
      },
      answerPage: (answered) => {
        order.push(`answerPage:${String(answered)}`);
        // Hung page: never settles.
        return new Promise<void>(() => undefined);
      },
      keepEdits: async () => {
        order.push('keepEdits');
        return false;
      },
      quit: runQuit,
    });

    // First Cmd+Q: work sheet -> Quit Anyway -> answerPage hangs, then times out at 2 s and proceeds to quit.
    runQuit();
    expect(order).toEqual(['quit', 'sheet:work', 'answerPage:true']);
    // A second Cmd+Q while still waiting inside the 2 s window does not race ahead.
    const dup = event();
    guard.beforeQuit(dup);
    expect(dup.preventDefault).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(ANSWER_PAGE_WAIT_MS - 1);
    expect(order).toEqual(['quit', 'sheet:work', 'answerPage:true']);

    // At 2 s, quit runs -> unsaved edits get keepEdits + unsaved sheet BEFORE unload and exit.
    await vi.advanceTimersByTimeAsync(1);
    expect(order).toEqual([
      'quit', 'sheet:work', 'answerPage:true',
      'quit', 'keepEdits', 'sheet:quit:kept=false',
      'quit', 'unload-allowed', 'hide', 'stop', 'exit 0',
    ]);
    expect(vi.getTimerCount()).toBe(0);

    // Also verify a completely unresponsive page that does not refuse unload exits on the first Cmd+Q after 2 s.
    pageRefuses = false;
    const directOrder: string[] = [];
    const directGuard = createUnloadGuard({
      reason: () => 'work',
      confirm: () => { directOrder.push('sheet:work'); return true; },
      answerPage: () => { directOrder.push('answerPage'); return new Promise<void>(() => undefined); },
      quit: () => {
        directOrder.push('quit');
        const before = event();
        directGuard.beforeQuit(before);
        if (before.preventDefault.mock.calls.length === 0) directOrder.push('exited');
      },
    });
    const first = event();
    directGuard.beforeQuit(first);
    expect(first.preventDefault).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(ANSWER_PAGE_WAIT_MS);
    expect(directOrder).toEqual(['sheet:work', 'answerPage', 'quit', 'exited']);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('Cancel on the unsaved-edits sheet after a timed-out work quit keeps the app open and stops nothing', async () => {
    vi.useFakeTimers();
    const order: string[] = [];
    const answers = [true, false];
    const runQuit = (): void => {
      const before = event();
      guard.beforeQuit(before);
      if (before.preventDefault.mock.calls.length > 0) return;
      guard.windowClose();
      const refusal = event();
      guard.willPreventUnload(refusal);
      if (refusal.preventDefault.mock.calls.length > 0) order.push('exited');
    };
    const guard = createUnloadGuard({
      reason: () => 'work',
      confirm: (_kind, why, kept) => {
        order.push(why === 'work' ? 'sheet:work' : `sheet:unsaved:kept=${String(kept)}`);
        return answers.shift() ?? false;
      },
      answerPage: (answered) => {
        order.push(`answerPage:${String(answered)}`);
        return new Promise<void>(() => undefined);
      },
      keepEdits: async () => { order.push('keepEdits'); return true; },
      quit: runQuit,
    });

    runQuit();
    await vi.advanceTimersByTimeAsync(ANSWER_PAGE_WAIT_MS);
    expect(order).toEqual(['sheet:work', 'answerPage:true', 'keepEdits', 'sheet:unsaved:kept=true', 'answerPage:false']);
    expect(guard.isQuitting()).toBe(false);
    await vi.advanceTimersByTimeAsync(ANSWER_PAGE_WAIT_MS);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a hung page asks Wait or Open Again, defaults to Wait, and Open Again kills and reloads a hung renderer', async () => {
    vi.useFakeTimers();
    expect(HUNG_PAGE_SHEET.buttons).toEqual(['Wait', 'Open Again']);
    expect(HUNG_PAGE_SHEET.defaultId).toBe(0);
    expect(HUNG_PAGE_SHEET.cancelId).toBe(0);

    const goneListeners: Array<() => void> = [];
    const log: string[] = [];
    let crashed = false;
    let visible = false;
    const win: HungPageWindowLike = {
      isDestroyed: () => false,
      isVisible: () => visible,
      show: () => { visible = true; log.push('show'); },
      webContents: {
        isCrashed: () => crashed,
        reload: () => { crashed = false; log.push('reload'); },
        forcefullyCrashRenderer: () => {
          crashed = true;
          log.push('kill');
          // Simulate main's render-process-gone listener checking consumeReopening before our reload listener.
          log.push(`reopening:${String(handler.consumeReopening())}`);
          for (const listener of [...goneListeners]) listener();
        },
        once: (_event, listener) => { goneListeners.push(listener); },
        removeListener: (_event, listener) => {
          const index = goneListeners.indexOf(listener);
          if (index >= 0) goneListeners.splice(index, 1);
        },
      },
    };
    let answerSheet!: (value: { readonly response: number }) => void;
    const ask = vi.fn(() => new Promise<{ readonly response: number }>((resolve) => { answerSheet = resolve; }));
    let quitting = false;
    const handler = createHungPageHandler({
      getWindow: () => win,
      isSmoke: false,
      isQuitting: () => quitting,
      ask,
      clearMenu: () => { log.push('clear-menu'); },
    });

    // Unresponsive shows the sheet once; a second event while open does not stack another sheet.
    handler.onUnresponsive();
    handler.onUnresponsive();
    expect(ask).toHaveBeenCalledTimes(1);
    expect(log).toEqual(['show']);

    // Choosing "Wait" does nothing, and a later unresponsive can ask again.
    answerSheet({ response: 0 });
    await vi.advanceTimersByTimeAsync(0);
    expect(log).toEqual(['show']);

    // Choosing "Open Again" while still hung kills the wedged renderer and reloads once it exits.
    handler.onUnresponsive();
    expect(ask).toHaveBeenCalledTimes(2);
    answerSheet({ response: 1 });
    await vi.advanceTimersByTimeAsync(0);
    expect(log).toEqual(['show', 'clear-menu', 'kill', 'reopening:true', 'reload']);
    expect(handler.consumeReopening()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);

    // If the page recovered before "Open Again" was clicked, reload without killing.
    handler.onUnresponsive();
    handler.onResponsive();
    answerSheet({ response: 1 });
    await vi.advanceTimersByTimeAsync(0);
    expect(log.slice(-2)).toEqual(['clear-menu', 'reload']);

    // Skipped while quitting or under --smoke.
    quitting = true;
    handler.onUnresponsive();
    expect(ask).toHaveBeenCalledTimes(3);

    const smokeAsk = vi.fn();
    createHungPageHandler({ getWindow: () => win, isSmoke: true, isQuitting: () => false, ask: smokeAsk, clearMenu: () => undefined }).onUnresponsive();
    expect(smokeAsk).not.toHaveBeenCalled();
  });
});
