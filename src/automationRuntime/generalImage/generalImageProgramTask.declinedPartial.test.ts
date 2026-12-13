import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { canKeepGeneralImageSelection } from '@/ui/automation/agentRun/generalImage/GeneralImageActionBar';
import { layerProgramDeclinedLine } from '@/lib/automation/generalImage/layerProgramCopy';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageCanvasPort, type GeneralImageTaskInput, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { createGeneralImageTaskController } from './generalImageTaskController';

// u-declinedpartial: a declined part is an unmet intent. When the plan declines a part and the critic passes the rest,
// the photo ends partial with one unmet entry per declined part, and the edit for the parts done stays keepable.

const declined = [
  { say: 'Write the word SOLD on the box', reason: 'No available tool writes new text.', kind: 'no-capability' },
  { say: 'Add a UL Listed mark', reason: 'It is a certification mark this photo cannot prove.', kind: 'unsafe' },
] as const;

function fixture(withDeclined: boolean) {
  const width = 4;
  const bytes = new Uint8Array(width * 4);
  for (let offset = 0; offset < bytes.length; offset += 4) bytes.set([60, 70, 80, 255], offset);
  const source: GeneralImageAsset = { id: 'source', name: 'photo', role: 'source', ...encodeGeneralImagePixels(width, 1, bytes)! };
  const input: GeneralImageTaskInput = { goal: 'Brighten the photo, write SOLD and add a UL mark', assets: [source], binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: 'key', sharePreviews: false, maxImageCostMicros: 0, maxModelCostMicros: 2_000_000 };
  const status = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'fixture', runtime: 'ready' as const, provider: 'openai' as const, model: 'fixture', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null };
  const worker: GeneralImageWorkerPort = {
    status: vi.fn().mockResolvedValue(status),
    propose: vi.fn(async request => {
      if (request.layerProgram?.mode === 'review') return generalImageTestTurn(request, { kind: 'layer-program-review', findings: [], summary: 'Done.' });
      return generalImageTestTurn(request, {
        kind: 'layer-program-plan',
        intent: [{ id: 'int-1', say: 'Brighten it.', layerId: 'l-1' }],
        queries: [],
        pre: [{ id: 'l-1', kind: 'adjust', where: { part: 'whole-photo' }, node: { type: 'exposure', params: { exposure: 1.0 }, opacity: 1 } }],
        reframe: null, post: [], summary: 'Brighten it.',
        ...(withDeclined ? { declined } : {}),
      });
    }),
    experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn().mockResolvedValue(undefined),
  };
  const canvas: GeneralImageCanvasPort = {
    capture: vi.fn(async () => ({ asset: source, binding: input.binding!, sourceKey: 'key' })),
    registerCanonicalRegion: vi.fn(async () => 'fixture-canonical'),
    publish: vi.fn(async publication => ({ status: 'published' as const, historyEntryId: 'entry', layerId: 'layer', form: publication.form, binding: input.binding!, sourceKey: 'new-key' })),
  };
  const controller = createGeneralImageTaskController(worker, canvas, {
    createTaskId: () => 'task-1',
    createPreview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }),
  });
  onTestFinished(() => controller.dispose());
  return { controller, input, canvas };
}

describe('a part the plan declined flags the photo as partly done', () => {
  it('ends partial with one unmet entry per declined part; the edit for the rest stays accepted and keeps', async () => {
    const plain = fixture(false);
    await plain.controller.start(plain.input);
    const p = plain.controller.getSnapshot();
    const f = fixture(true);
    await f.controller.start(f.input);
    const view = f.controller.getSnapshot();
    const selected = view.candidates.find(candidate => candidate.id === view.selectedCandidateId) ?? null;
    console.info(`[declinedPartial] plain phase=${p.phase} unmet=${p.unmet.length} | declined phase=${view.phase} reason=${view.terminalReason} unmet=${JSON.stringify(view.unmet)} review=${selected?.review} canKeep=${canKeepGeneralImageSelection({ selected, view })}`);
    // Without a declined part the run is unchanged: ready, nothing unmet.
    expect(p.phase).toBe('ready');
    expect(p.terminalReason).toBe('accepted');
    expect(p.unmet).toEqual([]);
    // With them: partial, one unmet entry per declined part, in order, naming the part and the plan's reason.
    expect(view.phase).toBe('partial');
    expect(view.unmet).toEqual(declined.map(layerProgramDeclinedLine));
    expect(view.unmet[0]).toBe('I didn’t write the word SOLD on the box: no available tool writes new text.');
    // The parts done are still accepted and keepable: same verdict, same pixels, same delivery basis.
    expect(view.terminalReason).toBe('accepted');
    expect(view.delivery?.basis).toBe('accepted');
    expect(selected?.review).toBe(p.candidates.find(candidate => candidate.id === p.selectedCandidateId)?.review);
    expect(selected?.metRequirementIds.length).toBeGreaterThan(0);
    expect(selected?.pixels.rgbaBase64).toBe(p.candidates.find(candidate => candidate.id === p.selectedCandidateId)?.pixels.rgbaBase64);
    // The Ask set tile marks a photo ready from this same check, so it still offers the draft to keep.
    expect(canKeepGeneralImageSelection({ selected, view })).toBe(true);
    await expect(f.controller.keep('human')).resolves.toMatchObject({ status: 'published' });
    expect(vi.mocked(f.canvas.publish)).toHaveBeenCalledTimes(1);
  });
});
