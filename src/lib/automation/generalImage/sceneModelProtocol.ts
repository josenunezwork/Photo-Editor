import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import { generalImageFramePreviewSize } from './framing';
import {
  SCENE_LIGHT_DIRECTIONS,
  SCENE_MODEL_GRID,
  SCENE_MODEL_LIMITS,
  SCENE_MODEL_VERSION,
  SCENE_PART_KINDS,
  SCENE_SURFACE_KINDS,
  type SceneLightDirection,
  type SceneModelDescription,
  type SceneNormalizedBox,
  type ScenePartDescription,
  type ScenePartKind,
  type SceneSurfaceKind,
} from './sceneModelTypes';

export const SCENE_MODEL_DESCRIPTION_LIMITS = /*#__PURE__*/ Object.freeze({
  maxNameLength: 64,
  maxLabelLength: 96,
  maxRelationLength: 140,
  maxRevisionLength: 128,
  maxShaLength: 128,
});

const PART_NAME_RE = /^[a-z0-9][a-z0-9:_-]{0,63}$/u;

function parseSize(value: unknown): { readonly width: number; readonly height: number } | null {
  const raw = readExactDataRecord(value, { required: ['width', 'height'] });
  if (!raw || typeof raw.width !== 'number' || typeof raw.height !== 'number') return null;
  return generalImageFramePreviewSize({ width: raw.width, height: raw.height })
    ? Object.freeze({ width: raw.width, height: raw.height })
    : null;
}

function parseRgb(value: unknown): readonly [number, number, number] | null {
  const arr = readDenseDataArray(value, 3);
  if (!arr || arr.length !== 3) return null;
  if (!arr.every(ch => typeof ch === 'number' && Number.isSafeInteger(ch) && ch >= 0 && ch <= 255)) return null;
  return Object.freeze([arr[0] as number, arr[1] as number, arr[2] as number] as const);
}

function parseNormalizedBox(value: unknown): SceneNormalizedBox | null {
  const raw = readExactDataRecord(value, { required: ['left', 'top', 'right', 'bottom'] });
  if (!raw) return null;
  const { left, top, right, bottom } = raw;
  if (typeof left !== 'number' || typeof top !== 'number' || typeof right !== 'number' || typeof bottom !== 'number') return null;
  if (![left, top, right, bottom].every(n => Number.isSafeInteger(n) && n >= 0 && n <= SCENE_MODEL_GRID)) return null;
  if (left >= right || top >= bottom) return null;
  return Object.freeze({ left, top, right, bottom });
}

function parsePartDescription(value: unknown): ScenePartDescription | null {
  const raw = readExactDataRecord(value, {
    required: ['name', 'kind', 'label', 'bounds', 'coverage', 'surface', 'dominantRgb', 'confidence'],
    optional: ['periodic', 'reflective', 'unreliable'],
  });
  if (!raw) return null;
  if (typeof raw.name !== 'string' || !PART_NAME_RE.test(raw.name)) return null;
  if (typeof raw.kind !== 'string' || !(SCENE_PART_KINDS as readonly string[]).includes(raw.kind)) return null;
  if (typeof raw.label !== 'string' || raw.label.length === 0 || raw.label.length > SCENE_MODEL_DESCRIPTION_LIMITS.maxLabelLength) return null;
  const bounds = parseNormalizedBox(raw.bounds);
  const dominantRgb = parseRgb(raw.dominantRgb);
  if (!bounds || !dominantRgb) return null;
  if (typeof raw.coverage !== 'number' || !Number.isFinite(raw.coverage) || raw.coverage < 0 || raw.coverage > 1) return null;
  if (typeof raw.surface !== 'string' || !(SCENE_SURFACE_KINDS as readonly string[]).includes(raw.surface)) return null;
  if (typeof raw.confidence !== 'number' || !Number.isFinite(raw.confidence) || raw.confidence < 0 || raw.confidence > 1) return null;
  if (raw.periodic !== undefined && raw.periodic !== true) return null;
  if (raw.reflective !== undefined && raw.reflective !== true) return null;
  if (raw.unreliable !== undefined && raw.unreliable !== true) return null;
  return Object.freeze({
    name: raw.name,
    kind: raw.kind as ScenePartKind,
    label: raw.label,
    bounds,
    coverage: raw.coverage,
    surface: raw.surface as SceneSurfaceKind,
    ...(raw.periodic === true ? { periodic: true as const } : {}),
    ...(raw.reflective === true ? { reflective: true as const } : {}),
    dominantRgb,
    confidence: raw.confidence,
    ...(raw.unreliable === true ? { unreliable: true as const } : {}),
  });
}

export function parseSceneModelDescription(value: unknown): SceneModelDescription | null {
  const raw = readExactDataRecord(value, {
    required: [
      'version', 'documentRevision', 'sourceSha256', 'native', 'working', 'backdrop', 'backdropRgb',
      'tiltDegrees', 'tiltAxis', 'axisDivergenceDegrees', 'hasPerspectiveSlope',
      'lightDirection', 'lightAzimuthDegrees', 'glassPaneCount', 'parts', 'relations',
    ],
  });
  if (!raw || raw.version !== SCENE_MODEL_VERSION) return null;
  if (typeof raw.documentRevision !== 'string' || raw.documentRevision.length === 0
    || raw.documentRevision.length > SCENE_MODEL_DESCRIPTION_LIMITS.maxRevisionLength) return null;
  if (typeof raw.sourceSha256 !== 'string' || raw.sourceSha256.length === 0
    || raw.sourceSha256.length > SCENE_MODEL_DESCRIPTION_LIMITS.maxShaLength) return null;
  const native = parseSize(raw.native);
  const working = parseSize(raw.working);
  if (!native || !working) return null;
  if (raw.backdrop !== 'plain' && raw.backdrop !== 'transparent' && raw.backdrop !== 'scene' && raw.backdrop !== 'uncertain') return null;
  const backdropRgb = raw.backdropRgb === null ? null : parseRgb(raw.backdropRgb);
  if (raw.backdropRgb !== null && !backdropRgb) return null;
  if (raw.tiltDegrees !== null && (typeof raw.tiltDegrees !== 'number' || !Number.isFinite(raw.tiltDegrees) || Math.abs(raw.tiltDegrees) > 45)) return null;
  if (raw.tiltAxis !== null && raw.tiltAxis !== 'vertical' && raw.tiltAxis !== 'horizontal') return null;
  if (raw.axisDivergenceDegrees !== null && (typeof raw.axisDivergenceDegrees !== 'number' || !Number.isFinite(raw.axisDivergenceDegrees) || raw.axisDivergenceDegrees < 0 || raw.axisDivergenceDegrees > 90)) return null;
  if (typeof raw.hasPerspectiveSlope !== 'boolean') return null;
  if (typeof raw.lightDirection !== 'string' || !(SCENE_LIGHT_DIRECTIONS as readonly string[]).includes(raw.lightDirection)) return null;
  if (raw.lightAzimuthDegrees !== null && (typeof raw.lightAzimuthDegrees !== 'number' || !Number.isFinite(raw.lightAzimuthDegrees) || raw.lightAzimuthDegrees < -180 || raw.lightAzimuthDegrees > 360)) return null;
  if (raw.glassPaneCount !== null && (typeof raw.glassPaneCount !== 'number' || !Number.isSafeInteger(raw.glassPaneCount) || raw.glassPaneCount < 0 || raw.glassPaneCount > 512)) return null;

  const rawParts = readDenseDataArray(raw.parts, SCENE_MODEL_LIMITS.maxDescriptionParts);
  const rawRelations = readDenseDataArray(raw.relations, SCENE_MODEL_LIMITS.maxDescriptionRelations);
  if (!rawParts || !rawRelations) return null;
  const parts: ScenePartDescription[] = [];
  const seenNames = new Set<string>();
  for (const item of rawParts) {
    const part = parsePartDescription(item);
    if (!part || seenNames.has(part.name)) return null;
    seenNames.add(part.name);
    parts.push(part);
  }
  const relations: string[] = [];
  for (const item of rawRelations) {
    if (typeof item !== 'string' || item.length === 0 || item.length > SCENE_MODEL_DESCRIPTION_LIMITS.maxRelationLength) return null;
    relations.push(item);
  }

  return Object.freeze({
    version: SCENE_MODEL_VERSION,
    documentRevision: raw.documentRevision,
    sourceSha256: raw.sourceSha256,
    native,
    working,
    backdrop: raw.backdrop,
    backdropRgb,
    tiltDegrees: raw.tiltDegrees,
    tiltAxis: raw.tiltAxis,
    axisDivergenceDegrees: raw.axisDivergenceDegrees,
    hasPerspectiveSlope: raw.hasPerspectiveSlope,
    lightDirection: raw.lightDirection as SceneLightDirection,
    lightAzimuthDegrees: raw.lightAzimuthDegrees,
    glassPaneCount: raw.glassPaneCount,
    parts: Object.freeze(parts),
    relations: Object.freeze(relations),
  });
}

/**
 * Formats a SceneModelDescription into a compact, deterministic text block suitable for
 * planner and reviewer turns so subsequent turns avoid resending full-frame source images.
 */
export function formatSceneModelSummary(description: SceneModelDescription): string {
  const lines: string[] = [];
  const bgRgb = description.backdropRgb ? ` rgb(${description.backdropRgb.join(',')})` : '';
  const tilt = description.tiltDegrees !== null
    ? `tilt=${description.tiltDegrees.toFixed(2)}deg(${description.tiltAxis ?? 'auto'})`
    : 'tilt=plumb';
  const persp = description.hasPerspectiveSlope
    ? ` perspective-slope(div=${(description.axisDivergenceDegrees ?? 0).toFixed(1)}deg)`
    : '';
  const panes = description.glassPaneCount !== null ? ` glassPanes=${description.glassPaneCount}` : '';
  lines.push(
    `Scene ${description.native.width}x${description.native.height} (work ${description.working.width}x${description.working.height}) `
    + `backdrop=${description.backdrop}${bgRgb} ${tilt}${persp} light=${description.lightDirection}${panes}`,
  );
  if (description.parts.length > 0) {
    lines.push('Parts (0..10000):');
    for (const part of description.parts) {
      const b = part.bounds;
      const flags = [
        part.surface,
        part.periodic ? 'periodic' : null,
        part.reflective ? 'reflective' : null,
        part.unreliable ? 'unreliable' : null,
      ].filter(Boolean).join(',');
      lines.push(
        `- ${part.name} [${part.kind}] box=(${b.left},${b.top},${b.right},${b.bottom}) `
        + `cov=${(part.coverage * 100).toFixed(1)}% surf=${flags} rgb=(${part.dominantRgb.join(',')}) conf=${part.confidence.toFixed(2)}`,
      );
    }
  }
  if (description.relations.length > 0) {
    lines.push(`Relations: ${description.relations.join('; ')}`);
  }
  return lines.join('\n');
}
