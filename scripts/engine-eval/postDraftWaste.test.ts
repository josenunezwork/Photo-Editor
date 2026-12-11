import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { analyseTask, readIsFlat, receiptDirs, refuseHeldOut, ruleLevels, summarise, type TaskRow } from './postDraftWaste';

const FLAT_SCORES = {
  retainedContour: 0, haloFraction: 0, seamStep: 0, surroundStep: 0, interiorHighPassStd: 0, surroundHighPassStd: 0,
  interiorDeparture: 0, interiorBlotchShare: 0, tonalRingFraction: 0, labSeamStep: 0, chromaSeamStep: 0, coherentSeamStep: 0,
  chromaHaloFraction: 0,
};
const MATTE = { left: 7490, top: 9230, right: 9850, bottom: 9850 };
const witness = (scores: Record<string, unknown>, verdict = 'clean') => ({
  route: 'witness', stage: 'pass-1', layerId: 'remove-logo', witness: verdict, reads: [{ matte: { box: MATTE }, scores }],
});
const finding = (box = { left: 7500, top: 9250, right: 9850, bottom: 9900 }) => ({ layerId: 'remove-logo', result: 'fail', box });

let roots: string[] = [];
afterEach(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
  roots = [];
});

function writeTask(root: string, name: string, options: {
  scores?: Record<string, unknown>; findings?: unknown[] | null; applied?: string[]; delivered?: string; provider?: string;
} = {}) {
  const dir = join(root, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'receipt.json'), JSON.stringify({
    plannerProvider: options.provider ?? 'agy-cli', imageCostMicros: 39321,
    delivered: { candidateId: options.delivered ?? 'candidate-1' },
    diagnostics: {
      regionalRepairTrace: [witness(options.scores ?? FLAT_SCORES), { route: 'review-finding', layerId: 'remove-logo' }],
      programAttempts: (options.applied ?? []).map(rung => ({ rung, outcome: 'applied' })).concat([{ rung: 'host:retry-source:inpaint:lama', outcome: 'superseded' }]),
    },
  }));
  writeFileSync(join(dir, 'model-outputs.json'), JSON.stringify([
    { role: 'planner', text: '{}' },
    { role: 'critic', text: options.findings === null ? null : JSON.stringify({ kind: 'layer-program-review', findings: options.findings ?? [finding()] }) },
  ]));
  writeFileSync(join(dir, 'timeline.json'), JSON.stringify({ wallMs: 50550, events: [
    { kind: 'model-turn', role: 'planner', startMs: 4046, endMs: 9866 },
    { kind: 'model-turn', role: 'critic', startMs: 11775, endMs: 15243 },
    { kind: 'model-turn', role: 'planner', startMs: 22129, endMs: 24994 },
    { kind: 'provider', route: '/v1beta/interactions', model: 'gemini-nano-banana-3', startMs: 29311, endMs: 38507 },
    { kind: 'model-turn', role: 'critic', startMs: 45020, endMs: 48683 },
  ] }));
  return dir;
}

function tempRoot() {
  const root = mkdtempSync(join(tmpdir(), 'post-draft-waste-'));
  roots.push(root);
  return root;
}

describe('postDraftWaste', () => {
  it('counts a t1-shaped receipt as a flat short-circuit with its saved seconds, turns and paid call', () => {
    const root = tempRoot();
    const row = analyseTask(writeTask(root, 't1'), root)!;
    expect(row.levels).toEqual(['clean', 'covered', 'flat']);
    expect(row).toMatchObject({ changedDelivery: false, turnsAfterReview: 2, paidCallsAfterReview: 1, paidMicros: 39321 });
    expect(row.secondsAfterReview).toBeCloseTo(35.307, 3);
  });

  it('reports a fired task whose later rung changed the delivery as a cost (b), not a saving', () => {
    const root = tempRoot();
    writeTask(root, 'saved');
    writeTask(root, 'cost', { applied: ['source:generative'], delivered: 'candidate-2' });
    const rows = receiptDirs(root).map(dir => analyseTask(dir, root)).filter((row): row is TaskRow => row !== null);
    const flat = summarise(rows).find(item => item.level === 'flat')!;
    expect(flat.fires).toBe(2);
    expect(flat.cost.map(row => row.path)).toEqual(['cost']);
    expect(flat.savedTurns).toBe(2);
    expect(flat.savedPaidMicros).toBe(39321);
  });

  it('narrows: a textured clean read is clean+covered only, a finding outside the matte is clean only', () => {
    const root = tempRoot();
    expect(analyseTask(writeTask(root, 'textured', { scores: { ...FLAT_SCORES, interiorHighPassStd: 1.7 } }), root)!.levels)
      .toEqual(['clean', 'covered']);
    expect(analyseTask(writeTask(root, 'outside', { findings: [finding({ left: 100, top: 100, right: 900, bottom: 900 })] }), root)!.levels)
      .toEqual(['clean']);
    // Centred in the matte but reaching past it (review round 1): the witness never read the far part.
    expect(analyseTask(writeTask(root, 'across', { findings: [finding({ left: 0, top: 9300, right: 10000, bottom: 9800 })] }), root)!.levels)
      .toEqual(['clean']);
  });

  it('a flagged witness, an accepted first review or an unreadable review never fires', () => {
    expect(ruleLevels(new Map([['remove-logo', witness(FLAT_SCORES, 'escalate: seam step 9')]]), [finding()])).toEqual([]);
    expect(ruleLevels(new Map([['remove-logo', witness(FLAT_SCORES)]]), [{ ...finding(), result: 'pass' }])).toEqual([]);
    expect(ruleLevels(new Map([['remove-logo', witness(FLAT_SCORES)]]), null)).toBeNull();
    const root = tempRoot();
    expect(analyseTask(writeTask(root, 'no-text', { findings: null }), root)).toMatchObject({ levels: [], unevaluable: true });
  });

  it('a null (unmeasured) score or a non-zero retained contour is not flat', () => {
    expect(readIsFlat({ scores: FLAT_SCORES })).toBe(true);
    expect(readIsFlat({ scores: { ...FLAT_SCORES, interiorDeparture: null } })).toBe(false);
    expect(readIsFlat({ scores: { ...FLAT_SCORES, retainedContour: null } })).toBe(false);
    expect(readIsFlat({ scores: { ...FLAT_SCORES, retainedContour: 0.1 } })).toBe(false);
  });

  it('skips non-agy receipts and refuses or skips held-out paths', () => {
    const root = tempRoot();
    writeTask(root, 'codex', { provider: 'codex-cli' });
    writeTask(root, 'heldout-set/t1');
    writeTask(root, 'Holdout/t1');
    writeTask(root, 'dev/t1');
    expect(receiptDirs(root).map(dir => dir.slice(root.length + 1))).toEqual(['codex', 'dev/t1']);
    expect(analyseTask(join(root, 'codex'), root)).toBeNull();
    expect(() => refuseHeldOut('/x/heldout/receipt.json')).toThrow(/held-out/u);
    expect(() => receiptDirs(join(root, 'hold-out'))).toThrow(/held-out/u);
  });
});
