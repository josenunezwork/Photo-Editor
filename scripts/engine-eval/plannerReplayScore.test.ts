import { describe, expect, it } from 'vitest';
import type { GeneralImageLayerProgramContext, LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import {
  countKinds, exactSignTest, median, referenceAgreement, replySignature, scoreAttempt, selfAgreement,
} from './plannerReplayScore';

// Hand-built replies only; no saved reply text.
const removal = (noun: string, source: Record<string, unknown> = { inpaint: 'lama' }) => ({
  kind: 'layer-program-plan',
  intent: [{ id: 'i1', say: 'Remove it.', layerId: 'l-remove' }],
  queries: [{ id: 'q-mark', query: { kind: 'find', noun, count: 'one' } }],
  pre: [{ id: 'l-remove', kind: 'patch', where: { part: 'q-mark' }, source, detail: 'none' }],
  reframe: null,
  post: [],
  summary: 'Remove it.',
});
const tone = {
  kind: 'layer-program-plan',
  intent: [{ id: 'i1', say: 'Brighten.', layerId: 'l-tone' }],
  queries: [],
  pre: [{ id: 'l-tone', kind: 'adjust', where: { part: 'whole-photo' }, node: { type: 'exposure', params: { exposure: 0.3 } } }],
  reframe: null,
  post: [],
  summary: 'Brighten.',
};

const scene: LayerProgramWireScene = {
  native: { width: 400, height: 300 }, working: { width: 400, height: 300 }, backdrop: 'uncertain', subject: null, tilt: null,
  corners: [], logoReference: false, upscale: false, markRemoval: true, localSkills: 'qualified', localSkillSegmentation: true,
  semanticSegmentation: true, inpaintDonorAvailable: true, inpaintLamaAvailable: true, generativeEditAvailable: true,
  parts: [{ pick: 1, id: 'whole-photo', kind: 'backdrop', label: 'Whole photo', box: { left: 0, top: 0, right: 10_000, bottom: 10_000 }, reliable: true }],
};
const context: GeneralImageLayerProgramContext = { mode: 'plan', scene, refusedRungs: [] };

describe('replySignature', () => {
  it('reads op, source and query kinds and lower-cased nouns, per layer and in total', () => {
    const signature = replySignature(removal('  Fuel Can '))!;
    expect(signature).toMatchObject({
      kind: 'layer-program-plan', layerCount: 1, opKinds: ['patch:inpaint'], sourceKinds: ['inpaint'],
      queryKinds: ['find'], queryNouns: ['fuel can'],
    });
    expect(signature.layers).toEqual([{ section: 'pre', opKind: 'patch:inpaint', sourceKind: 'inpaint', queryKinds: ['find'], queryNouns: ['fuel can'] }]);
    expect(replySignature(tone)!.layers[0]).toMatchObject({ opKind: 'adjust:exposure', sourceKind: null, queryKinds: ['part:whole-photo'] });
    expect(replySignature(removal('x', { op: 'remove-mark', params: {} }))!.opKinds).toEqual(['patch:op:remove-mark']);
  });

  it('scores a saved program (no kind) like a plan, and a question as one reply kind', () => {
    const { kind: _kind, intent: _intent, summary: _summary, ...program } = removal('can');
    expect(replySignature({ programId: 'p', ...program })!.opKinds).toEqual(['patch:inpaint']);
    expect(replySignature({ kind: 'question', question: 'Which?', options: [] })!.opKinds).toEqual(['reply:question']);
    expect(replySignature('not a reply')).toBeNull();
  });

  it('is deterministic: the same reply in any key order gives the same signature', () => {
    const reordered = JSON.parse(JSON.stringify({ post: [], pre: removal('can').pre, queries: removal('can').queries, kind: 'layer-program-plan' })) as unknown;
    expect(replySignature(reordered)!.opKinds).toEqual(replySignature(removal('can'))!.opKinds);
    expect(replySignature(reordered)!.queryNouns).toEqual(replySignature(removal('can'))!.queryNouns);
  });
});

describe('scoreAttempt', () => {
  it('admits a valid plan in the turn context and refuses one the contract refuses', () => {
    const ok = scoreAttempt({ reply: removal('can'), error: null, context, imageServicesAllowed: true });
    expect(ok.outcome).toBe('admitted');
    expect(ok.schemaValid).toBe(true);
    const bad = scoreAttempt({
      reply: { ...tone, pre: [{ ...tone.pre[0], node: { type: 'not-an-op', params: {} } }] }, error: null, context, imageServicesAllowed: true,
    });
    expect(bad.outcome).toBe('contract-refused');
    expect(bad.schemaValid).toBe(false);
  });

  it('separates a contract refusal the provider raised from a transport error', () => {
    expect(scoreAttempt({ reply: null, error: 'invalid-proposal', context, imageServicesAllowed: true }).outcome).toBe('provider-refused');
    expect(scoreAttempt({ reply: null, error: 'provider-refused/provider-rate-limited', context, imageServicesAllowed: true }).outcome).toBe('provider-error');
  });
});

describe('agreement maths', () => {
  const a = replySignature(removal('Can'));
  const b = replySignature(removal('can'));
  const c = replySignature(removal('bottle'));
  const d = replySignature(tone);

  it('self-agreement is the share of repeat pairs with equal multisets', () => {
    // Pairs: (a,b) same ops same nouns; (a,c) same ops other noun; (b,c) same ops other noun.
    expect(selfAgreement([a, b, c])).toEqual({ replies: 3, pairs: 3, opKinds: 1, queryNouns: 1 / 3 });
    // (a,d) differ, (a,b) same, (b,d) differ; an error (null) is left out of the pairs.
    expect(selfAgreement([a, null, b, d])).toEqual({ replies: 3, pairs: 3, opKinds: 1 / 3, queryNouns: 1 / 3 });
    expect(selfAgreement([a, null])).toEqual({ replies: 1, pairs: 0, opKinds: null, queryNouns: null });
  });

  it('reference agreement counts a missing reply as a miss', () => {
    expect(referenceAgreement([a, d, null, c], b)).toBe(0.5);
    expect(referenceAgreement([a], null)).toBeNull();
  });

  it('exact sign test matches the binomial tail', () => {
    // 6 of 6 for B: p = 2 * (1/64).
    expect(exactSignTest(Array.from({ length: 6 }, () => ({ a: 0, b: 1 }))).p).toBeCloseTo(2 / 64, 10);
    // 5 vs 1 with one tie: n = 6, p = 2 * (1 + 6) / 64.
    const mixed = exactSignTest([...Array.from({ length: 5 }, () => ({ a: 0.2, b: 0.8 })), { a: 1, b: 0 }, { a: 0.5, b: 0.5 }]);
    expect(mixed).toMatchObject({ n: 6, bWins: 5, aWins: 1, ties: 1 });
    expect(mixed.p).toBeCloseTo(14 / 64, 10);
    expect(exactSignTest([{ a: 1, b: 1 }]).p).toBe(1);
    expect(exactSignTest([{ a: 0, b: 1 }, { a: 1, b: 0 }]).p).toBe(1);
  });

  it('median and kind counts', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
    expect(median([])).toBeNull();
    expect(countKinds([a, d, null], signature => signature.opKinds)).toEqual({ 'adjust:exposure': 1, 'patch:inpaint': 1 });
  });
});

describe('fix round 1', () => {
  it('F6: validates question replies (shape and mode) instead of admitting any kind: question', () => {
    expect(scoreAttempt({ reply: { kind: 'question' }, error: null, context, imageServicesAllowed: true }).outcome).toBe('contract-refused');
    const question = { kind: 'question', question: 'Which one?', options: ['left', 'right'] };
    expect(scoreAttempt({ reply: question, error: null, context, imageServicesAllowed: true }).outcome).toBe('admitted');
    expect(scoreAttempt({ reply: question, error: null, context: { ...context, mode: 'repair' }, imageServicesAllowed: true }).outcome)
      .toBe('contract-refused');
  });

  it('F6: reads upsertPre and upsertPost layers of a diff reply', () => {
    const signature = replySignature({
      kind: 'layer-program-diff',
      intent: [{ id: 'i1', say: 'Remove mark.', layerId: 'l-remove' }],
      queries: [{ id: 'q-mark', query: { kind: 'find', noun: 'Sticker', count: 'one' } }],
      removeLayerIds: [],
      upsertPre: [{ id: 'l-remove', kind: 'patch', where: { part: 'q-mark' }, source: { inpaint: 'lama' }, detail: 'none' }],
      reframe: null,
      keepReframe: true,
      upsertPost: [{ id: 'l-tone', kind: 'adjust', where: { part: 'whole-photo' }, node: { type: 'exposure', params: { exposure: 0.3 } } }],
      summary: 'Removed sticker.',
    })!;
    expect(signature.layerCount).toBe(2);
    expect(signature.opKinds).toEqual(['adjust:exposure', 'patch:inpaint']);
    expect(signature.layers.map(layer => layer.section)).toEqual(['pre', 'post']);
    expect(signature.layers[0]!.queryNouns).toEqual(['sticker']);
  });
});
