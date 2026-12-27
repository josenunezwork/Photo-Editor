import { isRecord } from '@/lib/guards';

import { assertAutomationMetadataSafe, utf8AutomationBytes } from './jobs/types';
import { inspectPortableStringSafety } from '@/lib/automation/core/planningGoalSafety';
import { AUTOMATION_PHOTO_ACTIONS, type AutomationRecipe } from '@/lib/automation/recipe/recipeTypes';
import { parseAutomationRecipeJson, validateAutomationRecipe } from '@/lib/automation/recipe/recipeValidation';
import {
  assertLookPresetSnapshotCoverage,
  assertValidLookPresetSnapshots,
  serializeLookPresetSnapshotsCanonical,
  type LookPresetSnapshotV1,
} from './lookPresetSnapshots';
import { countNoun } from '@/lib/shell/copyFormat';
import { fnv1a64 } from '@/lib/automation/core/fnv1a64';

export const AI_TREATMENT_PLAN_ARTIFACT_KIND = 'gimpshop-ai-treatment-plan' as const;
/** v2 expands the immutable treatment grammar to witnessed text/canvas mutations. */
export const AI_TREATMENT_PLAN_ARTIFACT_VERSION = 3 as const;
export const AI_TREATMENT_LEGACY_PLAN_ARTIFACT_VERSION = 2 as const;
export const AI_TREATMENT_MAX_PROJECT_DIMENSION = 16_384;
/** RGBA8 allocation/replay ceiling; dimensions are checked with safe integer arithmetic. */
export const AI_TREATMENT_MAX_RGBA8_BYTES = 512 * 1024 * 1024;

// Audited, immutable snapshots. Deliberately do not derive this parser policy
// from OP_PRESETS: editor presets may evolve, while a portable plan must retain
// exactly the semantics a reviewer approved. The coverage test requires every
// built-in preset to be explicitly carried here or deliberately excluded.
const PORTABLE_LOOK_POLICY_SNAPSHOTS: readonly LookPresetSnapshotV1[] = [
  { schemaVersion: 2, opEngineVersion: 'op-registry-v3', id: 'vivid', label: 'Vivid', nodes: [{ type: 'hue-saturation', params: { hue: [0, 0, 0, 0, 0, 0, 0], saturation: [0.05, -0.09, -0.05, 0.28, 0.34, 0.34, 0.26], lightness: [0, 0, 0, 0, 0, 0, 0], overlap: 0.5, smoothRanges: 1 }, opacity: 1, enabled: true }, { type: 'clarity', params: { amount: 0.22, radius: 36 }, opacity: 1, enabled: true }, { type: 'curves', params: { space: 'perceptual', curves: { value: [{ id: 'vivid-v-0', x: 0, y: 0.012 }, { id: 'vivid-v-1', x: 0.18, y: 0.13 }, { id: 'vivid-v-2', x: 0.46, y: 0.44 }, { id: 'vivid-v-3', x: 0.74, y: 0.778 }, { id: 'vivid-v-4', x: 0.88, y: 0.875 }, { id: 'vivid-v-5', x: 0.95, y: 0.928 }, { id: 'vivid-v-6', x: 1, y: 0.99 }], red: [{ id: 'vivid-r-0', x: 0, y: 0 }, { id: 'vivid-r-1', x: 1, y: 1 }], green: [{ id: 'vivid-g-0', x: 0, y: 0 }, { id: 'vivid-g-1', x: 1, y: 1 }], blue: [{ id: 'vivid-b-0', x: 0, y: 0 }, { id: 'vivid-b-1', x: 1, y: 1 }], alpha: [{ id: 'vivid-a-0', x: 0, y: 0 }, { id: 'vivid-a-1', x: 1, y: 1 }] } }, opacity: 1, enabled: true }] },
  { schemaVersion: 2, opEngineVersion: 'op-registry-v3', id: 'dramatic', label: 'Dramatic', nodes: [{ type: 'sharpen', params: { stdDev: 0.9, scale: 0.7, threshold: 0 }, opacity: 1, enabled: true }, { type: 'curves', params: { space: 'perceptual', curves: { value: [{ id: 'dramatic-v-0', x: 0, y: 0.018 }, { id: 'dramatic-v-1', x: 0.16, y: 0.118 }, { id: 'dramatic-v-2', x: 0.38, y: 0.32 }, { id: 'dramatic-v-3', x: 0.7, y: 0.74 }, { id: 'dramatic-v-4', x: 0.9, y: 0.915 }, { id: 'dramatic-v-5', x: 1, y: 0.992 }], red: [{ id: 'dramatic-r-0', x: 0, y: 0 }, { id: 'dramatic-r-1', x: 1, y: 1 }], green: [{ id: 'dramatic-g-0', x: 0, y: 0 }, { id: 'dramatic-g-1', x: 1, y: 1 }], blue: [{ id: 'dramatic-b-0', x: 0, y: 0 }, { id: 'dramatic-b-1', x: 1, y: 1 }], alpha: [{ id: 'dramatic-a-0', x: 0, y: 0 }, { id: 'dramatic-a-1', x: 1, y: 1 }] } }, opacity: 1, enabled: true }, { type: 'vibrance', params: { vibrance: 0.16, saturation: -0.04 }, opacity: 1, enabled: true }, { type: 'vignette', params: { amount: -0.42, midpoint: 0.52, roundness: 0.5, feather: 0.5, centerX: 0.5, centerY: 0.5, radiusX: 1, radiusY: 1 }, opacity: 1, enabled: true }] },
  { schemaVersion: 2, opEngineVersion: 'op-registry-v3', id: 'warm-sunset', label: 'Warm Sunset', nodes: [{ type: 'color-balance', params: { cyanRed: [0.03, 0.05, 0.08], magentaGreen: [-0.01, -0.01, -0.02], yellowBlue: [-0.03, -0.06, -0.11], preserveLuminosity: true }, opacity: 1, enabled: true }, { type: 'curves', params: { space: 'perceptual', curves: { value: [{ id: 'warm-sunset-v-0', x: 0, y: 0.02 }, { id: 'warm-sunset-v-1', x: 0.25, y: 0.24 }, { id: 'warm-sunset-v-2', x: 0.55, y: 0.57 }, { id: 'warm-sunset-v-3', x: 0.86, y: 0.86 }, { id: 'warm-sunset-v-4', x: 1, y: 0.975 }], red: [{ id: 'warm-sunset-r-0', x: 0, y: 0.006 }, { id: 'warm-sunset-r-1', x: 0.5, y: 0.51 }, { id: 'warm-sunset-r-2', x: 0.92, y: 0.935 }, { id: 'warm-sunset-r-3', x: 1, y: 0.982 }], green: [{ id: 'warm-sunset-g-0', x: 0, y: 0 }, { id: 'warm-sunset-g-1', x: 1, y: 1 }], blue: [{ id: 'warm-sunset-b-0', x: 0, y: 0.005 }, { id: 'warm-sunset-b-1', x: 0.5, y: 0.478 }, { id: 'warm-sunset-b-2', x: 0.92, y: 0.892 }, { id: 'warm-sunset-b-3', x: 1, y: 0.94 }], alpha: [{ id: 'warm-sunset-a-0', x: 0, y: 0 }, { id: 'warm-sunset-a-1', x: 1, y: 1 }] } }, opacity: 1, enabled: true }, { type: 'vibrance', params: { vibrance: 0.04, saturation: -0.05 }, opacity: 1, enabled: true }, { type: 'vignette', params: { amount: -0.28, midpoint: 0.5, roundness: 0.5, feather: 0.6, centerX: 0.5, centerY: 0.5, radiusX: 1, radiusY: 1 }, opacity: 1, enabled: true }] },
  { schemaVersion: 2, opEngineVersion: 'op-registry-v3', id: 'cool-cinema', label: 'Cool Cinematic', nodes: [{ type: 'color-balance', params: { cyanRed: [-0.12, 0.01, 0.03], magentaGreen: [0.01, 0, 0], yellowBlue: [0.11, -0.01, -0.03], preserveLuminosity: true }, opacity: 1, enabled: true }, { type: 'curves', params: { space: 'perceptual', curves: { value: [{ id: 'cool-cinema-v-0', x: 0, y: 0.024 }, { id: 'cool-cinema-v-1', x: 0.24, y: 0.215 }, { id: 'cool-cinema-v-2', x: 0.55, y: 0.555 }, { id: 'cool-cinema-v-3', x: 0.84, y: 0.85 }, { id: 'cool-cinema-v-4', x: 1, y: 0.985 }], red: [{ id: 'cool-cinema-r-0', x: 0, y: 0.005 }, { id: 'cool-cinema-r-1', x: 0.28, y: 0.265 }, { id: 'cool-cinema-r-2', x: 0.58, y: 0.585 }, { id: 'cool-cinema-r-3', x: 1, y: 0.992 }], green: [{ id: 'cool-cinema-g-0', x: 0, y: 0 }, { id: 'cool-cinema-g-1', x: 1, y: 0.99 }], blue: [{ id: 'cool-cinema-b-0', x: 0, y: 0.045 }, { id: 'cool-cinema-b-1', x: 0.3, y: 0.325 }, { id: 'cool-cinema-b-2', x: 0.6, y: 0.6 }, { id: 'cool-cinema-b-3', x: 1, y: 0.985 }], alpha: [{ id: 'cool-cinema-a-0', x: 0, y: 0 }, { id: 'cool-cinema-a-1', x: 1, y: 1 }] } }, opacity: 1, enabled: true }, { type: 'vibrance', params: { vibrance: 0.1, saturation: -0.02 }, opacity: 1, enabled: true }, { type: 'vignette', params: { amount: -0.32, midpoint: 0.5, roundness: 0.5, feather: 0.55, centerX: 0.5, centerY: 0.5, radiusX: 1, radiusY: 1 }, opacity: 1, enabled: true }] },
  { schemaVersion: 2, opEngineVersion: 'op-registry-v3', id: 'vintage', label: 'Vintage', nodes: [{ type: 'gradient-map', params: { gradient: { stops: [{ id: 'vintage-shadow', offset: 0, color: '#241a14', opacity: 1 }, { id: 'vintage-highlight', offset: 1, color: '#efe2c0', opacity: 1 }] } }, opacity: 0.45, enabled: true }, { type: 'color-temperature', params: { temperature: 0.25, tint: 0 }, opacity: 1, enabled: true }, { type: 'vignette', params: { amount: -0.4, midpoint: 0.5, roundness: 0.5, feather: 0.5, centerX: 0.5, centerY: 0.5, radiusX: 1, radiusY: 1 }, opacity: 1, enabled: true }, { type: 'noise-rgb', params: { red: 0.012, green: 0.012, blue: 0.012, alpha: 0, gaussian: true, independent: true, correlated: false, linear: true, seed: 180 }, opacity: 0.25, enabled: true }] },
  { schemaVersion: 1, opEngineVersion: 'op-registry-v1', id: 'matte-fade', label: 'Matte Fade', nodes: [{ type: 'brightness-contrast', params: { brightness: 0.05, contrast: -0.12 }, opacity: 1, enabled: true }, { type: 'vibrance', params: { vibrance: 0, saturation: -0.18 }, opacity: 1, enabled: true }, { type: 'color-temperature', params: { temperature: 0.1, tint: 0.05 }, opacity: 1, enabled: true }] },
  { schemaVersion: 2, opEngineVersion: 'op-registry-v3', id: 'portra-soft', label: 'Portra Soft', nodes: [{ type: 'exposure', params: { blackLevel: 0, exposure: 0.05 }, opacity: 0.85, enabled: true }, { type: 'curves', params: { space: 'perceptual', curves: { value: [{ id: 'portra-soft-v-0', x: 0, y: 0.042 }, { id: 'portra-soft-v-1', x: 0.25, y: 0.28 }, { id: 'portra-soft-v-2', x: 0.55, y: 0.59 }, { id: 'portra-soft-v-3', x: 0.85, y: 0.865 }, { id: 'portra-soft-v-4', x: 1, y: 0.978 }], red: [{ id: 'portra-soft-r-0', x: 0, y: 0.02 }, { id: 'portra-soft-r-1', x: 0.5, y: 0.525 }, { id: 'portra-soft-r-2', x: 1, y: 0.995 }], green: [{ id: 'portra-soft-g-0', x: 0, y: 0.015 }, { id: 'portra-soft-g-1', x: 0.5, y: 0.505 }, { id: 'portra-soft-g-2', x: 1, y: 0.975 }], blue: [{ id: 'portra-soft-b-0', x: 0, y: 0.025 }, { id: 'portra-soft-b-1', x: 0.5, y: 0.48 }, { id: 'portra-soft-b-2', x: 1, y: 0.945 }], alpha: [{ id: 'portra-soft-a-0', x: 0, y: 0 }, { id: 'portra-soft-a-1', x: 1, y: 1 }] } }, opacity: 1, enabled: true }, { type: 'vibrance', params: { vibrance: 0.14, saturation: -0.06 }, opacity: 1, enabled: true }, { type: 'clarity', params: { amount: -0.18, radius: 42 }, opacity: 0.75, enabled: true }, { type: 'film-grain', params: { intensity: 0.07, size: 1.1, monochrome: true, seed: 9259, evenGrain: 1 }, opacity: 0.65, enabled: true }, { type: 'vignette', params: { amount: -0.18, midpoint: 0.58, roundness: 0.45, feather: 0.65, centerX: 0.5, centerY: 0.5, radiusX: 1, radiusY: 1 }, opacity: 1, enabled: true }] },
  { schemaVersion: 2, opEngineVersion: 'op-registry-v3', id: 'bw-film', label: 'B&W Film', nodes: [{ type: 'black-white', params: { red: 0.5, yellow: 0.7, green: 0.5, cyan: 0.5, blue: 0.2, magenta: 0.6 }, opacity: 1, enabled: true }, { type: 'brightness-contrast', params: { brightness: 0, contrast: 0.18 }, opacity: 1, enabled: true }, { type: 'vignette', params: { amount: -0.45, midpoint: 0.55, roundness: 0.5, feather: 0.5, centerX: 0.5, centerY: 0.5, radiusX: 1, radiusY: 1 }, opacity: 1, enabled: true }, { type: 'noise-rgb', params: { red: 0.012, green: 0.012, blue: 0.012, alpha: 0, gaussian: true, independent: true, correlated: false, linear: true, seed: 5416 }, opacity: 0.25, enabled: true }] },
  { schemaVersion: 2, opEngineVersion: 'op-registry-v3', id: 'sepia', label: 'Sepia', nodes: [{ type: 'black-white', params: { red: 0.4, yellow: 0.6, green: 0.4, cyan: 0.5, blue: 0.2, magenta: 0.6 }, opacity: 1, enabled: true }, { type: 'photo-filter', params: { color: '#a06a2c', density: 0.55, preserveLuminosity: true }, opacity: 0.45, enabled: true }] },
  { schemaVersion: 2, opEngineVersion: 'op-registry-v3', id: 'dreamy-glow', label: 'Dreamy Glow', nodes: [{ type: 'clarity', params: { amount: -0.24, radius: 34 }, opacity: 0.65, enabled: true }, { type: 'glow', params: { radius: 18, strength: 0.5, threshold: 0.42 }, opacity: 0.72, enabled: true }, { type: 'curves', params: { space: 'perceptual', curves: { value: [{ id: 'dreamy-glow-v-0', x: 0, y: 0.042 }, { id: 'dreamy-glow-v-1', x: 0.25, y: 0.275 }, { id: 'dreamy-glow-v-2', x: 0.6, y: 0.625 }, { id: 'dreamy-glow-v-3', x: 0.85, y: 0.855 }, { id: 'dreamy-glow-v-4', x: 1, y: 0.975 }], red: [{ id: 'dreamy-glow-r-0', x: 0, y: 0.01 }, { id: 'dreamy-glow-r-1', x: 0.5, y: 0.51 }, { id: 'dreamy-glow-r-2', x: 1, y: 0.995 }], green: [{ id: 'dreamy-glow-g-0', x: 0, y: 0.008 }, { id: 'dreamy-glow-g-1', x: 1, y: 0.982 }], blue: [{ id: 'dreamy-glow-b-0', x: 0, y: 0.016 }, { id: 'dreamy-glow-b-1', x: 1, y: 0.978 }], alpha: [{ id: 'dreamy-glow-a-0', x: 0, y: 0 }, { id: 'dreamy-glow-a-1', x: 1, y: 1 }] } }, opacity: 1, enabled: true }, { type: 'vibrance', params: { vibrance: 0.1, saturation: -0.04 }, opacity: 1, enabled: true }] },
  { schemaVersion: 2, opEngineVersion: 'op-registry-v3', id: 'cross-process', label: 'Cross Process', nodes: [{ type: 'color-balance', params: { cyanRed: [0.06, 0.03, -0.09], magentaGreen: [-0.02, 0.01, 0.04], yellowBlue: [-0.06, 0, 0.1], preserveLuminosity: true }, opacity: 1, enabled: true }, { type: 'curves', params: { space: 'perceptual', curves: { value: [{ id: 'cross-process-v-0', x: 0, y: 0.025 }, { id: 'cross-process-v-1', x: 0.22, y: 0.19 }, { id: 'cross-process-v-2', x: 0.75, y: 0.79 }, { id: 'cross-process-v-3', x: 1, y: 0.965 }], red: [{ id: 'cross-process-r-0', x: 0, y: 0 }, { id: 'cross-process-r-1', x: 1, y: 1 }], green: [{ id: 'cross-process-g-0', x: 0, y: 0 }, { id: 'cross-process-g-1', x: 1, y: 1 }], blue: [{ id: 'cross-process-b-0', x: 0, y: 0.03 }, { id: 'cross-process-b-1', x: 0.5, y: 0.49 }, { id: 'cross-process-b-2', x: 1, y: 0.99 }], alpha: [{ id: 'cross-process-a-0', x: 0, y: 0 }, { id: 'cross-process-a-1', x: 1, y: 1 }] } }, opacity: 1, enabled: true }, { type: 'vibrance', params: { vibrance: 0.06, saturation: -0.06 }, opacity: 1, enabled: true }] },
  { schemaVersion: 2, opEngineVersion: 'op-registry-v3', id: 'teal-orange', label: 'Teal & Orange', nodes: [{ type: 'split-toning', params: { shadowColor: '#0e4a5c', highlightColor: '#f5b87a', balance: -0.05, amount: 0.55 }, opacity: 0.35, enabled: true }, { type: 'curves', params: { space: 'perceptual', curves: { value: [{ id: 'teal-orange-v-0', x: 0, y: 0.02 }, { id: 'teal-orange-v-1', x: 0.22, y: 0.21 }, { id: 'teal-orange-v-2', x: 0.75, y: 0.76 }, { id: 'teal-orange-v-3', x: 1, y: 0.975 }], red: [{ id: 'teal-orange-r-0', x: 0, y: 0 }, { id: 'teal-orange-r-1', x: 0.26, y: 0.245 }, { id: 'teal-orange-r-2', x: 0.55, y: 0.56 }, { id: 'teal-orange-r-3', x: 0.78, y: 0.8 }, { id: 'teal-orange-r-4', x: 1, y: 0.992 }], green: [{ id: 'teal-orange-g-0', x: 0, y: 0 }, { id: 'teal-orange-g-1', x: 0.5, y: 0.5 }, { id: 'teal-orange-g-2', x: 1, y: 0.972 }], blue: [{ id: 'teal-orange-b-0', x: 0, y: 0.045 }, { id: 'teal-orange-b-1', x: 0.26, y: 0.295 }, { id: 'teal-orange-b-2', x: 0.5, y: 0.495 }, { id: 'teal-orange-b-3', x: 0.78, y: 0.74 }, { id: 'teal-orange-b-4', x: 1, y: 0.955 }], alpha: [{ id: 'teal-orange-a-0', x: 0, y: 0 }, { id: 'teal-orange-a-1', x: 1, y: 1 }] } }, opacity: 1, enabled: true }, { type: 'clarity', params: { amount: 0.22, radius: 40 }, opacity: 1, enabled: true }, { type: 'vignette', params: { amount: -0.28, midpoint: 0.5, roundness: 0.5, feather: 0.52, centerX: 0.5, centerY: 0.5, radiusX: 1, radiusY: 1 }, opacity: 1, enabled: true }] },
  { schemaVersion: 2, opEngineVersion: 'op-registry-v3', id: 'bleach-bypass', label: 'Bleach Bypass', nodes: [{ type: 'vibrance', params: { vibrance: 0, saturation: -0.58 }, opacity: 1, enabled: true }, { type: 'clarity', params: { amount: 0.35, radius: 30 }, opacity: 1, enabled: true }, { type: 'curves', params: { space: 'perceptual', curves: { value: [{ id: 'bleach-bypass-v-0', x: 0, y: 0.018 }, { id: 'bleach-bypass-v-1', x: 0.2, y: 0.135 }, { id: 'bleach-bypass-v-2', x: 0.48, y: 0.42 }, { id: 'bleach-bypass-v-3', x: 0.76, y: 0.72 }, { id: 'bleach-bypass-v-4', x: 0.9, y: 0.865 }, { id: 'bleach-bypass-v-5', x: 0.97, y: 0.955 }, { id: 'bleach-bypass-v-6', x: 1, y: 0.992 }], red: [{ id: 'bleach-bypass-r-0', x: 0, y: 0 }, { id: 'bleach-bypass-r-1', x: 1, y: 1 }], green: [{ id: 'bleach-bypass-g-0', x: 0, y: 0 }, { id: 'bleach-bypass-g-1', x: 1, y: 1 }], blue: [{ id: 'bleach-bypass-b-0', x: 0, y: 0.012 }, { id: 'bleach-bypass-b-1', x: 0.48, y: 0.486 }, { id: 'bleach-bypass-b-2', x: 1, y: 0.998 }], alpha: [{ id: 'bleach-bypass-a-0', x: 0, y: 0 }, { id: 'bleach-bypass-a-1', x: 1, y: 1 }] } }, opacity: 1, enabled: true }] },
  { schemaVersion: 2, opEngineVersion: 'op-registry-v3', id: 'clarity-pop', label: 'Clarity Pop', nodes: [{ type: 'shadows-highlights', params: { shadows: 0.28, highlights: -0.22, radius: 0, stopsAtEdges: 1 }, opacity: 1, enabled: true }, { type: 'clarity', params: { amount: 0.55, radius: 44 }, opacity: 1, enabled: true }, { type: 'sharpen', params: { stdDev: 1, scale: 0.6, threshold: 0 }, opacity: 1, enabled: true }, { type: 'curves', params: { space: 'perceptual', curves: { value: [{ id: 'clarity-pop-v-0', x: 0, y: 0.028 }, { id: 'clarity-pop-v-1', x: 0.2, y: 0.165 }, { id: 'clarity-pop-v-2', x: 0.48, y: 0.455 }, { id: 'clarity-pop-v-3', x: 0.76, y: 0.735 }, { id: 'clarity-pop-v-4', x: 0.89, y: 0.85 }, { id: 'clarity-pop-v-5', x: 0.96, y: 0.935 }, { id: 'clarity-pop-v-6', x: 1, y: 0.99 }], red: [{ id: 'clarity-pop-r-0', x: 0, y: 0 }, { id: 'clarity-pop-r-1', x: 1, y: 1 }], green: [{ id: 'clarity-pop-g-0', x: 0, y: 0 }, { id: 'clarity-pop-g-1', x: 1, y: 1 }], blue: [{ id: 'clarity-pop-b-0', x: 0, y: 0 }, { id: 'clarity-pop-b-1', x: 1, y: 1 }], alpha: [{ id: 'clarity-pop-a-0', x: 0, y: 0 }, { id: 'clarity-pop-a-1', x: 1, y: 1 }] } }, opacity: 1, enabled: true }, { type: 'vibrance', params: { vibrance: 0.08, saturation: -0.02 }, opacity: 1, enabled: true }] },
  { schemaVersion: 2, opEngineVersion: 'op-registry-v3', id: 'pencil-sketch', label: 'Pencil Sketch', nodes: [{ type: 'black-white', params: { red: 0.45, yellow: 0.65, green: 0.5, cyan: 0.5, blue: 0.25, magenta: 0.55 }, opacity: 1, enabled: true }, { type: 'sketch', params: { strength: 0.95 }, opacity: 0.78, enabled: true }, { type: 'curves', params: { space: 'perceptual', curves: { value: [{ id: 'pencil-sketch-v-0', x: 0, y: 0.08 }, { id: 'pencil-sketch-v-1', x: 0.4, y: 0.48 }, { id: 'pencil-sketch-v-2', x: 0.8, y: 0.84 }, { id: 'pencil-sketch-v-3', x: 0.86, y: 0.884 }, { id: 'pencil-sketch-v-4', x: 1, y: 1 }], red: [{ id: 'pencil-sketch-r-0', x: 0, y: 0 }, { id: 'pencil-sketch-r-1', x: 1, y: 1 }], green: [{ id: 'pencil-sketch-g-0', x: 0, y: 0 }, { id: 'pencil-sketch-g-1', x: 1, y: 1 }], blue: [{ id: 'pencil-sketch-b-0', x: 0, y: 0.065 }, { id: 'pencil-sketch-b-1', x: 0.5, y: 0.48 }, { id: 'pencil-sketch-b-2', x: 0.86, y: 0.8 }, { id: 'pencil-sketch-b-3', x: 1, y: 1 }], alpha: [{ id: 'pencil-sketch-a-0', x: 0, y: 0 }, { id: 'pencil-sketch-a-1', x: 1, y: 1 }] } }, opacity: 1, enabled: true }] },
  { schemaVersion: 2, opEngineVersion: 'op-registry-v3', id: 'comic-book', label: 'Comic Book', nodes: [{ type: 'vibrance', params: { vibrance: 0.2, saturation: 0.02 }, opacity: 1, enabled: true }, { type: 'comic', params: { levels: 5, edge: 1.45, brightnessSteps: 1 }, opacity: 1, enabled: true }, { type: 'curves', params: { space: 'perceptual', curves: { value: [{ id: 'comic-book-v-0', x: 0, y: 0.035 }, { id: 'comic-book-v-1', x: 0.25, y: 0.21 }, { id: 'comic-book-v-2', x: 0.75, y: 0.78 }, { id: 'comic-book-v-3', x: 0.92, y: 0.935 }, { id: 'comic-book-v-4', x: 1, y: 0.992 }], red: [{ id: 'comic-book-r-0', x: 0, y: 0 }, { id: 'comic-book-r-1', x: 1, y: 1 }], green: [{ id: 'comic-book-g-0', x: 0, y: 0 }, { id: 'comic-book-g-1', x: 1, y: 1 }], blue: [{ id: 'comic-book-b-0', x: 0, y: 0 }, { id: 'comic-book-b-1', x: 1, y: 1 }], alpha: [{ id: 'comic-book-a-0', x: 0, y: 0 }, { id: 'comic-book-a-1', x: 1, y: 1 }] } }, opacity: 1, enabled: true }] },
  { schemaVersion: 2, opEngineVersion: 'op-registry-v3', id: 'oil-painting', label: 'Oil Painting', nodes: [{ type: 'oil-paint', params: { radius: 7 }, opacity: 1, enabled: true }, { type: 'curves', params: { space: 'perceptual', curves: { value: [{ id: 'oil-painting-v-0', x: 0, y: 0.025 }, { id: 'oil-painting-v-1', x: 0.22, y: 0.185 }, { id: 'oil-painting-v-2', x: 0.55, y: 0.57 }, { id: 'oil-painting-v-3', x: 0.86, y: 0.875 }, { id: 'oil-painting-v-4', x: 1, y: 0.985 }], red: [{ id: 'oil-painting-r-0', x: 0, y: 0.012 }, { id: 'oil-painting-r-1', x: 0.5, y: 0.515 }, { id: 'oil-painting-r-2', x: 0.9, y: 0.91 }, { id: 'oil-painting-r-3', x: 1, y: 0.992 }], green: [{ id: 'oil-painting-g-0', x: 0, y: 0.01 }, { id: 'oil-painting-g-1', x: 0.5, y: 0.502 }, { id: 'oil-painting-g-2', x: 0.9, y: 0.902 }, { id: 'oil-painting-g-3', x: 1, y: 0.988 }], blue: [{ id: 'oil-painting-b-0', x: 0, y: 0.008 }, { id: 'oil-painting-b-1', x: 0.5, y: 0.478 }, { id: 'oil-painting-b-2', x: 0.9, y: 0.885 }, { id: 'oil-painting-b-3', x: 1, y: 0.975 }], alpha: [{ id: 'oil-painting-a-0', x: 0, y: 0 }, { id: 'oil-painting-a-1', x: 1, y: 1 }] } }, opacity: 1, enabled: true }, { type: 'vibrance', params: { vibrance: 0.1, saturation: 0 }, opacity: 1, enabled: true }, { type: 'clarity', params: { amount: 0.22, radius: 28 }, opacity: 1, enabled: true }] },
  { schemaVersion: 2, opEngineVersion: 'op-registry-v3', id: 'lomo', label: 'Lomo', nodes: [{ type: 'vibrance', params: { vibrance: 0.14, saturation: 0 }, opacity: 1, enabled: true }, { type: 'curves', params: { space: 'perceptual', curves: { value: [{ id: 'lomo-v-0', x: 0, y: 0.02 }, { id: 'lomo-v-1', x: 0.22, y: 0.18 }, { id: 'lomo-v-2', x: 0.75, y: 0.79 }, { id: 'lomo-v-3', x: 1, y: 0.975 }], red: [{ id: 'lomo-r-0', x: 0, y: 0 }, { id: 'lomo-r-1', x: 1, y: 1 }], green: [{ id: 'lomo-g-0', x: 0, y: 0 }, { id: 'lomo-g-1', x: 1, y: 0.982 }], blue: [{ id: 'lomo-b-0', x: 0, y: 0.04 }, { id: 'lomo-b-1', x: 0.5, y: 0.49 }, { id: 'lomo-b-2', x: 1, y: 0.95 }], alpha: [{ id: 'lomo-a-0', x: 0, y: 0 }, { id: 'lomo-a-1', x: 1, y: 1 }] } }, opacity: 1, enabled: true }, { type: 'light-leak', params: { angle: 35, intensity: 0.72, coverage: 0.48, color: '#ff8a4c' }, opacity: 0.72, enabled: true }, { type: 'vignette', params: { amount: -0.58, midpoint: 0.5, roundness: 0.5, feather: 0.55, centerX: 0.5, centerY: 0.5, radiusX: 1, radiusY: 1 }, opacity: 1, enabled: true }] },
  { schemaVersion: 2, opEngineVersion: 'op-registry-v3', id: 'tilt-shift-mini', label: 'Tilt-Shift Mini', nodes: [{ type: 'hue-saturation', params: { hue: [0, 0, 0, 0, 0, 0, 0], saturation: [0.06, -0.06, -0.02, 0.26, 0.3, 0.3, 0.24], lightness: [0, 0, 0, 0, 0, 0, 0], overlap: 0.5, smoothRanges: 1 }, opacity: 1, enabled: true }, { type: 'curves', params: { space: 'perceptual', curves: { value: [{ id: 'tilt-shift-mini-v-0', x: 0, y: 0.015 }, { id: 'tilt-shift-mini-v-1', x: 0.2, y: 0.15 }, { id: 'tilt-shift-mini-v-2', x: 0.5, y: 0.52 }, { id: 'tilt-shift-mini-v-3', x: 0.8, y: 0.835 }, { id: 'tilt-shift-mini-v-4', x: 0.92, y: 0.93 }, { id: 'tilt-shift-mini-v-5', x: 1, y: 0.992 }], red: [{ id: 'tilt-shift-mini-r-0', x: 0, y: 0 }, { id: 'tilt-shift-mini-r-1', x: 1, y: 1 }], green: [{ id: 'tilt-shift-mini-g-0', x: 0, y: 0 }, { id: 'tilt-shift-mini-g-1', x: 1, y: 1 }], blue: [{ id: 'tilt-shift-mini-b-0', x: 0, y: 0 }, { id: 'tilt-shift-mini-b-1', x: 1, y: 1 }], alpha: [{ id: 'tilt-shift-mini-a-0', x: 0, y: 0 }, { id: 'tilt-shift-mini-a-1', x: 1, y: 1 }] } }, opacity: 1, enabled: true }, { type: 'tilt-shift', params: { blur: 20, center: 0.5, width: 0.22, orientation: 'horizontal' }, opacity: 1, enabled: true }, { type: 'vignette', params: { amount: -0.22, midpoint: 0.52, roundness: 0.5, feather: 0.6, centerX: 0.5, centerY: 0.5, radiusX: 1, radiusY: 1 }, opacity: 1, enabled: true }] },
  { schemaVersion: 2, opEngineVersion: 'op-registry-v3', id: 'cinematic-flare', label: 'Cinematic Flare', nodes: [{ type: 'curves', params: { space: 'perceptual', curves: { value: [{ id: 'cinematic-flare-v-0', x: 0, y: 0.022 }, { id: 'cinematic-flare-v-1', x: 0.28, y: 0.255 }, { id: 'cinematic-flare-v-2', x: 0.6, y: 0.605 }, { id: 'cinematic-flare-v-3', x: 0.88, y: 0.885 }, { id: 'cinematic-flare-v-4', x: 1, y: 0.985 }], red: [{ id: 'cinematic-flare-r-0', x: 0, y: 0 }, { id: 'cinematic-flare-r-1', x: 1, y: 1 }], green: [{ id: 'cinematic-flare-g-0', x: 0, y: 0 }, { id: 'cinematic-flare-g-1', x: 1, y: 1 }], blue: [{ id: 'cinematic-flare-b-0', x: 0, y: 0 }, { id: 'cinematic-flare-b-1', x: 1, y: 1 }], alpha: [{ id: 'cinematic-flare-a-0', x: 0, y: 0 }, { id: 'cinematic-flare-a-1', x: 1, y: 1 }] } }, opacity: 1, enabled: true }, { type: 'split-toning', params: { shadowColor: '#0e3b4a', highlightColor: '#f5b878', balance: 0, amount: 0.55 }, opacity: 0.4, enabled: true }, { type: 'lens-flare', params: { posX: 0.76, posY: 0.24, intensity: 0.5, size: 1.1, color: '#fff0cc', posYFromTop: 1 }, opacity: 0.4, enabled: true }, { type: 'vignette', params: { amount: -0.32, midpoint: 0.5, roundness: 0.5, feather: 0.5, centerX: 0.5, centerY: 0.5, radiusX: 1, radiusY: 1 }, opacity: 1, enabled: true }] },
  { schemaVersion: 2, opEngineVersion: 'op-registry-v3', id: 'retro-dither', label: 'Retro Dither', nodes: [{ type: 'vibrance', params: { vibrance: 0.14, saturation: -0.1 }, opacity: 1, enabled: true }, { type: 'dither', params: { levels: 4 }, opacity: 0.85, enabled: true }, { type: 'curves', params: { space: 'perceptual', curves: { value: [{ id: 'retro-dither-v-0', x: 0, y: 0.06 }, { id: 'retro-dither-v-1', x: 0.5, y: 0.5 }, { id: 'retro-dither-v-2', x: 0.88, y: 0.866 }, { id: 'retro-dither-v-3', x: 1, y: 1 }], red: [{ id: 'retro-dither-r-0', x: 0, y: 0.01 }, { id: 'retro-dither-r-1', x: 0.5, y: 0.51 }, { id: 'retro-dither-r-2', x: 0.88, y: 0.879 }, { id: 'retro-dither-r-3', x: 1, y: 1 }], green: [{ id: 'retro-dither-g-0', x: 0, y: 0.01 }, { id: 'retro-dither-g-1', x: 0.88, y: 0.864 }, { id: 'retro-dither-g-2', x: 1, y: 1 }], blue: [{ id: 'retro-dither-b-0', x: 0, y: 0.025 }, { id: 'retro-dither-b-1', x: 0.5, y: 0.485 }, { id: 'retro-dither-b-2', x: 0.88, y: 0.842 }, { id: 'retro-dither-b-3', x: 1, y: 1 }], alpha: [{ id: 'retro-dither-a-0', x: 0, y: 0 }, { id: 'retro-dither-a-1', x: 1, y: 1 }] } }, opacity: 1, enabled: true }] },
  { schemaVersion: 1, opEngineVersion: 'op-registry-v1', id: 'vintage-sepia', label: 'Vintage Sepia', nodes: [{ type: 'sepia', params: { amount: 0.9 }, opacity: 1, enabled: true }, { type: 'brightness-contrast', params: { brightness: 0, contrast: 0.08 }, opacity: 1, enabled: true }, { type: 'vignette', params: { amount: -0.35, midpoint: 0.55, roundness: 0.5, feather: 0.55 }, opacity: 1, enabled: true }] },
  { schemaVersion: 1, opEngineVersion: 'op-registry-v1', id: 'cyanotype', label: 'Cyanotype', nodes: [{ type: 'tritone', params: { shadow: '#04233f', midtone: '#2f6f9e', highlight: '#d6ebf5', amount: 1 }, opacity: 1, enabled: true }, { type: 'brightness-contrast', params: { brightness: 0, contrast: 0.12 }, opacity: 1, enabled: true }] },
  { schemaVersion: 1, opEngineVersion: 'op-registry-v1', id: 'risograph', label: 'Risograph', nodes: [{ type: 'vibrance', params: { vibrance: 0.3, saturation: 0 }, opacity: 1, enabled: true }, { type: 'tritone', params: { shadow: '#1a1246', midtone: '#e0457b', highlight: '#f7e06a', amount: 0.82 }, opacity: 1, enabled: true }, { type: 'brightness-contrast', params: { brightness: 0, contrast: 0.18 }, opacity: 1, enabled: true }] },
];
/**
 * Superseded audited snapshots: the values these looks carried before the 2026-11-16 retune
 * (the six-photo native review), Cinematic Flare before its flare read Position Y from the top
 * (2026-12-20), the 17 looks retuned for 14-photo visibility/highlight/skin balance (2026-12-26),
 * and Vivid and Tilt-Shift Mini before smooth Hue-Saturation range borders (2026-12-26).
 * A plan reviewed against one of them keeps exactly the semantics
 * its reviewer approved, so they stay admissible on read; new plans are issued the current table.
 * Add a row here, never edit one, whenever a carried look is retuned.
 */
const PORTABLE_LOOK_POLICY_SUPERSEDED_SNAPSHOTS: readonly LookPresetSnapshotV1[] = [
  { schemaVersion: 1, opEngineVersion: 'op-registry-v1', id: 'vintage', label: 'Vintage', nodes: [{ type: 'gradient-map', params: { gradient: { stops: [{ id: 'vintage-shadow', offset: 0, color: '#241a14', opacity: 1 }, { id: 'vintage-highlight', offset: 1, color: '#efe2c0', opacity: 1 }] } }, opacity: 0.45, enabled: true }, { type: 'color-temperature', params: { temperature: 0.25, tint: 0 }, opacity: 1, enabled: true }, { type: 'vignette', params: { amount: -0.4, midpoint: 0.5, roundness: 0.5, feather: 0.5 }, opacity: 1, enabled: true }, { type: 'noise-rgb', params: { red: 0.05, green: 0.05, blue: 0.05, alpha: 0, gaussian: true, independent: true, correlated: false, linear: true, seed: 180 }, opacity: 1, enabled: true }] },
  { schemaVersion: 1, opEngineVersion: 'op-registry-v1', id: 'portra-soft', label: 'Portra Soft', nodes: [{ type: 'exposure', params: { blackLevel: 0.01, exposure: 0.22 }, opacity: 0.85, enabled: true }, { type: 'color-temperature', params: { temperature: 0.18, tint: 0.04 }, opacity: 1, enabled: true }, { type: 'vibrance', params: { vibrance: 0.22, saturation: -0.04 }, opacity: 1, enabled: true }, { type: 'clarity', params: { amount: -0.18, radius: 42 }, opacity: 0.75, enabled: true }, { type: 'film-grain', params: { intensity: 0.08, size: 1.1, monochrome: true, seed: 9259 }, opacity: 0.7, enabled: true }, { type: 'vignette', params: { amount: -0.18, midpoint: 0.58, roundness: 0.45, feather: 0.65 }, opacity: 1, enabled: true }] },
  { schemaVersion: 1, opEngineVersion: 'op-registry-v1', id: 'bw-film', label: 'B&W Film', nodes: [{ type: 'black-white', params: { red: 0.5, yellow: 0.7, green: 0.5, cyan: 0.5, blue: 0.2, magenta: 0.6 }, opacity: 1, enabled: true }, { type: 'brightness-contrast', params: { brightness: 0, contrast: 0.18 }, opacity: 1, enabled: true }, { type: 'vignette', params: { amount: -0.45, midpoint: 0.55, roundness: 0.5, feather: 0.5 }, opacity: 1, enabled: true }, { type: 'noise-rgb', params: { red: 0.06, green: 0.06, blue: 0.06, alpha: 0, gaussian: true, independent: true, correlated: false, linear: true, seed: 5416 }, opacity: 1, enabled: true }] },
  { schemaVersion: 1, opEngineVersion: 'op-registry-v1', id: 'sepia', label: 'Sepia', nodes: [{ type: 'black-white', params: { red: 0.4, yellow: 0.6, green: 0.4, cyan: 0.5, blue: 0.2, magenta: 0.6 }, opacity: 1, enabled: true }, { type: 'photo-filter', params: { color: '#a06a2c', density: 0.55, preserveLuminosity: true }, opacity: 1, enabled: true }] },
  { schemaVersion: 1, opEngineVersion: 'op-registry-v1', id: 'teal-orange', label: 'Teal & Orange', nodes: [{ type: 'split-toning', params: { shadowColor: '#0e3b4a', highlightColor: '#ffb066', balance: 0, amount: 0.6 }, opacity: 1, enabled: true }, { type: 'vibrance', params: { vibrance: 0.2, saturation: 0 }, opacity: 1, enabled: true }, { type: 'clarity', params: { amount: 0.25, radius: 40 }, opacity: 1, enabled: true }, { type: 'vignette', params: { amount: -0.3, midpoint: 0.5, roundness: 0.5, feather: 0.5 }, opacity: 1, enabled: true }] },
  { schemaVersion: 1, opEngineVersion: 'op-registry-v1', id: 'clarity-pop', label: 'Clarity Pop', nodes: [{ type: 'clarity', params: { amount: 0.6, radius: 50 }, opacity: 1, enabled: true }, { type: 'vibrance', params: { vibrance: 0.25, saturation: 0 }, opacity: 1, enabled: true }] },
  { schemaVersion: 1, opEngineVersion: 'op-registry-v1', id: 'oil-painting', label: 'Oil Painting', nodes: [{ type: 'vibrance', params: { vibrance: 0.25, saturation: 0 }, opacity: 1, enabled: true }, { type: 'oil-paint', params: { radius: 4 }, opacity: 1, enabled: true }, { type: 'clarity', params: { amount: 0.2, radius: 30 }, opacity: 1, enabled: true }] },
  { schemaVersion: 1, opEngineVersion: 'op-registry-v1', id: 'cinematic-flare', label: 'Cinematic Flare', nodes: [{ type: 'split-toning', params: { shadowColor: '#0e3b4a', highlightColor: '#ffb066', balance: 0, amount: 0.55 }, opacity: 1, enabled: true }, { type: 'lens-flare', params: { posX: 0.76, posY: 0.24, intensity: 0.85, size: 1.1, color: '#fff0cc' }, opacity: 0.85, enabled: true }, { type: 'vignette', params: { amount: -0.32, midpoint: 0.5, roundness: 0.5, feather: 0.5 }, opacity: 1, enabled: true }] },
  { schemaVersion: 2, opEngineVersion: 'op-registry-v3', id: 'cinematic-flare', label: 'Cinematic Flare', nodes: [{ type: 'split-toning', params: { shadowColor: '#0e3b4a', highlightColor: '#ffb066', balance: 0, amount: 0.55 }, opacity: 0.45, enabled: true }, { type: 'lens-flare', params: { posX: 0.76, posY: 0.24, intensity: 0.55, size: 1.1, color: '#fff0cc' }, opacity: 0.4, enabled: true }, { type: 'vignette', params: { amount: -0.32, midpoint: 0.5, roundness: 0.5, feather: 0.5, centerX: 0.5, centerY: 0.5, radiusX: 1, radiusY: 1 }, opacity: 1, enabled: true }] },
  { schemaVersion: 1, opEngineVersion: 'op-registry-v1', id: 'vivid', label: 'Vivid', nodes: [{ type: 'vibrance', params: { vibrance: 0.4, saturation: 0.1 }, opacity: 1, enabled: true }, { type: 'brightness-contrast', params: { brightness: 0, contrast: 0.12 }, opacity: 1, enabled: true }] },
  { schemaVersion: 1, opEngineVersion: 'op-registry-v1', id: 'dramatic', label: 'Dramatic', nodes: [{ type: 'brightness-contrast', params: { brightness: 0, contrast: 0.22 }, opacity: 1, enabled: true }, { type: 'vibrance', params: { vibrance: 0.25, saturation: 0 }, opacity: 1, enabled: true }, { type: 'sharpen', params: { stdDev: 0.9, scale: 0.8, threshold: 0 }, opacity: 1, enabled: true }, { type: 'vignette', params: { amount: -0.4, midpoint: 0.55, roundness: 0.5, feather: 0.5 }, opacity: 1, enabled: true }] },
  { schemaVersion: 1, opEngineVersion: 'op-registry-v1', id: 'warm-sunset', label: 'Warm Sunset', nodes: [{ type: 'color-temperature', params: { temperature: 0.5, tint: 0.1 }, opacity: 1, enabled: true }, { type: 'vibrance', params: { vibrance: 0.3, saturation: 0 }, opacity: 1, enabled: true }, { type: 'vignette', params: { amount: -0.3, midpoint: 0.5, roundness: 0.5, feather: 0.6 }, opacity: 1, enabled: true }] },
  { schemaVersion: 1, opEngineVersion: 'op-registry-v1', id: 'cool-cinema', label: 'Cool Cinematic', nodes: [{ type: 'color-balance', params: { cyanRed: [-0.15, 0, 0.12], magentaGreen: [0, 0, 0], yellowBlue: [0.2, 0.05, -0.12], preserveLuminosity: true }, opacity: 1, enabled: true }, { type: 'vibrance', params: { vibrance: 0.15, saturation: -0.1 }, opacity: 1, enabled: true }, { type: 'vignette', params: { amount: -0.35, midpoint: 0.5, roundness: 0.5, feather: 0.5 }, opacity: 1, enabled: true }] },
  { schemaVersion: 2, opEngineVersion: 'op-registry-v3', id: 'portra-soft', label: 'Portra Soft', nodes: [{ type: 'exposure', params: { blackLevel: 0, exposure: 0.22 }, opacity: 0.85, enabled: true }, { type: 'color-temperature', params: { temperature: 0.18, tint: 0.04 }, opacity: 1, enabled: true }, { type: 'vibrance', params: { vibrance: 0.22, saturation: -0.04 }, opacity: 1, enabled: true }, { type: 'clarity', params: { amount: -0.18, radius: 42 }, opacity: 0.75, enabled: true }, { type: 'film-grain', params: { intensity: 0.08, size: 1.1, monochrome: true, seed: 9259 }, opacity: 0.7, enabled: true }, { type: 'vignette', params: { amount: -0.18, midpoint: 0.58, roundness: 0.45, feather: 0.65, centerX: 0.5, centerY: 0.5, radiusX: 1, radiusY: 1 }, opacity: 1, enabled: true }] },
  { schemaVersion: 1, opEngineVersion: 'op-registry-v1', id: 'dreamy-glow', label: 'Dreamy Glow', nodes: [{ type: 'glow', params: { radius: 14, strength: 0.8, threshold: 0.35 }, opacity: 1, enabled: true }, { type: 'vibrance', params: { vibrance: 0.2, saturation: 0 }, opacity: 1, enabled: true }] },
  { schemaVersion: 1, opEngineVersion: 'op-registry-v1', id: 'cross-process', label: 'Cross Process', nodes: [{ type: 'color-balance', params: { cyanRed: [0.1, 0.05, -0.1], magentaGreen: [-0.05, 0.02, 0.06], yellowBlue: [-0.12, 0, 0.15], preserveLuminosity: true }, opacity: 1, enabled: true }, { type: 'vibrance', params: { vibrance: 0.35, saturation: 0.1 }, opacity: 1, enabled: true }, { type: 'brightness-contrast', params: { brightness: 0, contrast: 0.15 }, opacity: 1, enabled: true }] },
  { schemaVersion: 2, opEngineVersion: 'op-registry-v3', id: 'teal-orange', label: 'Teal & Orange', nodes: [{ type: 'split-toning', params: { shadowColor: '#0e3b4a', highlightColor: '#ffb066', balance: 0, amount: 0.6 }, opacity: 0.45, enabled: true }, { type: 'vibrance', params: { vibrance: 0.2, saturation: 0 }, opacity: 1, enabled: true }, { type: 'clarity', params: { amount: 0.25, radius: 40 }, opacity: 1, enabled: true }, { type: 'vignette', params: { amount: -0.3, midpoint: 0.5, roundness: 0.5, feather: 0.5, centerX: 0.5, centerY: 0.5, radiusX: 1, radiusY: 1 }, opacity: 1, enabled: true }] },
  { schemaVersion: 1, opEngineVersion: 'op-registry-v1', id: 'bleach-bypass', label: 'Bleach Bypass', nodes: [{ type: 'vibrance', params: { vibrance: 0, saturation: -0.55 }, opacity: 1, enabled: true }, { type: 'brightness-contrast', params: { brightness: 0, contrast: 0.3 }, opacity: 1, enabled: true }, { type: 'clarity', params: { amount: 0.4, radius: 30 }, opacity: 1, enabled: true }] },
  { schemaVersion: 2, opEngineVersion: 'op-registry-v3', id: 'clarity-pop', label: 'Clarity Pop', nodes: [{ type: 'brightness-contrast', params: { brightness: 0, contrast: 0.12 }, opacity: 1, enabled: true }, { type: 'clarity', params: { amount: 0.6, radius: 50 }, opacity: 1, enabled: true }, { type: 'vibrance', params: { vibrance: 0.25, saturation: 0 }, opacity: 1, enabled: true }] },
  { schemaVersion: 1, opEngineVersion: 'op-registry-v1', id: 'pencil-sketch', label: 'Pencil Sketch', nodes: [{ type: 'brightness-contrast', params: { brightness: 0, contrast: 0.1 }, opacity: 1, enabled: true }, { type: 'sketch', params: { strength: 2.2 }, opacity: 1, enabled: true }] },
  { schemaVersion: 1, opEngineVersion: 'op-registry-v1', id: 'comic-book', label: 'Comic Book', nodes: [{ type: 'vibrance', params: { vibrance: 0.35, saturation: 0.12 }, opacity: 1, enabled: true }, { type: 'comic', params: { levels: 5, edge: 2.4 }, opacity: 1, enabled: true }] },
  { schemaVersion: 2, opEngineVersion: 'op-registry-v3', id: 'oil-painting', label: 'Oil Painting', nodes: [{ type: 'brightness-contrast', params: { brightness: 0, contrast: 0.1 }, opacity: 1, enabled: true }, { type: 'vibrance', params: { vibrance: 0.25, saturation: 0 }, opacity: 1, enabled: true }, { type: 'oil-paint', params: { radius: 6 }, opacity: 1, enabled: true }, { type: 'clarity', params: { amount: 0.2, radius: 30 }, opacity: 1, enabled: true }] },
  { schemaVersion: 1, opEngineVersion: 'op-registry-v1', id: 'lomo', label: 'Lomo', nodes: [{ type: 'vibrance', params: { vibrance: 0.4, saturation: 0.12 }, opacity: 1, enabled: true }, { type: 'brightness-contrast', params: { brightness: 0, contrast: 0.18 }, opacity: 1, enabled: true }, { type: 'light-leak', params: { angle: 35, intensity: 1, coverage: 0.5, color: '#ff7a3c' }, opacity: 0.8, enabled: true }, { type: 'vignette', params: { amount: -0.6, midpoint: 0.5, roundness: 0.5, feather: 0.55 }, opacity: 1, enabled: true }] },
  { schemaVersion: 1, opEngineVersion: 'op-registry-v1', id: 'tilt-shift-mini', label: 'Tilt-Shift Mini', nodes: [{ type: 'vibrance', params: { vibrance: 0.45, saturation: 0.25 }, opacity: 1, enabled: true }, { type: 'brightness-contrast', params: { brightness: 0, contrast: 0.16 }, opacity: 1, enabled: true }, { type: 'tilt-shift', params: { blur: 16, center: 0.5, width: 0.24, orientation: 'horizontal' }, opacity: 1, enabled: true }] },
  { schemaVersion: 2, opEngineVersion: 'op-registry-v3', id: 'cinematic-flare', label: 'Cinematic Flare', nodes: [{ type: 'split-toning', params: { shadowColor: '#0e3b4a', highlightColor: '#ffb066', balance: 0, amount: 0.55 }, opacity: 0.45, enabled: true }, { type: 'lens-flare', params: { posX: 0.76, posY: 0.24, intensity: 0.55, size: 1.1, color: '#fff0cc', posYFromTop: 1 }, opacity: 0.4, enabled: true }, { type: 'vignette', params: { amount: -0.32, midpoint: 0.5, roundness: 0.5, feather: 0.5, centerX: 0.5, centerY: 0.5, radiusX: 1, radiusY: 1 }, opacity: 1, enabled: true }] },
  { schemaVersion: 1, opEngineVersion: 'op-registry-v1', id: 'retro-dither', label: 'Retro Dither', nodes: [{ type: 'brightness-contrast', params: { brightness: 0, contrast: 0.12 }, opacity: 1, enabled: true }, { type: 'vibrance', params: { vibrance: 0.2, saturation: 0 }, opacity: 1, enabled: true }, { type: 'dither', params: { levels: 4 }, opacity: 1, enabled: true }] },
  { schemaVersion: 2, opEngineVersion: 'op-registry-v3', id: 'pencil-sketch', label: 'Pencil Sketch', nodes: [{ type: 'black-white', params: { red: 0.45, yellow: 0.65, green: 0.5, cyan: 0.5, blue: 0.25, magenta: 0.55 }, opacity: 1, enabled: true }, { type: 'sketch', params: { strength: 0.95 }, opacity: 0.78, enabled: true }, { type: 'curves', params: { space: 'perceptual', curves: { value: [{ id: 'pencil-sketch-v-0', x: 0, y: 0.08 }, { id: 'pencil-sketch-v-1', x: 0.4, y: 0.48 }, { id: 'pencil-sketch-v-2', x: 0.8, y: 0.84 }, { id: 'pencil-sketch-v-3', x: 1, y: 0.935 }], red: [{ id: 'pencil-sketch-r-0', x: 0, y: 0 }, { id: 'pencil-sketch-r-1', x: 1, y: 1 }], green: [{ id: 'pencil-sketch-g-0', x: 0, y: 0 }, { id: 'pencil-sketch-g-1', x: 1, y: 1 }], blue: [{ id: 'pencil-sketch-b-0', x: 0, y: 0.065 }, { id: 'pencil-sketch-b-1', x: 0.5, y: 0.48 }, { id: 'pencil-sketch-b-2', x: 1, y: 0.905 }], alpha: [{ id: 'pencil-sketch-a-0', x: 0, y: 0 }, { id: 'pencil-sketch-a-1', x: 1, y: 1 }] } }, opacity: 1, enabled: true }] },
  { schemaVersion: 2, opEngineVersion: 'op-registry-v3', id: 'retro-dither', label: 'Retro Dither', nodes: [{ type: 'vibrance', params: { vibrance: 0.14, saturation: -0.1 }, opacity: 1, enabled: true }, { type: 'dither', params: { levels: 4 }, opacity: 0.85, enabled: true }, { type: 'curves', params: { space: 'perceptual', curves: { value: [{ id: 'retro-dither-v-0', x: 0, y: 0.06 }, { id: 'retro-dither-v-1', x: 0.5, y: 0.5 }, { id: 'retro-dither-v-2', x: 1, y: 0.985 }], red: [{ id: 'retro-dither-r-0', x: 0, y: 0.01 }, { id: 'retro-dither-r-1', x: 0.5, y: 0.51 }, { id: 'retro-dither-r-2', x: 1, y: 0.995 }], green: [{ id: 'retro-dither-g-0', x: 0, y: 0.01 }, { id: 'retro-dither-g-1', x: 1, y: 0.98 }], blue: [{ id: 'retro-dither-b-0', x: 0, y: 0.025 }, { id: 'retro-dither-b-1', x: 0.5, y: 0.485 }, { id: 'retro-dither-b-2', x: 1, y: 0.955 }], alpha: [{ id: 'retro-dither-a-0', x: 0, y: 0 }, { id: 'retro-dither-a-1', x: 1, y: 1 }] } }, opacity: 1, enabled: true }] },
  { schemaVersion: 2, opEngineVersion: 'op-registry-v3', id: 'vivid', label: 'Vivid', nodes: [{ type: 'hue-saturation', params: { hue: [0, 0, 0, 0, 0, 0, 0], saturation: [0.05, -0.09, -0.05, 0.28, 0.34, 0.34, 0.26], lightness: [0, 0, 0, 0, 0, 0, 0], overlap: 0.5 }, opacity: 1, enabled: true }, { type: 'clarity', params: { amount: 0.22, radius: 36 }, opacity: 1, enabled: true }, { type: 'curves', params: { space: 'perceptual', curves: { value: [{ id: 'vivid-v-0', x: 0, y: 0.012 }, { id: 'vivid-v-1', x: 0.18, y: 0.13 }, { id: 'vivid-v-2', x: 0.46, y: 0.44 }, { id: 'vivid-v-3', x: 0.74, y: 0.778 }, { id: 'vivid-v-4', x: 0.88, y: 0.875 }, { id: 'vivid-v-5', x: 0.95, y: 0.928 }, { id: 'vivid-v-6', x: 1, y: 0.99 }], red: [{ id: 'vivid-r-0', x: 0, y: 0 }, { id: 'vivid-r-1', x: 1, y: 1 }], green: [{ id: 'vivid-g-0', x: 0, y: 0 }, { id: 'vivid-g-1', x: 1, y: 1 }], blue: [{ id: 'vivid-b-0', x: 0, y: 0 }, { id: 'vivid-b-1', x: 1, y: 1 }], alpha: [{ id: 'vivid-a-0', x: 0, y: 0 }, { id: 'vivid-a-1', x: 1, y: 1 }] } }, opacity: 1, enabled: true }] },
  { schemaVersion: 2, opEngineVersion: 'op-registry-v3', id: 'tilt-shift-mini', label: 'Tilt-Shift Mini', nodes: [{ type: 'hue-saturation', params: { hue: [0, 0, 0, 0, 0, 0, 0], saturation: [0.06, -0.06, -0.02, 0.26, 0.3, 0.3, 0.24], lightness: [0, 0, 0, 0, 0, 0, 0], overlap: 0.5 }, opacity: 1, enabled: true }, { type: 'curves', params: { space: 'perceptual', curves: { value: [{ id: 'tilt-shift-mini-v-0', x: 0, y: 0.015 }, { id: 'tilt-shift-mini-v-1', x: 0.2, y: 0.15 }, { id: 'tilt-shift-mini-v-2', x: 0.5, y: 0.52 }, { id: 'tilt-shift-mini-v-3', x: 0.8, y: 0.835 }, { id: 'tilt-shift-mini-v-4', x: 0.92, y: 0.93 }, { id: 'tilt-shift-mini-v-5', x: 1, y: 0.992 }], red: [{ id: 'tilt-shift-mini-r-0', x: 0, y: 0 }, { id: 'tilt-shift-mini-r-1', x: 1, y: 1 }], green: [{ id: 'tilt-shift-mini-g-0', x: 0, y: 0 }, { id: 'tilt-shift-mini-g-1', x: 1, y: 1 }], blue: [{ id: 'tilt-shift-mini-b-0', x: 0, y: 0 }, { id: 'tilt-shift-mini-b-1', x: 1, y: 1 }], alpha: [{ id: 'tilt-shift-mini-a-0', x: 0, y: 0 }, { id: 'tilt-shift-mini-a-1', x: 1, y: 1 }] } }, opacity: 1, enabled: true }, { type: 'tilt-shift', params: { blur: 20, center: 0.5, width: 0.22, orientation: 'horizontal' }, opacity: 1, enabled: true }, { type: 'vignette', params: { amount: -0.22, midpoint: 0.52, roundness: 0.5, feather: 0.6, centerX: 0.5, centerY: 0.5, radiusX: 1, radiusY: 1 }, opacity: 1, enabled: true }] },
];
export const AI_TREATMENT_PORTABLE_LOOK_IDS = Object.freeze(PORTABLE_LOOK_POLICY_SNAPSHOTS.map((snapshot) => snapshot.id));
type AiTreatmentPortableLookId = typeof AI_TREATMENT_PORTABLE_LOOK_IDS[number];
const PORTABLE_LOOK_POLICY_BY_ID = new Map<string, Set<string>>();
for (const snapshot of assertValidLookPresetSnapshots([...PORTABLE_LOOK_POLICY_SNAPSHOTS]).concat(
  // Validated one at a time: a superseded row shares its id with the current one.
  PORTABLE_LOOK_POLICY_SUPERSEDED_SNAPSHOTS.flatMap((superseded) => assertValidLookPresetSnapshots([superseded])),
)) {
  const admitted = PORTABLE_LOOK_POLICY_BY_ID.get(snapshot.id) ?? new Set<string>();
  admitted.add(serializeLookPresetSnapshotsCanonical([snapshot]));
  PORTABLE_LOOK_POLICY_BY_ID.set(snapshot.id, admitted);
}

/** Returns a detached immutable-policy snapshot; never resolve an Agent Run look from the mutable editor registry. */
export function aiTreatmentPortableLookSnapshot(id: unknown): LookPresetSnapshotV1 | null {
  if (typeof id !== 'string') return null;
  const snapshot = PORTABLE_LOOK_POLICY_SNAPSHOTS.find((candidate) => candidate.id === id);
  // The audited source table may contain legacy-compatible literals, but its
  // public accessor always returns the current V2 materialization.
  return snapshot ? assertValidLookPresetSnapshots([snapshot])[0] ?? null : null;
}

/** Validates against the closed, versioned audit policy without registry lookup. */
export function validateAiTreatmentPortableLookSnapshots(value: unknown): LookPresetSnapshotV1[] {
  const snapshots = assertValidLookPresetSnapshots(value);
  if (snapshots.length !== 1) throw new Error('Portable AI treatment look plans require exactly one audited snapshot.');
  const snapshot = snapshots[0]!;
  if (!PORTABLE_LOOK_POLICY_BY_ID.get(snapshot.id)?.has(serializeLookPresetSnapshotsCanonical([snapshot]))) {
    throw new Error('Portable AI treatment look snapshot does not match the closed audited policy.');
  }
  return snapshots;
}

const RECIPE_COMMANDS = ['run-recipe-json', 'create-and-run-recipe-json'] as const;
type RecipeCommand = typeof RECIPE_COMMANDS[number];

export interface AiTreatmentPlanToolCallSummary {
  command: RecipeCommand;
  stepCount: number;
  tool: string;
}

/**
 * A small, portable record of a provider's proposed treatment. It deliberately
 * contains recipe metadata only: never source pixels, provider responses, or
 * credentials.
 */
interface AiTreatmentPlanArtifactBase {
  artifactKind: typeof AI_TREATMENT_PLAN_ARTIFACT_KIND;
  createdAt: string;
  goal: string;
  modelLabel: string;
  planFingerprint: string;
  projectId: string;
  projectUpdatedAt: number;
  providerLabel: string;
  recipeSnapshot: AutomationRecipe;
  selectedProjectRefIds: string[];
  toolCallSummaries: AiTreatmentPlanToolCallSummary[];
}

/** Exact legacy format: standard recipes only, intentionally no snapshot field. */
export interface AiTreatmentPlanArtifactV2 extends AiTreatmentPlanArtifactBase {
  version: typeof AI_TREATMENT_LEGACY_PLAN_ARTIFACT_VERSION;
}

/** Current format: snapshots bind portable look recipes to shipped op semantics. */
export interface AiTreatmentPlanArtifactV3 extends AiTreatmentPlanArtifactBase {
  lookPresetSnapshots: LookPresetSnapshotV1[];
  version: typeof AI_TREATMENT_PLAN_ARTIFACT_VERSION;
}

export type AiTreatmentPlanArtifact = AiTreatmentPlanArtifactV2 | AiTreatmentPlanArtifactV3;
type AiTreatmentPlanArtifactUnsigned = Omit<AiTreatmentPlanArtifactV2, 'planFingerprint'> | Omit<AiTreatmentPlanArtifactV3, 'planFingerprint'>;

/** Stable portable snapshot access for consumers that must never consult a mutable preset registry. */
export function aiTreatmentPlanLookPresetSnapshots(artifact: AiTreatmentPlanArtifact): readonly LookPresetSnapshotV1[] {
  if (artifact.version !== AI_TREATMENT_PLAN_ARTIFACT_VERSION) return [];
  return JSON.parse(JSON.stringify(artifact.lookPresetSnapshots)) as LookPresetSnapshotV1[];
}

export type AiTreatmentPlanArtifactInput = Omit<AiTreatmentPlanArtifactBase, 'artifactKind' | 'createdAt' | 'planFingerprint'> & {
  createdAt?: string;
  lookPresetSnapshots?: LookPresetSnapshotV1[];
};

export interface AiTreatmentPlanParseResult {
  artifact: AiTreatmentPlanArtifact | null;
  errors: string[];
}

export interface AiTreatmentRecipeProposal {
  recipe: AutomationRecipe | null;
  summaries: AiTreatmentPlanToolCallSummary[];
  errors: string[];
}

/**
 * Provider-neutral, detached treatment recipe.  This is intentionally not an
 * AiTreatmentPlanArtifact: callers that already have a local, witnessed
 * recipe must not manufacture provider, approval, or project metadata merely
 * to reuse the v3 replay grammar.
 */
export interface AiTreatmentV3DetachedRecipe {
  lookPresetSnapshots: LookPresetSnapshotV1[];
  recipe: AutomationRecipe;
}

export interface AiTreatmentV3DetachedRecipeValidation {
  errors: string[];
  result: AiTreatmentV3DetachedRecipe | null;
}

const DETACHED_RECIPE_MAX_DEPTH = 32;
const DETACHED_RECIPE_MAX_PROPERTIES = 4_096;

/**
 * Safely copies one ordinary JSON tree. This is intentionally stricter than
 * JSON.stringify: no getters, custom prototypes, symbols, cycles, sparse
 * arrays, or toJSON hooks can run at this boundary.
 */
function detachStrictJsonTree(value: unknown, errors: string[]): unknown | null {
  const active = new WeakSet<object>();
  let properties = 0;
  const detach = (entry: unknown, path: string, depth: number): unknown | null => {
    if (depth > DETACHED_RECIPE_MAX_DEPTH) { errors.push(path + ' exceeds the maximum nesting depth.'); return null; }
    if (entry === null || typeof entry === 'boolean' || typeof entry === 'string') return entry;
    if (typeof entry === 'number') {
      if (!Number.isFinite(entry)) errors.push(path + ' must contain finite JSON numbers.');
      return Number.isFinite(entry) ? entry : null;
    }
    if (typeof entry !== 'object') { errors.push(path + ' must contain JSON data only.'); return null; }
    try {
      if (active.has(entry)) { errors.push(path + ' must not contain cycles or shared object references.'); return null; }
      if (Object.getOwnPropertySymbols(entry).length > 0) { errors.push(path + ' must not contain symbol properties.'); return null; }
      active.add(entry);
      if (Array.isArray(entry)) {
        if (Object.getPrototypeOf(entry) !== Array.prototype) { errors.push(path + ' must be a plain dense array.'); active.delete(entry); return null; }
        const keys = Object.keys(entry);
        if (keys.length !== entry.length || !keys.every((key, index) => key === index.toString())) { errors.push(path + ' must be a dense array.'); active.delete(entry); return null; }
        const result: unknown[] = [];
        for (let index = 0; index < entry.length; index += 1) {
          const descriptor = Object.getOwnPropertyDescriptor(entry, index.toString());
          if (!descriptor || !('value' in descriptor) || !descriptor.enumerable || !descriptor.configurable || !descriptor.writable) { errors.push(path + ' must not contain accessors or nonstandard descriptors.'); active.delete(entry); return null; }
          properties += 1;
          if (properties > DETACHED_RECIPE_MAX_PROPERTIES) { errors.push('Detached AI treatment recipe exceeds the property limit.'); active.delete(entry); return null; }
          result.push(detach(descriptor.value, path + '[' + index.toString() + ']', depth + 1));
        }
        active.delete(entry);
        return result;
      }
      if (Object.getPrototypeOf(entry) !== Object.prototype) { errors.push(path + ' must be a plain object.'); active.delete(entry); return null; }
      const result: Record<string, unknown> = {};
      for (const key of Object.keys(entry)) {
        const descriptor = Object.getOwnPropertyDescriptor(entry, key);
        if (!descriptor || !('value' in descriptor) || !descriptor.enumerable || !descriptor.configurable || !descriptor.writable || key === 'toJSON' || key === '__proto__' || key === 'prototype' || key === 'constructor') { errors.push(path + ' must not contain accessors, reserved keys, or nonstandard descriptors.'); active.delete(entry); return null; }
        properties += 1;
        if (properties > DETACHED_RECIPE_MAX_PROPERTIES) { errors.push('Detached AI treatment recipe exceeds the property limit.'); active.delete(entry); return null; }
        result[key] = detach(descriptor.value, path + '.' + key, depth + 1);
      }
      active.delete(entry);
      return result;
    } catch {
      errors.push(path + ' could not be safely detached.');
      return null;
    }
  };
  const detached = detach(value, 'recipe', 0);
  return errors.length === 0 ? detached : null;
}

function detachedStringsAreSafe(value: unknown): boolean {
  if (typeof value === 'string') return inspectPortableStringSafety(value).safe;
  if (Array.isArray(value)) return value.every(detachedStringsAreSafe);
  if (value !== null && typeof value === 'object') return Object.values(value).every(detachedStringsAreSafe);
  return true;
}

const V2_ARTIFACT_KEYS = new Set<string>([
  'artifactKind', 'createdAt', 'goal', 'modelLabel', 'planFingerprint', 'projectId', 'projectUpdatedAt', 'providerLabel', 'recipeSnapshot', 'selectedProjectRefIds', 'toolCallSummaries', 'version',
]);
const V3_ARTIFACT_KEYS = new Set<string>([...V2_ARTIFACT_KEYS, 'lookPresetSnapshots']);
const SUMMARY_KEYS = new Set<keyof AiTreatmentPlanToolCallSummary>(['command', 'stepCount', 'tool']);
const FORBIDDEN_FIELD = /(?:secret|api[-_]?key|token|authorization|credential|password|pixel|base64|data[-_]?url|raw[-_]?response|response[-_]?body|image[-_]?data|thumbnail|blob)/i;
/** Imported artifacts remain bounded even when they include a full recipe snapshot. */
const MAX_PLAN_BYTES = 1024 * 1_024;
const MAX_GOAL_CHARS = 32_768;
const MAX_LABEL_CHARS = 256;
/** Stable project/document identifiers are metadata, never an unbounded payload channel. */
export const AI_TREATMENT_MAX_PROJECT_REF_CHARS = 512;
/** Large projects are supported without permitting unbounded batch metadata. */
export const AI_TREATMENT_MAX_SELECTED_PROJECT_REFS = 1_000;
/** Leaves durable-plan capacity for recipe, audit labels, and fingerprints. */
export const AI_TREATMENT_MAX_SELECTED_PROJECT_REF_CHARS = 256 * 1_024;
const MAX_RECIPE_ID_CHARS = 128;
const MAX_RECIPE_NAME_CHARS = 512;
const MAX_RECIPE_DESCRIPTION_CHARS = 8_192;
const MAX_RECIPE_TAGS = 32;
const MAX_RECIPE_TAG_CHARS = 128;
const MAX_TEXT_CONTENT_CHARS = 16_384;
const MAX_TEXT_NAME_CHARS = 512;
const MAX_RECIPE_STEPS = 64;

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isBoundedString(value: unknown, maximum: number, options: { nonEmpty?: boolean } = {}): value is string {
  return typeof value === 'string'
    && value.length <= maximum
    && (!options.nonEmpty || value.trim().length > 0);
}

function isSafeDisplayText(value: unknown, maximum: number): value is string {
  return isBoundedString(value, maximum, { nonEmpty: true }) && value === value.trim()
    && !/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/.test(value);
}

function normalizeSelectedProjectRefIds(value: unknown, errors: string[]): string[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > AI_TREATMENT_MAX_SELECTED_PROJECT_REFS) {
    errors.push('selectedProjectRefIds must contain 1 to ' + AI_TREATMENT_MAX_SELECTED_PROJECT_REFS.toString() + ' entries.');
    return null;
  }
  const normalized = value.map((ref) => typeof ref === 'string' ? ref.trim() : null);
  if (normalized.some((ref) => ref === null || ref.length === 0 || ref.length > AI_TREATMENT_MAX_PROJECT_REF_CHARS)) {
    errors.push('selectedProjectRefIds must contain non-empty strings of at most ' + AI_TREATMENT_MAX_PROJECT_REF_CHARS.toString() + ' characters.');
    return null;
  }
  const refs = normalized as string[];
  if (new Set(refs).size !== refs.length) {
    errors.push('selectedProjectRefIds must be unique after trimming.');
    return null;
  }
  if (refs.reduce((total, ref) => total + ref.length, 0) > AI_TREATMENT_MAX_SELECTED_PROJECT_REF_CHARS) {
    errors.push('selectedProjectRefIds exceed the ' + AI_TREATMENT_MAX_SELECTED_PROJECT_REF_CHARS.toString() + '-character metadata limit.');
    return null;
  }
  return refs;
}

function hasUnsafeImportedText(value: unknown, path: string, errors: string[]): void {
  if (typeof value === 'string') {
    // Newlines/tabs are intentional only in freeform creative input and
    // executable layer content. All labels, IDs, tags, and persisted display
    // metadata must remain single-line/control-free for safe UI rendering.
    const permitsWhitespace = path === 'goal' || /^recipeSnapshot\.steps\[\d+\]\.text\.content$/.test(path);
    const unsafe = permitsWhitespace
      ? /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/
      : /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;
    if (unsafe.test(value)) errors.push(path + ' contains unsafe control or bidi text.');
    return;
  }
  if (Array.isArray(value)) value.forEach((entry, index) => hasUnsafeImportedText(entry, `${path}[${index}]`, errors));
  else if (isRecord(value)) Object.entries(value).forEach(([key, entry]) => hasUnsafeImportedText(entry, path ? `${path}.${key}` : key, errors));
}

function isCanonicalUtcIso(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return false;
  const timestamp = Date.parse(value);
  return !Number.isNaN(timestamp) && new Date(timestamp).toISOString() === value;
}

function cloneRecipe(recipe: AutomationRecipe): AutomationRecipe {
  return JSON.parse(JSON.stringify(recipe)) as AutomationRecipe;
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  if (isRecord(value)) {
    return '{' + Object.keys(value).sort().map((key) => JSON.stringify(key) + ':' + canonicalJson(value[key])).join(',') + '}';
  }
  return JSON.stringify(value);
}

/** The fields the artifact's fingerprint covers, in their fixed order. */
function fingerprintPayload(artifact: AiTreatmentPlanArtifactUnsigned): Record<string, unknown> {
  return {
    artifactKind: artifact.artifactKind,
    createdAt: artifact.createdAt,
    goal: artifact.goal,
    modelLabel: artifact.modelLabel,
    projectId: artifact.projectId,
    projectUpdatedAt: artifact.projectUpdatedAt,
    providerLabel: artifact.providerLabel,
    recipeSnapshot: artifact.recipeSnapshot,
    selectedProjectRefIds: artifact.selectedProjectRefIds,
    toolCallSummaries: artifact.toolCallSummaries,
    version: artifact.version,
    ...(artifact.version === AI_TREATMENT_PLAN_ARTIFACT_VERSION ? { lookPresetSnapshots: artifact.lookPresetSnapshots } : {}),
  };
}

export function buildAiTreatmentPlanFingerprint(artifact: AiTreatmentPlanArtifactUnsigned): string {
  return 'fnv1a64:' + fnv1a64(canonicalJson(fingerprintPayload(artifact)));
}

function hasForbiddenFields(value: unknown, path: string, errors: string[]): void {
  if (Array.isArray(value)) {
    value.forEach((item, index) => hasForbiddenFields(item, path + '[' + index.toString() + ']', errors));
    return;
  }
  if (!isRecord(value)) return;
  Object.entries(value).forEach(([key, item]) => {
    const fieldPath = path ? path + '.' + key : key;
    if (FORBIDDEN_FIELD.test(key)) errors.push(fieldPath + ' is not permitted in an AI treatment plan.');
    hasForbiddenFields(item, fieldPath, errors);
  });
}

function rejectUnknownKeys(value: unknown, allowed: readonly string[], path: string, errors: string[]): void {
  if (!isRecord(value)) return;
  const extras = Object.keys(value).filter((key) => !allowed.includes(key));
  if (extras.length > 0) errors.push(path + ' contains unsupported fields: ' + extras.join(', ') + '.');
}

function validateStrictRecipeShape(recipe: unknown, errors: string[]): void {
  if (!isRecord(recipe)) return;
  rejectUnknownKeys(recipe, ['id', 'name', 'description', 'loop', 'tags', 'parameters', 'steps'], 'recipeSnapshot', errors);
  if (Array.isArray(recipe.parameters)) {
    recipe.parameters.forEach((parameter, index) => rejectUnknownKeys(parameter, ['id', 'label', 'description', 'defaultValue', 'required'], 'recipeSnapshot.parameters[' + index.toString() + ']', errors));
  }
  if (!Array.isArray(recipe.steps)) return;
  recipe.steps.forEach((step, index) => {
    const path = 'recipeSnapshot.steps[' + index.toString() + ']';
    if (!isRecord(step) || typeof step.type !== 'string') return;
    const keysByType: Record<string, readonly string[]> = {
      'add-text-layer': ['type', 'text'],
      'apply-layer-style-preset': ['type', 'presetId'],
      'apply-look-preset': ['type', 'presetId'],
      'apply-photo-action': ['type', 'action'],
      'apply-text-style-preset': ['type', 'presetId'],
      'export': ['type', 'export'],
      'fit-to-window': ['type'],
      'operator-note': ['type', 'note'],
      'resize-canvas': ['type', 'width', 'height', 'anchor'],
      'set-background-color': ['type', 'color'],
      'set-foreground-color': ['type', 'color'],
    };
    rejectUnknownKeys(step, keysByType[step.type] ?? ['type'], path, errors);
    if (step.type === 'add-text-layer' && isRecord(step.text)) {
      rejectUnknownKeys(step.text, ['align', 'bold', 'color', 'content', 'fontSize', 'italic', 'name', 'position'], path + '.text', errors);
      if (isRecord(step.text.position)) rejectUnknownKeys(step.text.position, ['x', 'y'], path + '.text.position', errors);
    }
    if (step.type === 'export' && isRecord(step.export)) rejectUnknownKeys(step.export, ['background', 'fileSuffix', 'format', 'quality', 'scale'], path + '.export', errors);
  });
}

function validateRecipeTextBounds(recipe: unknown, errors: string[]): void {
  if (!isRecord(recipe)) return;
  const strings: Array<{ key: string; maximum: number; nonEmpty?: boolean }> = [
    { key: 'id', maximum: MAX_RECIPE_ID_CHARS, nonEmpty: true },
    { key: 'name', maximum: MAX_RECIPE_NAME_CHARS, nonEmpty: true },
    { key: 'description', maximum: MAX_RECIPE_DESCRIPTION_CHARS, nonEmpty: true },
  ];
  strings.forEach(({ key, maximum, nonEmpty }) => {
    if (!isBoundedString(recipe[key], maximum, { nonEmpty })) errors.push('recipeSnapshot.' + key + ' must be a ' + (nonEmpty ? 'non-empty ' : '') + 'string of at most ' + maximum.toString() + ' characters.');
  });
  if (!Array.isArray(recipe.tags) || recipe.tags.length > MAX_RECIPE_TAGS || !recipe.tags.every((tag) => isBoundedString(tag, MAX_RECIPE_TAG_CHARS, { nonEmpty: true }))) {
    errors.push('recipeSnapshot.tags must contain at most ' + MAX_RECIPE_TAGS.toString() + ' non-empty strings of at most ' + MAX_RECIPE_TAG_CHARS.toString() + ' characters.');
  }
  if (!Array.isArray(recipe.steps) || recipe.steps.length > MAX_RECIPE_STEPS) {
    errors.push('recipeSnapshot.steps must contain at most ' + countNoun(MAX_RECIPE_STEPS, 'step') + '.');
    return;
  }
  recipe.steps.forEach((step, index) => {
    if (!isRecord(step) || step.type !== 'add-text-layer' || !isRecord(step.text)) return;
    if (!isBoundedString(step.text.content, MAX_TEXT_CONTENT_CHARS, { nonEmpty: true })) {
      errors.push('recipeSnapshot.steps[' + index.toString() + '].text.content must be a non-empty string of at most ' + MAX_TEXT_CONTENT_CHARS.toString() + ' characters.');
    }
    if (step.text.name !== undefined && !isBoundedString(step.text.name, MAX_TEXT_NAME_CHARS, { nonEmpty: true })) {
      errors.push('recipeSnapshot.steps[' + index.toString() + '].text.name must be a non-empty string of at most ' + MAX_TEXT_NAME_CHARS.toString() + ' characters.');
    }
  });
}

function hasTemplateToken(value: unknown): boolean {
  if (typeof value === 'string') return /{{[^}]+}}/.test(value);
  if (Array.isArray(value)) return value.some(hasTemplateToken);
  return isRecord(value) && Object.values(value).some(hasTemplateToken);
}

/**
 * Project treatment runs only retain new exported files. Keep this snapshot
 * deliberately narrower than a general editor recipe so replay cannot discard
 * a transient edit, wait on a UI command, or require values from a vanished form.
 */
export const AI_TREATMENT_MUTATION_STEP_TYPES = ['apply-photo-action', 'add-text-layer', 'resize-canvas'] as const;
export const AI_TREATMENT_UNSAFE_PHOTO_ACTION_IDS = ['content-aware-fill', 'extract-palette', 'match-color-to-below'] as const;

export function aiTreatmentReplaySafeRecipeErrors(recipe: AutomationRecipe, options: { legacyV2?: boolean } = {}): string[] {
  const errors: string[] = [];
  if (recipe.loop !== 'product-cleanup') {
    errors.push('must use the product-cleanup designer loop.');
  }
  if (Object.prototype.hasOwnProperty.call(recipe, 'parameters')) {
    errors.push('must not declare recipe parameters; treatment plans must be fully bound.');
  }
  if (hasTemplateToken(recipe)) errors.push('must not contain unresolved template tokens.');
  const treatmentSteps = recipe.steps.filter((step) => step.type === 'apply-photo-action' || step.type === 'add-text-layer');
  const lookSteps = recipe.steps.filter((step) => step.type === 'apply-look-preset');
  const exportIndexes = recipe.steps.flatMap((step, index) => step.type === 'export' ? [index] : []);
  if (treatmentSteps.length === 0 && lookSteps.length === 0) errors.push('must include one receipt-bearing treatment action or one portable look; resize-canvas alone is not a treatment.');
  if (lookSteps.length > 1) errors.push('must contain exactly one portable look step.');
  if (lookSteps.length === 1 && !AI_TREATMENT_PORTABLE_LOOK_IDS.includes(lookSteps[0]!.presetId as AiTreatmentPortableLookId)) errors.push('must use one supported portable look preset.');
  const unsupported = recipe.steps.find((step) => !AI_TREATMENT_MUTATION_STEP_TYPES.includes(step.type as typeof AI_TREATMENT_MUTATION_STEP_TYPES[number]) && step.type !== 'apply-look-preset' && step.type !== 'export');
  if (unsupported) errors.push('may only contain apply-photo-action, add-text-layer, resize-canvas, apply-look-preset, and export steps; found ' + unsupported.type + '.');
  recipe.steps.forEach((step) => {
    if (step.type === 'apply-photo-action' && AI_TREATMENT_UNSAFE_PHOTO_ACTION_IDS.includes(step.action as typeof AI_TREATMENT_UNSAFE_PHOTO_ACTION_IDS[number])) {
      const action = AUTOMATION_PHOTO_ACTIONS.find((candidate) => candidate.id === step.action);
      errors.push('cannot use ' + (action?.label ?? step.action) + ': it depends on workspace, selection, or another layer.');
    }
    if (step.type === 'add-text-layer') {
      if (step.text.position && (!Number.isSafeInteger(step.text.position.x) || !Number.isSafeInteger(step.text.position.y))) {
        errors.push('add-text-layer position x and y must be safe integer pixel coordinates.');
      }
    }
  });
  if (!options.legacyV2) {
    let phase: 'resize' | 'photo' | 'look' | 'text' = 'resize';
    let resizeCount = 0;
    recipe.steps.forEach((step, index) => {
      if (step.type === 'export') return;
      if (step.type === 'resize-canvas') {
        resizeCount += 1;
        if (resizeCount > 1 || phase !== 'resize') errors.push(`resize-canvas step ${index + 1} must appear at most once and before treatment or text steps.`);
        return;
      }
      if (step.type === 'add-text-layer') {
        if (resizeCount !== 1) errors.push(`add-text-layer step ${index + 1} requires one leading resize-canvas step to normalize target canvases.`);
        phase = 'text';
        return;
      }
      if (step.type === 'apply-photo-action') {
        if (phase === 'look' || phase === 'text') errors.push(`apply-photo-action step ${index + 1} must precede an audited look and add-text-layer steps.`);
        else phase = 'photo';
      }
      if (step.type === 'apply-look-preset') {
        if (phase === 'text') errors.push(`apply-look-preset step ${index + 1} cannot appear after add-text-layer steps.`);
        else phase = 'look';
      }
    });
  } else {
    // Preserve v2's historical ordering where it cannot change the active
    // layer, but refuse a later photo action after text created a new layer.
    let sawText = false;
    recipe.steps.forEach((step, index) => {
      if (step.type === 'add-text-layer') sawText = true;
      if (sawText && step.type === 'apply-photo-action') errors.push(`apply-photo-action step ${index + 1} cannot follow add-text-layer in a legacy v2 plan.`);
      if (sawText && step.type === 'resize-canvas') errors.push(`resize-canvas step ${index + 1} cannot follow add-text-layer in a legacy v2 plan.`);
    });
  }
  recipe.steps.forEach((step, index) => {
    if (step.type !== 'resize-canvas') return;
    if (!Number.isSafeInteger(step.width) || !Number.isSafeInteger(step.height) || step.width < 1 || step.height < 1 || step.width > AI_TREATMENT_MAX_PROJECT_DIMENSION || step.height > AI_TREATMENT_MAX_PROJECT_DIMENSION) {
      errors.push(`resize-canvas step ${index + 1} must use integer dimensions from 1 through ${AI_TREATMENT_MAX_PROJECT_DIMENSION}.`);
      return;
    }
    const pixels = step.width * step.height;
    if (!Number.isSafeInteger(pixels) || pixels > Math.floor(AI_TREATMENT_MAX_RGBA8_BYTES / 4)) errors.push(`resize-canvas step ${index + 1} exceeds the AI treatment RGBA8 pixel budget.`);
  });
  if (!options.legacyV2) {
    const leadingResize = recipe.steps[0]?.type === 'resize-canvas' ? recipe.steps[0] : null;
    if (leadingResize) {
      recipe.steps.forEach((step, index) => {
        if (step.type !== 'add-text-layer' || !step.text.position) return;
        const { x, y } = step.text.position;
        if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x >= leadingResize.width || y >= leadingResize.height) {
          errors.push(`add-text-layer step ${index + 1} position must fit the leading resized canvas.`);
        }
      });
    }
  }
  if (exportIndexes.length !== 1) {
    errors.push('must contain exactly one export step.');
  } else if (exportIndexes[0] !== recipe.steps.length - 1) {
    errors.push('must place its export step after all treatment mutations.');
  } else {
    const exportStep = recipe.steps[exportIndexes[0]!];
    if (exportStep?.type === 'export' && exportStep.export.format !== 'png') {
      errors.push('must create a PNG export.');
    }
    if (exportStep?.type === 'export' && exportStep.export.fileSuffix !== 'ai-treatment') {
      errors.push('must use the ai-treatment export suffix.');
    }
    if (exportStep?.type === 'export' && (Object.keys(exportStep.export).length !== 2 || Object.keys(exportStep.export).some((key) => key !== 'format' && key !== 'fileSuffix'))) {
      errors.push('must use the exact fixed AI treatment PNG export shape without scale, quality, or background overrides.');
    }
  }
  return errors;
}

function validateRecipeSnapshot(value: unknown, errors: string[], options: { legacyV2?: boolean } = {}): AutomationRecipe | null {
  hasForbiddenFields(value, 'recipeSnapshot', errors);
  validateStrictRecipeShape(value, errors);
  validateRecipeTextBounds(value, errors);
  hasUnsafeImportedText(value, 'recipeSnapshot', errors);
  const validation = validateAutomationRecipe(value);
  if (!validation.ok) errors.push(...validation.errors.map((error) => 'recipeSnapshot.' + error));
  if (!validation.ok) return null;
  const recipe = cloneRecipe(value as AutomationRecipe);
  errors.push(...aiTreatmentReplaySafeRecipeErrors(recipe, options).map((error) => 'recipeSnapshot ' + error));
  return recipe;
}

/**
 * Validates the current v3 treatment intersection without coupling it to a
 * provider artifact. The returned objects are JSON-detached so later callers
 * cannot mutate the source recipe or its semantic look snapshots in place.
 */
export function validateAiTreatmentV3DetachedRecipe(
  recipeValue: unknown,
  snapshotValue: unknown,
): AiTreatmentV3DetachedRecipeValidation {
  const errors: string[] = [];
  try {
    const detached = detachStrictJsonTree([recipeValue, snapshotValue], errors);
    if (!Array.isArray(detached) || detached.length !== 2 || errors.length > 0) return { result: null, errors };
    if (utf8AutomationBytes(detached) > MAX_PLAN_BYTES) {
      errors.push('Detached AI treatment recipe exceeds the encoded byte limit.');
    }
    try {
      assertAutomationMetadataSafe(detached, 'Detached AI treatment recipe');
      if (!detachedStringsAreSafe(detached)) throw new Error('Unsafe detached metadata string.');
    } catch {
      errors.push('Detached AI treatment recipe contains forbidden opaque, image, or credential content.');
    }
    const recipe = validateRecipeSnapshot(detached[0], errors);
    let lookPresetSnapshots: LookPresetSnapshotV1[] | null = null;
    try {
      lookPresetSnapshots = assertLookPresetSnapshotCoverage(recipe ?? { steps: [] }, detached[1]);
      if (recipe?.steps.some((step) => step.type === 'apply-look-preset')) {
        lookPresetSnapshots = validateAiTreatmentPortableLookSnapshots(lookPresetSnapshots);
      }
    } catch (error) {
      errors.push(error instanceof Error ? error.message : 'lookPresetSnapshots must exactly cover portable look steps.');
    }
    const lookCount = recipe?.steps.filter((step) => step.type === 'apply-look-preset').length ?? 0;
    if (lookCount === 0 && lookPresetSnapshots && lookPresetSnapshots.length !== 0) {
      errors.push('Standard v3 AI treatment plans must not contain portable look snapshots.');
    }
    if (lookCount === 1 && (!lookPresetSnapshots || lookPresetSnapshots.length !== 1)) {
      errors.push('Portable look plans require exactly one complete look preset snapshot.');
    }
    if (errors.length > 0 || !recipe || !lookPresetSnapshots) return { result: null, errors };
    return {
      result: {
        recipe: cloneRecipe(recipe),
        lookPresetSnapshots: JSON.parse(JSON.stringify(lookPresetSnapshots)) as LookPresetSnapshotV1[],
      },
      errors: [],
    };
  } catch {
    // Boundary callers must be safe against proxies/getters and other hostile
    // values. The handoff parser adds a stricter structural gate before here.
    return { result: null, errors: ['Detached AI treatment recipe could not be validated.'] };
  }
}

function validateSummary(value: unknown, index: number, errors: string[]): AiTreatmentPlanToolCallSummary | null {
  const path = 'toolCallSummaries[' + index.toString() + ']';
  if (!isRecord(value)) {
    errors.push(path + ' must be an object.');
    return null;
  }
  const extra = Object.keys(value).filter((key) => !SUMMARY_KEYS.has(key as keyof AiTreatmentPlanToolCallSummary));
  if (extra.length > 0) errors.push(path + ' contains unsupported fields: ' + extra.join(', ') + '.');
  hasForbiddenFields(value, path, errors);
  const command = value.command;
  const tool = value.tool;
  const stepCount = value.stepCount;
  if (!RECIPE_COMMANDS.includes(command as RecipeCommand)) errors.push(path + '.command must be a recipe command.');
  if (!isBoundedString(tool, MAX_LABEL_CHARS, { nonEmpty: true })) errors.push(path + '.tool must be a non-empty string of at most ' + MAX_LABEL_CHARS.toString() + ' characters.');
  if (typeof stepCount !== 'number' || !Number.isSafeInteger(stepCount) || stepCount < 1) errors.push(path + '.stepCount must be a positive integer.');
  if (errors.some((error) => error.startsWith(path))) return null;
  return { command: command as RecipeCommand, stepCount: stepCount as number, tool: tool as string };
}

function parseRecipeValue(value: unknown): AutomationRecipe | null {
  if (typeof value === 'string') return parseAutomationRecipeJson(value).recipe;
  if (!isRecord(value)) return null;
  return parseAutomationRecipeJson(JSON.stringify(value)).recipe;
}

function recipeFromAgentCommand(command: Record<string, unknown>): { command: RecipeCommand; recipe: AutomationRecipe | null } | null {
  if (!RECIPE_COMMANDS.includes(command.command as RecipeCommand)) return null;
  const commandId = command.command as RecipeCommand;
  const payload = command.payload;
  const recipeValue = commandId === 'create-and-run-recipe-json'
    ? (isRecord(payload) ? payload.json : undefined)
    : (isRecord(payload) && Object.prototype.hasOwnProperty.call(payload, 'json') ? payload.json : payload);
  return { command: commandId, recipe: parseRecipeValue(recipeValue) };
}

/**
 * Narrows provider execution records to one coherent, already-valid recipe.
 * Non-recipe/UI commands are intentionally excluded from a portable plan.
 */
export function extractAiTreatmentRecipeProposal(executions: readonly unknown[]): AiTreatmentRecipeProposal {
  const errors: string[] = [];
  const candidates: Array<{ command: RecipeCommand; recipe: AutomationRecipe; tool: string }> = [];

  executions.forEach((execution, index) => {
    if (!isRecord(execution) || !isRecord(execution.agentCommand)) return;
    const candidate = recipeFromAgentCommand(execution.agentCommand);
    if (!candidate) return;
    if (!candidate.recipe) {
      errors.push('Agent Command ' + (index + 1).toString() + ' does not contain a valid recipe.');
      return;
    }
    const replayErrors = aiTreatmentReplaySafeRecipeErrors(candidate.recipe);
    if (replayErrors.length > 0) {
      errors.push(...replayErrors.map((error) => 'Agent Command ' + (index + 1).toString() + ' recipe ' + error));
      return;
    }
    const tool = isRecord(execution.toolCall) && isNonEmptyString(execution.toolCall.name)
      ? execution.toolCall.name.trim()
      : 'provider-agent-command';
    candidates.push({ command: candidate.command, recipe: candidate.recipe, tool });
  });

  if (candidates.length === 0) errors.push('Provider run must contain one validated recipe Agent Command.');
  const distinctRecipes = new Map<string, AutomationRecipe>();
  candidates.forEach((candidate) => distinctRecipes.set(canonicalJson(candidate.recipe), candidate.recipe));
  if (distinctRecipes.size > 1) errors.push('Provider run contains conflicting recipe proposals.');
  if (errors.length > 0) return { recipe: null, summaries: [], errors };

  const first = candidates[0]!;
  return {
    recipe: cloneRecipe(first.recipe),
    summaries: candidates.map((candidate) => ({ command: candidate.command, stepCount: candidate.recipe.steps.length, tool: candidate.tool })),
    errors: [],
  };
}

export function createAiTreatmentPlanArtifact(input: AiTreatmentPlanArtifactInput): AiTreatmentPlanArtifact {
  const refErrors: string[] = [];
  const selectedProjectRefIds = normalizeSelectedProjectRefIds(input.selectedProjectRefIds, refErrors);
  if (!selectedProjectRefIds) throw new Error(refErrors.join(' '));
  const candidate: Omit<AiTreatmentPlanArtifactV3, 'planFingerprint'> = {
    artifactKind: AI_TREATMENT_PLAN_ARTIFACT_KIND,
    createdAt: input.createdAt ?? new Date().toISOString(),
    goal: input.goal,
    modelLabel: input.modelLabel,
    projectId: input.projectId,
    projectUpdatedAt: input.projectUpdatedAt,
    providerLabel: input.providerLabel,
    recipeSnapshot: cloneRecipe(input.recipeSnapshot),
    lookPresetSnapshots: input.lookPresetSnapshots ? JSON.parse(JSON.stringify(input.lookPresetSnapshots)) as LookPresetSnapshotV1[] : [],
    selectedProjectRefIds,
    toolCallSummaries: input.toolCallSummaries.map((summary) => ({ ...summary })),
    version: AI_TREATMENT_PLAN_ARTIFACT_VERSION,
  };
  const parsed = parseAiTreatmentPlanArtifact(JSON.stringify({ ...candidate, planFingerprint: buildAiTreatmentPlanFingerprint(candidate) }));
  if (!parsed.artifact) throw new Error(parsed.errors.join(' '));
  return parsed.artifact;
}

export function serializeAiTreatmentPlanArtifact(artifact: AiTreatmentPlanArtifact): string {
  const parsed = parseAiTreatmentPlanArtifact(JSON.stringify(artifact));
  if (!parsed.artifact) throw new Error(parsed.errors.join(' '));
  return canonicalJson(parsed.artifact);
}

export function parseAiTreatmentPlanArtifact(text: string): AiTreatmentPlanParseResult {
  try {
  if (new TextEncoder().encode(text).byteLength > MAX_PLAN_BYTES) {
    return { artifact: null, errors: ['AI treatment plan is too large to import.'] };
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { artifact: null, errors: ['AI treatment plan JSON could not be parsed.'] };
  }
  if (!isRecord(value)) return { artifact: null, errors: ['AI treatment plan must be an object.'] };
  const errors: string[] = [];
  try {
    // Artifact JSON is a metadata-only handoff. Run the shared recursive scan
    // before fingerprint comparison so a re-fingerprinted blob or credential
    // cannot be smuggled through a legitimate-looking free-text field.
    assertAutomationMetadataSafe(value, 'AI treatment plan');
  } catch {
    errors.push('AI treatment plan contains forbidden opaque, image, or credential content.');
  }
  if (utf8AutomationBytes(value) > MAX_PLAN_BYTES) errors.push('AI treatment plan is too large to import.');
  const version = value.version;
  const artifactKeys = version === AI_TREATMENT_LEGACY_PLAN_ARTIFACT_VERSION ? V2_ARTIFACT_KEYS
    : version === AI_TREATMENT_PLAN_ARTIFACT_VERSION ? V3_ARTIFACT_KEYS : null;
  const extra = Object.keys(value).filter((key) => !artifactKeys?.has(key));
  if (extra.length > 0) errors.push('AI treatment plan contains unsupported fields: ' + extra.join(', ') + '.');
  hasForbiddenFields(value, '', errors);
  hasUnsafeImportedText(value, '', errors);
  if (value.artifactKind !== AI_TREATMENT_PLAN_ARTIFACT_KIND) errors.push('AI treatment plan artifactKind is not supported.');
  if (!artifactKeys) errors.push('AI treatment plan version is not supported.');
  if (!isCanonicalUtcIso(value.createdAt)) errors.push('createdAt must be a canonical UTC ISO date string.');
  // Goals remain vocabulary-free creative prose, but a portable plan is not a
  // general storage channel for arbitrarily large model output.
  if (!isBoundedString(value.goal, MAX_GOAL_CHARS)) errors.push('goal must be a string of at most ' + MAX_GOAL_CHARS.toString() + ' characters.');
  if (!isBoundedString(value.projectId, AI_TREATMENT_MAX_PROJECT_REF_CHARS, { nonEmpty: true })) errors.push('projectId must be a non-empty string of at most ' + AI_TREATMENT_MAX_PROJECT_REF_CHARS.toString() + ' characters.');
  if (typeof value.projectUpdatedAt !== 'number' || !Number.isSafeInteger(value.projectUpdatedAt) || value.projectUpdatedAt < 0) errors.push('projectUpdatedAt must be a non-negative integer.');
  if (!isSafeDisplayText(value.providerLabel, MAX_LABEL_CHARS)) errors.push('providerLabel must be a trimmed non-empty display string without control characters.');
  if (!isSafeDisplayText(value.modelLabel, MAX_LABEL_CHARS)) errors.push('modelLabel must be a trimmed non-empty display string without control characters.');
  // v2 is retained as a compatibility import format for its existing
  // non-look replay grammar; v3 adds phase ordering so plans never switch the
  // active layer before a later whole-image treatment step.
  const recipeSnapshot = validateRecipeSnapshot(value.recipeSnapshot, errors, { legacyV2: version === AI_TREATMENT_LEGACY_PLAN_ARTIFACT_VERSION });
  let lookPresetSnapshots: LookPresetSnapshotV1[] | null = null;
  if (version === AI_TREATMENT_LEGACY_PLAN_ARTIFACT_VERSION) {
    if (recipeSnapshot?.steps.some((step) => step.type === 'apply-look-preset')) errors.push('Legacy v2 AI treatment plans cannot contain portable looks.');
  } else if (version === AI_TREATMENT_PLAN_ARTIFACT_VERSION) {
    try {
      lookPresetSnapshots = assertLookPresetSnapshotCoverage(recipeSnapshot ?? { steps: [] }, value.lookPresetSnapshots);
      if (recipeSnapshot?.steps.some((step) => step.type === 'apply-look-preset')) lookPresetSnapshots = validateAiTreatmentPortableLookSnapshots(lookPresetSnapshots);
    } catch (error) {
      errors.push(error instanceof Error ? error.message : 'lookPresetSnapshots must exactly cover portable look steps.');
    }
    const lookCount = recipeSnapshot?.steps.filter((step) => step.type === 'apply-look-preset').length ?? 0;
    if (lookCount === 0 && lookPresetSnapshots && lookPresetSnapshots.length !== 0) errors.push('Standard v3 AI treatment plans must not contain portable look snapshots.');
    if (lookCount === 1 && (!lookPresetSnapshots || lookPresetSnapshots.length !== 1)) errors.push('Portable look plans require exactly one complete look preset snapshot.');
  }
  const refs = normalizeSelectedProjectRefIds(value.selectedProjectRefIds, errors);
  const summariesInput = Array.isArray(value.toolCallSummaries) ? value.toolCallSummaries : null;
  if (!summariesInput || summariesInput.length === 0) errors.push('toolCallSummaries must be a non-empty array.');
  const summaries = (summariesInput ?? []).map((summary, index) => validateSummary(summary, index, errors)).filter((summary): summary is AiTreatmentPlanToolCallSummary => summary !== null);
  if (recipeSnapshot && summaries.some((summary) => summary.stepCount !== recipeSnapshot.steps.length)) {
    errors.push('toolCallSummaries stepCount must match the recipe snapshot.');
  }
  if (!isBoundedString(value.planFingerprint, MAX_LABEL_CHARS, { nonEmpty: true })) errors.push('planFingerprint must be a non-empty string of at most ' + MAX_LABEL_CHARS.toString() + ' characters.');
  if (errors.length > 0 || !recipeSnapshot || !refs || summaries.length !== summariesInput?.length || (version === AI_TREATMENT_PLAN_ARTIFACT_VERSION && !lookPresetSnapshots)) return { artifact: null, errors };
  const commonArtifact = {
    artifactKind: AI_TREATMENT_PLAN_ARTIFACT_KIND,
    createdAt: value.createdAt as string,
    goal: value.goal as string,
    modelLabel: value.modelLabel as string,
    projectId: value.projectId as string,
    projectUpdatedAt: value.projectUpdatedAt as number,
    providerLabel: value.providerLabel as string,
    recipeSnapshot,
    selectedProjectRefIds: refs,
    toolCallSummaries: summaries,
  };
  const artifactWithoutFingerprint: AiTreatmentPlanArtifactUnsigned = version === AI_TREATMENT_PLAN_ARTIFACT_VERSION
    ? { ...commonArtifact, lookPresetSnapshots: lookPresetSnapshots!, version: AI_TREATMENT_PLAN_ARTIFACT_VERSION }
    : { ...commonArtifact, version: AI_TREATMENT_LEGACY_PLAN_ARTIFACT_VERSION };
  const expectedFingerprint = buildAiTreatmentPlanFingerprint(artifactWithoutFingerprint);
  if (value.planFingerprint !== expectedFingerprint) return { artifact: null, errors: ['planFingerprint does not match the plan contents.'] };
  return { artifact: { ...artifactWithoutFingerprint, planFingerprint: expectedFingerprint }, errors: [] };
  } catch {
    // JSON.parse can construct deeply nested values whose later recursive
    // metadata checks overflow. Imports are always fail-closed, never thrown.
    return { artifact: null, errors: ['AI treatment plan is invalid.'] };
  }
}
