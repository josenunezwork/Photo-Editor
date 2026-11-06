/**
 * Named shadow presets and their mapping onto the worker's
 * `add_contact_shadow` arguments.
 *
 * Geometry is a fraction of the **canvas** longest side, not of the subject,
 * so every image in a batch gets the same absolute softness, cast length and
 * strength. The light direction is always fixed: left unset, the helper picks
 * 225° or 315° per image from the subject's brighter half, which would break
 * preset identity across a set.
 */
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { digestCanonicalJson } from '@/lib/automation/core/digest';

import type { Size } from './types';

export type ShadowPresetId = 'none' | 'contact-soft' | 'contact-firm' | 'drop-soft';
export type ShadowKind = 'none' | 'contact' | 'drop';

export interface ShadowPreset {
  readonly id: ShadowPresetId;
  readonly kind: ShadowKind;
  readonly contactStrength: number;
  readonly castStrength: number;
  /** Softness as a fraction of the canvas longest side. */
  readonly softnessFraction: number;
  /** Cast length as a fraction of the canvas longest side. */
  readonly castLengthFraction: number;
  readonly lightDirDeg: number;
}

export const SHADOW_PRESETS: Readonly<Record<ShadowPresetId, ShadowPreset>> = Object.freeze({
  none: Object.freeze({ id: 'none', kind: 'none', contactStrength: 0, castStrength: 0, softnessFraction: 0, castLengthFraction: 0, lightDirDeg: 0 }),
  'contact-soft': Object.freeze({ id: 'contact-soft', kind: 'contact', contactStrength: 0.35, castStrength: 0, softnessFraction: 0.012, castLengthFraction: 0, lightDirDeg: 270 }),
  'contact-firm': Object.freeze({ id: 'contact-firm', kind: 'contact', contactStrength: 0.6, castStrength: 0, softnessFraction: 0.006, castLengthFraction: 0, lightDirDeg: 270 }),
  'drop-soft': Object.freeze({ id: 'drop-soft', kind: 'drop', contactStrength: 0.3, castStrength: 0.25, softnessFraction: 0.02, castLengthFraction: 0.08, lightDirDeg: 225 }),
});

/**
 * `add_contact_shadow` rejects images above 2048 × 2048 pixels. Larger
 * canvases (Walmart exports at 2200 px or more) are not refused: the cutout
 * child solves the smooth darkening field on an s × s box-reduced grid at or
 * under this size, with the pixel arguments divided by s, upsamples the field
 * bilinearly and applies it at full resolution (`scaled_shadow` in
 * `marketplaceCutoutChild.py`). The arguments here stay in canvas pixels.
 */
export const SHADOW_HELPER_MAX_PIXELS = 4_194_304;
/** `add_contact_shadow` accepts `softness_px` in 1..128. */
const SOFTNESS_RANGE = [1, 128] as const;

export interface ContactShadowArgs {
  readonly light_dir_deg: number;
  readonly contact_strength: number;
  readonly cast_strength: number;
  readonly cast_length_px: number;
  readonly softness_px: number;
  readonly components: 'all';
}

export function isShadowPresetId(value: string): value is ShadowPresetId {
  return Object.hasOwn(SHADOW_PRESETS, value);
}

/**
 * Resolves a preset for one canvas, in canvas pixels; `null` for `none`.
 * Canvases above `SHADOW_HELPER_MAX_PIXELS` are solved on a reduced grid by
 * the caller's child process (see the constant).
 */
export function resolveShadowArgs(preset: ShadowPreset, canvas: Size): ContactShadowArgs | null {
  if (preset.kind === 'none') return null;
  if (!(canvas.width >= 1 && canvas.height >= 1)) throw new RangeError('Shadow canvas must be at least 1×1.');
  const longest = Math.max(canvas.width, canvas.height);
  const softness = Math.round(preset.softnessFraction * longest * 100) / 100;
  return {
    light_dir_deg: preset.lightDirDeg,
    contact_strength: preset.contactStrength,
    cast_strength: preset.castStrength,
    cast_length_px: Math.round(preset.castLengthFraction * longest),
    softness_px: Math.min(SOFTNESS_RANGE[1], Math.max(SOFTNESS_RANGE[0], softness)),
    components: 'all',
  };
}

const PRESET_JSON_BUDGET = { maxDepth: 4, maxNodes: 64, maxStringCodeUnits: 512, maxUtf8Bytes: 2048 } as const;

/** The canonical (sorted-key) JSON the hash covers: the preset, plus the resolved arguments when a canvas is given. */
export function canonicalPresetValue(preset: ShadowPreset, canvas?: Size): Record<string, unknown> {
  return canvas
    ? { preset: { ...preset }, canvas: { width: canvas.width, height: canvas.height }, args: resolveShadowArgs(preset, canvas) }
    : { preset: { ...preset } };
}

export function canonicalPresetJson(preset: ShadowPreset, canvas?: Size): string {
  return canonicalStableJson(canonicalPresetValue(preset, canvas), PRESET_JSON_BUDGET);
}

/** SHA-256 (hex) of the preset's canonical JSON; every image in a run must carry the same value. */
export function canonicalPresetHash(preset: ShadowPreset, canvas?: Size): Promise<string> {
  return digestCanonicalJson(canonicalPresetValue(preset, canvas), PRESET_JSON_BUDGET);
}
