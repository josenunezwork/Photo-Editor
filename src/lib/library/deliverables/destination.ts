/**
 * A project's destinations: the places its photos have to go, each with the recipe its files are made with (ADR draft
 * mb-pm-deliver). Pure, and light on purpose: the strip on the project page loads this file, so it takes only types
 * from the export settings. `destinationSettings.ts` turns a recipe into export settings.
 */
import type { LibraryProject } from '@/lib/library/types';

export type DestinationFormat = 'jpeg' | 'png' | 'webp';
/**
 * `original` keeps each photo's own size, `fit` makes it fit a longest side, `canvas` makes every file exactly
 * `width` x `height` with the photo centred on `background`. No shape ever enlarges a photo.
 */
export type DestinationShape = 'original' | 'fit' | 'canvas';
/** For `fit`: scale by the longer side (default when absent) or by width. */
export type DestinationFitBy = 'long-edge' | 'width';

export interface DestinationRecipe {
  readonly shape: DestinationShape;
  /** Absent means `'long-edge'`, so recipes saved before this field keep their meaning and fingerprint. */
  readonly fitBy?: DestinationFitBy;
  readonly longEdge: number;
  readonly width: number;
  readonly height: number;
  /** `#rrggbb` behind the photo and its see-through parts, or null to keep them see-through (JPEG fills with white). */
  readonly background: string | null;
  readonly format: DestinationFormat;
  readonly quality: number;
  /** A file name pattern; `{date}` is this module's own token, the rest are the export's. */
  readonly nameTemplate: string;
  /** "Keep each file under N KB" (1 KB = 1000 bytes), or null. PNG has no quality to lower, so it ignores this. */
  readonly maxFileKb: number | null;
}

export interface ProjectDestination {
  readonly v: 1;
  readonly projectId: string;
  readonly projectCreatedAt: number;
  readonly id: string;
  readonly name: string;
  readonly recipe: DestinationRecipe;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export type DestinationProjectKey = { readonly projectId: string; readonly projectCreatedAt: number };

export const MAX_PROJECT_DESTINATIONS = 12;
export const MAX_DESTINATION_NAME_LENGTH = 60;
export const MAX_DESTINATION_TEMPLATE_LENGTH = 120;
export const MIN_DESTINATION_EDGE = 64;
/** The square side and longest side every export format can hold (batchExportSettings has the export's own limits). */
export const MAX_DESTINATION_EDGE = 8_192;
export const MIN_DESTINATION_FILE_KB = 50;
export const MAX_DESTINATION_FILE_KB = 50_000;

const ID = /^[A-Za-z0-9._:-]{1,128}$/;
const HEX = /^#[0-9a-f]{6}$/;

export function isStoredId(value: unknown): value is string {
  return typeof value === 'string' && ID.test(value);
}

export function isStoredTimestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

export function destinationProjectKey(project: Pick<LibraryProject, 'id' | 'createdAt'>): DestinationProjectKey {
  return { projectId: project.id, projectCreatedAt: project.createdAt };
}

function wholeNumber(value: unknown, min: number, max: number): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max ? value : null;
}

/** One line of text without control characters, cut to the limit; empty when nothing is left. */
export function cleanDestinationName(value: string): string {
  return Array.from(value.normalize('NFC').replace(/[\p{Cc}\p{Cs}]/gu, ' ').replace(/\s+/gu, ' ').trim())
    .slice(0, MAX_DESTINATION_NAME_LENGTH).join('').trim();
}

function parseRecipe(value: unknown): DestinationRecipe | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const shape = (['original', 'fit', 'canvas'] as const).find(item => item === raw.shape);
  const fitBy = raw.fitBy === undefined ? undefined : (['long-edge', 'width'] as const).find(item => item === raw.fitBy);
  const format = (['jpeg', 'png', 'webp'] as const).find(item => item === raw.format);
  const longEdge = wholeNumber(raw.longEdge, MIN_DESTINATION_EDGE, MAX_DESTINATION_EDGE);
  const width = wholeNumber(raw.width, MIN_DESTINATION_EDGE, MAX_DESTINATION_EDGE);
  const height = wholeNumber(raw.height, MIN_DESTINATION_EDGE, MAX_DESTINATION_EDGE);
  const quality = wholeNumber(raw.quality, 10, 100);
  const maxFileKb = raw.maxFileKb === null ? null : wholeNumber(raw.maxFileKb, MIN_DESTINATION_FILE_KB, MAX_DESTINATION_FILE_KB);
  const backgroundRead = raw.background === null || (typeof raw.background === 'string' && HEX.test(raw.background));
  if (!shape || (raw.fitBy !== undefined && !fitBy) || !format || longEdge === null || width === null || height === null || quality === null || !backgroundRead
    || (raw.maxFileKb !== null && maxFileKb === null)
    || typeof raw.nameTemplate !== 'string' || raw.nameTemplate.length === 0 || raw.nameTemplate.length > MAX_DESTINATION_TEMPLATE_LENGTH) return null;
  return Object.freeze({
    shape, ...(fitBy ? { fitBy } : {}), format, longEdge, width, height, quality, maxFileKb,
    background: raw.background as string | null, nameTemplate: raw.nameTemplate,
  });
}

/** A stored row, or null: a row with any field out of range is not repaired, because a guess would change the files. */
export function parseDestination(value: unknown): ProjectDestination | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const recipe = parseRecipe(raw.recipe);
  if (raw.v !== 1 || !recipe || !isStoredId(raw.projectId) || !isStoredId(raw.id) || !isStoredTimestamp(raw.projectCreatedAt)
    || !isStoredTimestamp(raw.createdAt) || !isStoredTimestamp(raw.updatedAt)
    || typeof raw.name !== 'string' || raw.name === '' || cleanDestinationName(raw.name) !== raw.name) return null;
  return Object.freeze({
    v: 1, projectId: raw.projectId, projectCreatedAt: raw.projectCreatedAt, id: raw.id, name: raw.name, recipe,
    createdAt: raw.createdAt, updatedAt: raw.updatedAt,
  });
}

/** Two 32-bit FNV-1a passes: short enough to keep on every ledger row, long enough that two recipes do not meet. */
export function shortHash(text: string): string {
  const pass = (seed: number) => {
    let value = seed >>> 0;
    for (let index = 0; index < text.length; index += 1) value = Math.imul(value ^ text.charCodeAt(index), 0x01000193) >>> 0;
    return value.toString(36).padStart(7, '0');
  };
  return pass(0x811c9dc5) + pass(0x9e3779b9);
}

/**
 * The recipe as the files show it. Fields the chosen shape or format does not use are left out, so switching to
 * `canvas` and back, or typing a size limit for a PNG, never marks a delivered photo as changed.
 */
export function recipeFingerprint(recipe: DestinationRecipe): string {
  const { shape, format } = recipe;
  return shortHash(JSON.stringify([
    1, shape,
    shape === 'fit' ? (recipe.fitBy === 'width' ? ['width', recipe.longEdge] : recipe.longEdge) : shape === 'canvas' ? [recipe.width, recipe.height] : null,
    format, format === 'png' ? null : [recipe.quality, recipe.maxFileKb],
    recipe.background ?? (format === 'jpeg' ? '#ffffff' : null),
    recipe.nameTemplate.trim(),
  ]));
}

/** Exported pixels, not interface color: what sits behind a photo until the person picks another. */
export const DEFAULT_DESTINATION_BACKGROUND = '#ffffff';

const BASE_RECIPE: DestinationRecipe = Object.freeze({
  shape: 'fit', longEdge: 2048, width: 2000, height: 2000, background: DEFAULT_DESTINATION_BACKGROUND, format: 'jpeg', quality: 85,
  nameTemplate: '{title}', maxFileKb: null,
});

export type DestinationStarterId = 'shop' | 'marketplace' | 'etsy' | 'social-tall' | 'social-square' | 'email' | 'full';

/**
 * Starting points named for what they are for. None states a site's rules; every value can be edited. Etsy's shape (4:3,
 * shortest side a little over 2000 px) is general knowledge and was not checked against Etsy's help; its card says so.
 */
export const DESTINATION_STARTERS: Readonly<Record<DestinationStarterId, DestinationRecipe>> = Object.freeze({
  shop: Object.freeze({ ...BASE_RECIPE, shape: 'canvas', width: 2048, height: 2048, nameTemplate: '{sku}-{position}' }),
  marketplace: Object.freeze({ ...BASE_RECIPE, shape: 'canvas', width: 2000, height: 2000, quality: 90, nameTemplate: '{sku}-{position}' }),
  etsy: Object.freeze({ ...BASE_RECIPE, shape: 'canvas', width: 2700, height: 2025, nameTemplate: '{sku}-{position}' }),
  'social-tall': Object.freeze({ ...BASE_RECIPE, shape: 'canvas', width: 1080, height: 1350 }),
  'social-square': Object.freeze({ ...BASE_RECIPE, shape: 'canvas', width: 1080, height: 1080 }),
  email: Object.freeze({ ...BASE_RECIPE, longEdge: 1200, quality: 80, maxFileKb: 500 }),
  full: Object.freeze({ ...BASE_RECIPE, shape: 'original', quality: 95, background: null }),
});

/** `name`, or `name 2`, `name 3`…: two destinations never share a name, because each names its own folder. */
export function freeDestinationName(name: string, taken: readonly string[]): string {
  const used = new Set(taken.map(entry => entry.toLowerCase()));
  const base = cleanDestinationName(name);
  if (!used.has(base.toLowerCase())) return base;
  for (let suffix = 2; ; suffix += 1) {
    const candidate = `${base.slice(0, MAX_DESTINATION_NAME_LENGTH - 4).trim()} ${suffix.toString()}`;
    if (!used.has(candidate.toLowerCase())) return candidate;
  }
}
