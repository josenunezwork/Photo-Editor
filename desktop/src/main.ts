// The desktop shell's main process. It serves the unchanged agentic web build from `gimpshop://app`,
// holds the window and permission policy, and routes the bridge's IPC to sections. It never loads
// http, `file://` or a dev server, and it runs no repository script.
//
// Order matters: the sandbox switch, `userData` and the privileged scheme are set at module load,
// before `ready`; a scheme registered later gives the page an opaque origin, and OPFS and IndexedDB
// then fail. `--smoke` loads the same app hidden, runs the checks below, prints exactly one JSON
// line, and exits 0 only when every check passes.

import { existsSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { homedir, tmpdir, totalmem } from 'node:os';
import * as nodePath from 'node:path';

import { app, BrowserWindow, dialog, ipcMain, Menu, clipboard, Notification, powerMonitor, protocol, screen, session, shell, webContents } from 'electron';

import {
  createEmitter,
  createRoute,
  createWindowSection,
  initialHash,
  loadSections,
  registerChannels,
  smokeSections,
  startSections,
  stopSections,
  type AppWindowLike,
  type InvokeEventLike,
  type LoadedSections,
} from './ipcRouter';
import { APP_MENU_NAME, createAppMenu } from './appMenu';
import { APP_SHORT_NAME } from './brand';
import { claudeFolder } from './claudeFolder';
import { batchProofRequest, createBatchCommand } from './batch/command';
import { electronBatchDeps } from './batch/electron';
import { readClipboardPicture } from './clipboardPicture';
import { fileAccessSmoke } from './fileAccessSmoke';
import { applyMemoryFlags } from './memoryFlags';
import { hasOpenableExtension } from './openableFiles';
import { pythonDeskChecks } from './pythonDeskSmoke';
import { realUseChecks } from './smokeRealUse';
import { aliveReason, closeAction, CRASHED_PAGE_SHEET, hiddenNotice, quitSheet, type AliveReason, type UnloadKind } from './stayAlive';
import { electronWarmDeps, hasOwnPython, warmPythonWhenQuiet } from './warmPython';
import { attachWindowChrome, attachWindowTitle, isWindowLook, keepWindowKeys, TRAFFIC_LIGHTS, WINDOW_LOOK_CHANNEL, windowBackground } from './windowChrome';
import { MIN_SIZE, placeWindow, readWindowState, rememberWindow } from './windowState';
import {
  APP_ENTRY_URL,
  APP_SCHEME,
  applyContentsGuards,
  applyDownloadPolicy,
  applyPermissionPolicy,
  applyRestrictedPickPolicy,
  createAppProtocolHandler,
  createWebPreferences,
  failedSaveMessage,
  isAppPageAlone,
  isAppUrl,
  refusedPickMessage,
  type ContentsGuardOptions,
  type GuardedContents,
} from './windowPolicy';

const argv = process.argv.slice(1);
const isSmoke = argv.includes('--smoke');
/** The developer's hidden batch run (batch/command.ts). */
const batchProof = batchProofRequest(argv);

function argValue(name: string): string | undefined {
  const index = argv.indexOf(name);
  return index >= 0 ? argv[index + 1] : undefined;
}

app.enableSandbox();
// The renderer's V8 heap, sized from RAM (memoryFlags.ts). Command-line switches are read when the
// renderer starts, so this must run at module load, before `ready`.
applyMemoryFlags(app.commandLine, totalmem());
// A smoke run never touches the person's app data: it gets a throwaway folder. Chromium writes its
// last files there after the process can remove it, so each smoke run sweeps earlier smoke folders
// (this prefix only, older than ten minutes) instead.
const SMOKE_PREFIX = 'gimpshop-desktop-smoke-';
const throwaway = isSmoke || batchProof !== null;
if (throwaway) sweepSmokeFolders();
// `--smoke-user-data <dir>` (smoke only) shares one data folder between two smoke runs, so the
// single-instance lock, which is keyed by that folder, can be exercised by the package script.
const smokeUserData = throwaway ? (argValue('--smoke-user-data') ?? mkdtempSync(nodePath.join(tmpdir(), SMOKE_PREFIX))) : null;
// The keychain item `safeStorage` encrypts the saved API keys with is named after the app. It keeps this name whatever the
// app is called (src/lib/brand.ts), or every saved key is lost with a new one.
app.setName('GIMPshop');
app.setPath('userData', smokeUserData ?? nodePath.join(app.getPath('appData'), 'GIMPshop Desktop'));
// Before anything runs the `claude` command: where the person keeps its sign-in, if it is not the usual folder.
const signInFolder = claudeFolder(process.env, homedir());
if (signInFolder !== null) process.env.CLAUDE_CONFIG_DIR = signInFolder;
protocol.registerSchemesAsPrivileged([{
  scheme: APP_SCHEME,
  // No `allowServiceWorkers`: `register()` rejects into main.tsx's existing catch.
  privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true, codeCache: true },
}]);

/** The `app` event the `files` section listens for (the same string as `OPEN_PATHS_EVENT` in sections/files.ts). */
export const OPEN_PATHS_EVENT = 'gimpshop-open-paths';
/** The `app` event that carries a copied picture (the same string as `OPEN_PICTURE_EVENT` in sections/files.ts). */
export const OPEN_PICTURE_EVENT = 'gimpshop-open-picture';
/** Finder names several files one at a time; those this close together are one opening. */
const OPEN_TOGETHER_MS = 80;
const MAX_QUEUED_OPEN_PATHS = 200;

/** The absolute image paths in an argv; flags and relative or other names are ignored. */
export function pathsFromArgv(args: readonly string[]): string[] {
  return args.filter(arg => typeof arg === 'string' && !arg.startsWith('-') && nodePath.isAbsolute(arg) && hasOpenableExtension(nodePath.basename(arg)));
}

export interface OpenPathRouter {
  /** Paths the OS handed over; held until `attach`, then delivered at once. */
  push(paths: readonly string[]): void;
  /** Delivers everything held, then every later push. Called once the sections are loaded. */
  attach(deliver: (paths: string[]) => void): void;
}

/** Queues OS-opened paths from before `ready` (and before the sections exist) so none is lost. */
export function createOpenPathRouter(): OpenPathRouter {
  let held = [] as string[];
  let deliver = null as ((paths: string[]) => void) | null;
  return {
    push(paths) {
      const accepted = paths.filter(path => typeof path === 'string' && path.length > 0);
      if (accepted.length === 0) return;
      if (deliver !== null) { deliver([...accepted]); return; }
      held = [...held, ...accepted].slice(0, MAX_QUEUED_OPEN_PATHS);
    },
    attach(target) {
      deliver = target;
      const pending = held;
      held = [];
      if (pending.length > 0) target(pending);
    },
  };
}

export interface OpenEventApp {
  on(event: 'open-file', listener: (event: { preventDefault: () => void }, path: string) => void): unknown;
  on(event: 'second-instance', listener: (event: unknown, argv: string[]) => void): unknown;
}

/** `open-file` must be registered before `ready`, so this runs at module load. */
export function registerOpenHandlers(target: OpenEventApp, router: OpenPathRouter): void {
  target.on('open-file', (event, path) => { event.preventDefault(); router.push([path]); });
  target.on('second-instance', (_event, args) => { router.push(pathsFromArgv(args.slice(1))); });
}

/** The window event the page listens for (the same string as `OPEN_SETTINGS_EVENT` in src/ui/dialogs/accounts/settingsEntry.ts). */
export const OPEN_SETTINGS_EVENT = 'gimpshop-open-settings';

/** A fixed script, no input: tells the page to open Preferences on Accounts. */
export function openSettingsScript(): string {
  return `window.dispatchEvent(new Event('${OPEN_SETTINGS_EVENT}')); true`;
}

/** The event the page answers by storing its recovery copies (the same string as in src/lib/platform/keepUnsavedEdits.ts). */
export const KEEP_EDITS_EVENT = 'gimpshop-desktop-keep-edits';
export const KEEP_EDITS_WAIT_MS = 10_000;

/** A fixed script, no input: true once the page has stored a copy of every unsaved edit. */
export function keepEditsScript(): string {
  return `(async () => { const ask = new CustomEvent('${KEEP_EDITS_EVENT}', { detail: {} }); window.dispatchEvent(ask); return (await ask.detail.kept) === true; })()`;
}

/** The window events the page's run presence listens for (the same strings as in src/automationRuntime/AutomationJobCoordinatorProvider.tsx). */
export const QUIT_ANSWERED_EVENT = 'gimpshop-desktop-quit-answered';
export const QUIT_WITHDRAWN_EVENT = 'gimpshop-desktop-quit-withdrawn';
/** Longest wait for the page to hear that Quit Anyway was chosen; past this the quit goes ahead so a hung page cannot stall it. */
export const ANSWER_PAGE_WAIT_MS = 2_000;

/** A fixed script, no input: tells the page the work sheet's Quit Anyway was chosen, or taken back. */
export function quitAnswerScript(answered: boolean): string {
  return `window.dispatchEvent(new Event('${answered ? QUIT_ANSWERED_EVENT : QUIT_WITHDRAWN_EVENT}')); true`;
}

export interface PageScriptWindowLike {
  isDestroyed(): boolean;
  readonly webContents: {
    isCrashed?(): boolean;
    executeJavaScript(code: string, userGesture?: boolean): Promise<unknown>;
  };
}

/**
 * Runs a fixed script in the app window, settling with `fallback` if the window is gone, crashed, rejects,
 * or does not answer within `waitMs`. Always clears its timer and catches a late rejection.
 */
export async function runPageScriptWithin<T>(
  target: PageScriptWindowLike | null,
  script: string,
  waitMs: number,
  fallback: T,
  map: (value: unknown) => T,
): Promise<T> {
  if (target === null || target.isDestroyed() || target.webContents.isCrashed?.() === true) return fallback;
  let timer = undefined as ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<T>((resolve) => { timer = setTimeout(() => resolve(fallback), waitMs); });
  try {
    return await Promise.race([
      target.webContents.executeJavaScript(script, true).then(map, () => fallback),
      late,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

const openRouter = createOpenPathRouter();

// Nothing runs for a second instance: it quits before `run()`, so it opens no window.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  registerOpenHandlers(app as unknown as OpenEventApp, openRouter);
  if (!isSmoke) openRouter.push(pathsFromArgv(argv));
  void run();
}

export { unsavedChangesMessage, type UnloadKind } from './stayAlive';

/**
 * Asks before an unsaved page is unloaded, and before a quit while photos are being worked on. The
 * page's `beforeunload` refuses whenever a tab has unsaved work or a run is working, and without a
 * `will-prevent-unload` handler Electron cancels the quit, close or reload silently.
 *
 * `beforeQuit` runs first on every quit. With work on (`reason()` is `work`) it shows the work sheet
 * itself, so a hold the page does not also refuse unload for is asked about too: Cancel prevents the
 * quit and leaves nothing marked. On Quit Anyway it tells the page (`answerPage`), whose run then stops
 * refusing the unload, and quits again (`quit`). A refusal that still comes is for unsaved edits (or from
 * a page that could not be told), so it gets the same unsaved-changes sheet as a quit with no work on:
 * Quit Anyway, or Cancel to go back and save. `windowClose` records a close; `willPreventUnload` shows
 * one sheet and lets the unload go ahead only on "… Anyway". A Cancel clears every mark and takes the
 * answer back from the page, so a later close is asked about as a close and is hidden again while work is on.
 *
 * With `keepEdits`, a refused close or quit first stores a copy of the unsaved edits, so the one sheet can say truthfully
 * whether anything is lost. That takes a moment, so the refusal stands meanwhile, and a yes starts the close or quit again;
 * the unload it leads to is let through without a second question.
 */
export function createUnloadGuard(deps: {
  confirm: (kind: UnloadKind, reason: AliveReason | null, kept?: boolean) => boolean;
  /** Stores a copy of every unsaved edit; false when it could not, or not in time. */
  keepEdits?: () => Promise<boolean>;
  close?: () => void;
  reason?: () => AliveReason | null;
  /** Tells the page the work sheet was answered (true) or that the quit was cancelled (false). */
  answerPage?: (answered: boolean) => Promise<unknown>;
  /** Longest wait for `answerPage` before going on to `quit()`; defaults to `ANSWER_PAGE_WAIT_MS` (2 s). */
  answerPageWaitMs?: number;
  quit?: () => void;
}): {
  beforeQuit: (event?: { preventDefault: () => void }) => void;
  windowClose: () => void;
  willPreventUnload: (event: { preventDefault: () => void }) => void;
  isQuitting: () => boolean;
} {
  let quitting = false;
  let closing = false;
  let workQuitConfirmed = false;
  let answering = false;
  let keeping = false;
  let agreed = null as UnloadKind | null;
  let attempt = 0;
  const answerWaitMs = deps.answerPageWaitMs ?? ANSWER_PAGE_WAIT_MS;
  const reason = (): AliveReason | null => deps.reason?.() ?? null;
  const answerWithin = (answerPage: (answered: boolean) => Promise<unknown>, answered: boolean): Promise<void> => new Promise<void>((resolve) => {
    let settled = false;
    let timer = undefined as ReturnType<typeof setTimeout> | undefined;
    const done = (): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve();
    };
    timer = setTimeout(done, answerWaitMs);
    try {
      void Promise.resolve(answerPage(answered)).then(done, done);
    } catch {
      done();
    }
  });
  const stay = (): void => {
    attempt += 1;
    quitting = false;
    answering = false;
    const hadWork = workQuitConfirmed;
    workQuitConfirmed = false;
    if (hadWork && deps.answerPage) void answerWithin(deps.answerPage, false);
  };
  return {
    beforeQuit: (event) => {
      if (quitting) return;
      if (answering) { event?.preventDefault(); return; }
      if (reason() === 'work' && !workQuitConfirmed) {
        if (!deps.confirm('quit', 'work')) { event?.preventDefault(); return; }
        workQuitConfirmed = true;
        const { answerPage, quit } = deps;
        if (answerPage && quit) {
          // The page hears the answer before any window is asked to unload, within ANSWER_PAGE_WAIT_MS so a hung
          // page cannot stall Quit Anyway. Calling `quit()` then still gives unsaved edits (`will-prevent-unload`
          // and `keepEdits`) their chance before the process exits.
          event?.preventDefault();
          answering = true;
          const myAttempt = ++attempt;
          void answerWithin(answerPage, true).then(() => {
            if (attempt !== myAttempt) return;
            answering = false;
            if (workQuitConfirmed && !quitting) quit();
          });
          return;
        }
      }
      quitting = true;
    },
    windowClose: () => { closing = true; },
    willPreventUnload: (event) => {
      const kind: UnloadKind = quitting ? 'quit' : closing ? 'close' : 'reload';
      closing = false;
      if (agreed === kind) { agreed = null; event.preventDefault(); return; }
      // The sheet is on its way for an earlier press; the unload stays refused.
      if (keeping) return;
      // After the work sheet, a refusal is for unsaved edits: the sheet a quit with no work on shows.
      const why = () => (kind === 'quit' && workQuitConfirmed ? null : reason());
      const again = kind === 'quit' ? deps.quit : deps.close;
      if (deps.keepEdits && again && kind !== 'reload') {
        keeping = true;
        void deps.keepEdits().catch(() => false).then((kept) => {
          keeping = false;
          // A quit pressed while a close was being asked about is asked about as the quit it is.
          const now: UnloadKind = quitting ? 'quit' : kind;
          if (!deps.confirm(now, why(), kept)) { stay(); return; }
          agreed = now;
          (now === 'quit' ? deps.quit ?? again : again)();
        });
        return;
      }
      if (deps.confirm(kind, why())) { event.preventDefault(); return; }
      stay();
    },
    isQuitting: () => quitting,
  };
}

/**
 * The app window's `close` listener. While a run works or a folder is watched, and the app is not
 * quitting, the close is cancelled and the window hides; the first hide in a launch shows one notice.
 * Anything else is a close as before, recorded for the unload sheet.
 */
export function createWindowCloseHandler(deps: {
  reason: () => AliveReason | null;
  isQuitting: () => boolean;
  hide: () => void;
  notify: (reason: AliveReason) => void;
  windowClose: () => void;
}): (event: { preventDefault: () => void }) => void {
  let noticeShown = false;
  return (event) => {
    const reason = deps.reason();
    if (reason !== null && closeAction({ reason, quitting: deps.isQuitting() }) === 'hide') {
      event.preventDefault();
      deps.hide();
      if (!noticeShown) { noticeShown = true; deps.notify(reason); }
      return;
    }
    deps.windowClose();
  };
}

/**
 * The `will-quit` listener. Electron emits `will-quit` only once every window has agreed to unload
 * and closed, so a quit the person cancels never gets here: nothing is hidden and nothing stopped.
 * The first one waits for the sections to stop (the engine drain can take minutes), hiding any
 * window still open, then exits. No stop is skipped; a second quit while waiting is ignored. The
 * `stop` it is given is bounded (stopSectionsWithin), so a stop that hangs cannot keep the process alive.
 *
 * It ends with `app.exit(0)`, not `app.quit()`. Electron counts the first quit as in progress until
 * the `will-quit` emit returns, and promise callbacks run inside that emit; a stop that settles there
 * (sections with nothing to drain) would call `app.quit()` while Electron still ignores it, and then
 * Electron clears the prevented quit, so the window closed but the process stayed alive. `exit` skips
 * the quit bookkeeping and emits no second `before-quit` / `will-quit`, so the stops run exactly once.
 */
export function createStopThenQuitHandler(deps: {
  stop: () => Promise<void>;
  hideWindows: () => void;
  app: { exit: (code: number) => void };
}): (event: { preventDefault: () => void }) => void {
  let stopping = false;
  return (event) => {
    event.preventDefault();
    if (stopping) return;
    stopping = true;
    deps.hideWindows();
    void deps.stop().finally(() => { deps.app.exit(0); });
  };
}

/**
 * How long a quit waits for one section's `stop` before exiting without it. The engine's stop holds
 * the app open while its spending ledger drains (ENGINE_DRAIN_WAIT_MS, 135 s, in engineSupervisor.ts;
 * closing its pipe early could end a draining engine), so it gets that drain plus a 15 s margin, the
 * same 150 s the page gives a desktop engine stop. Every other section only closes handles and
 * timers, so 5 s is generous; past it the stop is taken to hang.
 */
export const ENGINE_STOP_SETTLE_MS = 150_000;
export const SECTION_STOP_SETTLE_MS = 5_000;

export function stopSettleBudgetMs(name: string): number {
  return name === 'engine' ? ENGINE_STOP_SETTLE_MS : SECTION_STOP_SETTLE_MS;
}

/**
 * Runs every section's `stop` once, all at the same time, and resolves when each has settled or used
 * up its budget, so a stop that never settles cannot keep the process alive. A stop that fails counts
 * as settled. Returns the sections that did not stop in time, after passing each to `onHung`.
 */
export async function stopSectionsWithin(
  loaded: LoadedSections,
  options: { budgetMs?: (name: string) => number; onHung?: (name: string) => void } = {},
): Promise<string[]> {
  const budgetMs = options.budgetMs ?? stopSettleBudgetMs;
  const hung: string[] = [];
  await Promise.all(loaded.names.map(async (name) => {
    const section = loaded.sections.get(name);
    if (section?.stop === undefined) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<'timeout'>((resolve) => { timer = setTimeout(() => resolve('timeout'), budgetMs(name)); });
    const stopped = (async () => { await section.stop?.(); })().then(() => 'settled' as const, () => 'settled' as const);
    const outcome = await Promise.race([stopped, timeout]);
    clearTimeout(timer);
    if (outcome === 'timeout') hung.push(name);
  }));
  const ordered = loaded.names.filter(name => hung.includes(name));
  for (const name of ordered) options.onHung?.(name);
  return ordered;
}

/** The Dock icon was clicked: bring back the app window if it is hidden. */
export function showHiddenWindow(window: { isDestroyed(): boolean; isVisible(): boolean; show(): void } | null): void {
  if (window === null || window.isDestroyed() || window.isVisible()) return;
  window.show();
}

/** Asked when the page stops responding: the window would otherwise sit frozen with nothing to press. */
export const HUNG_PAGE_SHEET = {
  type: 'warning' as const,
  message: `${APP_SHORT_NAME} isn’t responding`,
  detail: 'You can keep waiting, or open it again. Edits it had kept a copy of are offered to you.',
  buttons: ['Wait', 'Open Again'],
  defaultId: 0,
  cancelId: 0,
};

const REOPEN_FALLBACK_MS = 500;

export interface HungPageWindowLike {
  isDestroyed(): boolean;
  isVisible(): boolean;
  show(): void;
  readonly webContents: {
    isCrashed(): boolean;
    reload(): void;
    forcefullyCrashRenderer(): void;
    once(event: 'render-process-gone', listener: () => void): unknown;
    removeListener?(event: 'render-process-gone', listener: () => void): unknown;
  };
}

/**
 * Handles Electron's `unresponsive` / `responsive` events on the app window. Asks "Wait" or "Open Again"
 * (default Wait, never stacked, skipped during `--smoke` or a quit). Choosing "Open Again" while still hung
 * kills the wedged renderer process and reloads once it exits so a fresh page opens and offers recovery copies.
 */
export function createHungPageHandler(deps: {
  getWindow: () => HungPageWindowLike | null;
  isSmoke: boolean;
  isQuitting: () => boolean;
  ask: (target: HungPageWindowLike, options: typeof HUNG_PAGE_SHEET) => Promise<{ readonly response: number }>;
  clearMenu: () => void;
  fallbackReloadMs?: number;
}): {
  onUnresponsive: () => void;
  onResponsive: () => void;
  /** True once when `render-process-gone` was caused by "Open Again", so a crash sheet does not ask twice. */
  consumeReopening: () => boolean;
} {
  let hung = false;
  let asking = false;
  let reopening = false;
  const fallbackMs = deps.fallbackReloadMs ?? REOPEN_FALLBACK_MS;

  const reopen = (target: HungPageWindowLike): void => {
    if (target.isDestroyed()) return;
    deps.clearMenu();
    if (!hung || target.webContents.isCrashed()) {
      target.webContents.reload();
      return;
    }
    reopening = true;
    let reloaded = false;
    let fallback = undefined as ReturnType<typeof setTimeout> | undefined;
    const reloadOnce = (): void => {
      if (reloaded) return;
      reloaded = true;
      reopening = false;
      clearTimeout(fallback);
      target.webContents.removeListener?.('render-process-gone', reloadOnce);
      if (!target.isDestroyed()) target.webContents.reload();
    };
    target.webContents.once('render-process-gone', reloadOnce);
    fallback = setTimeout(() => {
      reopening = false;
      reloadOnce();
    }, fallbackMs);
    try {
      target.webContents.forcefullyCrashRenderer();
    } catch {
      reopening = false;
      reloadOnce();
    }
  };

  return {
    onUnresponsive: () => {
      hung = true;
      if (deps.isSmoke || deps.isQuitting() || asking) return;
      const target = deps.getWindow();
      if (target === null || target.isDestroyed() || target.webContents.isCrashed()) return;
      asking = true;
      showHiddenWindow(target);
      void deps.ask(target, HUNG_PAGE_SHEET).then(
        ({ response }) => {
          asking = false;
          if (target.isDestroyed() || deps.isQuitting()) return;
          if (response === 1) reopen(target);
        },
        () => { asking = false; },
      );
    },
    onResponsive: () => { hung = false; },
    consumeReopening: () => {
      if (!reopening) return false;
      reopening = false;
      return true;
    },
  };
}

function sweepSmokeFolders(): void {
  try {
    for (const name of readdirSync(tmpdir())) {
      if (!name.startsWith(SMOKE_PREFIX)) continue;
      const path = nodePath.join(tmpdir(), name);
      if (Date.now() - statSync(path).mtimeMs > 10 * 60_000) rmSync(path, { recursive: true, force: true });
    }
  } catch {
    // A sweep that fails leaves a few kilobytes in the temp folder.
  }
}

function webRoot(): string | null {
  if (app.isPackaged) return nodePath.join(process.resourcesPath, 'web');
  const dir = argValue('--web-dir');
  return dir === undefined ? null : nodePath.resolve(dir);
}

function finish(code: number): void {
  app.exit(code);
}

/** A start refusal; under `--smoke` it is still exactly one JSON line. */
function refuseStart(message: string): void {
  process.stderr.write(`desktop: ${message}\n`);
  if (isSmoke) process.stdout.write(`${JSON.stringify({ ok: false, checks: { start: false } })}\n`);
  finish(1);
}

async function run(): Promise<void> {
  await app.whenReady();
  const root = webRoot();
  if (root === null) {
    refuseStart('no web folder (pass --web-dir when unpackaged)');
    return;
  }
  let handler: Awaited<ReturnType<typeof createAppProtocolHandler>>;
  try {
    handler = await createAppProtocolHandler(root);
  } catch {
    // Never serve the app without its _headers (CSP and the rest).
    refuseStart('the web folder has no usable _headers; refusing to start');
    return;
  }
  const appSession = session.defaultSession;
  appSession.protocol.handle(APP_SCHEME, handler);

  let window = null as BrowserWindow | null;
  const getWindow = (): AppWindowLike | null => window;
  const denials = { navigate: 0, redirect: 0, 'frame-navigate': 0, 'window-open': 0, webview: 0 };
  const guardOptions: ContentsGuardOptions = {
    openExternal: (url) => { if (!isSmoke) void shell.openExternal(url); },
    onDenied: (kind) => { denials[kind] += 1; },
  };
  app.on('web-contents-created', (_event, contents) => {
    applyContentsGuards(contents as unknown as GuardedContents, guardOptions);
  });
  const isAppContents = (contents: unknown) => window !== null && !window.isDestroyed() && contents === window.webContents;
  const appPageIsAlone = () => isAppPageAlone(window === null || window.isDestroyed() ? null : window.webContents, webContents.getAllWebContents());
  applyPermissionPolicy(appSession, isAppContents, appPageIsAlone);
  applyRestrictedPickPolicy(appSession, {
    isAppContents,
    appPageIsAlone,
    photoFolders: () => (['desktop', 'documents', 'downloads'] as const).map(name => app.getPath(name)),
    tellRefused: (isDirectory) => {
      if (window === null || window.isDestroyed()) return;
      void dialog.showMessageBox(window, { type: 'info', buttons: ['OK'], ...refusedPickMessage(isDirectory) }).catch(() => undefined);
    },
  });
  applyDownloadPolicy(appSession, () => app.getPath('downloads'), existsSync, (names) => {
    if (isSmoke || window === null || window.isDestroyed()) return;
    void dialog.showMessageBox(window, { type: 'warning', buttons: ['OK'], ...failedSaveMessage(names) }).catch(() => undefined);
  });

  const context = {
    getWindow,
    emit: createEmitter(getWindow),
    userDataPath: app.getPath('userData'),
    isPackaged: app.isPackaged,
    isSmoke,
  };
  const sections = loadSections({
    sectionsDir: nodePath.join(__dirname, 'sections'),
    exists: existsSync,
    // A runtime require: esbuild leaves a non-literal path alone, so each section stays its own bundle.
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- sections are optional CommonJS bundles found at run time.
    load: path => require(path) as unknown,
    context,
    windowSection: createWindowSection({ getWindow, focusApp: () => app.focus({ steal: true }), menu: { show: request => appMenu.show(request), setEditing: editing => appMenu.setEditing(editing) } }),
    onLoadFailed: name => process.stderr.write(`desktop: section ${name} failed to load\n`),
  });
  const route = createRoute({ getWindow, sections });
  registerChannels({
    handle: (channel, listener) => ipcMain.handle(channel, (event, payload: unknown) => listener(event as unknown as InvokeEventLike, payload)),
  }, route);

  // Only `npm --prefix desktop run build:batch` makes this folder; the package does not carry it yet.
  const batchFolder = app.isPackaged ? nodePath.join(process.resourcesPath, 'batch') : nodePath.join(__dirname, '..', 'desktop-batch');
  const batch = createBatchCommand({
    host: () => electronBatchDeps(batchFolder, nodePath.join(app.getPath('userData'), 'batch')),
    window: () => window,
    title: APP_MENU_NAME,
    ...(batchProof ? { log: (line: string) => process.stderr.write(`${line}\n`) } : {}),
  });
  const runChosenBatch = async (): Promise<void> => {
    if (batch.running()) { await batch.stop(); return; }
    const choose = async (message: string) => (await dialog.showOpenDialog({ message, properties: ['openDirectory', 'createDirectory'] })).filePaths[0];
    const input = await choose('Choose the folder of photos');
    const out = input === undefined ? undefined : await choose('Choose a new folder for the results');
    if (input === undefined || out === undefined) return;
    const end = await batch.run({ input, out });
    void dialog.showMessageBox({ message: end.stopped ? 'Stopped. Finished photos are saved.' : `The batch ended (exit ${String(end.exitCode)}).`, detail: out });
  };

  /** The window's page if it is the app's own, brought back into view first: a hidden or minimised window still has its menus. */
  const pageInView = () => {
    if (window === null || window.isDestroyed() || window.webContents.isCrashed() || !isAppUrl(window.webContents.mainFrame.url)) return null;
    if (window.isMinimized()) window.restore();
    showHiddenWindow(window);
    return window.webContents;
  };
  const appMenu = createAppMenu({
    isPackaged: app.isPackaged,
    openSettings: () => { void pageInView()?.executeJavaScript(openSettingsScript(), true).catch(() => undefined); },
    choose: (id) => {
      // The empty script carries the person's click to the page: a file panel or the clipboard opens only for one.
      if (!appMenu.offers(id)) return;
      void pageInView()?.executeJavaScript('true', true).then(() => {
        if (appMenu.offers(id)) context.emit('window.menuCommand', { id });
      }).catch(() => undefined);
    },
    newFromClipboard: () => {
      pageInView();
      app.focus({ steal: true });
      void readClipboardPicture(clipboard).catch(() => null).then((copied) => {
        if (copied !== null) {
          if ('paths' in copied) app.emit(OPEN_PATHS_EVENT, copied.paths);
          else app.emit(OPEN_PICTURE_EVENT, copied);
          return;
        }
        if (window === null || window.isDestroyed()) return;
        void dialog.showMessageBox(window, { type: 'info', buttons: ['OK'], message: 'There is no picture to open', detail: 'Copy a picture, or a photo in Finder, then choose New from Clipboard again.' }).catch(() => undefined);
      });
    },
    ...(app.isPackaged ? { showPythonLicenses: () => { void shell.openPath(nodePath.join(process.resourcesPath, 'python', 'LICENCES.txt')); } } : {}),
    showInDock: (rows) => { app.dock?.setMenu(Menu.buildFromTemplate(rows)); },
    editText: (action) => { pageInView()?.[action](); },
    ...(existsSync(batchFolder) ? {
      runBatch: () => { void runChosenBatch().catch((error: unknown) => { dialog.showErrorBox('The batch did not start', String(error)); }); },
    } : {}),
  }, Menu);

  const keptAliveBy = (): AliveReason | null => (batch.running() ? 'work' : aliveReason(sections.sections.values()));
  const unloadGuard = createUnloadGuard({
    reason: keptAliveBy,
    answerPage: async (answered) => {
      await runPageScriptWithin(window, quitAnswerScript(answered), ANSWER_PAGE_WAIT_MS, undefined, () => undefined);
    },
    quit: () => app.quit(),
    close: () => window?.close(),
    keepEdits: async () => (
      isSmoke ? false : runPageScriptWithin(window, keepEditsScript(), KEEP_EDITS_WAIT_MS, false, kept => kept === true)
    ),
    confirm: (kind, reason, kept) => {
      // Nobody answers a sheet in a smoke run, and a sheet stops this process, its time limit included.
      if (isSmoke) return true;
      const options = quitSheet({ reason, kind, kept });
      const parent = window !== null && !window.isDestroyed() ? window : null;
      // A sheet hangs off its window, so a hidden window is shown first.
      if (parent !== null) showHiddenWindow(parent);
      return (parent === null ? dialog.showMessageBoxSync(options) : dialog.showMessageBoxSync(parent, options)) === 0;
    },
  });
  app.on('before-quit', (event: { preventDefault: () => void }) => unloadGuard.beforeQuit(event));
  app.on('will-quit', createStopThenQuitHandler({
    stop: async () => { await batch.stop(); await stopSectionsWithin(sections, { onHung: name => process.stderr.write(`desktop: section ${name} did not stop in time; quitting without it\n`) }); },
    hideWindows: () => { for (const open of BrowserWindow.getAllWindows()) open.hide(); },
    app,
  }));
  app.on('activate', () => showHiddenWindow(window));
  app.on('window-all-closed', () => app.quit());
  app.on('second-instance', () => {
    if (window === null || window.isDestroyed()) return;
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  });

  for (const name of await startSections(sections)) process.stderr.write(`desktop: section ${name} did not start in time\n`);
  // Paths Finder handed over before the sections existed are delivered now; the `files` section listens.
  let together: string[] = [];
  openRouter.attach((paths) => {
    together.push(...paths);
    if (together.length > paths.length) return;
    setTimeout(() => {
      const opening = together;
      together = [];
      // A window that is hidden or in the Dock comes back, or the photo would open unseen.
      pageInView();
      app.emit(OPEN_PATHS_EVENT, opening);
    }, OPEN_TOGETHER_MS);
  });
  const hash = initialHash(sections);

  const statePath = nodePath.join(app.getPath('userData'), 'window-state.json');
  const savedState = throwaway ? null : readWindowState(statePath);
  const mainScreen = screen.getPrimaryDisplay();
  const workAreas = [mainScreen, ...screen.getAllDisplays().filter(display => display.id !== mainScreen.id)].map(display => display.workArea);
  window = new BrowserWindow({
    show: false,
    ...placeWindow(savedState?.bounds ?? null, workAreas),
    minWidth: MIN_SIZE.width,
    minHeight: MIN_SIZE.height,
    title: APP_MENU_NAME,
    titleBarStyle: 'hidden',
    trafficLightPosition: TRAFFIC_LIGHTS,
    backgroundColor: windowBackground(false),
    webPreferences: createWebPreferences({
      preload: nodePath.join(__dirname, 'preload.js'),
      devTools: !app.isPackaged || process.env.GIMPSHOP_DESKTOP_DEVTOOLS === '1',
    }),
  });
  const applyLook = attachWindowChrome(window);
  window.on('enter-full-screen', () => appMenu.setFullScreen(true));
  window.on('leave-full-screen', () => appMenu.setFullScreen(false));
  attachWindowTitle(window, APP_MENU_NAME);
  keepWindowKeys(window);
  ipcMain.on(WINDOW_LOOK_CHANNEL, (event, look: unknown) => {
    if (isAppContents(event.sender) && isWindowLook(look)) applyLook(look);
  });
  if (!throwaway) {
    rememberWindow(window, statePath);
    window.once('ready-to-show', () => {
      const target = window;
      if (target === null || target.isDestroyed()) return;
      if (savedState?.maximized) target.maximize();
      target.show();
      if (savedState?.fullScreen) target.setFullScreen(true);
    });
  }
  let hiddenNoticeShown = null as InstanceType<typeof Notification> | null;
  window.on('close', createWindowCloseHandler({
    reason: keptAliveBy,
    isQuitting: unloadGuard.isQuitting,
    hide: () => {
      const target = window;
      if (target === null || target.isDestroyed()) return;
      // A full-screen window hidden in place leaves a black Space behind; leave full screen first.
      if (!target.isFullScreen()) { target.hide(); return; }
      target.once('leave-full-screen', () => { if (!target.isDestroyed()) target.hide(); });
      target.setFullScreen(false);
    },
    notify: (reason) => {
      if (isSmoke || !Notification.isSupported()) return;
      const folderName = [...sections.sections.values()].map(section => section.watchedFolderName?.() ?? null).find(name => name !== null) ?? null;
      // Kept in a variable so the notice is not collected before its click arrives.
      hiddenNoticeShown = new Notification(hiddenNotice(reason, folderName));
      hiddenNoticeShown.on('click', () => { showHiddenWindow(window); window?.focus(); });
      hiddenNoticeShown.show();
    },
    windowClose: () => unloadGuard.windowClose(),
  }));
  const pageGone = () => {
    appMenu.clear();
    for (const section of sections.sections.values()) section.pageGone?.();
  };
  window.webContents.on('did-navigate', pageGone);
  window.webContents.on('render-process-gone', (_event, { reason }) => {
    pageGone();
    if (hungPage.consumeReopening()) return;
    if (isSmoke || reason === 'clean-exit') return;
    const target = window;
    if (target === null || target.isDestroyed()) return;
    showHiddenWindow(target);
    // Asked, not done at once: a page that crashes each time it opens must not go round for ever.
    void dialog.showMessageBox(target, { type: 'warning', ...CRASHED_PAGE_SHEET }).then(({ response }) => {
      if (target.isDestroyed()) return;
      if (response === 0) target.webContents.reload(); else app.quit();
    }).catch(() => undefined);
  });
  window.webContents.on('will-prevent-unload', event => unloadGuard.willPreventUnload(event));
  const hungPage = createHungPageHandler({
    getWindow: () => window,
    isSmoke,
    isQuitting: unloadGuard.isQuitting,
    ask: (target, options) => dialog.showMessageBox(target as BrowserWindow, options),
    clearMenu: () => appMenu.clear(),
  });
  window.on('unresponsive', () => hungPage.onUnresponsive());
  window.on('responsive', () => hungPage.onResponsive());
  if (isSmoke) {
    const win = window;
    win.webContents.once('did-finish-load', () => {
      void runSmoke(win, root, sections, denials).then(async (checks) => {
        const ok = Object.values(checks).every(value => value);
        process.stdout.write(`${JSON.stringify({ ok, checks })}\n`);
        await stopSections(sections);
        finish(ok ? 0 : 1);
      });
    });
    setTimeout(() => {
      process.stdout.write(`${JSON.stringify({ ok: false, checks: { timeout: false } })}\n`);
      finish(1);
    }, SMOKE_TIMEOUT_MS).unref();
  }
  await window.loadURL(APP_ENTRY_URL + hash);
  if (!throwaway && hasOwnPython(app.isPackaged)) warmPythonWhenQuiet(electronWarmDeps(app.getPath('userData'), () => powerMonitor.getSystemIdleTime()));
  if (batchProof === null) return;
  const { stopAfterMs, ...request } = batchProof;
  if (stopAfterMs !== undefined) setTimeout(() => { void batch.stop(); }, stopAfterMs);
  const end = await batch.run(request);
  process.stdout.write(`${JSON.stringify(end)}\n`);
  await stopSections(sections);
  finish(end.exitCode ?? (end.stopped ? 0 : 1));
}

// --- Smoke -----------------------------------------------------------------------------------

/** Long enough for the real-use checks and desk host smoke on a busy Mac; package.mjs waits longer than this for each smoke. */
const SMOKE_TIMEOUT_MS = 180_000;

/** Runs in the page's main world. Returns named booleans; never throws. */
export function rendererChecks(workerUrl: string | null): string {
  return `(async () => {
    const checks = {};
    const attempt = async (name, fn) => { try { checks[name] = (await fn()) === true; } catch { checks[name] = false; } };
    const within = (ms, promise) => Promise.race([promise, new Promise(resolve => setTimeout(() => resolve('timeout'), ms))]);
    await attempt('origin', () => location.origin === 'gimpshop://app');
    await attempt('bridge-v1', () => typeof globalThis.gimpshopDesktop === 'object' && globalThis.gimpshopDesktop.version === 1 && Object.isFrozen(globalThis.gimpshopDesktop));
    await attempt('bridge-capabilities', async () => {
      const reply = await globalThis.gimpshopDesktop.invoke('capabilities', {});
      return reply.ok === true && reply.value.version === 1 && reply.value.sections.includes('window');
    });
    await attempt('no-require', () => typeof require === 'undefined');
    await attempt('no-process', () => typeof process === 'undefined');
    await attempt('opfs', async () => typeof (await navigator.storage.getDirectory()).getFileHandle === 'function');
    await attempt('indexeddb', () => new Promise(resolve => {
      const request = indexedDB.open('gimpshop-desktop-smoke', 1);
      request.onsuccess = () => { request.result.close(); indexedDB.deleteDatabase('gimpshop-desktop-smoke'); resolve(true); };
      request.onerror = () => resolve(false);
    }));
    await attempt('directory-picker', () => typeof showDirectoryPicker === 'function');
    await attempt('service-worker-rejects', async () => {
      if (!('serviceWorker' in navigator)) return true;
      return navigator.serviceWorker.register('/sw.js').then(() => false, () => true);
    });
    await attempt('csp-header', async () => {
      const response = await fetch('/index.html');
      const csp = response.headers.get('content-security-policy') || '';
      return response.ok && csp.includes("script-src 'self'");
    });
    await attempt('csp-blocks-eval', () => { try { (0, eval)('1'); return false; } catch { return true; } });
    await attempt('srcdoc-has-no-bridge', () => new Promise(resolve => {
      const frame = document.createElement('iframe');
      frame.srcdoc = '<p>smoke</p>';
      frame.style.display = 'none';
      frame.onload = () => { const seen = frame.contentWindow.gimpshopDesktop; frame.remove(); resolve(seen === undefined); };
      document.body.appendChild(frame);
    }));
    await attempt('blob-worker', () => {
      const url = URL.createObjectURL(new Blob(['postMessage(7)'], { type: 'text/javascript' }));
      const worker = new Worker(url);
      return within(5000, new Promise(resolve => { worker.onmessage = e => resolve(e.data === 7); worker.onerror = () => resolve(false); }))
        .then(result => { worker.terminate(); URL.revokeObjectURL(url); return result === true; });
    });
    await attempt('export-encode-worker', async () => {
      const url = ${JSON.stringify(workerUrl)};
      if (url === null) return false;
      const response = await fetch(url);
      if (!response.ok || !(response.headers.get('content-type') || '').startsWith('text/javascript')) return false;
      const worker = new Worker(url, { type: 'module' });
      const result = await within(3000, new Promise(resolve => { worker.onerror = () => resolve(false); }));
      worker.terminate();
      return result === 'timeout';
    });
    await attempt('webgl2', () => document.createElement('canvas').getContext('webgl2') !== null);
    // The editor's React root (the root element in index.html) has children once the app has mounted.
    await attempt('editor-root-mounted', async () => {
      for (let waited = 0; waited < 10000; waited += 100) {
        const root = document.getElementById('root');
        if (root !== null && root.childElementCount > 0) return true;
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      return false;
    });
    await attempt('window-open-blocked', () => window.open('about:blank') === null);
    return checks;
  })()`;
}

/** The editor's lazy export-encode worker (`exportEncode.worker.ts`), as the build names it. */
function findExportWorker(root: string): string | null {
  for (const [folder, pattern] of [
    ['worker-lazy', /^codec-worker-export-[-\w]+\.js$/u],
    ['assets', /^exportEncode\.worker[-.\w]*\.js$/u],
  ] as const) {
    try {
      const name = readdirSync(nodePath.join(root, folder)).find(file => pattern.test(file));
      if (name !== undefined) return `gimpshop://app/${folder}/${name}`;
    } catch {
      // The folder may not exist in this build.
    }
  }
  return null;
}

async function runSmoke(
  window: BrowserWindow,
  root: string,
  sections: LoadedSections,
  denials: Record<string, number>,
): Promise<Record<string, boolean>> {
  const checks: Record<string, boolean> = {};
  try {
    const rendered = await window.webContents.executeJavaScript(rendererChecks(findExportWorker(root)), true) as unknown;
    if (typeof rendered === 'object' && rendered !== null) {
      for (const [name, ok] of Object.entries(rendered)) checks[name] = ok === true;
    } else {
      checks.renderer = false;
    }
  } catch {
    checks.renderer = false;
  }
  Object.assign(checks, await fileAccessSmoke(window, dialog));
  checks['window-open-denied-by-handler'] = (denials['window-open'] ?? 0) >= 1;
  Object.assign(checks, await realUseChecks({
    page: {
      run: script => window.webContents.executeJavaScript(script, true) as Promise<unknown>,
      reload: () => new Promise((resolve) => {
        window.webContents.once('did-finish-load', () => resolve());
        window.webContents.reload();
      }),
    },
    dialog,
    log: (line) => { process.stderr.write(`${line}\n`); },
  }));
  Object.assign(checks, await pythonDeskChecks((line) => { process.stderr.write(`${line}\n`); }));

  // Chromium asks will-frame-navigate first; a refusal there means will-navigate never fires.
  const navigationDenials = () => (denials.navigate ?? 0) + (denials['frame-navigate'] ?? 0);
  const before = navigationDenials();
  try {
    await window.webContents.executeJavaScript("location.assign('https://example.com/'); true", true);
  } catch {
    // The page may already be unloading; the counters below decide.
  }
  await new Promise(resolve => setTimeout(resolve, 750));
  checks['navigation-blocked'] = navigationDenials() > before && isAppUrl(window.webContents.getURL());

  Object.assign(checks, await smokeSections(sections));
  return checks;
}
