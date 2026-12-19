import { encodeLinear } from '@/lib/marketplace/color';
import { sliceDestinationRoi } from './detailTransfer';
import { buildDamageSourceExclusion, detectDamage, dilateDamageMask, rgbDistance } from './damageDetectors';
import { computeRasterDigest, LayerSourceRefusedError, type LayerProgramExecutionResult } from './layerProgramRunner';
import { NATIVE_ROI_MAX_PIXELS, padPixelRect, previewNativeRoi, retainNativeRoi } from './nativeRoiExecution';
import { computePhotoPhysicsProfile } from './photoPhysicsProfile';
import { isRemovalRequest } from './removalRequest';
import { classifyCompetitionKind } from './sources/compete';
import { describeSourceKind, SourceUnavailableError } from './sources/types';
import { buildCandidateContactSheet } from './reviewContract';
import {
  boundedRepairDelta, PAID_SURGICAL_TRACE_PREFIX, repairSurgicalDamage, surgicalWriteMask, validatePaidSurgicalRepair,
  validateScopedFallbackRepair,
  type PaidSurgicalRepairEvidence,
} from './surgicalRepair';
import type { HardwareInventoryAudit } from './throughInkHardware';
import { isFrameExtensionMatte } from './frameExtensionMatte';
import type {
  Attempt,
  CandidateLabel,
  CandidateRankerFn,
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
  PixelRect,
  Raster,
  ReframeSpec,
  RepairStep,
  RgbCrop,
  RunSourceFn,
  Source,
} from './layerProgramTypes';
import { GENERAL_IMAGE_LAYER_PROGRAM_LIMITS, parseMatteExpr, type GeneralImageLayerProgramDiffReply } from './layerProgramContract';
import { GENERAL_IMAGE_LAYER_PROGRAM_COPY } from './layerProgramCopy';
import { collectMatteRefs, normalizeMatteExpr, projectWriteScope, resolveGroundedMark } from './matteExpr';
import { MARK_COLLAR_RUNG } from './markCollarRepair';
import { settleMarkResidue } from './markResidue';
import { measureOverlayHalo } from './overlayHalo';

import { NORM_RECT_GRID, normRectToPixelRect, pixelRectToNormRect, REFRAME_LAYER_ID } from './measuredVerification';
// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Repair Context and Attempt Lineage — Repair alternatives, layer scope, and previously tried rungs.
//   2. Deterministic and Competition Rungs — Local source changes, adjustment nudges, and alternate-candidate selection.
//   3. Repair Selection and Classification — Chooses and classifies the next rung against the current evidence.
//   4. Attempt Records and Program Edits — Records outcomes and applies or splices validated repair diffs.
//   5. Targeted Follow-Ups and Doubt Resolution — Parses parametric changes and turns review findings into concrete actions.
//   6. Scoped Draft Repair and Removal Fallback — Builds removal witnesses and bounds local and fallback repair to the affected area.
//   7. Surgical Patch Staging and Admission — Prepares a scoped request, stages its result, and compares it against the draft.
// Search for "── N." to jump. Readers that parse this file as text: none.

// ── 1. Repair Context and Attempt Lineage ──────────────────────────────────────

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
  /** False keeps ordinary matte repairs; none or measured identifies a grounded mark repair. */
  readonly markCollar?: (layerId: string) => false | 'none' | 'measured';
  readonly failedSourcesByLayer?: Readonly<Record<string, ReadonlySet<string>>>;
  readonly activeDoubtsForLayer?: readonly Doubt[];
  readonly unavailableSources?: ReadonlySet<string>;
  readonly triedForFinding?: ReadonlySet<string>;
  readonly imageServicesAllowed?: boolean;
  /**
   * Share of a removal layer's written alpha that `box` covers; null when the host cannot measure it. When provided,
   * a flat match-ring touch-up on a removal layer is allowed only when this is known and below the limit (fails closed).
   */
  readonly removalCoverage?: (layerId: string, box: NormRect) => number | null;
  /** Ranked runner-up passing candidates from per-layer competition, keyed by `layerId`. */
  readonly competitionAlternatives?: Readonly<Record<string, readonly CompetitionAlternative[]>>;
  /**
   * Block-median high-pass std of the photo around a layer's written matte (see `surroundTextureStd` in the flow);
   * null when the host cannot measure it. A flat `match-ring` competition alternative is skipped over a surround at
   * or above FLAT_ALTERNATIVE_MAX_SURROUND_STD; unmeasured keeps the alternative (the rung as it was before the gate).
   */
  readonly surroundTexture?: (layerId: string) => number | null;
  /**
   * 'measured' when `measureRecolorResidueMatte` (residueMatte.ts) found leftover surface colour in the layer's
   * reviewed draft and the host registered it as part `residueMattePartId(layerId)`. Absent keeps the ladder as before.
   */
  readonly recolorResidue?: (layerId: string) => false | 'measured';
  /**
   * Pixels of the layer's measured recolour residue (as `recolorResidue` measures and registers it) that fall inside
   * `box`; null when the host measures no residue. 0 means the residue is real but lies outside the reviewed box, where
   * a box-scoped touch-up cannot write and a wider matte cannot reach (the residue is already inside the matte).
   */
  readonly recolorResidueInBox?: (layerId: string, box: NormRect) => number | null;
  /** Subject and floor boxes (0-10000 grid) for a contact-shadow ground-composite; null when the host cannot ground both. */
  readonly contactShadowBoxes?: (layerId: string) => Readonly<{ subject: NormRect; floor: NormRect }> | null;
}

/** Rung that re-runs a recolour's own Source over only its measured residue (a distinct matte, not a parameter change). */
export const RESIDUE_MATTE_RUNG = 'host:touch-up-over:residue-matte';
/** Rung that swaps an invisible studio shadow for the ground-composite contact shadow (a distinct mechanism). */
export const GROUND_CONTACT_RUNG = 'host:retry-source:ground-contact';
/** Contact strength of the swapped-in ground-composite: the middle of the 0.4-0.6 contact range. */
export const GROUND_CONTACT_STRENGTH = 0.5;
/** Part id under which the host registers a recolour layer's measured residue matte. */
export const residueMattePartId = (layerId: string): string => `${layerId}_residue`;

/**
 * Surround texture (block-median high-pass std, 0..255 luma) at which a flat `match-ring` fill stamps a visibly flat
 * square. Plain studio sweeps and painted walls measure about 0.5-1.5 (sensor and JPEG noise); wood grain, fabric and
 * cardboard measure about 4 and up (the flow's flat-vs-textured removal test: 0.9 vs 4.4). 3 is twice the flow's
 * texture floor (1.5), so the gate leaves plain backdrops, where a flat fill is the right answer, untouched.
 */
export const FLAT_ALTERNATIVE_MAX_SURROUND_STD = 3;

export type RepairRungCategory =
  | 'touch-up'
  | 'competition-alternative'
  | 'matte-adjust'
  | 'source-redo'
  | 'model-redo'
  | 'cannot-meet';

export const COMPETITION_ALT_RUNG_PREFIX = 'host:competition-alternative:';
const PROTECT_RING_RUNG = 'host:adjust-matte:protect-ring';
// Exact pigment continuation cannot disambiguate a missed mark fringe from attached product detail.

const isReframeLayerId = (layerId: string): boolean => layerId === 'reframe' || layerId === REFRAME_LAYER_ID;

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

/**
 * True when the layer's own op already ran twice: the first draft plus a non-refused repair attempt in its lineage
 * that kept the same Source kind (a parameter change of the same op, e.g. studio-shadow 0.4 then 0.8).
 */
function sameOpRetried(program: LayerProgram, lineage: ReadonlySet<string>, layer: Layer): boolean {
  const kind = describeLayerSourceKind(layer);
  return program.attempts.some(attempt => lineage.has(attempt.layerId) && attempt.sourceKind === kind
    && attempt.outcome !== 'refused' && attempt.outcome !== 'cannot-meet');
}

// ── 2. Deterministic and Competition Rungs ─────────────────────────────────────
const MAX_LOCAL_TOUCHUP_AREA_FRACTION = 0.45;
/** A flat touch-up may cover at most this share of a removal layer's footprint. */
export const MAX_FLAT_TOUCHUP_REMOVAL_FRACTION = 0.5;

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

/** Share of a removal layer's written alpha at which a reviewed finding counts as the whole target, not a corner. */
export const WHOLE_TARGET_REMOVAL_FRACTION = 0.4;
const LOCAL_REMOVAL_INPAINT_KINDS = ['inpaint:donor', 'inpaint:lama'] as const;

/**
 * True when the layer's first-pass competition already rendered every local inpaint Source over the whole layer and
 * the reviewed finding covers at least 40% of it (measured; unknown coverage fails closed). An `over` touch-up with
 * donor or LaMa would then repeat a draft the competition already scored, so the competition counts as the
 * finding's free rung. Each inpaint kind must be the layer's own Source, a passing runner-up, or tried or refused.
 */
function localRemovalSourcesSpent(
  layer: Layer,
  doubt: Doubt,
  tried: ReadonlySet<string>,
  alternatives: readonly CompetitionAlternative[] | undefined,
  context: NextRepairContext | undefined,
): boolean {
  if (layer.kind !== 'patch' || !alternatives?.length || !doubt.box || !context?.removalCoverage) return false;
  const own = describeSourceKind(layer.source);
  const competed = LOCAL_REMOVAL_INPAINT_KINDS.every(kind => kind === own || tried.has(`source:${kind}`)
    || alternatives.some(alternative => alternative.sourceKind === kind));
  if (!competed) return false;
  const coverage = context.removalCoverage(layer.id, doubt.box);
  return coverage !== null && coverage >= WHOLE_TARGET_REMOVAL_FRACTION;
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
  // A flat fill cannot reconstruct protected hardware or surface texture, and on a removal it cannot take away an
  // object fragment the removal left (edit-effect): it stamps a solid square over it. Returning null escalates to
  // a model or regional repair of the layer instead.
  const leftFragment = doubt.primitive === 'edit-effect' && classifyCompetitionKind(src) === 'removal';
  return tried.has('source:fill') || layer.protect || doubt.primitive === 'protected-detail' || doubt.primitive === 'surface' || leftFragment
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
  surroundTexture?: NextRepairContext['surroundTexture'],
): HostStep | null {
  if (!alternatives || alternatives.length === 0) return null;
  // A flat match-ring runner-up over a textured surround stamps a flat square (live w14-mug: solid brown squares on
  // wood). Measured once per call, and only when such a runner-up is next in line.
  let textured: boolean | undefined;
  const flatOverTexture = (alt: CompetitionAlternative) => {
    if (!('fill' in alt.source) || alt.source.fill !== 'match-ring' || !surroundTexture) return false;
    if (textured === undefined) {
      const std = surroundTexture(layer.id);
      textured = std !== null && std >= FLAT_ALTERNATIVE_MAX_SURROUND_STD;
    }
    return textured;
  };
  // Allow at most one applied competition alternative swap before escalating to targeted model repair,
  // while skipping any refused/unavailable source kinds monotonically.
  for (const alt of alternatives) {
    const rung = `${COMPETITION_ALT_RUNG_PREFIX}${alt.candidateId}`;
    const canonicalKind = alt.sourceKind.startsWith('source:') ? alt.sourceKind : `source:${alt.sourceKind}`;
    if (tried.has(rung) || tried.has(canonicalKind) || tried.has(alt.sourceKind) || flatOverTexture(alt)) continue;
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
// ── 3. Repair Selection and Classification ─────────────────────────────────────

/** The residue-matte rung for a recolour layer: re-runs the layer's own recolour over the host-registered residue part. */
function residueMatteStep(layer: Extract<Layer, { kind: 'patch' }>): HostStep {
  return Object.freeze({
    kind: 'host-step' as const,
    layerId: layer.id,
    action: 'touch-up-over' as const,
    patch: Object.freeze({
      over: layer.id, where: Object.freeze({ part: residueMattePartId(layer.id) }), source: layer.source, detail: 'none' as const,
    }),
    rung: RESIDUE_MATTE_RUNG,
  });
}

/**
 * Residue-first choice on a base recolour layer. A boxed seam, surface or edit-effect finding (about where or what)
 * takes the residue-matte rung before the generic ladder when the host measures recolour residue on the layer and
 * none of it lies inside the finding's box: the box touch-up writes only inside the box and ring-expand only adds
 * pixels outside the matte, so neither can reach residue that is inside the matte and outside the box (live R06: the
 * critic's box sat beside the door-seam junctions the residue measure found; both rungs were reviewed and rolled back).
 * Residue inside the box keeps the ladder as before (live t5: a box touch-up over the residue was kept). The hook is
 * asked only for such findings, so other layers and finding kinds never pay for the measure.
 */
function tryResidueFirstStep(
  layer: Layer,
  doubt: Doubt,
  tried: ReadonlySet<string>,
  context: NextRepairContext | undefined,
): HostStep | null {
  if (layer.kind !== 'patch' || layer.over || !('op' in layer.source) || layer.source.op !== 'recolor-surface') return null;
  if (doubt.about !== 'where' && doubt.about !== 'what') return null;
  if (doubt.primitive !== 'seam' && doubt.primitive !== 'surface' && doubt.primitive !== 'edit-effect') return null;
  if (!doubt.box || tried.has(RESIDUE_MATTE_RUNG) || !context?.recolorResidueInBox) return null;
  return context.recolorResidueInBox(layer.id, doubt.box) === 0 ? residueMatteStep(layer) : null;
}

/** Rungs that re-run a layer's Source over a sub-region as an `over` layer (box, fallback, residue matte, whole target). */
export const isTouchUpRung = (rung: string): boolean => rung.startsWith('host:touch-up-over');
/** A draft pixel within this max channel delta of the photo still shows the photo there (exact for untouched pixels). */
const KEPT_DETAIL_TOLERANCE = 2;
/** Kept detail is read only this many px inside a kept area: a repainted 1-2 px fringe around kept detail is the repair. */
const KEPT_DETAIL_INSET_PX = 2;
/** Max channel delta at which a touch-up visibly changes a pixel. */
const KEPT_DETAIL_CHANGE_DELTA = 8;
/** More repainted kept-detail pixels than this refuse a touch-up (the residue measure's smallest visible island is 9). */
export const TOUCH_UP_KEPT_DETAIL_MAX_PIXELS = 8;
/** Attempt reason when a touch-up is rolled back for repainting kept detail. */
export const TOUCH_UP_KEPT_DETAIL_REASON = 'The touch-up repainted detail the edit keeps.';

export interface KeptDetailRepaintInput {
  /** The photo on the working grid (RGBA). */
  readonly source: Raster;
  /** The reviewed draft the touch-up was composited over, same grid. */
  readonly before: Raster;
  /** The draft with the touch-up, same grid. */
  readonly after: Raster;
  /** Protected or excluded parts (nonzero = keep), full grid; null when none. */
  readonly keep: Uint8Array | null;
  /** Regions the critic named as protected detail (0-10000 grid). */
  readonly keepBoxes: readonly NormRect[];
}

/**
 * Pixels a touch-up repainted inside detail the draft before it kept: inside a protected or excluded part or a critic
 * keep region, at least 2 px inside an area where the reviewed draft still shows the photo, and visibly changed by the
 * touch-up. A touch-up re-runs its Source over a small region, where a recolour's hardware detection loses the context
 * that kept the fitting on the whole surface (live t5: the box touch-up and the residue matte repainted the handle
 * plates the base recolour kept). The inset leaves the fringe around kept detail, which is what such a repair is for.
 * Null when the grids differ or there is nothing to protect.
 */
export function measureKeptDetailRepaint(input: KeptDetailRepaintInput): number | null {
  const { source, before, after, keep, keepBoxes } = input;
  const { width, height } = source;
  const total = width * height;
  if (before.width !== width || before.height !== height || after.width !== width || after.height !== height
    || before.data.length < total * 4 || after.data.length < total * 4 || (keep && keep.length !== total)) return null;
  const region = new Uint8Array(total);
  let any = false;
  if (keep) for (let i = 0; i < total; i++) if (keep[i]) { region[i] = 1; any = true; }
  for (const box of keepBoxes) {
    const rect = normRectToPixelRect(box, width, height);
    const x1 = Math.min(width, rect.x + rect.width), y1 = Math.min(height, rect.y + rect.height);
    for (let y = Math.max(0, rect.y); y < y1; y++) for (let x = Math.max(0, rect.x); x < x1; x++) { region[y * width + x] = 1; any = true; }
  }
  if (!any) return null;
  const delta = (a: Raster['data'], b: Raster['data'], o: number) =>
    Math.max(Math.abs(a[o]! - b[o]!), Math.abs(a[o + 1]! - b[o + 1]!), Math.abs(a[o + 2]! - b[o + 2]!));
  // Changed pixels inside the region; only their neighbourhoods need the kept test.
  const changed: number[] = [];
  for (let i = 0; i < total; i++) if (region[i] && delta(after.data, before.data, i * 4) > KEPT_DETAIL_CHANGE_DELTA) changed.push(i);
  if (!changed.length) return 0;
  const kept = new Int8Array(total).fill(-1);
  const isKept = (p: number) => {
    if (kept[p] === -1) kept[p] = delta(before.data, source.data, p * 4) <= KEPT_DETAIL_TOLERANCE ? 1 : 0;
    return kept[p] === 1;
  };
  let pixels = 0;
  for (const p of changed) {
    const px = p % width, py = (p - px) / width;
    let inset = true;
    for (let dy = -KEPT_DETAIL_INSET_PX; inset && dy <= KEPT_DETAIL_INSET_PX; dy++) {
      const y = py + dy;
      for (let dx = -KEPT_DETAIL_INSET_PX; dx <= KEPT_DETAIL_INSET_PX; dx++) {
        const x = px + dx;
        if (x < 0 || y < 0 || x >= width || y >= height || !isKept(y * width + x)) { inset = false; break; }
      }
    }
    if (inset) pixels++;
  }
  return pixels;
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
  const protectionDoubt = doubt.primitive === 'protected-detail' ? doubt
    : context?.activeDoubtsForLayer?.find(other => other.gating && other.primitive === 'protected-detail');
  const tryProtectRingStep = (): HostStep | null => {
    const rung = PROTECT_RING_RUNG;
    if (tried.has(rung) || !protectionDoubt || (protectionDoubt.about !== 'where' && !layer.protect)) return null;
    const layerAlternatives = [...lineage].map(id => context?.competitionAlternatives?.[id]).find(Boolean);
    if (layer.kind === 'patch' && context?.activeDoubtsForLayer?.some(other =>
      (other.primitive === 'surface' || other.primitive === 'edit-effect') && !isLocalizedDoubtBox(other.box))
      && tried.has('source:inpaint:donor') && tried.has('source:inpaint:lama')
      && !nextCompetitionAlternativeStep(layer, tried, layerAlternatives, context?.surroundTexture)) return null;
    const { maxMatteTerms, maxRingPx } = GENERAL_IMAGE_LAYER_PROGRAM_LIMITS;
    const protect = layer.protect;
    // An inner protection ring must widen inward to retain the pixels it already excludes.
    const nextProtect = protect && 'ring' in protect && protect.px < 0
      ? parseMatteExpr({ ring: protect.ring, px: Math.max(-maxRingPx, protect.px - 3) })
      : protect ? expandMatte(protect, 3)
        : parseMatteExpr(normalizeMatteExpr({ ring: layer.where, px: 2 }, maxMatteTerms));
    if (!nextProtect) return null;
    return Object.freeze({
      kind: 'host-step' as const,
      layerId: layer.id,
      action: 'adjust-matte' as const,
      patch: Object.freeze({ protect: nextProtect }),
      rung,
    });
  };
  if (protectionDoubt?.gating) {
    const protectStep = tryProtectRingStep();
    if (protectStep) return protectStep;
  }
  const markCollar = !protectionDoubt || tried.has(PROTECT_RING_RUNG) ? context?.markCollar?.(layer.id) ?? false : false;
  if (markCollar === 'measured' && !tried.has(MARK_COLLAR_RUNG)) {
    return { kind: 'host-step', layerId: layer.id, action: 'adjust-matte', patch: {}, rung: MARK_COLLAR_RUNG };
  }
  if (layer.kind === 'patch' && layer.over) {
    const rung = 'host:adjust-matte:over-ring-expand';
    const expanded = !markCollar && doubt.about === 'where' && doubt.primitive !== 'protected-detail'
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
  // A reviewed synthesis defect can use a new pixel source after the local draft, but only once one free rung
  // (touch-up, competition alternative, source retry or a model repair turn) has left the same finding reported.
  // A perimeter seam labeled `about: 'where'` on a removal layer also qualifies once a free matte or model rung was tried.
  const triedForFinding = [...(context?.triedForFinding ?? [])];
  const freeMatteOrModelTried = triedForFinding
    .some(rung => rung.startsWith('host:adjust-matte:') || rung === 'model:repair-layer');
  const isRemovalLayer = layer.kind === 'patch' && classifyCompetitionKind(layer.source) === 'removal';
  const freeRungTried = triedForFinding.some(rung => rung !== 'model:generative-source' && rung !== 'source:generative')
    || (isRemovalLayer && localRemovalSourcesSpent(layer, doubt, tried, layerAlternatives, context));
  const admitsPaidForDoubt = doubt.about === 'where'
    ? (doubt.primitive === 'seam' && isRemovalLayer && freeMatteOrModelTried)
    : (layer.kind === 'patch' && ('inpaint' in layer.source
      || ('op' in layer.source && ['ground-composite', 'remove-mark'].includes(layer.source.op))));
  if (generativeStep && freeRungTried && doubt.from === 'review' && doubt.repairable
    && doubt.primitive !== 'protected-detail' && doubt.primitive !== 'composition'
    && admitsPaidForDoubt) {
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
    if (markCollar || layer.kind !== 'patch' || 'op' in layer.source && !['remove-mark', 'remove-corner-mark', 'recolor-surface'].includes(layer.source.op)
      || !isLocalizedDoubtBox(doubt.box) || hasAppliedTouchUp(program, layer.id)) {
      return null;
    }
    const primaryTried = tried.has('host:touch-up-over');
    const fallbackTried = tried.has('host:touch-up-over:fallback');
    if (primaryTried && fallbackTried) return null;
    const rung = primaryTried ? 'host:touch-up-over:fallback' : 'host:touch-up-over';
    const touchUpSource = chooseTouchUpSource(layer, doubt, tried, primaryTried);
    if (!touchUpSource) return null;
    // A flat match-ring touch-up over most of a removal would paint a flat patch over its texture.
    if ('fill' in touchUpSource && touchUpSource.fill === 'match-ring' && context?.removalCoverage) {
      const coverage = doubt.box ? context.removalCoverage(layer.id, doubt.box) : null;
      if (coverage === null || coverage >= MAX_FLAT_TOUCHUP_REMOVAL_FRACTION) return null;
    }
    return Object.freeze({
      kind: 'host-step' as const,
      layerId: layer.id,
      action: 'touch-up-over' as const,
      patch: Object.freeze({ over: layer.id, source: touchUpSource, detail: 'none' as const }),
      rung,
    });
  };

  const tryCompetitionAltStep = (): HostStep | null => {
    if (layer.kind !== 'patch' || hasAppliedCompetitionAlternative(program, layer.id)) return null;
    return nextCompetitionAlternativeStep(layer, tried, layerAlternatives, context?.surroundTexture);
  };

  // A distinct mechanism, offered only after the same op failed twice (first draft plus a same-op repair) and the
  // model repair turn was spent: a parameter change of the same op is not a new attempt at the finding.
  const tryDistinctMechanismStep = (): HostStep | null => {
    if (layer.kind !== 'patch' || !('op' in layer.source) || !tried.has('model:repair-layer')
      || !sameOpRetried(program, lineage, layer)) return null;
    const { op } = layer.source;
    // The contract refuses ground-composite under any reframe, so the swap is offered only without one.
    if (op === 'studio-shadow' && doubt.primitive === 'edit-effect' && program.reframe === null
      && !tried.has(GROUND_CONTACT_RUNG) && !tried.has('source:op:ground-composite')) {
      const boxes = context?.contactShadowBoxes?.(layer.id);
      if (boxes) {
        const { subject, floor } = boxes;
        return Object.freeze({
          kind: 'host-step' as const,
          layerId: layer.id,
          action: 'retry-source' as const,
          patch: Object.freeze({ source: Object.freeze({ op: 'ground-composite' as const, params: Object.freeze({
            left: subject.left, top: subject.top, right: subject.right, bottom: subject.bottom,
            floorLeft: floor.left, floorTop: floor.top, floorRight: floor.right, floorBottom: floor.bottom,
            harmonize: 0, contact: GROUND_CONTACT_STRENGTH,
          }) }) }),
          rung: GROUND_CONTACT_RUNG,
        });
      }
    }
    if (op === 'recolor-surface' && (doubt.primitive === 'seam' || doubt.primitive === 'surface')
      && !tried.has(RESIDUE_MATTE_RUNG) && context?.recolorResidue?.(layer.id) === 'measured') {
      return residueMatteStep(layer);
    }
    return null;
  };

  // Recolour residue FIRST when the host measures leftover old colour inside the matte but outside the reviewed box:
  // re-run the recolour over exactly that residue before a matte widening, box touch-up or model repair turn that
  // cannot reach it (tryResidueFirstStep). No measured residue, or residue inside the box, keeps the ladder below.
  const residueFirst = tryResidueFirstStep(layer, doubt, tried, context);
  if (residueFirst) return residueFirst;

  // 0. Touch-up FIRST before any full-layer redo for localized `what` residue (seam/surface/edit-effect),
  //    keeping the base layer cached while compositing a targeted `over` touch-up grounded to `doubt.box`.
  if (canLocalTouchUpForWhat) {
    const touchUp = tryTouchUpStep();
    if (touchUp) return touchUp;
  }

  // 1. `where` faults: adjust matte on device first (matte boundary faults need mask expansion/protection),
  //    then localized `over` touch-up if a localized defect box remains, then competition alternative, then point / repair-layer.
  if (doubt.about === 'where') {
    if (doubt.primitive === 'protected-detail') {
      const protectStep = tryProtectRingStep();
      if (protectStep) return protectStep;
    } else if (!markCollar) {
      const rung = 'host:adjust-matte:ring-expand';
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
    const distinctWhere = tryDistinctMechanismStep();
    if (distinctWhere) return distinctWhere;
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

    const distinctWhat = tryDistinctMechanismStep();
    if (distinctWhat) return distinctWhat;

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
  const distinctIntent = tryDistinctMechanismStep();
  if (distinctIntent) return distinctIntent;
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
// ── 4. Attempt Records and Program Edits ───────────────────────────────────────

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
    // A residue-matte touch-up carries its own host-registered matte; every other touch-up grounds `doubt.box`.
    const ownWhere = step.action === 'touch-up-over' && step.rung === RESIDUE_MATTE_RUNG ? step.patch.where : undefined;
    if (step.action === 'touch-up-over' && (doubt.box !== null || ownWhere) && target.kind === 'patch') {
      const seq = program.attempts.length + 1;
      const touchQueryId = `${target.id}_touchup_${seq}`;
      const touchLayerId = `${target.id}_over_${seq}`;
      if (!ownWhere) {
        queries.push(Object.freeze({
          id: touchQueryId,
          query: Object.freeze({ kind: 'mark-stroke' as const, near: doubt.box! }),
        }));
      }
      const touchPatch = step.patch as Partial<Extract<Layer, { kind: 'patch' }>>;
      const touchLayer: Layer = Object.freeze({
        id: touchLayerId,
        kind: 'patch' as const,
        where: ownWhere ?? Object.freeze({ part: touchQueryId }),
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

    const updated: Layer = target.kind === 'adjust'
      ? Object.freeze({
          ...target,
          ...(step.patch.where ? { where: step.patch.where } : {}),
          ...(step.patch.protect ? { protect: step.patch.protect } : {}),
          ...('node' in step.patch && step.patch.node ? { node: step.patch.node } : {}),
        })
      : Object.freeze({
          ...target,
          ...(step.patch.where ? { where: step.patch.where } : {}),
          ...(step.patch.protect ? { protect: step.patch.protect } : {}),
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
    // A generative replacement repaints the whole layer, so an `over` touch-up measured on the old pixels would be
    // stamped on top of the new fill (a flat match-ring square over a paid repair). Drop those touch-ups and their
    // own touch-ups; this only removes writes.
    const primary = replacementLayers.find(layer => layer.id === primaryId);
    const regenerates = primary?.kind === 'patch' && 'generative' in primary.source;
    const rebind = (layer: Layer): Layer[] => {
      if (layer.kind !== 'patch' || !layer.over) return [layer];
      if (removedParents.has(layer.over) || regenerates && layer.over === targetLayerId) {
        removedParents.add(layer.id);
        return [];
      }
      return primaryId && primaryId !== targetLayerId && layer.over === targetLayerId
        ? [Object.freeze({ ...layer, over: primaryId })] : [layer];
    };
    const updated = Object.freeze([...prior.slice(0, index), ...replacementLayers, ...prior.slice(index + 1).flatMap(rebind)]);
    const post = section === 'post' ? updated : Object.freeze(program.post.flatMap(rebind));
    const intent = primaryId === targetLayerId && !removedParents.size ? program.intent : Object.freeze(program.intent.flatMap(item => {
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

// ── 5. Targeted Follow-Ups and Doubt Resolution ────────────────────────────────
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
    surroundTexture?: NextRepairContext['surroundTexture'];
  }> = {},
): DoubtSuggestedFix {
  const step = nextRepairWithContext(program, doubt, {
    competitionAlternatives: options.competitionAlternatives,
    imageServicesAllowed: options.imageServicesAllowed,
    surroundTexture: options.surroundTexture,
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
      const words = GENERAL_IMAGE_LAYER_PROGRAM_COPY.alternativeFix;
      const src = (step.patch as Partial<Extract<Layer, { kind: 'patch' }>>).source;
      const label = src && 'inpaint' in src && src.inpaint === 'donor'
        ? words.texture
        : src && 'inpaint' in src && src.inpaint === 'lama'
          ? words.smoothFill
          : src && 'op' in src && src.op === 'recolor-surface'
            ? words.colourEdges
            : src && 'op' in src && src.op === 'ground-composite'
              ? words.shadow
              : words.other;
      return Object.freeze({
        id,
        layerId: doubt.layerId,
        label,
        description: words.description,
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
    surroundTexture?: NextRepairContext['surroundTexture'];
  }> = {},
): Readonly<{
  category: RepairRungCategory;
  step: RepairStep;
  suggestedFix: DoubtSuggestedFix;
}> {
  const step = nextRepairWithContext(program, doubt, {
    competitionAlternatives: options.competitionAlternatives,
    imageServicesAllowed: options.imageServicesAllowed,
    surroundTexture: options.surroundTexture,
  });
  const suggestedFix = describeConcreteFixForDoubt(program, doubt, options);
  return Object.freeze({
    category: classifyRepairRung(step),
    step,
    suggestedFix,
  });
}

// ── 6. Scoped Draft Repair and Removal Fallback ────────────────────────────────

export interface SurgicalLayerScope {
  readonly roi: PixelRect;
  readonly alpha: Uint8Array;
  readonly box: NormRect;
}

export interface SurgicalLayerResult {
  readonly execution: LayerProgramExecutionResult;
  readonly layerId: string;
  readonly remaining: SurgicalLayerScope | null;
  readonly paid?: PaidSurgicalLayerScope;
  readonly hardwareInventory?: HardwareInventoryAudit;
  readonly throughInkRecoveredPixels?: number;
  /** Measured leftover mark ink (pixels) before and after the one local residue fill. */
  readonly markResidue?: Readonly<{ before: number; after: number }>;
}

interface PaidSurgicalLayerScope {
  readonly roi: PixelRect;
  readonly checkpoint: Raster;
  readonly evidence: PaidSurgicalRepairEvidence;
  readonly sourceSize: RasterSize;
  readonly workingRoi: PixelRect;
  readonly workingSource: Raster;
}

function damageBounds(mask: Uint8Array, roi: PixelRect): PixelRect | null {
  let left = roi.width, top = roi.height, right = -1, bottom = -1;
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    const x = i % roi.width, y = Math.floor(i / roi.width);
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x);
    bottom = Math.max(bottom, y);
  }
  return right < 0 ? null : { x: roi.x + left, y: roi.y + top, width: right - left + 1, height: bottom - top + 1 };
}

export const FALLBACK_TRACE_PREFIX = '$fallback:';
const WORKING_SURGICAL_ROI_MAX_PIXELS = 1_048_576;

export type ScopedFallbackResult =
  | Readonly<{ outcome: 'not-applicable' }>
  | Readonly<{ outcome: 'applied'; execution: LayerProgramExecutionResult; changedPixels: number; scope?: SurgicalLayerScope }>
  | Readonly<{ outcome: 'rejected'; reason: string; refused?: true; scope?: SurgicalLayerScope }>;

function prepareRemovalWitnessContext(
  program: LayerProgram,
  execution: LayerProgramExecutionResult,
  atlas: PartAtlas,
  permission: readonly Readonly<{ alpha: Uint8Array; size: RasterSize }>[],
  readPersonMask?: () => Uint8Array | null | undefined,
  target?: Layer,
  allowReframe = false,
) {
  if (execution.aborted) return null;
  const layer = target;
  // A pre-reframe layer is repaired on the pre-reframe grid; the caller re-applies the frame (local repairs only).
  const reframed = program.reframe !== null;
  if (reframed && (!allowReframe || !reframeReplayable(program, execution) || !program.pre.some(item => item === layer))) return null;
  if (layer?.kind !== 'patch' || layer.over || isFrameExtensionMatte(layer.where)
    || classifyCompetitionKind(layer.source) !== 'removal') return null;
  const explicitMarkRemoval = 'op' in layer.source && (layer.source.op === 'remove-mark' || layer.source.op === 'remove-corner-mark');
  const intent = program.intent.find(item => item.layerId === layer.id)?.say;
  if (!explicitMarkRemoval && (!intent || !isRemovalRequest(intent))) return null;
  const patch = execution.retainedPatches.find(item => item.layerId === layer.id);
  const workingSource = patch?.workingSource;
  if (!patch || !workingSource || !patch.nativeWriteLimit) return null;
  const raster = reframed ? execution.preReframeRaster! : execution.raster;
  const native = raster.width !== atlas.nativeSize.width || raster.height !== atlas.nativeSize.height;
  if (reframed && native) return null;
  const retained = native ? patch.nativeRoi : undefined;
  if (native && !retained) return null;
  const roi = retained?.roi ?? patch.roi;
  const size = retained?.sourceSize ?? { width: raster.width, height: raster.height };
  const maxRoiPixels = native ? NATIVE_ROI_MAX_PIXELS : WORKING_SURGICAL_ROI_MAX_PIXELS;
  if (roi.width * roi.height > maxRoiPixels) return null;
  const markCore = resolveGroundedMark(layer.where, atlas, native ? 'native-roi' : 'working', roi);
  if (!markCore?.some(Boolean)) return null;
  const shape = { width: roi.width, height: roi.height };
  const source = { ...shape, data: retained?.before ?? patch.workingSource.data };
  const crop = { ...shape, data: retained ? retained.before.slice() : sliceDestinationRoi(raster, roi) };
  if (retained) {
    const applyNativeWrites = (nativePatch: NonNullable<typeof patch.nativeRoi>) => {
      if (nativePatch.roi.x !== roi.x || nativePatch.roi.y !== roi.y
        || nativePatch.roi.width !== roi.width || nativePatch.roi.height !== roi.height) return;
      for (let p = 0; p < nativePatch.writes.length; p++) {
        if (!nativePatch.writes[p]) continue;
        for (let c = 0; c < 3; c++) crop.data[p * 4 + c] = encodeLinear(nativePatch.linear[p * 3 + c]!);
      }
    };
    applyNativeWrites(retained);
    for (const extra of execution.retainedPatches) {
      if ((extra.layerId === `$surgical:${layer.id}` || extra.layerId.startsWith(`${FALLBACK_TRACE_PREFIX}${layer.id}:`)) && extra.nativeRoi) {
        applyNativeWrites(extra.nativeRoi);
      }
    }
  }
  // A native checkpoint already records exact permitted writes. On the working grid
  // require full alpha and a second check against the same hard scope Keep will use.
  const limit = retained?.writes ?? patch.nativeWriteLimit(roi, raster);
  const protection = !retained && patch.nativeProtection ? patch.nativeProtection(roi, raster) : undefined;
  if (!retained && patch.nativeProtection && !protection) return null;
  const allowed = limit.map((value, p) => value === 255 && (retained || patch.alpha[p] === 255) && !protection?.[p] ? 255 : 0);
  const person = readPersonMask?.();
  const personPermission = person && { alpha: person.map(value => value ? 0 : 255), size: atlas.workingSize };
  for (const fence of personPermission ? [...permission, personPermission] : permission) {
    const projected = projectWriteScope(fence.alpha, fence.size, size, roi);
    for (let p = 0; p < allowed.length; p++) if (projected[p] !== 255) allowed[p] = 0;
  }
  if (!allowed.some(Boolean)) return null;
  const sigmaFlat = computePhotoPhysicsProfile(source).sigmaFlat ?? 0;
  // Overlay lettering's measured outline ring and drop shadow are mark, not photographed detail: for a typed mark
  // removal and for any local Source on an overlay-strokes area. Without it the witness copied the source's outline and
  // shadow back around each removed glyph (a pale, shadowed ghost of the caption, live on a white unit, 2026-12-18).
  const halo = explicitMarkRemoval || targetsOverlayStrokes(program, layer.where) ? measureOverlayHalo(source, markCore, allowed) : null;
  const witnessCore = halo ? markCore.map((value, p) => value || halo.halo[p] ? 255 : 0) : markCore;
  const sourceExclusion = buildDamageSourceExclusion(source, crop, witnessCore, allowed, sigmaFlat);
  return { layer, patch, workingSource, raster, native, roi, size, shape, source, crop, allowed, markCore: witnessCore,
    inkCore: markCore, explicitMarkRemoval, sigmaFlat, sourceExclusion, reframed };
}

function targetsOverlayStrokes(program: LayerProgram, where: MatteExpr): boolean {
  return collectMatteRefs(where).some(ref => 'part' in ref
    && program.queries.some(entry => entry.id === ref.part && entry.query.kind === 'overlay-strokes'));
}

/** The frame can be re-applied to a repaired pre-reframe grid: no later layers, and a retained frame recipe. */
function reframeReplayable(program: LayerProgram, execution: LayerProgramExecutionResult): boolean {
  return program.post.length === 0 && execution.reframeFrame !== null && Boolean(execution.preReframeRaster)
    && Boolean(execution.postReframeRaster);
}

/**
 * Re-apply the retained frame to a pre-reframe grid. Returns null unless the frame reproduces the shown draft from
 * the current pre-reframe grid byte for byte, so a repair never ships a frame the draft was not rendered with.
 */
async function reapplyReframe(execution: LayerProgramExecutionResult, pre: Raster): Promise<Raster | null> {
  const frame = execution.reframeFrame;
  const before = execution.preReframeRaster;
  if (!frame || !before) return null;
  const { renderRetainedOperationFrame } = await import('./operationPlanRunner');
  const output = { width: execution.raster.width, height: execution.raster.height };
  try {
    const replay = renderRetainedOperationFrame(before, output, frame);
    if (replay.data.length !== execution.raster.data.length
      || !replay.data.every((byte, i) => byte === execution.raster.data[i])) return null;
    const next = renderRetainedOperationFrame(pre, output, frame);
    return { width: next.width, height: next.height, data: Uint8Array.from(next.data) };
  } catch {
    return null;
  }
}

const rectsIntersect = (a: PixelRect, b: PixelRect): boolean =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/**
 * Every removal layer of the program gets the witness repair, not only the last layer: a removal followed
 * by a tone adjustment or another removal is still a removal. Repairs chain on the running execution; the
 * result names the last layer with an unresolved finding or a paid checkpoint, else the last repaired layer.
 * A later layer whose window overlaps a layer that still owns a finding is left for that finding's follow-up.
 */
export async function repairLayerProgramDraft(
  program: LayerProgram,
  execution: LayerProgramExecutionResult,
  atlas: PartAtlas,
  permission: readonly Readonly<{ alpha: Uint8Array; size: RasterSize }>[],
  readPersonMask?: () => Uint8Array | null | undefined,
): Promise<SurgicalLayerResult | null> {
  let running = execution;
  let surfaced: SurgicalLayerResult | null = null;
  let last: SurgicalLayerResult | null = null;
  let heldRoi: PixelRect | null = null;
  for (const layer of [...program.pre, ...program.post]) {
    if (layer.kind !== 'patch') continue;
    const one = await repairOneRemovalLayer(program, running, atlas, permission, readPersonMask, layer, heldRoi);
    if (!one) continue;
    running = one.result.execution;
    last = one.result;
    if (one.result.remaining || one.result.paid) { surfaced = one.result; heldRoi = one.roi; }
  }
  const final = surfaced ?? last;
  return final ? { ...final, execution: running } : null;
}

/** A terminal removal can carry a source-bound repair as one more retained patch in the same Keep. */
async function repairOneRemovalLayer(
  program: LayerProgram,
  execution: LayerProgramExecutionResult,
  atlas: PartAtlas,
  permission: readonly Readonly<{ alpha: Uint8Array; size: RasterSize }>[],
  readPersonMask: (() => Uint8Array | null | undefined) | undefined,
  target: Layer,
  heldRoi: PixelRect | null,
): Promise<{ result: SurgicalLayerResult; roi: PixelRect } | null> {
  const ctx = prepareRemovalWitnessContext(program, execution, atlas, permission, readPersonMask, target, true);
  if (ctx && heldRoi && rectsIntersect(ctx.patch.roi, heldRoi)) return null;
  const result = ctx ? await repairRemovalWitnessContext(ctx, execution) : null;
  return result && ctx ? { result, roi: ctx.patch.roi } : null;
}

async function repairRemovalWitnessContext(
  ctx: NonNullable<ReturnType<typeof prepareRemovalWitnessContext>>,
  execution: LayerProgramExecutionResult,
): Promise<SurgicalLayerResult | null> {
  const { layer, patch, workingSource, raster, native, roi, size, source, crop, allowed, markCore, sourceExclusion, sigmaFlat } = ctx;
  const input = { source, draft: crop, authorizedWriteMask: allowed, markCore, sourceExclusion, sigmaFlat };
  const surgical = repairSurgicalDamage(input);
  // Leftover lettering is measured, not judged: ink-chroma pixels of the grounded core get one local
  // fill, and whatever survives it becomes a gating finding a "clean" review cannot overrule.
  const residue = ctx.explicitMarkRemoval ? settleMarkResidue(source, surgical.raster, ctx.inkCore, allowed) : null;
  const repaired = residue ? {
    ...surgical,
    triggered: surgical.triggered + 1,
    raster: { width: crop.width, height: crop.height, data: residue.raster.data },
    repairedMask: surgical.repairedMask.map((value, p) => value || residue.written[p] ? 255 : 0),
  } : surgical;
  if (!repaired.triggered) return null;
  // The paid surgical repair stays refused for reframed programs.
  const paid = repaired.paidRepair && !ctx.reframed ? {
    roi, sourceSize: size, workingRoi: patch.roi, workingSource,
    checkpoint: repaired.raster, evidence: repaired.paidRepair,
  } : undefined;
  const finding = repaired.remaining[0];
  const remainingMask = !native && finding
    ? surgicalWriteMask(finding.defectSubMask, allowed, roi.width, roi.height)
    : !native && residue?.remaining ? residue.remaining.map((value, p) => value && allowed[p] === 255 ? 255 : 0) : null;
  const bounds = remainingMask && damageBounds(remainingMask, roi);
  const remaining = remainingMask && bounds ? { roi, alpha: remainingMask, box: pixelRectToNormRect(bounds, raster.width, raster.height) } : null;
  // A reframed draft keeps a local repair only when it resolves every finding: a remaining scope would sit on the
  // pre-reframe grid while the flow's scoped follow-ups read the reframed draft.
  if (ctx.reframed && (finding || residue?.remaining?.some(Boolean))) return null;
  const result = {
    layerId: layer.id, remaining,
    ...(paid ? { paid } : {}),
    ...(repaired.hardwareInventory ? { hardwareInventory: repaired.hardwareInventory } : {}),
    ...(repaired.throughInkRecoveredPixels ? { throughInkRecoveredPixels: repaired.throughInkRecoveredPixels } : {}),
    ...(residue ? { markResidue: { before: residue.before, after: residue.after } } : {}),
  };
  let next = execution;
  if (repaired.raster !== crop) {
    const nativeRoi = retainNativeRoi(size, roi, crop.data, repaired.raster, repaired.repairedMask);
    const preview = native
      ? previewNativeRoi({ ...patch.roi, roi: patch.roi, data: sliceDestinationRoi(raster, patch.roi) }, nativeRoi, raster, patch.alpha)
      : repaired.raster;
    next = await appendSurgicalPatch(execution, patch.section, patch.roi, preview,
      native ? new Uint8Array(patch.alpha.length) : repaired.repairedMask, nativeRoi, `$surgical:${layer.id}`);
  }
  if (next !== execution) return { ...result, execution: next };
  if (ctx.reframed) return null;
  // An unresolved native finding has no working scope. Without a retained local write or paid
  // evidence, a surgery result would suppress the removal fallback without providing a repair.
  if (native && finding && !paid) return null;
  // Nothing local was retained, so a paid repair starts from the draft Keep will replay.
  return { ...result, ...(paid ? { paid: { ...paid, checkpoint: crop } } : {}), execution };
}

/**
 * Scope a host fallback source to the finding's witness-backed defect region plus its blend collar
 * on top of the incumbent draft, keeping it only when it measurably improves the surgical witnesses.
 */
export async function repairRemovalFallbackDraft(input: Readonly<{
  program: LayerProgram;
  execution: LayerProgramExecutionResult;
  layerId: string;
  attemptId: string;
  fallbackSource: Source;
  doubt: Doubt;
  atlas: PartAtlas;
  permission: readonly Readonly<{ alpha: Uint8Array; size: RasterSize }>[];
  readPersonMask?: () => Uint8Array | null | undefined;
  runSource: RunSourceFn;
  signal: AbortSignal;
}>): Promise<ScopedFallbackResult> {
  const { program, execution, layerId, attemptId, fallbackSource, doubt, atlas, permission, readPersonMask, runSource, signal } = input;
  const wanted = [...program.pre, ...program.post].find(item => item.id === layerId);
  const ctx = prepareRemovalWitnessContext(program, execution, atlas, permission, readPersonMask, wanted);
  if (!ctx) return { outcome: 'not-applicable' };
  const { layer, patch, raster, native, roi, size, shape, source, crop, allowed, markCore, sourceExclusion, sigmaFlat } = ctx;
  // An unboxed finding has no region to scope to, so the scoped fallback does not apply: the flow then runs the plain
  // host step, which re-executes the whole layer and keeps it only if the measured checks and the review prefer it.
  // Answering 'rejected' here would record a failed source and close the planner's repair turn for the layer.
  if (!doubt.box) return { outcome: 'not-applicable' };
  const box = normRectToPixelRect(doubt.box, size.width, size.height);
  const bx0 = Math.max(0, box.x - roi.x);
  const by0 = Math.max(0, box.y - roi.y);
  const bx1 = Math.min(roi.width, box.x + box.width - roi.x);
  const by1 = Math.min(roi.height, box.y + box.height - roi.y);
  if (bx1 <= bx0 || by1 <= by0) {
    return { outcome: 'rejected', reason: 'The finding region lies outside the editable removal area.' };
  }
  const inspection = detectDamage({ source, draft: crop, authorizedWriteMask: allowed, markCore, sourceExclusion, sigmaFlat });
  const defectMask = new Uint8Array(roi.width * roi.height);
  let defectPixels = 0;
  for (let y = by0; y < by1; y++) {
    for (let x = bx0; x < bx1; x++) {
      const p = y * roi.width + x;
      const i = p * 4;
      if (allowed[p] !== 255 || !inspection.referenceMask[p]
        || source.data[i + 3] !== 255 || crop.data[i + 3] !== 255) continue;
      if (rgbDistance(crop.data, i, inspection.reference.data, i) > 0) {
        defectMask[p] = 255;
        defectPixels++;
      }
    }
  }
  if (!defectPixels) {
    return { outcome: 'rejected', reason: 'No witness-backed defect pixels were found inside the finding region.' };
  }
  const scope = surgicalWriteMask(defectMask, allowed, roi.width, roi.height).map((coverage, p) =>
    coverage === 255 && source.data[p * 4 + 3] === 255 && crop.data[p * 4 + 3] === 255 ? 255 : 0);
  const bounds = damageBounds(defectMask, { x: 0, y: 0, width: roi.width, height: roi.height });
  if (!bounds || !scope.some(Boolean)) {
    return { outcome: 'rejected', reason: 'The scoped fallback region has no writable pixels.' };
  }
  const scopeBounds = damageBounds(scope, roi);
  const workingScope: SurgicalLayerScope | undefined = !native && scopeBounds
    ? { roi, alpha: scope, box: pixelRectToNormRect(scopeBounds, raster.width, raster.height) } : undefined;
  const local = padPixelRect(bounds, shape, 16);
  const subAlpha = projectWriteScope(defectMask, shape, shape, local);
  const subRing = dilateDamageMask(subAlpha, local.width, local.height, 4).map((value, p) => subAlpha[p] ? 0 : value);
  const subRoi = native ? local : { x: roi.x + local.x, y: roi.y + local.y, width: local.width, height: local.height };
  const subCrop: RgbCrop = { width: local.width, height: local.height, roi: subRoi, data: sliceDestinationRoi(crop, local) };
  const stage = {
    raster: native ? crop : raster,
    atlas,
    grid: native ? 'native-roi' as const : 'working' as const,
    frame: null,
    where: layer.where,
  };
  let produced: RgbCrop;
  try {
    produced = await runSource(fallbackSource, subCrop, subAlpha.slice(), subRing, stage, signal);
  } catch (error) {
    if (error instanceof SourceUnavailableError || error instanceof LayerSourceRefusedError) {
      return { outcome: 'rejected', reason: error.message, refused: true, ...(workingScope ? { scope: workingScope } : {}) };
    }
    throw error;
  }
  if (signal.aborted || produced.width !== local.width || produced.height !== local.height
    || produced.data.length !== local.width * local.height * 4) {
    return { outcome: 'rejected', reason: 'The scoped fallback returned an unexpected crop grid.', ...(workingScope ? { scope: workingScope } : {}) };
  }
  const candidate = { ...crop, data: crop.data.slice() };
  const rowBytes = local.width * 4;
  for (let y = 0; y < local.height; y++) {
    candidate.data.set(produced.data.subarray(y * rowBytes, (y + 1) * rowBytes), ((local.y + y) * roi.width + local.x) * 4);
  }
  const checked = validateScopedFallbackRepair(crop, candidate, inspection, defectMask, scope);
  if (!checked) {
    return {
      outcome: 'rejected',
      reason: 'The scoped fallback did not measurably improve the physical witnesses.',
      ...(workingScope ? { scope: workingScope } : {}),
    };
  }
  const nativeRoi = retainNativeRoi(size, roi, crop.data, checked.raster, checked.changed);
  const preview = native
    ? previewNativeRoi({ ...patch.roi, roi: patch.roi, data: sliceDestinationRoi(raster, patch.roi) }, nativeRoi, raster, patch.alpha)
    : checked.raster;
  const nextExecution = await appendSurgicalPatch(
    execution, patch.section, patch.roi, preview,
    native ? new Uint8Array(patch.alpha.length) : checked.changed,
    nativeRoi, `${FALLBACK_TRACE_PREFIX}${layer.id}:${attemptId}`,
  );
  if (nextExecution === execution) {
    return { outcome: 'rejected', reason: 'The scoped fallback produced no pixel change.', ...(workingScope ? { scope: workingScope } : {}) };
  }
  const changedPixels = checked.changed.reduce((count, value) => count + Number(Boolean(value)), 0);
  return { outcome: 'applied', execution: nextExecution, changedPixels, ...(workingScope ? { scope: workingScope } : {}) };
}

// ── 7. Surgical Patch Staging and Admission ────────────────────────────────────
async function appendSurgicalPatch(
  execution: LayerProgramExecutionResult, section: 'pre' | 'post', previewRoi: PixelRect, preview: Raster,
  alpha: Uint8Array, nativeRoi: ReturnType<typeof retainNativeRoi>, layerId: string,
): Promise<LayerProgramExecutionResult> {
  // A pre-reframe patch is written on the pre-reframe grid and the frame is re-applied to show it.
  const reframed = section === 'pre' && execution.preReframeRaster ? execution.preReframeRaster : null;
  const raster = reframed ?? execution.raster;
  const data = raster.data.slice();
  for (let y = 0; y < previewRoi.height; y++) {
    const rowStart = y * preview.width * 4;
    data.set(preview.data.subarray(rowStart, rowStart + preview.width * 4), ((previewRoi.y + y) * raster.width + previewRoi.x) * 4);
  }
  const patched = { ...raster, data };
  const next = reframed ? await reapplyReframe(execution, patched) : patched;
  if (!next) return execution;
  const outputDigest = await computeRasterDigest(next);
  if (outputDigest === execution.outputDigest) return execution;
  // Synthetic trace IDs never go on the wire or replace the planned layer.
  return {
    ...execution, raster: next, outputDigest,
    ...(reframed ? { preReframeRaster: Object.freeze(patched), postReframeRaster: Object.freeze({ ...next, data: next.data.slice() }) } : {}),
    traces: [...execution.traces, {
      layerId, section, kind: 'patch', parentDigest: execution.outputDigest, outputDigest,
      layerHash: outputDigest, roi: previewRoi, fromCache: false, matteReliable: true,
      changedPixels: nativeRoi.writes.reduce((count, value) => count + Number(Boolean(value)), 0), outsideMatteMaxDelta: 0,
    }],
    retainedPatches: [...execution.retainedPatches, {
      layerId, section, roi: previewRoi, sourceSize: { width: raster.width, height: raster.height }, patch: preview, workingSource: null,
      alpha, band: new Uint8Array(alpha.length), nativeRoi, detail: 'none', preserveAlpha: true,
    }],
  };
}

type RasterSize = Pick<Raster, 'width' | 'height'>;

/** Extract one post-removal checkpoint crop with read-only context around the writable detector footprint. */
export function prepareSurgicalDispatch(paid: PaidSurgicalLayerScope, source: Raster, checkpoint: Raster = source) {
  const { roi, evidence, sourceSize, workingRoi, workingSource } = paid;
  if (checkpoint.width !== source.width || checkpoint.height !== source.height || checkpoint.data.length !== source.data.length) return null;
  if (!sliceDestinationRoi(source, workingRoi).every((byte, i) => byte === workingSource.data[i])) return null;
  const native = sourceSize.width !== source.width || sourceSize.height !== source.height;
  const projected = (alpha: Uint8Array) => native
    ? projectWriteScope(surgicalScopeAt({ roi, alpha }, sourceSize), sourceSize, source, workingRoi) : alpha;
  const workingScope = projected(evidence.scope);
  const bounds = damageBounds(workingScope, { x: 0, y: 0, width: workingRoi.width, height: workingRoi.height });
  if (!bounds) return null;
  const local = padPixelRect(bounds, workingRoi, 12);
  const rect = { ...local, x: local.x + workingRoi.x, y: local.y + workingRoi.y };
  const alpha = projectWriteScope(workingScope, workingRoi, workingRoi, local);
  const core = projectWriteScope(projected(evidence.markCore), workingRoi, workingRoi, local);
  const crop = { ...rect, roi: rect, data: sliceDestinationRoi(checkpoint, rect) };
  return { crop, alpha, core, native };
}

/** Clip the service result to the frozen detector scope before evaluating it over the local draft. */
export async function stageSurgicalServiceResult(
  surgery: SurgicalLayerResult, dispatch: NonNullable<ReturnType<typeof prepareSurgicalDispatch>>,
  generated: RgbCrop, landmarks: readonly PixelRect[],
): Promise<LayerProgramExecutionResult | null> {
  const { paid, execution, layerId } = surgery;
  const expected = dispatch.crop.roi;
  if (!paid || generated.roi.x !== expected.x || generated.roi.y !== expected.y
    || generated.roi.width !== expected.width || generated.roi.height !== expected.height
    || generated.width !== dispatch.crop.width || generated.height !== dispatch.crop.height
    || generated.data.length !== generated.width * generated.height * 4) return null;
  const { checkpoint, evidence, roi } = paid;
  const candidate = { ...checkpoint, data: checkpoint.data.slice() };
  const returnedScope = new Uint8Array(evidence.scope.length);
  const { raster } = execution;
  for (let y = 0; y < roi.height; y++) for (let x = 0; x < roi.width; x++) {
    const p = y * roi.width + x;
    if (evidence.scope[p] !== 255) continue;
    // Use a returned sample only when its entire native footprint was authorized at dispatch.
    const wx: number = Math.floor((roi.x + x + 0.5) * raster.width / paid.sourceSize.width) - expected.x;
    const wy: number = Math.floor((roi.y + y + 0.5) * raster.height / paid.sourceSize.height) - expected.y;
    if (wx < 0 || wx >= expected.width || wy < 0 || wy >= expected.height) continue;
    const sample = wy * expected.width + wx;
    if (dispatch.alpha[sample] !== 255) continue;
    const i = sample * 4;
    if (generated.data[i + 3] !== 255) return null;
    returnedScope[p] = 255;
    candidate.data.set(generated.data.subarray(i, i + 3), p * 4);
  }
  const checked = validatePaidSurgicalRepair(checkpoint, candidate, { ...evidence, scope: returnedScope }, landmarks);
  const originalPatch = execution.retainedPatches.find(patch => patch.layerId === layerId);
  if (!checked || !originalPatch) return null;
  const native = retainNativeRoi(paid.sourceSize, roi, checkpoint.data, checked.raster, checked.changed);
  const preview = dispatch.native
    ? previewNativeRoi({ ...expected, roi: expected, data: sliceDestinationRoi(raster, expected) }, native, raster, dispatch.alpha)
    : { ...expected, data: sliceDestinationRoi(checked.raster, { ...expected, x: expected.x - roi.x, y: expected.y - roi.y }) };
  const alpha = dispatch.native ? dispatch.alpha
    : projectWriteScope(checked.changed, checkpoint, checkpoint, { ...expected, x: expected.x - roi.x, y: expected.y - roi.y });
  return appendSurgicalPatch(execution, originalPatch.section, expected, preview, alpha, native, PAID_SURGICAL_TRACE_PREFIX + layerId);
}

export function surgicalScopeAt(scope: Pick<SurgicalLayerScope, 'roi' | 'alpha'>, raster: RasterSize): Uint8Array {
  const alpha = new Uint8Array(raster.width * raster.height);
  for (let y = 0; y < scope.roi.height; y++) {
    const start = y * scope.roi.width;
    alpha.set(scope.alpha.subarray(start, start + scope.roi.width), (scope.roi.y + y) * raster.width + scope.roi.x);
  }
  return alpha;
}

/** A model replacement needs two consistent relative picks on the strongest pixel disagreement. */
export async function surgicalCandidateWins(
  before: Raster, incumbent: Raster, candidate: Raster, scope: Uint8Array,
  layerId: string, intent: string, rank: CandidateRankerFn, signal: AbortSignal,
): Promise<{ accepted: boolean; calls: number }> {
  const delta = boundedRepairDelta(incumbent, candidate, scope);
  if (!delta || delta.peak < 4 || signal.aborted || before.width !== incumbent.width || before.height !== incumbent.height) {
    return { accepted: false, calls: 0 };
  }
  const { width, height } = incumbent;
  const roi = { x: 0, y: 0, width, height };
  const disagreementAt = { x: delta.at % width, y: Math.floor(delta.at / width) };
  let wins = 0, calls = 0;
  for (const first of [incumbent, candidate]) {
    if (signal.aborted) break;
    const second = first === incumbent ? candidate : incumbent;
    const candidates = [
      { id: 'A', label: 'A' as const, raster: first },
      { id: 'B', label: 'B' as const, raster: second },
    ];
    const sheet = buildCandidateContactSheet({
      before, matte: { roi, alpha: scope, band: new Uint8Array(0), reliable: true }, candidates, disagreementAt,
    });
    const expected = first === candidate ? 'A' : 'B';
    const other = expected === 'A' ? 'B' : 'A';
    calls++;
    try {
      const decision = await rank({
        layerId, intent, contactSheet: sheet.sheet, cropNormRect: sheet.cropNormRect, pairwise: true,
        candidates: candidates.map(({ id, label }) => ({
          candidateId: id, label, sourceKind: 'patch', measuredScore: 0, summary: 'Compare the localized repair.',
        })),
      });
      if (decision?.winner === expected && decision.ranking.length === 2
        && decision.ranking[0] === expected && decision.ranking[1] === other && !decision.rejected?.includes(expected)) wins++;
    } catch {
      // An unavailable comparison leaves the checkpoint available.
    }
  }
  return { accepted: wins === 2 && !signal.aborted, calls };
}
