// The IPC router: the only door from the renderer into main. Every call is checked in this order:
// 1. the sender is the main frame of the app window, at `gimpshop://app`;
// 2. the channel is a contract channel;
// 3. the payload is within the size caps, built only of plain data;
// 4. the payload passes the contract's `parseRequest`;
// 5. the channel's section is loaded (else `unavailable`).
// A handler's result is checked with `parseResponse` before it leaves. Every failure crosses as
// `{ ok: false, code }` and nothing else: no message, stack, path or payload text.
//
// Sections live in `./sections/<name>.js`, one esbuild entry each, required only when the file
// exists, so lanes add a section without sharing a file. `window` is built in.

import * as nodePath from 'node:path';

import {
  DESKTOP_BRIDGE_VERSION,
  DESKTOP_CHANNELS,
  DESKTOP_ERROR_CODES,
  DESKTOP_MAX_TRANSFER_BYTES,
  DESKTOP_REQUEST_ROOM,
  DESKTOP_SECTIONS,
  isDesktopChannel,
  parseEvent,
  parseRequest,
  parseResponse,
  type DesktopChannel,
  type DesktopError,
  type DesktopErrorCode,
  type DesktopEvent,
  type DesktopEditing,
  type DesktopEventTable,
  type DesktopMenuRequest,
  type DesktopRequest,
  type DesktopSection as DesktopSectionName,
} from '../../src/lib/platform/host/desktopBridgeContract';
import { isAppUrl, type FrameLike } from './windowPolicy';

/** What a section may use from main. */
export interface SectionContext {
  /** The app window, once created. */
  getWindow(): AppWindowLike | null;
  /** Sends an allowlisted, contract-valid event to the app window; anything else is dropped. */
  emit<E extends DesktopEvent>(event: E, payload: DesktopEventTable[E]): void;
  readonly userDataPath: string;
  readonly isPackaged: boolean;
  readonly isSmoke: boolean;
}

export type SectionHandler<C extends DesktopChannel> = (request: DesktopRequest<C>) => unknown;

export interface DesktopSection {
  /** One handler per channel of this section. A missing handler answers `unavailable`. */
  readonly handlers: { readonly [C in DesktopChannel]?: SectionHandler<C> };
  /** Awaited before the window loads, for at most START_TIMEOUT_MS. */
  start?(): Promise<void> | void;
  /** A `#...` fragment to append to the first load, if the section has one. */
  initialHash?(): string | undefined;
  /** Run once on quit. */
  stop?(): Promise<void> | void;
  /** The page was reloaded or crashed: what it had asked for and can no longer give back ends here. */
  pageGone?(): void;
  /** Smoke checks; each name is reported as `section:<section>:<name>`. */
  smoke?(): Promise<Readonly<Record<string, boolean>>> | Readonly<Record<string, boolean>>;
  /** Why the app must outlive its closed window now: a run working (`work`), a watched folder (`watch`), or nothing. */
  keepsAppAlive?(): 'work' | 'watch' | null;
  /** The granted name of one watched folder, for the notice shown when the window hides; never a path. */
  watchedFolderName?(): string | null;
}

/** What `./sections/<name>.js` exports. */
export interface DesktopSectionModule {
  createSection(context: SectionContext): DesktopSection;
}

/** A handler throws this (or any object with a contract `desktopCode`) to answer a coded error. */
export class DesktopSectionError extends Error {
  readonly desktopCode: DesktopErrorCode;
  constructor(code: DesktopErrorCode, readonly until?: number) {
    super(code);
    this.desktopCode = code;
  }
}

/** Sections are separate bundles, so a coded error is recognised by shape, never by class identity. */
function codeOf(error: unknown): DesktopErrorCode {
  if (typeof error === 'object' && error !== null && 'desktopCode' in error) {
    const code = (error as { desktopCode: unknown }).desktopCode;
    if (typeof code === 'string' && (DESKTOP_ERROR_CODES as readonly string[]).includes(code)) return code as DesktopErrorCode;
  }
  return 'failed';
}

// --- Size caps -------------------------------------------------------------------------------

/** Structured (non-binary) payload budget: keys, strings and numbers. Paths are at most 1,024. `DESKTOP_REQUEST_ROOM` names the channels that have more. */
export const MAX_STRUCTURED_PAYLOAD = 64 * 1024;
const MAX_PAYLOAD_DEPTH = 8;

/**
 * Only plain objects (prototype `Object.prototype` or `null`) are walked. Anything else structured
 * clone can carry (Map, Set, Date, RegExp, Error, Blob, class instances) keeps its contents out of
 * `Object.keys`, so the walk could not size it; no contract payload uses one, so it is refused.
 */
function isPlainObject(value: unknown): value is object {
  if (typeof value !== 'object' || value === null) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** True when `key` is one of an array's element indices rather than an extra own property. */
function isArrayIndex(key: string, length: number): boolean {
  const index = Number(key);
  return Number.isInteger(index) && index >= 0 && index < length && String(index) === key;
}

/**
 * Minimum structured cost of every walked value, array slot and object key, so no element type
 * is free: an empty string, an empty array, a hole or a zero-length buffer still costs 8 bytes,
 * and the count of anything the walk visits is bounded by the budget.
 */
const SLOT_COST = 8;

/**
 * Checks a payload against the caps: binary bytes within the 512 MB transfer cap, everything else
 * within `most` (64 KB), at most 8 levels deep (`too-large`), and only plain objects, arrays, primitives and
 * binary buffers (`bad-request`). Null when it fits. Stops walking at the first failure.
 *
 * Costs: every value 8 bytes plus its content (strings 2 bytes per code unit); every object key and
 * every non-index array key 8 bytes plus 2 per code unit; every array slot 8 bytes, charged by
 * `length` before the walk, so sparse holes (which carry no entry) still count.
 */
export function payloadCapFailure(payload: unknown, most = MAX_STRUCTURED_PAYLOAD): 'too-large' | 'bad-request' | null {
  let structured = 0;
  let binary = 0;
  let failure: 'too-large' | 'bad-request' = 'too-large';
  const overBudget = (): boolean => structured > most || binary > DESKTOP_MAX_TRANSFER_BYTES;
  const walk = (value: unknown, depth: number): boolean => {
    if (depth > MAX_PAYLOAD_DEPTH) return false;
    structured += SLOT_COST;
    if (value === null || value === undefined || typeof value === 'boolean' || typeof value === 'number') {
      // The flat value cost above covers it.
    } else if (typeof value === 'string') {
      structured += value.length * 2;
    } else if (ArrayBuffer.isView(value)) {
      binary += value.byteLength;
    } else if (value instanceof ArrayBuffer) {
      binary += value.byteLength;
    } else if (Array.isArray(value)) {
      // Slots are charged by length up front (holes included), then every own key is walked:
      // structured clone carries an array's non-index properties too, sized like object keys.
      structured += value.length * SLOT_COST;
      if (overBudget()) return false;
      const keys = Object.keys(value);
      for (const key of keys) {
        if (!isArrayIndex(key, value.length)) structured += SLOT_COST + key.length * 2;
        if (overBudget()) return false;
        if (!walk((value as unknown as Record<string, unknown>)[key], depth + 1)) return false;
      }
    } else if (isPlainObject(value)) {
      const keys = Object.keys(value);
      for (const key of keys) {
        structured += SLOT_COST + key.length * 2;
        if (overBudget()) return false;
        if (!walk((value as Record<string, unknown>)[key], depth + 1)) return false;
      }
    } else {
      failure = 'bad-request';
      return false;
    }
    return !overBudget();
  };
  return walk(payload, 0) ? null : failure;
}

/** True when a payload fits every cap of `payloadCapFailure`. */
export function isPayloadWithinCaps(payload: unknown): boolean {
  return payloadCapFailure(payload) === null;
}

// --- Sender check ----------------------------------------------------------------------------

export interface AppWindowLike {
  readonly webContents: { readonly mainFrame: { readonly url: string }; send(channel: string, payload: unknown): void; isDestroyed(): boolean };
  isDestroyed(): boolean;
  isMinimized(): boolean;
  restore(): void;
  show(): void;
  focus(): void;
}

export interface InvokeEventLike {
  readonly sender: unknown;
  readonly senderFrame: (FrameLike & object) | null;
}

/** The sender must be the app window's own main frame, showing a `gimpshop://app` page. */
export function isTrustedSender(event: InvokeEventLike, window: AppWindowLike | null): boolean {
  if (window === null || window.isDestroyed()) return false;
  const contents = window.webContents;
  if (event.sender !== contents) return false;
  const frame = event.senderFrame;
  if (frame === null || frame === undefined) return false;
  if (frame !== contents.mainFrame || frame.parent !== null) return false;
  return isAppUrl(frame.url);
}

// --- The router ------------------------------------------------------------------------------

export interface LoadedSections {
  readonly names: readonly DesktopSectionName[];
  readonly sections: ReadonlyMap<DesktopSectionName, DesktopSection>;
}

export interface RouterOptions {
  readonly getWindow: () => AppWindowLike | null;
  readonly sections: LoadedSections;
}

export type Route = (channel: unknown, event: InvokeEventLike, payload: unknown) => Promise<unknown>;

const fail = (code: DesktopErrorCode, until?: unknown): DesktopError => ({ ok: false, code, ...(code === 'plan-used-up' && Number.isSafeInteger(until) ? { until: until as number } : {}) });

export function createRoute(options: RouterOptions): Route {
  return async (channel, event, payload) => {
    if (!isTrustedSender(event, options.getWindow())) return fail('denied');
    if (!isDesktopChannel(channel)) return fail('bad-request');
    const capFailure = payloadCapFailure(payload, DESKTOP_REQUEST_ROOM[channel]);
    if (capFailure !== null) return fail(capFailure);
    const request = parseRequest(channel, payload);
    if (!request.ok) return fail(request.code);
    if (channel === 'capabilities') {
      return { ok: true, value: { version: DESKTOP_BRIDGE_VERSION, sections: [...options.sections.names] } };
    }
    const sectionName = DESKTOP_CHANNELS[channel].section;
    const section = sectionName === null ? undefined : options.sections.sections.get(sectionName);
    const handler = section?.handlers[channel] as SectionHandler<typeof channel> | undefined;
    if (handler === undefined) return fail('unavailable');
    let value: unknown;
    try {
      value = await handler(request.value as never);
    } catch (error) {
      return fail(codeOf(error), (error as { until?: unknown } | null)?.until);
    }
    // Main checks its own reply too, so a section bug never ships an off-contract shape.
    const reply = { ok: true, value };
    return parseResponse(channel, reply).ok ? reply : fail('failed');
  };
}

export interface IpcMainLike {
  handle(channel: string, listener: (event: InvokeEventLike, payload: unknown) => Promise<unknown>): void;
}

/** One `ipcMain.handle` per contract channel; nothing else is registered. */
export function registerChannels(ipcMain: IpcMainLike, route: Route): DesktopChannel[] {
  const channels = Object.keys(DESKTOP_CHANNELS) as DesktopChannel[];
  for (const channel of channels) {
    ipcMain.handle(channel, (event, payload) => route(channel, event, payload));
  }
  return channels;
}

function showsApp(window: AppWindowLike): boolean {
  try {
    return isAppUrl(window.webContents.mainFrame.url);
  } catch {
    // Electron throws for the frame of a crashed page.
    return false;
  }
}

/** Sends an event only if it is a contract event whose payload parses, and only to a page of the app. */
export function createEmitter(getWindow: () => AppWindowLike | null): SectionContext['emit'] {
  return (event, payload) => {
    const parsed = parseEvent(event, payload);
    const window = getWindow();
    if (parsed === undefined || window === null || window.isDestroyed() || window.webContents.isDestroyed() || !showsApp(window)) return;
    window.webContents.send(event, parsed);
  };
}

// --- Sections --------------------------------------------------------------------------------

export interface WindowSectionDeps {
  readonly getWindow: () => AppWindowLike | null;
  /** `app.focus({ steal: true })`: macOS ignores a plain focus from a background app. */
  readonly focusApp: () => void;
  /** The system menu bar (appMenu.ts): one menu's rows, and what its own editing rows act on. `show` is false when it has no room. */
  readonly menu?: { show(request: DesktopMenuRequest): boolean; setEditing(editing: DesktopEditing): void };
}

/** Built in: brings the app window forward (restore, show, focus, then steal app focus), and fills the system menu bar. */
export function createWindowSection(deps: WindowSectionDeps): DesktopSection {
  const { menu } = deps;
  return {
    handlers: {
      ...(menu ? {
        'window.menu': (request: DesktopMenuRequest) => {
          if (!menu.show(request)) throw new DesktopSectionError('too-large');
          return null;
        },
        'window.editing': (request: DesktopEditing) => { menu.setEditing(request); return null; },
      } : {}),
      'window.focus': () => {
        const window = deps.getWindow();
        if (window === null || window.isDestroyed()) throw new DesktopSectionError('unavailable');
        if (window.isMinimized()) window.restore();
        window.show();
        window.focus();
        deps.focusApp();
        return null;
      },
    },
  };
}

export interface SectionLoaderDeps {
  readonly sectionsDir: string;
  readonly exists: (path: string) => boolean;
  readonly load: (path: string) => unknown;
  readonly context: SectionContext;
  readonly windowSection: DesktopSection;
  /** Told the section name only, never an error text. */
  readonly onLoadFailed?: (name: DesktopSectionName) => void;
}

function isSectionModule(value: unknown): value is DesktopSectionModule {
  return typeof value === 'object' && value !== null && typeof (value as { createSection?: unknown }).createSection === 'function';
}

/**
 * `window` plus every other contract section whose `./sections/<name>.js` exists and loads. A
 * missing or broken file leaves the section out: its channels answer `unavailable` and
 * `capabilities` does not list it.
 */
export function loadSections(deps: SectionLoaderDeps): LoadedSections {
  const sections = new Map<DesktopSectionName, DesktopSection>([['window', deps.windowSection]]);
  for (const name of DESKTOP_SECTIONS) {
    if (name === 'window') continue;
    const file = nodePath.join(deps.sectionsDir, `${name}.js`);
    if (!deps.exists(file)) continue;
    try {
      const module = deps.load(file);
      if (!isSectionModule(module)) throw new Error('not a section');
      const section = module.createSection(deps.context);
      if (typeof section !== 'object' || section === null || typeof section.handlers !== 'object') throw new Error('not a section');
      sections.set(name, section);
    } catch {
      deps.onLoadFailed?.(name);
    }
  }
  return { names: DESKTOP_SECTIONS.filter(name => sections.has(name)), sections };
}

export const START_TIMEOUT_MS = 20_000;

/** Awaits each section's `start` in contract order, at most `timeoutMs` each; returns names that failed. */
export async function startSections(loaded: LoadedSections, timeoutMs = START_TIMEOUT_MS): Promise<DesktopSectionName[]> {
  const failed: DesktopSectionName[] = [];
  for (const name of loaded.names) {
    const section = loaded.sections.get(name);
    if (section?.start === undefined) continue;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<'timeout'>((resolve) => { timer = setTimeout(() => resolve('timeout'), timeoutMs); });
    try {
      const outcome = await Promise.race([Promise.resolve(section.start()).then(() => 'ok' as const), timeout]);
      if (outcome !== 'ok') failed.push(name);
    } catch {
      failed.push(name);
    } finally {
      clearTimeout(timer);
    }
  }
  return failed;
}

/** The first `#...` fragment any section offers for the first load, or ''. */
export function initialHash(loaded: LoadedSections): string {
  for (const name of loaded.names) {
    try {
      const hash = loaded.sections.get(name)?.initialHash?.();
      if (typeof hash === 'string' && /^#[\w=&.~-]{1,1024}$/u.test(hash)) return hash;
    } catch {
      // A section that cannot offer a hash offers none.
    }
  }
  return '';
}

/** Runs every section's `stop`, all of them, even if one fails. */
export async function stopSections(loaded: LoadedSections): Promise<void> {
  await Promise.allSettled(loaded.names.map(async name => loaded.sections.get(name)?.stop?.()));
}

/** Every section's smoke checks, flattened to `section:<name>:<check>`. A throw is one failed check. */
export async function smokeSections(loaded: LoadedSections): Promise<Record<string, boolean>> {
  const checks: Record<string, boolean> = {};
  for (const name of loaded.names) {
    const section = loaded.sections.get(name);
    if (section?.smoke === undefined) continue;
    try {
      const result = await section.smoke();
      for (const [check, ok] of Object.entries(result)) checks[`section:${name}:${check}`] = ok === true;
    } catch {
      checks[`section:${name}`] = false;
    }
  }
  return checks;
}
