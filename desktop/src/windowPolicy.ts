// The desktop shell's security policy, as pure functions over injected Electron objects so the tests
// can drive every branch without a real Electron. main.ts wires these to the real app, session and
// window; nothing here reads a global.
//
// What this file holds:
// - the window's webPreferences (sandboxed, isolated, no Node, no spellcheck download);
// - permission request/check handlers and the device handler (allow three permissions, main frame,
//   app origin only);
// - navigation, redirect, frame-navigation and window-open guards, and webview denial;
// - `will-download` saving into Downloads under a unique, sanitised name;
// - the `gimpshop://` protocol handler: realpath containment in the web folder, MIME types, and the
//   `_headers` `/*` block applied to every response. A web folder without `_headers` refuses to start.

import { constants as fsConstants } from 'node:fs';
import * as nodeFs from 'node:fs/promises';
import * as nodePath from 'node:path';

import { DESKTOP_APP_ORIGIN } from '../../src/lib/platform/host/desktopBridgeContract';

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

export interface PermissionSession<C> {
  setPermissionRequestHandler(handler: (contents: C, permission: string, callback: (granted: boolean) => void, details: PermissionDetails) => void): void;
  setPermissionCheckHandler(handler: (contents: C | null, permission: string, requestingOrigin: string, details: PermissionDetails) => boolean): void;
  setDevicePermissionHandler(handler: (details: unknown) => boolean): void;
}

export function applyPermissionPolicy<C>(session: PermissionSession<C>, isAppContents: (contents: C | null) => boolean): void {
  session.setPermissionRequestHandler((contents, permission, callback, details) => {
    callback(decidePermission(isAppContents(contents), permission, details));
  });
  session.setPermissionCheckHandler((contents, permission, requestingOrigin, details) => (
    // A check carries the origin separately; both it and the requesting URL must be the app.
    requestingOrigin === DESKTOP_APP_ORIGIN && decidePermission(isAppContents(contents), permission, details)
  ));
  session.setDevicePermissionHandler(() => false);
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
  const cleaned = raw.replace(UNSAFE_FILE_NAME_CHARACTERS, '_').replace(/^[.\s]+/u, '').replace(/[.\s]+$/u, '').slice(0, 200);
  return cleaned === '' ? 'download' : cleaned;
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
}

export interface DownloadSession {
  on(event: 'will-download', listener: (event: unknown, item: DownloadItemLike) => void): unknown;
}

export function applyDownloadPolicy(session: DownloadSession, downloadsFolder: () => string, exists: (path: string) => boolean): void {
  session.on('will-download', (_event, item) => {
    item.setSavePath(uniqueDownloadPath(downloadsFolder(), item.getFilename(), exists));
  });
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
