// The desktop shell's security baseline, pinned. Electron is mocked; the policy functions take
// injected objects, and the protocol cases run against a real temporary folder with real symlinks.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as nodePath from 'node:path';
import { runInNewContext } from 'node:vm';

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { DESKTOP_CHANNELS, DESKTOP_EVENTS, DESKTOP_MOST_DESK_PROGRAM_LENGTH, DESKTOP_SECTIONS } from '../../src/lib/platform/host/desktopBridgeContract';
import { createAppMenu } from './appMenu';
import {
  createEmitter,
  createRoute,
  createWindowSection,
  initialHash,
  isPayloadWithinCaps,
  payloadCapFailure,
  loadSections,
  registerChannels,
  smokeSections,
  startSections,
  stopSections,
  DesktopSectionError,
  type AppWindowLike,
  type DesktopSection,
  type InvokeEventLike,
  type LoadedSections,
  type SectionContext,
} from './ipcRouter';
import { APP_NAME } from './brand';
import { createSection as createAccountsSection } from './sections/accounts';
import { windowTitleParts } from './windowChrome';
import {
  ALLOWED_PERMISSIONS,
  appPathSegments,
  applyContentsGuards,
  applyDownloadPolicy,
  applyPermissionPolicy,
  applyRestrictedPickPolicy,
  createAppProtocolHandler,
  createWebPreferences,
  isAppPageAlone,
  isAppUrl,
  parseRootHeaders,
  sanitizeDownloadName,
  uniqueDownloadPath,
  type DownloadItemLike,
  type GuardedContents,
  type PageContents,
  type PermissionCheckDetails,
  type PermissionDetails,
  type RestrictedPick,
  type ProtocolHandler,
} from './windowPolicy';

const electron = vi.hoisted(() => ({
  exposeInMainWorld: vi.fn(),
  invoke: vi.fn(async (channel: string, payload: unknown) => ({ ok: true, value: { channel, payload } })),
  on: vi.fn(),
  removeListener: vi.fn(),
  appendSwitch: vi.fn(),
}));

vi.mock('electron', () => ({
  // main.ts evaluates these at import; the instance lock is refused so `run()` never starts.
  app: { enableSandbox: vi.fn(), commandLine: { appendSwitch: electron.appendSwitch }, getPath: () => '/tmp/none', setPath: vi.fn(), setName: vi.fn(), requestSingleInstanceLock: () => false, quit: vi.fn() },
  protocol: { registerSchemesAsPrivileged: vi.fn() },
  BrowserWindow: {},
  ipcMain: {},
  session: {},
  shell: {},
  contextBridge: { exposeInMainWorld: electron.exposeInMainWorld },
  ipcRenderer: { invoke: electron.invoke, on: electron.on, removeListener: electron.removeListener },
}));

const APP = 'gimpshop://app/index.html';

// --- webPreferences --------------------------------------------------------------------------

describe('webPreferences', () => {
  it('pins every security flag', () => {
    const prefs = createWebPreferences({ preload: '/x/preload.js', devTools: false });
    expect(prefs).toEqual({
      preload: '/x/preload.js',
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      safeDialogs: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      nodeIntegrationInSubFrames: false,
      webviewTag: false,
      allowRunningInsecureContent: false,
      experimentalFeatures: false,
      navigateOnDragDrop: false,
      spellcheck: false,
      backgroundThrottling: false,
      devTools: false,
    });
    expect(Object.isFrozen(prefs)).toBe(true);
  });

  it('never throttles a hidden window: the value is exactly false', () => {
    const prefs = createWebPreferences({ preload: '/x/preload.js', devTools: true });
    expect(prefs.backgroundThrottling).toBe(false);
  });
});

// --- Origins ---------------------------------------------------------------------------------

describe('isAppUrl', () => {
  it.each([
    [APP, true],
    ['gimpshop://app/', true],
    ['gimpshop://app/assets/a.js?x=1#y', true],
    ['gimpshop://APP/index.html', false],
    ['gimpshop://app:8080/index.html', false],
    ['gimpshop://user@app/index.html', false],
    ['gimpshop://app@evil/index.html', false],
    ['gimpshop://evil/index.html', false],
    ['https://app/index.html', false],
    ['file:///index.html', false],
    ['http://127.0.0.1:5173/', false],
    ['about:srcdoc', false],
    ['not a url', false],
    [42, false],
  ])('%s -> %s', (url, expected) => {
    expect(isAppUrl(url)).toBe(expected);
  });
});

// --- Permissions -----------------------------------------------------------------------------

describe('a pick of a folder Chromium blocks', () => {
  type Contents = { id: number };
  const appContents: Contents = { id: 1 };
  const DESKTOP = '/Users/dev/Desktop';
  // As Electron 45.7.0 sends it for the app's own page, recorded 2026-12-23.
  const pick: RestrictedPick<Contents> = { origin: 'gimpshop://app/', isDirectory: true, path: DESKTOP, frame: { url: APP, parent: null }, webContents: appContents };
  const answered = (change: Partial<RestrictedPick<Contents>>, alone = true) => {
    let listener!: (event: unknown, details: RestrictedPick<Contents>, answer: (action: 'allow' | 'deny') => void) => void;
    const answers: string[] = [];
    let told = 0;
    applyRestrictedPickPolicy<Contents>({ on: (_event, added) => { listener = added; } }, {
      isAppContents: contents => contents === appContents,
      appPageIsAlone: () => alone,
      photoFolders: () => [DESKTOP, '/Users/dev/Documents'],
      tellRefused: () => { told += 1; },
    });
    listener({}, { ...pick, ...change }, (action) => { answers.push(action); });
    return { answers, told };
  };

  it('gives the app page the folders people keep photos in', () => {
    expect(answered({})).toEqual({ answers: ['allow'], told: 0 });
    expect(answered({ path: '/Users/dev/Documents' })).toEqual({ answers: ['allow'], told: 0 });
  });

  it.each([['/Users/dev', true], ['/Users/dev/Library', true], ['/Users/dev/Desktop/../Library', true], ['/Users', true], [DESKTOP, false]])(
    'refuses %s (folder %s) and says so', (path, isDirectory) => {
      expect(answered({ path, isDirectory })).toEqual({ answers: ['deny'], told: 1 });
    });

  it('refuses the app page too while another page shares its session', () => {
    expect(answered({}, false)).toEqual({ answers: ['deny'], told: 1 });
  });

  it.each<[string, Partial<RestrictedPick<Contents>>]>([
    ['another window', { webContents: { id: 2 } }], ['no window', { webContents: null }], ['a frame inside the page', { frame: { url: APP, parent: {} } }],
    ['a frame that is gone', { frame: null }], ['another address', { frame: { url: 'https://example.com/', parent: null } }],
    ['another origin', { origin: 'https://example.com/' }],
  ])('refuses %s, and always answers', (_who, change) => {
    expect(answered(change)).toEqual({ answers: ['deny'], told: 0 });
  });
});

describe('permission policy', () => {
  type Contents = { id: number };
  const appContents: Contents = { id: 1 };
  const otherContents: Contents = { id: 2 };
  let request!: (contents: Contents, permission: string, callback: (granted: boolean) => void, details: PermissionDetails) => void;
  let check!: (contents: Contents | null, permission: string, origin: string, details: PermissionCheckDetails) => boolean;
  let device!: (details: unknown) => boolean;
  let alone = true;
  beforeEach(() => { alone = true; });
  applyPermissionPolicy<Contents>({
    setPermissionRequestHandler: (handler) => { request = handler; },
    setPermissionCheckHandler: (handler) => { check = handler; },
    setDevicePermissionHandler: (handler) => { device = handler; },
  }, contents => contents === appContents, () => alone);

  const ask = (contents: Contents, permission: string, details: PermissionDetails) => {
    let granted: boolean | undefined;
    request(contents, permission, (value) => { granted = value; }, details);
    return granted;
  };
  const main = { isMainFrame: true, requestingUrl: APP };

  it('allows exactly three permissions', () => {
    expect([...ALLOWED_PERMISSIONS].sort()).toEqual(['clipboard-sanitized-write', 'fileSystem', 'notifications']);
  });

  // Recorded from Electron 45.7.0 (Chrome 156) running this policy, 2026-12-23. Do not tidy these values:
  // the origin's slash, the missing contents and the false main-frame flag are what Electron sends.
  const CHECK_ORIGIN = 'gimpshop://app/';
  const FILE_CHECKS = (['readable', 'writable'] as const).flatMap(fileAccessType => [false, true].map(isDirectory => (
    { fileAccessType, filePath: '/Users/dev/photos/a.jpg', isDirectory, isMainFrame: false })));
  const FOLDER_REQUEST = { fileAccessType: 'writable', filePath: '/Users/dev/photos', isDirectory: true, isMainFrame: true, requestingUrl: APP };
  const OTHER_CHECK = { embeddingOrigin: CHECK_ORIGIN, isMainFrame: true, requestingUrl: APP };

  it.each(['notifications', 'fileSystem', 'clipboard-sanitized-write'])('grants a request for %s to the app main frame only', (permission) => {
    expect(ask(appContents, permission, main)).toBe(true);
    expect(ask(appContents, permission, { isMainFrame: false, requestingUrl: APP })).toBe(false);
    expect(ask(appContents, permission, { requestingUrl: APP })).toBe(false);
    expect(ask(appContents, permission, { isMainFrame: true, requestingUrl: 'https://example.com/' })).toBe(false);
    expect(ask(appContents, permission, { isMainFrame: true, requestingUrl: 'about:srcdoc' })).toBe(false);
    expect(ask(otherContents, permission, main)).toBe(false);
  });

  it('grants the folder request of Save Photos to Folder as Electron sends it', () => {
    expect(ask(appContents, 'fileSystem', FOLDER_REQUEST)).toBe(true);
    expect(ask(otherContents, 'fileSystem', FOLDER_REQUEST)).toBe(false);
  });

  it.each(FILE_CHECKS)('grants the file check $fileAccessType, folder $isDirectory, while the app page is alone', (details) => {
    expect(check(null, 'fileSystem', CHECK_ORIGIN, details)).toBe(true);
    alone = false;
    expect(check(null, 'fileSystem', CHECK_ORIGIN, details)).toBe(false);
  });

  it.each([
    'gimpshop://app', 'gimpshop://app//', 'gimpshop://app/index.html', 'gimpshop://APP/', 'gimpshop://app:1/', 'gimpshop://evil/', 'gimpshop://app.evil/',
    'https://app/', 'https://example.com/', 'http://127.0.0.1:5173/', 'file:///', 'null', '',
  ])('refuses a file check from the address %j', (origin) => {
    for (const details of FILE_CHECKS) expect(check(null, 'fileSystem', origin, details)).toBe(false);
  });

  it('refuses a file check of any other shape', () => {
    const [details] = FILE_CHECKS;
    expect(check(appContents, 'fileSystem', CHECK_ORIGIN, details!)).toBe(false);
    expect(check(otherContents, 'fileSystem', CHECK_ORIGIN, details!)).toBe(false);
    expect(check(undefined as unknown as null, 'fileSystem', CHECK_ORIGIN, details!)).toBe(false);
    for (const change of [{ isMainFrame: true }, { isMainFrame: undefined }, { requestingUrl: APP }, { requestingUrl: 'https://example.com/' },
      { embeddingOrigin: CHECK_ORIGIN }, { fileAccessType: undefined }, { fileAccessType: 'other' }]) {
      expect(check(null, 'fileSystem', CHECK_ORIGIN, { ...details!, ...change })).toBe(false);
    }
    expect(check(null, 'fileSystem', CHECK_ORIGIN, undefined as unknown as PermissionCheckDetails)).toBe(false);
  });

  it.each(['notifications', 'clipboard-sanitized-write'])('grants no check for %s: copying asks by request, notices use the shell', (permission) => {
    expect(check(appContents, permission, CHECK_ORIGIN, OTHER_CHECK)).toBe(false);
    expect(check(null, permission, CHECK_ORIGIN, FILE_CHECKS[0]!)).toBe(false);
  });

  it.each(['media', 'geolocation', 'midi', 'midiSysex', 'pointerLock', 'fullscreen', 'openExternal', 'clipboard-read',
    'hid', 'serial', 'usb', 'idle-detection', 'display-capture', 'window-management', 'unknown', 'persistent-storage'])(
    'denies %s even to the app main frame', (permission) => {
      expect(ask(appContents, permission, main)).toBe(false);
      expect(check(appContents, permission, CHECK_ORIGIN, OTHER_CHECK)).toBe(false);
      expect(check(null, permission, CHECK_ORIGIN, FILE_CHECKS[0]!)).toBe(false);
    },
  );

  it('denies every device', () => {
    expect(device({ deviceType: 'usb', origin: 'gimpshop://app' })).toBe(false);
    expect(device({ deviceType: 'hid', origin: 'gimpshop://app' })).toBe(false);
  });
});

describe('isAppPageAlone', () => {
  const ours = { name: 'the app session' };
  const page = (url: string, session: unknown = ours, destroyed = false): PageContents => ({ isDestroyed: () => destroyed, session, mainFrame: { url } });
  const crashed: PageContents = { isDestroyed: () => false, session: ours, get mainFrame(): never { throw new Error('Render frame was disposed'); } };
  const appPage = page(APP);

  it('is true for the app window by itself, with its developer tools, or beside another session', () => {
    expect(isAppPageAlone(appPage, [appPage])).toBe(true);
    expect(isAppPageAlone(appPage, [appPage, page('devtools://devtools/bundled/devtools_app.html')])).toBe(true);
    expect(isAppPageAlone(appPage, [appPage, page(APP, { name: 'its own session' })])).toBe(true);
    expect(isAppPageAlone(appPage, [appPage, page(APP, ours, true)])).toBe(true);
  });

  it.each([APP, 'gimpshop://app/#x', 'https://example.com/', 'about:blank', 'data:text/html,x', ''])('is false beside a second page at %j', (url) => {
    expect(isAppPageAlone(appPage, [appPage, page(url)])).toBe(false);
  });

  it('is false without the app window, away from the app address, or when a page cannot be read', () => {
    expect(isAppPageAlone(null, [])).toBe(false);
    expect(isAppPageAlone(page(APP, ours, true), [])).toBe(false);
    for (const url of ['https://example.com/', 'about:blank', 'gimpshop://evil/', 'file:///x', 'chrome-error://chromewebdata/', '']) {
      const away = page(url);
      expect(isAppPageAlone(away, [away])).toBe(false);
    }
    expect(isAppPageAlone(crashed, [crashed])).toBe(false);
    expect(isAppPageAlone(appPage, [appPage, crashed])).toBe(false);
  });
});

// --- Navigation and windows ------------------------------------------------------------------

describe('navigation and window-open guards', () => {
  type Listener = (event: { preventDefault(): void; url?: string; isMainFrame?: boolean }, url?: string) => void;
  const listeners = new Map<string, Listener>();
  let openHandler!: (details: { url: string }) => { action: 'deny' };
  const openExternal = vi.fn();
  const denied: string[] = [];
  applyContentsGuards({
    on: (event: string, listener: Listener) => { listeners.set(event, listener); },
    setWindowOpenHandler: (handler: (details: { url: string }) => { action: 'deny' }) => { openHandler = handler; },
  } as unknown as GuardedContents, { openExternal, onDenied: kind => denied.push(kind) });

  const fire = (name: string, url: string, isMainFrame?: boolean) => {
    const preventDefault = vi.fn();
    const event = isMainFrame === undefined ? { preventDefault, url } : { preventDefault, url, isMainFrame };
    listeners.get(name)!(event, url);
    return preventDefault.mock.calls.length > 0;
  };

  it.each([
    ['will-navigate', APP, true, false],
    ['will-navigate', 'gimpshop://app/#engine=abc', true, false],
    ['will-navigate', 'https://example.com/', true, true],
    ['will-navigate', 'http://127.0.0.1:5173/', true, true],
    ['will-navigate', 'file:///etc/hosts', true, true],
    ['will-navigate', 'gimpshop://evil/index.html', true, true],
    ['will-navigate', 'about:blank', true, true],
    ['will-navigate', 'javascript:alert(1)', true, true],
    ['will-navigate', 'data:text/html,x', true, true],
    ['will-redirect', APP, true, false],
    ['will-redirect', 'https://example.com/', true, true],
    ['will-frame-navigate', APP, true, false],
    ['will-frame-navigate', 'https://example.com/', false, true],
    ['will-frame-navigate', 'about:srcdoc', false, false],
    ['will-frame-navigate', 'about:blank', false, false],
    ['will-frame-navigate', 'about:srcdoc', true, true],
    ['will-frame-navigate', 'about:blank', true, true],
    ['will-frame-navigate', 'data:text/html,x', false, true],
  ])('%s %s (main frame %s) blocked=%s', (name, url, isMainFrame, blocked) => {
    expect(fire(name, url, isMainFrame)).toBe(blocked);
  });

  it('treats an event without a frame flag as the main frame', () => {
    expect(fire('will-frame-navigate', 'about:srcdoc')).toBe(true);
    expect(fire('will-navigate', 'about:srcdoc')).toBe(true);
  });

  it('denies every window; only https goes to the system browser', () => {
    for (const url of ['https://example.com/', 'http://example.com/', APP, 'about:blank', 'file:///x', 'javascript:1', '']) {
      expect(openHandler({ url })).toEqual({ action: 'deny' });
    }
    expect(openExternal.mock.calls).toEqual([['https://example.com/']]);
  });

  it('denies every webview', () => {
    const preventDefault = vi.fn();
    listeners.get('will-attach-webview')!({ preventDefault });
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(denied).toContain('webview');
  });
});

// --- Downloads -------------------------------------------------------------------------------

describe('download policy', () => {
  it('saves into the downloads folder under a unique, sanitised name', () => {
    let listener!: (event: unknown, item: DownloadItemLike) => void;
    const existing = new Set(['/dl/photo.jpg', '/dl/photo (1).jpg']);
    applyDownloadPolicy({ on: (_name, handler) => { listener = handler; } }, () => '/dl', path => existing.has(path), () => undefined);
    const once = () => undefined;
    const saved: string[] = [];
    listener(null, { getFilename: () => 'photo.jpg', setSavePath: path => saved.push(path), once });
    listener(null, { getFilename: () => '../../etc/passwd', setSavePath: path => saved.push(path), once });
    listener(null, { getFilename: () => '', setSavePath: path => saved.push(path), once });
    expect(saved).toEqual(['/dl/photo (2).jpg', '/dl/_.._etc_passwd', '/dl/download']);
  });

  it('gives two saves of one name at once a file each, and tells once about those that fail', () => {
    vi.useFakeTimers();
    try {
      let listener!: (event: unknown, item: DownloadItemLike) => void;
      const told: (readonly string[])[] = [];
      applyDownloadPolicy({ on: (_name, handler) => { listener = handler; } }, () => '/dl', () => false, names => told.push(names));
      const saved: string[] = [];
      const ends: ((state: string) => void)[] = [];
      const save = (name: string) => listener(null, {
        getFilename: () => name,
        setSavePath: path => saved.push(path),
        once: (_event, done) => ends.push(state => done(null, state)),
      });
      save('IMG_1.jpg'); save('IMG_1.jpg'); save('img_1.JPG');
      expect(saved).toEqual(['/dl/IMG_1.jpg', '/dl/IMG_1 (1).jpg', '/dl/img_1 (2).JPG']);
      ends[0]!('completed'); ends[1]!('interrupted'); ends[2]!('interrupted');
      vi.runAllTimers();
      expect(told).toEqual([['IMG_1 (1).jpg', 'img_1 (2).JPG']]);
      expect(sanitizeDownloadName(`${'x'.repeat(300)}.jpg`)).toBe(`${'x'.repeat(196)}.jpg`);
    } finally { vi.useRealTimers(); }
  });

  it.each([
    ['a/b\\c:d', 'a_b_c_d'],
    ['..', 'download'],
    ['.hidden', 'hidden'],
    ['name.', 'name'],
    ['x\u0000y', 'x_y'],
  ])('sanitises %j to %j', (input, expected) => {
    expect(sanitizeDownloadName(input)).toBe(expected);
  });

  it('keeps unique paths inside the folder', () => {
    expect(uniqueDownloadPath('/dl', '../../x', () => false)).toBe('/dl/_.._x');
  });
});

// --- The gimpshop:// protocol ----------------------------------------------------------------

const HEADERS = `/*
  Content-Security-Policy: default-src 'self'; script-src 'self'
  Cross-Origin-Opener-Policy: same-origin
  X-Content-Type-Options: nosniff
  X-Frame-Options: DENY

/assets/*
  Cache-Control: public, max-age=31536000, immutable
`;

describe('the headers the app ships', () => {
  // The permission check is never asked about a file dropped on a frame of another address, so these lines
  // and the navigation guard are what keep such a frame, and a framed copy of the app, out of the page.
  it('load nothing from another address into a frame, and let no page frame the app', () => {
    const headers = new Map(parseRootHeaders(readFileSync(nodePath.join(__dirname, '../../public/_headers'), 'utf8')).map(([name, value]) => [name.toLowerCase(), value]));
    const csp = (headers.get('content-security-policy') ?? '').split(';').map(part => part.trim());
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp.filter(part => /^(?:frame|child)-src\b/u.test(part))).toEqual([]);
    expect(headers.get('x-frame-options')).toBe('DENY');
  });
});

describe('gimpshop:// protocol', () => {
  let base = '';
  let web = '';
  let handler!: ProtocolHandler;
  const get = (url: string, method = 'GET') => handler({ url, method });

  beforeAll(async () => {
    base = mkdtempSync(nodePath.join(tmpdir(), 'desk-shell-protocol-'));
    web = nodePath.join(base, 'web');
    mkdirSync(nodePath.join(web, 'assets'), { recursive: true });
    mkdirSync(nodePath.join(web, 'dir'));
    mkdirSync(nodePath.join(web, '%2e%2e'));
    writeFileSync(nodePath.join(web, 'index.html'), '<!doctype html><p>app</p>');
    writeFileSync(nodePath.join(web, 'assets', 'app.js'), 'export {};');
    writeFileSync(nodePath.join(web, 'assets', 'engine.wasm'), new Uint8Array([0, 97, 115, 109]));
    writeFileSync(nodePath.join(web, 'assets', 'model.tflite'), new Uint8Array([1, 2, 3]));
    writeFileSync(nodePath.join(web, '%2e%2e', 'inside.txt'), 'inside');
    writeFileSync(nodePath.join(web, '_headers'), HEADERS);
    writeFileSync(nodePath.join(base, 'secret.txt'), 'outside');
    mkdirSync(nodePath.join(base, 'outside-dir'));
    writeFileSync(nodePath.join(base, 'outside-dir', 'x.txt'), 'outside');
    symlinkSync(nodePath.join(base, 'secret.txt'), nodePath.join(web, 'escape.txt'));
    symlinkSync(nodePath.join(base, 'outside-dir'), nodePath.join(web, 'linked'));
    symlinkSync(nodePath.join(web, 'index.html'), nodePath.join(web, 'alias.html'));
    handler = await createAppProtocolHandler(web);
  });
  afterAll(() => { rmSync(base, { recursive: true, force: true }); });

  it.each([
    ['gimpshop://app/', 200, 'text/html; charset=utf-8', '<!doctype html><p>app</p>'],
    ['gimpshop://app/index.html', 200, 'text/html; charset=utf-8', '<!doctype html><p>app</p>'],
    ['gimpshop://app/index.html?x=1#y', 200, 'text/html; charset=utf-8', '<!doctype html><p>app</p>'],
    ['gimpshop://app/assets/app.js', 200, 'text/javascript; charset=utf-8', 'export {};'],
    ['gimpshop://app/alias.html', 200, 'text/html; charset=utf-8', '<!doctype html><p>app</p>'],
    ['gimpshop://app/%252e%252e/inside.txt', 200, 'text/plain; charset=utf-8', 'inside'],
  ])('serves %s', async (url, status, type, body) => {
    const response = await get(url);
    expect(response.status).toBe(status);
    expect(response.headers.get('content-type')).toBe(type);
    expect(await response.text()).toBe(body);
  });

  it('serves wasm and unknown types with the right MIME', async () => {
    expect((await get('gimpshop://app/assets/engine.wasm')).headers.get('content-type')).toBe('application/wasm');
    expect((await get('gimpshop://app/assets/model.tflite')).headers.get('content-type')).toBe('application/octet-stream');
  });

  it.each([
    'gimpshop://app/../secret.txt',
    'gimpshop://app/%2e%2e/secret.txt',
    'gimpshop://app/%2E%2E/secret.txt',
    'gimpshop://app/..%2fsecret.txt',
    'gimpshop://app/..%2Fsecret.txt',
    'gimpshop://app/assets/..%2f..%2fsecret.txt',
    'gimpshop://app/..%5csecret.txt',
    'gimpshop://app/%252e%252e/secret.txt',
    'gimpshop://app/%00index.html',
    'gimpshop://app/index.html%00',
    'gimpshop://app/%E0%A4%A',
    'gimpshop://app/escape.txt',
    'gimpshop://app/linked/x.txt',
    'gimpshop://app/linked',
    'gimpshop://app/dir',
    'gimpshop://app/dir/',
    'gimpshop://app/assets',
    'gimpshop://app/_headers',
    'gimpshop://app/missing.js',
    'gimpshop://app//index.html',
    'gimpshop://evil/index.html',
    'gimpshop://app:1/index.html',
    'https://app/index.html',
  ])('refuses %s', async (url) => {
    const response = await get(url);
    expect(response.status).toBe(404);
    expect(await response.text()).toBe('');
  });

  it('refuses methods other than GET and HEAD', async () => {
    expect((await get(APP, 'POST')).status).toBe(405);
    const head = await get(APP, 'HEAD');
    expect(head.status).toBe(200);
    expect(await head.text()).toBe('');
  });

  it('copies the /* block onto every response, and only that block', async () => {
    for (const url of [APP, 'gimpshop://app/assets/app.js', 'gimpshop://app/missing.js']) {
      const response = await get(url);
      expect(response.headers.get('content-security-policy')).toBe("default-src 'self'; script-src 'self'");
      expect(response.headers.get('cross-origin-opener-policy')).toBe('same-origin');
      expect(response.headers.get('x-content-type-options')).toBe('nosniff');
      expect(response.headers.get('x-frame-options')).toBe('DENY');
      expect(response.headers.get('cache-control')).toBeNull();
    }
  });

  it('decodes path segments once and refuses anything that could step out', () => {
    expect(appPathSegments('gimpshop://app/')).toEqual(['index.html']);
    expect(appPathSegments('gimpshop://app/a%20b/c.js')).toEqual(['a b', 'c.js']);
    expect(appPathSegments('gimpshop://app/%252e%252e/x')).toEqual(['%2e%2e', 'x']);
    expect(appPathSegments('gimpshop://app/..%2fx')).toBeNull();
    expect(appPathSegments('gimpshop://app/a%3ab')).toBeNull();
  });

  it('refuses to start without _headers, or with no CSP in its /* block', async () => {
    const empty = mkdtempSync(nodePath.join(tmpdir(), 'desk-shell-noheaders-'));
    try {
      writeFileSync(nodePath.join(empty, 'index.html'), 'x');
      await expect(createAppProtocolHandler(empty)).rejects.toThrow();
      writeFileSync(nodePath.join(empty, '_headers'), '/assets/*\n  Cache-Control: no-store\n');
      await expect(createAppProtocolHandler(empty)).rejects.toThrow();
      writeFileSync(nodePath.join(empty, '_headers'), '/*\n  X-Frame-Options: DENY\n');
      await expect(createAppProtocolHandler(empty)).rejects.toThrow();
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }
    expect(parseRootHeaders(HEADERS)).toHaveLength(4);
  });
});

// --- IPC router ------------------------------------------------------------------------------

function fakeWindow() {
  const mainFrame = { url: APP, parent: null as unknown };
  const sent: Array<[string, unknown]> = [];
  const calls: string[] = [];
  const webContents = {
    mainFrame,
    send: (channel: string, payload: unknown) => { sent.push([channel, payload]); },
    isDestroyed: () => false,
  };
  const window: AppWindowLike & { minimized: boolean } = {
    webContents,
    minimized: true,
    isDestroyed: () => false,
    isMinimized() { return this.minimized; },
    restore() { calls.push('restore'); },
    show: () => { calls.push('show'); },
    focus: () => { calls.push('focus'); },
  };
  return { window, webContents, mainFrame, sent, calls };
}

const GRANT = '0123456789abcdef0123456789abcdef';

function context(getWindow: () => AppWindowLike | null): SectionContext {
  return { getWindow, emit: createEmitter(getWindow), userDataPath: '/tmp/x', isPackaged: false, isSmoke: false };
}

describe('IPC router', () => {
  const fake = fakeWindow();
  const getWindow = () => fake.window;
  const focusApp = vi.fn();
  const pickCalls: unknown[] = [];
  const folders: DesktopSection = {
    handlers: {
      'folders.pick': (request) => { pickCalls.push(request); return { id: GRANT, name: 'Shoots' }; },
      'folders.grants': () => { throw new Error('EACCES: permission denied, open /srv/secret token=abc'); },
      'folders.forget': () => { throw new DesktopSectionError('not-found'); },
      'folders.watch': () => ({ absolutePath: '/srv/pictures' }),
      'folders.read': request => new Uint8Array([request.path.length]),
    },
  };
  const sections: LoadedSections = loadSections({
    sectionsDir: '/build/sections',
    exists: path => path.endsWith('/folders.js'),
    load: () => ({ createSection: () => folders }),
    context: context(getWindow),
    windowSection: createWindowSection({ getWindow, focusApp }),
  });
  const route = createRoute({ getWindow, sections });
  const trusted: InvokeEventLike = { sender: fake.webContents, senderFrame: fake.mainFrame };

  it('answers capabilities with the loaded sections only', async () => {
    expect(await route('capabilities', trusted, {})).toEqual({ ok: true, value: { version: 1, sections: ['window', 'folders'] } });
  });

  it('routes a valid call from the app main frame', async () => {
    expect(await route('folders.pick', trusted, {})).toEqual({ ok: true, value: { id: GRANT, name: 'Shoots' } });
    expect(await route('folders.read', trusted, { grantId: GRANT, path: 'a/b.jpg' })).toEqual({ ok: true, value: new Uint8Array([7]) });
  });

  it('refuses a sender that is not the app window main frame at the app origin', async () => {
    const before = pickCalls.length;
    const other = fakeWindow();
    const cases: InvokeEventLike[] = [
      { sender: other.webContents, senderFrame: other.mainFrame },
      { sender: fake.webContents, senderFrame: { url: 'about:srcdoc', parent: fake.mainFrame } },
      { sender: fake.webContents, senderFrame: { url: APP, parent: fake.mainFrame } },
      { sender: fake.webContents, senderFrame: { url: APP, parent: null } },
      { sender: fake.webContents, senderFrame: null },
    ];
    for (const event of cases) expect(await route('folders.pick', event, {})).toEqual({ ok: false, code: 'denied' });
    fake.mainFrame.url = 'https://example.com/';
    expect(await route('folders.pick', trusted, {})).toEqual({ ok: false, code: 'denied' });
    fake.mainFrame.url = 'gimpshop://evil/index.html';
    expect(await route('capabilities', trusted, {})).toEqual({ ok: false, code: 'denied' });
    fake.mainFrame.url = APP;
    expect(await createRoute({ getWindow: () => null, sections })('capabilities', trusted, {})).toEqual({ ok: false, code: 'denied' });
    expect(pickCalls.length).toBe(before);
  });

  it('refuses an unknown channel', async () => {
    for (const channel of ['folders.delete', 'constructor', '__proto__', 'toString', '', 7, null]) {
      expect(await route(channel, trusted, {})).toEqual({ ok: false, code: 'bad-request' });
    }
  });

  it('refuses a bad payload before the handler runs', async () => {
    const before = pickCalls.length;
    for (const payload of [null, undefined, [], { extra: 1 }, 'x', Object.create({ polluted: true })]) {
      expect(await route('folders.pick', trusted, payload)).toEqual({ ok: false, code: 'bad-request' });
    }
    expect(await route('folders.read', trusted, { grantId: GRANT, path: '../x' })).toEqual({ ok: false, code: 'bad-request' });
    expect(pickCalls.length).toBe(before);
  });

  it('refuses an oversized payload', async () => {
    expect(await route('folders.read', trusted, { grantId: GRANT, path: 'x'.repeat(40_000) })).toEqual({ ok: false, code: 'too-large' });
    let deep: unknown = {};
    for (let index = 0; index < 20; index += 1) deep = { a: deep };
    expect(await route('folders.pick', trusted, deep)).toEqual({ ok: false, code: 'too-large' });
    expect(isPayloadWithinCaps({ grantId: GRANT, path: 'a', bytes: new Uint8Array(1024) })).toBe(true);
    expect(isPayloadWithinCaps({ bytes: { byteLength: 1 } })).toBe(true);
    expect(isPayloadWithinCaps({ big: new Uint8Array(0) })).toBe(true);
    expect(isPayloadWithinCaps(new Array(70_000).fill(0))).toBe(false);
    expect(isPayloadWithinCaps(() => 1)).toBe(false);
  });

  it('refuses every non-plain object, whose contents the size walk cannot see', async () => {
    // Structured clone carries these across IPC; Object.keys sees none of their contents.
    const bigMap = new Map(Array.from({ length: 200_000 }, (_, index) => [index, 'x'.repeat(100)]));
    expect(isPayloadWithinCaps(bigMap)).toBe(false);
    expect(isPayloadWithinCaps({ nested: bigMap })).toBe(false);
    expect(isPayloadWithinCaps(new Set(['x'.repeat(100)]))).toBe(false);
    expect(isPayloadWithinCaps(new Date(0))).toBe(false);
    expect(isPayloadWithinCaps(/x/u)).toBe(false);
    expect(isPayloadWithinCaps(new Error('x'))).toBe(false);
    expect(isPayloadWithinCaps(new Blob(['x'.repeat(100_000)]))).toBe(false);
    expect(isPayloadWithinCaps({ list: [new Map()] })).toBe(false);
    class Box { readonly value = 1; }
    expect(isPayloadWithinCaps(new Box())).toBe(false);
    expect(payloadCapFailure(bigMap)).toBe('bad-request');
    expect(await route('folders.read', trusted, { grantId: GRANT, path: 'a', extra: bigMap })).toEqual({ ok: false, code: 'bad-request' });
    // An oversized plain payload holding a Map is still refused, whichever cap trips first.
    expect(payloadCapFailure({ big: 'x'.repeat(40_000), map: new Map() })).not.toBeNull();
    // Plain shapes still pass, including null-prototype objects.
    expect(isPayloadWithinCaps(Object.assign(Object.create(null) as object, { grantId: GRANT }))).toBe(true);
    expect(isPayloadWithinCaps({ grantId: GRANT, entries: [{ name: 'a' }] })).toBe(true);
  });

  it('sizes every own property structured clone carries on an array, not just its entries', async () => {
    // Structured clone copies an array's own non-index properties; the walk must count them.
    const tagged: unknown[] & { big?: string } = [];
    tagged.big = 'x'.repeat(1_000_000);
    expect(isPayloadWithinCaps(tagged)).toBe(false);
    expect(payloadCapFailure(tagged)).toBe('too-large');
    expect(await route('folders.read', trusted, { grantId: GRANT, path: 'a', extra: tagged })).toEqual({ ok: false, code: 'too-large' });
    // Many small non-index keys add up past the budget too.
    const manyKeys: unknown[] = ['a'];
    for (let index = 0; index < 5_000; index += 1) (manyKeys as unknown as Record<string, string>)[`k${index}`] = 'x'.repeat(10);
    expect(isPayloadWithinCaps(manyKeys)).toBe(false);
    // A non-plain value or deep nesting hidden behind a non-index key is still caught.
    expect(isPayloadWithinCaps(Object.assign([], { map: new Map() }))).toBe(false);
    let deep: unknown = [];
    for (let index = 0; index < 20; index += 1) deep = Object.assign([], { a: deep });
    expect(isPayloadWithinCaps(deep)).toBe(false);
    // Ordinary and sparse arrays still pass.
    expect(isPayloadWithinCaps(['a', 'b', { name: 'c' }])).toBe(true);
    expect(isPayloadWithinCaps(new Array(10))).toBe(true);
    expect(isPayloadWithinCaps(Object.assign(['a'], { small: 'b' }))).toBe(true);
  });

  it('lets a folder’s job through with 5,000 photos under long names and the longest program, and no other channel gets that room', async () => {
    const photos = Array.from({ length: 5000 }, (_, n) => `${n.toString().padStart(251, 'x')}.jpg`), job = { is: 'folder', id: GRANT, program: 'x'.repeat(DESKTOP_MOST_DESK_PROGRAM_LENGTH), photos };
    // No section stands behind the desk here: it came as far as that.
    expect(await route('desk.start', trusted, { job })).toEqual({ ok: false, code: 'unavailable' });
    expect(await route('desk.start', trusted, { job: { ...job, photos: ['a.jpg'], program: 'x'.repeat(DESKTOP_MOST_DESK_PROGRAM_LENGTH + 1) } })).toEqual({ ok: false, code: 'bad-request' });
    expect(await route('desk.start', trusted, { job, more: 'x'.repeat(2_000_000) })).toEqual({ ok: false, code: 'too-large' });
    expect(await route('desk.stop', trusted, { id: GRANT, job })).toEqual({ ok: false, code: 'too-large' });
  });

  it('gives every slot, key and value a minimum cost, so no element type is free', async () => {
    // Review round 3 repro: 100 arrays of 60,000 empty strings (6M entries) once cost a flat 8 bytes each.
    const emptyStrings = Array.from({ length: 100 }, () => new Array<string>(60_000).fill(''));
    expect(isPayloadWithinCaps(emptyStrings)).toBe(false);
    expect(payloadCapFailure(emptyStrings)).toBe('too-large');
    expect(await route('folders.read', trusted, { grantId: GRANT, path: 'a', extra: emptyStrings })).toEqual({ ok: false, code: 'too-large' });
    // One array of 10,000 empty strings alone is over budget too (each slot costs at least 8 bytes).
    expect(isPayloadWithinCaps(new Array<string>(10_000).fill(''))).toBe(false);
    // Sparse arrays are sized by length: holes carry no entries but still count as slots.
    expect(isPayloadWithinCaps(new Array(60_000))).toBe(false);
    expect(isPayloadWithinCaps(Array.from({ length: 100 }, () => new Array(60_000)))).toBe(false);
    // Empty arrays, empty objects and zero-length buffers are not free either.
    expect(isPayloadWithinCaps(Array.from({ length: 10_000 }, () => []))).toBe(false);
    expect(isPayloadWithinCaps(Array.from({ length: 10_000 }, () => ({})))).toBe(false);
    expect(isPayloadWithinCaps(Array.from({ length: 10_000 }, () => new Uint8Array(0)))).toBe(false);
    // An object with many short keys pays per key, even with empty-string values (5,000 keys of 1-4
    // characters cost about 38 KB by key length alone; the per-key and per-value minimums push it over).
    const emptyKeys: Record<string, string> = {};
    for (let index = 0; index < 5_000; index += 1) emptyKeys[`${index}`] = '';
    expect(isPayloadWithinCaps(emptyKeys)).toBe(false);
    const nested = Array.from({ length: 5_000 }, () => ({ '': '' }));
    expect(isPayloadWithinCaps(nested)).toBe(false);
    // Ordinary payloads stay well inside the budget.
    expect(isPayloadWithinCaps(new Array(100).fill(''))).toBe(true);
    expect(isPayloadWithinCaps({ grantId: GRANT, path: 'a', entries: Array.from({ length: 200 }, (_, index) => ({ name: `f${index}.png` })) })).toBe(true);
  });

  it('returns a throwing handler as a code with no message text', async () => {
    const reply = await route('folders.grants', trusted, {});
    expect(reply).toEqual({ ok: false, code: 'failed' });
    expect(Object.keys(reply as object)).toEqual(['ok', 'code']);
    expect(JSON.stringify(reply)).not.toMatch(/srv|secret|token|EACCES/u);
    expect(await route('folders.forget', trusted, { grantId: GRANT })).toEqual({ ok: false, code: 'not-found' });
  });

  it('refuses an off-contract reply from a handler', async () => {
    expect(await route('folders.watch', trusted, { grantId: GRANT })).toEqual({ ok: false, code: 'failed' });
  });

  it('answers unavailable for a section without a file, or a channel without a handler', async () => {
    expect(await route('engine.status', trusted, {})).toEqual({ ok: false, code: 'unavailable' });
    expect(await route('awake.hold', trusted, {})).toEqual({ ok: false, code: 'unavailable' });
    expect(await route('folders.entries', trusted, { grantId: GRANT, maxDepth: 1, maxFiles: 1 })).toEqual({ ok: false, code: 'unavailable' });
  });

  it('focuses the window through the built-in window section', async () => {
    expect(await route('window.focus', trusted, {})).toEqual({ ok: true, value: null });
    expect(fake.calls).toEqual(['restore', 'show', 'focus']);
    expect(focusApp).toHaveBeenCalledTimes(1);
  });

  it('registers exactly the contract channels', () => {
    const registered: string[] = [];
    registerChannels({ handle: channel => { registered.push(channel); } }, route);
    expect(registered.sort()).toEqual(Object.keys(DESKTOP_CHANNELS).sort());
  });

  it('emits only contract events with valid payloads', () => {
    const emit = createEmitter(getWindow);
    emit('engine.changed', { state: 'running' });
    emit('engine.changed', { state: 'exploded' } as never);
    emit('folders.changed', { grantId: GRANT, paths: ['a.jpg', '../b.jpg'] });
    emit('nope' as never, {} as never);
    fake.mainFrame.url = 'https://example.com/';
    emit('engine.changed', { state: 'running' });
    fake.mainFrame.url = APP;
    expect(fake.sent).toEqual([['engine.changed', { state: 'running' }]]);
  });
});

describe('the system menu', () => {
  const setUp = () => {
    const calls: string[] = [];
    const clock = { now: 0 };
    interface Item { id?: string; label?: string; role?: string; accelerator?: string; enabled?: boolean; submenu?: Item[]; click?: (item: unknown, window: unknown, event: { metaKey: boolean }) => void }
    const all = (items: Item[]): Item[] => items.flatMap(item => [item, ...all(item.submenu ?? [])]);
    const built: Item[][] = [];
    const menu = createAppMenu(
      { openSettings: () => undefined, newFromClipboard: () => undefined, isPackaged: true, choose: id => calls.push(id), editText: action => calls.push(`text ${action}`) },
      {
        buildFromTemplate: template => { built.push(all(template as Item[])); return { getMenuItemById: (id: string) => built.at(-1)!.find(item => item.id === id) } as never; },
        setApplicationMenu: () => undefined,
      },
      () => clock.now,
    );
    const press = (label: string, byKey: boolean) => {
      calls.length = 0;
      built.at(-1)!.find(item => item.label === label)!.click!(undefined, undefined, { metaKey: byKey });
      return [...calls];
    };
    return { menu, built, clock, press };
  };

  it('edits text from its own rows only, and leaves a key to the page that already had it', () => {
    const { menu, clock, press } = setUp();
    expect(press('Paste', false)).toEqual(['text paste']);
    clock.now += 100;
    menu.show({ menu: 'Layer', rows: [{ id: 'editor.layer.layer-via-copy', label: 'Layer via Copy', enabled: true, shortcut: 'Cmd+J' }] });
    clock.now += 100;
    menu.setEditing({ typing: false, marked: true, on: ['editor.edit.paste-place-image', 'editor.edit.copy-composite'] });
    expect(press('Layer via Copy', false)).toEqual(['editor.layer.layer-via-copy']);
    expect(press('Layer via Copy', true)).toEqual([]);
    expect(press('Paste', false)).toEqual(['editor.edit.paste-place-image']);
    expect(press('Paste', true)).toEqual(['text paste']);
    expect(press('Copy', false)).toEqual(['text copy']);
    menu.clear();
    expect(menu.offers('editor.layer.layer-via-copy')).toBe(false);
  });

  it('keeps every system row whatever the page sends, and holds a flood to one redraw at a time', () => {
    vi.useFakeTimers();
    try {
      const { menu, built, clock } = setUp();
      const system = () => built.at(-1)!.filter(item => item.role !== undefined || item.id?.startsWith('text.')).map(item => [item.role, item.id, item.accelerator]);
      const before = system();
      clock.now += 100;
      const drawn = built.length;
      for (let at = 0; at < 1000; at += 1) menu.show({ menu: 'Edit', rows: at % 2 ? [null] : [{ id: 'editor.edit.x', label: `x${at}`, enabled: true }] });
      expect(built.length - drawn).toBe(1);
      vi.runAllTimers();
      expect(built.length - drawn).toBe(2);
      expect(system()).toEqual(before);
      menu.setEditing({ typing: false, marked: false, on: [] });
      vi.runAllTimers();
      const paste = () => built.at(-1)!.find(item => item.id === 'text.paste')!.enabled;
      expect(paste()).toBe(false);
      const quiet = built.length;
      for (let at = 0; at < 1000; at += 1) menu.setEditing({ typing: at % 2 === 0, marked: false, on: [] });
      expect(paste()).toBe(true);
      expect(built.length - quiet).toBe(1);
      const rows = (name: string) => Array.from({ length: 250 }, (_, at) => ({ id: `editor.${name}.a${at}`, label: 'x', enabled: true }));
      expect([menu.show({ menu: 'File', rows: rows('file') }), menu.show({ menu: 'Layer', rows: rows('layer') }), menu.show({ menu: 'Image', rows: rows('image') })]).toEqual([true, true, false]);
    } finally { vi.useRealTimers(); }
  });

  it('cleans and shortens the window title a photo name makes', () => {
    expect(windowTitleParts(`• a\u202egnp.\u0007b — ${APP_NAME}`, 'GIMPshop')).toEqual({ title: 'agnp.b', edited: true });
    expect([...windowTitleParts('x'.repeat(5000), 'GIMPshop').title]).toHaveLength(120);
  });
});

describe('section loading', () => {
  const getWindow = () => null;
  const base = { sectionsDir: '/build/sections', context: context(getWindow), windowSection: createWindowSection({ getWindow, focusApp: () => undefined }) };

  it('a missing section file leaves only window, and its channels answer unavailable', async () => {
    const load = vi.fn();
    const loaded = loadSections({ ...base, exists: () => false, load });
    expect(load).not.toHaveBeenCalled();
    expect(loaded.names).toEqual(['window']);
    const fake = fakeWindow();
    const route = createRoute({ getWindow: () => fake.window, sections: loaded });
    const trusted = { sender: fake.webContents, senderFrame: fake.mainFrame };
    expect(await route('capabilities', trusted, {})).toEqual({ ok: true, value: { version: 1, sections: ['window'] } });
    expect(await route('folders.pick', trusted, {})).toEqual({ ok: false, code: 'unavailable' });
    expect(await route('engine.start', trusted, {})).toEqual({ ok: false, code: 'unavailable' });
  });

  it('looks for exactly sections/<name>.js for each non-window contract section', () => {
    const seen: string[] = [];
    loadSections({ ...base, exists: (path) => { seen.push(path); return false; }, load: () => undefined });
    expect(seen).toEqual(DESKTOP_SECTIONS.filter(name => name !== 'window').map(name => `/build/sections/${name}.js`));
  });

  it('a broken section file is left out and reported by name only', () => {
    const failed: string[] = [];
    const loaded = loadSections({
      ...base,
      exists: () => true,
      load: (path) => {
        if (path.endsWith('engine.js')) throw new Error('boom');
        if (path.endsWith('awake.js')) return { notASection: true };
        return { createSection: () => ({ handlers: {} }) };
      },
      onLoadFailed: name => failed.push(name),
    });
    expect(loaded.names).toEqual(DESKTOP_SECTIONS.filter(name => name !== 'engine' && name !== 'awake'));
    expect(failed).toEqual(['engine', 'awake']);
  });

  it('starts with a timeout, stops every section, picks a hash and collects smoke checks', async () => {
    const order: string[] = [];
    const sections = new Map<(typeof DESKTOP_SECTIONS)[number], DesktopSection>([
      ['window', { handlers: {} }],
      ['folders', {
        handlers: {},
        start: () => new Promise<void>(() => undefined),
        stop: () => { order.push('folders'); throw new Error('x'); },
        initialHash: () => 'not a hash',
        smoke: () => ({ grants: true }),
      }],
      ['engine', {
        handlers: {},
        start: async () => { order.push('engine-start'); },
        stop: async () => { order.push('engine'); },
        initialHash: () => '#engine=abc_DEF-1',
        smoke: () => { throw new Error('x'); },
      }],
    ]);
    const loaded: LoadedSections = { names: ['window', 'folders', 'engine'], sections };
    expect(await startSections(loaded, 20)).toEqual(['folders']);
    expect(initialHash(loaded)).toBe('#engine=abc_DEF-1');
    await stopSections(loaded);
    expect(order).toEqual(['engine-start', 'folders', 'engine']);
    expect(await smokeSections(loaded)).toEqual({ 'section:folders:grants': true, 'section:engine': false });
  });
});

// --- Preload ---------------------------------------------------------------------------------

describe('preload bridge', () => {
  it('exposes one frozen bridge, whose invoke reaches exactly the contract channels', async () => {
    await import('./preload');
    expect(electron.exposeInMainWorld).toHaveBeenCalledTimes(1);
    const [name, bridge] = electron.exposeInMainWorld.mock.calls[0] as [string, Record<string, unknown> & {
      invoke(channel: string, request: unknown): Promise<unknown>;
      on(event: string, listener: (payload: unknown) => void): () => void;
    }];
    expect(name).toBe('gimpshopDesktop');
    expect(Object.isFrozen(bridge)).toBe(true);
    expect(Object.keys(bridge).sort()).toEqual(['invoke', 'on', 'version']);
    expect(bridge.version).toBe(1);
    expect(Object.values(bridge).some(value => value === electron.invoke || value === electron.on)).toBe(false);

    const candidates = [...Object.keys(DESKTOP_CHANNELS), 'folders.delete', 'ipc', 'constructor', '__proto__', 'hasOwnProperty', ''];
    const reached = new Set<string>();
    electron.invoke.mockClear();
    for (const channel of candidates) {
      const reply = await bridge.invoke(channel, {});
      if (electron.invoke.mock.calls.some(call => call[0] === channel)) reached.add(channel);
      else expect(reply).toEqual({ ok: false, code: 'bad-request' });
    }
    expect([...reached].sort()).toEqual(Object.keys(DESKTOP_CHANNELS).sort());

    electron.invoke.mockRejectedValueOnce(new Error('No handler registered for /srv/x'));
    expect(await bridge.invoke('capabilities', {})).toEqual({ ok: false, code: 'unavailable' });
  });

  it('subscribes only to contract events, passes the payload alone, and unsubscribes once', async () => {
    const { createBridge } = await import('./preload');
    const ipc = { invoke: vi.fn(), on: vi.fn(), removeListener: vi.fn() };
    const bridge = createBridge(ipc);
    const received: unknown[] = [];
    for (const event of Object.keys(DESKTOP_EVENTS)) {
      const off = bridge.on(event, payload => received.push(payload));
      const forward = ipc.on.mock.calls.at(-1)![1] as (event: unknown, payload: unknown) => void;
      forward({ sender: 'ipc-event-object', ports: [] }, { state: 'running' });
      off();
      off();
      expect(ipc.removeListener).toHaveBeenLastCalledWith(event, forward);
    }
    expect(received).toEqual(Object.keys(DESKTOP_EVENTS).map(() => ({ state: 'running' })));
    expect(ipc.removeListener).toHaveBeenCalledTimes(Object.keys(DESKTOP_EVENTS).length);
    expect(ipc.on.mock.calls.map(call => call[0]).sort()).toEqual(Object.keys(DESKTOP_EVENTS).sort());

    ipc.on.mockClear();
    for (const event of ['capabilities', 'folders.pick', 'ipc-message', '__proto__']) {
      expect(typeof bridge.on(event, () => undefined)).toBe('function');
    }
    expect(bridge.on('engine.changed', 'not a function' as never)()).toBeUndefined();
    expect(ipc.on).not.toHaveBeenCalled();
  });
});

describe('quit and smoke (main process)', () => {
  const event = () => ({ preventDefault: vi.fn() });

  it('sizes the renderer heap at module load, with exactly one js-flags switch', async () => {
    await import('./main');
    expect(electron.appendSwitch.mock.calls).toHaveLength(1);
    expect(electron.appendSwitch.mock.calls[0]?.[0]).toBe('js-flags');
    expect(electron.appendSwitch.mock.calls[0]?.[1]).toMatch(/^--max-old-space-size=\d+$/u);
  });

  it('hides every window before the stops start, waits for them, then exits once', async () => {
    const { createStopThenQuitHandler } = await import('./main');
    const log: string[] = [];
    let finishStop = () => undefined as void;
    const stop = vi.fn(() => { log.push('stop'); return new Promise<void>((resolve) => { finishStop = resolve; }); });
    const exit = vi.fn((code: number) => { log.push(`exit ${String(code)}`); });
    const handler = createStopThenQuitHandler({ stop, hideWindows: () => { log.push('hide'); }, app: { exit } });

    const first = event();
    handler(first);
    expect(first.preventDefault).toHaveBeenCalledTimes(1);
    expect(log).toEqual(['hide', 'stop']);
    const second = event();
    handler(second);
    expect(second.preventDefault).toHaveBeenCalledTimes(1);
    expect(stop).toHaveBeenCalledTimes(1);
    expect(exit).not.toHaveBeenCalled();

    finishStop();
    await vi.waitFor(() => expect(exit).toHaveBeenCalledTimes(1));
    expect(log).toEqual(['hide', 'stop', 'exit 0']);
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('still exits when a stop rejects, and runs every section stop through stopSections', async () => {
    const { createStopThenQuitHandler } = await import('./main');
    const stops = [vi.fn(async () => { throw new Error('x'); }), vi.fn(async () => undefined)];
    const loaded = { names: stops.map((_, index) => `s${String(index)}`), sections: new Map(stops.map((stopFn, index) => [`s${String(index)}`, { stop: stopFn }])) } as unknown as LoadedSections;
    const exit = vi.fn();
    createStopThenQuitHandler({ stop: () => stopSections(loaded), hideWindows: vi.fn(), app: { exit } })(event());
    await vi.waitFor(() => expect(exit).toHaveBeenCalledTimes(1));
    expect(exit).toHaveBeenCalledWith(0);
    for (const stopFn of stops) expect(stopFn).toHaveBeenCalledTimes(1);
  });

  it('the renderer smoke reports a WebGL2 context and the mounted editor root', async () => {
    const { rendererChecks } = await import('./main');
    const run = async (webgl2: boolean, children: number): Promise<Record<string, boolean>> => runInNewContext(rendererChecks(null), {
      document: {
        createElement: () => ({ getContext: (kind: string) => (kind === 'webgl2' && webgl2 ? {} : null) }),
        getElementById: (id: string) => (id === 'root' ? { childElementCount: children } : null),
      },
      setTimeout: (fn: () => void) => { fn(); return 0; },
    }) as Promise<Record<string, boolean>>;
    const good = await run(true, 1);
    expect(good.webgl2).toBe(true);
    expect(good['editor-root-mounted']).toBe(true);
    const bad = await run(false, 0);
    expect(bad.webgl2).toBe(false);
    expect(bad['editor-root-mounted']).toBe(false);
  });
});

describe('section sources', () => {
  it('every non-window contract section, accounts included, has its sections/<name>.ts for the build to bundle', () => {
    expect(DESKTOP_SECTIONS).toContain('accounts');
    const missing = DESKTOP_SECTIONS.filter(name => name !== 'window' && !existsSync(nodePath.join(__dirname, 'sections', `${name}.ts`)));
    expect(missing).toEqual([]);
  });

  it('the accounts section handles exactly the accounts channels and owns accounts.changed', () => {
    const section = createAccountsSection({ emit: () => undefined, userDataPath: '/data', isSmoke: false } as never, {
      accounts: { list: () => Promise.resolve({ clis: [] }), one: id => Promise.resolve({ id, installed: false, signedIn: 'unknown' }), signIn: () => Promise.resolve(), stop: () => Promise.resolve() },
      onAppFocus: () => () => undefined,
      now: () => 0,
    });
    const accountsChannels = Object.entries(DESKTOP_CHANNELS).filter(([, spec]) => spec.section === 'accounts').map(([name]) => name).sort();
    expect(accountsChannels).toEqual(['accounts.list', 'accounts.refresh', 'accounts.signIn']);
    expect(Object.keys(section.handlers).sort()).toEqual(accountsChannels);
    expect(DESKTOP_EVENTS['accounts.changed'].section).toBe('accounts');
  });
});
