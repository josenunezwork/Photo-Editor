import { createHash } from 'node:crypto';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { AGY_CLI_MAX_IMAGES, projectAgyRequest } from '@/../scripts/generalImageWorker/agyCliProtocol';
import { GENERAL_IMAGE_DEFAULT_APPROVED_REFERENCE_PURPOSE } from '@/lib/automation/generalImage/approvedReferences';
import type { LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import type { PartAtlas } from '@/lib/automation/generalImage/layerProgramTypes';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { parseGeneralImageModelReceipt } from '@/lib/automation/generalImage/modelRouting';
import { parseGeneralImageModelRequest } from '@/lib/automation/generalImage/protocol';
import { GENERAL_IMAGE_PREVIEW_EDGE, type GeneralImageAsset, type GeneralImageModelRequest, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { describeGeneralImageSendRecipients } from '@/ui/automation/agentRun/generalImage/generalImageSendCardCopy';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';
import { createGeneralImageTaskController } from './generalImageTaskController';

// ag-refplanner (live0430 R06): "Make this mailbox the same bronze colour as the post in the reference photo." The planner
// said the reference was not available to it. Plan and repair turns now carry the attached, approved reference photo.
// Synthetic pixels only: a grey box on a light ground, and a flat bronze square as the reference.
const size = { width: 64, height: 64 };
const photo = new Uint8Array(size.width * size.height * 4);
const boxMask = new Uint8Array(size.width * size.height);
for (let y = 0; y < size.height; y++) for (let x = 0; x < size.width; x++) {
  const inBox = x >= 16 && x < 48 && y >= 16 && y < 48;
  photo.set(inBox ? [120, 120, 120, 255] : [235, 235, 235, 255], (y * size.width + x) * 4);
  if (inBox) boxMask[y * size.width + x] = 255;
}
const boxBox = { left: 2500, top: 2500, right: 7500, bottom: 7500 };
const bronze = new Uint8Array(40 * 40 * 4);
for (let i = 0; i < bronze.length; i += 4) bronze.set([140, 100, 55, 255], i);
const source: GeneralImageAsset = { id: 'source', name: 'Product', role: 'source', ...encodeGeneralImagePixels(size.width, size.height, photo)! };
const reference: GeneralImageAsset = { id: 'reference-1', name: 'Post', role: 'reference', ...encodeGeneralImagePixels(40, 40, bronze)! };
const scene: LayerProgramWireScene = {
  native: size, working: size, backdrop: 'plain', subject: null, tilt: null, corners: [], logoReference: false, upscale: false,
  parts: [{ pick: 2, id: 'box', kind: 'object', label: 'Mailbox', box: boxBox, reliable: true }],
};
const atlas: PartAtlas = {
  workingSize: size, nativeSize: size, getMask: () => boxMask,
  isReliable: () => true, listPicks: () => [2], listParts: () => ['box'],
};
const goal = 'Make this mailbox the same bronze colour as the post in the reference photo.';

type Cell = Readonly<{ withReference: boolean; approved?: boolean; sharePreviews?: boolean }>;

/** One task: plan, a review doubt that opens one repair turn, then cannot-meet. Returns the planner requests by mode. */
async function run(cell: Cell) {
  const propose = vi.fn<GeneralImageWorkerPort['propose']>(async request => generalImageTestTurn(request,
    request.layerProgram?.mode === 'repair'
      ? { kind: 'layer-program-cannot-meet', layerId: 'tint', reason: 'Colour match is unavailable.', deliverBestDraft: true, summary: 'Incomplete.' }
      : {
          kind: 'layer-program-plan', intent: [{ id: 'i-tint', say: 'Paint the mailbox bronze.', layerId: 'tint' }], queries: [],
          pre: [{ id: 'tint', kind: 'patch', where: { pick: 2 }, source: { fill: [140, 100, 55] }, detail: 'none' }],
          reframe: null, post: [], summary: 'Paint the mailbox bronze.',
        }));
  let ids = 0;
  const controller = createGeneralImageTaskController({
    status: async () => ({ ...candidateFixtureStatus, layerProgram: true }),
    propose, experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn(async () => {}),
  }, { capture: vi.fn(async () => null), publish: vi.fn() }, {
    now: () => 1_000_000, createTaskId: () => `task-ref-${++ids}`,
    layerProgramHooks: {
      buildSceneAndAtlas: () => ({ scene, atlas }),
      review: async () => ({ state: 'look', doubts: [{
        layerId: 'tint', primitive: 'intent', about: 'intent', box: null, from: 'review', gating: true, note: 'The colour is too yellow.',
      }] }),
    },
  });
  onTestFinished(() => controller.dispose());
  await controller.start({
    goal, assets: cell.withReference ? [source, reference] : [source],
    ...(cell.withReference && cell.approved !== false
      ? { approvedImageReferences: [{ assetId: reference.id, purpose: GENERAL_IMAGE_DEFAULT_APPROVED_REFERENCE_PURPOSE, disclosed: true as const }] }
      : {}),
    binding: { documentId: 'doc-1', revision: 1, generation: 1 }, sourceKey: 'src-key-1',
    sharePreviews: cell.sharePreviews ?? true, maxImageCostMicros: 0, maxModelCostMicros: 400_000,
  });
  const requests = propose.mock.calls.map(call => structuredClone(call[0]));
  const of = (mode: string) => requests.filter(request => request.layerProgram?.mode === mode);
  const snapshot = controller.getSnapshot();
  return { plans: of('plan'), repairs: of('repair'), summary: snapshot.summary, receipts: snapshot.modelReceipts };
}

const digest = (request: GeneralImageModelRequest | undefined) =>
  request === undefined ? 'absent' : createHash('sha256').update(JSON.stringify(request)).digest('hex').slice(0, 16);
const previewIds = (request: GeneralImageModelRequest) => request.previews.map(preview => `${preview.role}:${preview.assetId}`);

describe('planner reference preview', () => {
  it('shows the planner the attached, approved reference on plan and repair turns, right after the source', async () => {
    const { plans, repairs, summary } = await run({ withReference: true });
    expect(plans, summary).toHaveLength(1);
    expect(repairs, summary).toHaveLength(1);
    for (const request of [plans[0]!, repairs[0]!]) {
      const ids = previewIds(request);
      console.info(`refplanner ${request.layerProgram!.mode}: previews=${JSON.stringify(ids)}`);
      expect(ids[0]).toBe('source:source');
      expect(ids[1]).toBe('reference:reference-1');
      expect(ids.filter(id => id.startsWith('reference:'))).toEqual(['reference:reference-1']);
      const preview = request.previews[1]!;
      expect(Math.max(preview.width, preview.height)).toBeLessThanOrEqual(GENERAL_IMAGE_PREVIEW_EDGE);
      expect(parseGeneralImageModelRequest(request)).not.toBeNull();
      const projected = projectAgyRequest(request);
      const images = projected.promptBlocks.filter(block => block.type === 'image').length;
      const bytes = projected.promptBlocks.reduce((sum, block) => sum + Buffer.byteLength(block.type === 'image' ? block.data : block.text), Buffer.byteLength(projected.systemAppend));
      console.info(`refplanner ${request.layerProgram!.mode} agy projection: images=${images}/${AGY_CLI_MAX_IMAGES} bytes=${bytes}/${12 * 1024 * 1024} refPreviewChars=${preview.dataUrl.length}`);
      expect(images).toBeLessThanOrEqual(AGY_CLI_MAX_IMAGES);
      expect(bytes).toBeLessThan(12 * 1024 * 1024);
    }
    // The same bytes on both turns, so the prompt-cache prefix past the source stays shared.
    expect(repairs[0]!.previews[1]!.dataUrl).toBe(plans[0]!.previews[1]!.dataUrl);
  });

  it('leaves requests byte-identical to main without a reference, without approval, or with previews not shared', async () => {
    const none = await run({ withReference: false });
    const unapproved = await run({ withReference: true, approved: false });
    const unshared = await run({ withReference: true, sharePreviews: false });
    const lines = { none, unapproved, unshared };
    for (const [name, cell] of Object.entries(lines)) {
      console.info(`refplanner identity ${name}: plan=${digest(cell.plans[0])} repair=${digest(cell.repairs[0])} plans=${cell.plans.length} repairs=${cell.repairs.length}`);
      for (const request of [...cell.plans, ...cell.repairs]) expect(request.previews.some(preview => preview.role === 'reference')).toBe(false);
    }
    for (const cell of [none, unapproved, unshared]) {
      expect(cell.receipts.length).toBeGreaterThan(0);
      for (const receipt of cell.receipts) expect('referenceAssetIds' in receipt).toBe(false);
    }
    // Pinned on main at 182993e1e5 (before the change), by running this test there.
    expect(digest(none.plans[0])).toBe(MAIN_NONE_PLAN);
    expect(digest(none.repairs[0])).toBe(MAIN_NONE_REPAIR);
    expect(digest(unapproved.plans[0])).toBe(MAIN_UNAPPROVED_PLAN);
    expect(digest(unapproved.repairs[0])).toBe(MAIN_UNAPPROVED_REPAIR);
    expect(digest(unshared.plans[0])).toBe(MAIN_UNSHARED_PLAN);
    expect(digest(unshared.repairs[0])).toBe(MAIN_UNSHARED_REPAIR);
  });
});

describe('planner reference send is disclosed and recorded (review round 1)', () => {
  it('records the reference sent to the planner in the plan and repair model receipts', async () => {
    const { plans, repairs, receipts, summary } = await run({ withReference: true });
    expect(plans.length + repairs.length, summary).toBe(2);
    const routes = receipts.filter(receipt => receipt.referenceAssetIds !== undefined).map(receipt => `${receipt.route}:${receipt.referenceAssetIds!.join(',')}`);
    console.info(`refplanner receipts: ${JSON.stringify(routes)} of ${receipts.length}`);
    expect(routes).toEqual(['routine:reference-1', 'repair:reference-1']);
    // A stored receipt (e.g. inside a method qualification) round-trips through the exact parser.
    for (const receipt of receipts) expect(parseGeneralImageModelReceipt(JSON.parse(JSON.stringify(receipt)))).toEqual(receipt);
  });

  it('names the approved reference photos on the planner row, not only on the image-service row', () => {
    const base = { plannerLabel: 'Planner model', plannerPaidLimit: null, imageServiceActive: true, serviceLabel: 'Image model' } as const;
    const withRef = describeGeneralImageSendRecipients({ ...base, approvedReferenceNames: ['Post'] });
    const without = describeGeneralImageSendRecipients(base);
    console.info(`refplanner copy: "${withRef.plannerSentence}" / "${without.plannerSentence}"`);
    expect(withRef.plannerSentence).toMatch(/1 reference photo/);
    expect(without.plannerSentence).toBe('Your words, photo size, previews, close-ups, and names, places and colours of things in it.');
    // Words only: the planner sees no photo and no reference.
    expect(withRef.plannerWordsOnlySentence).not.toMatch(/reference/);
    // Off image service: no approval exists, so no reference goes to the planner either.
    expect(describeGeneralImageSendRecipients({ ...base, imageServiceActive: false, approvedReferenceNames: ['Post'] }).plannerSentence).toBe('Your words, photo size, previews, close-ups, and names, places and colours of things in it.');
  });
});

const MAIN_NONE_PLAN = 'a8115fc332fa0d77';
const MAIN_NONE_REPAIR = '9eef6d35014ab317';
const MAIN_UNAPPROVED_PLAN = '4d017906f65bf0da';
const MAIN_UNAPPROVED_REPAIR = '8981918082e48864';
const MAIN_UNSHARED_PLAN = '88226a628a7ccbea';
const MAIN_UNSHARED_REPAIR = 'absent';
