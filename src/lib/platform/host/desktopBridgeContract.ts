// The desktop bridge contract: the one trust boundary between the editor and a desktop shell.
//
// This file imports nothing, so the desktop main process and preload compile it as is. Main runs
// `parseRequest` on every renderer payload before acting; the renderer runs `parseResponse` on every
// reply before using it. Both reject anything that is not exactly the documented shape: extra keys,
// wrong types, unsafe paths, non-hex ids, NaN, negative or fractional counts, and over-cap sizes.
// Errors cross the boundary as `{ ok: false, code }` and never carry a stack, path or payload text.
// No automation, agent or MCP tool may call `folders` or `engine.start/stop` (docs/adr/0255-draft-adr-one-platform-seam-for-a-desktop-shell.md).
// `image` takes bytes only, never a path: the shell decodes them in its own private temp folder.

export const DESKTOP_APP_ORIGIN = 'gimpshop://app' as const;
export const DESKTOP_BRIDGE_GLOBAL = 'gimpshopDesktop' as const;
export const DESKTOP_BRIDGE_VERSION = 1 as const;
export const DESKTOP_SECTIONS = Object.freeze(['window', 'folders', 'engine', 'awake', 'image'] as const);
export type DesktopSection = (typeof DESKTOP_SECTIONS)[number];

/** Largest single read or write that crosses the bridge. */
export const DESKTOP_MAX_TRANSFER_BYTES = 512 * 1024 * 1024;
/** Longest relative path, in UTF-16 code units. */
export const DESKTOP_MAX_PATH_LENGTH = 1024;
/** Deepest folder walk `folders.entries` may ask for. */
export const DESKTOP_MAX_DEPTH = 6;
/** Most entries one `folders.entries` reply may carry. */
export const DESKTOP_MAX_FILES = 5000;
/** Longest folder display name. */
export const DESKTOP_MAX_NAME_LENGTH = 255;
/** Most grants one `folders.grants` reply may carry. */
export const DESKTOP_MAX_GRANTS = 256;
/** Most changed paths one `folders.changed` event may carry. */
export const DESKTOP_MAX_CHANGED_PATHS = 1000;
/** Widest or tallest picture `image.decodeHeic` may answer (HEIF's own grid limit is far below this). */
export const DESKTOP_MAX_IMAGE_EDGE = 65_535;
/** Longest engine pairing token. */
export const DESKTOP_MAX_TOKEN_LENGTH = 512;

export const DESKTOP_ERROR_CODES = Object.freeze([
  'bad-request', 'bad-reply', 'unavailable', 'cancelled', 'denied', 'not-found', 'exists',
  'too-large', 'not-configured', 'port-busy', 'failed',
  // A grant whose folder was moved, deleted or replaced: offer "pick the folder again".
  'gone',
] as const);
export type DesktopErrorCode = (typeof DESKTOP_ERROR_CODES)[number];
export interface DesktopError { readonly ok: false; readonly code: DesktopErrorCode }
export type DesktopReply<T> = { readonly ok: true; readonly value: T } | DesktopError;

export const DESKTOP_ENGINE_STATES = Object.freeze([
  'not-configured', 'stopped', 'starting', 'running', 'draining', 'port-busy', 'failed',
] as const);
export type DesktopEngineState = (typeof DESKTOP_ENGINE_STATES)[number];

export interface DesktopCapabilities { readonly version: typeof DESKTOP_BRIDGE_VERSION; readonly sections: readonly DesktopSection[] }
export interface DesktopFolderGrant { readonly id: string; readonly name: string }
export interface DesktopFolderEntry { readonly path: string; readonly kind: 'file' | 'folder'; readonly size: number; readonly modified: number }
export interface DesktopEngineStatus { readonly state: DesktopEngineState }

/** What the preload exposes as `globalThis[DESKTOP_BRIDGE_GLOBAL]`, frozen. */
export interface DesktopBridge {
  readonly version: typeof DESKTOP_BRIDGE_VERSION;
  invoke(channel: string, request: unknown): Promise<unknown>;
  /** Subscribes to an allowlisted event; returns the unsubscribe. */
  on(event: string, listener: (payload: unknown) => void): () => void;
}

// --- Primitive checks -------------------------------------------------------------------------

type Rec = Readonly<Record<string, unknown>>;

// eslint-disable-next-line no-restricted-syntax -- this file must import nothing (desktop main and preload compile it alone), and it is stricter than the shared tier: only Object.prototype or null prototypes, never arrays.
function isRecord(value: unknown): value is Rec {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value) as unknown;
  return proto === Object.prototype || proto === null;
}

/** A plain object with exactly the required keys plus any of the optional ones, nothing else. */
function hasExactKeys(value: unknown, required: readonly string[], optional: readonly string[] = []): value is Rec {
  if (!isRecord(value)) return false;
  const keys = Object.keys(value);
  if (Object.getOwnPropertySymbols(value).length > 0) return false;
  for (const key of required) if (!Object.prototype.hasOwnProperty.call(value, key)) return false;
  return keys.every(key => required.includes(key) || optional.includes(key));
}

function isCount(value: unknown, max: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max;
}

function isPositiveCount(value: unknown, max: number): value is number {
  return isCount(value, max) && value >= 1;
}

function isTime(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function isBytes(value: unknown): value is Uint8Array {
  return value instanceof Uint8Array && value.byteLength <= DESKTOP_MAX_TRANSFER_BYTES;
}

function isName(value: unknown): value is string {
  return typeof value === 'string' && value.length >= 1 && value.length <= DESKTOP_MAX_NAME_LENGTH
    && !value.includes('\0') && !value.includes('/') && !value.includes('\\');
}

function isOneOf<T extends string>(values: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && (values as readonly string[]).includes(value);
}

// Anything a Windows or POSIX resolver could read as leaving the grant: a colon (drive letters,
// drive-relative `C:x`, NTFS streams `a:x`), a backslash, NUL or another control character.
const UNSAFE_PATH_CHARACTER = /[:\\\u0000-\u001f\u007f]/u;
// Windows device names (with any extension) and a trailing dot or space, which Windows strips, so
// `a.jpg.` or `a.jpg ` would name a different file than the one checked.
const UNSAFE_SEGMENT = /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)|[. ]$/iu;

/**
 * A relative POSIX path inside a granted folder: 1 to 1,024 characters, no leading slash (so no
 * absolute or UNC path), no colon, backslash, NUL or control character, no empty segment, no
 * segment ending in a dot or space (which covers `.` and `..`), and no Windows device name.
 */
export function isSafeRelativePath(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  if (value.length === 0 || value.length > DESKTOP_MAX_PATH_LENGTH) return false;
  if (UNSAFE_PATH_CHARACTER.test(value) || value.startsWith('/')) return false;
  return value.split('/').every(segment => segment !== '' && !UNSAFE_SEGMENT.test(segment));
}

/** Grant and hold ids are 32 lowercase hex characters minted by main. */
export function isGrantId(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{32}$/u.test(value);
}

function isGrant(value: unknown): value is DesktopFolderGrant {
  return hasExactKeys(value, ['id', 'name']) && isGrantId(value.id) && isName(value.name);
}

function isEntry(value: unknown): value is DesktopFolderEntry {
  return hasExactKeys(value, ['path', 'kind', 'size', 'modified'])
    && isSafeRelativePath(value.path)
    && (value.kind === 'file' || value.kind === 'folder')
    && isCount(value.size, Number.MAX_SAFE_INTEGER)
    && isTime(value.modified);
}

function isEngineStatus(value: unknown): value is DesktopEngineStatus {
  return hasExactKeys(value, ['state']) && isOneOf(DESKTOP_ENGINE_STATES, value.state);
}

function arrayOf<T>(value: unknown, max: number, item: (entry: unknown) => entry is T): value is readonly T[] {
  return Array.isArray(value) && value.length <= max && value.every(entry => item(entry));
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

/** A PNG whose IHDR (the first chunk, as the format requires) states exactly `width` by `height`. */
function isPngOfSize(bytes: Uint8Array, width: number, height: number): boolean {
  if (bytes.byteLength < 33 || !PNG_SIGNATURE.every((byte, at) => bytes[at] === byte)) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(8) !== 13 || String.fromCharCode(bytes[12]!, bytes[13]!, bytes[14]!, bytes[15]!) !== 'IHDR') return false;
  return view.getUint32(16) === width && view.getUint32(20) === height;
}

// --- Request and response parsers ------------------------------------------------------------

type Parse<T> = (input: unknown) => T | undefined;

const empty: Parse<Readonly<Record<string, never>>> = input => (hasExactKeys(input, []) ? {} : undefined);
const nothing: Parse<null> = input => (input === null ? null : undefined);
const grantOnly: Parse<{ readonly grantId: string }> = input => (
  hasExactKeys(input, ['grantId']) && isGrantId(input.grantId) ? { grantId: input.grantId } : undefined
);
const engineStatus: Parse<DesktopEngineStatus> = input => (isEngineStatus(input) ? { state: input.state } : undefined);

/**
 * Every channel the bridge carries, with its section and its request/response parsers. A channel
 * belongs to a section; `capabilities` belongs to the bridge itself and is always present.
 */
export const DESKTOP_CHANNELS = Object.freeze({
  capabilities: {
    section: null,
    request: empty,
    response: (input: unknown): DesktopCapabilities | undefined => {
      if (!hasExactKeys(input, ['version', 'sections']) || input.version !== DESKTOP_BRIDGE_VERSION) return undefined;
      const sections = input.sections;
      if (!arrayOf(sections, DESKTOP_SECTIONS.length, (entry): entry is DesktopSection => isOneOf(DESKTOP_SECTIONS, entry))) return undefined;
      if (new Set(sections).size !== sections.length) return undefined;
      return { version: DESKTOP_BRIDGE_VERSION, sections: [...sections] };
    },
  },
  'window.focus': { section: 'window', request: empty, response: nothing },
  'folders.pick': {
    section: 'folders',
    request: empty,
    response: (input: unknown): DesktopFolderGrant | undefined => (isGrant(input) ? { id: input.id, name: input.name } : undefined),
  },
  'folders.grants': {
    section: 'folders',
    request: empty,
    response: (input: unknown): readonly DesktopFolderGrant[] | undefined => (
      arrayOf(input, DESKTOP_MAX_GRANTS, isGrant) ? input.map(grant => ({ id: grant.id, name: grant.name })) : undefined
    ),
  },
  'folders.entries': {
    section: 'folders',
    request: (input: unknown): { readonly grantId: string; readonly maxDepth: number; readonly maxFiles: number } | undefined => (
      hasExactKeys(input, ['grantId', 'maxDepth', 'maxFiles']) && isGrantId(input.grantId)
        && isCount(input.maxDepth, DESKTOP_MAX_DEPTH) && isPositiveCount(input.maxFiles, DESKTOP_MAX_FILES)
        ? { grantId: input.grantId, maxDepth: input.maxDepth, maxFiles: input.maxFiles }
        : undefined
    ),
    response: (input: unknown): readonly DesktopFolderEntry[] | undefined => (
      arrayOf(input, DESKTOP_MAX_FILES, isEntry)
        ? input.map(entry => ({ path: entry.path, kind: entry.kind, size: entry.size, modified: entry.modified }))
        : undefined
    ),
  },
  'folders.read': {
    section: 'folders',
    request: (input: unknown): { readonly grantId: string; readonly path: string } | undefined => (
      hasExactKeys(input, ['grantId', 'path']) && isGrantId(input.grantId) && isSafeRelativePath(input.path)
        ? { grantId: input.grantId, path: input.path }
        : undefined
    ),
    response: (input: unknown): Uint8Array | undefined => (isBytes(input) ? input : undefined),
  },
  'folders.write': {
    section: 'folders',
    // Exclusive by default (`exists` when the name is taken). `replace: true` (only the literal `true`)
    // publishes atomically over an existing file, so an export re-run can overwrite its own output.
    request: (input: unknown): { readonly grantId: string; readonly path: string; readonly bytes: Uint8Array; readonly replace?: true } | undefined => {
      if (!hasExactKeys(input, ['grantId', 'path', 'bytes'], ['replace'])) return undefined;
      if (!isGrantId(input.grantId) || !isSafeRelativePath(input.path) || !isBytes(input.bytes)) return undefined;
      if (!Object.prototype.hasOwnProperty.call(input, 'replace')) return { grantId: input.grantId, path: input.path, bytes: input.bytes };
      return input.replace === true ? { grantId: input.grantId, path: input.path, bytes: input.bytes, replace: true } : undefined;
    },
    response: nothing,
  },
  'folders.reveal': {
    section: 'folders',
    // Without `path`, the granted folder itself is revealed.
    request: (input: unknown): { readonly grantId: string; readonly path?: string } | undefined => {
      if (!hasExactKeys(input, ['grantId'], ['path']) || !isGrantId(input.grantId)) return undefined;
      if (!Object.prototype.hasOwnProperty.call(input, 'path')) return { grantId: input.grantId };
      return isSafeRelativePath(input.path) ? { grantId: input.grantId, path: input.path } : undefined;
    },
    response: nothing,
  },
  'folders.watch': { section: 'folders', request: grantOnly, response: nothing },
  'folders.unwatch': { section: 'folders', request: grantOnly, response: nothing },
  'folders.forget': { section: 'folders', request: grantOnly, response: nothing },
  'engine.status': { section: 'engine', request: empty, response: engineStatus },
  'engine.start': { section: 'engine', request: empty, response: engineStatus },
  'engine.stop': { section: 'engine', request: empty, response: engineStatus },
  'engine.pairing': {
    section: 'engine',
    request: empty,
    response: (input: unknown): { readonly token: string } | undefined => (
      hasExactKeys(input, ['token']) && typeof input.token === 'string'
        && input.token.length <= DESKTOP_MAX_TOKEN_LENGTH && /^[A-Za-z0-9_-]+$/u.test(input.token)
        ? { token: input.token }
        : undefined
    ),
  },
  'awake.hold': {
    section: 'awake',
    request: empty,
    response: (input: unknown): { readonly id: string } | undefined => (
      hasExactKeys(input, ['id']) && isGrantId(input.id) ? { id: input.id } : undefined
    ),
  },
  'awake.release': {
    section: 'awake',
    request: (input: unknown): { readonly id: string } | undefined => (
      hasExactKeys(input, ['id']) && isGrantId(input.id) ? { id: input.id } : undefined
    ),
    response: nothing,
  },
  'image.decodeHeic': {
    section: 'image',
    request: (input: unknown): { readonly bytes: Uint8Array } | undefined => (
      hasExactKeys(input, ['bytes']) && isBytes(input.bytes) && input.bytes.byteLength > 0 ? { bytes: input.bytes } : undefined
    ),
    // An sRGB PNG with the orientation already applied; its IHDR must agree with the stated size.
    response: (input: unknown): { readonly png: Uint8Array; readonly width: number; readonly height: number } | undefined => (
      hasExactKeys(input, ['png', 'width', 'height']) && isBytes(input.png)
        && isPositiveCount(input.width, DESKTOP_MAX_IMAGE_EDGE) && isPositiveCount(input.height, DESKTOP_MAX_IMAGE_EDGE)
        && isPngOfSize(input.png, input.width, input.height)
        ? { png: input.png, width: input.width, height: input.height }
        : undefined
    ),
  },
} as const);

export type DesktopChannelTable = typeof DESKTOP_CHANNELS;
export type DesktopChannel = keyof DesktopChannelTable;
export type DesktopRequest<C extends DesktopChannel> = Exclude<ReturnType<DesktopChannelTable[C]['request']>, undefined>;
export type DesktopResponse<C extends DesktopChannel> = Exclude<ReturnType<DesktopChannelTable[C]['response']>, undefined>;

export function isDesktopChannel(value: unknown): value is DesktopChannel {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(DESKTOP_CHANNELS, value);
}

/** Main's gate: a renderer payload becomes a typed request, or `bad-request`. */
export function parseRequest<C extends DesktopChannel>(channel: C, input: unknown): DesktopReply<DesktopRequest<C>> {
  if (!isDesktopChannel(channel)) return { ok: false, code: 'bad-request' };
  try {
    const parsed = (DESKTOP_CHANNELS[channel].request as Parse<DesktopRequest<C>>)(input);
    return parsed === undefined ? { ok: false, code: 'bad-request' } : { ok: true, value: parsed };
  } catch {
    return { ok: false, code: 'bad-request' };
  }
}

/** The renderer's gate: a bridge reply becomes a typed reply, a known error, or `bad-reply`. */
export function parseResponse<C extends DesktopChannel>(channel: C, input: unknown): DesktopReply<DesktopResponse<C>> {
  if (!isDesktopChannel(channel)) return { ok: false, code: 'bad-reply' };
  try {
    if (hasExactKeys(input, ['ok', 'code']) && input.ok === false) {
      return isOneOf(DESKTOP_ERROR_CODES, input.code) ? { ok: false, code: input.code } : { ok: false, code: 'bad-reply' };
    }
    if (!hasExactKeys(input, ['ok', 'value']) || input.ok !== true) return { ok: false, code: 'bad-reply' };
    const parsed = (DESKTOP_CHANNELS[channel].response as Parse<DesktopResponse<C>>)(input.value);
    return parsed === undefined ? { ok: false, code: 'bad-reply' } : { ok: true, value: parsed };
  } catch {
    return { ok: false, code: 'bad-reply' };
  }
}

// --- Events ----------------------------------------------------------------------------------

export interface DesktopEventTable {
  readonly 'folders.changed': { readonly grantId: string; readonly paths: readonly string[] };
  readonly 'engine.changed': DesktopEngineStatus;
}
export type DesktopEvent = keyof DesktopEventTable;

export const DESKTOP_EVENTS = Object.freeze({
  'folders.changed': {
    section: 'folders',
    parse: (input: unknown): DesktopEventTable['folders.changed'] | undefined => (
      hasExactKeys(input, ['grantId', 'paths']) && isGrantId(input.grantId)
        && arrayOf(input.paths, DESKTOP_MAX_CHANGED_PATHS, isSafeRelativePath)
        ? { grantId: input.grantId, paths: [...input.paths] }
        : undefined
    ),
  },
  'engine.changed': { section: 'engine', parse: engineStatus },
} as const satisfies { readonly [E in DesktopEvent]: { readonly section: DesktopSection; readonly parse: Parse<DesktopEventTable[E]> } });

/** An event payload becomes a typed payload, or `undefined` (dropped). */
export function parseEvent<E extends DesktopEvent>(event: E, input: unknown): DesktopEventTable[E] | undefined {
  if (!Object.prototype.hasOwnProperty.call(DESKTOP_EVENTS, event)) return undefined;
  try {
    return (DESKTOP_EVENTS[event].parse as Parse<DesktopEventTable[E]>)(input);
  } catch {
    return undefined;
  }
}
