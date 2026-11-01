import { afterEach, describe, expect, it, vi } from 'vitest';
import { sha256Blob } from '@/lib/automation/core/digest';
import type { CheckedGeneralImageCohortOriginals, GeneralImageCohortProjectTicket, GeneralImageCohortSnapshot } from '@/lib/automation/generalImage/cohortStoreTypes';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation } from '@/lib/automation/generalImage/methodProtocol';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import { digestGeneralImagePixelBytes } from '@/lib/automation/generalImage/pixelDigest';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodeRgba8Png } from '@/lib/image/pngDecoder';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { prepareCohortSubsetInput, readCohortSubsetDraft } from './cohortSubsetPrepare';

const budgets = { modelMicros: 1000, imageMicros: 0, totalMicros: 1000 };
const definition: GeneralImageMethodVersion['definition'] = { schema: 'general-image-method-v1', name: 'Tone', purpose: 'Adjust tone',
  appliesWhen: 'A photo is present', excludes: '', guidance: '', referenceSlots: [],
  parameters: [{ name: 'strength', type: 'number', min: 0, max: 1, default: 0.5 }], artifact: { kind: 'python', program: 'def edit(images, context): pass' } };
const status: GeneralImageWorkerStatus = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'test',
  providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null, cohortCapabilities: { version: 'general-image-cohort-v1', ready: true } };
function deferred() { let resolve!: () => void; const promise = new Promise<void>(done => { resolve = done; }); return { promise, resolve }; }
afterEach(() => vi.restoreAllMocks());

async function fixture() {
  const method: GeneralImageMethodVersion = { methodId: 'method-fresh', version: 1, contentDigest: await digestGeneralImageMethodDefinition(definition),
    parentDigest: null, definition, provenance: { model: 'test', route: 'repair' } };
  const fence = { projectId: 'project-1', cohortId: 'cohort-old', projectIncarnation: 'incarnation', forgetEpoch: null, eraseEpoch: null, cohortEpoch: 'epoch', generation: 1 };
  const sources = await Promise.all([0, 1].map(async index => {
    const pixels = new Uint8Array([230 - index, 130, 70, 1, 33, 22, 11, 0]);
    const png = new Blob([Uint8Array.from(encodeRgba8Png({ width: 2, height: 1, data: pixels })).buffer], { type: 'image/png' });
    return { itemId: `old-item-${index}`, name: `photo-${index}.png`, width: 2, height: 1, png,
      sourcePixelDigest: await digestGeneralImagePixelBytes(pixels), sourcePngDigest: await sha256Blob(png),
      invocation: { parameters: [{ name: 'strength', value: 0.2 + index / 10 }], referenceBindings: [] } };
  }));
  const originalData: Pick<CheckedGeneralImageCohortOriginals, Extract<keyof CheckedGeneralImageCohortOriginals, string>> = { fence, manifestDigest: 'a'.repeat(64), goal: 'Warm the originals', sourceMethodDigest: method.contentDigest,
    items: sources.map(source => ({ itemId: source.itemId, expectedRevision: 4, sourcePixelDigest: source.sourcePixelDigest, sourcePngDigest: source.sourcePngDigest })), sources };
  // The mocked store supplies the opaque token; its public source fields stay type checked.
  const originals = originalData as CheckedGeneralImageCohortOriginals;
  const snapshot: GeneralImageCohortSnapshot = { fence, manifestDigest: originals.manifestDigest, createdAt: 1, stopped: true,
    committedBytes: 100, reservedBytes: 0, reservedBudget: budgets,
    manifest: { cohortId: fence.cohortId, items: await Promise.all(sources.map(async source => ({ itemId: source.itemId, sourcePixelDigest: source.sourcePixelDigest,
      width: source.width, height: source.height, invocation: source.invocation, invocationDigest: await digestGeneralImageMethodInvocation(source.invocation) }))), method,
      goal: originals.goal, visualRequirements: [{ id: 'req-old', text: originals.goal }], sharePreviews: true, shareImageService: false,
      imageService: null, serviceContextDigest: null, routingPolicy: GENERAL_IMAGE_TEST_POLICY, budgets },
    items: sources.map(source => ({ itemId: source.itemId, revision: 4, state: 'needs-repair', sourcePixelDigest: source.sourcePixelDigest,
      sourcePngDigest: source.sourcePngDigest, width: source.width, height: source.height, name: source.name, thumbnail: null, resultThumbnail: null,
      identity: null, reviewReceiptId: null, reservedBytes: 0, reservedBudget: budgets, dispatched: true, opened: false, reason: 'repair-needed' })) };
  let current = true;
  const store = { readSubsetOriginals: vi.fn(async (): Promise<CheckedGeneralImageCohortOriginals | null> => originals), isSubsetOriginalsCurrent: vi.fn(async () => current) };
  const readInput = { snapshot, selectedItemIds: sources.map(source => source.itemId), store };
  const prepareInput = { projectId: fence.projectId, projectTicket: {} as GeneralImageCohortProjectTicket, goal: 'Use the revised goal', method,
    status, budgets, visualSharing: true, imageSharing: false, store };
  return { originals, snapshot, sources, store, readInput, prepareInput, invalidate: () => { current = false; } };
}

describe('fresh intake from retained originals', () => {
  it('normalizes selection to retained order, preserves exact alpha and keeps parameter values as editable drafts', async () => {
    const { originals, readInput, store, prepareInput } = await fixture();
    const draft = await readCohortSubsetDraft({ ...readInput, selectedItemIds: [...readInput.selectedItemIds].reverse() });
    expect(store.readSubsetOriginals).toHaveBeenCalledWith({ fence: originals.fence, manifestDigest: originals.manifestDigest, items: originals.items });
    expect(draft?.goal).toBe(originals.goal);
    expect(draft?.sourceMethodDigest).toBe(originals.sourceMethodDigest);
    expect(draft?.values).toEqual(originals.sources.map(source => ({ strength: source.invocation.parameters[0]!.value })));
    for (const [index, source] of draft!.sources.entries()) {
      expect(source.itemId).not.toBe(originals.sources[index]!.itemId);
      expect((await decodeRgba8Png(new Uint8Array(await source.sourcePng.arrayBuffer()))).data)
        .toEqual((await decodeRgba8Png(new Uint8Array(await originals.sources[index]!.png.arrayBuffer()))).data);
    }
    const prepared = await prepareCohortSubsetInput({ ...prepareInput, draft: draft!, sources: draft!.sources, values: [{ strength: 0.9 }, { strength: 0.8 }] });
    expect(prepared?.checkedOriginals).toBe(originals);
    expect(prepared?.projectTicket).toBe(prepareInput.projectTicket);
    expect(prepared?.manifest.cohortId).not.toBe(originals.fence.cohortId);
    expect(prepared?.manifest.goal).toBe(prepareInput.goal);
    expect(prepared?.manifest.items[0]?.invocation.parameters).toEqual([{ name: 'strength', value: 0.9 }]);
    expect(prepared?.manifest.method).toBe(prepareInput.method);
  });

  it('rejects empty, duplicate, unknown and unavailable selections before preparing sources', async () => {
    const { readInput, store } = await fixture();
    for (const selectedItemIds of [[], ['old-item-0', 'old-item-0'], ['missing']]) expect(await readCohortSubsetDraft({ ...readInput, selectedItemIds })).toBeNull();
    expect(store.readSubsetOriginals).not.toHaveBeenCalled();
    store.readSubsetOriginals.mockResolvedValueOnce(null);
    expect(await readCohortSubsetDraft(readInput)).toBeNull();
  });

  it('prepares historical originals with a fresh current worker policy and the exact source method digest as draft metadata', async () => {
    const { originals, snapshot, readInput, prepareInput } = await fixture();
    const { plannerProvider: _provider, plannerAdapterRevision: _revision, ...oldPolicy } = snapshot.manifest.routingPolicy;
    const historical = { ...snapshot, manifest: { ...snapshot.manifest, routingPolicy: oldPolicy } };
    const draft = (await readCohortSubsetDraft({ ...readInput, snapshot: historical }))!;
    expect(draft.sourceMethodDigest).toBe(originals.sourceMethodDigest);
    const prepared = await prepareCohortSubsetInput({ ...prepareInput, draft, sources: draft.sources, values: draft.values });
    expect(prepared?.manifest.routingPolicy).toBe(prepareInput.status.modelRouting);
    expect(prepared?.manifest.routingPolicy).toHaveProperty('plannerProvider');
    expect(prepared?.manifest.routingPolicy).toHaveProperty('plannerAdapterRevision');
    expect(prepared?.manifest.cohortId).not.toBe(historical.manifest.cohortId);
  });

  it('rejects a source deleted or changed while retained files are being prepared', async () => {
    const { readInput, invalidate } = await fixture();
    const entered = deferred(); const gate = deferred();
    const original = crypto.subtle.digest.bind(crypto.subtle);
    vi.spyOn(crypto.subtle, 'digest').mockImplementationOnce(async (...args) => { entered.resolve(); await gate.promise; return original(...args); });
    const pending = readCohortSubsetDraft(readInput); await entered.promise; invalidate(); gate.resolve();
    expect(await pending).toBeNull();
  });

  it('rejects forged drafts, project changes, reordered sources and stale drafts before fresh admission', async () => {
    const { readInput, prepareInput, invalidate } = await fixture();
    const draft = (await readCohortSubsetDraft(readInput))!;
    const base = { ...prepareInput, draft, sources: draft.sources, values: draft.values };
    expect(await prepareCohortSubsetInput({ ...base, draft: { ...draft } })).toBeNull();
    expect(await prepareCohortSubsetInput({ ...base, projectId: 'other' })).toBeNull();
    expect(await prepareCohortSubsetInput({ ...base, sources: [...draft.sources].reverse() })).toBeNull();
    expect(await prepareCohortSubsetInput({ ...base, sources: [{ ...draft.sources[0]!, sourcePixelDigest: 'f'.repeat(64) }, draft.sources[1]!] })).toBeNull();
    expect(await prepareCohortSubsetInput({ ...base, visualSharing: false })).toBeNull();
    invalidate(); expect(await prepareCohortSubsetInput(base)).toBeNull();
  });

  it('rechecks originals after asynchronous manifest preparation', async () => {
    const { readInput, prepareInput, invalidate } = await fixture();
    const draft = (await readCohortSubsetDraft(readInput))!;
    const entered = deferred(); const gate = deferred();
    const original = crypto.subtle.digest.bind(crypto.subtle);
    vi.spyOn(crypto.subtle, 'digest').mockImplementationOnce(async (...args) => { entered.resolve(); await gate.promise; return original(...args); });
    const pending = prepareCohortSubsetInput({ ...prepareInput, draft, sources: draft.sources, values: draft.values });
    await entered.promise; invalidate(); gate.resolve();
    expect(await pending).toBeNull();
  });
});
