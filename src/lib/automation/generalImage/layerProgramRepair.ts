import { isFrameExtensionMatte } from './layerProgramTypes';
import type {
  Attempt,
  CandidateLabel,
  CannotMeet,
  DetailTransferMode,
  Doubt,
  DoubtSuggestedFix,
  HostStep,
  Layer,
  LayerIntent,
  LayerProgram,
  MatteExpr,
  NamedPartQuery,
  NextRepairFn,
  NormRect,
  PartAtlas,
  Raster,
  ReframeSpec,
  RepairStep,
  Source,
} from './layerProgramTypes';
import { GENERAL_IMAGE_LAYER_PROGRAM_LIMITS, parseMatteExpr, type GeneralImageLayerProgramDiffReply } from './layerProgramContract';
import { normalizeMatteExpr, resolveMatte } from './matteExpr';

import { NORM_RECT_GRID, normRectToPixelRect, REFRAME_LAYER_ID } from './measuredVerification';
import { matchesChromaticMark } from './sceneModelAnalysis';

/** Passing, distinct non-winning candidate retained from per-layer competition for $0 repair escalation. */
export interface CompetitionAlternative {
  readonly candidateId: string;
  readonly label: CandidateLabel;
  readonly source: Source;
  readonly detail: DetailTransferMode;
  readonly sourceKind: string;
  readonly rationale: string;
  readonly measuredScore: number;
}

export interface NextRepairContext {
  readonly failedSourcesByLayer?: Readonly<Record<string, ReadonlySet<string>>>;
  readonly activeDoubtsForLayer?: readonly Doubt[];
  readonly unavailableSources?: ReadonlySet<string>;
  readonly triedForFinding?: ReadonlySet<string>;
  readonly imageServicesAllowed?: boolean;
  readonly collarHasMarkColour?: (layer: Layer, box: NormRect | null) => boolean;
  /** Ranked runner-up passing candidates from per-layer competition, keyed by `layerId`. */
  readonly competitionAlternatives?: Readonly<Record<string, readonly CompetitionAlternative[]>>;
}

export type RepairRungCategory =
  | 'touch-up'
  | 'competition-alternative'
  | 'matte-adjust'
  | 'source-redo'
  | 'model-redo'
  | 'cannot-meet';

export const COMPETITION_ALT_RUNG_PREFIX = 'host:competition-alternative:';
const PROTECT_RING = 'host:adjust-matte:protect-ring';
const EXPAND_RING = 'host:adjust-matte:ring-expand';
const PROTECT_RING_PX = 2;

const isReframeLayerId = (layerId: string): boolean => layerId === 'reframe' || layerId === REFRAME_LAYER_ID;

export function removalCollarHasMarkColour(
  layer: Layer,
  box: NormRect | null,
  source: Raster,
  draft: Raster,
  atlas: PartAtlas,
): boolean {
  if (layer.kind !== 'patch' || !('inpaint' in layer.source
    || ('op' in layer.source && layer.source.op === 'remove-mark'))) return false;
  const { where } = layer;
  if (!('part' in where || 'pick' in where) || source.width !== draft.width || source.height !== draft.height) return false;
  const core = atlas.getMarkCore?.(where, 'working');
  const { width, height, data } = source;
  if (core?.length !== width * height || width !== atlas.workingSize.width || height !== atlas.workingSize.height) return false;
  const collar = resolveMatte({ ring: where, px: PROTECT_RING_PX }, undefined, atlas, 'working');
  if (!collar.reliable || !collar.roi.width) return false;
  const scope = collar.writeScope?.('working', collar.roi);
  const location = box && normRectToPixelRect(box, width, height);
  const { roi, alpha } = collar;
  for (let y = roi.y; y < roi.y + roi.height; y++) {
    for (let x = roi.x; x < roi.x + roi.width; x++) {
      const index = y * width + x;
      if (!alpha[index] || (scope && !scope[(y - roi.y) * roi.width + x - roi.x])) continue;
      if (location && (x < location.x || x >= location.x + location.width
        || y < location.y || y >= location.y + location.height)) continue;
      const p = index * 4;
      if (data[p] !== draft.data[p] || data[p + 1] !== draft.data[p + 1] || data[p + 2] !== draft.data[p + 2]) continue;
      for (let dy = -PROTECT_RING_PX; dy <= PROTECT_RING_PX; dy++) {
        for (let dx = -PROTECT_RING_PX; dx <= PROTECT_RING_PX; dx++) {
          if (x + dx < 0 || x + dx >= width || y + dy < 0 || y + dy >= height) continue;
          const seed = (y + dy) * width + x + dx;
          if (core[seed] && matchesChromaticMark(data, index, seed)) return true;
        }
      }
    }
  }
  return false;
}

function hasSyntheticProtectRing(program: LayerProgram, layer: Layer): boolean {
  return !!layer.protect && 'ring' in layer.protect && layer.protect.px === PROTECT_RING_PX
    && JSON.stringify(normalizeMatteExpr(layer.protect.ring)) === JSON.stringify(normalizeMatteExpr(layer.where))
    && program.attempts.some(attempt => attempt.layerId === layer.id && attempt.rung === PROTECT_RING && attempt.outcome === 'applied');
}

function expandMatte(expr: MatteExpr, px: number): MatteExpr | null {
  const { maxMatteTerms, maxRingPx } = GENERAL_IMAGE_LAYER_PROGRAM_LIMITS;
  const base = normalizeMatteExpr(expr, maxMatteTerms);
  if ('ring' in base) {
    return base.px >= maxRingPx ? null : parseMatteExpr({ ring: base.ring, px: Math.min(maxRingPx, base.px + px) });
  }
  if ('union' in base) {
    const edge = base.union.at(-1);
    if (edge && 'ring' in edge) {
      const interior = normalizeMatteExpr({ union: base.union.slice(0, -1) }, maxMatteTerms);
      if (JSON.stringify(interior) === JSON.stringify(edge.ring)) {
        if (edge.px >= maxRingPx) return null;
        return parseMatteExpr({ union: [...base.union.slice(0, -1), { ring: interior, px: Math.min(maxRingPx, edge.px + px) }] });
      }
    }
  }
  return parseMatteExpr(normalizeMatteExpr({ union: [base, { ring: base, px }] }, maxMatteTerms));
}

/** Canonical source kind label recorded in `Attempt.sourceKind` and `refusedRungs`. */
export function describeLayerSourceKind(layer: Layer): string {
  if (layer.kind === 'adjust') return `adjust:${layer.node.type}`;
  const src = layer.source;
  if ('fill' in src) return 'source:fill';
  if ('op' in src) return `source:op:${src.op}`;
  if ('inpaint' in src) return `source:inpaint:${src.inpaint}`;
  if ('asset' in src) return 'source:asset';
  return 'source:generative';
}

function findLayerLocation(program: LayerProgram, layerId: string): Readonly<{
  section: 'pre' | 'post' | 'reframe';
  index: number;
  layer: Layer | null;
}> | null {
  if (isReframeLayerId(layerId) && program.reframe !== null) {
    return { section: 'reframe', index: -1, layer: null };
  }
  const preIdx = program.pre.findIndex(l => l.id === layerId);
  if (preIdx >= 0) return { section: 'pre', index: preIdx, layer: program.pre[preIdx]! };
  const postIdx = program.post.findIndex(l => l.id === layerId);
  if (postIdx >= 0) return { section: 'post', index: postIdx, layer: program.post[postIdx]! };
  return null;
}

export function isSessionGlobalRefusal(sourceKind: string, reason: string | undefined): boolean {
  return sourceKind === 'source:generative' || reason?.endsWith('unavailable in this session.') === true;
}

export function repairLayerLineage(program: LayerProgram, layerId: string): ReadonlySet<string> {
  const lineage = new Set([isReframeLayerId(layerId) ? REFRAME_LAYER_ID : layerId]);
  const layers = [...program.pre, ...program.post];
  for (const id of lineage) {
    const layer = layers.find(item => item.id === id);
    if (layer?.kind === 'patch' && layer.over) lineage.add(layer.over);
    for (const attempt of program.attempts) {
      if (attempt.replacementLayerIds?.includes(id)) lineage.add(attempt.layerId);
    }
  }
  return lineage;
}

export function triedRungsForLayer(program: LayerProgram, layerId: string): ReadonlySet<string> {
  const tried = new Set<string>();
  const lineage = repairLayerLineage(program, layerId);
  for (let index = program.attempts.length - 1; index >= 0; index--) {
    const attempt = program.attempts[index]!;
    if (lineage.has(isReframeLayerId(attempt.layerId) ? REFRAME_LAYER_ID : attempt.layerId)) {
      tried.add(attempt.rung);
      if (attempt.outcome === 'refused') tried.add(attempt.sourceKind);
    }
    // Global capability refusals (e.g., unavailable worker Source or declined generative service) block that source across all layers.
    if (attempt.outcome === 'refused' && isSessionGlobalRefusal(attempt.sourceKind, attempt.reason)) {
      tried.add(attempt.sourceKind);
      if (attempt.sourceKind === 'source:generative') {
        tried.add('model:generative-source');
      }
    }
  }
  return tried;
}

const MAX_LOCAL_TOUCHUP_AREA_FRACTION = 0.45;

/** True when `box` covers a genuinely localized area (<= 45% of the frame) suitable for an `over` touch-up rather than a full redo. */
export function isLocalizedDoubtBox(box: NormRect | null): box is NormRect {
  if (!box) return false;
  const w = Math.max(0, box.right - box.left);
  const h = Math.max(0, box.bottom - box.top);
  if (w === 0 || h === 0) return false;
  return (w * h) / (NORM_RECT_GRID * NORM_RECT_GRID) <= MAX_LOCAL_TOUCHUP_AREA_FRACTION;
}

function readParamObject(params: unknown): Readonly<Record<string, unknown>> {
  return params && typeof params === 'object' && !Array.isArray(params)
    ? (params as Readonly<Record<string, unknown>>)
    : {};
}

function hasAppliedDeterministicSwap(program: LayerProgram, layerId: string): boolean {
  const refusedSources = new Set(
    program.attempts
      .filter(attempt => attempt.layerId === layerId && attempt.outcome === 'refused')
      .map(attempt => attempt.sourceKind),
  );
  return program.attempts.some(
    attempt =>
      attempt.layerId === layerId
      && attempt.outcome === 'applied'
      && (
        attempt.rung === 'host:retry-source:inpaint:donor'
        || attempt.rung === 'host:retry-source:inpaint:lama'
        || attempt.rung === 'host:retry-source:recolor-rim-alt'
        || attempt.rung === 'host:retry-source:composite-shadow-only'
      )
      && !refusedSources.has(attempt.sourceKind),
  );
}

function hasAppliedTouchUp(program: LayerProgram, layerId: string): boolean {
  const refusedRungs = new Set(
    program.attempts
      .filter(attempt => attempt.layerId === layerId && attempt.outcome === 'refused')
      .map(attempt => attempt.rung),
  );
  return program.attempts.some(
    attempt =>
      attempt.layerId === layerId
      && attempt.outcome === 'applied'
      && (attempt.rung === 'host:touch-up-over' || attempt.rung === 'host:touch-up-over:fallback')
      && !refusedRungs.has(attempt.rung),
  );
}

/**
 * Chooses the localized `over` touch-up Source for a near-miss defect box based on the base layer's Source
 * and which sources have already been tried or refused.
 */
function chooseTouchUpSource(
  layer: Extract<Layer, { kind: 'patch' }>,
  doubt: Doubt,
  tried: ReadonlySet<string>,
  fallback: boolean,
): Source | null {
  const src = layer.source;
  if ('op' in src && src.op === 'recolor-surface') {
    const p = readParamObject(src.params);
    if (!fallback && !tried.has('source:op:recolor-surface')) {
      const nextUnmix = p.unmixEdges === false;
      return Object.freeze({
        op: 'recolor-surface' as const,
        params: Object.freeze({
          ...p,
          unmixEdges: nextUnmix,
          featherPx: nextUnmix ? 0 : 1,
          protectHardware: doubt.primitive === 'protected-detail' ? true : p.protectHardware !== false,
        }),
      });
    }
    // A flat fill cannot recolor a fringe while preserving the shading underneath.
    return null;
  }
  if (!fallback && !tried.has('source:inpaint:donor')) {
    return Object.freeze({ inpaint: 'donor' as const });
  }
  if (!tried.has('source:inpaint:lama') && (!('inpaint' in src) || src.inpaint !== 'lama')) {
    return Object.freeze({ inpaint: 'lama' as const });
  }
  // A flat fill cannot reconstruct protected hardware or surface texture.
  return tried.has('source:fill') || layer.protect || doubt.primitive === 'protected-detail' || doubt.primitive === 'surface'
    ? null : Object.freeze({ fill: 'match-ring' as const });
}

function nextDeterministicSource(
  source: Source,
  tried: ReadonlySet<string>,
  alreadySwapped: boolean,
): Readonly<{ rung: string; source: Source }> | null {
  // At most one applied deterministic $0 source swap per layer before escalating to targeted model repair;
  // a refused swap (unavailable/declined source) still allows routing to the next available deterministic source.
  if (alreadySwapped) return null;

  if ('fill' in source) {
    if (!tried.has('source:inpaint:donor') && !tried.has('host:retry-source:inpaint:donor')) {
      return { rung: 'host:retry-source:inpaint:donor', source: Object.freeze({ inpaint: 'donor' as const }) };
    }
    if (!tried.has('source:inpaint:lama') && !tried.has('host:retry-source:inpaint:lama')) {
      return { rung: 'host:retry-source:inpaint:lama', source: Object.freeze({ inpaint: 'lama' as const }) };
    }
    return null;
  }
  if ('inpaint' in source) {
    const alternate = source.inpaint === 'donor' ? 'lama' : 'donor';
    const rung = `host:retry-source:inpaint:${alternate}`;
    if (!tried.has(`source:inpaint:${alternate}`) && !tried.has(rung)) {
      return { rung, source: Object.freeze({ inpaint: alternate }) };
    }
    return null;
  }
  if ('op' in source) {
    if (source.op === 'remove-mark' || source.op === 'remove-corner-mark') {
      if (!tried.has('source:inpaint:donor') && !tried.has('host:retry-source:inpaint:donor')) {
        return { rung: 'host:retry-source:inpaint:donor', source: Object.freeze({ inpaint: 'donor' as const }) };
      }
      if (!tried.has('source:inpaint:lama') && !tried.has('host:retry-source:inpaint:lama')) {
        return { rung: 'host:retry-source:inpaint:lama', source: Object.freeze({ inpaint: 'lama' as const }) };
      }
    }
    if (source.op === 'recolor-surface' && !tried.has('source:op:recolor-surface') && !tried.has('host:retry-source:recolor-rim-alt')) {
      const p = readParamObject(source.params);
      const nextUnmix = p.unmixEdges === false;
      return {
        rung: 'host:retry-source:recolor-rim-alt',
        source: Object.freeze({
          op: 'recolor-surface' as const,
          params: Object.freeze({ ...p, unmixEdges: nextUnmix, featherPx: nextUnmix ? 0 : 1 }),
        }),
      };
    }
    if (source.op === 'ground-composite' && !tried.has('source:op:ground-composite') && !tried.has('host:retry-source:composite-shadow-only')) {
      const p = readParamObject(source.params);
      return {
        rung: 'host:retry-source:composite-shadow-only',
        source: Object.freeze({
          op: 'ground-composite' as const,
          params: Object.freeze({ ...p, harmonize: 0, contact: 0.65 }),
        }),
      };
    }
    return null;
  }
  return null;
}

function nudgeAdjustNode(layer: Extract<Layer, { kind: 'adjust' }>, doubt: Doubt): Extract<Layer, { kind: 'adjust' }>['node'] {
  const params = { ...layer.node.params };
  const weaken = doubt.primitive === 'protected-detail' || /\b(?:too\s+(?:bright|dark|strong|saturated|warm|cool)|overshot|clip|blown)\b/i.test(doubt.note);
  const factor = weaken ? 0.65 : 1.35;
  for (const [key, value] of Object.entries(params)) {
    if (typeof value === 'number' && Number.isFinite(value)) {
      const next = Math.round(value * factor * 100) / 100;
      params[key] = key === 'exposure'
        ? Math.max(-8, Math.min(8, next))
        : Math.max(-1, Math.min(1, next));
    }
  }
  return Object.freeze({
    type: layer.node.type,
    params: Object.freeze(params),
    ...(layer.node.opacity !== undefined ? { opacity: layer.node.opacity } : {}),
  });
}

function formatCriterionCannotMeet(doubt: Doubt, detail: string): string {
  const criterion = `${doubt.primitive} on ${doubt.layerId}`;
  const note = doubt.note.trim();
  return note
    ? `Cannot meet criterion (${criterion}): ${note} — ${detail}`
    : `Cannot meet criterion (${criterion}): ${detail}`;
}

function cannotMeet(doubt: Doubt, detail: string): CannotMeet {
  return Object.freeze({
    kind: 'cannot-meet' as const,
    layerId: doubt.layerId,
    doubt,
    reason: formatCriterionCannotMeet(doubt, detail),
  });
}

function nextCompetitionAlternativeStep(
  layer: Extract<Layer, { kind: 'patch' }>,
  tried: ReadonlySet<string>,
  alternatives: readonly CompetitionAlternative[] | undefined,
): HostStep | null {
  if (!alternatives || alternatives.length === 0) return null;
  // Allow at most one applied competition alternative swap before escalating to targeted model repair,
  // while skipping any refused/unavailable source kinds monotonically.
  for (const alt of alternatives) {
    const rung = `${COMPETITION_ALT_RUNG_PREFIX}${alt.candidateId}`;
    const canonicalKind = alt.sourceKind.startsWith('source:') ? alt.sourceKind : `source:${alt.sourceKind}`;
    if (tried.has(rung) || tried.has(canonicalKind) || tried.has(alt.sourceKind)) continue;
    return Object.freeze({
      kind: 'host-step' as const,
      layerId: layer.id,
      action: 'retry-source' as const,
      patch: Object.freeze({ source: alt.source, detail: alt.detail }),
      rung,
    });
  }
  return null;
}

function hasAppliedCompetitionAlternative(program: LayerProgram, layerId: string): boolean {
  const refusedRungs = new Set(
    program.attempts
      .filter(attempt => attempt.layerId === layerId && attempt.outcome === 'refused')
      .map(attempt => attempt.rung),
  );
  return program.attempts.some(
    attempt =>
      attempt.layerId === layerId
      && attempt.outcome === 'applied'
      && attempt.rung.startsWith(COMPETITION_ALT_RUNG_PREFIX)
      && !refusedRungs.has(attempt.rung),
  );
}

/**
 * Monotonic, layer-scoped, host-first repair ladder (§1.8) with optional competition runner-up alternatives.
 * Every gating doubt maps to a concrete rung: localized touch-up, alternative Source from competition,
 * matte/source/model redo, or `cannot-meet` explicitly naming the unmet criterion.
 */
export function nextRepairWithContext(
  program: LayerProgram,
  doubt: Doubt,
  context?: NextRepairContext,
): RepairStep {
  const lineage = repairLayerLineage(program, doubt.layerId);
  const tried = new Set(triedRungsForLayer(program, doubt.layerId));
  for (const rung of context?.triedForFinding ?? []) tried.add(rung);
  for (const id of lineage) for (const source of context?.failedSourcesByLayer?.[id] ?? []) tried.add(source);
  for (const source of context?.unavailableSources ?? []) tried.add(source);
  const location = findLayerLocation(program, doubt.layerId);
  if (!location) {
    return cannotMeet(doubt, `Layer "${doubt.layerId}" is not present in the active program.`);
  }

  // Geometry / reframe doubts.
  if (location.section === 'reframe' || (doubt.primitive === 'composition' && program.reframe !== null && location.layer === null)) {
    const reframeId = doubt.layerId;
    // Only `'frame'` reframes support margin snapping; `'straighten'` and `'upscale'` skip directly to targeted layer repair.
    if (program.reframe?.kind === 'frame' && !program.reframe.expand && !tried.has('host:reframe-snap')) {
      return Object.freeze({
        kind: 'host-step' as const,
        layerId: reframeId,
        action: 'reframe-snap' as const,
        patch: Object.freeze({}),
        rung: 'host:reframe-snap',
      });
    }
    if (!tried.has('model:repair-layer')) {
      return Object.freeze({
        kind: 'model-prompt' as const,
        layerId: reframeId,
        mode: 'repair-layer' as const,
        doubt,
        rung: 'model:repair-layer',
      });
    }
    return cannotMeet(doubt, 'All framing/reframe repair options have already been tried.');
  }

  const layer = location.layer!;
  if (layer.kind === 'patch' && layer.over) {
    const rung = 'host:adjust-matte:over-ring-expand';
    const expanded = doubt.about === 'where' && doubt.primitive !== 'protected-detail'
      && isLocalizedDoubtBox(doubt.box) && !tried.has(rung) ? expandMatte(layer.where, 4) : null;
    if (expanded) return { kind: 'host-step', layerId: layer.id, action: 'adjust-matte', patch: { where: expanded }, rung };
    return nextRepairWithContext(program, { ...doubt, layerId: layer.over }, context);
  }
  if (isFrameExtensionMatte(layer.where)) {
    // Widening a seam repair into the photographed area breaks an extension-only edit.
    return tried.has('model:repair-layer')
      ? cannotMeet(doubt, 'The added canvas could not be repaired within the extension.')
      : Object.freeze({ kind: 'model-prompt', layerId: layer.id, mode: 'repair-layer', doubt, rung: 'model:repair-layer' });
  }
  const layerAlternatives = [...lineage].map(id => context?.competitionAlternatives?.[id]).find(Boolean);
  const generativeStep: RepairStep | null = context?.imageServicesAllowed !== false
    && layer.kind === 'patch' && !('generative' in layer.source)
    && !tried.has('model:generative-source') && !tried.has('source:generative')
    ? Object.freeze({ kind: 'model-prompt', layerId: layer.id, mode: 'generative-source', doubt, rung: 'model:generative-source' })
    : null;
  // A reviewed synthesis defect can use a new pixel source after the local draft.
  // Geometry, mask placement, protected detail and ordinary adjustments have local fixes.
  if (generativeStep && doubt.from === 'review' && doubt.repairable && doubt.about !== 'where'
    && doubt.primitive !== 'protected-detail' && doubt.primitive !== 'composition'
    && layer.kind === 'patch' && ('inpaint' in layer.source
      || ('op' in layer.source && ['ground-composite', 'remove-mark'].includes(layer.source.op)))) {
    return generativeStep;
  }

  const canLocalTouchUpForWhat =
    layer.kind === 'patch'
    && doubt.about === 'what'
    && isLocalizedDoubtBox(doubt.box)
    && (doubt.primitive === 'seam' || doubt.primitive === 'surface' || doubt.primitive === 'edit-effect');

  const tryTouchUpStep = (): HostStep | null => {
    // Repair a residual already attributed to an overlay in place.
    // Stacking a new overlay restarts the same repair ladder under a new ID.
    if (layer.kind !== 'patch' || 'op' in layer.source && !['remove-mark', 'remove-corner-mark', 'recolor-surface'].includes(layer.source.op)
      || !isLocalizedDoubtBox(doubt.box) || hasAppliedTouchUp(program, layer.id)) {
      return null;
    }
    const primaryTried = tried.has('host:touch-up-over');
    const fallbackTried = tried.has('host:touch-up-over:fallback');
    if (primaryTried && fallbackTried) return null;
    const rung = primaryTried ? 'host:touch-up-over:fallback' : 'host:touch-up-over';
    const touchUpSource = chooseTouchUpSource(layer, doubt, tried, primaryTried);
    if (!touchUpSource) return null;
    return Object.freeze({
      kind: 'host-step' as const,
      layerId: layer.id,
      action: 'touch-up-over' as const,
      patch: Object.freeze({ over: layer.id, source: touchUpSource, detail: 'none' as const }),
      rung,
    });
  };

  const tryProtectRingStep = (): HostStep | null => {
    const rung = PROTECT_RING;
    if (tried.has(rung) || doubt.primitive !== 'protected-detail' || (doubt.about !== 'where' && !layer.protect)) return null;
    if ((!layer.protect || hasSyntheticProtectRing(program, layer)) && context?.collarHasMarkColour?.(layer, doubt.box)) return null;
    if (layer.kind === 'patch' && context?.activeDoubtsForLayer?.some(other =>
      (other.primitive === 'surface' || other.primitive === 'edit-effect') && !isLocalizedDoubtBox(other.box))
      && tried.has('source:inpaint:donor') && tried.has('source:inpaint:lama')
      && !nextCompetitionAlternativeStep(layer, tried, layerAlternatives)) return null;
    const nextProtect = layer.protect
      ? expandMatte(layer.protect, 3)
      : parseMatteExpr(normalizeMatteExpr({ ring: layer.where, px: PROTECT_RING_PX }, GENERAL_IMAGE_LAYER_PROGRAM_LIMITS.maxMatteTerms));
    if (!nextProtect) return null;
    return Object.freeze({
      kind: 'host-step' as const,
      layerId: layer.id,
      action: 'adjust-matte' as const,
      patch: Object.freeze({ protect: nextProtect }),
      rung,
    });
  };

  const tryCompetitionAltStep = (): HostStep | null => {
    if (layer.kind !== 'patch' || hasAppliedCompetitionAlternative(program, layer.id)) return null;
    return nextCompetitionAlternativeStep(layer, tried, layerAlternatives);
  };

  // 0. Touch-up FIRST before any full-layer redo for localized `what` residue (seam/surface/edit-effect),
  //    keeping the base layer cached while compositing a targeted `over` touch-up grounded to `doubt.box`.
  if (canLocalTouchUpForWhat) {
    const touchUp = tryTouchUpStep();
    if (touchUp) return touchUp;
  }

  // 1. `where` faults: adjust matte on device first (matte boundary faults need mask expansion/protection),
  //    then localized `over` touch-up if a localized defect box remains, then competition alternative, then point / repair-layer.
  if (doubt.about === 'where') {
    const markInCollar = context?.collarHasMarkColour?.(layer, doubt.box) === true;
    if (doubt.primitive === 'protected-detail' && (!markInCollar || (layer.protect && !hasSyntheticProtectRing(program, layer)))) {
      const protectStep = tryProtectRingStep();
      if (protectStep) return protectStep;
    } else {
      const rung = EXPAND_RING;
      const expandedWhere = !tried.has(rung) ? expandMatte(layer.where, 4) : null;
      if (expandedWhere) {
        return Object.freeze({
          kind: 'host-step' as const,
          layerId: layer.id,
          action: 'adjust-matte' as const,
          patch: Object.freeze({ where: expandedWhere }),
          rung,
        });
      }
    }
    if (doubt.primitive === 'seam' || doubt.primitive === 'surface' || doubt.primitive === 'protected-detail') {
      const touchUpAfterMatte = tryTouchUpStep();
      if (touchUpAfterMatte) return touchUpAfterMatte;
    }
    const compAltWhere = tryCompetitionAltStep();
    if (compAltWhere) return compAltWhere;
    if (!tried.has('model:repair-layer')) {
      return Object.freeze({
        kind: 'model-prompt' as const,
        layerId: layer.id,
        mode: 'repair-layer' as const,
        doubt,
        rung: 'model:repair-layer',
      });
    }
    return cannotMeet(doubt, 'Matte adjustment and layer-scoped re-grounding did not resolve the boundary fault.');
  }

  // 2. `what` faults: host $0 rungs first (local `over` touch-up above, protect-ring for protected-detail,
  //    then competition runner-up Source, then deterministic Source ladder), then targeted layer repair, then generative Source.
  if (doubt.about === 'what') {
    if (doubt.primitive === 'protected-detail') {
      const protectStep = tryProtectRingStep();
      if (protectStep) return protectStep;
    }
    if (layer.kind === 'adjust') {
      const adjustRung = 'host:retry-source:adjust-step';
      if (!tried.has(adjustRung)) {
        return Object.freeze({
          kind: 'host-step' as const,
          layerId: layer.id,
          action: 'retry-source' as const,
          patch: Object.freeze({ node: nudgeAdjustNode(layer, doubt) }),
          rung: adjustRung,
        });
      }
      if (!tried.has('model:repair-layer')) {
        return Object.freeze({
          kind: 'model-prompt' as const,
          layerId: layer.id,
          mode: 'repair-layer' as const,
          doubt,
          rung: 'model:repair-layer',
        });
      }
      return cannotMeet(doubt, 'Adjustment tuning options for this layer are exhausted.');
    }

    // $0 alternative Source from the layer's competition before generic Source escalation.
    const compAltWhat = tryCompetitionAltStep();
    if (compAltWhat) return compAltWhat;

    // $0 deterministic Source escalation.
    const nextSource = nextDeterministicSource(
      layer.source,
      tried,
      hasAppliedDeterministicSwap(program, layer.id) || hasAppliedCompetitionAlternative(program, layer.id),
    );
    if (nextSource) {
      return Object.freeze({
        kind: 'host-step' as const,
        layerId: layer.id,
        action: 'retry-source' as const,
        patch: Object.freeze({ source: nextSource.source }),
        rung: nextSource.rung,
      });
    }

    // Targeted model layer-repair call.
    if (!tried.has('model:repair-layer')) {
      return Object.freeze({
        kind: 'model-prompt' as const,
        layerId: layer.id,
        mode: 'repair-layer' as const,
        doubt,
        rung: 'model:repair-layer',
      });
    }

    // Paid generative Source escalation (subject to consent and reservation at dispatch time).
    if (generativeStep) return generativeStep;

    return cannotMeet(doubt, 'Every available local and model repair option for this layer has been tried or refused.');
  }

  // 3. `intent` faults: try competition alternative if available, then one targeted model repair turn, else cannot-meet.
  const compAltIntent = tryCompetitionAltStep();
  if (compAltIntent) return compAltIntent;
  if (!tried.has('model:repair-layer')) {
    return Object.freeze({
      kind: 'model-prompt' as const,
      layerId: layer.id,
      mode: 'repair-layer' as const,
      doubt,
      rung: 'model:repair-layer',
    });
  }
  return cannotMeet(doubt, 'Layer-scoped repair could not satisfy the stated intent.');
}

/** Standard §3 `NextRepairFn` signature delegating to `nextRepairWithContext`. */
export const nextRepair: NextRepairFn = (program: LayerProgram, doubt: Doubt): RepairStep =>
  nextRepairWithContext(program, doubt);

/** Classifies a resolved `RepairStep` into its canonical concrete repair rung category. */
export function classifyRepairRung(step: RepairStep): RepairRungCategory {
  if (step.kind === 'cannot-meet') return 'cannot-meet';
  if (step.kind === 'model-prompt') return 'model-redo';
  if (step.action === 'touch-up-over') return 'touch-up';
  if (step.action === 'adjust-matte') return 'matte-adjust';
  if (step.rung.startsWith(COMPETITION_ALT_RUNG_PREFIX)) return 'competition-alternative';
  return 'source-redo';
}

/** Appends a monotonic `Attempt` record without mutating the input program. */
export function recordLayerProgramAttempt(program: LayerProgram, attempt: Attempt): LayerProgram {
  return Object.freeze({
    ...program,
    attempts: Object.freeze([...program.attempts, Object.freeze({ ...attempt })]),
  });
}

/**
 * Applies a $0 `HostStep` to the program: freezes upstream layers `1..k-1`, mutates or inserts a small
 * `over` touch-up at `k`, keeps downstream `k+1..n` intact for cached replay, and records the attempt.
 */
export function applyHostRepairStep(
  program: LayerProgram,
  step: HostStep,
  doubt: Doubt,
  attemptId: string,
): LayerProgram {
  if (step.action === 'reframe-snap' && program.reframe !== null) {
    const snapped: ReframeSpec = program.reframe.kind === 'frame'
      ? Object.freeze({
          ...program.reframe,
          margin: program.reframe.margin ?? 0.08,
          marginPixels: program.reframe.marginPixels ?? null,
        })
      : program.reframe;
    const attempt: Attempt = Object.freeze({
      attemptId,
      layerId: step.layerId,
      rung: step.rung,
      sourceKind: `reframe:${snapped.kind}`,
      outcome: 'applied',
      costMicros: 0,
    });
    return Object.freeze({ ...program, reframe: snapped, attempts: Object.freeze([...program.attempts, attempt]) });
  }

  const updateList = (
    layers: readonly Layer[],
    queries: NamedPartQuery[],
    intents: LayerIntent[],
  ): { layers: readonly Layer[]; sourceKind: string } | null => {
    const idx = layers.findIndex(l => l.id === step.layerId);
    if (idx < 0) return null;
    const target = layers[idx]!;
    if (step.action === 'touch-up-over' && doubt.box !== null && target.kind === 'patch') {
      const seq = program.attempts.length + 1;
      const touchQueryId = `${target.id}_touchup_${seq}`;
      const touchLayerId = `${target.id}_over_${seq}`;
      queries.push(Object.freeze({
        id: touchQueryId,
        query: Object.freeze({ kind: 'mark-stroke' as const, near: doubt.box }),
      }));
      const touchPatch = step.patch as Partial<Extract<Layer, { kind: 'patch' }>>;
      const touchLayer: Layer = Object.freeze({
        id: touchLayerId,
        kind: 'patch' as const,
        where: Object.freeze({ part: touchQueryId }),
        ...(target.protect ? { protect: target.protect } : {}),
        over: target.id,
        source: touchPatch.source ?? Object.freeze({ fill: 'match-ring' as const }),
        detail: touchPatch.detail ?? 'none',
      });
      intents.push(Object.freeze({
        id: `intent-${touchLayerId}`,
        layerId: touchLayerId,
        say: (doubt.note.trim() || `Touch up residual artifact on ${target.id}.`).slice(0, 240),
      }));
      const nextLayers = [...layers.slice(0, idx + 1), touchLayer, ...layers.slice(idx + 1)];
      return { layers: Object.freeze(nextLayers), sourceKind: describeLayerSourceKind(touchLayer) };
    }

    // The host-created outer ring coincides with the first two pixels of the expansion.
    const { protect: priorProtect, ...base } = target;
    const protect = step.patch.protect ?? (step.rung === EXPAND_RING && hasSyntheticProtectRing(program, target)
      ? undefined : priorProtect);
    const updated: Layer = base.kind === 'adjust'
      ? Object.freeze({
          ...base,
          ...(step.patch.where ? { where: step.patch.where } : {}),
          ...(protect ? { protect } : {}),
          ...('node' in step.patch && step.patch.node ? { node: step.patch.node } : {}),
        })
      : Object.freeze({
          ...base,
          ...(step.patch.where ? { where: step.patch.where } : {}),
          ...(protect ? { protect } : {}),
          ...('source' in step.patch && step.patch.source ? { source: step.patch.source } : {}),
          ...('detail' in step.patch && step.patch.detail ? { detail: step.patch.detail } : {}),
        });
    const nextLayers = [...layers.slice(0, idx), updated, ...layers.slice(idx + 1)];
    return { layers: Object.freeze(nextLayers), sourceKind: describeLayerSourceKind(updated) };
  };

  const nextQueries = [...program.queries];
  const nextIntents = [...program.intent];
  const preRes = updateList(program.pre, nextQueries, nextIntents);
  if (preRes) {
    const attempt: Attempt = Object.freeze({
      attemptId,
      layerId: step.layerId,
      rung: step.rung,
      sourceKind: preRes.sourceKind,
      ...(step.action === 'touch-up-over' ? { replacementLayerIds: [preRes.layers.find(layer => !program.pre.includes(layer))!.id] } : {}),
      outcome: 'applied',
      costMicros: 0,
    });
    return Object.freeze({
      ...program,
      intent: Object.freeze(nextIntents),
      queries: Object.freeze(nextQueries),
      pre: preRes.layers,
      attempts: Object.freeze([...program.attempts, attempt]),
    });
  }
  const postRes = updateList(program.post, nextQueries, nextIntents);
  if (postRes) {
    const attempt: Attempt = Object.freeze({
      attemptId,
      layerId: step.layerId,
      rung: step.rung,
      sourceKind: postRes.sourceKind,
      ...(step.action === 'touch-up-over' ? { replacementLayerIds: [postRes.layers.find(layer => !program.post.includes(layer))!.id] } : {}),
      outcome: 'applied',
      costMicros: 0,
    });
    return Object.freeze({
      ...program,
      intent: Object.freeze(nextIntents),
      queries: Object.freeze(nextQueries),
      post: postRes.layers,
      attempts: Object.freeze([...program.attempts, attempt]),
    });
  }
  return program;
}

/**
 * Splices model-returned replacement layers at `targetLayerId`: freezes `1..k-1`, replaces `k` with
 * `replacementLayers`, preserves `k+1..n` for cached replay, merges any new queries, and appends the attempt.
 */
export function spliceLayerProgramRepair(
  program: LayerProgram,
  targetLayerId: string,
  replacementLayers: readonly Layer[],
  newQueries: readonly NamedPartQuery[],
  newReframe: ReframeSpec | null,
  attempt: Attempt,
): LayerProgram {
  const mergedQueries = new Map<string, NamedPartQuery>(program.queries.map(q => [q.id, q]));
  for (const q of newQueries) mergedQueries.set(q.id, q);

  if (isReframeLayerId(targetLayerId)) {
    const frameIntent = program.intent.find(item => isReframeLayerId(item.layerId));
    const intents = replacementLayers.map(layer => ({
      id: layer.id,
      layerId: layer.id,
      say: frameIntent?.say ?? 'Refine the reframed image.',
    }));
    return Object.freeze({
      ...program,
      intent: Object.freeze([...program.intent, ...intents]),
      post: Object.freeze([...program.post, ...replacementLayers]),
      queries: Object.freeze([...mergedQueries.values()]),
      reframe: newReframe ?? program.reframe,
      attempts: Object.freeze([...program.attempts, Object.freeze({ ...attempt })]),
    });
  }

  const preIndex = program.pre.findIndex(layer => layer.id === targetLayerId);
  const section = preIndex >= 0 ? 'pre' : 'post';
  const prior = program[section];
  const index = preIndex >= 0 ? preIndex : prior.findIndex(layer => layer.id === targetLayerId);
  if (index >= 0) {
    const ids = Object.freeze(replacementLayers.map(layer => layer.id));
    const primaryId = ids.includes(targetLayerId) ? targetLayerId : ids[0];
    const removedParents = new Set(primaryId ? [] : [targetLayerId]);
    const rebind = (layer: Layer): Layer[] => {
      if (layer.kind !== 'patch' || !layer.over) return [layer];
      if (removedParents.has(layer.over)) {
        removedParents.add(layer.id);
        return [];
      }
      return primaryId && primaryId !== targetLayerId && layer.over === targetLayerId
        ? [Object.freeze({ ...layer, over: primaryId })] : [layer];
    };
    const updated = Object.freeze([...prior.slice(0, index), ...replacementLayers, ...prior.slice(index + 1).flatMap(rebind)]);
    const post = section === 'post' ? updated : Object.freeze(program.post.flatMap(rebind));
    const intent = primaryId === targetLayerId ? program.intent : Object.freeze(program.intent.flatMap(item => {
      if (removedParents.has(item.layerId)) return [];
      return [primaryId && item.layerId === targetLayerId ? Object.freeze({ ...item, layerId: primaryId }) : item];
    }));
    return Object.freeze({
      ...program,
      intent,
      queries: Object.freeze([...mergedQueries.values()]),
      pre: section === 'pre' ? updated : program.pre,
      post,
      reframe: newReframe ?? program.reframe,
      attempts: Object.freeze([...program.attempts, Object.freeze({
        ...attempt,
        ...(ids.length && attempt.outcome === 'applied' ? { replacementLayerIds: ids } : {}),
      })]),
    });
  }

  return recordLayerProgramAttempt(program, attempt);
}

/** Applies a follow-up `layer-program-diff` cleanly and advances `steerEpoch`. */
export function applyLayerProgramDiff(
  program: LayerProgram,
  diff: GeneralImageLayerProgramDiffReply,
  nextSteerEpoch: number,
): LayerProgram {
  const removed = new Set(diff.removeLayerIds);
  const mergeLayerList = (existing: readonly Layer[], upserts: readonly Layer[]): readonly Layer[] => {
    const upsertMap = new Map(upserts.map(l => [l.id, l]));
    const result: Layer[] = [];
    const placed = new Set<string>();
    for (const layer of existing) {
      if (removed.has(layer.id)) continue;
      const replacement = upsertMap.get(layer.id);
      result.push(replacement ?? layer);
      placed.add(layer.id);
    }
    for (const layer of upserts) {
      if (!placed.has(layer.id)) result.push(layer);
    }
    return Object.freeze(result);
  };

  const mergedQueries = new Map<string, NamedPartQuery>(program.queries.map(q => [q.id, q]));
  for (const q of diff.queries) mergedQueries.set(q.id, q);

  const nextPre = mergeLayerList(program.pre, diff.upsertPre);
  const nextPost = mergeLayerList(program.post, diff.upsertPost);
  const nextReframe = diff.keepReframe ? program.reframe : diff.reframe;
  const survivingLayerIds = new Set([
    ...nextPre.map(l => l.id),
    ...nextPost.map(l => l.id),
    ...(nextReframe ? ['reframe', '__reframe__'] : []),
  ]);
  const replacedIntentLayers = new Set(diff.intent.map(item => item.layerId));
  const mergedIntents = new Map<string, LayerIntent>(
    program.intent
      .filter(item => !removed.has(item.layerId) && survivingLayerIds.has(item.layerId) && !replacedIntentLayers.has(item.layerId))
      .map(item => [item.id, item]),
  );
  for (const item of diff.intent) {
    if (survivingLayerIds.has(item.layerId)) mergedIntents.set(item.id, item);
  }

  return Object.freeze({
    ...program,
    steerEpoch: nextSteerEpoch,
    intent: Object.freeze([...mergedIntents.values()]),
    queries: Object.freeze([...mergedQueries.values()]),
    pre: nextPre,
    reframe: nextReframe,
    post: nextPost,
  });
}

const clamp = (value: number, min: number, max: number) => Math.round(Math.max(min, Math.min(max, value)) * 100) / 100;

/**
 * Handles simple parametric follow-ups ("brighter", "darker", "warmer", "cooler", "more contrast",
 * "less saturated", "more margin", "less strong") directly on the active `LayerProgram` at 0 model tokens.
 * Returns null if the follow-up asks for structural or semantic edits that need a model diff call.
 */
export function tryParametricFollowupDiff(
  program: LayerProgram,
  direction: string,
  nextSteerEpoch: number,
): LayerProgram | null {
  const text = direction.trim().toLowerCase();
  if (!text || text.length > 140) return null;
  // Bail out if the request asks for structural changes, removals, framing switches, lighting changes, or new subjects.
  if (/\b(?:remove|erase|delete|add|insert|replace|recolou?r|backgrounds?|backdrops?|badges?|logos?|text|captions?|shadows?|lighting|glass|person|people|upscale|straighten)\b/i.test(text)) {
    return null;
  }

  const magnitude = /\b(?:much|lot|way|significantly)\b/i.test(text)
    ? 0.5
    : /\b(?:slightly|little|bit|touch|tad)\b/i.test(text)
      ? 0.15
      : 0.3;

  const hasGenerativePatch = [...program.pre, ...program.post].some(
    layer => layer.kind === 'patch' && 'generative' in layer.source,
  );

  const updateAdjustLayer = (
    opType: 'exposure' | 'brightness-contrast' | 'color-temperature' | 'vibrance',
    paramKey: string,
    delta: number,
    min: number,
    max: number,
    say: string,
  ): LayerProgram | null => {
    const patchList = (layers: readonly Layer[]): { layers: readonly Layer[]; hit: boolean } => {
      let hit = false;
      const out = layers.map(layer => {
        if (!hit && layer.kind === 'adjust' && layer.node.type === opType) {
          hit = true;
          const prev = typeof layer.node.params[paramKey] === 'number' ? layer.node.params[paramKey] : 0;
          return Object.freeze({
            ...layer,
            node: Object.freeze({
              ...layer.node,
              params: Object.freeze({ ...layer.node.params, [paramKey]: clamp(prev + delta, min, max) }),
            }),
          });
        }
        return layer;
      });
      return { layers: Object.freeze(out), hit };
    };
    const prePatch = patchList(program.pre);
    if (prePatch.hit) return Object.freeze({ ...program, steerEpoch: nextSteerEpoch, pre: prePatch.layers });
    const postPatch = patchList(program.post);
    if (postPatch.hit) return Object.freeze({ ...program, steerEpoch: nextSteerEpoch, post: postPatch.layers });
    // Generative programs without an existing matching adjustment layer defer to a model diff so consent and image editing remain explicit.
    if (hasGenerativePatch) return null;

    const newId = `adjust-steer-${nextSteerEpoch}`;
    const newLayer: Layer = Object.freeze({
      id: newId,
      kind: 'adjust' as const,
      where: Object.freeze({ part: 'whole-photo' }),
      node: Object.freeze({
        type: opType,
        params: Object.freeze({ [paramKey]: clamp(delta, min, max) }),
        opacity: 1,
      }),
    });
    return Object.freeze({
      ...program,
      steerEpoch: nextSteerEpoch,
      intent: Object.freeze([...program.intent, Object.freeze({ id: `int-${newId}`, say, layerId: newId })]),
      post: Object.freeze([...program.post, newLayer]),
    });
  };

  if (/\b(?:brighter|lighter|lift\s+(?:exposure|midtones?)|less\s+dark)\b/i.test(text)) {
    return updateAdjustLayer('exposure', 'exposure', magnitude * 1.2, -8, 8, 'Brighten the photo.');
  }
  if (/\b(?:darker|dimmer|lower\s+exposure|less\s+bright)\b/i.test(text)) {
    return updateAdjustLayer('exposure', 'exposure', -magnitude * 1.2, -8, 8, 'Darken the photo.');
  }
  if (/\b(?:warmer|more\s+warmth)\b/i.test(text)) {
    return updateAdjustLayer('color-temperature', 'temperature', magnitude * 0.6, -1, 1, 'Warm the colour temperature.');
  }
  if (/\b(?:cooler|colder|less\s+warm)\b/i.test(text)) {
    return updateAdjustLayer('color-temperature', 'temperature', -magnitude * 0.6, -1, 1, 'Cool the colour temperature.');
  }
  if (/\b(?:more\s+contrast|punchier|higher\s+contrast)\b/i.test(text)) {
    return updateAdjustLayer('brightness-contrast', 'contrast', magnitude * 0.5, -1, 1, 'Increase contrast.');
  }
  if (/\b(?:less\s+contrast|softer|flatter|lower\s+contrast)\b/i.test(text)) {
    return updateAdjustLayer('brightness-contrast', 'contrast', -magnitude * 0.5, -1, 1, 'Reduce contrast.');
  }
  if (/\b(?:more\s+saturated|more\s+vibrant|richer\s+colou?rs?)\b/i.test(text)) {
    return updateAdjustLayer('vibrance', 'saturation', magnitude * 0.5, -1, 1, 'Increase colour saturation.');
  }
  if (/\b(?:less\s+saturated|muted|less\s+vibrant|desaturate)\b/i.test(text)) {
    return updateAdjustLayer('vibrance', 'saturation', -magnitude * 0.5, -1, 1, 'Reduce colour saturation.');
  }

  // Parametric margin adjustment on an active frame reframe.
  const marginPct = /\b(\d{1,2})\s*%\s*margin\b/i.exec(text);
  if (marginPct && program.reframe?.kind === 'frame' && !program.reframe.expand) {
    const pct = Number.parseInt(marginPct[1]!, 10);
    if (pct >= 0 && pct <= 45) {
      return Object.freeze({
        ...program,
        steerEpoch: nextSteerEpoch,
        reframe: Object.freeze({ ...program.reframe, margin: pct / 100, marginPixels: null }),
      });
    }
  }
  if (program.reframe?.kind === 'frame' && !program.reframe.expand && /\b(?:more|wider|bigger)\s+(?:margin|padding|border)\b/i.test(text)) {
    const cur = program.reframe.margin ?? 0.08;
    return Object.freeze({
      ...program,
      steerEpoch: nextSteerEpoch,
      reframe: Object.freeze({ ...program.reframe, margin: clamp(cur + 0.04, 0, 0.45), marginPixels: null }),
    });
  }
  if (program.reframe?.kind === 'frame' && !program.reframe.expand && /\b(?:less|tighter|smaller)\s+(?:margin|padding|border)\b/i.test(text)) {
    const cur = program.reframe.margin ?? 0.08;
    return Object.freeze({
      ...program,
      steerEpoch: nextSteerEpoch,
      reframe: Object.freeze({ ...program.reframe, margin: clamp(cur - 0.04, 0, 0.45), marginPixels: null }),
    });
  }

  return null;
}

/**
 * Derives a concrete, person-choosable `DoubtSuggestedFix` for any doubt on a `'look'` verdict
 * directly from the monotonic `nextRepairWithContext` ladder so a person always sees what choosing the fix will do.
 */
export function describeConcreteFixForDoubt(
  program: LayerProgram,
  doubt: Doubt,
  options: Readonly<{
    imageServicesAllowed?: boolean;
    competitionAlternatives?: Readonly<Record<string, readonly CompetitionAlternative[]>>;
  }> = {},
): DoubtSuggestedFix {
  const step = nextRepairWithContext(program, doubt, {
    competitionAlternatives: options.competitionAlternatives,
    imageServicesAllowed: options.imageServicesAllowed,
  });
  const id = `fix:${doubt.layerId}:${doubt.primitive}:${step.kind === 'cannot-meet' ? 'steer' : step.rung}`;

  if (step.kind === 'host-step') {
    if (step.action === 'touch-up-over') {
      const src = (step.patch as Partial<Extract<Layer, { kind: 'patch' }>>).source;
      const label = src && 'op' in src && src.op === 'recolor-surface'
        ? 'Touch up rim edges here'
        : src && 'op' in src && src.op === 'ground-composite'
          ? 'Soften the base seam here'
          : doubt.primitive === 'seam'
            ? 'Blend this seam locally'
            : 'Touch up residue in this area';
      return Object.freeze({
        id,
        layerId: doubt.layerId,
        label,
        description: 'Adds a localized on-device touch-up over this area without redoing the rest of the edit.',
        action: 'touch-up-over' as const,
        rung: step.rung,
        box: doubt.box,
        onDevice: true,
      });
    }
    if (step.action === 'adjust-matte') {
      const isProtect = step.rung === 'host:adjust-matte:protect-ring';
      return Object.freeze({
        id,
        layerId: doubt.layerId,
        label: isProtect ? 'Protect adjacent detail edge' : 'Expand edge coverage slightly',
        description: isProtect
          ? 'Widens protection around the adjacent detail on your device so the edit stops cleanly at the edge.'
          : 'Expands the edit boundary by a few pixels on your device to clear the remaining edge fringe.',
        action: 'adjust-matte' as const,
        rung: step.rung,
        box: doubt.box,
        onDevice: true,
      });
    }
    if (step.action === 'reframe-snap') {
      return Object.freeze({
        id,
        layerId: doubt.layerId,
        label: 'Re-centre and snap margins',
        description: 'Snaps subject centering and frame margins on your device.',
        action: 'reframe-snap' as const,
        rung: step.rung,
        box: doubt.box,
        onDevice: true,
      });
    }
    if (step.rung.startsWith(COMPETITION_ALT_RUNG_PREFIX)) {
      const altId = step.rung.slice(COMPETITION_ALT_RUNG_PREFIX.length);
      const alt = options.competitionAlternatives?.[doubt.layerId]?.find(item => item.candidateId === altId);
      const src = (step.patch as Partial<Extract<Layer, { kind: 'patch' }>>).source;
      const label = src && 'inpaint' in src && src.inpaint === 'donor'
        ? 'Switch to competing texture-matched pass'
        : src && 'inpaint' in src && src.inpaint === 'lama'
          ? 'Switch to competing local inpainting pass'
          : src && 'op' in src && src.op === 'recolor-surface'
            ? 'Switch to competing recolour edge pass'
            : src && 'op' in src && src.op === 'ground-composite'
              ? 'Switch to competing grounding pass'
              : 'Switch to competing on-device pass';
      return Object.freeze({
        id,
        layerId: doubt.layerId,
        label,
        description: alt?.rationale
          ? `Tries the runner-up on-device candidate from competition: ${alt.rationale}`
          : 'Tries the runner-up on-device candidate already verified during competition for this layer.',
        action: 'retry-source' as const,
        rung: step.rung,
        box: doubt.box,
        onDevice: true,
      });
    }
    const src = (step.patch as Partial<Extract<Layer, { kind: 'patch' }>>).source;
    const label = src && 'inpaint' in src && src.inpaint === 'donor'
      ? 'Match texture from nearby area'
      : src && 'inpaint' in src && src.inpaint === 'lama'
        ? 'Try local inpainting'
        : src && 'op' in src && src.op === 'recolor-surface'
          ? 'Switch recolour edge blending'
          : src && 'op' in src && src.op === 'ground-composite'
            ? 'Keep shadow only without colour shift'
            : 'Adjust this edit’s strength';
    return Object.freeze({
      id,
      layerId: doubt.layerId,
      label,
      description: 'Tries an alternate on-device pass for this layer only, keeping earlier layers intact.',
      action: 'retry-source' as const,
      rung: step.rung,
      box: doubt.box,
      onDevice: true,
    });
  }

  if (step.kind === 'model-prompt') {
    if (step.mode === 'generative-source') {
      const canGenerate = options.imageServicesAllowed !== false;
      return Object.freeze({
        id,
        layerId: doubt.layerId,
        label: canGenerate ? 'Generate a clean fill for this area' : 'Refine this area with a different edit',
        description: canGenerate
          ? 'Uses the image service (within your spending limit) strictly inside this area.'
          : 'Re-plans this layer on your device with a different local approach.',
        action: canGenerate ? ('generative-source' as const) : ('repair-layer' as const),
        rung: canGenerate ? step.rung : 'model:repair-layer',
        box: doubt.box,
        onDevice: !canGenerate,
      });
    }

    return Object.freeze({
      id,
      layerId: doubt.layerId,
      label: 'Refine this edit step',
      description: 'Revises only this layer based on the flagged issue while keeping the rest of the edit cached.',
      action: 'repair-layer' as const,
      rung: step.rung,
      box: doubt.box,
      onDevice: true,
    });
  }

  // Even when the automated ladder is exhausted, every `'look'` doubt names the unmet criterion and offers a concrete action.
  return Object.freeze({
    id,
    layerId: doubt.layerId,
    label: doubt.box ? 'Refine this highlighted area' : 'Steer this edit step',
    description: `${step.reason} Steer Ask with a short instruction for this area, or keep this draft and touch it up directly on the canvas.`,
    action: 'repair-layer' as const,
    rung: 'person:steer-layer',
    box: doubt.box,
    onDevice: true,
  });
}

/**
 * Resolves both the monotonic next repair step and the concrete person-facing action for any doubt.
 * Guarantees every gating or advisory doubt maps to an explicit rung (`touch-up`, `competition-alternative`,
 * `matte-adjust`, `source-redo`, `model-redo`, or `cannot-meet` naming the unmet criterion).
 */
export function resolveRepairActionForDoubt(
  program: LayerProgram,
  doubt: Doubt,
  options: Readonly<{
    imageServicesAllowed?: boolean;
    competitionAlternatives?: Readonly<Record<string, readonly CompetitionAlternative[]>>;
  }> = {},
): Readonly<{
  category: RepairRungCategory;
  step: RepairStep;
  suggestedFix: DoubtSuggestedFix;
}> {
  const step = nextRepairWithContext(program, doubt, {
    competitionAlternatives: options.competitionAlternatives,
    imageServicesAllowed: options.imageServicesAllowed,
  });
  const suggestedFix = describeConcreteFixForDoubt(program, doubt, options);
  return Object.freeze({
    category: classifyRepairRung(step),
    step,
    suggestedFix,
  });
}
