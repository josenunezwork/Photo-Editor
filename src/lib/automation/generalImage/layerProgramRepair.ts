import type {
  Attempt,
  CannotMeet,
  Doubt,
  HostStep,
  Layer,
  LayerIntent,
  LayerProgram,
  NamedPartQuery,
  NextRepairFn,
  ReframeSpec,
  RepairStep,
  Source,
} from './layerProgramTypes';
import type { GeneralImageLayerProgramDiffReply } from './layerProgramContract';

import { REFRAME_LAYER_ID } from './measuredVerification';

const isReframeLayerId = (layerId: string): boolean => layerId === 'reframe' || layerId === REFRAME_LAYER_ID;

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

/** Partitions layer ids into frozen upstream (`1..k-1`) and replay downstream (`k+1..n`) around `targetLayerId`. */
export function partitionProgramAroundLayer(
  program: LayerProgram,
  targetLayerId: string,
): Readonly<{ section: 'pre' | 'post' | 'reframe'; frozenLayerIds: readonly string[]; replayLayerIds: readonly string[] }> {
  if (isReframeLayerId(targetLayerId)) {
    return Object.freeze({
      section: 'reframe',
      frozenLayerIds: Object.freeze(program.pre.map(l => l.id)),
      replayLayerIds: Object.freeze(program.post.map(l => l.id)),
    });
  }
  const preIdx = program.pre.findIndex(l => l.id === targetLayerId);
  if (preIdx >= 0) {
    return Object.freeze({
      section: 'pre',
      frozenLayerIds: Object.freeze(program.pre.slice(0, preIdx).map(l => l.id)),
      replayLayerIds: Object.freeze([
        ...program.pre.slice(preIdx + 1).map(l => l.id),
        ...(program.reframe ? ['reframe'] : []),
        ...program.post.map(l => l.id),
      ]),
    });
  }
  const postIdx = program.post.findIndex(l => l.id === targetLayerId);
  if (postIdx >= 0) {
    return Object.freeze({
      section: 'post',
      frozenLayerIds: Object.freeze([
        ...program.pre.map(l => l.id),
        ...(program.reframe ? ['reframe'] : []),
        ...program.post.slice(0, postIdx).map(l => l.id),
      ]),
      replayLayerIds: Object.freeze(program.post.slice(postIdx + 1).map(l => l.id)),
    });
  }
  return Object.freeze({
    section: 'pre',
    frozenLayerIds: Object.freeze([]),
    replayLayerIds: Object.freeze([]),
  });
}

const GLOBAL_REFUSAL_SOURCE_KINDS = new Set([
  'source:generative',
  'source:inpaint:lama',
  'source:op:recolor-surface',
  'source:op:ground-composite',
  'source:op:remove-mark',
  'source:op:upscale',
]);

function triedRungsForLayer(program: LayerProgram, layerId: string): ReadonlySet<string> {
  const tried = new Set<string>();
  for (const attempt of program.attempts) {
    if (attempt.layerId === layerId) {
      tried.add(attempt.rung);
      if (attempt.outcome === 'refused') tried.add(attempt.sourceKind);
    }
    // Global capability refusals (e.g., unavailable worker Source or declined generative service) block that source across all layers.
    if (attempt.outcome === 'refused' && GLOBAL_REFUSAL_SOURCE_KINDS.has(attempt.sourceKind)) {
      tried.add(attempt.sourceKind);
      if (attempt.sourceKind === 'source:generative') {
        tried.add('model:generative-source');
      }
    }
  }
  return tried;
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
      && (attempt.rung === 'host:retry-source:inpaint:donor' || attempt.rung === 'host:retry-source:inpaint:lama')
      && !refusedSources.has(attempt.sourceKind),
  );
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

function cannotMeet(doubt: Doubt, reason: string): CannotMeet {
  return Object.freeze({
    kind: 'cannot-meet' as const,
    layerId: doubt.layerId,
    doubt,
    reason,
  });
}

/**
 * Monotonic, layer-scoped, host-first repair ladder (§1.8).
 * Never repeats a tried or refused rung; prefers $0 host adjustments and local `over` touch-ups
 * before small model repair calls, and emits `cannot-meet` once the ladder is exhausted.
 */
export const nextRepair: NextRepairFn = (program: LayerProgram, doubt: Doubt): RepairStep => {
  const tried = triedRungsForLayer(program, doubt.layerId);
  const location = findLayerLocation(program, doubt.layerId);
  if (!location) {
    return cannotMeet(doubt, `Layer "${doubt.layerId}" is not present in the active program.`);
  }

  // Geometry / reframe doubts.
  if (location.section === 'reframe' || (doubt.primitive === 'composition' && program.reframe !== null && location.layer === null)) {
    const reframeId = doubt.layerId;
    if (!tried.has('host:reframe-snap')) {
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
    return cannotMeet(doubt, 'All framing repair options have already been tried.');
  }

  const layer = location.layer!;

  // 1. `where` faults: adjust matte on device first, then point disambiguation, then targeted layer repair.
  if (doubt.about === 'where') {
    if (doubt.primitive === 'protected-detail') {
      const rung = 'host:adjust-matte:protect-ring';
      if (!tried.has(rung)) {
        const nextProtect = layer.protect
          ? Object.freeze({ union: Object.freeze([layer.protect, Object.freeze({ ring: layer.protect, px: 3 })]) })
          : Object.freeze({ ring: layer.where, px: 2 });
        return Object.freeze({
          kind: 'host-step' as const,
          layerId: layer.id,
          action: 'adjust-matte' as const,
          patch: Object.freeze({ protect: nextProtect }),
          rung,
        });
      }
    } else {
      const rung = 'host:adjust-matte:ring-expand';
      if (!tried.has(rung)) {
        const expandedWhere = Object.freeze({
          union: Object.freeze([layer.where, Object.freeze({ ring: layer.where, px: 4 })]),
        });
        return Object.freeze({
          kind: 'host-step' as const,
          layerId: layer.id,
          action: 'adjust-matte' as const,
          patch: Object.freeze({ where: expandedWhere }),
          rung,
        });
      }
    }
    const usesQueryPart = 'part' in layer.where && program.queries.some(q => q.id === (layer.where as { part: string }).part);
    if (usesQueryPart && !tried.has('model:point')) {
      return Object.freeze({
        kind: 'model-prompt' as const,
        layerId: layer.id,
        mode: 'point' as const,
        doubt,
        rung: 'model:point',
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
    return cannotMeet(doubt, 'Matte adjustment and layer-scoped re-grounding did not resolve the boundary fault.');
  }

  // 2. `what` faults: host $0 rungs first (local `over` touch-up for localized residue, then deterministic Source ladder),
  //    then targeted layer repair, then generative Source (if not tried/refused).
  if (doubt.about === 'what') {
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

    // Patch layer: localized residue with a defect box gets a small touch-up `over` the result first.
    if (doubt.box !== null && (doubt.primitive === 'seam' || doubt.primitive === 'surface') && !tried.has('host:touch-up-over')) {
      const touchUpSource: Source = !tried.has('source:inpaint:donor')
        ? Object.freeze({ inpaint: 'donor' as const })
        : Object.freeze({ fill: 'match-ring' as const });
      return Object.freeze({
        kind: 'host-step' as const,
        layerId: layer.id,
        action: 'touch-up-over' as const,
        patch: Object.freeze({ over: layer.id, source: touchUpSource, detail: 'preserve-hf' as const }),
        rung: 'host:touch-up-over',
      });
    }

    // $0 deterministic Source escalation.
    const nextSource = nextDeterministicSource(layer.source, tried, hasAppliedDeterministicSwap(program, layer.id));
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
    if (!('generative' in layer.source) && !tried.has('model:generative-source') && !tried.has('source:generative')) {
      return Object.freeze({
        kind: 'model-prompt' as const,
        layerId: layer.id,
        mode: 'generative-source' as const,
        doubt,
        rung: 'model:generative-source',
      });
    }

    return cannotMeet(doubt, 'Every available local and model repair option for this layer has been tried or refused.');
  }

  // 3. `intent` faults: one targeted model repair turn, else cannot-meet.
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
};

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

  const updateList = (layers: readonly Layer[], queries: NamedPartQuery[]): { layers: readonly Layer[]; sourceKind: string } | null => {
    const idx = layers.findIndex(l => l.id === step.layerId);
    if (idx < 0) return null;
    const target = layers[idx]!;
    if (step.action === 'touch-up-over' && doubt.box !== null && target.kind === 'patch') {
      const touchQueryId = `${target.id}_touchup_${program.attempts.length + 1}`;
      queries.push(Object.freeze({
        id: touchQueryId,
        query: Object.freeze({ kind: 'mark-stroke' as const, near: doubt.box }),
      }));
      const touchPatch = step.patch as Partial<Extract<Layer, { kind: 'patch' }>>;
      const touchLayer: Layer = Object.freeze({
        id: `${target.id}_over_${program.attempts.length + 1}`,
        kind: 'patch' as const,
        where: Object.freeze({ part: touchQueryId }),
        ...(target.protect ? { protect: target.protect } : {}),
        over: target.id,
        source: touchPatch.source ?? Object.freeze({ fill: 'match-ring' as const }),
        detail: touchPatch.detail ?? 'preserve-hf',
      });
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
  const preRes = updateList(program.pre, nextQueries);
  if (preRes) {
    const attempt: Attempt = Object.freeze({
      attemptId,
      layerId: step.layerId,
      rung: step.rung,
      sourceKind: preRes.sourceKind,
      outcome: 'applied',
      costMicros: 0,
    });
    return Object.freeze({
      ...program,
      queries: Object.freeze(nextQueries),
      pre: preRes.layers,
      attempts: Object.freeze([...program.attempts, attempt]),
    });
  }
  const postRes = updateList(program.post, nextQueries);
  if (postRes) {
    const attempt: Attempt = Object.freeze({
      attemptId,
      layerId: step.layerId,
      rung: step.rung,
      sourceKind: postRes.sourceKind,
      outcome: 'applied',
      costMicros: 0,
    });
    return Object.freeze({
      ...program,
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
    return Object.freeze({
      ...program,
      queries: Object.freeze([...mergedQueries.values()]),
      reframe: newReframe ?? program.reframe,
      attempts: Object.freeze([...program.attempts, Object.freeze({ ...attempt })]),
    });
  }

  const preIdx = program.pre.findIndex(l => l.id === targetLayerId);
  if (preIdx >= 0) {
    const nextPre = Object.freeze([
      ...program.pre.slice(0, preIdx),
      ...replacementLayers,
      ...program.pre.slice(preIdx + 1),
    ]);
    return Object.freeze({
      ...program,
      queries: Object.freeze([...mergedQueries.values()]),
      pre: nextPre,
      reframe: newReframe ?? program.reframe,
      attempts: Object.freeze([...program.attempts, Object.freeze({ ...attempt })]),
    });
  }

  const postIdx = program.post.findIndex(l => l.id === targetLayerId);
  if (postIdx >= 0) {
    const nextPost = Object.freeze([
      ...program.post.slice(0, postIdx),
      ...replacementLayers,
      ...program.post.slice(postIdx + 1),
    ]);
    return Object.freeze({
      ...program,
      queries: Object.freeze([...mergedQueries.values()]),
      reframe: newReframe ?? program.reframe,
      post: nextPost,
      attempts: Object.freeze([...program.attempts, Object.freeze({ ...attempt })]),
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

  const mergedIntents = new Map<string, LayerIntent>(
    program.intent.filter(item => !removed.has(item.layerId)).map(item => [item.id, item]),
  );
  for (const item of diff.intent) mergedIntents.set(item.id, item);

  return Object.freeze({
    ...program,
    steerEpoch: nextSteerEpoch,
    intent: Object.freeze([...mergedIntents.values()]),
    queries: Object.freeze([...mergedQueries.values()]),
    pre: mergeLayerList(program.pre, diff.upsertPre),
    reframe: diff.keepReframe ? program.reframe : diff.reframe,
    post: mergeLayerList(program.post, diff.upsertPost),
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
  if (marginPct && program.reframe?.kind === 'frame') {
    const pct = Number.parseInt(marginPct[1]!, 10);
    if (pct >= 0 && pct <= 45) {
      return Object.freeze({
        ...program,
        steerEpoch: nextSteerEpoch,
        reframe: Object.freeze({ ...program.reframe, margin: pct / 100, marginPixels: null }),
      });
    }
  }
  if (program.reframe?.kind === 'frame' && /\b(?:more|wider|bigger)\s+(?:margin|padding|border)\b/i.test(text)) {
    const cur = program.reframe.margin ?? 0.08;
    return Object.freeze({
      ...program,
      steerEpoch: nextSteerEpoch,
      reframe: Object.freeze({ ...program.reframe, margin: clamp(cur + 0.04, 0, 0.45), marginPixels: null }),
    });
  }
  if (program.reframe?.kind === 'frame' && /\b(?:less|tighter|smaller)\s+(?:margin|padding|border)\b/i.test(text)) {
    const cur = program.reframe.margin ?? 0.08;
    return Object.freeze({
      ...program,
      steerEpoch: nextSteerEpoch,
      reframe: Object.freeze({ ...program.reframe, margin: clamp(cur - 0.04, 0, 0.45), marginPixels: null }),
    });
  }

  return null;
}
