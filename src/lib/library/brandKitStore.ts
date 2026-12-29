/**
 * Brand kits: named, device-local bundles of brand swatches, a logo, fonts and a saved Look, kept outside
 * any one project so the same Look can start a new catalogue in one click. Only the name is required.
 *
 * - The Look travels as the portable `general-image-method-v6` text that "Save Look to File…" writes
 *   (no thumbnails, filenames, paths, sample witnesses or project names), so applying a kit goes
 *   through the same import path as opening a look file and still has to be proved on the new
 *   project's samples before it can run.
 * - Stored only in this browser's localStorage. Nothing here is sent anywhere; hosted project sync
 *   never reads this key.
 * - `lookName` with `lookText`, `logo`, `logoDark` and `fonts` are optional and absent when unset, so a kit
 *   saved before they were loads and saves back byte for byte. A logo's pixels live in brandKitLogoStore.ts; the kit
 *   holds only its id and size, and `.brand-kit.json` files never carry it.
 * - Bounded (kit count, name, swatches, Look bytes, whole-store bytes) and validated strictly on
 *   read and write. The Look itself is checked for shape here (bounded, no duplicate keys, a v6
 *   method object); the full method parse runs where a Look is used or brought in (starting a set
 *   from a kit, opening a kit file), because that parser pulls the engine's method graph and this
 *   store is read by the install-precached hub dialog. Entries this version cannot read are kept as they are, never dropped, so a
 *   newer or damaged entry is not lost by an older tab saving over it.
 */
import { hasNoDuplicateJsonKeys } from '@/lib/automation/core/canonicalJson';
import { isRecord } from '@/lib/guards';
import { isQuotaExceededError } from '@/lib/platform/errorLog';
import { sanitizeCssFontFamily } from '@/model/Layer';

import { BRAND_KITS_STORAGE_KEY, notifyBrandKitsChanged } from './brandKitColors';
import { mergeBrandKit, type BrandKitContent, type BrandKitField } from './brandKitMerge';
import { MAX_LOOK_TEXT_BYTES, validLookText } from './lookText';

export { BRAND_KITS_STORAGE_KEY };
export const BRAND_KIT_SCHEMA = 'gimpshop-brand-kit-v1';
const STORE_SCHEMA = 'gimpshop-brand-kits-v1';

export const BRAND_KIT_LIMITS = Object.freeze({
  maxKits: 24,
  maxNameChars: 60,
  maxSwatches: 8,
  maxLookBytes: MAX_LOOK_TEXT_BYTES,
  maxStoreBytes: 1_500_000,
  /** After import: longest edge and PNG bytes of one stored logo. */
  maxLogoDimension: 2_048,
  maxLogoBytes: 2_000_000,
  maxFontChars: 200,
});

/** Points at one immutable PNG in brandKitLogoStore.ts. */
export interface BrandKitLogoRef {
  readonly id: string;
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
}

/** CSS font stacks, exactly as the Text tool's font list offers them. At least one is set. */
export interface BrandKitFonts {
  readonly heading?: string;
  readonly body?: string;
}

export interface BrandKitV1 {
  readonly schema: typeof BRAND_KIT_SCHEMA;
  readonly id: string;
  readonly name: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  /** Lowercase `#rrggbb`, unique, in the order the person typed them. */
  readonly swatches: readonly string[];
  /** The Look's name, shown beside the kit. Present exactly when `lookText` is. */
  readonly lookName?: string;
  /** Portable `general-image-method-v6` JSON text, exactly as a saved look file holds it. */
  readonly lookText?: string;
  readonly logo?: BrandKitLogoRef;
  /** The version for dark backgrounds. */
  readonly logoDark?: BrandKitLogoRef;
  readonly fonts?: BrandKitFonts;
}

export interface BrandKitLook {
  readonly lookName: string;
  readonly lookText: string;
}

interface StoredBrandKits {
  readonly schema: typeof STORE_SCHEMA;
  /** Increases by one on every write. */
  readonly revision: number;
  readonly kits: readonly unknown[];
}

export type BrandKitsRead =
  | { readonly status: 'ok'; readonly kits: readonly BrandKitV1[]; readonly revision: number; readonly unreadableCount: number }
  | { readonly status: 'unreadable' };

interface BrandKitRefusal { readonly status: 'invalid' | 'too-many' | 'full' | 'unreadable' | 'missing' | 'write-failed' | 'unavailable' }
export type BrandKitWriteResult =
  | { readonly status: 'saved'; readonly kit: BrandKitV1; readonly before?: undefined }
  /** `released`: logo ids this write stopped using, for the caller to delete. */
  | { readonly status: 'deleted'; readonly released: readonly string[] }
  | BrandKitRefusal;
export type BrandKitChangeResult =
  /** `before` is the kit as it was stored at the press; `kept` and `replaced` say what another window had changed in it. */
  | { readonly status: 'saved'; readonly kit: BrandKitV1; readonly released: readonly string[]; readonly before: BrandKitV1;
      readonly kept: readonly BrandKitField[]; readonly replaced: readonly BrandKitField[] }
  | BrandKitRefusal;

const KIT_KEYS = ['createdAt', 'id', 'name', 'schema', 'swatches', 'updatedAt'] as const;
const LOGO_KEYS = ['bytes', 'height', 'id', 'width'] as const;
const LOGO_ID_PATTERN = /^bl-[0-9a-f]{16}$/;
const ID_PATTERN = /^bk-[a-z0-9]{8,32}$/;
const SWATCH_PATTERN = /^#[0-9a-f]{6}$/;
// eslint-disable-next-line no-control-regex -- names are single-line display text; control characters are refused.
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

const utf8Bytes = (text: string) => new TextEncoder().encode(text).byteLength;

function hasExactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const own = Object.keys(value).sort();
  return own.length === keys.length && own.every((key, index) => key === keys[index]);
}

function validName(value: unknown): value is string {
  return typeof value === 'string' && value === value.trim() && value.length > 0
    && value.length <= BRAND_KIT_LIMITS.maxNameChars && !CONTROL_CHARS.test(value);
}

function validCount(value: unknown, max: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 && value <= max;
}

function validateLogoRef(value: unknown): BrandKitLogoRef | null {
  if (!isRecord(value) || !hasExactKeys(value, LOGO_KEYS)) return null;
  const { id, width, height, bytes } = value;
  if (typeof id !== 'string' || !LOGO_ID_PATTERN.test(id)) return null;
  if (!validCount(width, BRAND_KIT_LIMITS.maxLogoDimension) || !validCount(height, BRAND_KIT_LIMITS.maxLogoDimension)) return null;
  return validCount(bytes, BRAND_KIT_LIMITS.maxLogoBytes) ? { id, width, height, bytes } : null;
}

/**
 * One font stack. A kit file may come from anyone and the stack goes into canvas and CSS text, so only one the text
 * layer's own check leaves as written is taken: plain or well-quoted names, no functions, escapes out of a string or comments.
 */
export function validBrandKitFont(value: unknown): value is string {
  return typeof value === 'string' && value === value.trim() && value.length > 0
    && value.length <= BRAND_KIT_LIMITS.maxFontChars && !CONTROL_CHARS.test(value) && !/[;{}<>]/.test(value) && sanitizeCssFontFamily(value) === value;
}

function validateFonts(value: unknown): BrandKitFonts | null {
  if (!isRecord(value)) return null;
  const keys = Object.keys(value);
  if (!keys.length || !keys.every(key => (key === 'heading' || key === 'body') && validBrandKitFont(value[key]))) return null;
  return {
    ...(typeof value.heading === 'string' ? { heading: value.heading } : {}),
    ...(typeof value.body === 'string' ? { body: value.body } : {}),
  };
}

/** The Look of a kit or kit file: undefined when it has none, null when half of one or a bad one is there. */
function readLook(value: Record<string, unknown>): BrandKitLook | null | undefined {
  if (!('lookName' in value) && !('lookText' in value)) return undefined;
  const { lookName, lookText } = value;
  return validName(lookName) && validLookText(lookText) ? { lookName, lookText } : null;
}

/** The kit's Look, or null when it has none. */
export function brandKitLook(kit: Pick<BrandKitV1, 'lookName' | 'lookText'>): BrandKitLook | null {
  return kit.lookName !== undefined && kit.lookText !== undefined ? { lookName: kit.lookName, lookText: kit.lookText } : null;
}

function validTime(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/** Normalizes typed swatches (`F4F3EF`, `#f4f3ef`, spaces) to lowercase `#rrggbb`, or null when any is not a colour. */
export function normalizeBrandKitSwatches(values: readonly string[]): string[] | null {
  const out: string[] = [];
  for (const raw of values) {
    const trimmed = raw.trim().toLowerCase();
    if (!trimmed) continue;
    const hex = trimmed.startsWith('#') ? trimmed : `#${trimmed}`;
    if (!SWATCH_PATTERN.test(hex)) return null;
    if (!out.includes(hex)) out.push(hex);
  }
  return out.length <= BRAND_KIT_LIMITS.maxSwatches ? out : null;
}

/** Strict validator: exact fields, bounded values, a readable v6 Look if any. Refuses rather than repairs. */
export function validateBrandKit(value: unknown): BrandKitV1 | null {
  if (!isRecord(value)) return null;
  const { logo: rawLogo, logoDark: rawLogoDark, fonts: rawFonts, lookName: _lookName, lookText: _lookText, ...required } = value;
  if (!hasExactKeys(required, KIT_KEYS)) return null;
  // Present means valid: `logo: undefined` or null is not a kit this editor writes.
  const logo = 'logo' in value ? validateLogoRef(rawLogo) : undefined;
  const logoDark = 'logoDark' in value ? validateLogoRef(rawLogoDark) : undefined;
  const fonts = 'fonts' in value ? validateFonts(rawFonts) : undefined;
  const look = readLook(value);
  if (logo === null || logoDark === null || fonts === null || look === null) return null;
  if (value.schema !== BRAND_KIT_SCHEMA) return null;
  if (typeof value.id !== 'string' || !ID_PATTERN.test(value.id)) return null;
  if (!validName(value.name)) return null;
  if (!validTime(value.createdAt) || !validTime(value.updatedAt) || value.updatedAt < value.createdAt) return null;
  const swatches = value.swatches;
  if (!Array.isArray(swatches) || swatches.length > BRAND_KIT_LIMITS.maxSwatches) return null;
  if (!swatches.every(swatch => typeof swatch === 'string' && SWATCH_PATTERN.test(swatch))) return null;
  if (new Set(swatches).size !== swatches.length) return null;
  return {
    schema: BRAND_KIT_SCHEMA,
    id: value.id,
    name: value.name,
    createdAt: value.createdAt,
    updatedAt: value.updatedAt,
    swatches: [...swatches] as string[],
    ...look,
    ...(logo ? { logo } : {}),
    ...(logoDark ? { logoDark } : {}),
    ...(fonts ? { fonts } : {}),
  };
}

/** The logo ids a kit points at. */
export function brandKitLogoIds(kit: Pick<BrandKitV1, 'logo' | 'logoDark'> | null): readonly string[] {
  return [kit?.logo?.id, kit?.logoDark?.id].filter(id => id !== undefined);
}

function defaultStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

function readStored(storage: Storage): StoredBrandKits | 'unreadable' {
  let text: string | null;
  try {
    text = storage.getItem(BRAND_KITS_STORAGE_KEY);
  } catch {
    return 'unreadable';
  }
  if (text === null) return { schema: STORE_SCHEMA, revision: 0, kits: [] };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return 'unreadable';
  }
  if (!isRecord(raw) || raw.schema !== STORE_SCHEMA || !validTime(raw.revision) || !Array.isArray(raw.kits)) return 'unreadable';
  return { schema: STORE_SCHEMA, revision: raw.revision, kits: raw.kits };
}

export function readBrandKits(storage: Storage | null = defaultStorage()): BrandKitsRead {
  if (!storage) return { status: 'ok', kits: [], revision: 0, unreadableCount: 0 };
  const stored = readStored(storage);
  if (stored === 'unreadable') return { status: 'unreadable' };
  const kits: BrandKitV1[] = [];
  let unreadableCount = 0;
  for (const entry of stored.kits) {
    const kit = validateBrandKit(entry);
    if (kit) kits.push(kit);
    else unreadableCount += 1;
  }
  kits.sort((a, b) => b.updatedAt - a.updatedAt || a.name.localeCompare(b.name));
  return { status: 'ok', kits, revision: stored.revision, unreadableCount };
}

function writeStored(storage: Storage, previous: StoredBrandKits, kits: readonly unknown[]): 'ok' | 'full' | 'write-failed' {
  const text = JSON.stringify({ schema: STORE_SCHEMA, revision: previous.revision + 1, kits } satisfies StoredBrandKits);
  if (utf8Bytes(text) > BRAND_KIT_LIMITS.maxStoreBytes) return 'full';
  try {
    storage.setItem(BRAND_KITS_STORAGE_KEY, text);
    return 'ok';
  } catch (error) {
    return isQuotaExceededError(error) ? 'full' : 'write-failed';
  }
}

function newBrandKitId(): string {
  const bytes = new Uint8Array(8);
  globalThis.crypto.getRandomValues(bytes);
  return `bk-${Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')}`;
}

/** Writes one kit into its place in the list, or to the end of it. Never touches other entries. */
function putKit(storage: Storage, stored: StoredBrandKits, index: number, content: BrandKitContent, own: Pick<BrandKitV1, 'id' | 'createdAt'>, now: number) {
  const { lookName, lookText, logo, logoDark, fonts } = content;
  const kit = validateBrandKit({
    schema: BRAND_KIT_SCHEMA,
    id: own.id,
    name: content.name.replace(/\s+/g, ' ').trim(),
    createdAt: own.createdAt,
    updatedAt: Math.max(Math.floor(now), own.createdAt),
    swatches: normalizeBrandKitSwatches(content.swatches),
    // Half a Look goes to the validator, which refuses it.
    ...(lookName === undefined && lookText === undefined ? {} : {
      lookName: lookName?.replace(/\s+/g, ' ').trim().slice(0, BRAND_KIT_LIMITS.maxNameChars).trim(), lookText,
    }),
    ...(logo ? { logo } : {}),
    ...(logoDark ? { logoDark } : {}),
    ...(fonts?.heading !== undefined || fonts?.body !== undefined
      ? { fonts: { ...(fonts.heading !== undefined ? { heading: fonts.heading } : {}), ...(fonts.body !== undefined ? { body: fonts.body } : {}) } } : {}),
  });
  if (!kit) return { status: 'invalid' } as const;
  if (index < 0 && stored.kits.length >= BRAND_KIT_LIMITS.maxKits) return { status: 'too-many' } as const;
  const written = writeStored(storage, stored, index < 0 ? [...stored.kits, kit] : stored.kits.map((entry, at) => at === index ? kit : entry));
  if (written !== 'ok') return { status: written } as const;
  notifyBrandKitsChanged();
  return { status: 'saved', kit } as const;
}

/** Adds a new kit. A kit that is there already is changed by `saveBrandKitChange` only. */
export function saveBrandKit(content: BrandKitContent, storage: Storage | null = defaultStorage(), now: number = Date.now()): BrandKitWriteResult {
  if (!storage) return { status: 'unavailable' };
  const stored = readStored(storage);
  if (stored === 'unreadable') return { status: 'unreadable' };
  return putKit(storage, stored, -1, content, { id: newBrandKitId(), createdAt: Math.max(0, Math.floor(now)) }, now);
}

/**
 * Saves what a person changed in a kit, from `from` (the kit as they were shown it) to `to`, laid on the kit as it is
 * stored now. Never the whole kit from a window's memory: another window may have saved a change since.
 * A kit deleted meanwhile is `missing`, unless `bringBack` asks for it to be put back.
 */
export function saveBrandKitChange(
  from: BrandKitV1,
  to: BrandKitContent,
  storage: Storage | null = defaultStorage(),
  { now = Date.now(), bringBack = false }: { readonly now?: number; readonly bringBack?: boolean } = {},
): BrandKitChangeResult {
  if (!storage) return { status: 'unavailable' };
  const stored = readStored(storage);
  if (stored === 'unreadable') return { status: 'unreadable' };
  const index = stored.kits.findIndex(entry => isRecord(entry) && entry.id === from.id);
  if (index < 0 && !bringBack) return { status: 'missing' };
  const before = index < 0 ? from : validateBrandKit(stored.kits[index]);
  if (!before) return { status: 'invalid' };
  const { content, kept, replaced } = mergeBrandKit(from, to, before, BRAND_KIT_LIMITS.maxSwatches);
  const result = putKit(storage, stored, index, content, before, now);
  if (result.status !== 'saved') return result;
  const used = brandKitLogoIds(result.kit);
  return { ...result, before, kept, replaced, released: brandKitLogoIds(before).filter(id => !used.includes(id)) };
}

/** Removes one kit by id. The caller asks the person to confirm first. */
export function deleteBrandKit(id: string, storage: Storage | null = defaultStorage()): BrandKitWriteResult {
  if (!storage) return { status: 'unavailable' };
  const stored = readStored(storage);
  if (stored === 'unreadable') return { status: 'unreadable' };
  const kits = stored.kits.filter(entry => !(isRecord(entry) && entry.id === id));
  if (kits.length === stored.kits.length) return { status: 'missing' };
  const written = writeStored(storage, stored, kits);
  if (written !== 'ok') return { status: written };
  notifyBrandKitsChanged();
  return { status: 'deleted', released: brandKitLogoIds(validateBrandKit(stored.kits.find(entry => isRecord(entry) && entry.id === id))) };
}

export function brandKitFileName(name: string): string {
  const stem = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  return `${stem || 'brand-kit'}.brand-kit.json`;
}

/**
 * Portable `.brand-kit.json`: the kit's name, colors, and any look and fonts. No ids or times, which belong to this
 * device, and never the logo. A kit with a look and no fonts writes the same file as before either was optional.
 */
export function serializeBrandKitFile(kit: BrandKitV1): string {
  return `${JSON.stringify({ schema: BRAND_KIT_SCHEMA, name: kit.name, swatches: kit.swatches, ...brandKitLook(kit), ...(kit.fonts ? { fonts: kit.fonts } : {}) }, null, 2)}\n`;
}

const FILE_KEYS = ['name', 'schema', 'swatches'] as const;
export const MAX_BRAND_KIT_FILE_BYTES = BRAND_KIT_LIMITS.maxLookBytes + 4_096;

/** Reads a `.brand-kit.json`; returns save input for a new kit, or null when the file is not one. */
export function parseBrandKitFile(text: string): BrandKitContent | null {
  if (utf8Bytes(text) > MAX_BRAND_KIT_FILE_BYTES) return null;
  if (!hasNoDuplicateJsonKeys(text, 8)) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(raw) || raw.schema !== BRAND_KIT_SCHEMA) return null;
  const { fonts: rawFonts, lookName: _lookName, lookText: _lookText, ...required } = raw;
  if (!hasExactKeys(required, FILE_KEYS)) return null;
  const fonts = 'fonts' in raw ? validateFonts(rawFonts) : undefined;
  const look = readLook(raw);
  if (fonts === null || look === null) return null;
  if (!validName(raw.name) || !Array.isArray(raw.swatches)) return null;
  if (!raw.swatches.every(swatch => typeof swatch === 'string')) return null;
  const swatches = normalizeBrandKitSwatches(raw.swatches as string[]);
  if (!swatches) return null;
  return { name: raw.name, swatches, ...look, ...(fonts ? { fonts } : {}) };
}
