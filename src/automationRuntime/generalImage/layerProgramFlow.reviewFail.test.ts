// tl8-reviewfail: a repair whose review could not finish is unreviewed, not failed. The reviewer here is the real
// `reviewDraft` (createReviewer) over a test transport, so a malformed or rejected critic reply takes the same path it
// takes in the task: an incomplete verdict, not a throw.
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import type { LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import { resolveMatte } from '@/lib/automation/generalImage/matteExpr';
import { createReviewer } from '@/lib/automation/generalImage/reviewContract';
import { runSource } from '@/lib/automation/generalImage/sources';
import type { LayerProgram, PartAtlas, Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { runLayerProgramFlow, type LayerProgramFlowOutcome } from './layerProgramFlow';

const W = 64, H = 64;
const source: Raster = { width: W, height: H, data: new Uint8Array(W * H * 4).fill(245) };
const markMask = new Uint8Array(W * H);
for (let y = 46; y < 60; y++) markMask.fill(255, y * W + 46, y * W + 60);
const atlas: PartAtlas = {
  workingSize: { width: W, height: H }, nativeSize: { width: W, height: H },
  getMask: ref => 'pick' in ref && ref.pick === 2 ? markMask : null,
  isReliable: () => true, listPicks: () => [2], listParts: () => [],
};
const scene: LayerProgramWireScene = {
  native: { width: W, height: H }, working: { width: W, height: H }, backdrop: 'plain', subject: null, tilt: null,
  corners: [], logoReference: false, upscale: false,
  parts: [{ pick: 2, id: 'badge', kind: 'mark', label: 'Corner badge', box: { left: 7187, top: 7187, right: 9375, bottom: 9375 }, reliable: true }],
};
const first = { id: 'remove', kind: 'patch', where: { pick: 2 }, source: { fill: [210, 210, 210] }, detail: 'none' } as const;
const program: LayerProgram = {
  programId: 'review-fail', sourceSha256: 'a'.repeat(64), steerEpoch: 0, attempts: [], queries: [],
  intent: [{ id: 'remove', layerId: first.id, say: 'Remove the mark.' }], pre: [first], reframe: null, post: [],
};
const finding = (layerId: string, primitive: string, note: string) => ({
  layerId, primitive, about: 'what', result: 'fail', box: { left: 7187, top: 7187, right: 9375, bottom: 9375 },
  preExisting: false, matchesControl: false, severity: 'major', actionable: true, note,
});

type Critic = 'clean' | 'one finding' | 'unparseable' | 'rejects' | 'aborts' | 'worse';

async function run(passes: readonly Critic[]) {
  const controller = new AbortController();
  const log: string[] = [];
  let criticCalls = 0;
  let restoredBest = 0;
  const transport = async () => {
    const critic = passes[Math.min(criticCalls, passes.length - 1)]!;
    criticCalls += 1;
    log.push(`critic:${critic}`);
    if (critic === 'unparseable') return 'I think the draft looks mostly fine, but';
    if (critic === 'rejects') throw new Error('The critic timed out.');
    if (critic === 'aborts') {
      controller.abort();
      throw new DOMException('The critic call was cancelled.', 'AbortError');
    }
    if (critic === 'clean') return { findings: [] };
    if (critic === 'worse') return { findings: [
      finding('remove', 'surface', 'The fill has a faint texture mismatch.'),
      finding('remove', 'protected-detail', 'The repair erased a screw.'),
    ] };
    return { findings: [finding('remove', 'surface', 'The fill has a faint texture mismatch.')] };
  };
  const outcome = await runLayerProgramFlow({
    programId: program.programId, sourceSha256: program.sourceSha256, existingProgram: program, workingSource: source,
    scene, atlas, pace: 'until-complete', sharePreviews: true, imageServicesAllowed: false,
    steerEpoch: 0, isSteerEpochCurrent: () => true, signal: controller.signal,
    resolveMatte, runSource, groundQuery: entry => ({ kind: 'resolved', id: entry.id, reliable: true, box: { left: 0, top: 0, right: 10000, bottom: 10000 } }),
    // A two-rung ladder, so a repair rolled back for no reason other than an unfinished review has a next rung to ask for.
    nextRepair: (active, doubt) => {
      const tried = new Set(active.attempts.map(attempt => attempt.rung));
      const rung = ['model:repair-layer', 'model:repair-layer-again'].find(item => !tried.has(item));
      return rung ? { kind: 'model-prompt', layerId: doubt.layerId, mode: 'repair-layer', rung, doubt }
        : { kind: 'cannot-meet', layerId: doubt.layerId, reason: 'No safe repair.', doubt };
    },
    propose: async context => {
      log.push(`planner:${context.mode}`);
      return {
        kind: 'layer-program-repair', targetLayerId: first.id, reframe: null, summary: 'Restore texture.', queries: [],
        replacementLayers: [{ ...first, source: { fill: [100 + log.length, 100, 100] } }],
      };
    },
    review: createReviewer(transport, { layerKinds: { remove: 'patch-fill' } }),
    onBestReviewedDraft: (_execution, restored) => { if (restored) restoredBest += 1; },
  });
  const failedAt = log.findIndex((entry, index) => index > 0 && log.slice(0, index).includes('planner:repair')
    && (entry === 'critic:unparseable' || entry === 'critic:rejects' || entry === 'critic:aborts'));
  const after = failedAt < 0 ? [] : log.slice(failedAt + 1);
  const attempts = 'program' in outcome && outcome.program ? outcome.program.attempts : [];
  const rolledBack = attempts.filter(attempt => attempt.reason === 'The repair did not improve the reviewed draft.').length;
  console.info(`review-fail ${passes.join(' > ')}: calls=${log.join(',')} afterFailedReview=${after.length} status=${outcome.status} `
    + `rolledBack=${rolledBack} attempts=${attempts.map(attempt => `${attempt.outcome}:${attempt.reason ?? ''}`).join('|')}`);
  return { outcome, log, after, attempts, rolledBack, restoredBest };
}

const pixel = (outcome: LayerProgramFlowOutcome) => 'execution' in outcome ? outcome.execution?.raster.data[(50 * W + 50) * 4] : undefined;

describe('a repair pass whose review could not finish', () => {
  it.each(['unparseable', 'rejects'] as const)('keeps the last reviewed draft with no further model call when the critic %s', async failure => {
    const { outcome, after, rolledBack, attempts, restoredBest } = await run(['one finding', failure]);
    expect(after).toEqual([]);
    expect(rolledBack).toBe(0);
    expect(outcome).toMatchObject({ status: 'cannot-meet', repairRetained: true, deliverBestDraft: true });
    if (outcome.status !== 'cannot-meet') throw new Error('unreachable');
    expect(outcome.reason).toBe('The review of the repair could not finish, so the last reviewed draft is kept.');
    expect(outcome.partialDraftNote).toMatch(/^The review of the repair could not finish, so the last reviewed draft is kept\. /);
    // The delivered draft is the reviewed pass-1 draft with its reviewed verdict: never promoted to clean.
    expect(pixel(outcome)).toBe(210);
    expect(outcome.verdict.state).toBe('look');
    expect(outcome.verdict.reviewIncomplete).toBeUndefined();
    // The unreviewed repair is closed as unreviewed, and its layer is not blamed.
    expect(attempts.at(-1)).toMatchObject({ outcome: 'superseded', reason: 'The review of the repair could not finish, so the last reviewed draft is kept.' });
    expect(outcome.modelCalls).toBe(1);
    expect(outcome.reviewCalls).toBe(2);
    // The person's selection moves back to the reviewed draft once.
    expect(restoredBest).toBe(1);
  });

  it('is an abort when the review is aborted', async () => {
    const { outcome, after, rolledBack } = await run(['one finding', 'aborts']);
    expect(outcome.status).toBe('aborted');
    expect(after).toEqual([]);
    expect(rolledBack).toBe(0);
  });

  it('still rolls back a repair a complete review ranks worse', async () => {
    const { rolledBack, outcome } = await run(['one finding', 'worse']);
    expect(rolledBack).toBeGreaterThan(0);
    expect(pixel(outcome)).toBe(210);
  });

  it.each(['unparseable', 'rejects'] as const)('leaves a first-pass review that %s as it was: the draft arrives as look', async failure => {
    const { outcome, log } = await run([failure, 'clean']);
    expect(log).toEqual([`critic:${failure}`]);
    expect(outcome).toMatchObject({ status: 'completed', verdict: { state: 'look', reviewIncomplete: true } });
    // Compared with main by digest: the run's outcome, minus pixels, hashes the same on both.
    const { execution: _execution, ...rest } = outcome as Extract<LayerProgramFlowOutcome, { status: 'completed' }>;
    const digest = createHash('sha256').update(JSON.stringify(rest)).update(Buffer.from(pixelBytes(outcome))).digest('hex').slice(0, 16);
    console.info(`first-pass ${failure} digest=${digest}`);
    // Recorded on main ab12793cb2 with this file: the first pass is byte-identical.
    expect(digest).toBe({ unparseable: '0e93e0db2a54c623', rejects: 'c80c33a4ab3cdf10' }[failure]);
  });
});

function pixelBytes(outcome: LayerProgramFlowOutcome): Uint8Array {
  return 'execution' in outcome && outcome.execution ? outcome.execution.raster.data : new Uint8Array();
}

describe('a grouped repair turn whose reply the editor could not use', () => {
  // Two findings on two layers make the first repair turn a grouped one (`openFindings`).
  const size = 96;
  const box = (x0: number, y0: number, x1: number, y1: number) => {
    const mask = new Uint8Array(size * size);
    for (let y = y0; y < y1; y++) mask.fill(255, y * size + x0, y * size + x1);
    return mask;
  };
  const masks: Record<number, Uint8Array> = { 1: box(8, 8, 28, 28), 2: box(62, 62, 86, 86) };
  const groupedAtlas: PartAtlas = {
    workingSize: { width: size, height: size }, nativeSize: { width: size, height: size },
    getMask: ref => 'pick' in ref ? masks[ref.pick] ?? null : null,
    isReliable: () => true, listPicks: () => [1, 2], listParts: () => [],
  };
  const left = { id: 'left', kind: 'patch', where: { pick: 1 }, source: { fill: [170, 170, 170] }, detail: 'none' } as const;
  const right = { ...left, id: 'right', where: { pick: 2 } } as const;
  const groupedProgram: LayerProgram = {
    programId: 'grouped-malformed', sourceSha256: 'b'.repeat(64), steerEpoch: 0, queries: [], attempts: [],
    intent: [{ id: 'fill', layerId: 'left', say: 'Fill both areas.' }], pre: [left, right], post: [], reframe: null,
  };
  const doubt = (layerId: string, gating: boolean, boxNorm: { left: number; top: number; right: number; bottom: number }) => ({
    layerId, primitive: 'surface' as const, about: 'what' as const, box: boxNorm, from: 'review' as const, gating,
    repairable: true as const, note: `The ${layerId} fill shows a faint texture mismatch.`,
  });

  it.each(['invalid-proposal', 'invalid-json', 'output-incomplete'] as const)('falls back to the single-finding turn on %s', async reason => {
    const turns: string[] = [];
    const outcome = await runLayerProgramFlow({
      programId: groupedProgram.programId, sourceSha256: groupedProgram.sourceSha256, existingProgram: groupedProgram,
      workingSource: { width: size, height: size, data: new Uint8Array(size * size * 4).fill(220) },
      scene: { ...scene, native: { width: size, height: size }, working: { width: size, height: size }, parts: [] },
      atlas: groupedAtlas, pace: 'until-complete', sharePreviews: true, imageServicesAllowed: false,
      steerEpoch: 0, isSteerEpochCurrent: () => true, signal: new AbortController().signal,
      resolveMatte, runSource, groundQuery: entry => ({ kind: 'resolved', id: entry.id, reliable: true, box: { left: 0, top: 0, right: 10000, bottom: 10000 } }),
      review: async (_overview, _crops, _intent, _grounding, _targets, delta) => delta ? { state: 'clean', doubts: [] } : {
        state: 'look', doubts: [doubt('left', true, { left: 833, top: 833, right: 2917, bottom: 2917 }),
          doubt('right', false, { left: 6458, top: 6458, right: 8958, bottom: 8958 })],
      },
      propose: async context => {
        const grouped = Boolean(context.repair?.openFindings?.length);
        turns.push(grouped ? 'grouped' : 'single');
        if (grouped) throw new GeneralImageModelTurnError(reason);
        return { kind: 'layer-program-repair', targetLayerId: 'left', reframe: null, queries: [], summary: 'Refill.',
          replacementLayers: [{ ...left, source: { fill: [215, 215, 215] } }] };
      },
    });
    console.info(`grouped ${reason}: turns=${turns.join(',')} status=${outcome.status}`);
    expect(turns.slice(0, 2)).toEqual(['grouped', 'single']);
  });
});
