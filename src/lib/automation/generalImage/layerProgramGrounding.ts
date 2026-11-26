import { GENERAL_IMAGE_LAYER_PROGRAM_COPY as COPY } from './layerProgramCopy';
import { mapMattePartRefs } from './matteExpr';
import type { LayerProgramPointCandidate } from './layerProgramContract';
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
  ResolveMatteFn,
} from './layerProgramTypes';

export type GroundedQueryOutcome =
  | Readonly<{ kind: 'resolved'; id: PartId; reliable: boolean; box: NormRect }>
  | Readonly<{ kind: 'ambiguous'; id: PartId; query: PartQuery; noun: string; reason?: string; candidates: readonly LayerProgramPointCandidate[] }>
  | Readonly<{ kind: 'missing'; id: PartId; query: PartQuery; noun: string; reason: string }>;

/** Optional request/layer context forwarded to `PartQueryResolver` for attribute confirmation. */
export interface PartQueryResolutionContext {
  readonly intent?: string;
  readonly goal?: string;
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
  readonly ambiguous: Extract<GroundedQueryOutcome, { kind: 'ambiguous' }> | null;
  readonly missingIds: readonly PartId[];
  readonly skippedLayerIds: readonly string[];
  readonly doubts: readonly Doubt[];
}

function exprReferencesPart(expr: MatteExpr, partId: PartId): boolean {
  if ('pick' in expr) return false;
  if ('part' in expr) return expr.part === partId;
  if ('union' in expr) return expr.union.some(c => exprReferencesPart(c, partId));
  if ('intersect' in expr) return expr.intersect.some(c => exprReferencesPart(c, partId));
  if ('minus' in expr) return exprReferencesPart(expr.minus[0], partId) || exprReferencesPart(expr.minus[1], partId);
  if ('ring' in expr) return exprReferencesPart(expr.ring, partId);
  if ('holesOf' in expr) return exprReferencesPart(expr.holesOf, partId);
  return exprReferencesPart(expr.not, partId);
}

function layerReferencesPart(layer: Layer, partId: PartId): boolean {
  return exprReferencesPart(layer.where, partId) || (layer.protect !== undefined && exprReferencesPart(layer.protect, partId));
}

function queryNoun(query: PartQuery): string {
  switch (query.kind) {
    case 'find': return query.noun;
    case 'mark-stroke': return 'marked area';
    case 'auto-people': return 'people';
    case 'auto-hardware': return 'hardware';
    case 'interior-holes': return 'interior openings';
    case 'person-selection': return 'selected area';
    case 'capability-mask': return query.capabilityId;
  }
}

/**
 * Evaluates every `PartQuery` in a `LayerProgram` at $0 before rendering (§3.3).
 * - Resolved queries register in the atlas.
 * - The first ambiguous query stops grounding so Ask can prompt the person (or unattended mode can issue one small Point call).
 * - Missing queries skip only the layers that depend on them and emit a measured gating `Doubt` (never widening to the whole photo).
 */
export async function groundLayerProgramQueries(
  program: LayerProgram,
  resolver: PartQueryResolver,
  signal: AbortSignal,
  goal?: string,
): Promise<GroundingResult> {
  const resolvedIds: PartId[] = [];
  const missingIds: PartId[] = [];
  const skippedLayerIds = new Set<string>();
  const doubts: Doubt[] = [];
  let ambiguous: Extract<GroundedQueryOutcome, { kind: 'ambiguous' }> | null = null;

  const allLayers = [...program.pre, ...program.post];

  for (const entry of program.queries) {
    signal.throwIfAborted();
    const referencingLayers = allLayers.filter(layer => layerReferencesPart(layer, entry.id));
    const intentText = referencingLayers
      .map(layer => program.intent.find(item => item.layerId === layer.id)?.say)
      .filter((s): s is string => Boolean(s))
      .join(' ');
    const outcome = await resolver(
      entry,
      signal,
      intentText || goal ? Object.freeze({ ...(intentText ? { intent: intentText } : {}), ...(goal ? { goal } : {}) }) : undefined,
    );
    if (outcome.kind === 'resolved') {
      resolvedIds.push(outcome.id);
      continue;
    }
    if (outcome.kind === 'ambiguous') {
      ambiguous = outcome;
      break;
    }
    missingIds.push(outcome.id);
    const affected = allLayers.filter(layer => layerReferencesPart(layer, outcome.id));
    if (affected.length === 0) {
      doubts.push(Object.freeze({
        layerId: allLayers[0]?.id ?? 'program',
        primitive: 'edit-effect' as const,
        about: 'where' as const,
        box: null,
        from: 'measured' as const,
        gating: true,
        note: outcome.reason || COPY.groundingMissing(outcome.noun),
      }));
    } else {
      for (const layer of affected) {
        skippedLayerIds.add(layer.id);
        doubts.push(Object.freeze({
          layerId: layer.id,
          primitive: 'edit-effect' as const,
          about: 'where' as const,
          box: null,
          from: 'measured' as const,
          gating: true,
          note: outcome.reason || COPY.groundingMissing(outcome.noun),
        }));
      }
    }
  }

  return Object.freeze({
    resolvedIds: Object.freeze(resolvedIds),
    ambiguous,
    missingIds: Object.freeze(missingIds),
    skippedLayerIds: Object.freeze([...skippedLayerIds]),
    doubts: Object.freeze(doubts),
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
    const rewriteExpr = (expr: MatteExpr): MatteExpr => mapMattePartRefs(expr, ref =>
      'part' in ref && ref.part === queryId ? Object.freeze({ pick: selectedPick }) : ref);
    const rewriteLayer = (layer: Layer): Layer => Object.freeze({
      ...layer,
      where: rewriteExpr(layer.where),
      ...(layer.protect ? { protect: rewriteExpr(layer.protect) } : {}),
    });
    return Object.freeze({
      ...program,
      queries: Object.freeze(program.queries.filter(q => q.id !== queryId)),
      pre: Object.freeze(program.pre.map(rewriteLayer)),
      post: Object.freeze(program.post.map(rewriteLayer)),
      reframe: program.reframe?.kind === 'frame' && program.reframe.subject
        ? Object.freeze({ ...program.reframe, subject: rewriteExpr(program.reframe.subject) })
        : program.reframe,
    });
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
        return entry;
      })),
    });
  }

  return program;
}

/** Builds a plain-language Ask grounding question with numbered pick buttons for an ambiguous query. */
export function formatGroundingQuestion(
  outcome: Extract<GroundedQueryOutcome, { kind: 'ambiguous' }>,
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
    options: Object.freeze(outcome.candidates.slice(0, 4).map(c => COPY.groundingPickOption(c.pick, c.label))),
    queryId: outcome.id,
    noun,
    picks: Object.freeze(outcome.candidates.slice(0, 4)),
  });
}

/** Parses a person's clicked or typed pick option (`"2. Right door"` or `"2"`) back into its candidate pick number. */
export function parseGroundingAnswerPick(
  answerText: string,
  picks: readonly LayerProgramPointCandidate[],
): number | null {
  const trimmed = answerText.trim();
  const numMatch = /^(\d{1,2})\b/.exec(trimmed);
  if (numMatch) {
    const pick = Number.parseInt(numMatch[1]!, 10);
    if (picks.some(p => p.pick === pick)) return pick;
  }
  const lower = trimmed.toLowerCase();
  const byLabel = picks.find(p => p.label.toLowerCase() === lower || COPY.groundingPickOption(p.pick, p.label).toLowerCase() === lower);
  return byLabel ? byLabel.pick : null;
}

/** Returns a filtered copy of `program` omitting layers whose grounding queries went missing. */
export function filterSkippedLayers(program: LayerProgram, skippedLayerIds: readonly string[]): LayerProgram {
  if (skippedLayerIds.length === 0) return program;
  const skipped = new Set(skippedLayerIds);
  return Object.freeze({
    ...program,
    pre: Object.freeze(program.pre.filter(l => !skipped.has(l.id))),
    post: Object.freeze(program.post.filter(l => !skipped.has(l.id))),
  });
}

function replaceLayerPrimaryRef(expr: MatteExpr, replacement: PartRef): MatteExpr {
  if ('pick' in expr || 'part' in expr) return replacement;
  if ('minus' in expr) return Object.freeze({ minus: Object.freeze([replaceLayerPrimaryRef(expr.minus[0], replacement), expr.minus[1]] as const) });
  if ('ring' in expr) return Object.freeze({ ring: replaceLayerPrimaryRef(expr.ring, replacement), px: expr.px });
  if ('holesOf' in expr) return Object.freeze({ holesOf: replaceLayerPrimaryRef(expr.holesOf, replacement) });
  if ('intersect' in expr && expr.intersect.length > 0) {
    return Object.freeze({ intersect: Object.freeze([replaceLayerPrimaryRef(expr.intersect[0]!, replacement), ...expr.intersect.slice(1)]) });
  }
  return expr;
}

export interface LayerMatteAmbiguity {
  readonly layerId: string;
  readonly queryId: PartId;
  readonly noun: string;
  readonly reason: string;
  readonly candidates: readonly LayerProgramPointCandidate[];
}

export interface MatteConfirmationPassResult {
  readonly program: LayerProgram;
  readonly ambiguous: LayerMatteAmbiguity | null;
  readonly skippedLayerIds: readonly string[];
  readonly doubts: readonly Doubt[];
  readonly rewrittenOnDeviceCount: number;
}

/**
 * Runs `resolveMatte`'s grounding confirmation across every layer (including direct `{ pick }` and
 * `{ part }` layers without queries) before any pixels or paid calls are spent.
 * - Rewrites layers decided arithmetically/measurably on device (`resolved-on-device`).
 * - Surfaces top numbered candidates for any layer that remains ambiguous (`ambiguous`).
 * - Skips layers whose target disagrees with all atlas parts (`mismatch`) and emits a gating `Doubt`.
 */
export function confirmLayerProgramMattes(
  program: LayerProgram,
  atlas: PartAtlas,
  resolveMatteFn: ResolveMatteFn,
  goal?: string,
): MatteConfirmationPassResult {
  if (!atlas.listPartMeta && !atlas.getPartMeta && !atlas.listGrids) {
    return Object.freeze({
      program,
      ambiguous: null,
      skippedLayerIds: Object.freeze([]),
      doubts: Object.freeze([]),
      rewrittenOnDeviceCount: 0,
    });
  }

  let rewrittenOnDeviceCount = 0;
  let ambiguous: LayerMatteAmbiguity | null = null;
  const skippedLayerIds: string[] = [];
  const doubts: Doubt[] = [];
  const queryById = new Map(program.queries.map(q => [q.id, q.query]));
  const intentByLayer = new Map(program.intent.map(item => [item.layerId, item.say]));

  const inspectList = (layers: readonly Layer[]): readonly Layer[] => {
    const updated: Layer[] = [];
    for (const layer of layers) {
      const layerIntent = intentByLayer.get(layer.id) ?? goal;
      const partId = 'part' in layer.where ? layer.where.part : null;
      const linkedQuery = partId ? queryById.get(partId) : undefined;
      const queryNoun = linkedQuery?.kind === 'find' ? linkedQuery.noun : undefined;
      const queryCount = linkedQuery?.kind === 'find' ? linkedQuery.count : undefined;
      const resolved = resolveMatteFn(layer.where, layer.protect, atlas, 'working', {
        layerId: layer.id,
        ...(layerIntent ? { intent: layerIntent } : {}),
        ...(queryNoun ? { queryNoun } : {}),
        ...(queryCount ? { queryCount } : {}),
        ...(linkedQuery?.kind === 'find' && linkedQuery.near ? { near: linkedQuery.near } : {}),
      });
      const g = resolved.grounding;
      if (g?.status === 'resolved-on-device' && g.resolvedRef) {
        rewrittenOnDeviceCount += 1;
        updated.push(Object.freeze({ ...layer, where: replaceLayerPrimaryRef(layer.where, g.resolvedRef) }));
        continue;
      }
      if (g?.status === 'ambiguous' && g.candidates.length >= 2 && !ambiguous) {
        const numberedCandidates = g.candidates
          .filter((c): c is typeof c & { readonly pick: number } => c.pick !== undefined)
          .slice(0, 6)
          .map(c => Object.freeze({ pick: c.pick, label: c.label, box: c.box }));
        if (numberedCandidates.length >= 2) {
          ambiguous = Object.freeze({
            layerId: layer.id,
            queryId: partId ?? `layer:${layer.id}`,
            noun: queryNoun ?? layerIntent ?? layer.id,
            reason: g.reason,
            candidates: Object.freeze(numberedCandidates),
          });
        } else {
          skippedLayerIds.push(layer.id);
          doubts.push(Object.freeze({
            layerId: layer.id,
            primitive: 'edit-effect' as const,
            about: 'where' as const,
            box: null,
            from: 'measured' as const,
            gating: true,
            note: g.reason || COPY.groundingUnresolved(queryNoun ?? layerIntent ?? layer.id),
          }));
        }
        updated.push(layer);
        continue;
      }
      if (g?.status === 'mismatch') {
        skippedLayerIds.push(layer.id);
        doubts.push(Object.freeze({
          layerId: layer.id,
          primitive: 'edit-effect' as const,
          about: 'where' as const,
          box: null,
          from: 'measured' as const,
          gating: true,
          note: g.reason || COPY.groundingUnresolved(queryNoun ?? layerIntent ?? layer.id),
        }));
        updated.push(layer);
        continue;
      }
      updated.push(layer);
    }
    return Object.freeze(updated);
  };

  const nextPre = inspectList(program.pre);
  const nextPost = inspectList(program.post);
  const nextProgram = rewrittenOnDeviceCount > 0
    ? Object.freeze({ ...program, pre: nextPre, post: nextPost })
    : program;

  return Object.freeze({
    program: nextProgram,
    ambiguous,
    skippedLayerIds: Object.freeze(skippedLayerIds),
    doubts: Object.freeze(doubts),
    rewrittenOnDeviceCount,
  });
}

/** Rewrites one layer's primary `where` leaf reference to `{ pick }` after batched Review/Ask confirmation. */
export function applyLayerPickConfirmation(program: LayerProgram, layerId: string, selectedPick: number): LayerProgram {
  const rewrite = (layers: readonly Layer[]) => Object.freeze(
    layers.map(layer => layer.id === layerId
      ? Object.freeze({ ...layer, where: replaceLayerPrimaryRef(layer.where, Object.freeze({ pick: selectedPick })) })
      : layer),
  );
  return Object.freeze({
    ...program,
    pre: rewrite(program.pre),
    post: rewrite(program.post),
  });
}
