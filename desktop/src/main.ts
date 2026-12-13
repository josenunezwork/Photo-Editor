// The desktop shell's main process. It serves the unchanged agentic web build from `gimpshop://app`,
// holds the window and permission policy, and routes the bridge's IPC to sections. It never loads
// http, `file://` or a dev server, and it runs no repository script.
//
// Order matters: the sandbox switch, `userData` and the privileged scheme are set at module load,
// before `ready`; a scheme registered later gives the page an opaque origin, and OPFS and IndexedDB
// then fail. `--smoke` loads the same app hidden, runs the checks below, prints exactly one JSON
// line, and exits 0 only when every check passes.

import { existsSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir, totalmem } from 'node:os';
import * as nodePath from 'node:path';

import { app, BrowserWindow, ipcMain, Menu, protocol, session, shell, type MenuItemConstructorOptions } from 'electron';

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
import { applyMemoryFlags } from './memoryFlags';
import {
  APP_ENTRY_URL,
  APP_SCHEME,
  applyContentsGuards,
  applyDownloadPolicy,
  applyPermissionPolicy,
  createAppProtocolHandler,
  createWebPreferences,
  isAppUrl,
  type ContentsGuardOptions,
  type GuardedContents,
} from './windowPolicy';

const argv = process.argv.slice(1);
const isSmoke = argv.includes('--smoke');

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
if (isSmoke) sweepSmokeFolders();
// `--smoke-user-data <dir>` (smoke only) shares one data folder between two smoke runs, so the
// single-instance lock, which is keyed by that folder, can be exercised by the package script.
const smokeUserData = isSmoke ? (argValue('--smoke-user-data') ?? mkdtempSync(nodePath.join(tmpdir(), SMOKE_PREFIX))) : null;
app.setPath('userData', smokeUserData ?? nodePath.join(app.getPath('appData'), 'GIMPshop Desktop'));
protocol.registerSchemesAsPrivileged([{
  scheme: APP_SCHEME,
  // No `allowServiceWorkers`: `register()` rejects into main.tsx's existing catch.
  privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true, codeCache: true },
}]);

/** The `app` event the `files` section listens for (the same string as `OPEN_PATHS_EVENT` in sections/files.ts). */
export const OPEN_PATHS_EVENT = 'gimpshop-open-paths';
const OPENABLE_EXTENSION = /\.(?:jpe?g|png|webp|tiff?|heic|heif|psd)$/iu;
const MAX_QUEUED_OPEN_PATHS = 200;

/** The absolute image paths in an argv; flags and relative or other names are ignored. */
export function pathsFromArgv(args: readonly string[]): string[] {
  return args.filter(arg => typeof arg === 'string' && !arg.startsWith('-') && nodePath.isAbsolute(arg) && OPENABLE_EXTENSION.test(arg));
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

/** The name in the macOS app menu. Not `app.setName`: that would rename the keychain item `safeStorage` keys use. */
export const APP_MENU_NAME = 'GIMPshop';
/** The window event the page listens for (the same string as `OPEN_SETTINGS_EVENT` in src/ui/dialogs/accounts/settingsEntry.ts). */
export const OPEN_SETTINGS_EVENT = 'gimpshop-open-settings';

/** A fixed script, no input: tells the page to open Preferences on Accounts. */
export function openSettingsScript(): string {
  return `window.dispatchEvent(new Event('${OPEN_SETTINGS_EVENT}')); true`;
}

/** The app menu: "GIMPshop" with Settings… (Cmd+,), then Electron's standard File, Edit, View and Window menus. */
export function appMenuTemplate(openSettings: () => void): MenuItemConstructorOptions[] {
  return [
    {
      label: APP_MENU_NAME,
      submenu: [
        { label: `About ${APP_MENU_NAME}`, role: 'about' },
        { type: 'separator' },
        { label: 'Settings…', accelerator: 'CmdOrCtrl+,', click: () => openSettings() },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { label: `Hide ${APP_MENU_NAME}`, role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { label: `Quit ${APP_MENU_NAME}`, role: 'quit' },
      ],
    },
    { role: 'fileMenu' },
    { role: 'editMenu' },
    { role: 'viewMenu' },
    { role: 'windowMenu' },
  ];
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

/**
 * The `before-quit` listener. The first quit that has to wait for the sections to stop hides every
 * window at once (the engine drain can take minutes, and a visible, frozen window looks hung), then
 * quits when every stop has finished. No stop is skipped; a second quit while waiting is ignored.
 */
export function createBeforeQuitHandler(deps: {
  stop: () => Promise<void>;
  hideWindows: () => void;
  quit: () => void;
}): (event: { preventDefault: () => void }) => void {
  let stopping = false;
  let stopped = false;
  return (event) => {
    if (stopped) return;
    event.preventDefault();
    if (stopping) return;
    stopping = true;
    deps.hideWindows();
    void deps.stop().finally(() => { stopped = true; deps.quit(); });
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
  applyPermissionPolicy(appSession, contents => window !== null && !window.isDestroyed() && contents === window.webContents);
  applyDownloadPolicy(appSession, () => app.getPath('downloads'), existsSync);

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
    windowSection: createWindowSection({ getWindow, focusApp: () => app.focus({ steal: true }) }),
    onLoadFailed: name => process.stderr.write(`desktop: section ${name} failed to load\n`),
  });
  const route = createRoute({ getWindow, sections });
  registerChannels({
    handle: (channel, listener) => ipcMain.handle(channel, (event, payload: unknown) => listener(event as unknown as InvokeEventLike, payload)),
  }, route);

  app.on('before-quit', createBeforeQuitHandler({
    stop: () => stopSections(sections),
    hideWindows: () => { for (const open of BrowserWindow.getAllWindows()) open.hide(); },
    quit: () => app.quit(),
  }));
  app.on('window-all-closed', () => app.quit());
  app.on('second-instance', () => {
    if (window === null || window.isDestroyed()) return;
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  });

  for (const name of await startSections(sections)) process.stderr.write(`desktop: section ${name} did not start in time\n`);
  // Paths Finder handed over before the sections existed are delivered now; the `files` section listens.
  openRouter.attach(paths => { app.emit(OPEN_PATHS_EVENT, paths); });
  const hash = initialHash(sections);

  window = new BrowserWindow({
    show: false,
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 600,
    title: 'GIMPshop',
    backgroundColor: '#1c1c1e',
    webPreferences: createWebPreferences({
      preload: nodePath.join(__dirname, 'preload.js'),
      devTools: !app.isPackaged || process.env.GIMPSHOP_DESKTOP_DEVTOOLS === '1',
    }),
  });
  if (!isSmoke) window.once('ready-to-show', () => window?.show());
  Menu.setApplicationMenu(Menu.buildFromTemplate(appMenuTemplate(() => {
    const target = window;
    if (target === null || target.isDestroyed()) return;
    target.show();
    void target.webContents.executeJavaScript(openSettingsScript(), true).catch(() => undefined);
  })));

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
    }, 90_000).unref();
  }
  await window.loadURL(APP_ENTRY_URL + hash);
}

// --- Smoke -----------------------------------------------------------------------------------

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
  checks['window-open-denied-by-handler'] = (denials['window-open'] ?? 0) >= 1;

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
