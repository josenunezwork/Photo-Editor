import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  app: {
    enableSandbox: vi.fn(), commandLine: { appendSwitch: vi.fn() }, getPath: () => '/tmp/none', setPath: vi.fn(),
    requestSingleInstanceLock: () => false, quit: vi.fn(), on: vi.fn(),
  },
  protocol: { registerSchemesAsPrivileged: vi.fn() },
  BrowserWindow: {}, ipcMain: {}, session: {}, shell: {}, Menu: {}, dialog: {},
}));

import { stopSections, type LoadedSections } from './ipcRouter';
import { createStopThenQuitHandler, createUnloadGuard, showHiddenWindow, unsavedChangesMessage, type UnloadKind } from './main';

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
