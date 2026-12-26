import { isRecord } from '@/lib/guards';

import type { Point, Size } from './types';

/** Maximum number of movable lamps stored in one Add Light group. */
export const MAX_ADDED_LAMPS = 3;

export const ADDED_LIGHT_DEFAULTS = Object.freeze({
  strength: 50,
  size: 45,
  warmth: 10,
  softness: 60,
});

export const ADDED_LIGHT_BOUNDS = Object.freeze({
  x: { min: 0.01, max: 0.99 },
  y: { min: 0.01, max: 0.99 },
  strength: { min: 0, max: 100 },
  size: { min: 10, max: 100 },
  warmth: { min: -100, max: 100 },
  softness: { min: 0, max: 100 },
});

export interface AddedLightLamp {
  readonly id: string;
  /** Its place across the photo: 0 is the left edge, 1 the right one. */
  readonly x: number;
  /** Its place down the photo: 0 is the top edge, 1 the bottom one. */
  readonly y: number;
  /** Brightness contribution, 0..100. */
  readonly strength: number;
  /** Pool spread across the photo, 10..100. */
  readonly size: number;
  /** Color warmth, -100 (cool) to +100 (warm). */
  readonly warmth: number;
  /** Falloff and wrap softness, 0..100. */
  readonly softness: number;
}

/**
 * Editable Add Light settings stored on the pass-through group that holds the lamp layers.
 * Additive with no project version bump: an older reader drops this metadata and still
 * composites the exact same lit photo from the child adjustment layers and masks.
 */
export interface AddedLightContent {
  readonly version: 1;
  readonly lamps: readonly AddedLightLamp[];
}

const MAX_LAMP_ID_LENGTH = 128;

function clampFinite(value: unknown, min: number, max: number): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  return value < min ? min : value > max ? max : value;
}

function roundMetric(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

export function normalizeAddedLamp(lamp: AddedLightLamp): AddedLightLamp {
  return {
    id: lamp.id,
    x: roundMetric(Math.min(ADDED_LIGHT_BOUNDS.x.max, Math.max(ADDED_LIGHT_BOUNDS.x.min, lamp.x)), 4),
    y: roundMetric(Math.min(ADDED_LIGHT_BOUNDS.y.max, Math.max(ADDED_LIGHT_BOUNDS.y.min, lamp.y)), 4),
    strength: Math.round(Math.min(ADDED_LIGHT_BOUNDS.strength.max, Math.max(ADDED_LIGHT_BOUNDS.strength.min, lamp.strength))),
    size: Math.round(Math.min(ADDED_LIGHT_BOUNDS.size.max, Math.max(ADDED_LIGHT_BOUNDS.size.min, lamp.size))),
    warmth: Math.round(Math.min(ADDED_LIGHT_BOUNDS.warmth.max, Math.max(ADDED_LIGHT_BOUNDS.warmth.min, lamp.warmth))),
    softness: Math.round(Math.min(ADDED_LIGHT_BOUNDS.softness.max, Math.max(ADDED_LIGHT_BOUNDS.softness.min, lamp.softness))),
  };
}

/** How far a light of this size reaches, as a share of half the photo's diagonal. */
export function lampReach(size: number): number {
  return 0.16 + 0.72 * (Math.min(100, Math.max(10, size)) / 100) ** 1.1;
}

/** The size whose light reaches this far. */
const sizeForReach = (reach: number): number => 100 * (Math.max(0, reach - 0.16) / 0.72) ** (1 / 1.1);

/**
 * The lights after a crop, a turn, a flip or a new size: each stays over the same thing and reaches as far. One that was
 * cut away waits at the nearest edge. `move` takes a point of the old photo to the new one.
 */
export function moveAddedLight(light: AddedLightContent, move: (point: Point) => Point, from: Size, to: Size): AddedLightContent {
  const at = (x: number, y: number) => move({ x: x * from.w, y: y * from.h });
  const origin = at(0, 0), right = at(1, 0), down = at(0, 1);
  const area = Math.abs((right.x - origin.x) * (down.y - origin.y) - (right.y - origin.y) * (down.x - origin.x));
  const reachScale = Math.sqrt(area / (from.w * from.h)) * Math.hypot(from.w, from.h) / Math.hypot(to.w, to.h);
  return createAddedLightContent(light.lamps.map((lamp) => {
    const { x, y } = at(lamp.x, lamp.y);
    return { ...lamp, x: x / to.w, y: y / to.h, size: sizeForReach(lampReach(lamp.size) * reachScale) };
  }));
}

export function createAddedLightContent(lamps: readonly AddedLightLamp[]): AddedLightContent {
  return {
    version: 1,
    lamps: lamps.slice(0, MAX_ADDED_LAMPS).map(normalizeAddedLamp),
  };
}

export function cloneAddedLightContent(content: AddedLightContent): AddedLightContent {
  return {
    version: 1,
    lamps: content.lamps.map((lamp) => ({ ...lamp })),
  };
}

/**
 * Parses persisted Add Light metadata from a `.gimpshop` manifest.
 * Malformed metadata is dropped rather than failing the open, leaving the rendered photo intact.
 */
export function parseAddedLight(value: unknown): AddedLightContent | undefined {
  if (!isRecord(value) || value.version !== 1 || !Array.isArray(value.lamps)) {
    return undefined;
  }

  const lamps: AddedLightLamp[] = [];
  const seenIds = new Set<string>();

  for (const entry of value.lamps) {
    if (lamps.length >= MAX_ADDED_LAMPS || !isRecord(entry)) continue;
    const rawId = typeof entry.id === 'string' ? entry.id.trim() : '';
    if (!rawId || rawId.length > MAX_LAMP_ID_LENGTH || seenIds.has(rawId)) continue;

    const x = clampFinite(entry.x, ADDED_LIGHT_BOUNDS.x.min, ADDED_LIGHT_BOUNDS.x.max);
    const y = clampFinite(entry.y, ADDED_LIGHT_BOUNDS.y.min, ADDED_LIGHT_BOUNDS.y.max);
    const strength = clampFinite(entry.strength, ADDED_LIGHT_BOUNDS.strength.min, ADDED_LIGHT_BOUNDS.strength.max);
    const size = clampFinite(entry.size, ADDED_LIGHT_BOUNDS.size.min, ADDED_LIGHT_BOUNDS.size.max);
    const warmth = clampFinite(entry.warmth, ADDED_LIGHT_BOUNDS.warmth.min, ADDED_LIGHT_BOUNDS.warmth.max);
    const softness = clampFinite(entry.softness, ADDED_LIGHT_BOUNDS.softness.min, ADDED_LIGHT_BOUNDS.softness.max);
    if (x === undefined || y === undefined || strength === undefined || size === undefined || warmth === undefined || softness === undefined) {
      continue;
    }

    seenIds.add(rawId);
    lamps.push(normalizeAddedLamp({ id: rawId, x, y, strength, size, warmth, softness }));
  }

  return lamps.length > 0 ? { version: 1, lamps } : undefined;
}
