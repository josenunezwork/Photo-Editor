import { describe, expect, it } from 'vitest';
import type { Doubt, LayerProgram } from './layerProgramTypes';
import {
  applyHostRepairStep,
  applyLayerProgramDiff,
  describeConcreteFixForDoubt,
  isLocalizedDoubtBox,
  nextRepair,
  partitionProgramAroundLayer,
  recordLayerProgramAttempt,
  spliceLayerProgramRepair,
  tryParametricFollowupDiff,
} from './layerProgramRepair';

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

  it('prefers localized touch-up-over before any redo on recolor/composite near-misses and attaches concrete look fixes', () => {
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

    // If the first touch-up Source is refused, a fallback local touch-up runs before redoing the whole base layer.
    const afterRefusedTouchUp = recordLayerProgramAttempt(recolorProg, {
      attemptId: 'att-ref',
      layerId: 'l-rec',
      rung: 'host:touch-up-over',
      sourceKind: 'source:op:recolor-surface',
      outcome: 'refused',
    });
    const fallbackStep = nextRepair(afterRefusedTouchUp, localBevelDoubt);
    expect(fallbackStep.kind).toBe('host-step');
    if (fallbackStep.kind === 'host-step') {
      expect(fallbackStep.action).toBe('touch-up-over');
      expect(fallbackStep.rung).toBe('host:touch-up-over:fallback');
      expect((fallbackStep.patch as { source?: unknown }).source).toEqual({ fill: 'match-ring' });
    }
  });
});
