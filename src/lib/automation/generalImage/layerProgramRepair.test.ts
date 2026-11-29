import { partitionProgramAroundLayer } from './layerProgramContract';
import { describe, expect, it } from 'vitest';
import type { Doubt, LayerProgram, PartAtlas } from './layerProgramTypes';
import { parseLayerProgram } from './layerProgramContract';
import {
  COMPETITION_ALT_RUNG_PREFIX,
  applyHostRepairStep,
  applyLayerProgramDiff,
  classifyRepairRung,
  describeConcreteFixForDoubt,
  isLocalizedDoubtBox,
  nextRepair,
  nextRepairWithContext,
  recordLayerProgramAttempt,
  removalCollarHasMarkColour,
  resolveRepairActionForDoubt,
  spliceLayerProgramRepair,
  tryParametricFollowupDiff,
  triedRungsForLayer,
  type CompetitionAlternative,
} from './layerProgramRepair';
import { REVIEW_PRIMITIVES } from './reviewContract';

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
  const mark = { id: 'tag', kind: 'patch', where: { part: 'sticker' }, source: { inpaint: 'donor' }, detail: 'none' } as const;
  const removal = { ...baseProgram, pre: [mark], reframe: null };
  const collateral: Doubt = {
    layerId: mark.id, primitive: 'protected-detail', about: 'where', from: 'review', gating: true,
    box: { left: 4500, top: 4400, right: 5500, bottom: 5300 }, note: 'The lock edge is damaged.',
  };

  it('still protects the collar when the damage has no mark colour', () => {
    const size = { width: 12, height: 12 };
    const markPixel = 5 * size.width + 5;
    const collarPixel = markPixel + 1;
    const alpha = new Uint8Array(size.width * size.height);
    alpha[markPixel] = 255;
    const atlas: PartAtlas = {
      workingSize: size, nativeSize: size, getMask: () => alpha, getMarkCore: () => alpha,
      isReliable: () => true, listPicks: () => [], listParts: () => ['sticker'],
    };
    const data = new Uint8Array(alpha.length * 4).fill(255);
    data.set([41, 156, 80, 255], markPixel * 4);
    const source = { ...size, data };
    const damaged = { ...size, data: data.slice() };
    damaged.data.set([120, 120, 120, 255], collarPixel * 4);
    const open = { ...collateral, box: null };
    const hasMark = () => removalCollarHasMarkColour(mark, null, source, damaged, atlas);
    expect(hasMark()).toBe(false);
    expect(nextRepairWithContext(removal, open, { collarHasMarkColour: hasMark }))
      .toMatchObject({ rung: 'host:adjust-matte:protect-ring', patch: { protect: { ring: mark.where, px: 2 } } });
    data.set([44, 152, 79, 255], collarPixel * 4);
    expect(hasMark()).toBe(false);
    damaged.data.set(data.subarray(collarPixel * 4, collarPixel * 4 + 4), collarPixel * 4);
    expect(hasMark()).toBe(true);
  });

  it('does not protect measured ink and clears a previous synthetic moat when expanding the removal', () => {
    const context = { collarHasMarkColour: () => true };
    expect(nextRepairWithContext(removal, collateral, context))
      .not.toMatchObject({ rung: 'host:adjust-matte:protect-ring' });
    const initial = nextRepairWithContext(removal, collateral, { collarHasMarkColour: () => false });
    if (initial.kind !== 'host-step') throw new Error('Expected synthetic collar protection.');
    const protectedProgram = applyHostRepairStep(removal, initial, collateral, 'protect');
    const residue: Doubt = { ...collateral, primitive: 'seam', note: 'The coloured corner remains.' };
    const expand = nextRepairWithContext(protectedProgram, residue, context);
    expect(expand).toMatchObject({ rung: 'host:adjust-matte:ring-expand' });
    if (expand.kind !== 'host-step') throw new Error('Expected a matte repair.');
    const expanded = applyHostRepairStep(protectedProgram, expand, residue, 'expand');
    expect(expanded.pre[0]?.protect).toBeUndefined();
    expect(expanded.pre[0]?.where).toEqual({ union: [mark.where, { ring: mark.where, px: 4 }] });

    const explicit = { ...removal, pre: [{ ...mark, protect: { pick: 1 } }] };
    const explicitExpand = nextRepairWithContext(explicit, residue, context);
    if (explicitExpand.kind !== 'host-step') throw new Error('Expected expansion around explicit protection.');
    expect(applyHostRepairStep(explicit, explicitExpand, residue, 'expand').pre[0]?.protect).toEqual({ pick: 1 });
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
    expect(nextRepairWithContext(original, doubt, { imageServicesAllowed: true })).toMatchObject({ rung: 'model:generative-source' });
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
    expect(altAction.suggestedFix.label).toContain('competing');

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
