// The desktop shell's security policy, as pure functions over injected Electron objects so the tests
// can drive every branch without a real Electron. main.ts wires these to the real app, session and
// window; nothing here reads a global.
//
// What this file holds:
// - the window's webPreferences (sandboxed, isolated, no Node, no spellcheck download);
// - permission request/check handlers and the device handler (allow three permissions, main frame,
//   app origin only), and the one shape of file check Electron sends for the app's own page;
// - the answer to a pick of a folder Chromium blocks by itself (the Desktop, the home folder, ~/Library);
// - navigation, redirect, frame-navigation and window-open guards, and webview denial;
// - `will-download` saving into Downloads under a unique, sanitised name;
// - the `gimpshop://` protocol handler: realpath containment in the web folder, MIME types, and the
//   `_headers` `/*` block applied to every response. A web folder without `_headers` refuses to start.

import { constants as fsConstants } from 'node:fs';
import * as nodeFs from 'node:fs/promises';
import * as nodePath from 'node:path';

import { DESKTOP_APP_ORIGIN } from '../../src/lib/platform/host/desktopBridgeContract';
import { APP_SHORT_NAME } from './brand';

export const APP_SCHEME = 'gimpshop';
export const APP_HOST = 'app';
export const APP_ENTRY_URL = `${DESKTOP_APP_ORIGIN}/index.html`;

// --- webPreferences --------------------------------------------------------------------------

export interface AppWebPreferences {
  readonly preload: string;
  readonly contextIsolation: true;
  readonly sandbox: true;
  readonly webSecurity: true;
  readonly safeDialogs: true;
  readonly nodeIntegration: false;
  readonly nodeIntegrationInWorker: false;
  readonly nodeIntegrationInSubFrames: false;
  readonly webviewTag: false;
  readonly allowRunningInsecureContent: false;
  readonly experimentalFeatures: false;
  readonly navigateOnDragDrop: false;
  readonly spellcheck: false;
  readonly backgroundThrottling: false;
  readonly devTools: boolean;
}

/** Spellcheck is off: its dictionaries download from a third-party CDN, a new outbound request. */
export function createWebPreferences(options: { readonly preload: string; readonly devTools: boolean }): AppWebPreferences {
  return Object.freeze({
    preload: options.preload,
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
    // A run renews a 12 s lease from page timers, so a hidden window must not slow them.
    backgroundThrottling: false,
    devTools: options.devTools,
  });
}

// --- Origins ---------------------------------------------------------------------------------

/** True only for `gimpshop://app/...` with no credentials and no port. */
export function isAppUrl(url: unknown): boolean {
  if (typeof url !== 'string') return false;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  // Node reports `null` as the origin of a non-special scheme, so compare the parts.
  return parsed.protocol === `${APP_SCHEME}:` && parsed.hostname === APP_HOST && parsed.port === ''
    && parsed.username === '' && parsed.password === '';
}

/** A frame-like object: Electron's WebFrameMain carries these. */
export interface FrameLike {
  readonly url: string;
  readonly parent: unknown;
}

// --- Permissions -----------------------------------------------------------------------------

/** The only permissions the app may hold. Everything else, including every device, is denied. */
export const ALLOWED_PERMISSIONS: ReadonlySet<string> = new Set(['notifications', 'fileSystem', 'clipboard-sanitized-write']);

export interface PermissionDetails {
  readonly isMainFrame?: boolean;
  readonly requestingUrl?: string;
  readonly embeddingOrigin?: string;
}

/**
 * The one permission decision: an allowed permission, asked by the main frame of the app's own
 * contents, at the app origin. `isAppContents` says whether the asking webContents is the app window.
 */
export function decidePermission(
  isAppContents: boolean,
  permission: string,
  details: PermissionDetails | undefined,
): boolean {
  if (!isAppContents || !ALLOWED_PERMISSIONS.has(permission)) return false;
  if (details?.isMainFrame !== true) return false;
  return isAppUrl(details.requestingUrl);
}

/** The details of a permission check. A file check also says what is read or written. */
export interface PermissionCheckDetails extends PermissionDetails {
  readonly fileAccessType?: string;
}

/** The origin real Electron gives a check, with the slash the page's own `location.origin` lacks. */
export const APP_CHECK_ORIGIN = `${DESKTOP_APP_ORIGIN}/`;

/**
 * True for exactly the file check Electron 45.7.0 sends for a page at the app address, as recorded from
 * a running app: no contents, `gimpshop://app/`, `isMainFrame: false` and no page address. Every read of
 * a dropped, chosen or remembered file asks it, and so does every write.
 *
 * Electron does not say which window or frame asks, so this shape alone is not proof of the app window.
 * The caller must also hold `isAppPageAlone`. Any other shape is refused, so an Electron update that
 * changes the values fails closed, and the smoke's `dropped-file-readable` check goes red.
 *
 * This rule cannot stop a frame of another address: Chromium lets such a frame read a file dropped on it
 * without asking here at all (it may not write). Frames are stopped earlier, twice: by the navigation
 * guard below and by the page's own headers (`default-src 'self'`, `frame-ancestors 'none'`). Keep both.
 */
export function isAppFileCheck(contents: unknown, permission: string, requestingOrigin: string, details: PermissionCheckDetails | undefined): boolean {
  return permission === 'fileSystem' && contents === null && requestingOrigin === APP_CHECK_ORIGIN
    && details?.isMainFrame === false && details.requestingUrl === undefined && details.embeddingOrigin === undefined
    && (details.fileAccessType === 'readable' || details.fileAccessType === 'writable');
}

/** The part of Electron's WebContents that `isAppPageAlone` reads. */
export interface PageContents {
  isDestroyed(): boolean;
  readonly session: unknown;
  /** The page that is loaded, not one still being fetched. Electron throws here once the page has crashed. */
  readonly mainFrame: { readonly url: string };
}

/**
 * True while the app window shows the app and no other page shares its session. A file check names no
 * window, so the shell looks for itself: with a second page there (a window, a webview, a hidden
 * helper), nobody could tell whose check it is, and all are refused. A helper page therefore needs a
 * session of its own. Developer tools are the one exception; they run no page of ours.
 */
export function isAppPageAlone(app: PageContents | null, all: readonly PageContents[]): boolean {
  try {
    if (app === null || app.isDestroyed() || !isAppUrl(app.mainFrame.url)) return false;
    return all.every(other => other === app || other.isDestroyed() || other.session !== app.session
      || other.mainFrame.url.startsWith('devtools://'));
  } catch {
    return false;
  }
}

export interface PermissionSession<C> {
  setPermissionRequestHandler(handler: (contents: C, permission: string, callback: (granted: boolean) => void, details: PermissionDetails) => void): void;
  setPermissionCheckHandler(handler: (contents: C | null, permission: string, requestingOrigin: string, details: PermissionCheckDetails) => boolean): void;
  setDevicePermissionHandler(handler: (details: unknown) => boolean): void;
}

export function applyPermissionPolicy<C>(
  session: PermissionSession<C>,
  isAppContents: (contents: C | null) => boolean,
  appPageIsAlone: () => boolean,
): void {
  session.setPermissionRequestHandler((contents, permission, callback, details) => {
    callback(decidePermission(isAppContents(contents), permission, details));
  });
  // Files are the only permission a check may grant. Copying asks through the request handler as well, and
  // notices go through the shell's own `notify` section, so neither needs a yes here.
  session.setPermissionCheckHandler((contents, permission, requestingOrigin, details) => (
    isAppFileCheck(contents, permission, requestingOrigin, details) && appPageIsAlone()
  ));
  session.setDevicePermissionHandler(() => false);
}

// --- Folders Chromium blocks -----------------------------------------------------------------

/** The part of Electron's `file-system-access-restricted` details the shell reads. */
export interface RestrictedPick<C> {
  readonly origin: string;
  readonly isDirectory: boolean;
  readonly path: string;
  readonly frame: FrameLike | null;
  readonly webContents: C | null;
}

export interface RestrictedPickSession<C> {
  on(event: 'file-system-access-restricted', listener: (event: unknown, details: RestrictedPick<C>, answer: (action: 'allow' | 'deny') => void) => void): unknown;
}

export interface RestrictedPickOptions<C> {
  readonly isAppContents: (contents: C | null) => boolean;
  readonly appPageIsAlone: () => boolean;
  /** The blocked folders a person keeps photos in: the Desktop, Documents and Downloads. */
  readonly photoFolders: () => readonly string[];
  /** Says that the pick was refused. The page only sees a cancelled pick, so nothing else tells the person. */
  readonly tellRefused: (isDirectory: boolean) => void;
}

/**
 * Chromium will not hand a page the home folder, the Desktop, Documents, Downloads or a system folder. It asks the shell
 * through this event, and with no listener the page's pick never settles, so every path here must answer.
 *
 * Only the app window's own page, while it is alone, gets one of `photoFolders`, and only that exact folder. The home
 * folder stays refused, as it is for a linked folder (folderGrants.ts, `refusedRoot`): a handle to it also reaches
 * ~/Library, with this app's keys, and the shell's start-up files.
 */
export function applyRestrictedPickPolicy<C>(session: RestrictedPickSession<C>, options: RestrictedPickOptions<C>): void {
  session.on('file-system-access-restricted', (_event, details, answer) => {
    const { frame } = details;
    const isAppPage = options.isAppContents(details.webContents) && details.origin === APP_CHECK_ORIGIN
      && frame !== null && frame.parent === null && isAppUrl(frame.url);
    if (isAppPage && options.appPageIsAlone() && details.isDirectory
      && options.photoFolders().some(folder => nodePath.resolve(folder) === nodePath.resolve(details.path))) {
      answer('allow');
      return;
    }
    answer('deny');
    if (isAppPage) options.tellRefused(details.isDirectory);
  });
}

/** The words for a refused pick. */
export function refusedPickMessage(isDirectory: boolean): { readonly message: string; readonly detail: string } {
  return isDirectory
    ? { message: `${APP_SHORT_NAME} can’t use this folder`, detail: 'It also holds files that your Mac and other apps rely on. Choose the folder your photos are in.' }
    : { message: `${APP_SHORT_NAME} can’t use this file`, detail: 'It is in a folder that your Mac or other apps rely on. Choose a file somewhere else.' };
}

// --- Navigation and windows ------------------------------------------------------------------

/** Subframes may also hold an inline document (the capability sandbox is a `srcdoc` iframe). */
const SUBFRAME_INLINE_URLS: ReadonlySet<string> = new Set(['about:blank', 'about:srcdoc']);

export function isAllowedNavigation(url: unknown, isMainFrame: boolean): boolean {
  if (isAppUrl(url)) return true;
  return !isMainFrame && typeof url === 'string' && SUBFRAME_INLINE_URLS.has(url);
}

interface PreventableEvent { preventDefault(): void }
interface NavigationDetails { readonly url: string; readonly isMainFrame: boolean }

export interface GuardedContents {
  on(event: 'will-navigate' | 'will-redirect' | 'will-frame-navigate', listener: (event: PreventableEvent & Partial<NavigationDetails>, url?: string) => void): unknown;
  on(event: 'will-attach-webview', listener: (event: PreventableEvent) => void): unknown;
  setWindowOpenHandler(handler: (details: { readonly url: string }) => { action: 'deny' }): void;
}

export interface ContentsGuardOptions {
  /** Called for an `https:` window-open; the app never opens a window of its own. */
  readonly openExternal: (url: string) => void;
  /** Called once per refusal, with the kind only (never the URL), for the smoke's counters. */
  readonly onDenied?: (kind: 'navigate' | 'redirect' | 'frame-navigate' | 'window-open' | 'webview') => void;
}

export function isExternalLink(url: unknown): url is string {
  if (typeof url !== 'string') return false;
  try {
    return new URL(url).protocol === 'https:';
  } catch {
    return false;
  }
}

/** Applies the navigation, window-open and webview guards to one webContents. */
export function applyContentsGuards(contents: GuardedContents, options: ContentsGuardOptions): void {
  const deny = (kind: Parameters<NonNullable<ContentsGuardOptions['onDenied']>>[0], event: PreventableEvent) => {
    event.preventDefault();
    options.onDenied?.(kind);
  };
  // Electron passes (event, url) to will-navigate and will-redirect, and an event carrying
  // `url` and `isMainFrame` to all three; read the event first so a frame flag is never lost.
  contents.on('will-navigate', (event, url) => {
    if (!isAllowedNavigation(event.url ?? url, event.isMainFrame ?? true)) deny('navigate', event);
  });
  contents.on('will-redirect', (event, url) => {
    if (!isAllowedNavigation(event.url ?? url, event.isMainFrame ?? true)) deny('redirect', event);
  });
  contents.on('will-frame-navigate', (event) => {
    if (!isAllowedNavigation(event.url, event.isMainFrame ?? true)) deny('frame-navigate', event);
  });
  contents.on('will-attach-webview', event => deny('webview', event));
  contents.setWindowOpenHandler(({ url }) => {
    if (isExternalLink(url)) options.openExternal(url);
    options.onDenied?.('window-open');
    return { action: 'deny' };
  });
}

// --- Downloads -------------------------------------------------------------------------------

const UNSAFE_FILE_NAME_CHARACTERS = /[/\\:\u0000-\u001f\u007f]/gu;

/** A download's file name, reduced to one safe segment. */
export function sanitizeDownloadName(name: unknown): string {
  const raw = typeof name === 'string' ? name : '';
  const cleaned = raw.replace(UNSAFE_FILE_NAME_CHARACTERS, '_').replace(/^[.\s]+/u, '').replace(/[.\s]+$/u, '');
  // A long name loses the end of its stem, never its ending; half an emoji at the cut goes too.
  const extension = nodePath.extname(cleaned).slice(0, 20);
  const short = cleaned.length <= 200 ? cleaned : cleaned.slice(0, 200 - extension.length).replace(/[\ud800-\udbff]$/u, '') + extension;
  return short === '' ? 'download' : short;
}

/** `name.ext`, then `name (1).ext`, `name (2).ext`, ... until one does not exist. */
export function uniqueDownloadPath(folder: string, name: unknown, exists: (path: string) => boolean): string {
  const safe = sanitizeDownloadName(name);
  const extension = nodePath.extname(safe);
  const stem = extension === '' ? safe : safe.slice(0, -extension.length);
  for (let index = 0; index < 10_000; index += 1) {
    const candidate = nodePath.join(folder, index === 0 ? safe : `${stem} (${index})${extension}`);
    if (!exists(candidate)) return candidate;
  }
  return nodePath.join(folder, `${stem} (${Date.now()})${extension}`);
}

export interface DownloadItemLike {
  getFilename(): string;
  setSavePath(path: string): void;
  once(event: 'done', listener: (event: unknown, state: string) => void): unknown;
}

export interface DownloadSession {
  on(event: 'will-download', listener: (event: unknown, item: DownloadItemLike) => void): unknown;
}

/** Saves that fail this close together are told once. */
export const FAILED_SAVES_TOGETHER_MS = 400;

/**
 * Two saves of one name can start before the first has made its file, so a path is taken until its save ends; without
 * that the second replaced the first. The page never hears how a save ended, so a failed one is told by the shell.
 */
export function applyDownloadPolicy(
  session: DownloadSession,
  downloadsFolder: () => string,
  exists: (path: string) => boolean,
  tellFailed: (names: readonly string[]) => void,
): void {
  const taken = new Set<string>();
  // The disk holds "Photo.jpg" and "photo.jpg" to be one file.
  const key = (path: string) => path.normalize('NFC').toLowerCase();
  let failed: string[] = [];
  session.on('will-download', (_event, item) => {
    const path = uniqueDownloadPath(downloadsFolder(), item.getFilename(), candidate => taken.has(key(candidate)) || exists(candidate));
    taken.add(key(path));
    item.setSavePath(path);
    item.once('done', (_done, state) => {
      taken.delete(key(path));
      if (state !== 'interrupted') return;
      failed.push(nodePath.basename(path));
      if (failed.length > 1) return;
      setTimeout(() => { const names = failed; failed = []; tellFailed(names); }, FAILED_SAVES_TOGETHER_MS);
    });
  });
}

/** The words for saves that did not reach the Downloads folder. */
export function failedSaveMessage(names: readonly string[]): { readonly message: string; readonly detail: string } {
  const more = names.length - 1;
  return {
    message: `“${names[0] ?? ''}”${more > 0 ? ` and ${String(more)} more` : ''} couldn’t be saved`,
    detail: 'Your disk may be full, or the Downloads folder may be locked. Check it, then save again.',
  };
}

// --- The gimpshop:// protocol ----------------------------------------------------------------

export const MIME_TYPES: Readonly<Record<string, string>> = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
});

export function mimeTypeFor(filePath: string): string {
  return MIME_TYPES[nodePath.extname(filePath).toLowerCase()] ?? 'application/octet-stream';
}

/**
 * The header lines of the `/*` block of a Netlify/Cloudflare-style `_headers` file. Throws when the
 * block is missing or empty: the app must never be served without its CSP.
 */
export function parseRootHeaders(text: string): ReadonlyArray<readonly [string, string]> {
  const lines = text.split(/\r?\n/u);
  const start = lines.findIndex(line => line.trim() === '/*');
  if (start < 0) throw new Error('_headers has no /* block');
  const headers: Array<readonly [string, string]> = [];
  for (const line of lines.slice(start + 1)) {
    if (line.trim() === '') break;
    if (!/^\s/u.test(line)) break;
    const colon = line.indexOf(':');
    if (colon <= 0) continue;
    const name = line.slice(0, colon).trim();
    const value = line.slice(colon + 1).trim();
    if (name !== '' && value !== '') headers.push([name, value]);
  }
  if (!headers.some(([name]) => name.toLowerCase() === 'content-security-policy')) {
    throw new Error('_headers /* block has no Content-Security-Policy');
  }
  return headers;
}

export interface ProtocolFs {
  readFile(path: string): Promise<Uint8Array<ArrayBuffer>>;
  readText(path: string): Promise<string>;
  realpath(path: string): Promise<string>;
  isFile(path: string): Promise<boolean>;
}

export const nodeProtocolFs: ProtocolFs = {
  readFile: path => nodeFs.readFile(path),
  readText: path => nodeFs.readFile(path, 'utf8'),
  realpath: path => nodeFs.realpath(path),
  isFile: async (path) => {
    await nodeFs.access(path, fsConstants.R_OK);
    return (await nodeFs.stat(path)).isFile();
  },
};

/**
 * The relative segments a `gimpshop://app/...` URL names, or `null` when it must be refused. The
 * URL parser has already removed `.`/`..` (including `%2e%2e`); each segment is then decoded once
 * and refused if the decoded text could step out (`..`, `.`, a slash, a backslash, NUL, a colon).
 * A double-encoded segment decodes to a literal name such as `%2e%2e`, which stays inside.
 */
export function appPathSegments(requestUrl: string): string[] | null {
  if (!isAppUrl(requestUrl)) return null;
  const pathname = new URL(requestUrl).pathname;
  const rawSegments = pathname.split('/').slice(1);
  if (rawSegments.length === 1 && rawSegments[0] === '') return ['index.html'];
  const segments: string[] = [];
  for (const raw of rawSegments) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(raw);
    } catch {
      return null;
    }
    if (decoded === '' || decoded === '.' || decoded === '..' || /[/\\:\u0000-\u001f\u007f]/u.test(decoded)) return null;
    segments.push(decoded);
  }
  return segments;
}

/** True when `candidate` is `root` itself or inside it, after both are real paths. */
export function isInsideRoot(root: string, candidate: string): boolean {
  return candidate.startsWith(root.endsWith(nodePath.sep) ? root : root + nodePath.sep);
}

export type ProtocolHandler = (request: { readonly url: string; readonly method: string }) => Promise<Response>;

/**
 * Builds the handler for `protocol.handle('gimpshop', ...)`. Reads `_headers` once, up front, and
 * throws if it is missing or has no CSP, so main refuses to start rather than serve an unguarded app.
 */
export async function createAppProtocolHandler(webRoot: string, fs: ProtocolFs = nodeProtocolFs): Promise<ProtocolHandler> {
  const root = await fs.realpath(webRoot);
  const headerText = await fs.readText(nodePath.join(root, '_headers'));
  const headers = parseRootHeaders(headerText);
  const responseHeaders = (contentType: string) => {
    const result = new Headers();
    for (const [name, value] of headers) result.append(name, value);
    result.set('Content-Type', contentType);
    return result;
  };
  const refuse = (status: number) => new Response(null, { status, headers: responseHeaders('text/plain; charset=utf-8') });

  return async (request) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') return refuse(405);
    const segments = appPathSegments(request.url);
    if (segments === null) return refuse(404);
    let resolved: string;
    try {
      resolved = await fs.realpath(nodePath.join(root, ...segments));
      if (!isInsideRoot(root, resolved) || !(await fs.isFile(resolved))) return refuse(404);
    } catch {
      return refuse(404);
    }
    // `_headers` is configuration, not content.
    if (resolved === nodePath.join(root, '_headers')) return refuse(404);
    let body: Uint8Array<ArrayBuffer>;
    try {
      body = await fs.readFile(resolved);
    } catch {
      return refuse(404);
    }
    return new Response(request.method === 'HEAD' ? null : body, {
      status: 200,
      headers: responseHeaders(mimeTypeFor(resolved)),
    });
  };
}
