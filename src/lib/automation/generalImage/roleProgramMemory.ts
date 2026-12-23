import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { sha256Text } from '@/lib/automation/core/digest';
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import { explicitGeneralImageFramePixelMargin } from './framing';
import { DEFAULT_PROGRAM_MEMORY_STORAGE_KEY } from './programMemoryStorage';
export { DEFAULT_PROGRAM_MEMORY_STORAGE_KEY, programMemoryStorageKeyForProject } from './programMemoryStorage';
import type {
  LayerProgram,
  PartAtlas,
  Rgb,
  VerdictState,
} from './layerProgramTypes';
import type { LayerProgramWireScene } from './layerProgramContract';
import { extractGoalTerms } from './methodRetrieval';
import {
  GENERAL_IMAGE_METHOD_SCHEMA_V6,
  type GeneralImageMethodVersion,
} from './methodTypes';
import {
  compileMethodV6ToRoleProgram,
  compileRoleProgramToLayerProgram,
  digestRoleProgram,
  generalizeLayerProgramToRoleProgram,
  isLegacyReadOnlyMethodSchema,
  parseFrameMarginPixelsFromText,
  parseFrameSizeFromText,
  parseRoleProgram,
  partToSymbolicRole,
} from './roleProgram';
import {
  PROGRAM_GOAL_ACTIONS,
  PROGRAM_MEMORY_SCHEMA,
  ROLE_NAMES,
  type ProgramGoalAction,
  type ProgramGoalShape,
  type ProgramMemoryEntry,
  type ProgramMemoryRetrievalResult,
  type ProgramMemorySnapshot,
  type ProgramSceneSignature,
  type ProgramSubjectClass,
  type RetrievedProgramMatch,
  type RoleLayer,
  type RoleMatteExpr,
  type RoleName,
  type RoleProgram,
  type RoleProgramRuntimeTier,
} from './roleProgramTypes';
import type { SceneModel } from './sceneModelTypes';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Memory Budgets and Scene Signatures — Storage limits, recognized vocabulary, and roles extracted from the scene.
//   2. Request and Program Goal Shapes — Extracts comparable framing, tone, color, and requested actions.
//   3. Retrieval Matching and Replay Qualification — Compares scope, ranks similar entries, and checks replay eligibility and retirement.
//   4. Snapshot Parsing and Serialization — Validates scene, goal, and entry data at the storage boundary.
//   5. Memory Admission and Retrieval Contracts — Input types, replay evidence, and the store interface.
//   6. Memory Store and Local Persistence — Admission, deduplication, retrieval, invalidation, and browser storage.
// Search for "── N." to jump. Readers that parse this file as text: none.

// ── 1. Memory Budgets and Scene Signatures ─────────────────────────────────────
export const PROGRAM_MEMORY_LIMITS = /*#__PURE__*/ Object.freeze({
  maxEntries: 64,
  minQualifiedPhotos: 2,
  maxQualifiedPhotoHashes: 16,
  maxConsecutiveFailuresBeforeRetire: 2,
  minTotalFailuresBeforeRetire: 3,
  maxNearMatches: 2,
  nearMatchScoreThreshold: 0.62,
  maxKeywords: 24,
  maxJsonBytes: 500_000,
});

const MEMORY_JSON_BUDGET = {
  maxDepth: 24,
  maxNodes: 16_000,
  maxStringCodeUnits: 240_000,
  maxUtf8Bytes: PROGRAM_MEMORY_LIMITS.maxJsonBytes,
} as const;

const ROLE_NAME_SET = new Set<string>(ROLE_NAMES);
const GOAL_ACTION_SET = new Set<string>(PROGRAM_GOAL_ACTIONS);
const SUBJECT_CLASSES = new Set<ProgramSubjectClass>([
  'isolated-product',
  'transparent-cutout',
  'scene-with-planes',
  'multi-part-scene',
  'full-frame',
]);
const TONE_DIRECTIONS = new Set<NonNullable<ProgramGoalShape['toneDirection']>>([
  'brighten',
  'darken',
  'warm',
  'cool',
  'contrast',
  'vivid',
  'muted',
  'neutral',
]);

/** Common named colours mapped to reference sRGB triples for goal-shape matching (never fitted to one photo). */
const NAMED_RGB_MAP: Readonly<Record<string, Rgb>> = Object.freeze({
  white: [255, 255, 255],
  'pure white': [255, 255, 255],
  black: [18, 18, 20],
  gray: [128, 128, 128],
  grey: [128, 128, 128],
  'light gray': [224, 224, 224],
  'light grey': [224, 224, 224],
  slate: [96, 112, 128],
  'slate blue': [88, 108, 134],
  navy: [32, 48, 86],
  'navy blue': [32, 48, 86],
  blue: [44, 96, 178],
  red: [188, 42, 42],
  green: [46, 130, 74],
  'forest green': [36, 92, 56],
  tan: [186, 162, 126],
  beige: [210, 194, 164],
  yellow: [224, 192, 52],
  orange: [216, 116, 40],
  charcoal: [56, 58, 62],
});

function sortUnique<T extends string>(items: Iterable<T>): readonly T[] {
  return Object.freeze([...new Set(items)].sort());
}

function collectRolesFromMatteExpr(expr: RoleMatteExpr, out: Set<RoleName>): void {
  if ('role' in expr) {
    out.add(expr.role);
    return;
  }
  if ('part' in expr) {
    const inferred = partToSymbolicRole(expr.part);
    if (inferred) out.add(inferred);
    return;
  }
  if ('union' in expr) {
    for (const child of expr.union) collectRolesFromMatteExpr(child, out);
    return;
  }
  if ('intersect' in expr) {
    for (const child of expr.intersect) collectRolesFromMatteExpr(child, out);
    return;
  }
  if ('minus' in expr) {
    collectRolesFromMatteExpr(expr.minus[0], out);
    collectRolesFromMatteExpr(expr.minus[1], out);
    return;
  }
  if ('ring' in expr) {
    collectRolesFromMatteExpr(expr.ring, out);
    return;
  }
  if ('holesOf' in expr) {
    collectRolesFromMatteExpr(expr.holesOf, out);
    return;
  }
  if ('box' in expr) {
    if (expr.of) collectRolesFromMatteExpr(expr.of, out);
    return;
  }
  collectRolesFromMatteExpr(expr.not, out);
}

/**
 * Extracts a photo-independent scene signature (backdrop type, subject class, part roles present)
 * from either a `SceneModel` or a wire `LayerProgramWireScene`. Never stores digests or coordinates.
 */
export function extractSceneSignature(
  scene: LayerProgramWireScene | SceneModel,
  options?: { readonly hasReferenceAsset?: boolean },
): ProgramSceneSignature {
  const roles = new Set<RoleName>();
  let backdrop: ProgramSceneSignature['backdrop'];
  let hasReferenceAsset: boolean;

  if ('listNumberedParts' in scene) {
    backdrop = scene.geometry.backdrop;
    hasReferenceAsset = options?.hasReferenceAsset ?? (scene.getReplacementLogo() !== null);
    for (const part of scene.listParts()) {
      const role = partToSymbolicRole(part.name, part.kind);
      if (role) roles.add(role);
    }
    roles.add('full-frame');
  } else {
    backdrop = scene.backdrop;
    hasReferenceAsset = options?.hasReferenceAsset ?? scene.logoReference;
    for (const part of scene.parts) {
      const role = partToSymbolicRole(part.id, part.kind);
      if (role) roles.add(role);
    }
    if (scene.corners.length > 0) roles.add('corner-marks');
    if (scene.subject !== null) roles.add('subject');
    roles.add('full-frame');
  }

  let subjectClass: ProgramSubjectClass;
  if (backdrop === 'transparent') {
    subjectClass = 'transparent-cutout';
  } else if (backdrop === 'plain' && roles.has('subject')) {
    subjectClass = 'isolated-product';
  } else if (roles.has('floor') || roles.has('wall')) {
    subjectClass = 'scene-with-planes';
  } else if (roles.size > 2) {
    subjectClass = 'multi-part-scene';
  } else {
    subjectClass = 'full-frame';
  }

  return Object.freeze({
    backdrop,
    subjectClass,
    partRoles: sortUnique(roles),
    hasReferenceAsset,
  });
}

// ── 2. Request and Program Goal Shapes ─────────────────────────────────────────
function parseHexRgb(text: string): Rgb | null {
  const m = /#([0-9a-f]{6})\b/i.exec(text);
  if (!m) return null;
  const hex = m[1]!;
  return Object.freeze([
    Number.parseInt(hex.slice(0, 2), 16),
    Number.parseInt(hex.slice(2, 4), 16),
    Number.parseInt(hex.slice(4, 6), 16),
  ] as const);
}

function parseTargetRgbFromText(goal: string): Rgb | null {
  const hex = parseHexRgb(goal);
  if (hex) return hex;
  const lower = goal.toLowerCase();
  // Prefer explicit target phrases ("to navy", "on pure white", "slate blue background", "paint ... red").
  const targetPhrases = [
    /\b(?:to|into|in|on|onto|with)\s+(?:a\s+|an\s+|pure\s+|clean\s+|solid\s+)?([a-z]+(?:\s+[a-z]+)?)\b/gi,
  ];
  for (const re of targetPhrases) {
    let match: RegExpExecArray | null;
    while ((match = re.exec(lower)) !== null) {
      const phrase = match[1]?.trim() ?? '';
      if (phrase in NAMED_RGB_MAP) return NAMED_RGB_MAP[phrase]!;
      const firstWord = phrase.split(/\s+/)[0] ?? '';
      if (firstWord in NAMED_RGB_MAP) return NAMED_RGB_MAP[firstWord]!;
    }
  }
  return null;
}

function parseFrameMarginFromText(goal: string, frameSize: Readonly<{ width: number; height: number }> | null): number | null {
  const pct = /\b(\d{1,2}(?:\.\d+)?)\s*%\s*(?:margin|padding|border)\b/i.exec(goal);
  if (pct) {
    const v = Number.parseFloat(pct[1]!) / 100;
    if (Number.isFinite(v) && v >= 0 && v <= 0.45) return Math.round(v * 1000) / 1000;
  }
  const px = parseFrameMarginPixelsFromText(goal);
  if (px !== null && frameSize) {
    const v = px / Math.min(frameSize.width, frameSize.height);
    if (Number.isFinite(v) && v >= 0 && v <= 0.45) return Math.round(v * 1000) / 1000;
  }
  return null;
}

function parseToneDirectionFromText(goal: string): ProgramGoalShape['toneDirection'] {
  const lower = goal.toLowerCase();
  if (/\b(?:brighten|lighter|lift\s+(?:shadow|midtone|exposure)|brighter)\b/.test(lower)) return 'brighten';
  if (/\b(?:darken|darker|dimmer|lower\s+exposure|reduce\s+exposure)\b/.test(lower)) return 'darken';
  if (/\b(?:warmer|warm\s+up|warmth)\b/.test(lower)) return 'warm';
  if (/\b(?:cooler|cool\s+down|colder)\b/.test(lower)) return 'cool';
  if (/\b(?:contrast|punchier|clarity)\b/.test(lower)) return 'contrast';
  if (/\b(?:vibrant|saturated|richer\s+colou?r)\b/.test(lower)) return 'vivid';
  if (/\b(?:desaturate|muted|black\s+and\s+white|monochrome|sepia)\b/.test(lower)) return 'muted';
  if (/\b(?:white\s+balance|neutralize|tone|exposure)\b/.test(lower)) return 'neutral';
  return null;
}

/**
 * Extracts a normalized structural `ProgramGoalShape` from a natural-language edit request.
 * Uses negation-aware term extraction from `methodRetrieval.ts` and general structural cues.
 */
export function extractGoalShapeFromRequest(goal: string, scene?: ProgramSceneSignature): ProgramGoalShape {
  const lower = goal.toLowerCase();
  const actions = new Set<ProgramGoalAction>();
  const targetRoles = new Set<RoleName>();
  const frameSize = parseFrameSizeFromText(goal);
  const frameMargin = parseFrameMarginFromText(goal, frameSize);
  const targetRgb = parseTargetRgbFromText(goal);
  const toneDirection = parseToneDirectionFromText(goal);

  let reframeKind: ProgramGoalShape['reframeKind'] = null;
  if (/\b(?:upscale|enlarge|super[\s-]?res|2x|4x|higher\s+resolution)\b/.test(lower)) {
    actions.add('upscale');
    reframeKind = 'upscale';
  }
  if (/\b(?:straighten|level|deskew|upright)\b/.test(lower)) {
    actions.add('straighten');
    if (reframeKind === null) reframeKind = 'straighten';
  }
  if (
    frameSize !== null
    || /\b(?:center|centre|square|frame|catalogue\s+framing|margin|padding|aspect\s+ratio)\b/.test(lower)
  ) {
    if (reframeKind === null) {
      actions.add('frame');
      reframeKind = 'frame';
    }
  }

  if (/\b(?:replace|swap|put|add|place)\b.*\b(?:logo|brand\s+mark|watermark)\b/.test(lower)) {
    actions.add('replace-logo');
    targetRoles.add('brand-mark-slot');
  }
  if (/\b(?:remove|erase|clean|strip|delete)\b.*\b(?:corner\s+(?:brand\s+)?(?:badge|logo|mark|speck)|brand\s+badge|corner\s+specks?)\b/.test(lower)) {
    // A detached corner badge may be classified by Tier-0 as `corner-marks` or `margin-text` depending on its offset.
    if (scene && !scene.partRoles.includes('corner-marks') && scene.partRoles.includes('margin-text')) {
      actions.add('remove-margin-text');
      targetRoles.add('margin-text');
    } else {
      actions.add('remove-corner-marks');
      targetRoles.add('corner-marks');
    }
  }
  if (/\b(?:remove|erase|clean|strip|delete)\b.*\b(?:margin\s+(?:caption|text)|caption|text|label|watermark)\b/.test(lower)) {
    if (scene && !scene.partRoles.includes('margin-text') && scene.partRoles.includes('corner-marks')) {
      actions.add('remove-corner-marks');
      targetRoles.add('corner-marks');
    } else {
      actions.add('remove-margin-text');
      targetRoles.add('margin-text');
    }
  }
  if (/\b(?:remove|erase|clean|delete)\b.*\b(?:sticker|tag|mark|smudge|stain|blemish|scuff|spot|badge)\b/.test(lower)
    && !actions.has('remove-corner-marks')
    && !actions.has('remove-margin-text')) {
    actions.add('remove-mark');
  }

  if (/\b(?:transparent\s+background|cutout|cut\s+out|remove\s+(?:the\s+)?background)\b/.test(lower)) {
    actions.add('cutout-backdrop');
    targetRoles.add('backdrop');
  } else if (
    /\b(?:(?:pure\s+|solid\s+|clean\s+)?white\s+(?:background|backdrop)|studio\s+(?:backdrop|sweep)|match\s+(?:the\s+)?(?:background|backdrop)|replace\s+(?:the\s+)?(?:background|backdrop)|make\s+(?:the\s+)?(?:background|backdrop)\s+(?:pure\s+|solid\s+|clean\s+)?(?:white|black|gray|grey|#[0-9a-f]{6}))\b/.test(lower)
    || (reframeKind !== 'frame' && /\b(?:pure\s+white|clean\s+white|on\s+(?:a\s+)?(?:pure\s+|solid\s+|clean\s+)?white)\b/.test(lower))
  ) {
    actions.add('replace-backdrop');
    targetRoles.add('backdrop');
  }

  if (/\b(?:recolou?r|repaint|change\s+(?:the\s+)?colou?r|colour\s+variant|color\s+variant|make\s+(?:the\s+)?[a-z]+\s+(?:slate|navy|blue|red|green|tan|gray|grey|black|white|charcoal))\b/.test(lower)) {
    actions.add('recolor');
    targetRoles.add('subject');
  }

  if (/\b(?:ground|contact\s+shadow|composite|match\s+lighting|blend\s+into\s+(?:the\s+)?scene)\b/.test(lower)) {
    actions.add('ground-composite');
    targetRoles.add('subject');
    if (scene?.partRoles.includes('floor')) targetRoles.add('floor');
  }

  if (toneDirection !== null) {
    actions.add('adjust-tone');
    if (/\b(?:background|backdrop)\b/.test(lower) && !/\b(?:product|subject|locker|cabinet|mailbox|item)\b/.test(lower)) {
      targetRoles.add('backdrop');
    } else if (/\b(?:product|subject|locker|cabinet|mailbox|item|body)\b/.test(lower)) {
      targetRoles.add('subject');
    } else if (scene?.partRoles.includes('subject')) {
      targetRoles.add('subject');
    } else {
      targetRoles.add('full-frame');
    }
  }

  if (reframeKind === 'frame' && scene?.partRoles.includes('subject')) {
    targetRoles.add('subject');
  }

  const keywords = sortUnique(extractGoalTerms(goal, true)).slice(0, PROGRAM_MEMORY_LIMITS.maxKeywords);

  return Object.freeze({
    actions: sortUnique(actions),
    targetRoles: sortUnique(targetRoles),
    reframeKind,
    frameSize,
    frameMargin,
    targetRgb,
    toneDirection,
    keywords: Object.freeze(keywords),
  });
}

function classifyRoleLayerAction(layer: RoleLayer, roles: ReadonlySet<RoleName>): ProgramGoalAction {
  if (layer.kind === 'adjust') return 'adjust-tone';
  const src = layer.source;
  if ('asset' in src) return 'replace-logo';
  if ('inpaint' in src) {
    if (roles.has('corner-marks')) return 'remove-corner-marks';
    if (roles.has('margin-text')) return 'remove-margin-text';
    return 'inpaint';
  }
  if ('op' in src) {
    switch (src.op) {
      case 'remove-corner-mark': return 'remove-corner-marks';
      case 'replace-logo': return 'replace-logo';
      case 'replace-background': return 'replace-backdrop';
      case 'cutout-background': return 'cutout-backdrop';
      case 'recolor-surface': return 'recolor';
      case 'ground-composite': return 'ground-composite';
      case 'masked-tone':
      case 'adjust-tone-colour': return 'adjust-tone';
      case 'remove-mark': return roles.has('margin-text') ? 'remove-margin-text' : 'remove-mark';
      case 'upscale': return 'upscale';
      case 'straighten': return 'straighten';
      case 'frame': return 'frame';
    }
  }
  if ('fill' in src) {
    if (src.fill === 'transparent') return 'cutout-backdrop';
    if (roles.has('corner-marks') || roles.has('learned-brand-marks')) return 'remove-corner-marks';
    if (roles.has('margin-text')) return 'remove-margin-text';
    if (layer.colorTarget?.kind === 'scene-role' && layer.colorTarget.role === 'backdrop') return 'replace-backdrop';
    if (src.fill === 'match-ring') {
      if (roles.has('backdrop')) return 'replace-backdrop';
      return 'remove-mark';
    }
    if (roles.has('backdrop')) return 'replace-backdrop';
    return 'remove-mark';
  }
  return 'inpaint';
}

function extractToneDirectionFromLayers(layers: readonly RoleLayer[]): ProgramGoalShape['toneDirection'] {
  for (const layer of layers) {
    if (layer.kind !== 'adjust') continue;
    if (layer.toneSync?.direction) return layer.toneSync.direction;
    const { type, params } = layer.node;
    if (type === 'exposure') {
      const ev = typeof params.exposure === 'number' ? params.exposure : 0;
      return ev > 0.05 ? 'brighten' : ev < -0.05 ? 'darken' : 'neutral';
    }
    if (type === 'brightness-contrast') {
      const b = typeof params.brightness === 'number' ? params.brightness : 0;
      const c = typeof params.contrast === 'number' ? params.contrast : 0;
      if (Math.abs(b) >= Math.abs(c)) return b >= 0 ? 'brighten' : 'darken';
      return 'contrast';
    }
    if (type === 'shadows-highlights') {
      const s = typeof params.shadows === 'number' ? params.shadows : 0;
      return s >= 0 ? 'brighten' : 'darken';
    }
    if (type === 'color-temperature') {
      const t = typeof params.temperature === 'number' ? params.temperature : 0;
      return t >= 0 ? 'warm' : 'cool';
    }
    if (type === 'vibrance') {
      const v = (typeof params.vibrance === 'number' ? params.vibrance : 0)
        + (typeof params.saturation === 'number' ? params.saturation : 0);
      return v >= 0 ? 'vivid' : 'muted';
    }
    if (type === 'black-white' || type === 'sepia' || type === 'desaturate') return 'muted';
    if (type === 'clarity') return 'contrast';
  }
  return null;
}

function extractRgbFromRoleProgram(program: RoleProgram): Rgb | null {
  for (const layer of [...program.pre, ...program.post]) {
    if (layer.kind !== 'patch') continue;
    if (layer.colorTarget?.kind === 'scene-role') continue;
    if ('op' in layer.source && layer.source.op === 'recolor-surface') {
      const p = layer.source.params as Record<string, unknown> | undefined;
      if (p && typeof p.red === 'number' && typeof p.green === 'number' && typeof p.blue === 'number') {
        return Object.freeze([Math.round(p.red), Math.round(p.green), Math.round(p.blue)] as const);
      }
    }
  }
  for (const layer of [...program.pre, ...program.post]) {
    if (layer.kind !== 'patch') continue;
    if (layer.colorTarget?.kind === 'scene-role') continue;
    if ('fill' in layer.source && Array.isArray(layer.source.fill)) {
      return Object.freeze([layer.source.fill[0], layer.source.fill[1], layer.source.fill[2]] as const);
    }
    if ('op' in layer.source && (layer.source.op === 'replace-background' || layer.source.op === 'cutout-background')) {
      const p = layer.source.params as Record<string, unknown> | undefined;
      if (p && typeof p.red === 'number' && typeof p.green === 'number' && typeof p.blue === 'number') {
        return Object.freeze([Math.round(p.red), Math.round(p.green), Math.round(p.blue)] as const);
      }
    }
  }
  if (program.reframe?.kind === 'frame' && Array.isArray(program.reframe.padding)) {
    return Object.freeze([program.reframe.padding[0], program.reframe.padding[1], program.reframe.padding[2]] as const);
  }
  return null;
}

/** Derives a normalized `ProgramGoalShape` directly from a `RoleProgram` (and optional goal wording). */
export function extractGoalShapeFromRoleProgram(program: RoleProgram, goal?: string): ProgramGoalShape {
  const actions = new Set<ProgramGoalAction>();
  const targetRoles = new Set<RoleName>();
  const allLayers = [...program.pre, ...program.post];

  for (const layer of allLayers) {
    const layerRoles = new Set<RoleName>();
    collectRolesFromMatteExpr(layer.where, layerRoles);
    for (const r of layerRoles) targetRoles.add(r);
    actions.add(classifyRoleLayerAction(layer, layerRoles));
  }

  let reframeKind: ProgramGoalShape['reframeKind'] = null;
  let frameSize: ProgramGoalShape['frameSize'] = null;
  let frameMargin: number | null = null;
  if (program.reframe) {
    reframeKind = program.reframe.kind;
    actions.add(program.reframe.kind);
    if (program.reframe.kind === 'frame') {
      frameSize = program.reframe.width > 0 && program.reframe.height > 0 ? Object.freeze({
        width: program.reframe.width,
        height: program.reframe.height,
        square: program.reframe.square,
      }) : null;
      const shortEdge = Math.min(program.reframe.width, program.reframe.height);
      const pixelMargin = explicitGeneralImageFramePixelMargin(program.reframe);
      frameMargin = pixelMargin !== null && shortEdge > 0
        ? pixelMargin / shortEdge
        : program.reframe.margin;
      if (program.reframe.subject) collectRolesFromMatteExpr(program.reframe.subject, targetRoles);
      else targetRoles.add('subject');
    }
  }

  const targetRgb = extractRgbFromRoleProgram(program);
  const toneDirection = extractToneDirectionFromLayers(allLayers);
  const keywordText = [program.name, program.description, goal ?? '', ...allLayers.map(l => l.intent)].join(' ');
  const keywords = sortUnique(extractGoalTerms(keywordText, true)).slice(0, PROGRAM_MEMORY_LIMITS.maxKeywords);

  return Object.freeze({
    actions: sortUnique(actions),
    targetRoles: sortUnique(targetRoles),
    reframeKind,
    frameSize,
    frameMargin,
    targetRgb,
    toneDirection,
    keywords: Object.freeze(keywords),
  });
}

function deriveSceneSignatureFromRoleProgram(program: RoleProgram): ProgramSceneSignature {
  const roles = new Set<RoleName>(['full-frame']);
  for (const layer of [...program.pre, ...program.post]) {
    collectRolesFromMatteExpr(layer.where, roles);
    if (layer.protect) collectRolesFromMatteExpr(layer.protect, roles);
  }
  if (program.reframe?.kind === 'frame') {
    if (program.reframe.subject) collectRolesFromMatteExpr(program.reframe.subject, roles);
    else roles.add('subject');
  }
  const hasReferenceAsset = Boolean(program.replacementAsset)
    || [...program.pre, ...program.post].some(l => l.kind === 'patch' && 'asset' in l.source);
  const backdrop: ProgramSceneSignature['backdrop'] = roles.has('backdrop') || roles.has('subject')
    ? 'plain'
    : roles.has('floor') || roles.has('wall')
      ? 'scene'
      : 'uncertain';
  const subjectClass: ProgramSubjectClass = backdrop === 'plain' && roles.has('subject')
    ? 'isolated-product'
    : roles.has('floor') || roles.has('wall')
      ? 'scene-with-planes'
      : 'full-frame';

  return Object.freeze({
    backdrop,
    subjectClass,
    partRoles: sortUnique(roles),
    hasReferenceAsset,
  });
}

// ── 3. Retrieval Matching and Replay Qualification ─────────────────────────────
function backdropsCompatible(a: ProgramSceneSignature['backdrop'], b: ProgramSceneSignature['backdrop']): boolean {
  if (a === b) return true;
  if ((a === 'scene' && b === 'uncertain') || (a === 'uncertain' && b === 'scene')) return true;
  return false;
}

function sameSortedStrings(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function rgbWithinTolerance(a: Rgb, b: Rgb, maxDiff = 18): boolean {
  return Math.abs(a[0] - b[0]) <= maxDiff
    && Math.abs(a[1] - b[1]) <= maxDiff
    && Math.abs(a[2] - b[2]) <= maxDiff;
}

function jaccard(a: readonly string[], b: readonly string[]): number {
  if (a.length === 0 && b.length === 0) return 0;
  const setA = new Set(a);
  const setB = new Set(b);
  let inter = 0;
  for (const item of setA) if (setB.has(item)) inter += 1;
  const union = setA.size + setB.size - inter;
  return union > 0 ? inter / union : 0;
}

/** Optional extra-request guard terms that should downgrade an exact hit to a near match if unhandled by the entry. */
const EXTRA_SCOPE_KEYWORDS = new Set([
  'glass', 'pane', 'window', 'shadow', 'sticker', 'badge', 'logo', 'watermark', 'caption', 'text',
  'straighten', 'upscale', 'recolor', 'recolour', 'composite', 'person', 'people', 'hardware', 'handle', 'hole',
]);

function hasUnhandledExtraRequestCue(requestGoal: ProgramGoalShape, entryGoal: ProgramGoalShape): boolean {
  const entryKw = new Set(entryGoal.keywords);
  for (const kw of requestGoal.keywords) {
    if (EXTRA_SCOPE_KEYWORDS.has(kw) && !entryKw.has(kw)) return true;
  }
  return false;
}

function collectRequiredRolesFromMatteExpr(expr: RoleMatteExpr, out: Set<RoleName>): void {
  if ('role' in expr) {
    out.add(expr.role);
    return;
  }
  if ('part' in expr) {
    const inferred = partToSymbolicRole(expr.part);
    if (inferred) out.add(inferred);
    return;
  }
  if ('union' in expr) {
    for (const child of expr.union) collectRequiredRolesFromMatteExpr(child, out);
    return;
  }
  if ('intersect' in expr) {
    for (const child of expr.intersect) collectRequiredRolesFromMatteExpr(child, out);
    return;
  }
  if ('minus' in expr) {
    // Only the minuend (left) is required; subtracting an absent optional part (e.g. cast-shadow) is a valid no-op.
    collectRequiredRolesFromMatteExpr(expr.minus[0], out);
    return;
  }
  if ('ring' in expr) {
    collectRequiredRolesFromMatteExpr(expr.ring, out);
    return;
  }
  if ('holesOf' in expr) {
    collectRequiredRolesFromMatteExpr(expr.holesOf, out);
    return;
  }
  if ('box' in expr) {
    if (expr.of) collectRequiredRolesFromMatteExpr(expr.of, out);
    return;
  }
  collectRequiredRolesFromMatteExpr(expr.not, out);
}

function requiredRolesForProgram(program: RoleProgram): readonly RoleName[] {
  const required = new Set<RoleName>();
  for (const layer of [...program.pre, ...program.post]) {
    if (layer.optional) continue;
    collectRequiredRolesFromMatteExpr(layer.where, required);
  }
  if (program.reframe?.kind === 'frame') {
    if (program.reframe.subject) collectRequiredRolesFromMatteExpr(program.reframe.subject, required);
    else required.add('subject');
  }
  required.delete('person');
  return sortUnique(required);
}

function comparableLegacyRequest(goal: string): string {
  return goal.normalize('NFKC').toLowerCase()
    .replace(/\b(?:make|replace)\s+(?:the\s+)?(?:background|backdrop)(?:\s+with)?\b/gu, ' background')
    .replace(/\b(?:the|and)\b/gu, ' ')
    .replace(/(\d)\s*[×x]\s*(?=\d)/gu, '$1x')
    .replace(/[,!;?]|\.(?!\d)/gu, ' ')
    .trim().replace(/\s+/gu, ' ');
}

function comparableRecipeRequest(goal: string): string {
  // Internal punctuation and conjunctions distinguish one named part from two coordinated targets.
  return goal.normalize('NFKC').toLowerCase().trim()
    .replace(/^upscale the photo\b/u, 'upscale photo')
    .replace(/(\d)\s*[×x]\s*(?=\d)/gu, '$1x')
    .replace(/[.!?]+$/u, '')
    .trim().replace(/\s+/gu, ' ');
}

function photoAspectRatio(size: Readonly<{ width: number; height: number }>): number {
  return size.width / size.height;
}

function isExactMatch(
  entry: ProgramMemoryEntry,
  goal: string,
  requestGoal: ProgramGoalShape,
  sceneSignature: ProgramSceneSignature,
  missingRequiredRoles: readonly RoleName[],
): boolean {
  if (missingRequiredRoles.length > 0) return false;
  const comparable = entry.replayChecks ? comparableRecipeRequest : comparableLegacyRequest;
  if (comparable(goal) !== comparable(entry.roleProgram.description)) return false;
  if (!backdropsCompatible(entry.sceneSignature.backdrop, sceneSignature.backdrop)) return false;
  if (entry.sceneSignature.hasReferenceAsset && !sceneSignature.hasReferenceAsset) return false;
  if (requestGoal.actions.length === 0 || entry.goalShape.actions.length === 0) return false;

  // Allow an optional corner-marks layer on a framing template when the photo has no corner marks and the prompt didn't ask for it,
  // or require exact action equality otherwise.
  const entryRequiredActions = new Set<ProgramGoalAction>();
  for (const layer of [...entry.roleProgram.pre, ...entry.roleProgram.post]) {
    if (layer.optional) continue;
    const roles = new Set<RoleName>();
    collectRolesFromMatteExpr(layer.where, roles);
    entryRequiredActions.add(classifyRoleLayerAction(layer, roles));
  }
  if (entry.roleProgram.reframe) entryRequiredActions.add(entry.roleProgram.reframe.kind);

  const actionsMatchExact = sameSortedStrings(requestGoal.actions, entry.goalShape.actions)
    || (requestGoal.actions.every(a => entry.goalShape.actions.includes(a))
      && [...entryRequiredActions].every(a => requestGoal.actions.includes(a)));
  if (!actionsMatchExact) return false;

  if (requestGoal.reframeKind !== entry.goalShape.reframeKind) return false;

  if (requestGoal.reframeKind === 'frame') {
    const reframe = entry.roleProgram.reframe;
    if (/\bsquare\b/iu.test(goal) && (reframe?.kind !== 'frame' || !reframe.square)) return false;
    const marginPixels = parseFrameMarginPixelsFromText(goal);
    if (entry.replayChecks && marginPixels !== null && (reframe?.kind !== 'frame' || reframe.marginPixels !== marginPixels)) return false;
    if (requestGoal.frameSize !== null) {
      const es = entry.goalShape.frameSize;
      if (!es || es.width !== requestGoal.frameSize.width || es.height !== requestGoal.frameSize.height) return false;
    }
    if (requestGoal.frameMargin !== null) {
      const em = entry.goalShape.frameMargin;
      if (em === null || Math.abs(em - requestGoal.frameMargin) > 0.015) return false;
    }
  }
  if (entry.replayChecks && entry.roleProgram.reframe?.kind === 'upscale') {
    const reframe = entry.roleProgram.reframe;
    const size = requestGoal.frameSize;
    const scale = /\b(\d+(?:\.\d+)?)\s*[×x](?!\s*\d)/iu.exec(goal);
    if (size && (reframe.width !== size.width || reframe.height !== size.height)) return false;
    if (scale && reframe.scale !== Number(scale[1])) return false;
  }

  if (requestGoal.targetRgb !== null) {
    if (!entry.goalShape.targetRgb || !rgbWithinTolerance(requestGoal.targetRgb, entry.goalShape.targetRgb)) {
      return false;
    }
  }

  if (requestGoal.actions.includes('adjust-tone')) {
    if (requestGoal.toneDirection === null || requestGoal.toneDirection !== entry.goalShape.toneDirection) {
      return false;
    }
  }

  if (requestGoal.targetRoles.length > 0) {
    const entryRoles = new Set(entry.goalShape.targetRoles);
    for (const role of requestGoal.targetRoles) {
      if (role === 'full-frame') continue;
      if (!entryRoles.has(role)) return false;
    }
  }

  if (hasUnhandledExtraRequestCue(requestGoal, entry.goalShape)) return false;

  return true;
}

function scoreEntrySimilarity(
  entry: ProgramMemoryEntry,
  requestGoal: ProgramGoalShape,
  sceneSignature: ProgramSceneSignature,
  matchedRoles: readonly RoleName[],
  goal = '',
): number {
  const backdropScore = backdropsCompatible(entry.sceneSignature.backdrop, sceneSignature.backdrop) ? 1 : 0;
  if (backdropScore === 0) return 0;
  if (entry.sceneSignature.hasReferenceAsset && !sceneSignature.hasReferenceAsset) return 0;

  const actionScore = jaccard(requestGoal.actions, entry.goalShape.actions);
  // Never force a near-match diff when the request has zero action overlap with the remembered edit.
  if (requestGoal.actions.length === 0 || entry.goalShape.actions.length === 0 || actionScore === 0) {
    return 0;
  }
  if (
    requestGoal.actions.includes('adjust-tone')
    && entry.goalShape.actions.includes('adjust-tone')
    && requestGoal.toneDirection !== null
    && entry.goalShape.toneDirection !== null
    && requestGoal.toneDirection !== entry.goalShape.toneDirection
  ) {
    return 0;
  }
  const reqSpecificRoles = requestGoal.targetRoles.filter(r => r !== 'full-frame');
  const entrySpecificRoles = entry.goalShape.targetRoles.filter(r => r !== 'full-frame');
  if (reqSpecificRoles.length > 0 && entrySpecificRoles.length > 0 && jaccard(reqSpecificRoles, entrySpecificRoles) === 0) {
    return 0;
  }

  const roleScore = jaccard(sceneSignature.partRoles, entry.sceneSignature.partRoles);
  const targetRoleScore = requestGoal.targetRoles.length > 0
    ? jaccard(requestGoal.targetRoles, entry.goalShape.targetRoles)
    : (matchedRoles.length > 0 ? 0.5 : 0);
  const keywordScore = jaccard(requestGoal.keywords, entry.goalShape.keywords);
  const reframeBonus = requestGoal.reframeKind !== null && requestGoal.reframeKind === entry.goalShape.reframeKind ? 0.08 : 0;
  // When the person explicitly names a selected catalogue Look in their request (e.g. adapting its frame size),
  // boost near-match ranking without ever overriding exact-match incompatibilities.
  let namedCatalogueBonus = 0;
  if (entry.sourceKind === 'catalogue-method' && goal.trim().length > 0 && entry.roleProgram.name.trim().length >= 4) {
    const normalizedName = entry.roleProgram.name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const normalizedGoal = goal.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (normalizedName.length >= 4 && normalizedGoal.includes(normalizedName)) {
      namedCatalogueBonus = 0.2;
    }
  }
  const provenanceBonus = Math.min(0.04, Math.log2(1 + entry.keepCount + entry.successCount) * 0.015);
  const failurePenalty = Math.min(0.3, entry.consecutiveFailures * 0.15 + entry.failureCount * 0.04);

  const raw = actionScore * 0.55
    + targetRoleScore * 0.15
    + roleScore * 0.1
    + keywordScore * 0.2
    + reframeBonus
    + namedCatalogueBonus
    + provenanceBonus
    - failurePenalty;

  return Math.max(0, Math.min(1, Math.round(raw * 1000) / 1000));
}

/** The scene roles `extractGoalShapeFromRequest` reads; every combination of them covers every scene a photo can have. */
const GOAL_SCENE_ROLES = ['corner-marks', 'margin-text', 'subject', 'floor'] as const satisfies readonly RoleName[];

/**
 * Whether `retrieve` could return a kept edit for these words on some photo. The scene is known only after the photo has
 * been read, so this scores each edit against its own scene (the best case) and never misses one `retrieve` returns.
 */
export function mayRecallKeptEdit(entries: readonly ProgramMemoryEntry[], request: Readonly<{
  goal: string;
  /** A checked recipe (`replayChecks`) may be used for this request. */
  replayHere: boolean;
  hasReference: boolean;
}>): boolean {
  const usable = entries.filter(entry => !entry.retired && (!entry.replayChecks || request.replayHere));
  if (usable.length === 0) return false;
  const shapes = Array.from({ length: 1 << GOAL_SCENE_ROLES.length }, (_, bits) => extractGoalShapeFromRequest(request.goal, {
    backdrop: 'uncertain', subjectClass: 'full-frame', hasReferenceAsset: request.hasReference,
    partRoles: GOAL_SCENE_ROLES.filter((_role, index) => bits & (1 << index)),
  }));
  return usable.some(entry => {
    const comparable = entry.replayChecks ? comparableRecipeRequest : comparableLegacyRequest;
    if (comparable(request.goal) === comparable(entry.roleProgram.description)) return true;
    const scene = { ...entry.sceneSignature, hasReferenceAsset: request.hasReference };
    return shapes.some(shape => scoreEntrySimilarity(entry, shape, scene, entry.sceneSignature.partRoles, request.goal)
      >= PROGRAM_MEMORY_LIMITS.nearMatchScoreThreshold);
  });
}

function isQualifiedForZeroPlanTokens(entry: ProgramMemoryEntry): boolean {
  if (entry.retired || entry.consecutiveFailures > 0) return false;
  if (entry.sourceKind === 'catalogue-method') return true;
  if (entry.replayChecks?.length) return entry.photoAspectRatio !== undefined;
  return (entry.qualifiedPhotoHashes?.length ?? 0) >= PROGRAM_MEMORY_LIMITS.minQualifiedPhotos;
}

function shouldRetire(entry: Pick<ProgramMemoryEntry, 'consecutiveFailures' | 'failureCount' | 'successCount'>): boolean {
  return entry.consecutiveFailures >= PROGRAM_MEMORY_LIMITS.maxConsecutiveFailuresBeforeRetire
    || (entry.failureCount >= PROGRAM_MEMORY_LIMITS.minTotalFailuresBeforeRetire && entry.failureCount > entry.successCount);
}
// ── 4. Snapshot Parsing and Serialization ──────────────────────────────────────

// ── Strict Serialization & Parsing (on-device only) ──────────────────────────

function parseSceneSignature(value: unknown): ProgramSceneSignature | null {
  const rec = readExactDataRecord(value, { required: ['backdrop', 'subjectClass', 'partRoles', 'hasReferenceAsset'] });
  if (!rec) return null;
  if (rec.backdrop !== 'plain' && rec.backdrop !== 'transparent' && rec.backdrop !== 'scene' && rec.backdrop !== 'uncertain') return null;
  if (typeof rec.subjectClass !== 'string' || !SUBJECT_CLASSES.has(rec.subjectClass as ProgramSubjectClass)) return null;
  if (typeof rec.hasReferenceAsset !== 'boolean') return null;
  const roles = readDenseDataArray(rec.partRoles, ROLE_NAMES.length);
  if (!roles || !roles.every((r): r is RoleName => typeof r === 'string' && ROLE_NAME_SET.has(r))) return null;
  return Object.freeze({
    backdrop: rec.backdrop,
    subjectClass: rec.subjectClass as ProgramSubjectClass,
    partRoles: sortUnique(roles),
    hasReferenceAsset: rec.hasReferenceAsset,
  });
}

function parseGoalShape(value: unknown): ProgramGoalShape | null {
  const rec = readExactDataRecord(value, {
    required: ['actions', 'targetRoles', 'reframeKind', 'frameSize', 'frameMargin', 'targetRgb', 'toneDirection', 'keywords'],
  });
  if (!rec) return null;
  const actions = readDenseDataArray(rec.actions, PROGRAM_GOAL_ACTIONS.length);
  const targetRoles = readDenseDataArray(rec.targetRoles, ROLE_NAMES.length);
  const keywords = readDenseDataArray(rec.keywords, PROGRAM_MEMORY_LIMITS.maxKeywords);
  if (
    !actions || !actions.every((a): a is ProgramGoalAction => typeof a === 'string' && GOAL_ACTION_SET.has(a))
    || !targetRoles || !targetRoles.every((r): r is RoleName => typeof r === 'string' && ROLE_NAME_SET.has(r))
    || !keywords || !keywords.every((k): k is string => typeof k === 'string' && k.length >= 1 && k.length <= 64)
  ) {
    return null;
  }
  if (rec.reframeKind !== null && rec.reframeKind !== 'frame' && rec.reframeKind !== 'straighten' && rec.reframeKind !== 'upscale') {
    return null;
  }
  let frameSize: ProgramGoalShape['frameSize'] = null;
  if (rec.frameSize !== null) {
    const fs = readExactDataRecord(rec.frameSize, { required: ['width', 'height', 'square'] });
    if (!fs || typeof fs.width !== 'number' || !Number.isSafeInteger(fs.width) || fs.width < 16 || fs.width > 16_384
      || typeof fs.height !== 'number' || !Number.isSafeInteger(fs.height) || fs.height < 16 || fs.height > 16_384
      || typeof fs.square !== 'boolean') {
      return null;
    }
    frameSize = Object.freeze({ width: fs.width, height: fs.height, square: fs.square });
  }
  if (rec.frameMargin !== null && (typeof rec.frameMargin !== 'number' || !Number.isFinite(rec.frameMargin) || rec.frameMargin < 0 || rec.frameMargin > 0.49)) {
    return null;
  }
  let targetRgb: Rgb | null = null;
  if (rec.targetRgb !== null) {
    const arr = readDenseDataArray(rec.targetRgb, 3);
    if (!arr || arr.length !== 3 || !arr.every(c => typeof c === 'number' && Number.isSafeInteger(c) && c >= 0 && c <= 255)) {
      return null;
    }
    targetRgb = Object.freeze([arr[0] as number, arr[1] as number, arr[2] as number] as const);
  }
  if (rec.toneDirection !== null && (typeof rec.toneDirection !== 'string' || !TONE_DIRECTIONS.has(rec.toneDirection as NonNullable<ProgramGoalShape['toneDirection']>))) {
    return null;
  }
  return Object.freeze({
    actions: sortUnique(actions),
    targetRoles: sortUnique(targetRoles),
    reframeKind: rec.reframeKind,
    frameSize,
    frameMargin: rec.frameMargin,
    targetRgb,
    toneDirection: rec.toneDirection as ProgramGoalShape['toneDirection'],
    keywords: sortUnique(keywords),
  });
}

function parseMemoryEntry(value: unknown): ProgramMemoryEntry | null {
  const rec = readExactDataRecord(value, {
    required: [
      'entryId', 'templateDigest', 'sourceKind', 'roleProgram', 'sceneSignature', 'goalShape',
      'keepCount', 'successCount', 'failureCount', 'consecutiveFailures', 'retired', 'createdAt', 'lastUsedAt',
    ],
    optional: ['methodId', 'lastFailureReason', 'qualifiedPhotoHashes', 'replayChecks', 'photoOrientation', 'photoAspectRatio'],
  });
  if (!rec) return null;
  if (typeof rec.entryId !== 'string' || !/^[A-Za-z0-9_.:-]{1,128}$/.test(rec.entryId)) return null;
  if (typeof rec.templateDigest !== 'string' || !/^[a-f0-9]{64}$/.test(rec.templateDigest)) return null;
  if (rec.sourceKind !== 'kept-program' && rec.sourceKind !== 'catalogue-method') return null;
  const roleProgram = parseRoleProgram(rec.roleProgram, rec.sourceKind === 'kept-program' ? { bindRememberedGeometry: true } : undefined);
  const sceneSignature = parseSceneSignature(rec.sceneSignature);
  const goalShape = parseGoalShape(rec.goalShape);
  if (!roleProgram || !sceneSignature || !goalShape) return null;
  const nonNegInt = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
  if (!nonNegInt(rec.keepCount) || !nonNegInt(rec.successCount) || !nonNegInt(rec.failureCount)
    || !nonNegInt(rec.consecutiveFailures) || typeof rec.retired !== 'boolean'
    || !nonNegInt(rec.createdAt) || !nonNegInt(rec.lastUsedAt)) {
    return null;
  }
  if (rec.methodId !== undefined && (typeof rec.methodId !== 'string' || rec.methodId.length === 0 || rec.methodId.length > 128)) {
    return null;
  }
  if (rec.lastFailureReason !== undefined && (typeof rec.lastFailureReason !== 'string' || rec.lastFailureReason.length > 400)) {
    return null;
  }
  let qualifiedPhotoHashes: readonly string[] | undefined;
  const replayChecks = rec.replayChecks === undefined ? undefined : parseReplayChecks(rec.replayChecks);
  if (replayChecks === null) return null;
  const orientation = rec.photoOrientation;
  if (orientation !== undefined && orientation !== 'portrait' && orientation !== 'square' && orientation !== 'landscape') return null;
  const aspectRatio = rec.photoAspectRatio;
  if (aspectRatio !== undefined && (typeof aspectRatio !== 'number' || !Number.isFinite(aspectRatio) || aspectRatio <= 0)) return null;
  // Older snapshots can contain whole-photo entries admitted before the ordinary local route was excluded from replay.
  const isWholePhotoEdit = roleProgram.reframe === null && [...roleProgram.pre, ...roleProgram.post].every(layer =>
    'role' in layer.where && layer.where.role === 'full-frame',
  );
  if (rec.qualifiedPhotoHashes !== undefined) {
    const rawHashes = readDenseDataArray(rec.qualifiedPhotoHashes, PROGRAM_MEMORY_LIMITS.maxQualifiedPhotoHashes);
    if (!rawHashes || !rawHashes.every((h): h is string => typeof h === 'string' && /^[a-f0-9]{64}$/.test(h))) {
      return null;
    }
    qualifiedPhotoHashes = sortUnique(rawHashes);
  }
  return Object.freeze({
    entryId: rec.entryId,
    templateDigest: rec.templateDigest,
    sourceKind: rec.sourceKind,
    ...(rec.methodId !== undefined ? { methodId: rec.methodId } : {}),
    roleProgram,
    sceneSignature,
    goalShape,
    ...(qualifiedPhotoHashes !== undefined ? { qualifiedPhotoHashes } : {}),
    ...(replayChecks && !isWholePhotoEdit ? { replayChecks } : {}),
    ...(orientation ? { photoOrientation: orientation } : {}),
    ...(aspectRatio !== undefined ? { photoAspectRatio: aspectRatio } : {}),
    keepCount: rec.keepCount,
    successCount: rec.successCount,
    failureCount: rec.failureCount,
    consecutiveFailures: rec.consecutiveFailures,
    retired: rec.retired,
    createdAt: rec.createdAt,
    lastUsedAt: rec.lastUsedAt,
    ...(rec.lastFailureReason !== undefined ? { lastFailureReason: rec.lastFailureReason } : {}),
  });
}

/**
 * Parser for a persisted on-device `ProgramMemorySnapshot`. A wrong envelope is null. An entry that does not parse,
 * or repeats an earlier id, is dropped and the rest are kept in order, so one damaged recipe cannot empty the project's
 * memory on the next save; `onDropped` hears how many were dropped (only when some were).
 */
export function parseProgramMemorySnapshot(raw: unknown, onDropped?: (count: number) => void): ProgramMemorySnapshot | null {
  try {
    canonicalStableJson(raw, MEMORY_JSON_BUDGET);
  } catch {
    return null;
  }
  const rec = readExactDataRecord(raw, { required: ['schema', 'entries'] });
  if (!rec || rec.schema !== PROGRAM_MEMORY_SCHEMA) return null;
  const list = readDenseDataArray(rec.entries, PROGRAM_MEMORY_LIMITS.maxEntries);
  if (!list) return null;
  const entries: ProgramMemoryEntry[] = [];
  const seen = new Set<string>();
  let dropped = 0;
  for (const item of list) {
    const entry = parseMemoryEntry(item);
    if (!entry || seen.has(entry.entryId)) {
      dropped++;
      continue;
    }
    seen.add(entry.entryId);
    entries.push(entry);
  }
  if (dropped > 0) onDropped?.(dropped);
  return Object.freeze({ schema: PROGRAM_MEMORY_SCHEMA, entries: Object.freeze(entries) });
}

export function serializeProgramMemorySnapshot(snapshot: ProgramMemorySnapshot): string {
  return canonicalStableJson(snapshot, MEMORY_JSON_BUDGET);
}
// ── 5. Memory Admission and Retrieval Contracts ────────────────────────────────

// ── Unified Program Memory Store (kept programs + catalogue methods) ─────────

export interface AdmitKeptProgramInput {
  readonly program: LayerProgram;
  readonly scene: LayerProgramWireScene | SceneModel;
  readonly goal: string;
  readonly name?: string;
  /** Admission requires the person's explicit Keep action. */
  readonly keptByPerson: boolean;
  /** Admission requires all measured checks to have passed with zero gating doubts. */
  readonly measuredChecksPassed: boolean;
  /** Admission refuses any draft whose verdict is `'look'`, `'partial'`, or `'pending'`. */
  readonly verdictState?: VerdictState | 'pending';
  /** A clean local draft can qualify without shared previews when its measured checks are recorded. */
  readonly sharePreviews?: boolean;
  /** Admission requires exact outside-matte preservation (`0` max delta). */
  readonly outsideMatteMaxDelta?: number;
  /** Admission requires fail-closed person protection to hold. */
  readonly personProtected?: boolean;
  /** Measured scene-linear luminance per role from the source photo for relative tone normalization. */
  readonly partLuminanceByRole?: Readonly<Partial<Record<RoleName, number>>>;
  /** Measured backdrop RGB from the source photo so sampled backdrop fills generalize to a scene role. */
  readonly backdropRgb?: Rgb | null;
  /** Deterministic checks that passed on the draft, indexed by operation position rather than task-local layer ID. */
  readonly replayChecks?: readonly string[];
  readonly nowMs?: number;
}

export interface AdmitCatalogueMethodInput {
  readonly methodVersion?: GeneralImageMethodVersion;
  readonly roleProgram?: RoleProgram;
  readonly methodId?: string;
  readonly qualified: boolean;
  readonly goal?: string;
  readonly sceneSignature?: ProgramSceneSignature;
  readonly nowMs?: number;
}

export type ProgramMemoryAdmitResult =
  | Readonly<{ status: 'admitted' | 'reinforced'; entry: ProgramMemoryEntry }>
  | Readonly<{ status: 'rejected'; reason: string }>;

export interface ProgramMemoryRetrieveInput {
  readonly goal: string;
  readonly sceneSignature: ProgramSceneSignature;
  readonly atlas: PartAtlas;
  readonly tier: RoleProgramRuntimeTier;
  readonly sourceSha256: string;
  readonly steerEpoch?: number;
  readonly maxNearMatches?: number;
  /** Measured scene-linear luminance per role on the target photo for scene-normalized tone compilation. */
  readonly partLuminanceByRole?: Readonly<Partial<Record<RoleName, number>>>;
  /** Measured backdrop RGB on the target photo for resolving scene-role backdrop fills. */
  readonly backdropRgb?: Rgb | null;
  readonly sceneTilt?: number | null;
}

function parseReplayChecks(value: unknown): readonly string[] | null {
  const checks = readDenseDataArray(value, 128);
  if (!checks?.length || !checks.every((check): check is string => typeof check === 'string'
    && /^(?:(?:pre|post)-\d+|reframe):(?:outside-matte-exact|person-protected|effect-present|output-size|margins|tilt)$/.test(check))) return null;
  return sortUnique(checks);
}

function hasVerifiableReplayOperations(program: LayerProgram, goal: string): boolean {
  // Mask and pixel-delta checks alone cannot establish that an inferred removal or tonal result matches intent.
  // Native geometry has its own checks. A numeric exposure request can be bound exactly to its adjustment node.
  const exposure = /\b(?:by|adjustment|at|of)\s+([+-]?\d+(?:\.\d+)?)\s*ev\b/i.exec(goal)
    ?? /([+-]\d+(?:\.\d+)?)\s*ev\b/i.exec(goal);
  return [...program.pre, ...program.post].every(layer => exposure !== null
    && layer.kind === 'adjust' && layer.node.type === 'exposure'
    && !('part' in layer.where && (layer.where.part === 'whole-photo' || layer.where.part === 'full-frame'))
    && layer.node.params.exposure === Number(exposure[1])
    && (layer.node.opacity === 1 || layer.node.opacity === undefined)
    && (layer.node.params.blackLevel === 0 || layer.node.params.blackLevel === undefined));
}

export interface ProgramMemoryStore {
  list(options?: { readonly includeRetired?: boolean }): readonly ProgramMemoryEntry[];
  get(entryId: string): ProgramMemoryEntry | null;
  admitKeptProgram(input: AdmitKeptProgramInput): Promise<ProgramMemoryAdmitResult>;
  admitCatalogueMethod(input: AdmitCatalogueMethodInput): Promise<ProgramMemoryAdmitResult>;
  retrieve(input: ProgramMemoryRetrieveInput): ProgramMemoryRetrievalResult;
  recordSuccess(entryId: string, nowMs?: number): ProgramMemoryEntry | null;
  recordFailure(entryId: string, reason: string, nowMs?: number): ProgramMemoryEntry | null;
  clear(): void;
  snapshot(): ProgramMemorySnapshot;
}

// ── 6. Memory Store and Local Persistence ──────────────────────────────────────
export function createProgramMemoryStore(
  initial?: ProgramMemorySnapshot | readonly ProgramMemoryEntry[],
  onChange?: (snapshot: ProgramMemorySnapshot) => void,
): ProgramMemoryStore {
  const entries = new Map<string, ProgramMemoryEntry>();
  const initialList = initial ? (Array.isArray(initial) ? initial : (initial as ProgramMemorySnapshot).entries) : [];
  for (const item of initialList) {
    const parsed = parseMemoryEntry(item);
    if (parsed && entries.size < PROGRAM_MEMORY_LIMITS.maxEntries) {
      entries.set(parsed.entryId, parsed);
    }
  }

  const notify = () => {
    if (!onChange) return;
    onChange(Object.freeze({
      schema: PROGRAM_MEMORY_SCHEMA,
      entries: Object.freeze([...entries.values()]),
    }));
  };

  const enforceCapacity = () => {
    if (entries.size <= PROGRAM_MEMORY_LIMITS.maxEntries) return;
    // Evict retired entries first, then least recently used low-keep entries.
    const ordered = [...entries.values()].sort((a, b) =>
      (Number(b.retired) - Number(a.retired))
      || (a.keepCount - b.keepCount)
      || (a.lastUsedAt - b.lastUsedAt),
    );
    while (entries.size > PROGRAM_MEMORY_LIMITS.maxEntries && ordered.length > 0) {
      const victim = ordered.shift()!;
      entries.delete(victim.entryId);
    }
  };

  const stripInjectedPersonProtect = (expr: RoleMatteExpr | undefined): RoleMatteExpr | undefined => {
    if (!expr) return undefined;
    if ('role' in expr && expr.role === 'person') return undefined;
    if ('union' in expr) {
      const kept = expr.union
        .map(child => stripInjectedPersonProtect(child))
        .filter((child): child is RoleMatteExpr => child !== undefined);
      if (kept.length === 0) return undefined;
      return kept.length === 1 ? kept[0] : { union: kept };
    }
    return expr;
  };

  const stripContinuousToneTargets = (program: RoleProgram): RoleProgram => {
    const allIds = [...program.pre, ...program.post].map(layer => layer.id);
    const idMap = new Map(allIds.map((id, idx) => [id, `layer-${idx}`]));
    const stripLayers = (layers: readonly RoleLayer[]): RoleLayer[] => layers.map(layer => {
      const canonicalId = idMap.get(layer.id) ?? layer.id;
      const canonicalProtect = stripInjectedPersonProtect(layer.protect);
      if (layer.kind === 'adjust') {
        const { protect: _ignoredProtect, ...rest } = layer;
        return {
          ...rest,
          id: canonicalId,
          intent: '',
          ...(canonicalProtect ? { protect: canonicalProtect } : {}),
          ...(layer.toneSync && layer.toneSync.referenceLuminance !== undefined
            ? { toneSync: { ...layer.toneSync, referenceLuminance: 0 } }
            : {}),
        };
      }
      const { protect: _ignoredProtect, ...rest } = layer;
      return {
        ...rest,
        id: canonicalId,
        intent: '',
        ...(canonicalProtect ? { protect: canonicalProtect } : {}),
        ...(layer.over !== undefined ? { over: idMap.get(layer.over) ?? layer.over } : {}),
      };
    });
    return {
      ...program,
      templateId: 'kept-structural',
      name: 'kept',
      description: '',
      pre: stripLayers(program.pre),
      post: stripLayers(program.post),
    };
  };

  const blendToneTargets = (existing: RoleProgram, incoming: RoleProgram, existingWeight: number): RoleProgram => {
    const blendLayers = (prevLayers: readonly RoleLayer[], nextLayers: readonly RoleLayer[]): RoleLayer[] => nextLayers.map((next, idx) => {
      const prev = prevLayers[idx];
      if (
        next.kind !== 'adjust'
        || !prev
        || prev.kind !== 'adjust'
        || next.toneSync?.referenceLuminance === undefined
        || prev.toneSync?.referenceLuminance === undefined
      ) {
        return next;
      }
      const blended = Math.round(((prev.toneSync.referenceLuminance * existingWeight + next.toneSync.referenceLuminance) / (existingWeight + 1)) * 10000) / 10000;
      return {
        ...next,
        toneSync: {
          ...next.toneSync,
          referenceLuminance: blended,
        },
      };
    });
    return {
      ...incoming,
      pre: blendLayers(existing.pre, incoming.pre),
      post: blendLayers(existing.post, incoming.post),
    };
  };

  const upsertEntry = async (params: {
    readonly roleProgram: RoleProgram;
    readonly sceneSignature: ProgramSceneSignature;
    readonly goalShape: ProgramGoalShape;
    readonly sourceKind: ProgramMemoryEntry['sourceKind'];
    readonly methodId?: string;
    readonly photoHash?: string;
    readonly replayChecks?: readonly string[];
    readonly photoAspectRatio?: number;
    readonly nowMs: number;
  }): Promise<ProgramMemoryAdmitResult> => {
    const templateDigest = await digestRoleProgram(params.roleProgram);
    // Group kept programs by structural RoleProgram identity (ignoring continuous toneSync.targetLinearLuma drift
    // across photos) so a second photo running the same relative edit qualifies the entry and updates its running target.
    const structuralDigest = params.methodId
      ? templateDigest
      : params.replayChecks
        ? await sha256Text(JSON.stringify([
            stripContinuousToneTargets(params.roleProgram), comparableRecipeRequest(params.roleProgram.description),
            params.photoAspectRatio, params.sceneSignature, params.replayChecks,
          ]), { domain: 'program-memory-checked-recipe-v1' })
        : await digestRoleProgram(stripContinuousToneTargets(params.roleProgram));
    const entryId = params.methodId
      ? `method:${params.methodId}:${templateDigest.slice(0, 12)}`
      : `mem:${structuralDigest.slice(0, 16)}`;
    const existing = entries.get(entryId);
    if (existing) {
      const mergedRoleProgram = params.methodId
        ? params.roleProgram
        : blendToneTargets(existing.roleProgram, params.roleProgram, existing.keepCount);
      const mergedDigest = mergedRoleProgram === params.roleProgram
        ? templateDigest
        : await digestRoleProgram(mergedRoleProgram);
      const nextHashes = params.photoHash
        ? sortUnique([...(existing.qualifiedPhotoHashes ?? []), params.photoHash]).slice(0, PROGRAM_MEMORY_LIMITS.maxQualifiedPhotoHashes)
        : existing.qualifiedPhotoHashes;
      const updated: ProgramMemoryEntry = Object.freeze({
        ...existing,
        templateDigest: mergedDigest,
        roleProgram: mergedRoleProgram,
        sceneSignature: params.sceneSignature,
        goalShape: params.goalShape,
        ...(nextHashes !== undefined ? { qualifiedPhotoHashes: nextHashes } : {}),
        keepCount: existing.keepCount + 1,
        successCount: existing.successCount + 1,
        consecutiveFailures: 0,
        retired: false,
        lastUsedAt: params.nowMs,
      });
      entries.set(entryId, updated);
      notify();
      return Object.freeze({ status: 'reinforced' as const, entry: updated });
    }
    const created: ProgramMemoryEntry = Object.freeze({
      entryId,
      templateDigest,
      sourceKind: params.sourceKind,
      ...(params.methodId ? { methodId: params.methodId } : {}),
      roleProgram: params.roleProgram,
      sceneSignature: params.sceneSignature,
      goalShape: params.goalShape,
      ...(params.photoHash ? { qualifiedPhotoHashes: Object.freeze([params.photoHash]) } : {}),
      ...(params.replayChecks ? { replayChecks: params.replayChecks, photoAspectRatio: params.photoAspectRatio } : {}),
      keepCount: 1,
      successCount: 1,
      failureCount: 0,
      consecutiveFailures: 0,
      retired: false,
      createdAt: params.nowMs,
      lastUsedAt: params.nowMs,
    });
    entries.set(entryId, created);
    enforceCapacity();
    notify();
    return Object.freeze({ status: 'admitted' as const, entry: created });
  };

  return {
    list(options) {
      const includeRetired = options?.includeRetired === true;
      return Object.freeze(
        [...entries.values()]
          .filter(e => includeRetired || !e.retired)
          .sort((a, b) => (b.lastUsedAt - a.lastUsedAt) || a.entryId.localeCompare(b.entryId)),
      );
    },

    get(entryId) {
      return entries.get(entryId) ?? null;
    },

    async admitKeptProgram(input) {
      if (!input.keptByPerson) {
        return Object.freeze({ status: 'rejected' as const, reason: 'Program memory admission requires the person’s Keep.' });
      }
      if (!input.measuredChecksPassed) {
        return Object.freeze({ status: 'rejected' as const, reason: 'Program memory admission requires passing measured checks.' });
      }
      if (input.verdictState !== undefined && input.verdictState !== 'clean') {
        return Object.freeze({ status: 'rejected' as const, reason: 'Program memory refuses drafts with visual doubts or incomplete review.' });
      }
      const canCheckReplay = input.replayChecks && hasVerifiableReplayOperations(input.program, input.goal);
      if (input.sharePreviews === false && !canCheckReplay) {
        return Object.freeze({ status: 'rejected' as const, reason: 'Program memory refuses unreviewed drafts without shared visual evidence.' });
      }
      if ((input.outsideMatteMaxDelta ?? 0) > 0) {
        return Object.freeze({ status: 'rejected' as const, reason: 'Program memory refuses edits with non-zero outside-matte delta.' });
      }
      if (input.personProtected === false) {
        return Object.freeze({ status: 'rejected' as const, reason: 'Program memory refuses edits that failed person protection.' });
      }
      const roleProgram = generalizeLayerProgramToRoleProgram({
        program: input.program,
        scene: input.scene,
        goal: input.goal,
        name: input.name,
        partLuminanceByRole: input.partLuminanceByRole,
        backdropRgb: input.backdropRgb,
      });
      if (!roleProgram) {
        return Object.freeze({
          status: 'rejected' as const,
          reason: 'Program could not be generalized to photo-independent symbolic roles (generative or single-photo coordinate-bound).',
        });
      }
      const sceneSignature = extractSceneSignature(input.scene);
      const goalShape = extractGoalShapeFromRoleProgram(roleProgram, input.goal);
      const replayChecks = canCheckReplay ? parseReplayChecks(input.replayChecks) : null;
      if (canCheckReplay && (!replayChecks || sceneSignature.hasReferenceAsset)) {
        return Object.freeze({ status: 'rejected' as const, reason: 'A checked recipe needs local checks and no reference assets.' });
      }
      const nativeSize = 'listNumberedParts' in input.scene ? input.scene.geometry.native : input.scene.native;
      const photoHash = await sha256Text(input.program.sourceSha256, { domain: 'program-memory-photo-v1' });
      return upsertEntry({
        roleProgram,
        sceneSignature,
        goalShape,
        sourceKind: 'kept-program',
        photoHash,
        ...(replayChecks ? { replayChecks, photoAspectRatio: photoAspectRatio(nativeSize) } : {}),
        nowMs: Math.max(0, Math.floor(input.nowMs ?? Date.now())),
      });
    },

    async admitCatalogueMethod(input) {
      if (!input.qualified) {
        return Object.freeze({ status: 'rejected' as const, reason: 'Catalogue method must be qualified before entering program memory.' });
      }
      let roleProgram: RoleProgram;
      let methodId = input.methodId;
      let goal = input.goal;
      if (input.roleProgram) {
        const parsed = parseRoleProgram(input.roleProgram);
        if (!parsed) return Object.freeze({ status: 'rejected' as const, reason: 'Invalid RoleProgram.' });
        roleProgram = parsed;
      } else if (input.methodVersion) {
        if (isLegacyReadOnlyMethodSchema(input.methodVersion.definition.schema)) {
          return Object.freeze({ status: 'rejected' as const, reason: 'Legacy v1-v5 methods stay strictly read-only.' });
        }
        if (input.methodVersion.definition.schema !== GENERAL_IMAGE_METHOD_SCHEMA_V6) {
          return Object.freeze({ status: 'rejected' as const, reason: 'Only v6 catalogue methods unify into role-bound program memory.' });
        }
        try {
          roleProgram = compileMethodV6ToRoleProgram(input.methodVersion.definition, {
            sourceMethodDigest: input.methodVersion.contentDigest,
          });
        } catch (error) {
          return Object.freeze({
            status: 'rejected' as const,
            reason: error instanceof Error ? error.message : 'Failed to compile v6 method to RoleProgram.',
          });
        }
        methodId = methodId ?? input.methodVersion.methodId;
        goal = goal ?? `${input.methodVersion.definition.name} ${input.methodVersion.definition.purpose}`.trim();
      } else {
        return Object.freeze({ status: 'rejected' as const, reason: 'Either roleProgram or methodVersion is required.' });
      }
      const sceneSignature = input.sceneSignature ?? deriveSceneSignatureFromRoleProgram(roleProgram);
      const goalShape = extractGoalShapeFromRoleProgram(roleProgram, goal);
      return upsertEntry({
        roleProgram,
        sceneSignature,
        goalShape,
        sourceKind: 'catalogue-method',
        methodId,
        nowMs: Math.max(0, Math.floor(input.nowMs ?? Date.now())),
      });
    },

    retrieve(input) {
      const requestGoal = extractGoalShapeFromRequest(input.goal, input.sceneSignature);
      const maxNear = input.maxNearMatches ?? PROGRAM_MEMORY_LIMITS.maxNearMatches;
      const scoredExact: RetrievedProgramMatch[] = [];
      const scoredNear: RetrievedProgramMatch[] = [];
      const sceneRoleSet = new Set<RoleName>(input.sceneSignature.partRoles);

      for (const entry of entries.values()) {
        if (entry.retired) continue;
        // Retrieval strictly uses sceneSignature and goalShape — never sourceSha256 or pixel coordinates.
        const requiredRoles = requiredRolesForProgram(entry.roleProgram);
        const matchedRoles = sortUnique(entry.sceneSignature.partRoles.filter(r => sceneRoleSet.has(r)));
        const score = scoreEntrySimilarity(entry, requestGoal, input.sceneSignature, matchedRoles, input.goal);
        const sameCheckedIntent = entry.replayChecks
          && comparableRecipeRequest(entry.roleProgram.description) === comparableRecipeRequest(input.goal);

        const compiled = compileRoleProgramToLayerProgram(entry.roleProgram, {
          sourceSha256: input.sourceSha256,
          atlas: input.atlas,
          tier: input.tier,
          steerEpoch: input.steerEpoch ?? 0,
          partLuminanceByRole: input.partLuminanceByRole,
          backdropRgb: input.backdropRgb,
          ...(entry.sourceKind === 'kept-program' ? { bindRememberedGeometry: true as const } : {}),
          sceneTilt: input.sceneTilt,
        });
        const hasCompiledWork = compiled.program.pre.length > 0
          || compiled.program.reframe !== null
          || compiled.program.post.length > 0;
        const hasAmbiguityOrIncompatible =
          (compiled.ambiguousRoles?.length ?? 0) > 0
          || (compiled.incompatibleParameters?.length ?? 0) > 0
          // A fixed place that could not be placed: the layer or its protection was dropped, so never replay it.
          || (compiled.boxHolds?.length ?? 0) > 0;
        if (!hasCompiledWork || hasAmbiguityOrIncompatible || compiled.missingRequiredRoles.length > 0) {
          if (sameCheckedIntent) {
            scoredNear.push(Object.freeze({ entry, matchKind: 'near', score, matchedRoles, compiled, referenceOnly: true }));
          }
          if (!hasCompiledWork || entry.replayChecks) continue;
        }
        const requiredPresentInScene = requiredRoles.every(r => sceneRoleSet.has(r) || r === 'full-frame');
        const samePhotoTraits = !entry.replayChecks || (
          entry.photoAspectRatio === photoAspectRatio(input.atlas.nativeSize)
          && entry.sceneSignature.backdrop === input.sceneSignature.backdrop
          && entry.sceneSignature.subjectClass === input.sceneSignature.subjectClass
          && entry.sceneSignature.partRoles.includes('person') === sceneRoleSet.has('person')
          && !input.sceneSignature.hasReferenceAsset
          && compiled.degradations.length === 0
          && compiled.skippedOptionalLayerIds.length === 0
        );
        const exactStructuralMatch = requiredPresentInScene
          && !hasAmbiguityOrIncompatible
          && isExactMatch(entry, input.goal, requestGoal, input.sceneSignature, compiled.missingRequiredRoles);

        if (exactStructuralMatch && samePhotoTraits && isQualifiedForZeroPlanTokens(entry)) {
          scoredExact.push(Object.freeze({
            entry,
            matchKind: 'exact' as const,
            score: Math.max(score, 0.95),
            matchedRoles,
            compiled,
          }));
        } else if (sameCheckedIntent && (!exactStructuralMatch || !samePhotoTraits)) {
          scoredNear.push(Object.freeze({ entry, matchKind: 'near', score, matchedRoles, compiled, referenceOnly: true }));
        } else if (
          exactStructuralMatch
          || (!hasAmbiguityOrIncompatible && score >= PROGRAM_MEMORY_LIMITS.nearMatchScoreThreshold)
        ) {
          // Weak or demoted matches can seed planning without authorizing a replay.
          scoredNear.push(Object.freeze({
            entry,
            matchKind: 'near' as const,
            score: exactStructuralMatch ? Math.max(score, 0.9) : score,
            matchedRoles,
            compiled,
            ...(entry.replayChecks ? { referenceOnly: true as const } : {}),
          }));
        }
      }

      const sortMatches = (a: RetrievedProgramMatch, b: RetrievedProgramMatch) =>
        (b.score - a.score)
        || (b.entry.keepCount - a.entry.keepCount)
        || (b.entry.lastUsedAt - a.entry.lastUsedAt)
        || a.entry.entryId.localeCompare(b.entry.entryId);

      scoredExact.sort(sortMatches);
      scoredNear.sort(sortMatches);

      const exactMatch = scoredExact[0] ?? null;
      const nearCandidates = exactMatch
        ? [...scoredExact.slice(1).map(m => Object.freeze({
          ...m, matchKind: 'near' as const, ...(m.entry.replayChecks ? { referenceOnly: true as const } : {}),
        })), ...scoredNear]
        : scoredNear;
      nearCandidates.sort(sortMatches);

      return Object.freeze({
        exactMatch,
        nearMatches: Object.freeze(nearCandidates.slice(0, maxNear)),
      });
    },

    recordSuccess(entryId, nowMs) {
      const existing = entries.get(entryId);
      if (!existing) return null;
      const updated: ProgramMemoryEntry = Object.freeze({
        ...existing,
        successCount: existing.successCount + 1,
        consecutiveFailures: 0,
        lastUsedAt: Math.max(0, Math.floor(nowMs ?? Date.now())),
      });
      entries.set(entryId, updated);
      notify();
      return updated;
    },

    recordFailure(entryId, reason, nowMs) {
      const existing = entries.get(entryId);
      if (!existing) return null;
      const failureCount = existing.failureCount + 1;
      const consecutiveFailures = existing.consecutiveFailures + 1;
      const retired = shouldRetire({
        consecutiveFailures,
        failureCount,
        successCount: existing.successCount,
      });
      const updated: ProgramMemoryEntry = Object.freeze({
        ...existing,
        failureCount,
        consecutiveFailures,
        retired,
        lastUsedAt: Math.max(0, Math.floor(nowMs ?? Date.now())),
        lastFailureReason: reason.trim().slice(0, 400) || 'Measured check or grounding failed.',
      });
      entries.set(entryId, updated);
      notify();
      return updated;
    },

    clear() {
      if (entries.size === 0) return;
      entries.clear();
      notify();
    },

    snapshot() {
      return Object.freeze({
        schema: PROGRAM_MEMORY_SCHEMA,
        entries: Object.freeze([...entries.values()]),
      });
    },
  };
}

function reportDroppedMemoryEntries(count: number): void {
  // eslint-disable-next-line no-console -- development-only diagnostic; the dropped entries stay on the device.
  if (import.meta.env?.DEV) console.debug(`Project memory skipped ${count} unreadable entr${count === 1 ? 'y' : 'ies'}.`);
}

/**
 * Browser on-device persistence wrapper for `ProgramMemoryStore`.
 * Never uploads anything; falls back gracefully to in-memory storage if localStorage is unavailable or corrupt.
 */
export function createLocalStorageProgramMemoryStore(
  storageKey: string = DEFAULT_PROGRAM_MEMORY_STORAGE_KEY,
  storage?: Pick<Storage, 'getItem' | 'setItem'> & Partial<Pick<Storage, 'removeItem'>>,
  onDroppedEntries: (count: number) => void = reportDroppedMemoryEntries,
): ProgramMemoryStore {
  let targetStorage = storage;
  let initial: ProgramMemorySnapshot | undefined;
  try {
    targetStorage ??= globalThis.localStorage;
    const raw = targetStorage?.getItem(storageKey);
    if (raw) {
      const parsed = parseProgramMemorySnapshot(JSON.parse(raw), onDroppedEntries);
      if (parsed) initial = parsed;
    }
  } catch {
    initial = undefined;
  }
  return createProgramMemoryStore(initial, snapshot => {
    if (!targetStorage) return;
    try {
      if (snapshot.entries.length === 0 && typeof targetStorage.removeItem === 'function') {
        targetStorage.removeItem(storageKey);
      } else {
        targetStorage.setItem(storageKey, serializeProgramMemorySnapshot(snapshot));
      }
    } catch {
      // Ignore quota/storage errors on device; memory stays live in-process.
    }
  });
}
