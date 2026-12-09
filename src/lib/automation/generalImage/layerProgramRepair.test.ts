import { partitionProgramAroundLayer } from './layerProgramContract';
import { describe, expect, it, vi } from 'vitest';
import type { CandidateRankerFn, Doubt, LayerProgram, PartAtlas, Raster } from './layerProgramTypes';
import { parseLayerProgram } from './layerProgramContract';
import { GENERAL_IMAGE_LAYER_PROGRAM_COPY as COPY } from './layerProgramCopy';
import {
  COMPETITION_ALT_RUNG_PREFIX,
  applyHostRepairStep,
  applyLayerProgramDiff,
  classifyRepairRung,
  describeConcreteFixForDoubt,
  isLocalizedDoubtBox,
  nextRepair,
  nextRepairWithContext,
  type NextRepairContext,
  prepareSurgicalDispatch,
  recordLayerProgramAttempt,
  repairLayerProgramDraft,
  repairRemovalFallbackDraft,
  surgicalCandidateWins,
  stageSurgicalServiceResult,
  resolveRepairActionForDoubt,
  spliceLayerProgramRepair,
  tryParametricFollowupDiff,
  triedRungsForLayer,
  type CompetitionAlternative,
} from './layerProgramRepair';
import { runLayerProgramFlow } from '@/automationRuntime/generalImage/layerProgramFlow';
import { buildLayerProgramOperationRaster, renderNativeLayerProgramPublication } from './layerProgramKeep';
import { computeRasterDigest, type LayerProgramExecutionResult } from './layerProgramRunner';
import { sliceDestinationRoi } from './detailTransfer';
import { projectWriteScope } from './matteExpr';
import { previewNativeRoi, retainNativeRoi } from './nativeRoiExecution';
import { REVIEW_PRIMITIVES } from './reviewContract';
import { dilateDamageMask } from './damageDetectors';
import { paidMarkSourceScope } from './paidMarkFootprint';
import { runSourceWithContext } from './sources/runSource';
import * as surgeryModule from './surgicalRepair';
import { createPaidPatchCache } from '@/automationRuntime/generalImage/paidPatchCache';

const baseProgram: LayerProgram = {
  programId: 'prog-1',
  sourceSha256: 'a'.repeat(64),
  steerEpoch: 0,
  intent: [
    { id: 'int-1', say: 'Remove the price sticker.', layerId: 'l-sticker' },
    { id: 'int-2', say: 'Brighten the locker.', layerId: 'l-tone' },
  ],
  queries: [{ id: 'sticker', query: { kind: 'find', noun: 'price sticker', count: 'one' } }],
  pre: [
    { id: 'l-sticker', kind: 'patch', where: { part: 'sticker' }, protect: { pick: 1 }, source: { fill: 'match-ring' }, detail: 'none' },
    { id: 'l-tone', kind: 'adjust', where: { pick: 1 }, node: { type: 'exposure', params: { exposure: 0.4 }, opacity: 1 } },
  ],
  reframe: { kind: 'frame', width: 1000, height: 1000, square: true, margin: 0.08, marginPixels: null, padding: [255, 255, 255] },
  post: [],
  attempts: [],
};

describe('layerProgramRepair', () => {
  it.each(['protected-detail', 'seam'] as const)('protects an active gating detail before measuring a collar for %s', primitive => {
    const doubt: Doubt = {
      layerId: 'l-sticker', primitive: 'protected-detail', about: 'where', from: 'review', gating: true,
      box: null, note: 'Check the adjacent hardware.',
    };
    const markCollar = vi.fn(() => 'measured' as const);
    const step = nextRepairWithContext(baseProgram, { ...doubt, primitive }, {
      imageServicesAllowed: false, markCollar, activeDoubtsForLayer: [doubt],
    });
    expect(step).toMatchObject({ rung: 'host:adjust-matte:protect-ring' });
    expect(markCollar).not.toHaveBeenCalled();
  });

  it.each(['source:op:remove-mark', 'source:inpaint:lama', 'source:inpaint:donor'])(
    'keeps a local %s refusal on its own layer lineage', sourceKind => {
      const program = recordLayerProgramAttempt(baseProgram, {
        attemptId: 'att-1', layerId: 'l-sticker', rung: sourceKind, sourceKind, outcome: 'refused',
        reason: 'There is too little opaque context around the mark.',
      });
      expect(triedRungsForLayer(program, 'l-sticker').has(sourceKind)).toBe(true);
      expect(triedRungsForLayer(program, 'l-tone').has(sourceKind)).toBe(false);
      const unavailable = recordLayerProgramAttempt(baseProgram, {
        attemptId: 'att-1', layerId: 'l-sticker', rung: sourceKind, sourceKind, outcome: 'refused',
        reason: 'Worker source is unavailable in this session.',
      });
      expect(triedRungsForLayer(unavailable, 'l-tone').has(sourceKind)).toBe(true);
    },
  );

  it('does not add a second touch-up layer when the same finding moves onto the first', () => {
    const doubt: Doubt = {
      layerId: 'l-sticker', primitive: 'seam', about: 'what', from: 'review', gating: true,
      box: { left: 7800, top: 8200, right: 9200, bottom: 9400 }, note: 'Residual mark.',
    };
    const step = nextRepair(baseProgram, doubt);
    expect(step).toMatchObject({ kind: 'host-step', action: 'touch-up-over' });
    if (step.kind !== 'host-step') throw new Error('Expected an initial touch-up.');
    const repaired = applyHostRepairStep(baseProgram, step, doubt, 'att-1');
    expect(triedRungsForLayer(repaired, 'l-sticker_over_1').has('host:touch-up-over')).toBe(true);
    const retry = nextRepair(repaired, { ...doubt, layerId: 'l-sticker_over_1' });
    expect(retry).toMatchObject({ kind: 'host-step', action: 'retry-source', layerId: 'l-sticker' });
  });

  it('applies sharpening proposed for a reframe after the output has been resized', () => {
    const sharpen = {
      id: 'sharpen', kind: 'adjust', where: { part: 'image' },
      node: { type: 'clarity', params: { amount: 0.25, scale: 1 }, opacity: 1 },
    } as const;
    const repaired = spliceLayerProgramRepair(baseProgram, '__reframe__', [sharpen], [], null, {
      attemptId: 'att-1', layerId: '__reframe__', rung: 'model:repair-layer',
      sourceKind: 'adjust:clarity', outcome: 'applied',
    });
    expect(repaired.post).toEqual([sharpen]);
    expect(repaired.intent).toContainEqual(expect.objectContaining({ layerId: 'sharpen' }));
  });

  it('routes tonal seams away from mark strokes and skips failed inpainting sources', () => {
    const layer = baseProgram.pre[0]!;
    const doubt: Doubt = {
      layerId: layer.id, primitive: 'seam', about: 'what', from: 'review', gating: true,
      box: { left: 7800, top: 8200, right: 9200, bottom: 9400 }, note: 'A visible seam remains.',
    };
    const composite: LayerProgram = { ...baseProgram, pre: [{
      id: layer.id, kind: 'patch', where: layer.where, source: { op: 'ground-composite', params: {} }, detail: 'none',
    }] };
    expect(nextRepairWithContext(composite, doubt, { imageServicesAllowed: false }))
      .not.toMatchObject({ kind: 'host-step', action: 'touch-up-over' });
    expect(nextRepairWithContext(baseProgram, doubt, {
      failedSourcesByLayer: { [layer.id]: new Set(['source:inpaint:donor', 'source:inpaint:lama']) },
    })).toMatchObject({ kind: 'model-prompt', mode: 'repair-layer' });
    expect(nextRepairWithContext(baseProgram, { ...doubt, primitive: 'protected-detail', about: 'where' }, {
      imageServicesAllowed: false, unavailableSources: new Set(['source:inpaint:donor', 'source:inpaint:lama']),
      activeDoubtsForLayer: [{ ...doubt, primitive: 'surface', box: null }],
    })).not.toMatchObject({ rung: 'host:adjust-matte:protect-ring' });
  });

  it('walks the monotonic host-first ladder for a patch doubt and terminates in cannot-meet with zero repeats', () => {
    const doubt: Doubt = {
      layerId: 'l-sticker',
      primitive: 'seam',
      about: 'what',
      box: { left: 7800, top: 8200, right: 9200, bottom: 9400 },
      from: 'review',
      gating: true,
      note: 'Faint ghost outline on the right edge.',
    };

    let prog = baseProgram;
    const seenRungs: string[] = [];

    // 1. Local residue with box -> touch-up-over ($0)
    const s1 = nextRepair(prog, doubt);
    expect(s1.kind).toBe('host-step');
    if (s1.kind !== 'host-step') return;
    expect(s1.action).toBe('touch-up-over');
    seenRungs.push(s1.rung);
    prog = applyHostRepairStep(prog, s1, doubt, 'att-1');
    // Touch-up layer inserted right after l-sticker with over: 'l-sticker', l-tone preserved downstream.
    expect(prog.pre.map(l => l.id)).toEqual(['l-sticker', 'l-sticker_over_1', 'l-tone']);

    // 2. Next rung -> deterministic donor inpaint ($0)
    const s2 = nextRepair(prog, doubt);
    expect(s2.kind).toBe('host-step');
    if (s2.kind !== 'host-step') return;
    expect(s2.rung).toBe('host:retry-source:inpaint:donor');
    seenRungs.push(s2.rung);
    prog = applyHostRepairStep(prog, s2, doubt, 'att-2');

    // 3. After one deterministic $0 source swap, escalates directly to targeted model repair-layer (KT5 bounds).
    const s3 = nextRepair(prog, doubt);
    expect(s3.kind).toBe('model-prompt');
    if (s3.kind !== 'model-prompt') return;
    expect(s3.mode).toBe('repair-layer');
    seenRungs.push(s3.rung);
    prog = recordLayerProgramAttempt(prog, {
      attemptId: 'att-3',
      layerId: 'l-sticker',
      rung: s3.rung,
      sourceKind: 'model:repair-layer',
      outcome: 'applied',
    });

    // 4. Next rung -> generative-source
    const s4 = nextRepair(prog, doubt);
    expect(s4.kind).toBe('model-prompt');
    if (s4.kind !== 'model-prompt') return;
    expect(s4.mode).toBe('generative-source');
    seenRungs.push(s4.rung);
    // Suppose generative is refused (no consent or budget) -> never returned again.
    prog = recordLayerProgramAttempt(prog, {
      attemptId: 'att-4',
      layerId: 'l-sticker',
      rung: s4.rung,
      sourceKind: 'source:generative',
      outcome: 'refused',
    });

    // 5. Ladder exhausted -> cannot-meet (zero repeats!)
    const s5 = nextRepair(prog, doubt);
    expect(s5.kind).toBe('cannot-meet');
    expect(new Set(seenRungs).size).toBe(seenRungs.length);
  });

  it('does not reopen the paid rung through fresh replacement IDs', () => {
    const doubt: Doubt = {
      layerId: 'l-sticker', primitive: 'surface', about: 'what', box: null,
      from: 'review', gating: false, repairable: true, note: 'Surface texture is missing.',
    };
    const local = { id: 'l-sticker', kind: 'patch', where: { part: 'sticker' },
      source: { inpaint: 'lama' }, detail: 'none' } as const;
    const original = { ...baseProgram, pre: [local, ...baseProgram.pre.slice(1)] };
    // The paid rung follows one free attempt on the same finding.
    expect(nextRepairWithContext(original, doubt, { imageServicesAllowed: true })).not.toMatchObject({ rung: 'model:generative-source' });
    expect(nextRepairWithContext(original, doubt, { imageServicesAllowed: true, triedForFinding: new Set(['host:retry-source:inpaint:donor']) }))
      .toMatchObject({ rung: 'model:generative-source' });
    const paid = spliceLayerProgramRepair(original, local.id, [{ ...local, id: 'l2',
      source: { generative: { prompt: 'Restore surface texture.', refs: [] } } }], [], null, {
      attemptId: 'paid', layerId: local.id, rung: 'model:generative-source', sourceKind: 'source:generative', outcome: 'applied',
    });
    const repaired = spliceLayerProgramRepair(paid, 'l2', [{ ...local, id: 'l3' }], [], null, {
      attemptId: 'local', layerId: 'l2', rung: 'model:repair-layer', sourceKind: 'source:inpaint:lama', outcome: 'applied',
    });
    expect(nextRepairWithContext(repaired, { ...doubt, layerId: 'l3' }, { imageServicesAllowed: true }))
      .not.toMatchObject({ rung: 'model:generative-source' });
    expect(repaired.attempts).toHaveLength(2);
    expect(parseLayerProgram(repaired)?.attempts).toEqual(repaired.attempts);
  });

  it('freezes 1..k-1 and preserves k+1..n on spliceLayerProgramRepair', () => {
    const part = partitionProgramAroundLayer(baseProgram, 'l-tone');
    expect(part.frozenLayerIds).toEqual(['l-sticker']);
    expect(part.replayLayerIds).toEqual(['reframe']);

    const spliced = spliceLayerProgramRepair(
      baseProgram,
      'l-sticker',
      [{ id: 'l-sticker-v2', kind: 'patch', where: { part: 'sticker' }, source: { inpaint: 'lama' }, detail: 'preserve-hf' }],
      [],
      null,
      { attemptId: 'att-splice', layerId: 'l-sticker', rung: 'model:repair-layer', sourceKind: 'source:inpaint:lama', outcome: 'applied' },
    );
    expect(spliced.pre.map(l => l.id)).toEqual(['l-sticker-v2', 'l-tone']);
    expect(spliced.intent[0]).toEqual({ ...baseProgram.intent[0], layerId: 'l-sticker-v2' });
    expect(spliced.reframe).toEqual(baseProgram.reframe);
    expect(spliced.attempts).toHaveLength(1);
  });

  it('handles parametric follow-ups at 0 model tokens and applies model program diffs with bumped steerEpoch', () => {
    const brighter = tryParametricFollowupDiff(baseProgram, 'make it a bit brighter', 1);
    expect(brighter).not.toBeNull();
    expect(brighter?.steerEpoch).toBe(1);
    const toneLayer = brighter?.pre.find(l => l.id === 'l-tone');
    expect(toneLayer?.kind === 'adjust' && toneLayer.node.params.exposure).toBeGreaterThan(0.4);

    // Structural requests return null so the flow routes to a model diff turn.
    expect(tryParametricFollowupDiff(baseProgram, 'remove the handle on the door', 2)).toBeNull();

    // Margin change updates reframe in place at 0 tokens.
    const widerMargin = tryParametricFollowupDiff(baseProgram, '12% margin', 2);
    expect(widerMargin?.reframe?.kind === 'frame' && widerMargin.reframe.margin).toBe(0.12);

    const diffApplied = applyLayerProgramDiff(baseProgram, {
      kind: 'layer-program-diff',
      intent: [{ id: 'int-3', say: 'Warm the highlights.', layerId: 'l-warm' }],
      queries: [],
      removeLayerIds: [],
      upsertPre: [],
      reframe: null,
      keepReframe: true,
      upsertPost: [{ id: 'l-warm', kind: 'adjust', where: { pick: 1 }, node: { type: 'color-temperature', params: { temperature: 0.25 } } }],
      summary: 'Added a warm colour temperature adjustment.',
    }, 3);
    expect(diffApplied.steerEpoch).toBe(3);
    expect(diffApplied.reframe).toEqual(baseProgram.reframe);
    expect(diffApplied.post.map(l => l.id)).toEqual(['l-warm']);
  });

  it('cascades from refused remove-mark -> refused inpaint:donor -> host inpaint:lama before model repair', () => {
    const prog: LayerProgram = {
      programId: 'prog-cascade',
      sourceSha256: 'a'.repeat(64),
      steerEpoch: 0,
      intent: [{ id: 'i-cap', say: 'Remove caption.', layerId: 'l-cap' }],
      queries: [],
      pre: [{ id: 'l-cap', kind: 'patch', where: { part: 'caption' }, source: { inpaint: 'donor' }, detail: 'none' }],
      reframe: null,
      post: [],
      attempts: [
        { attemptId: 'att-1', layerId: 'l-cap', rung: 'source:op:remove-mark', sourceKind: 'source:op:remove-mark', outcome: 'refused', reason: 'Too little context' },
        { attemptId: 'att-2', layerId: 'l-cap', rung: 'host:retry-source:inpaint:donor', sourceKind: 'source:inpaint:donor', outcome: 'applied' },
        { attemptId: 'att-3', layerId: 'l-cap', rung: 'source:inpaint:donor', sourceKind: 'source:inpaint:donor', outcome: 'refused', reason: 'No verified donor' },
      ],
    };
    const step = nextRepair(prog, {
      layerId: 'l-cap',
      primitive: 'edit-effect',
      about: 'what',
      box: null,
      from: 'measured',
      gating: true,
      note: 'No verified donor patch.',
    });
    expect(step.kind).toBe('host-step');
    if (step.kind === 'host-step') {
      expect(step.rung).toBe('host:retry-source:inpaint:lama');
      expect((step.patch as { source?: unknown }).source).toEqual({ inpaint: 'lama' });
    }
  });

  it('prefers a localized recolor touch-up and escalates instead of applying a flat fill', () => {
    const recolorProg: LayerProgram = {
      programId: 'prog-recolor-touchup',
      sourceSha256: 'b'.repeat(64),
      steerEpoch: 0,
      intent: [{ id: 'i-rec', say: 'Recolour the gray cover to slate blue.', layerId: 'l-rec' }],
      queries: [],
      pre: [{
        id: 'l-rec',
        kind: 'patch',
        where: { pick: 1 },
        source: { op: 'recolor-surface', params: { red: 86, green: 107, blue: 121, protectHardware: true, unmixEdges: true, featherPx: 1 } },
        detail: 'none',
      }],
      reframe: null,
      post: [],
      attempts: [],
    };
    const localBevelDoubt: Doubt = {
      layerId: 'l-rec',
      primitive: 'seam',
      about: 'what',
      box: { left: 1000, top: 400, right: 8800, bottom: 1100 },
      from: 'review',
      gating: false,
      note: 'Choppy white speckles along the top beveled highlight.',
    };
    expect(isLocalizedDoubtBox(localBevelDoubt.box)).toBe(true);
    expect(isLocalizedDoubtBox({ left: 0, top: 0, right: 9000, bottom: 9000 })).toBe(false);

    // Localized residue gets a touch-up-over step first (flipping rim unmix strictly over the bevel box).
    const step = nextRepair(recolorProg, localBevelDoubt);
    expect(step.kind).toBe('host-step');
    if (step.kind === 'host-step') {
      expect(step.action).toBe('touch-up-over');
      expect(step.rung).toBe('host:touch-up-over');
      const touchSrc = (step.patch as { source?: { op?: string; params?: { unmixEdges?: boolean } } }).source;
      expect(touchSrc?.op).toBe('recolor-surface');
      expect(touchSrc?.params?.unmixEdges).toBe(false);
    }

    // Concrete person-choosable fix is derived directly from the ladder with plain-language label & on-device indicator.
    const fix = describeConcreteFixForDoubt(recolorProg, localBevelDoubt, { imageServicesAllowed: false });
    expect(fix.action).toBe('touch-up-over');
    expect(fix.onDevice).toBe(true);
    expect(fix.label.length).toBeGreaterThan(4);
    expect(fix.box).toEqual(localBevelDoubt.box);

    const afterRefusedTouchUp = recordLayerProgramAttempt(recolorProg, {
      attemptId: 'att-ref',
      layerId: 'l-rec',
      rung: 'host:touch-up-over',
      sourceKind: 'source:op:recolor-surface',
      outcome: 'refused',
    });
    expect(nextRepair(afterRefusedTouchUp, localBevelDoubt)).toMatchObject({ kind: 'model-prompt', mode: 'repair-layer' });
  });

  it('escalates to ranked competition alternatives at $0, skips no-op reframe-snap on upscale, and maps every gating doubt to a concrete rung naming unmet criteria', () => {
    const recolorProg: LayerProgram = {
      programId: 'prog-comp-alt',
      sourceSha256: 'c'.repeat(64),
      steerEpoch: 0,
      intent: [{ id: 'i-rec', say: 'Recolour the locker to slate blue.', layerId: 'l-rec' }],
      queries: [],
      pre: [{
        id: 'l-rec',
        kind: 'patch',
        where: { pick: 1 },
        protect: { part: 'hardware' },
        source: { op: 'recolor-surface', params: { red: 86, green: 107, blue: 121, protectHardware: true, unmixEdges: false, featherPx: 1 } },
        detail: 'none',
      }],
      reframe: null,
      post: [],
      attempts: [],
    };
    const alternatives: Readonly<Record<string, readonly CompetitionAlternative[]>> = {
      'l-rec': [
        {
          candidateId: 'l-rec:rim-sharp',
          label: 'B',
          source: { op: 'recolor-surface', params: { red: 86, green: 107, blue: 121, protectHardware: true, unmixEdges: true, featherPx: 0 } },
          detail: 'none',
          sourceKind: 'op:recolor-surface',
          rationale: 'Sharp rim unmixing to cut hardware/vent halos.',
          measuredScore: 0.87,
        },
      ],
    };

    // 1. Broad surface doubt -> selects competition runner-up Source at $0 before any model redo.
    const broadDoubt: Doubt = {
      layerId: 'l-rec',
      primitive: 'surface',
      about: 'what',
      box: null,
      from: 'review',
      gating: true,
      note: 'Highlights along door frame seams clipped to white.',
    };
    const altAction = resolveRepairActionForDoubt(recolorProg, broadDoubt, {
      competitionAlternatives: alternatives,
    });
    expect(altAction.category).toBe('competition-alternative');
    expect(altAction.step.kind).toBe('host-step');
    if (altAction.step.kind === 'host-step') {
      expect(altAction.step.rung).toBe(`${COMPETITION_ALT_RUNG_PREFIX}l-rec:rim-sharp`);
      expect((altAction.step.patch as { source?: { params?: { unmixEdges?: boolean } } }).source?.params?.unmixEdges).toBe(true);
    }
    expect(altAction.suggestedFix.onDevice).toBe(true);
    // The person sees what differs in plain words, never the competition's internal vocabulary.
    expect(altAction.suggestedFix.label).toBe(COPY.alternativeFix.colourEdges);
    expect(altAction.suggestedFix.description).toBe(COPY.alternativeFix.description);
    const jargon = /compet|runner-up|candidate|pass\b|on-device|inpaint|grounding/i;
    for (const words of Object.values(COPY.alternativeFix)) expect(words).not.toMatch(jargon);

    // 2. `protected-detail` with `about: 'what'` expands protection ring first before switching source.
    const hwDoubt: Doubt = {
      layerId: 'l-rec',
      primitive: 'protected-detail',
      about: 'what',
      box: { left: 4200, top: 4100, right: 5400, bottom: 5200 },
      from: 'review',
      gating: true,
      note: 'Blue encroachment along the silver handle bezel.',
    };
    const hwStep = nextRepairWithContext(recolorProg, hwDoubt, { competitionAlternatives: alternatives });
    expect(classifyRepairRung(hwStep)).toBe('matte-adjust');
    expect(hwStep.kind === 'host-step' && hwStep.rung).toBe('host:adjust-matte:protect-ring');

    // 3. Upscale reframe skips no-op `host:reframe-snap` and names the unmet criterion when exhausted.
    const upscaleProg: LayerProgram = {
      programId: 'prog-up',
      sourceSha256: 'd'.repeat(64),
      steerEpoch: 0,
      intent: [{ id: 'i-up', say: 'Upscale to 1000x1000 cleanly.', layerId: '__reframe__' }],
      queries: [],
      pre: [],
      reframe: { kind: 'upscale', scale: 3, width: 1000, height: 1000 },
      post: [],
      attempts: [],
    };
    const blurDoubt: Doubt = {
      layerId: '__reframe__',
      primitive: 'surface',
      about: 'what',
      box: null,
      from: 'review',
      gating: true,
      note: 'Vents and handles remain soft and blurry.',
    };
    const up1 = nextRepair(upscaleProg, blurDoubt);
    expect(up1.kind).toBe('model-prompt');
    expect(up1.kind === 'model-prompt' && up1.mode).toBe('repair-layer');
    const exhaustedUp = recordLayerProgramAttempt(upscaleProg, {
      attemptId: 'att-up',
      layerId: '__reframe__',
      rung: 'model:repair-layer',
      sourceKind: 'reframe:upscale',
      outcome: 'applied',
    });
    const up2 = resolveRepairActionForDoubt(exhaustedUp, blurDoubt);
    expect(up2.category).toBe('cannot-meet');
    expect(up2.step.kind).toBe('cannot-meet');
    if (up2.step.kind === 'cannot-meet') {
      expect(up2.step.reason).toContain('surface on __reframe__');
      expect(up2.step.reason).toContain('soft and blurry');
    }
    expect(up2.suggestedFix.description).toContain('surface on __reframe__');

    // 4. Every `(primitive x about)` gating doubt maps to a concrete rung & non-empty suggestedFix.
    const abouts = ['where', 'what', 'intent'] as const;
    for (const primitive of REVIEW_PRIMITIVES) {
      for (const about of abouts) {
        const res = resolveRepairActionForDoubt(
          recolorProg,
          { layerId: 'l-rec', primitive, about, box: { left: 1000, top: 1000, right: 2000, bottom: 2000 }, from: 'review', gating: true, note: `Issue on ${primitive}.` },
          { competitionAlternatives: alternatives, imageServicesAllowed: false },
        );
        expect(res.suggestedFix.label.length).toBeGreaterThan(3);
        expect(res.suggestedFix.rung.length).toBeGreaterThan(3);
      }
    }
  });
});


function removalDraft(size = { width: 64, height: 48 }) {
  const roi = { x: 0, y: 0, ...size };
  const pixel = (x: number, y: number) => y * size.width + x;
  const data = new Uint8Array(size.width * size.height * 4);
  const core = new Uint8Array(data.length / 4);
  const mask = new Uint8Array(data.length / 4);
  const protectedPixel = pixel(39, 20);
  for (let y = 0; y < size.height; y++) for (let x = 0; x < size.width; x++) {
    const p = pixel(x, y);
    data.set([130, 130, 130, 255], p * 4);
    if (x >= 2 && x < 61 && y >= 2 && y < 45 && p !== protectedPixel) mask[p] = 255;
    if (x === 8 && y >= 12 && y < 28) core[p] = 255;
  }
  const truth = { ...size, data: data.slice() };
  const source = { ...size, data: data.slice() };
  const draft = { ...size, data: data.slice() };
  for (let p = 0; p < core.length; p++) if (core[p]) source.data.set([231, 31, 29, 255], p * 4);
  for (let y = 18; y < 25; y++) for (let x = 38; x < 45; x++) {
    if (mask[pixel(x, y)]) draft.data.set([140, 140, 140, 255], pixel(x, y) * 4);
  }
  const atlas: PartAtlas = {
    workingSize: size, nativeSize: size,
    getMask: (_part, _grid, box = roi) => projectWriteScope(mask, size, size, box),
    getMarkCore: (_part, _grid, box = roi) => projectWriteScope(core, size, size, box),
    isReliable: () => true, listParts: () => ['mark'], listPicks: () => [],
  };
  const program: LayerProgram = { ...baseProgram, reframe: null, post: [], queries: [],
    intent: [{ id: 'remove-intent', say: 'Remove the printed mark.', layerId: 'mark' }],
    pre: [{ id: 'mark', kind: 'patch', where: { part: 'mark' }, source: { op: 'remove-mark', params: {} }, detail: 'none' }] };
  return { size, roi, truth, source, draft, core, mask, atlas, program, pixel };
}

async function retainedRemovalDraft(fixture: ReturnType<typeof removalDraft>, native: boolean) {
  const { size, roi, draft, source, atlas, core, mask } = fixture;
  const working = native ? { width: 32, height: 24 } : size;
  const workingRoi = { x: 0, y: 0, ...working };
  const workingSource = native ? { ...working, data: new Uint8Array(working.width * working.height * 4) } : source;
  if (native) {
    for (let p = 0; p < workingSource.data.length; p += 4) workingSource.data.set([130, 130, 130, 255], p);
  }
  const initial = retainNativeRoi(size, roi, source.data, draft, mask);
  const alpha = native ? new Uint8Array(working.width * working.height).fill(255) : mask;
  const baseline = native ? previewNativeRoi({ ...workingSource, roi: workingRoi }, initial, working, alpha) : draft;
  const execution: LayerProgramExecutionResult = {
    raster: baseline, outputDigest: await computeRasterDigest(baseline), steerEpoch: 0, target: 'preview',
    cacheHits: 0, cacheMisses: 1, reframeFromCache: false, reframeFrame: null, retainedAdjustments: [], aborted: false,
    traces: [{ section: 'pre', layerId: 'mark', kind: 'patch', parentDigest: '', layerHash: 'base', outputDigest: 'first',
      fromCache: false, roi: workingRoi, matteReliable: true, changedPixels: 1, outsideMatteMaxDelta: 0 }],
    retainedPatches: [{
      section: 'pre', layerId: 'mark', roi: workingRoi, sourceSize: working, patch: baseline, workingSource,
      alpha, band: new Uint8Array(alpha.length), detail: 'none', nativeRoi: initial, nativeWriteLimit: () => mask,
    }],
  };
  return { execution, atlas: native ? {
    ...atlas, workingSize: working,
    getMarkCore: (_part, grid, area = roi) => grid === 'native-roi' ? projectWriteScope(core, size, size, area) : null,
  } satisfies PartAtlas : atlas };
}

function outsideMaxDelta(before: Raster, after: Raster, mask: Uint8Array): number {
  let peak = 0;
  for (let i = 0; i < before.data.length; i++) {
    if (i % 4 === 3 || !mask[Math.floor(i / 4)]) peak = Math.max(peak, Math.abs(before.data[i]! - after.data[i]!));
  }
  return peak;
}

describe('deterministic post-draft layer repair', () => {
  it('runs before review and publishes the same clipped repair on the native grid', async () => {
    const { size, roi, truth, source, draft, mask, atlas, program } = removalDraft();
    let arrival: LayerProgramExecutionResult | undefined;
    const review = vi.fn(async () => ({ state: 'clean' as const, doubts: [] }));
    const propose = vi.fn(async () => null);
    const signal = new AbortController().signal;
    const flow = await runLayerProgramFlow({
      programId: program.programId, sourceSha256: program.sourceSha256, goal: 'Remove the printed mark.',
      existingProgram: program, workingSource: source, atlas, pace: 'until-complete', imageServicesAllowed: false,
      sharePreviews: false, steerEpoch: 0, signal, isSteerEpochCurrent: () => true, review, propose,
      scene: { working: size, native: size, backdrop: 'uncertain', subject: null, tilt: null,
        corners: [], parts: [], logoReference: false, upscale: false },
      writePermissionMask: { alpha: mask, size },
      competitionConfig: { enabledKinds: { removal: false } },
      groundQuery: () => { throw new Error('The mark is already grounded.'); },
      runSource: (_source, crop) => ({ ...crop, data: sliceDestinationRoi(draft, crop.roi) }),
      onDraftArrived: ({ execution }) => { arrival ??= execution; },
    });
    expect(flow.status).toBe('completed');
    expect(arrival?.raster.data).toEqual(truth.data);
    expect(arrival?.retainedPatches).toHaveLength(2);
    expect(review).not.toHaveBeenCalled();
    expect(propose).not.toHaveBeenCalled();
    const steps = buildLayerProgramOperationRaster(arrival!).programSteps!;
    const publication = await renderNativeLayerProgramPublication(source, steps, signal, mask);
    expect(publication.after.data).toEqual(truth.data);
    expect(steps).toHaveLength(2);
    const surgery = arrival!.retainedPatches[1]!;
    const untouched = repairLayerProgramDraft(program, { ...arrival!, retainedPatches: [arrival!.retainedPatches[0]!] },
      atlas, [{ alpha: mask, size }]);
    await expect(untouched).resolves.toBeNull();
    expect(surgery.nativeRoi?.roi.width).toBeLessThanOrEqual(roi.width);
  });

  it.each([
    ['frame', { kind: 'frame', width: 80, height: 60, square: false, margin: 0.1, marginPixels: null, padding: [130, 130, 130] }],
    ['crop', { kind: 'crop', box: { left: 0, top: 500, right: 10000, bottom: 9500 }, width: 64, height: 44, margin: 0, padding: [130, 130, 130] }],
  ] as const)('repairs a pre-reframe removal layer on the pre-reframe grid and re-applies the %s', async (_name, reframe) => {
    const { size, truth, source, draft, mask, atlas, program: plain } = removalDraft();
    const program: LayerProgram = { ...plain, reframe: reframe as LayerProgram['reframe'] };
    let arrival: LayerProgramExecutionResult | undefined;
    const signal = new AbortController().signal;
    const flow = await runLayerProgramFlow({
      programId: program.programId, sourceSha256: program.sourceSha256, goal: 'Remove the printed mark.',
      existingProgram: program, workingSource: source, atlas, pace: 'until-complete', imageServicesAllowed: false,
      sharePreviews: false, steerEpoch: 0, signal, isSteerEpochCurrent: () => true,
      review: async () => ({ state: 'clean' as const, doubts: [] }), propose: async () => null,
      scene: { working: size, native: size, backdrop: 'uncertain', subject: null, tilt: null,
        corners: [], parts: [], logoReference: false, upscale: false },
      writePermissionMask: { alpha: mask, size },
      competitionConfig: { enabledKinds: { removal: false } },
      groundQuery: () => { throw new Error('The mark is already grounded.'); },
      runSource: (_source, crop) => ({ ...crop, data: sliceDestinationRoi(draft, crop.roi) }),
      onDraftArrived: ({ execution }) => { arrival ??= execution; },
    });
    expect(flow.status).not.toBe('failed');
    expect(arrival?.reframeFrame).toBeTruthy();
    // The free repair lands on the pre-reframe grid, and the shown draft is that grid re-framed.
    expect(arrival!.preReframeRaster!.data).toEqual(truth.data);
    expect(arrival!.retainedPatches.map(patch => [patch.layerId, patch.section])).toEqual([['mark', 'pre'], ['$surgical:mark', 'pre']]);
    const { renderRetainedOperationFrame } = await import('./operationPlanRunner');
    const reframed = renderRetainedOperationFrame(truth, arrival!.raster, arrival!.reframeFrame!);
    expect(arrival!.raster.data).toEqual(reframed.data);
    expect(arrival!.postReframeRaster!.data).toEqual(reframed.data);
    expect(arrival!.outputDigest).toBe(await computeRasterDigest(arrival!.raster));
    // Keep replays the repair before the frame and lands on the same pixels.
    const steps = buildLayerProgramOperationRaster(arrival!).programSteps!;
    expect(steps.map(step => step.kind)).toEqual(['masked-patch', 'masked-patch', 'frame']);
    const publication = await renderNativeLayerProgramPublication(source, steps, signal, mask);
    expect(publication.after.data).toEqual(arrival!.raster.data);
  });

  it('leaves a reframed draft alone when the frame cannot be re-applied faithfully or later layers follow it', async () => {
    const fixture = removalDraft();
    const { size, draft, mask, program: plain } = fixture;
    const { execution, atlas } = await retainedRemovalDraft(fixture, false);
    const reframe = { kind: 'frame', width: 64, height: 48, square: false, margin: 0, marginPixels: null, padding: [130, 130, 130] } as const;
    const program: LayerProgram = { ...plain, reframe };
    const frame = { transform: { source: size, output: size, centerX: size.width / 2, centerY: size.height / 2, scale: 1, rotation: 0 },
      subjectMask: null, requestedSize: null } as const;
    const { renderRetainedOperationFrame } = await import('./operationPlanRunner');
    const shown = renderRetainedOperationFrame(draft, size, frame);
    const reframed: LayerProgramExecutionResult = { ...execution, raster: shown, outputDigest: await computeRasterDigest(shown),
      reframeFrame: frame, preReframeRaster: draft, postReframeRaster: shown };
    const fence = [{ alpha: mask, size }];
    // Control: a faithful frame is repaired.
    expect(await repairLayerProgramDraft(program, reframed, atlas, fence)).not.toBeNull();
    // No retained frame, a shown draft the frame does not reproduce, or a post-frame layer: no repair.
    expect(await repairLayerProgramDraft(program, { ...reframed, reframeFrame: null }, atlas, fence)).toBeNull();
    const tampered = { ...shown, data: shown.data.slice() };
    tampered.data[0] = 7;
    expect(await repairLayerProgramDraft(program, { ...reframed, raster: tampered, postReframeRaster: tampered }, atlas, fence)).toBeNull();
    const post = { ...plain.pre[0]!, id: 'later', source: { fill: [130, 130, 130] } } as const;
    expect(await repairLayerProgramDraft({ ...program, post: [post] }, reframed, atlas, fence)).toBeNull();
    // A reframed repair never offers a paid checkpoint or a scope for a model repair.
    const repaired = await repairLayerProgramDraft(program, reframed, atlas, fence);
    expect(repaired?.paid).toBeUndefined();
    expect(repaired?.remaining).toBeNull();
  });

  it('replays a retained native checkpoint without resampling a repair across the permission edge', async () => {
    const fixture = removalDraft();
    const { size, truth, source, draft, mask, program, pixel } = fixture;
    const { execution, atlas: nativeAtlas } = await retainedRemovalDraft(fixture, true);
    const signal = new AbortController().signal;
    const locked = mask.slice();
    locked[pixel(40, 20)] = 0;
    const result = await repairLayerProgramDraft(program, execution, nativeAtlas, [{ alpha: locked, size }]);
    expect(result?.execution.outputDigest).not.toBe(execution.outputDigest);
    const steps = buildLayerProgramOperationRaster(result!.execution).programSteps!;
    const native = await renderNativeLayerProgramPublication(source, steps, signal, mask);
    const expected = truth.data.slice();
    expected.set(draft.data.subarray(pixel(40, 20) * 4, (pixel(40, 20) + 1) * 4), pixel(40, 20) * 4);
    expect(native.after.data).toEqual(expected);
  });

  it('keeps a witness-verified native partial repair and passes it as the paid checkpoint', async () => {
    const fixture = removalDraft();
    const { size, truth, source, draft, core, mask, pixel } = fixture;
    source.data.set(truth.data);
    draft.data.set(truth.data);
    core.fill(0);
    for (let y = 20; y <= 24; y++) for (let x = 6; x < 58; x++) {
      const p = pixel(x, y);
      truth.data.set([28, 30, 32, 255], p * 4);
      source.data.set([28, 30, 32, 255], p * 4);
      if (x < 18 || x > 46 || !mask[p]) draft.data.set([28, 30, 32, 255], p * 4);
    }
    for (let y = 14; y <= 30; y++) for (let x = 24; x <= 40; x++) {
      const p = pixel(x, y);
      if (!mask[p]) continue;
      core[p] = 255;
      source.data.set([210, 42, 34, 255], p * 4);
    }
    for (let y = 33; y <= 39; y++) for (let x = 42; x <= 50; x++) {
      draft.data.set([140, 140, 140, 255], pixel(x, y) * 4);
    }
    // The draft's slight colour shift leaves visible anchor pixels in the retained native write set.
    for (let p = 0; p < mask.length; p++) {
      if (mask[p] && draft.data[p * 4] === source.data[p * 4]) draft.data[p * 4]! += 1;
    }
    const { execution, atlas } = await retainedRemovalDraft(fixture, true);
    const spy = vi.spyOn(surgeryModule, 'repairSurgicalDamage');
    try {
      const result = await repairLayerProgramDraft(fixture.program, execution, atlas, [{ alpha: mask, size }]);
      expect(spy).toHaveBeenCalledOnce();
      const repaired = spy.mock.results[0]!.value;
      expect(repaired.remaining.length).toBeGreaterThan(0);
      expect(repaired.paidRepair).toBeDefined();
      expect(repaired.raster).not.toBe(spy.mock.calls[0]![0].draft);
      expect(result?.remaining).toBeNull();
      expect(result?.execution.retainedPatches.at(-1)?.layerId).toBe('$surgical:mark');
      expect(result?.paid?.checkpoint).toBe(repaired.raster);
      const steps = buildLayerProgramOperationRaster(result!.execution).programSteps!;
      const kept = await renderNativeLayerProgramPublication(source, steps, new AbortController().signal, mask);
      expect(kept.after.data).toEqual(repaired.raster.data);
      expect(outsideMaxDelta(draft, kept.after, mask)).toBe(0);
    } finally {
      spy.mockRestore();
    }
  });

  it('returns null on the native grid when an unresolved non-paid finding leaves no local write', async () => {
    const fixture = removalDraft();
    const { execution, atlas } = await retainedRemovalDraft(fixture, true);
    const originalRepair = surgeryModule.repairSurgicalDamage;
    const spy = vi.spyOn(surgeryModule, 'repairSurgicalDamage').mockImplementationOnce(input => {
      const result = originalRepair(input, { propose: () => null });
      const finding = result.remaining[0] ?? { defectSubMask: input.authorizedWriteMask.slice() };
      return { ...result, raster: input.draft, remaining: [finding] as typeof result.remaining, paidRepair: undefined };
    });
    try {
      const result = await repairLayerProgramDraft(fixture.program, execution, atlas, [{ alpha: fixture.mask, size: fixture.size }]);
      expect(spy).toHaveBeenCalledOnce();
      expect(result).toBeNull();
    } finally {
      spy.mockRestore();
    }
  });

  it('publishes byte-identical clean pixels when the native draft has no remaining findings', async () => {
    const fixture = removalDraft();
    const { execution, atlas } = await retainedRemovalDraft(fixture, true);
    const { source, truth, mask, size } = fixture;
    const result = await repairLayerProgramDraft(fixture.program, execution, atlas, [{ alpha: mask, size }]);
    expect(result?.remaining).toBeNull();
    expect(result?.paid).toBeUndefined();
    const steps = buildLayerProgramOperationRaster(result!.execution).programSteps!;
    const kept = await renderNativeLayerProgramPublication(source, steps, new AbortController().signal, mask);
    expect(kept.after.data).toEqual(truth.data);
    const { roi, alpha, workingSource } = execution.retainedPatches[0]!;
    const expected = previewNativeRoi({ ...workingSource!, roi }, retainNativeRoi(size, fixture.roi, source.data, truth, mask), roi, alpha);
    expect(result?.execution.raster.data).toEqual(expected.data);
  });

  it('repairs a 768x640 working window once within 1.5 seconds and preserves protected bytes', async () => {
    const fixture = removalDraft({ width: 768, height: 640 });
    const { execution, atlas } = await retainedRemovalDraft(fixture, false);
    const { draft, truth, mask, size, source, program } = fixture;
    const spy = vi.spyOn(surgeryModule, 'repairSurgicalDamage');
    try {
      const start = performance.now();
      const result = await repairLayerProgramDraft(program, execution, atlas, [{ alpha: mask, size }]);
      const elapsedMs = performance.now() - start;
      expect(spy).toHaveBeenCalledOnce();
      expect(result?.execution.retainedPatches.at(-1)?.layerId).toBe('$surgical:mark');
      expect(outsideMaxDelta(draft, result!.execution.raster, mask)).toBe(0);
      expect(result!.execution.raster.data.every((byte, i) => byte === truth.data[i])).toBe(true);
      const steps = buildLayerProgramOperationRaster(result!.execution).programSteps!;
      const kept = await renderNativeLayerProgramPublication(source, steps, new AbortController().signal, mask);
      expect(outsideMaxDelta(draft, kept.after, mask)).toBe(0);
      expect(elapsedMs).toBeLessThan(1500);
    } finally {
      spy.mockRestore();
    }
  });

  it('returns null without tiling for a 1,048,577-pixel working window', async () => {
    const fixture = removalDraft({ width: 17, height: 61_681 });
    const { execution, atlas } = await retainedRemovalDraft(fixture, false);
    expect(fixture.size.width * fixture.size.height).toBe(1_048_577);
    const spy = vi.spyOn(surgeryModule, 'repairSurgicalDamage');
    try {
      await expect(repairLayerProgramDraft(fixture.program, execution, atlas, [])).resolves.toBeNull();
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });
});

describe('scoped repair comparison', () => {
  const resultFor = (winner: 'A' | 'B') => ({ winner, ranking: [winner, winner === 'A' ? 'B' : 'A'] as const,
    reason: 'Local comparison.', defectBox: null });
  it.each([
    { first: 'B', swapped: 'A', accepted: true },
    { first: 'A', swapped: 'A', accepted: false },
    { first: 'B', swapped: 'B', accepted: false },
    { first: 'B', swapped: null, accepted: false },
  ] as const)('accepts a repair only when both orders choose it (%o)', async ({ first, swapped, accepted }) => {
    const { source, draft, truth, mask } = removalDraft();
    const rank = vi.fn<CandidateRankerFn>().mockResolvedValueOnce(resultFor(first))
      .mockResolvedValueOnce(swapped && resultFor(swapped));
    const result = await surgicalCandidateWins(source, draft, truth, mask, 'mark', 'Remove the mark.', rank, new AbortController().signal);
    expect(result).toEqual({ accepted, calls: 2 });
    expect(rank.mock.calls.map(([comparison]) => comparison.pairwise)).toEqual([true, true]);
    expect(rank.mock.calls[0]![0].contactSheet.data).not.toEqual(rank.mock.calls[1]![0].contactSheet.data);
  });

  it('rejects a protected write and an identical candidate before any review call', async () => {
    const { source, draft, truth, mask, pixel } = removalDraft();
    const attack: Raster = { ...truth, data: truth.data.slice() };
    attack.data[pixel(39, 20) * 4] = 128;
    const rank = vi.fn<CandidateRankerFn>();
    for (const candidate of [attack, draft]) {
      const result = await surgicalCandidateWins(source, draft, candidate, mask, 'mark', 'Remove the mark.', rank, new AbortController().signal);
      expect(result).toEqual({ accepted: false, calls: 0 });
    }
    expect(rank).not.toHaveBeenCalled();
  });
});

describe('detector-scoped image service fallback', () => {
  it('keeps fractional-scale crop samples out of fenced native footprints', async () => {
    const size = { width: 12, height: 12 };
    const roi = { x: 0, y: 0, ...size };
    const working = { width: 7, height: 7 };
    const workingRoi = { x: 0, y: 0, ...working };
    const flat = ({ width, height }: Pick<Raster, 'width' | 'height'>): Raster => ({
      width, height, data: Uint8Array.from({ length: width * height * 4 }, (_, i) => i % 4 === 3 ? 255 : 130),
    });
    const source = flat(size);
    const draft = flat(size);
    const workingSource = flat(working);
    const scope = new Uint8Array(size.width * size.height).fill(255);
    const protectedPixel = 5 * size.width + 6;
    scope[protectedPixel] = 0;
    const defectSubMask = new Uint8Array(scope.length);
    for (const y of [3, 4]) for (const x of [3, 4]) {
      const p = y * size.width + x;
      defectSubMask[p] = 255;
      draft.data.set([90, 90, 90], p * 4);
    }
    const initial = retainNativeRoi(size, roi, source.data, draft, scope);
    const alpha = new Uint8Array(working.width * working.height).fill(255);
    const baseline = previewNativeRoi({ ...workingSource, roi: workingRoi }, initial, working, alpha);
    const execution: LayerProgramExecutionResult = {
      raster: baseline, outputDigest: await computeRasterDigest(baseline), steerEpoch: 0, target: 'preview',
      cacheHits: 0, cacheMisses: 1, reframeFromCache: false, reframeFrame: null, retainedAdjustments: [], aborted: false,
      traces: [{ section: 'pre', layerId: 'mark', kind: 'patch', parentDigest: '', layerHash: 'base', outputDigest: 'first',
        fromCache: false, roi: workingRoi, matteReliable: true, changedPixels: 4, outsideMatteMaxDelta: 0 }],
      retainedPatches: [{
        section: 'pre', layerId: 'mark', roi: workingRoi, sourceSize: working,
        patch: baseline, workingSource, alpha, band: new Uint8Array(alpha.length), detail: 'none', nativeRoi: initial,
      }],
    };
    const finding = { kind: 'broken-rail-or-silhouette' as const, defectSubMask, pixels: 4 };
    const paid = { roi, workingRoi, workingSource, sourceSize: size, checkpoint: draft, evidence: {
      finding, scope, markCore: new Uint8Array(scope.length),
      inspection: { reference: source, referenceMask: scope, observedReferenceMask: scope,
        findings: [finding], reached: scope.length, adversarialRejected: 1 },
    } };
    const dispatch = prepareSurgicalDispatch(paid, workingSource)!;
    expect(dispatch.native).toBe(true);
    const forbiddenSample = 3 * dispatch.crop.width + 3;
    expect(dispatch.alpha[forbiddenSample]).toBe(0);
    const generated = { ...dispatch.crop, data: dispatch.crop.data.slice() };
    generated.data.set([255, 12, 255], forbiddenSample * 4);
    const result = await stageSurgicalServiceResult({ execution, layerId: 'mark', remaining: null, paid }, dispatch, generated, []);
    expect(result).not.toBeNull();
    expect(result!.raster.data.subarray(forbiddenSample * 4, forbiddenSample * 4 + 4))
      .toEqual(baseline.data.subarray(forbiddenSample * 4, forbiddenSample * 4 + 4));
    const steps = buildLayerProgramOperationRaster(result!).programSteps!;
    const kept = await renderNativeLayerProgramPublication(source, steps, new AbortController().signal, scope);
    expect(kept.after.data).toEqual(source.data);
    expect(result!.retainedPatches.at(-1)!.nativeRoi!.writes[protectedPixel]).toBe(0);
  });

  // Acceptance is deterministic on the source witness and the hardware inventory; no ranker is asked (a rejecting one
  // is never consulted). Each guard mode also runs without a ranker, the CLI/batch path. Evidence that cannot carry an
  // inventory audit (no source or write mask) never reaches the paid call.
  const surgeryModes = ['accept', 'reject-position-bias', 'no-consent', 'no-allowance', 'no-preview-sharing', 'no-review-allowance', 'person', 'stop', 'no-inventory-evidence'] as const;
  it.each([
    ...surgeryModes.map(mode => [mode, true] as const),
    ...surgeryModes.filter(mode => mode !== 'reject-position-bias').map(mode => [mode, false] as const),
  ])(
    'keeps the renderer and image service bound to the detector fence (%s, ranker %s)', async (mode, ranked) => {
      const { source, truth, draft, atlas, program, size, mask, pixel } = removalDraft();
      const protectedPixel = pixel(39, 20);
      const translucentPixel = pixel(43, 19);
      for (let y = 17; y < 22; y++) for (let x = 30; x < 59; x++) {
        const p = pixel(x, y);
        truth.data.set([55, 57, 59, 255], p * 4);
        source.data.set(truth.data.subarray(p * 4, p * 4 + 4), p * 4);
      }
      draft.data.set(truth.data);
      for (let y = 16; y < 23; y++) for (let x = 40; x < 48; x++) {
        const p = pixel(x, y);
        draft.data.set([130, 130, 130, 255], p * 4);
      }
      for (const raster of [source, truth, draft]) raster.data[translucentPixel * 4 + 3] = 119;
      const repair = surgeryModule.repairSurgicalDamage;
      let detectorRuns = 0;
      let triggered = 0;
      let rejected = 0;
      const detector = vi.spyOn(surgeryModule, 'repairSurgicalDamage').mockImplementation(input => {
        // Exercise the real detector while simulating a local operator that cannot produce a proposal.
        const full = repair(input, { propose: () => null });
        const { source: _source, ...withoutSource } = full.paidRepair ?? {};
        const result = mode === 'no-inventory-evidence' && full.paidRepair
          ? { ...full, paidRepair: withoutSource as surgeryModule.PaidSurgicalRepairEvidence } : full;
        detectorRuns++;
        triggered += result.triggered;
        rejected += result.adversarialRejected;
        return result;
      });
      const abort = new AbortController();
      const people = new Uint8Array(mask.length);
      let rankCalls = 0;
      const rank = vi.fn<CandidateRankerFn>(async () => {
        const winner = ++rankCalls === 1 || mode === 'reject-position-bias' ? 'B' : 'A';
        return { winner, ranking: [winner, winner === 'A' ? 'B' : 'A'], reason: 'Relative pick.', defectBox: null };
      });
      type GenerativePort = NonNullable<NonNullable<Parameters<typeof runSourceWithContext>[4]>['runGenerative']>;
      const service = vi.fn<GenerativePort>(async request => {
        expect(request.cropOnly).toBe(true);
        expect(request.patchKind).toBe('surgical-repair');
        expect(request.refs).toEqual([]);
        const { rgbCrop, alpha } = request;
        expect(rgbCrop.width * rgbCrop.height).toBeLessThan(size.width * size.height);
        expect(alpha.some(Boolean)).toBe(true);
        for (const protectedIndex of [protectedPixel, translucentPixel]) {
          const x = protectedIndex % size.width - rgbCrop.roi.x;
          const y = Math.floor(protectedIndex / size.width) - rgbCrop.roi.y;
          expect(x).toBeGreaterThanOrEqual(0);
          expect(y).toBeGreaterThanOrEqual(0);
          expect(x).toBeLessThan(rgbCrop.width);
          expect(y).toBeLessThan(rgbCrop.height);
          expect(alpha[y * rgbCrop.width + x]).toBe(0);
        }
        const bytes = sliceDestinationRoi(truth, rgbCrop.roi);
        for (let p = 0; p < alpha.length; p++) {
          if (alpha[p]) continue;
          bytes[p * 4] = 255;
        }
        if (mode === 'stop') abort.abort();
        return { ...rgbCrop, data: bytes };
      });
      const arrivals: LayerProgramExecutionResult[] = [];
      const cache = createPaidPatchCache();
      const run = () => runLayerProgramFlow({
        programId: program.programId, sourceSha256: program.sourceSha256, goal: 'Remove the printed mark.',
        existingProgram: program, workingSource: source, atlas, pace: 'until-complete', sharePreviews: mode !== 'no-preview-sharing',
        imageServicesAllowed: mode !== 'no-consent', hasImageServiceCapacity: () => mode !== 'no-allowance',
        hasPaidComparisonCapacity: () => mode !== 'no-review-allowance',
        paidPatchCache: cache,
        checkPaidPatchPeople: async () => {
          if (mode === 'person') people[pixel(44, 18)] = 255;
          return true;
        },
        resolvePersonMask: () => people,
        steerEpoch: 0, signal: abort.signal, isSteerEpochCurrent: () => true, ...(ranked ? { rankLayerCandidates: rank } : {}),
        review: async () => ({ state: 'clean', doubts: [] }), propose: async () => null,
        scene: { working: size, native: size, backdrop: 'uncertain', subject: null, tilt: null, markRemoval: true,
          corners: [], parts: [], logoReference: false, upscale: false, generativeEditAvailable: true },
        writePermissionMask: { alpha: mask, size }, competitionConfig: { enabledKinds: { removal: false } },
        groundQuery: () => { throw new Error('The mark is already grounded.'); },
        runSource: (step, crop, alpha, ring) => {
          if ('generative' in step) {
            expect(arrivals).toHaveLength(1);
            expect(paidMarkSourceScope(step)?.alpha).toEqual(alpha);
            return runSourceWithContext(step, crop, alpha, ring, { runGenerative: service });
          }
          return { ...crop, data: sliceDestinationRoi(draft, crop.roi) };
        },
        onDraftArrived: ({ execution }) => { arrivals.push(execution); },
      });
      try {
        const result = await run();
        expect(detectorRuns).toBeGreaterThan(0);
        expect(triggered).toBeGreaterThan(0);
        const accepted = mode === 'accept' || mode === 'reject-position-bias';
        const sent = accepted || mode === 'stop';
        expect(service).toHaveBeenCalledTimes(Number(sent));
        expect(rank, 'the paid repair is accepted on its witnesses, without a ranker call').not.toHaveBeenCalled();
        expect(arrivals).toHaveLength(accepted ? 2 : 1);
        expect(result.status).toBe(mode === 'stop' ? 'aborted' : accepted ? 'completed' : 'cannot-meet');
        const first = arrivals[0]!;
        const last = arrivals.at(-1)!;
        if (!accepted) {
          expect(last).toBe(first);
          if (mode !== 'stop') {
            expect(result).toMatchObject({
              deliverBestDraft: true,
              verdict: { state: 'partial', doubts: expect.arrayContaining([expect.objectContaining({ note: COPY.unresolvedRemovalDefect })]) },
            });
          }
          return;
        }
        const attempt = result.program?.attempts.at(-1);
        expect(attempt).toMatchObject({ rung: surgeryModule.PAID_SURGICAL_REPAIR_RUNG, outcome: 'applied' });
        expect(attempt?.reason).toBeUndefined();
        const paid = last.retainedPatches.at(-1)!.nativeRoi!;
        const proof = detector.mock.results[0]?.value.paidRepair as surgeryModule.PaidSurgicalRepairEvidence;
        expect(proof.finding.kind).toBe('broken-rail-or-silhouette');
        const dispatched = service.mock.calls[0]![0];
        const allowed = dilateDamageMask(proof.finding.defectSubMask, paid.roi.width, paid.roi.height, 4);
        const steps = buildLayerProgramOperationRaster(last).programSteps!;
        const kept = await renderNativeLayerProgramPublication(source, steps, abort.signal, mask);
        expect(kept.after.data).toEqual(last.raster.data);
        expect(steps).toHaveLength(2);
        const afterData = kept.after.data;
        for (const p of [protectedPixel, translucentPixel]) {
          expect(afterData.subarray(p * 4, p * 4 + 4)).toEqual(first.raster.data.subarray(p * 4, p * 4 + 4));
        }
        let outside = 0;
        let changed = 0;
        for (let p = 0; p < paid.writes.length; p++) {
          changed += Number(Boolean(paid.writes[p]));
          outside += Number(Boolean(paid.writes[p] && !allowed[p]));
        }
        expect(changed).toBeGreaterThan(0);
        expect(outside).toBe(0);
        expect(dispatched.alpha.some(Boolean)).toBe(true);
        expect(cache.claimSurgicalAttempt(program.sourceSha256, 'mark')).toBe(false);
        console.info('runPaidSurgery', { reached: detectorRuns, triggered, adversarialRejected: rejected, changed, outside });
      } finally {
        detector.mockRestore();
      }
    },
  );

  it('reaches unforced paid repair on an occluded broken rail and repairs a corroborated D2 shadow via shared geometry', async () => {
    const size = { width: 64, height: 48 };
    const roi = { x: 0, y: 0, ...size };
    const pixel = (x: number, y: number) => y * size.width + x;
    const baseData = () => Uint8Array.from({ length: size.width * size.height * 4 }, (_, i) => i % 4 === 3 ? 255 : 150);
    const mask = new Uint8Array(size.width * size.height);
    const protectedPixel = pixel(30, 10);
    for (let y = 2; y < size.height - 2; y++) for (let x = 2; x < size.width - 2; x++) {
      if (pixel(x, y) !== protectedPixel) mask[pixel(x, y)] = 255;
    }

    // Part A: corroborated D2 knockout shadow inside markCore with observed rim outside markCore.
    const shadowSource = { ...size, data: baseData() };
    const shadowDraft = { ...size, data: baseData() };
    const shadowCore = new Uint8Array(mask.length);
    for (let y = 14; y <= 32; y++) for (let x = 20; x <= 22; x++) {
      shadowCore[pixel(x, y)] = 255;
      shadowSource.data.set([220, 36, 28, 255], pixel(x, y) * 4);
    }
    for (let y = 16; y <= 30; y++) for (let x = 26; x <= 33; x++) {
      shadowCore[pixel(x, y)] = 255;
      shadowSource.data.set([108, 108, 108, 255], pixel(x, y) * 4);
      shadowDraft.data.set([108, 108, 108, 255], pixel(x, y) * 4);
    }
    for (let y = 16; y <= 30; y++) for (let x = 17; x <= 19; x++) {
      shadowDraft.data.set([186, 186, 186, 255], pixel(x, y) * 4);
    }
    const shadowAtlas: PartAtlas = {
      workingSize: size, nativeSize: size,
      getMask: (_part, _grid, box = roi) => projectWriteScope(mask, size, size, box),
      getMarkCore: (_part, _grid, box = roi) => projectWriteScope(shadowCore, size, size, box),
      isReliable: () => true, listParts: () => ['mark'], listPicks: () => [],
    };
    const program: LayerProgram = { ...baseProgram, reframe: null, post: [], queries: [],
      intent: [{ id: 'remove-intent', say: 'Remove the printed mark.', layerId: 'mark' }],
      pre: [{ id: 'mark', kind: 'patch', where: { part: 'mark' }, source: { op: 'remove-mark', params: {} }, detail: 'none' }] };
    const shadowFlow = await runLayerProgramFlow({
      programId: 'shadow-overlap', sourceSha256: 'shadow-overlap', goal: 'Remove the printed mark.',
      existingProgram: program, workingSource: shadowSource, atlas: shadowAtlas, pace: 'until-complete',
      imageServicesAllowed: false, sharePreviews: false, steerEpoch: 0, signal: new AbortController().signal,
      isSteerEpochCurrent: () => true, review: async () => ({ state: 'clean', doubts: [] }), propose: async () => null,
      scene: { working: size, native: size, backdrop: 'uncertain', subject: null, tilt: null,
        corners: [], parts: [], logoReference: false, upscale: false },
      writePermissionMask: { alpha: mask, size }, competitionConfig: { enabledKinds: { removal: false } },
      groundQuery: () => { throw new Error('The mark is already grounded.'); },
      runSource: (_step, crop) => ({ ...crop, data: sliceDestinationRoi(shadowDraft, crop.roi) }),
    });
    expect(shadowFlow.status).toBe('completed');
    if (shadowFlow.status === 'completed') {
      expect(shadowFlow.execution.raster.data[pixel(29, 22) * 4]).toBe(150);
    }

    // Part B: unforced paid surgical dispatch on an occluded broken rail crossing markCore (no propose stub).
    const railTruth = { ...size, data: baseData() };
    for (let y = 20; y <= 24; y++) for (let x = 6; x < 58; x++) railTruth.data.set([28, 30, 32, 255], pixel(x, y) * 4);
    const railSource = { ...size, data: railTruth.data.slice() };
    const railDraft = { ...size, data: railTruth.data.slice() };
    const railCore = new Uint8Array(mask.length);
    for (let y = 14; y <= 30; y++) for (let x = 24; x <= 40; x++) {
      railCore[pixel(x, y)] = 255;
      railSource.data.set([210, 42, 34, 255], pixel(x, y) * 4);
    }
    for (let y = 20; y <= 24; y++) for (let x = 18; x <= 46; x++) railDraft.data.set([150, 150, 150, 255], pixel(x, y) * 4);
    const railAtlas: PartAtlas = {
      workingSize: size, nativeSize: size,
      getMask: (_part, _grid, box = roi) => projectWriteScope(mask, size, size, box),
      getMarkCore: (_part, _grid, box = roi) => projectWriteScope(railCore, size, size, box),
      isReliable: () => true, listParts: () => ['mark'], listPicks: () => [],
    };
    let rankCalls = 0;
    const rank = vi.fn<CandidateRankerFn>(async () => {
      const winner = ++rankCalls === 1 ? 'B' : 'A';
      return { winner, ranking: [winner, winner === 'A' ? 'B' : 'A'], reason: 'Relative pick.', defectBox: null };
    });
    type GenerativePort = NonNullable<NonNullable<Parameters<typeof runSourceWithContext>[4]>['runGenerative']>;
    let seenStageRaster: Raster | undefined;
    const service = vi.fn<GenerativePort>(async request => {
      // Surgical dispatch must send the post-local-removal checkpoint (mark strokes removed) instead of raw railSource.
      const sx = 26 - request.rgbCrop.roi.x;
      const sy = 16 - request.rgbCrop.roi.y;
      expect(sx).toBeGreaterThanOrEqual(0);
      expect(sy).toBeGreaterThanOrEqual(0);
      expect(sx).toBeLessThan(request.rgbCrop.width);
      expect(sy).toBeLessThan(request.rgbCrop.height);
      const cropOff = (sy * request.rgbCrop.width + sx) * 4;
      expect(Array.from(request.rgbCrop.data.subarray(cropOff, cropOff + 3))).toEqual([150, 150, 150]);
      expect(Array.from(railSource.data.subarray(pixel(26, 16) * 4, pixel(26, 16) * 4 + 3))).toEqual([210, 42, 34]);
      expect(seenStageRaster).toBeDefined();
      expect(Array.from(seenStageRaster!.data.subarray(pixel(26, 16) * 4, pixel(26, 16) * 4 + 3))).toEqual([150, 150, 150]);
      return { ...request.rgbCrop, data: sliceDestinationRoi(railTruth, request.rgbCrop.roi) };
    });
    const signal = new AbortController().signal;
    const railFlow = await runLayerProgramFlow({
      programId: 'rail-unforced', sourceSha256: 'rail-unforced', goal: 'Remove the printed mark.',
      existingProgram: program, workingSource: railSource, atlas: railAtlas, pace: 'until-complete',
      imageServicesAllowed: true, sharePreviews: true, steerEpoch: 0, signal, isSteerEpochCurrent: () => true,
      checkPaidPatchPeople: async () => true, rankLayerCandidates: rank,
      review: async () => ({ state: 'clean', doubts: [] }), propose: async () => null,
      scene: { working: size, native: size, backdrop: 'uncertain', subject: null, tilt: null, markRemoval: true,
        corners: [], parts: [], logoReference: false, upscale: false, generativeEditAvailable: true },
      writePermissionMask: { alpha: mask, size }, competitionConfig: { enabledKinds: { removal: false } },
      groundQuery: () => { throw new Error('The mark is already grounded.'); },
      runSource: (step, crop, alpha, ring, stage) => {
        if ('generative' in step) {
          seenStageRaster = stage?.raster;
          return runSourceWithContext(step, crop, alpha, ring, { runGenerative: service });
        }
        return { ...crop, data: sliceDestinationRoi(railDraft, crop.roi) };
      },
    });
    expect(railFlow.status).toBe('completed');
    expect(service).toHaveBeenCalledTimes(1);
    expect(rank, 'no ranker call: the paid repair is accepted on its witnesses').not.toHaveBeenCalled();
    if (railFlow.status === 'completed') {
      expect(railFlow.execution.raster.data[pixel(32, 22) * 4]).toBe(28);
      expect(railFlow.execution.raster.data[protectedPixel * 4]).toBe(150);
      const steps = buildLayerProgramOperationRaster(railFlow.execution).programSteps!;
      const kept = await renderNativeLayerProgramPublication(railSource, steps, signal, mask);
      expect(kept.after.data).toEqual(railFlow.execution.raster.data);
    }
  });

  it('scopes removal host fallback to witness-backed defect pixels and preserves adversarial neighbours at preview and native Keep', async () => {
    const workingSize = { width: 64, height: 48 };
    const nativeSize = { width: 128, height: 96 };
    const paint = (size: typeof workingSize, scale: number, withDefect: boolean, withMark: boolean) => {
      const data = new Uint8Array(size.width * size.height * 4);
      for (let y = 0; y < size.height; y++) for (let x = 0; x < size.width; x++) {
        const i = (y * size.width + x) * 4;
        data.set([150, 150, 150, 255], i);
        // Same-colour touching neighbour stripe immediately right of markCore.
        if (x >= 26 * scale && x < 29 * scale && y >= 14 * scale && y < 28 * scale) data.set([210, 42, 34, 255], i);
        if (withMark && x >= 18 * scale && x < 26 * scale && y >= 14 * scale && y < 28 * scale) data.set([210, 42, 34, 255], i);
        // Subtle 3-level step below detectDamage noise floor (4) so local surgery does not flag it.
        if (withDefect && x >= 36 * scale && x < 44 * scale && y >= 16 * scale && y < 24 * scale) data.set([153, 153, 153, 255], i);
      }
      return { ...size, data };
    };
    const workingSource = paint(workingSize, 1, false, true);
    const nativeSource = paint(nativeSize, 2, false, true);
    const nativeDraft = paint(nativeSize, 2, true, false);
    const makeMask = (size: typeof workingSize, scale: number) => {
      const m = new Uint8Array(size.width * size.height);
      for (let y = 4 * scale; y < size.height - 4 * scale; y++) for (let x = 4 * scale; x < size.width - 4 * scale; x++) {
        const touchingNeighbour = x >= 26 * scale && x < 29 * scale && y >= 14 * scale && y < 28 * scale;
        if (!touchingNeighbour) m[y * size.width + x] = 255;
      }
      return m;
    };
    const workingMask = makeMask(workingSize, 1);
    const nativeMask = makeMask(nativeSize, 2);
    const makeCore = (size: typeof workingSize, scale: number) => {
      const m = new Uint8Array(size.width * size.height);
      for (let y = 14 * scale; y < 28 * scale; y++) for (let x = 18 * scale; x < 26 * scale; x++) m[y * size.width + x] = 255;
      return m;
    };
    const workingCore = makeCore(workingSize, 1);
    const nativeCore = makeCore(nativeSize, 2);
    const nativeAtlas: PartAtlas = {
      workingSize, nativeSize,
      getMask: (_ref, grid, box) => {
        const size = grid === 'working' ? workingSize : nativeSize;
        const mask = grid === 'working' ? workingMask : nativeMask;
        return box ? projectWriteScope(mask, size, size, box) : mask;
      },
      getMarkCore: (_ref, grid, box) => {
        const size = grid === 'working' ? workingSize : nativeSize;
        const core = grid === 'working' ? workingCore : nativeCore;
        return projectWriteScope(core, size, size, box ?? { x: 0, y: 0, ...size });
      },
      isReliable: () => true, listParts: () => ['mark'], listPicks: () => [],
    };
    const program: LayerProgram = {
      ...baseProgram, reframe: null, post: [], queries: [],
      intent: [{ id: 'remove-intent', say: 'Remove the printed mark.', layerId: 'mark' }],
      pre: [{ id: 'mark', kind: 'patch', where: { part: 'mark' }, source: { op: 'remove-mark', params: {} }, detail: 'none' }],
    };
    const signal = new AbortController().signal;
    const workingRoi = { x: 0, y: 0, ...workingSize };
    const nativeRoiRect = { x: 0, y: 0, ...nativeSize };
    const initial = retainNativeRoi(nativeSize, nativeRoiRect, nativeSource.data, nativeDraft, nativeMask);
    const baseline = previewNativeRoi({ ...workingSource, roi: workingRoi }, initial, workingSize, workingMask);
    const execution: LayerProgramExecutionResult = {
      raster: baseline, outputDigest: await computeRasterDigest(baseline), steerEpoch: 0, target: 'preview',
      cacheHits: 0, cacheMisses: 1, reframeFromCache: false, reframeFrame: null, retainedAdjustments: [], aborted: false,
      traces: [{ section: 'pre', layerId: 'mark', kind: 'patch', parentDigest: '', layerHash: 'base', outputDigest: 'first',
        fromCache: false, roi: workingRoi, matteReliable: true, changedPixels: 1, outsideMatteMaxDelta: 0 }],
      retainedPatches: [{
        section: 'pre', layerId: 'mark', roi: workingRoi, sourceSize: workingSize, patch: baseline, workingSource,
        alpha: workingMask, band: new Uint8Array(workingMask.length), detail: 'none', nativeRoi: initial, nativeWriteLimit: () => nativeMask,
      }],
    };
    expect(await repairLayerProgramDraft(program, execution, nativeAtlas, [{ alpha: nativeMask, size: nativeSize }])).toBeNull();

    const findingBox = { left: 5000, top: 2500, right: 7500, bottom: 5834 };
    const doubt: Doubt = {
      layerId: 'mark', primitive: 'surface', about: 'what', from: 'review', gating: true,
      box: findingBox, note: 'Subtle tone step remains.',
    };

    const noBox = await repairRemovalFallbackDraft({
      program, execution, layerId: 'mark', attemptId: 'att-0', fallbackSource: { inpaint: 'donor' },
      doubt: { ...doubt, box: null }, atlas: nativeAtlas, permission: [{ alpha: nativeMask, size: nativeSize }],
      runSource: () => { throw new Error('Should not run without a box.'); }, signal,
    });
    // An unboxed finding has nothing to scope to: 'not-applicable' lets the flow run the plain, reviewed host step
    // instead of recording a failed source and closing the layer's planner repair turn ('rejected' did both).
    expect(noBox).toEqual({ outcome: 'not-applicable' });

    const harmful = await repairRemovalFallbackDraft({
      program, execution, layerId: 'mark', attemptId: 'att-1', fallbackSource: { inpaint: 'donor' },
      doubt, atlas: nativeAtlas, permission: [{ alpha: nativeMask, size: nativeSize }],
      runSource: (_src, crop, alpha) => {
        const data = crop.data.slice();
        for (let p = 0; p < alpha.length; p++) if (alpha[p]) data.set([195, 195, 195], p * 4);
        return { ...crop, data };
      },
      signal,
    });
    expect(harmful.outcome).toBe('rejected');

    const seenAlphaCounts: number[] = [];
    const improved = await repairRemovalFallbackDraft({
      program, execution, layerId: 'mark', attemptId: 'att-2', fallbackSource: { inpaint: 'donor' },
      doubt, atlas: nativeAtlas, permission: [{ alpha: nativeMask, size: nativeSize }],
      runSource: (_src, crop, alpha) => {
        seenAlphaCounts.push(alpha.reduce((n, v) => n + Number(v > 0), 0));
        const data = crop.data.slice();
        for (let p = 0; p < alpha.length; p++) if (alpha[p]) data.set([150, 150, 150], p * 4);
        return { ...crop, data };
      },
      signal,
    });
    expect(improved.outcome).toBe('applied');
    expect(seenAlphaCounts).toEqual([16 * 16]);
    if (improved.outcome === 'applied') {
      const steps = buildLayerProgramOperationRaster(improved.execution).programSteps!;
      const kept = await renderNativeLayerProgramPublication(nativeSource, steps, signal, nativeMask);
      expect(kept.after.data[(40 * nativeSize.width + 80) * 4]).toBe(150);
      expect(improved.execution.raster.data[(20 * workingSize.width + 27) * 4]).toBe(210);
      expect(kept.after.data[(40 * nativeSize.width + 54) * 4]).toBe(210);
      expect(kept.after.data[(10 * nativeSize.width + 10) * 4]).toBe(150);
    }

    const ungrounded = await repairRemovalFallbackDraft({
      program, execution, layerId: 'mark', attemptId: 'att-3', fallbackSource: { inpaint: 'donor' },
      doubt, atlas: { ...nativeAtlas, getMarkCore: undefined }, permission: [{ alpha: nativeMask, size: nativeSize }],
      runSource: () => { throw new Error('Should not run on not-applicable.'); }, signal,
    });
    expect(ungrounded.outcome).toBe('not-applicable');
  });
});

describe('removal repair sweep covers every removal layer', () => {
  it('repairs a removal that is followed by a tone adjustment', async () => {
    const fixture = removalDraft();
    const { execution, atlas } = await retainedRemovalDraft(fixture, false);
    const withTone: LayerProgram = { ...fixture.program,
      pre: [...fixture.program.pre, { id: 'tone', kind: 'adjust', where: { pick: 1 },
        node: { type: 'exposure', params: { exposure: 0.2 }, opacity: 1 } }] };
    const result = await repairLayerProgramDraft(withTone, execution, atlas, [{ alpha: fixture.mask, size: fixture.size }]);
    expect(result?.layerId).toBe('mark');
    expect(result?.execution.retainedPatches.length).toBe(execution.retainedPatches.length + 1);
  });

  it('leaves a program whose reframe moved the grid untouched', async () => {
    const fixture = removalDraft();
    const { execution, atlas } = await retainedRemovalDraft(fixture, false);
    const reframed: LayerProgram = { ...fixture.program, reframe: baseProgram.reframe };
    await expect(repairLayerProgramDraft(reframed, execution, atlas, [{ alpha: fixture.mask, size: fixture.size }])).resolves.toBeNull();
  });
});

describe('measured mark residue after a removal', () => {
  function residueDraft(leftover: boolean) {
    const fixture = removalDraft();
    const { size, pixel, source, draft, core } = fixture;
    // Replace the base fixture's one-pixel mark with a word-sized one.
    for (let p = 0; p < core.length; p++) if (core[p]) source.data.set([130, 130, 130, 255], p * 4);
    core.fill(0);
    for (let y = 16; y < 28; y++) for (let x = 20; x < 40; x++) {
      core[pixel(x, y)] = 255;
      source.data.set([214, 32, 36, 255], pixel(x, y) * 4);
      // The fill cleaned the left of the word; the right fragment was never written.
      draft.data.set(leftover && x >= 32 ? [214, 32, 36, 255] : [130, 130, 130, 255], pixel(x, y) * 4);
    }
    for (let y = 18; y < 25; y++) for (let x = 38; x < 45; x++) {
      if (!core[pixel(x, y)] && fixture.mask[pixel(x, y)]) draft.data.set([130, 130, 130, 255], pixel(x, y) * 4);
    }
    return { ...fixture, size };
  }
  const redPixels = (raster: Raster) => {
    let n = 0;
    for (let o = 0; o < raster.data.length; o += 4) if (raster.data[o]! - Math.max(raster.data[o + 1]!, raster.data[o + 2]!) > 50) n++;
    return n;
  };

  it('fills leftover ink once on the working grid and keeps bytes outside the write scope', async () => {
    const fixture = residueDraft(true);
    const { execution, atlas } = await retainedRemovalDraft(fixture, false);
    expect(redPixels(execution.raster)).toBe(8 * 12);
    const result = await repairLayerProgramDraft(fixture.program, execution, atlas, [{ alpha: fixture.mask, size: fixture.size }]);
    // The protected pixel at (39, 20) is outside the write scope: it is neither counted nor written.
    expect(result?.markResidue).toEqual({ before: 8 * 12 - 1, after: 0 });
    expect(result?.remaining).toBeNull();
    expect(redPixels(result!.execution.raster)).toBe(1);
    expect(outsideMaxDelta(execution.raster, result!.execution.raster, fixture.mask)).toBe(0);
  });

  it('stays silent when the fill left no ink', async () => {
    const fixture = residueDraft(false);
    const { execution, atlas } = await retainedRemovalDraft(fixture, false);
    const result = await repairLayerProgramDraft(fixture.program, execution, atlas, [{ alpha: fixture.mask, size: fixture.size }]);
    expect(result?.markResidue).toBeUndefined();
  });
});

describe('flat touch-up over a removal (watch)', () => {
  it('allows a match-ring touch-up only when its share of the written alpha is known and small', () => {
    const layer = { id: 'l-cable', kind: 'patch', where: { part: 'cable' }, source: { inpaint: 'lama' }, detail: 'none' } as const;
    const program = { intent: [{ id: 'i', layerId: 'l-cable', say: 'Remove the cable.' }], queries: [], reframe: null, attempts: [], steerEpoch: 0,
      pre: [layer], post: [] } as unknown as LayerProgram;
    const box = { left: 4000, top: 4000, right: 6000, bottom: 6000 };
    const doubt: Doubt = { layerId: 'l-cable', primitive: 'seam', about: 'what', box, from: 'review', gating: true, note: 'Flat seam.' };
    const unavailableSources = new Set(['source:inpaint:donor', 'source:inpaint:lama']);
    expect(nextRepairWithContext(program, doubt, { unavailableSources })).toMatchObject({ rung: 'host:touch-up-over', patch: { source: { fill: 'match-ring' } } });
    expect(nextRepairWithContext(program, doubt, { unavailableSources, removalCoverage: () => 0.2 })).toMatchObject({ action: 'touch-up-over' });
    expect(nextRepairWithContext(program, doubt, { unavailableSources, removalCoverage: () => 0.8 })).not.toMatchObject({ action: 'touch-up-over' });
    // Unknown coverage (no retained patch) fails closed.
    expect(nextRepairWithContext(program, doubt, { unavailableSources, removalCoverage: () => null })).not.toMatchObject({ action: 'touch-up-over' });
  });
});

describe('removal residue is not painted flat (watch, editor)', () => {
  const layer = { id: 'l-cable', kind: 'patch', where: { part: 'cable' }, source: { inpaint: 'lama' }, detail: 'none' } as const;
  const program = { intent: [{ id: 'i', layerId: 'l-cable', say: 'Remove the cable.' }], queries: [], reframe: null, attempts: [], steerEpoch: 0,
    pre: [layer], post: [] } as unknown as LayerProgram;
  const box = { left: 4000, top: 4000, right: 6000, bottom: 6000 };
  const unavailableSources = new Set(['source:inpaint:donor', 'source:inpaint:lama']);

  it('escalates an unremoved fragment (edit-effect) instead of stamping a match-ring square, while a small seam still gets one', () => {
    const plug: Doubt = { layerId: 'l-cable', primitive: 'edit-effect', about: 'what', box, from: 'review', gating: true, repairable: true,
      note: 'The USB-A plug was not removed.' };
    const step = nextRepairWithContext(program, plug, { unavailableSources, removalCoverage: () => 0.2 });
    expect(step).not.toMatchObject({ action: 'touch-up-over' });
    expect(JSON.stringify(step)).not.toContain('match-ring');
    const seam: Doubt = { ...plug, primitive: 'seam', note: 'Flat seam.' };
    expect(nextRepairWithContext(program, seam, { unavailableSources, removalCoverage: () => 0.2 }))
      .toMatchObject({ action: 'touch-up-over', patch: { source: { fill: 'match-ring' } } });
  });

  it('drops the replaced layer\'s over touch-ups when a generative source replaces it, and keeps them for a local replacement', () => {
    const touchUp = { id: 'l-cable_over_1', kind: 'patch', where: { part: 'l-cable_touchup_1' }, over: 'l-cable', source: { fill: 'match-ring' }, detail: 'none' } as const;
    const nested = { ...touchUp, id: 'l-cable_over_1_over_2', over: 'l-cable_over_1' } as const;
    const sibling = { id: 'l-tone', kind: 'adjust', where: { pick: 1 }, node: { type: 'exposure', params: { exposure: 0.2 }, opacity: 1 } } as const;
    const withTouchUp = { ...program, pre: [layer, touchUp, nested, sibling], intent: [...program.intent,
      { id: 'intent-l-cable_over_1', layerId: 'l-cable_over_1', say: 'Plug remains.' },
      { id: 'intent-nested', layerId: 'l-cable_over_1_over_2', say: 'Edge remains.' },
      { id: 'i-tone', layerId: 'l-tone', say: 'Brighten.' }] } as unknown as LayerProgram;
    const attempt = { attemptId: 'paid', layerId: 'l-cable', rung: 'source:generative', sourceKind: 'source:generative', outcome: 'applied' } as const;
    const paid = spliceLayerProgramRepair(withTouchUp, 'l-cable',
      [{ ...layer, source: { generative: { kind: 'remove', prompt: 'Remove the plug.', refs: [] } } }], [], null, attempt);
    expect(paid.pre.map(item => item.id)).toEqual(['l-cable', 'l-tone']);
    expect(paid.intent.map(item => item.layerId)).toEqual(['l-cable', 'l-tone']);
    const local = spliceLayerProgramRepair(withTouchUp, 'l-cable', [{ ...layer, source: { inpaint: 'donor' } }], [], null,
      { ...attempt, rung: 'model:repair-layer', sourceKind: 'source:inpaint:donor' });
    expect(local.pre.map(item => item.id)).toEqual(['l-cable', 'l-cable_over_1', 'l-cable_over_1_over_2', 'l-tone']);
  });
});

describe('whole-target finding after the first-pass competition (sneaker)', () => {
  const layer = { id: 'l-sticker', kind: 'patch', where: { part: 'sticker' }, source: { inpaint: 'donor' }, detail: 'none' } as const;
  const program = { intent: [{ id: 'i', layerId: 'l-sticker', say: 'Remove the sticker.' }], queries: [], reframe: null, attempts: [],
    steerEpoch: 0, pre: [layer], post: [] } as unknown as LayerProgram;
  const box = { left: 2000, top: 2000, right: 8000, bottom: 8000 };
  const ghost: Doubt = { layerId: 'l-sticker', primitive: 'edit-effect', about: 'what', box, from: 'review', gating: true,
    repairable: true, note: 'A faint ring of the sticker remains.' };
  const runnerUp = (sourceKind: 'inpaint:lama' | 'op:remove-mark') => ({
    candidateId: `l-sticker:${sourceKind}`, label: 'B' as const, detail: 'none' as const, sourceKind, rationale: 'runner-up',
    measuredScore: 0.8, source: sourceKind === 'inpaint:lama' ? { inpaint: 'lama' as const }
      : { op: 'remove-mark' as const, params: {} },
  });
  const competed = { 'l-sticker': [runnerUp('op:remove-mark'), runnerUp('inpaint:lama')] };
  const whole: NextRepairContext = { competitionAlternatives: competed, removalCoverage: () => 0.7 };

  it('goes to the one regional call instead of a donor touch-up over the donor draft', () => {
    expect(nextRepairWithContext(program, ghost, whole)).toMatchObject({ kind: 'model-prompt', mode: 'generative-source' });
  });

  it.each<[string, NextRepairContext, Doubt]>([
    ['a corner finding', { ...whole, removalCoverage: () => 0.15 }, ghost],
    ['unknown coverage', { ...whole, removalCoverage: () => null }, ghost],
    ['no image services', { ...whole, imageServicesAllowed: false }, ghost],
    ['no first-pass competition', { removalCoverage: () => 0.7 }, ghost],
    ['LaMa never competed', { ...whole, competitionAlternatives: { 'l-sticker': [runnerUp('op:remove-mark')] } }, ghost],
  ])('keeps the local touch-up for %s', (_name, context, doubt) => {
    expect(nextRepairWithContext(program, doubt, context))
      .toMatchObject({ action: 'touch-up-over', rung: 'host:touch-up-over', patch: { source: { inpaint: 'donor' } } });
  });

  it('counts a refused LaMa as competed and keeps the paid step closed for protected detail, measured and unrepairable findings', () => {
    const refused: NextRepairContext = { ...whole, competitionAlternatives: { 'l-sticker': [runnerUp('op:remove-mark')] },
      unavailableSources: new Set(['source:inpaint:lama']) };
    expect(nextRepairWithContext(program, ghost, refused)).toMatchObject({ mode: 'generative-source' });
    expect(nextRepairWithContext(program, { ...ghost, primitive: 'protected-detail' }, whole)).not.toMatchObject({ mode: 'generative-source' });
    expect(nextRepairWithContext(program, { ...ghost, from: 'measured' }, whole)).not.toMatchObject({ mode: 'generative-source' });
    const { repairable: _repairable, ...unrepairable } = ghost;
    expect(nextRepairWithContext(program, unrepairable, whole)).not.toMatchObject({ mode: 'generative-source' });
  });

  it('leaves a recolour layer on its own ladder', () => {
    const recolor = { ...layer, source: { op: 'recolor-surface', params: { color: '#203040' } } } as const;
    const recolorProgram = { ...program, pre: [recolor] } as unknown as LayerProgram;
    expect(nextRepairWithContext(recolorProgram, ghost, whole)).not.toMatchObject({ mode: 'generative-source' });
  });
});

describe('flat match-ring competition alternative over a textured surround (w14-mug)', () => {
  const removalProgram: LayerProgram = {
    programId: 'prog-flat-alt', sourceSha256: 'd'.repeat(64), steerEpoch: 0,
    intent: [{ id: 'i-crumb', say: 'Remove the crumb from the table.', layerId: 'crumb' }],
    queries: [], reframe: null, post: [], attempts: [],
    pre: [{ id: 'crumb', kind: 'patch', where: { part: 'crumb' }, source: { inpaint: 'donor' }, detail: 'none' }],
  };
  const flat: CompetitionAlternative = { candidateId: 'crumb:flat', label: 'B', source: { fill: 'match-ring' }, detail: 'none',
    sourceKind: 'fill:match-ring', rationale: 'Flat ring colour.', measuredScore: 0.8 };
  const lama: CompetitionAlternative = { candidateId: 'crumb:lama', label: 'C', source: { inpaint: 'lama' }, detail: 'none',
    sourceKind: 'inpaint:lama', rationale: 'LaMa.', measuredScore: 0.7 };
  // A whole-layer surface finding: no localized touch-up, so the competition runner-up is the next free rung.
  const doubt: Doubt = { layerId: 'crumb', primitive: 'surface', about: 'what', box: null, from: 'review', gating: true,
    note: 'The table grain looks smeared where the crumb was.' };
  const step = (surroundTexture: NextRepairContext['surroundTexture'], alternatives = [flat, lama]) => {
    const calls: string[] = [];
    const next = nextRepairWithContext(removalProgram, doubt, {
      competitionAlternatives: { crumb: alternatives }, imageServicesAllowed: false,
      ...(surroundTexture ? { surroundTexture: layerId => { calls.push(layerId); return surroundTexture(layerId); } } : {}),
    });
    return { next, calls };
  };

  it('skips the flat runner-up over wood grain and takes the next textured one', () => {
    const { next, calls } = step(() => 4.4);
    expect(calls).toEqual(['crumb']);
    expect(next).toMatchObject({ kind: 'host-step', rung: `${COMPETITION_ALT_RUNG_PREFIX}crumb:lama` });
  });

  it('offers no flat alternative at all over wood grain when it is the only runner-up', () => {
    const { next } = step(() => 4.4, [flat]);
    expect(next.kind === 'host-step' && next.rung.startsWith(COMPETITION_ALT_RUNG_PREFIX)).toBe(false);
  });

  it('keeps the flat runner-up on a plain backdrop, when unmeasured, and when no measure is wired (output as before)', () => {
    for (const texture of [() => 0.9, () => null, undefined]) {
      expect(step(texture).next).toMatchObject({ kind: 'host-step', rung: `${COMPETITION_ALT_RUNG_PREFIX}crumb:flat` });
    }
  });
});
