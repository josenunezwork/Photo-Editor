import { GENERAL_IMAGE_LAYER_PROGRAM_COPY as COPY } from './layerProgramCopy';
import { primaryGroundingRef, replaceGroundingRef } from './groundingConfirmation';
import { isRemovalRequest } from './removalRequest';
import { collectMatteRefs, mapMattePartRefs, resolveMatte } from './matteExpr';
import { planLayerFrameExpansion, reframeLayerProgramAtlas } from './layerProgramRunner';
import type { GeneralImageLayerProgramRepairReply, LayerProgramPointCandidate } from './layerProgramContract';
import { SCENE_MODEL_GRID, type SceneModel, type SceneNormalizedBox, type ScenePart } from './sceneModelTypes';
import type { GeneralImageGroundingAnswer, GeneralImageGroundingQuestion } from './types';
import type {
  Doubt,
  Layer,
  LayerProgram,
  MatteExpr,
  NamedPartQuery,
  NormRect,
  PartAtlas,
  PartId,
  PartQuery,
  PartRef,
  ResolvedMatte,
  ResolveMatteFn,
} from './layerProgramTypes';

/** Measured growth of a removal matte over its object's fringe (see `growMatteOverFringe`). */
export interface FringeGrowthReceipt {
  readonly grownPx: number;
  readonly ringResidueBefore: number;
  readonly ringResidueAfter: number;
}

/** Reads the fringe growth a scene part recorded, for a resolver outcome: `...fringeGrowthOf(part)`. */
export function fringeGrowthOf(part: Pick<ScenePart, 'metadata'> | null | undefined): { fringeGrowth?: FringeGrowthReceipt } {
  const meta = part?.metadata;
  const grownPx = meta?.fringeGrownPx, before = meta?.fringeRingBefore, after = meta?.fringeRingAfter;
  if (typeof grownPx !== 'number' || typeof before !== 'number' || typeof after !== 'number') return {};
  return { fringeGrowth: Object.freeze({ grownPx, ringResidueBefore: before, ringResidueAfter: after }) };
}

export type GroundedQueryOutcome =
  | Readonly<{ kind: 'resolved'; id: PartId; reliable: boolean; box: NormRect; unconfirmed?: true; fringeGrowth?: FringeGrowthReceipt }>
  | Readonly<{
      kind: 'ambiguous'; id: PartId; query: PartQuery; noun: string; reason?: string;
      candidates: readonly LayerProgramPointCandidate[];
      sceneChoices?: readonly SceneGroundingChoice[];
      overflow?: true;
    }>
  | Readonly<{ kind: 'missing'; id: PartId; query: PartQuery; noun: string; reason: string }>;

/** A scene pick and the exact part it identified when grounding ran. */
export interface SceneGroundingChoice {
  readonly candidate: LayerProgramPointCandidate;
  readonly part: ScenePart;
}

/** Optional request/layer context forwarded to `PartQueryResolver` for attribute confirmation. */
export interface PartQueryResolutionContext {
  readonly intent?: string;
  readonly goal?: string;
  readonly hasExternalWriteScope?: true;
  readonly nativeMarkRemoval?: true;
  readonly mayAskPerson?: true;
  /** The query is the primary target of at least one layer, not only a protection. */
  readonly primaryTarget?: true;
  /** A primary target of a removal patch (inpaint or remove-mark); a person mask may stand in for it. */
  readonly removalTarget?: true;
}

/**
 * Pluggable device/local-worker query resolver seam.
 * L1 plugs in the real SceneModel + SAM + classical resolver; L4 unit tests supply thin doubles.
 */
export type PartQueryResolver = (
  entry: NamedPartQuery,
  signal: AbortSignal,
  context?: PartQueryResolutionContext,
) => Promise<GroundedQueryOutcome> | GroundedQueryOutcome;

export interface GroundingResult {
  readonly resolvedIds: readonly PartId[];
  readonly unconfirmedQueryIds: readonly PartId[];
  readonly unconfirmedLayerIds: readonly string[];
  readonly ambiguous: Extract<GroundedQueryOutcome, { kind: 'ambiguous' }> | null;
  readonly ambiguities: readonly Extract<GroundedQueryOutcome, { kind: 'ambiguous' }>[];
  readonly skipReframe: boolean;
  readonly missingIds: readonly PartId[];
  readonly skippedLayerIds: readonly string[];
  readonly protectOnlyMissingIds: readonly PartId[];
  readonly nonProtectSkippedLayerIds: readonly string[];
  readonly doubts: readonly Doubt[];
  /** Removal mattes grown over their fringe, by query id; absent when none grew. */
  readonly fringeGrowth?: readonly (FringeGrowthReceipt & { readonly id: PartId })[];
}

function exprReferencesPart(expr: MatteExpr, partId: PartId): boolean {
  if ('pick' in expr) return false;
  if ('part' in expr) return expr.part === partId;
  if ('union' in expr) return expr.union.some(c => exprReferencesPart(c, partId));
  if ('intersect' in expr) return expr.intersect.some(c => exprReferencesPart(c, partId));
  if ('minus' in expr) return exprReferencesPart(expr.minus[0], partId) || exprReferencesPart(expr.minus[1], partId);
  if ('ring' in expr) return exprReferencesPart(expr.ring, partId);
  if ('holesOf' in expr) return exprReferencesPart(expr.holesOf, partId);
  if ('rect' in expr) return false;
  return exprReferencesPart(expr.not, partId);
}

/** Separates protection-only uncertainty without changing the grounding flags used by review and recipes. */
export function partitionLayerUnconfirmedQueries(layer: Layer, queryIds: readonly PartId[]) {
  const whereQueryIds: PartId[] = [];
  const protectOnlyQueryIds: PartId[] = [];
  for (const id of new Set(queryIds)) {
    if (exprReferencesPart(layer.where, id)) whereQueryIds.push(id);
    else if (layer.protect && exprReferencesPart(layer.protect, id)) protectOnlyQueryIds.push(id);
  }
  return { whereQueryIds, protectOnlyQueryIds };
}

function layerReferencesPart(layer: Layer, partId: PartId): boolean {
  return exprReferencesPart(layer.where, partId) || (layer.protect !== undefined && exprReferencesPart(layer.protect, partId));
}

/** The part a query looks inside or measures from; a query whose scope could not be grounded is skipped. */
function queryScope(query: PartQuery): PartRef | undefined {
  return 'within' in query ? query.within : 'inside' in query ? query.inside
    : 'surface' in query ? query.surface : 'of' in query ? query.of : undefined;
}

/** Admit only noun edits and the corresponding reference renames, keeping the original program as the write authority. */
export function applyProtectGroundingRepair(
  program: LayerProgram,
  reply: GeneralImageLayerProgramRepairReply,
  missingIds: readonly PartId[],
  reservedPartIds: readonly PartId[],
): LayerProgram | null {
  const layers = [...program.pre, ...program.post];
  const target = layers.find(layer => layer.id === reply.targetLayerId);
  const [replacement] = reply.replacementLayers;
  if (!target?.protect || !replacement?.protect || reply.replacementLayers.length !== 1 || reply.reframe !== null) return null;

  // A fresh ID must replace the same leaf of the protect expression on every sibling layer.
  const originalRefs = collectMatteRefs(target.protect);
  const replacementRefs = collectMatteRefs(replacement.protect);
  const renames = new Map<PartId, PartId>();
  const missing = new Set(missingIds);
  for (const [index, ref] of originalRefs.entries()) {
    const next = replacementRefs[index];
    if ('part' in ref && missing.has(ref.part) && next && 'part' in next) {
      renames.set(ref.part, next.part);
    }
  }
  const rebind = (layer: Layer): Layer => layer.protect ? Object.freeze({
    ...layer,
    protect: mapMattePartRefs(layer.protect, ref => {
      const renamed = 'part' in ref ? renames.get(ref.part) : undefined;
      return renamed ? { part: renamed } : ref;
    }),
  }) : layer;
  if (JSON.stringify(rebind(target)) !== JSON.stringify(replacement)) return null;

  const oldById = new Map(program.queries.map(entry => [entry.id, entry.query]));
  const repairedById = new Map(reply.queries.map(entry => [entry.id, entry]));
  const used = new Set<PartId>();
  const updated = new Map<PartId, NamedPartQuery>();
  if (reply.queries.length !== missing.size) return null;
  for (const id of missing) {
    const nextId = renames.get(id) ?? id;
    if (used.has(nextId) || (nextId !== id && (oldById.has(nextId) || reservedPartIds.includes(nextId)))) return null;
    const old = oldById.get(id);
    const next = repairedById.get(nextId);
    if (old?.kind !== 'find' || next?.query.kind !== 'find' || old.noun === next.query.noun
      || /\b(?:except|excluding|without|not|no)\b/iu.test(next.query.noun)
      || JSON.stringify({ ...old, noun: next.query.noun }) !== JSON.stringify(next.query)) return null;
    used.add(nextId);
    updated.set(id, next);
  }
  return Object.freeze({
    ...program,
    pre: Object.freeze(program.pre.map(rebind)),
    post: Object.freeze(program.post.map(rebind)),
    queries: Object.freeze(program.queries.map(entry => updated.get(entry.id) ?? entry)),
  });
}

function queryNoun(query: PartQuery): string {
  switch (query.kind) {
    case 'find': return query.noun;
    case 'mark-stroke': return 'marked area';
    case 'overlay-strokes': return 'overlaid lettering';
    case 'auto-people': return 'people';
    case 'auto-hardware': return 'hardware';
    case 'interior-holes': return 'interior openings';
    case 'person-selection': return 'selected area';
    case 'capability-mask': return query.capabilityId;
    case 'sam-points': return query.label ?? 'clicked area';
    case 'scattered-defects': return 'small specks';
    case 'attached-shadow': return 'attached shadow';
    case 'color-region': return 'matching colour';
  }
}

type GroundingGoal = string | ((layerId: string) => string | undefined);

function goalForGrounding(goal: GroundingGoal | undefined, layerId: string): string | undefined {
  return typeof goal === 'function' ? goal(layerId) : goal;
}

function protectionConsumesScope(entry: NamedPartQuery, affected: readonly Layer[], atlas: PartAtlas): boolean {
  const query = entry.query;
  if (query.kind !== 'find' || query.count !== 'all' || !query.within || !affected.length
    || affected.some(layer => !layer.protect || !('part' in layer.protect) || layer.protect.part !== entry.id)) return false;
  const protection = atlas.getMask({ part: entry.id }, 'working');
  const scope = atlas.getMask(query.within, 'working');
  const pixels = atlas.workingSize.width * atlas.workingSize.height;
  if (!protection || !scope || protection.length !== pixels || scope.length !== pixels) return false;
  let intersection = 0;
  let union = 0;
  for (let i = 0; i < pixels; i++) {
    intersection += Math.min(protection[i]!, scope[i]!);
    union += Math.max(protection[i]!, scope[i]!);
  }
  if (!union || intersection / union < 0.9) return false;
  // A large protection is valid when it leaves a useful target. Retry only an entirely consumed edit.
  return affected.every(layer => {
    const target = resolveMatte(layer.where, undefined, atlas, 'working');
    const remaining = resolveMatte(layer.where, layer.protect, atlas, 'working');
    return target.reliable && remaining.reliable && target.alpha.some(Boolean) && !remaining.alpha.some(Boolean);
  });
}

/** Background ops whose whole-photo `where` takes the subject from the scene's product parts (`wholeWhereBackdropAlpha`). */
const WHOLE_WHERE_BACKGROUND_OPS: ReadonlySet<string> = new Set(['cutout-background', 'replace-background']);
/** Collective words in front of the subject noun: "the bank of lockers" asks for "lockers". */
const COLLECTIVE_PREFIX = /^(?:(?:the|a|an|this|these|those|its|their|whole|entire|only|just)\s+)*(?:(?:bank|row|set|stack|group|pair|wall|line|rack|cluster)\s+of\s+(?:the\s+)?)?/iu;
const NOT_A_SUBJECT = /^(?:background|backdrop|everything|everything else|rest|photo|image|picture|scene|it|them|subject|area|whole photo|person|people|man|woman|men|women|worker|workers|staff|customer|customers|floor|wall|ground)$/iu;
const SUBJECT_PHRASES: readonly RegExp[] = [
  /\b(?:cut|cutting|isolate|isolating|extract|extracting|lift|lifting|separate|separating)\s+(?:out\s+)?([a-z][a-z -]{0,60}?)\s+(?:out|from|away|and|onto|on|against|so|then|with)\b/iu,
  /\b(?:cut|cutting|isolate|isolating|extract|extracting|lift|lifting|separate|separating)\s+(?:out\s+)?([a-z][a-z -]{0,60}?)\s*(?:[,.;]|$)/iu,
  /\b(?:background|backdrop|everything)\s+(?:behind|around)\s+([a-z][a-z -]{0,60}?)\s*(?:\b(?:with|to|and|for|in)\b|[,.;]|$)/iu,
];

/** Rule-12 counter: Tier-1 product queries started for a whole-photo background layer with no product part. */
export const wholeWhereProductQueries = { count: 0 };
/** Rule-12 counter: those queries that carried the layer's own box because the intent named no subject noun. */
export const wholeWhereBoxSeededQueries = { count: 0 };
/** A layer box seeds the generic "product" prompt only when it leaves at least 10% of the working frame outside it. */
const WHOLE_WHERE_BOX_MAX_AREA = 0.9;

/** Plane kinds asked by text after the product ask, in this order (the render rule's `floor`/`wall` plane kinds). */
const WHOLE_WHERE_PLANE_ASKS = ['floor', 'wall'] as const;
/** Instances kept per plane ask: a floor or wall SAM answer can come back in two pieces; more only adds parts. */
const WHOLE_WHERE_PLANE_MAX_INSTANCES = 2;
/** Rule-12 counter: floor/wall text asks started after a whole-photo background layer's product ask. */
export const wholeWherePlaneQueries = { count: 0 };

/**
 * True when the render rule's plane drop could fire but has no plane to read: at least two reliable product parts (one
 * product is never dropped) and no reliable floor/wall other than Tier-0's row split (which the rule does not admit).
 */
function wholeWhereNeedsPlanes(scene: WholeWhereProductScene): boolean {
  if (scene.getPartsByKind('product').filter(part => !part.unreliable).length < 2) return false;
  return !WHOLE_WHERE_PLANE_ASKS.some(kind => scene.getPartsByKind(kind)
    .some(part => !part.unreliable && part.provenance !== 'tier0-plane'));
}

/** The scene-model seam the whole-photo background step needs: the Tier-1 query and the parts it already holds. */
export type WholeWhereProductScene = Pick<SceneModel, 'ensurePart' | 'getPartsByKind'>;

/** The subject noun a background layer's own intent names ("Cut the bank of lockers out ..." -> "lockers"), or null. */
export function wholeWhereSubjectNoun(say: string | undefined): string | null {
  if (!say) return null;
  for (const phrase of SUBJECT_PHRASES) {
    const match = phrase.exec(say);
    const noun = match?.[1]?.trim().replace(COLLECTIVE_PREFIX, '').replace(/\s+(?:out|away)$/iu, '').trim().toLowerCase();
    if (noun && noun.split(/\s+/u).length <= 3 && !NOT_A_SUBJECT.test(noun)) return noun;
  }
  return null;
}

/**
 * The product prompt for a program whose cutout/replace-background layer aims `where` at the whole working crop while
 * the scene has no reliable product part, or null (every other program). On main such a layer always refuses: the
 * render rule (`wholeWhereBackdropAlpha`) needs a product part to take the subject from.
 */
function wholeWherePrompt(program: LayerProgram, scene: WholeWhereProductScene, atlas: PartAtlas | undefined):
  Readonly<{ prompt: string; box?: SceneNormalizedBox }> | null {
  const layers = [...program.pre, ...program.post].filter(layer => layer.kind === 'patch' && 'op' in layer.source
    && WHOLE_WHERE_BACKGROUND_OPS.has(layer.source.op));
  if (!layers.length || typeof scene.ensurePart !== 'function' || typeof scene.getPartsByKind !== 'function'
    || scene.getPartsByKind('product').some(part => !part.unreliable)) return null;
  const whole = layers.find(layer => {
    const where = layer.where;
    if ('part' in where && (where.part === 'whole-photo' || where.part === 'full-frame')) return true;
    if (!atlas) return false;
    const { width, height } = atlas.workingSize;
    let matte = null as ResolvedMatte | null;
    try { matte = resolveMatte(where, undefined, atlas, 'working'); } catch { return false; }
    return matte.reliable && matte.roi.width === width && matte.roi.height === height
      && matte.alpha.length === width * height && matte.alpha.every(value => value === 255);
  });
  if (!whole) return null;
  const noun = wholeWhereSubjectNoun(program.intent.find(item => item.layerId === whole.id)?.say);
  if (noun) return { prompt: noun };
  const box = wholeWhereSeedBox(whole);
  return box ? { prompt: 'product', box } : { prompt: 'product' };
}

/**
 * The layer's own left/top/right/bottom op params (0..10000 source grid; the working frame is the whole source, so the
 * grid maps 1:1) as a SAM box seed, or null when the op carries no valid box or the box is not partial (> 90% of frame).
 */
function wholeWhereSeedBox(layer: Layer): SceneNormalizedBox | null {
  if (layer.kind !== 'patch' || !('op' in layer.source)) return null;
  const params = layer.source.params as Readonly<Record<string, unknown>> | null | undefined;
  if (!params || typeof params !== 'object') return null;
  const read = (key: string) => {
    const value = params[key];
    return typeof value === 'number' && Number.isFinite(value) ? Math.round(Math.max(0, Math.min(SCENE_MODEL_GRID, value))) : null;
  };
  const left = read('left'), top = read('top'), right = read('right'), bottom = read('bottom');
  if (left === null || top === null || right === null || bottom === null || right <= left || bottom <= top) return null;
  if ((right - left) * (bottom - top) > WHOLE_WHERE_BOX_MAX_AREA * SCENE_MODEL_GRID * SCENE_MODEL_GRID) return null;
  return { left, top, right, bottom };
}

/**
 * Evaluates every `PartQuery` in a `LayerProgram` at $0 before rendering (§3.3).
 * - Resolved queries register in the atlas.
 * - Ambiguous queries retain their numbered alternatives for Ask or a batched review.
 * - Missing queries skip only the layers that depend on them and emit a measured gating `Doubt` (never widening to the whole photo).
 * - With `scene`, a cutout/replace-background layer whose `where` is the whole crop, in a scene with no product part,
 *   first asks the scene's Tier-1 product query once (see `wholeWherePrompt`); the result is otherwise unchanged.
 */
export async function groundLayerProgramQueries(
  program: LayerProgram,
  resolver: PartQueryResolver,
  signal: AbortSignal,
  goal?: GroundingGoal,
  reuseQuery?: (id: PartId, layers: readonly Layer[], framed: boolean) => boolean,
  mayAskPerson = false,
  atlas?: PartAtlas,
  scene?: WholeWhereProductScene | null,
): Promise<GroundingResult> {
  const resolvedIds: PartId[] = [];
  const unconfirmedQueryIds: PartId[] = [];
  const missingIds: PartId[] = [];
  const unconfirmedLayerIds = new Set<string>();
  const skippedLayerIds = new Set<string>();
  const doubts: Doubt[] = [];
  const ambiguities: Extract<GroundedQueryOutcome, { kind: 'ambiguous' }>[] = [];
  const ungrounded = new Set<PartId>();
  const allLayers = [...program.pre, ...program.post];
  const scopeIds = new Set(program.queries.flatMap(({ query }) => {
    const scope = queryScope(query);
    return scope && 'part' in scope ? [scope.part] : [];
  }));
  const protectOnlyMissingIds: PartId[] = [];
  const fringeGrowth: (FringeGrowthReceipt & { readonly id: PartId })[] = [];
  const nonProtectSkippedLayerIds = new Set<string>();
  let skipReframe = false;
  type QueryPlan = ReturnType<typeof planQuery>;
  const planQuery = (entry: (typeof program.queries)[number]) => {
    const affected = allLayers.filter(layer => layerReferencesPart(layer, entry.id));
    const framed = Boolean(program.reframe?.kind === 'frame' && program.reframe.subject
      && exprReferencesPart(program.reframe.subject, entry.id));
    const targets = affected.filter(layer => {
      const target = primaryGroundingRef(layer.where);
      return target && 'part' in target && target.part === entry.id;
    });
    // A hardware protection query is referenced through protect, not the primary target.
    const recolorProtection = entry.query.kind === 'auto-hardware'
      && affected.find(layer => layer.kind === 'patch' && 'op' in layer.source && layer.source.op === 'recolor-surface');
    const targetId = targets.length === 1 ? targets[0]!.id : framed ? 'reframe' : recolorProtection ? recolorProtection.id : null;
    const intent = targetId ? program.intent.find(item => item.layerId === targetId)?.say : undefined;
    const soleTarget = affected.length === 1 && targets[0];
    const hasExternalWriteScope = Boolean(program.reframe || !soleTarget || !('part' in soleTarget.where) || soleTarget.protect
      || (soleTarget.kind === 'patch' && soleTarget.over));
    const layerGoal = targetId ? goalForGrounding(goal, targetId) : undefined;
    const nativeMarkRemoval = entry.query.kind === 'find' && !program.reframe
      && soleTarget && program.pre.includes(soleTarget) && soleTarget.kind === 'patch' && !soleTarget.over
      && ('inpaint' in soleTarget.source || ('op' in soleTarget.source
        && ['remove-mark', 'remove-corner-mark'].includes(soleTarget.source.op)))
      && isRemovalRequest(layerGoal ?? intent ?? '');
    const removalTarget = (entry.query.kind === 'find' || entry.query.kind === 'sam-points') && !program.reframe && targets.some(layer => layer.kind === 'patch'
      && !layer.over && ('inpaint' in layer.source || ('op' in layer.source
        && ['remove-mark', 'remove-corner-mark'].includes(layer.source.op))));
    const scope = queryScope(entry.query);
    const context = {
      intent, goal: layerGoal,
      ...(mayAskPerson ? { mayAskPerson: true as const } : {}),
      ...(nativeMarkRemoval ? { nativeMarkRemoval: true as const } : {}),
      ...(entry.query.kind === 'find' && hasExternalWriteScope ? { hasExternalWriteScope: true as const } : {}),
      ...(entry.query.kind === 'find' && targets.length > 0 ? { primaryTarget: true as const } : {}),
      ...(removalTarget ? { removalTarget: true as const } : {}),
    };
    return { affected, framed, targets, scope, context };
  };
  // Opt-in only: a resolver that declares its queries independent has the unscoped ones started together.
  // Outcomes are still folded in program order, so the result equals the serial run.
  const plans = new Map<(typeof program.queries)[number], QueryPlan>();
  const reuseAnswers = new Map<(typeof program.queries)[number], boolean>();
  const started = new Map<(typeof program.queries)[number], Promise<GroundedQueryOutcome>>();
  const planOf = (entry: (typeof program.queries)[number]) => {
    let plan = plans.get(entry);
    if (!plan) plans.set(entry, plan = planQuery(entry));
    return plan;
  };
  const reuses = (entry: (typeof program.queries)[number]) => {
    let answer = reuseAnswers.get(entry);
    if (answer === undefined) {
      const { affected, framed } = planOf(entry);
      reuseAnswers.set(entry, answer = Boolean(reuseQuery?.(entry.id, affected, framed)));
    }
    return answer;
  };
  if ((resolver as { independentQueries?: true }).independentQueries === true && program.queries.length > 1) {
    for (const entry of program.queries) {
      signal.throwIfAborted();
      const { scope, context } = planOf(entry);
      if ((scope && 'part' in scope) || reuses(entry)) continue;
      const pending = (async () => resolver(entry, signal, context))();
      pending.catch(() => undefined);
      started.set(entry, pending);
    }
  }
  for (const entry of program.queries) {
    signal.throwIfAborted();
    const { affected, framed, scope, context } = planOf(entry);
    if (reuses(entry)) {
      resolvedIds.push(entry.id);
      continue;
    }
    const cascadeSkipped = scope && 'part' in scope && ungrounded.has(scope.part);
    let outcome = cascadeSkipped
      ? { kind: 'missing' as const, id: entry.id, noun: queryNoun(entry.query), reason: COPY.groundingUnresolved(queryNoun(entry.query)) }
      : await (started.get(entry) ?? resolver(entry, signal, context));
    if (outcome.kind === 'resolved' && atlas && !framed && !scopeIds.has(entry.id)
      && affected.every(layer => !exprReferencesPart(layer.where, entry.id))
      && protectionConsumesScope(entry, affected, atlas)) {
      outcome = { kind: 'missing', id: entry.id, noun: queryNoun(entry.query), reason: COPY.protectFillsScope };
    }
    if (outcome.kind === 'resolved') {
      resolvedIds.push(outcome.id);
      if (outcome.fringeGrowth) fringeGrowth.push(Object.freeze({ id: outcome.id, ...outcome.fringeGrowth }));
      if (outcome.unconfirmed) unconfirmedQueryIds.push(outcome.id);
      if (outcome.unconfirmed) for (const layer of affected) unconfirmedLayerIds.add(layer.id);
      continue;
    }
    ungrounded.add(entry.id);
    if (outcome.kind === 'ambiguous') ambiguities.push(outcome);
    else missingIds.push(outcome.id);
    if (outcome.kind === 'missing' && entry.query.kind === 'find' && !cascadeSkipped && !framed
      && !scopeIds.has(entry.id) && affected.length > 0
      && affected.every(layer => !exprReferencesPart(layer.where, entry.id))) {
      protectOnlyMissingIds.push(entry.id);
    } else {
      for (const layer of affected) nonProtectSkippedLayerIds.add(layer.id);
    }
    if (framed) skipReframe = true;
    for (const layer of affected) skippedLayerIds.add(layer.id);
    if (affected.length > 0 || framed || outcome.kind === 'missing') {
      for (const layerId of affected.length ? affected.map(layer => layer.id) : [framed ? 'reframe' : allLayers[0]?.id ?? 'program']) {
        doubts.push(groundingDoubt(layerId, outcome.reason || COPY.groundingUnresolved(outcome.noun)));
      }
    }
  }

  // A whole-photo background layer with no product part refuses on main. Ask the scene once for the product the layer's
  // intent names (Tier-1, people checked), so the render rule can take the subject from it. No product keeps the refusal.
  // With no subject noun, the layer's own partial box seeds the generic prompt, so a busy scene answers with its object.
  // `ifRoom`: optional (absent = main's refusal), so on a scene at its mask budget it adds nothing rather than evict a
  // part the program's own queries grounded.
  const productPrompt = scene ? wholeWherePrompt(program, scene, atlas) : null;
  if (scene && productPrompt) {
    signal.throwIfAborted();
    wholeWhereProductQueries.count++;
    if (productPrompt.box) wholeWhereBoxSeededQueries.count++;
    let productAnswered = false;
    try {
      await scene.ensurePart(productPrompt.box
        ? { kind: 'people-and-products', productPrompts: [productPrompt.prompt], box: productPrompt.box, ifRoom: true }
        : { kind: 'people-and-products', productPrompts: [productPrompt.prompt], ifRoom: true }, signal);
      productAnswered = true;
    } catch (error) {
      // A failed query leaves the scene as it was, so the layer keeps main's refusal.
      if (signal.aborted) throw error;
    }
    // Arm the render rule's plane drop: with two or more products and no grounded floor/wall, ask SAM for each plane
    // by text (one shared image encode). A failed or empty answer adds no part, so the render is main's.
    // `ifRoom`: on a scene at its mask budget a plane part is not added rather than evict a product or a program part.
    if (productAnswered && wholeWhereNeedsPlanes(scene)) {
      for (const plane of WHOLE_WHERE_PLANE_ASKS) {
        signal.throwIfAborted();
        wholeWherePlaneQueries.count++;
        try {
          await scene.ensurePart({ kind: 'sam-text', name: `whole-where-${plane}`, partKind: plane, text: plane,
            maxInstances: WHOLE_WHERE_PLANE_MAX_INSTANCES, ifRoom: true }, signal);
        } catch (error) {
          if (signal.aborted) throw error;
        }
      }
    }
  }

  return Object.freeze({
    resolvedIds: Object.freeze(resolvedIds),
    unconfirmedQueryIds: Object.freeze(unconfirmedQueryIds),
    unconfirmedLayerIds: Object.freeze([...unconfirmedLayerIds]),
    ambiguous: ambiguities[0] ?? null,
    ambiguities,
    skipReframe,
    missingIds: Object.freeze(missingIds),
    skippedLayerIds: Object.freeze([...skippedLayerIds]),
    protectOnlyMissingIds: Object.freeze(protectOnlyMissingIds),
    nonProtectSkippedLayerIds: Object.freeze([...nonProtectSkippedLayerIds]),
    doubts: Object.freeze(doubts),
    ...(fringeGrowth.length ? { fringeGrowth: Object.freeze(fringeGrowth) } : {}),
  });
}

/**
 * Applies a person tap/choice or unattended Point reply to disambiguate `queryId`.
 * When `selectedPick` is chosen, rewrites references from `{ part: queryId }` to `{ pick: selectedPick }`
 * and removes the resolved query; when `near` is given, seeds the query with `{ near }`.
 */
export function applyPointDisambiguation(
  program: LayerProgram,
  queryId: PartId,
  selectedPick: number | null,
  near: NormRect | null,
): LayerProgram {
  if (selectedPick !== null) {
    return applyGroundingReference(program, queryId, { pick: selectedPick });
  }

  if (near !== null) {
    return Object.freeze({
      ...program,
      queries: Object.freeze(program.queries.map(entry => {
        if (entry.id !== queryId) return entry;
        if (entry.query.kind === 'find') {
          return Object.freeze({ id: entry.id, query: Object.freeze({ ...entry.query, near }) });
        }
        if (entry.query.kind === 'mark-stroke') {
          return Object.freeze({ id: entry.id, query: Object.freeze({ kind: 'mark-stroke' as const, near }) });
        }
        if (entry.query.kind === 'overlay-strokes') {
          return Object.freeze({ id: entry.id, query: Object.freeze({ kind: 'overlay-strokes' as const, near }) });
        }
        return entry;
      })),
    });
  }

  return program;
}

export function applyGroundingReference(program: LayerProgram, queryId: PartId, selected: PartRef): LayerProgram {
  const replaceRef = (ref: PartRef): PartRef => 'part' in ref && ref.part === queryId ? selected : ref;
  const rewriteExpr = (expr: MatteExpr): MatteExpr => mapMattePartRefs(expr, replaceRef);
  const rewriteLayer = (layer: Layer): Layer => Object.freeze({
    ...layer,
    where: rewriteExpr(layer.where),
    ...(layer.protect ? { protect: rewriteExpr(layer.protect) } : {}),
  });
  return Object.freeze({
    ...program,
    queries: Object.freeze(program.queries.filter(q => q.id !== queryId).map(entry => {
      const query = entry.query;
      if (query.kind === 'find' && query.within) return { ...entry, query: { ...query, within: replaceRef(query.within) } };
      if ('inside' in query) return { ...entry, query: { ...query, inside: replaceRef(query.inside) } };
      if ((query.kind === 'sam-points' || query.kind === 'color-region') && query.within) {
        return { ...entry, query: { ...query, within: replaceRef(query.within) } };
      }
      if (query.kind === 'scattered-defects' && query.surface) return { ...entry, query: { ...query, surface: replaceRef(query.surface) } };
      if (query.kind === 'attached-shadow') return { ...entry, query: { ...query, of: replaceRef(query.of) } };
      return entry;
    })),
    pre: Object.freeze(program.pre.map(rewriteLayer)),
    post: Object.freeze(program.post.map(rewriteLayer)),
    reframe: program.reframe?.kind === 'frame' && program.reframe.subject
      ? Object.freeze({ ...program.reframe, subject: rewriteExpr(program.reframe.subject) })
      : program.reframe,
  });
}

/** Builds a plain-language Ask grounding question with numbered pick buttons for an ambiguous query. */
export function formatGroundingQuestion(
  outcome: Extract<GroundedQueryOutcome, { kind: 'ambiguous' }>,
  candidates = outcome.candidates,
): Readonly<{
  text: string;
  options: readonly string[];
  queryId: PartId;
  noun: string;
  picks: readonly LayerProgramPointCandidate[];
}> {
  const noun = outcome.noun || queryNoun(outcome.query);
  return Object.freeze({
    text: COPY.groundingPrompt(noun),
    options: Object.freeze(candidates.slice(0, 4).map(c => COPY.groundingPickOption(c.pick, c.label))),
    queryId: outcome.id,
    noun,
    picks: Object.freeze(candidates.slice(0, 4)),
  });
}

/** Parses a person's clicked or typed pick option (`"2. Right door"` or `"2"`) back into its candidate pick number. */
export function parseGroundingAnswerPick(
  answerText: string,
  picks: readonly LayerProgramPointCandidate[],
): number | null {
  const trimmed = answerText.trim();
  if (/^[1-9]\d?$/.test(trimmed)) {
    const pick = Number(trimmed);
    if (picks.some(p => p.pick === pick)) return pick;
  }
  const lower = trimmed.toLowerCase();
  const byLabel = picks.filter(p => p.label.toLowerCase() === lower || COPY.groundingPickOption(p.pick, p.label).toLowerCase() === lower);
  return byLabel.length === 1 ? byLabel[0]!.pick : null;
}

export function isCurrentSceneGroundingChoice(scene: SceneModel | null, { part, candidate }: SceneGroundingChoice): boolean {
  return !part.unreliable && scene?.getPartByPick(candidate.pick) === part && scene.getPart(part.name) === part;
}

export function resolveSceneGroundingAnswer(
  scene: SceneModel | null,
  question: GeneralImageGroundingQuestion,
  choices: ReadonlyMap<number, SceneGroundingChoice>,
  overflow: boolean,
  text: string,
  point: GeneralImageGroundingAnswer['point'],
): PartRef | 'expired' | null {
  if (!scene) return 'expired';
  let choice: SceneGroundingChoice | undefined;
  if (question.point) {
    if (!point || !Number.isInteger(point.x) || !Number.isInteger(point.y)
      || point.x < 0 || point.y < 0 || point.x >= 10_000 || point.y >= 10_000) return null;
    const parts = [...choices.values()];
    if (parts.some(part => !isCurrentSceneGroundingChoice(scene, part))) return 'expired';
    const { width, height } = scene.source;
    const index = Math.floor(point.y * height / 10_000) * width + Math.floor(point.x * width / 10_000);
    const hits = parts.filter(({ part }) => (part.mask.resolveWorkingMask()[index] ?? 0) >= 128);
    if (hits.length !== 1) return null;
    [choice] = hits;
  } else {
    if (point) return null;
    const pick = parseGroundingAnswerPick(text, question.picks);
    choice = pick === null ? undefined : choices.get(pick);
  }
  if (!choice) return null;
  if (!isCurrentSceneGroundingChoice(scene, choice)) return 'expired';
  return overflow ? { part: choice.part.name } : { pick: choice.candidate.pick };
}

/** Returns a filtered copy of `program` omitting layers whose grounding queries went missing. */
export function filterSkippedLayers(program: LayerProgram, skippedLayerIds: readonly string[]): LayerProgram {
  if (skippedLayerIds.length === 0) return program;
  const skipped = new Set(skippedLayerIds);
  for (const layer of [...program.pre, ...program.post]) {
    if (layer.kind === 'patch' && layer.over && skipped.has(layer.over)) skipped.add(layer.id);
  }
  return Object.freeze({
    ...program,
    pre: Object.freeze(program.pre.filter(l => !skipped.has(l.id))),
    post: Object.freeze(program.post.filter(l => !skipped.has(l.id))),
    intent: Object.freeze(program.intent.filter(item => !skipped.has(item.layerId))),
  });
}

export function groundingDoubt(layerId: string, note: string): Doubt {
  return { layerId, primitive: 'edit-effect', about: 'where', box: null, from: 'measured', gating: true, note };
}

export function confirmLayerProgramMattes(
  program: LayerProgram,
  atlas: PartAtlas,
  resolveMatte: ResolveMatteFn,
  skipIds: readonly string[],
  confirmed: ReadonlyMap<string, PartRef>,
  goal?: GroundingGoal,
  retainedLayers?: ReadonlySet<string>,
) {
  const unconfirmedLayerIds: string[] = [];
  const skippedLayerIds: string[] = [];
  const doubts: Doubt[] = [];
  const namedQueries = new Set(program.queries.map(query => query.id));
  const expansion = program.reframe?.kind === 'frame'
    ? planLayerFrameExpansion(atlas.workingSize, atlas.nativeSize, program.reframe, 'preview') : null;
  const postAtlas = expansion ? reframeLayerProgramAtlas(atlas, expansion, 'working') : atlas;
  const inspect = (layer: Layer, atlas: PartAtlas): Layer => {
    if (skipIds.includes(layer.id) || !atlas.getPartMeta) return layer;
    const intent = program.intent.find(item => item.layerId === layer.id)?.say;
    const target = primaryGroundingRef(layer.where);
    const approved = confirmed.get(layer.id);
    // Find queries have already checked the stated attributes on their detector candidates.
    const confirmedQuery = retainedLayers?.has(layer.id) || Boolean(target && (
      'part' in target && namedQueries.has(target.part)
      || approved && ('pick' in target ? 'pick' in approved && target.pick === approved.pick
        : 'part' in approved && target.part === approved.part)
    ));
    const result = resolveMatte(layer.where, layer.protect, atlas, 'working', { intent, goal: goalForGrounding(goal, layer.id), confirmedQuery });
    const grounding = result.grounding;
    if (result.reliable && grounding?.status === 'resolved-on-device') {
      return { ...layer, where: replaceGroundingRef(layer.where, grounding.resolvedRef) };
    }
    if (result.reliable) {
      if (grounding?.status === 'unconfirmed') unconfirmedLayerIds.push(layer.id);
      return layer;
    }
    skippedLayerIds.push(layer.id);
    const unresolved = [layer.where, ...(layer.protect ? [layer.protect] : [])]
      .flatMap(collectMatteRefs).some(ref => !atlas.isReliable(ref));
    doubts.push(groundingDoubt(layer.id, grounding?.reason ?? (unresolved
      ? 'I couldn’t confirm the target or an area that needs to stay unchanged.'
      : 'I couldn’t confirm the area for this edit.')));
    return layer;
  };
  const pre = program.pre.map(layer => inspect(layer, atlas));
  const post = program.post.map(layer => inspect(layer, postAtlas));
  const changed = pre.some((layer, index) => layer !== program.pre[index]) || post.some((layer, index) => layer !== program.post[index]);
  return { program: changed ? { ...program, pre, post } : program, unconfirmedLayerIds, skippedLayerIds, doubts };
}
