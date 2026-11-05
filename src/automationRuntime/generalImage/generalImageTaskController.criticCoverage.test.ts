import { describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageModelRequest, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { createGeneralImageTaskController, type GeneralImageTaskControllerOptions } from './generalImageTaskController';

// A 96x96 grey source; each image edit paints one new 6x6 white blob, so every candidate differs from the source and the last one.
const SIZE = 96;
const grey = () => { const bytes = new Uint8Array(SIZE * SIZE * 4); for (let i = 0; i < bytes.length; i += 4) { bytes[i] = bytes[i + 1] = bytes[i + 2] = 100; bytes[i + 3] = 255; } return bytes; };
const source: GeneralImageAsset = { id: 'source', name: 'Original', role: 'source', ...encodeGeneralImagePixels(SIZE, SIZE, grey())! };
const blob = (call: number) => { const bytes = grey(); for (let y = 60; y < 66; y++) for (let x = 10 + call * 12; x < 16 + call * 12; x++) bytes.fill(250, (y * SIZE + x) * 4, (y * SIZE + x) * 4 + 3); return encodeGeneralImagePixels(SIZE, SIZE, bytes)!; };
const STRONG = 'Host collateral check flagged possible damage outside the requested change: changed area of 36 px outside the region the edit was allowed to touch at x 10-16, y 60-66. Compare source and candidate crops there before accepting.';
const EVIDENCE = 'Host collateral evidence (weak signals for inspection, not proof of damage): a new near-white blob appeared (36 px; 1 in all) at x 10-16, y 60-66. Look at source and candidate crops there and judge each on sight.';

async function run(summary: string, options: GeneralImageTaskControllerOptions = {}) {
  const critics: GeneralImageModelRequest[] = []; let calls = 0;
  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => ({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready' as const, provider: 'openai', model: 'planner', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: { provider: 'image', model: 'generation', maxCostMicrosPerCall: 10, executionRevision: 'fixed' }, generativeReview: { version: 'general-image-generative-review-v1' as const, executionRevision: 'direct-expert-generative-review-v1' as const, ready: true } })),
    propose: vi.fn<GeneralImageWorkerPort['propose']>(async request => {
      if (request.role === 'planner') return generalImageTestTurn(request, { kind: 'image-edit', prompt: 'Clean the halo', sourceAssetId: 'source', maskAssetId: null, explanation: 'One image result' });
      critics.push(request);
      return generalImageTestTurn(request, { kind: 'critique', verdict: 'accept', summary: 'Checked', issues: [] });
    }),
    experiment: vi.fn(), imageEdit: vi.fn(async () => ({ pixels: blob(calls++), summary, measurements: {}, chargedMicros: 10, costStatus: 'reported' as const })), cancel: vi.fn(async () => undefined),
  };
  const controller = createGeneralImageTaskController(worker, { capture: vi.fn(), publish: vi.fn() }, { now: () => 1_000, createTaskId: () => 'task-1', ...options });
  await controller.start({ goal: 'Clean the halo', assets: [source], binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, sharePreviews: true, maxImageCostMicros: 100, maxModelCostMicros: 10_000_000 });
  return { controller, critics, worker };
}
const crops = (request: GeneralImageModelRequest) => request.previews.filter(preview => preview.crop).map(preview => [preview.role, preview.crop!.x, preview.crop!.y, preview.crop!.width, preview.crop!.height]);

describe('critic coverage for generative candidates', () => {
  it("attaches change-atlas pairs and forwards the collateral facts only with 'atlas+rim'", async () => {
    const f = await run(`External image-edit candidate received. ${STRONG} ${EVIDENCE}`, { criticCoverage: 'atlas+rim' });
    const first = f.critics[0]!;
    expect(first.routing).toEqual({ route: 'expert-critic', reason: 'generative-review' });
    expect(first.feedback).toContain(STRONG); expect(first.feedback).toContain(EVIDENCE);
    expect(first.feedback).toMatch(/Change atlas \(1 changed region outside the other attached views\): the attached native source\|candidate pairs at x \d+-\d+, y \d+-\d+ show the strongest; give one finding per atlas pair/);
    // The atlas pair holds the changed blob at x 10-16, y 60-66, as a matched source and candidate crop.
    const pair = crops(first).filter(([, x, y, width, height]) => (x as number) <= 10 && (y as number) <= 60 && (x as number) + (width as number) >= 16 && (y as number) + (height as number) >= 66);
    expect(pair.map(([role]) => role).sort()).toEqual(['candidate', 'source']);
    f.controller.dispose();
  });
  it('withholds the first accept once while a strong box has no finding, then honours the next accept', async () => {
    const f = await run(`External image-edit candidate received. ${STRONG}`, { criticCoverage: 'atlas+rim' });
    expect(f.critics).toHaveLength(2); expect(f.worker.imageEdit).toHaveBeenCalledTimes(2);
    const snapshot = f.controller.getSnapshot();
    expect(snapshot.candidates.map(candidate => candidate.review)).toEqual(['revise', 'accepted']);
    expect(snapshot).toMatchObject({ phase: 'ready', terminalReason: 'accepted', incumbentCandidateId: 'candidate-2' });
    expect(snapshot.journal.some(entry => entry.summary === 'Accept withheld once: 1 flagged collateral box had no review finding.')).toBe(true);
    // The planner's next request carries the withheld boxes as the revise issue.
    const planner = vi.mocked(f.worker.propose).mock.calls.map(([request]) => request).filter(request => request.role === 'planner')[1]!;
    expect(planner.feedback).toContain('Host collateral check: the review gave no finding at the flagged x 10-16, y 60-66.');
    f.controller.dispose();
  });
  it('never withholds an accept for evidence-tier boxes', async () => {
    const f = await run(`External image-edit candidate received. ${EVIDENCE}`, { criticCoverage: 'atlas+rim' });
    expect(f.critics).toHaveLength(1); expect(f.controller.getSnapshot()).toMatchObject({ phase: 'ready', terminalReason: 'accepted', incumbentCandidateId: 'candidate-1' });
    f.controller.dispose();
  });
  it("leaves the critic request byte-identical to today's with 'off' or no option", async () => {
    const summary = `External image-edit candidate received. ${STRONG}`;
    const off = await run(summary, { criticCoverage: 'off' }), absent = await run(summary);
    expect(off.critics).toHaveLength(1); expect(JSON.stringify(off.critics)).toBe(JSON.stringify(absent.critics));
    expect(off.critics[0]!.feedback).not.toContain('Host collateral'); expect(off.critics[0]!.feedback).not.toContain('Change atlas');
    expect(JSON.stringify(off.critics[0])).toMatchSnapshot();
    off.controller.dispose(); absent.controller.dispose();
  });
});
