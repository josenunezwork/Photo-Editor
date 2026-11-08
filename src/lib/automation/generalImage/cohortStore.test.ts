import { createGeneralImageQualityReviewContext } from './qualityEvidenceClient';
import { createGeneralImagePreview, encodeGeneralImagePixels } from './pixels';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA } from './qualityEvidenceTypes';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sha256Blob } from '@/lib/automation/core/digest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodeRgba8Png } from '@/lib/image/pngDecoder';
import { clearCreativeExampleDataV1, deleteProject, deleteProjectWithTileIntegrity, loadProjectStrict, runImageCohortTransaction, runImageMethodTransaction, saveProject } from '@/lib/library/libraryDb';
import { forgetProjectContextV1 } from '@/lib/library/creativeContinuityDb';
import { setResourceScope } from '@/lib/platform/resourceScope';
import { generalImageCohortStore as store, minimumGeneralImageCohortOutputBytes } from './cohortStore';
import { cohortRecordKey, cohortQuotaUsage, cohortStoredUsage, GENERAL_IMAGE_COHORT_QUOTA_BYTES, GENERAL_IMAGE_COHORT_STORE } from '@/lib/library/imageCohortSchema';
import type { CheckedGeneralImageCohortOriginals, GeneralImageCohortCreateInput, GeneralImageCohortItemCommit, GeneralImageCohortLease, GeneralImageCohortSnapshot, GeneralImageCohortStoredItem } from './cohortStoreTypes';
import type { GeneralImageCohortManifest, GeneralImageStoredCohortManifest, GeneralImageCohortResultIdentity } from './cohortTypes';
import { digestGeneralImageCohortManifest, digestGeneralImageCohortVisualRequirements } from './cohortProtocol';
import { deleteProjectMethod, listProjectMethods, saveProjectMethod } from './methodLibrary';
import { issueGeneralImageMethodRegionPreparationSummary } from './methodRegionPreparationProtocol';
import type { GeneralImageMethodRegionPreparationSummary } from './methodRegionPreparationTypes';
import { GENERAL_IMAGE_COHORT_SELECTION_SCHEMA, GENERAL_IMAGE_COHORT_SELECTION_SHEET_SCHEMA, GENERAL_IMAGE_COHORT_SELECTION_SHEET_LIMITS } from './cohortSelectionTypes';
import { digestGeneralImageCohortSelectionDecision, digestGeneralImageCohortSelectionSheet, isIssuedGeneralImageCohortSelectionResult, issueGeneralImageCohortSelectionResult } from './cohortSelectionProtocol';
import { digestGeneralImageImageServiceContext } from './imageServiceContext';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation } from './methodProtocol';
import type { GeneralImageMethodDefinition } from './methodTypes';
import { digestGeneralImagePixelBytes } from './pixelDigest';
import { digestGeneralImageMethodQualificationScope, issueGeneralImageMethodQualification } from './methodQualification';
import { parseGeneralImageCohortAdmission } from './cohortProtocol';
import { parseGeneralImageStoredCohortManifest, readGeneralImageCohortPolicyIdentity } from './cohortHistory';
import { GENERAL_IMAGE_PROTOCOL } from './types';

const policy = { policyId: 'a'.repeat(64), plannerProvider: 'openai' as const, plannerAdapterRevision: 'openai-responses-v1' as const, routine: { model: 'routine', maxCostMicrosPerCall: 10 }, repair: { model: 'repair', maxCostMicrosPerCall: 20 }, critic: { model: 'critic', maxCostMicrosPerCall: 10 }, 'expert-critic': { model: 'expert', maxCostMicrosPerCall: 20 }, maxRepairCallsPerTask: 8, maxConcurrentModelCalls: 4, maxInputTokens: 64000, maxOutputTokens: 8192 };
const definition = { schema: 'general-image-method-v1', name: 'Tint', purpose: 'Tint the photo', appliesWhen: 'Photo suitable', excludes: '', guidance: '', parameters: [], referenceSlots: [], artifact: { kind: 'python', program: 'def edit(images, context): pass' } } satisfies GeneralImageMethodDefinition;
const sourceBytes = new Uint8Array([240, 130, 20, 1, 120, 45, 200, 0]);
const resultBytes = new Uint8Array([140, 30, 20, 1, 20, 145, 200, 0]);
const png = (data: Uint8Array): Blob => new Blob([new Uint8Array(encodeRgba8Png({ width: 2, height: 1, data }))], { type: 'image/png' });
const budget = { modelMicros: 100, imageMicros: 0, totalMicros: 100 };
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
const project = (id = 'project', createdAt = 1) => ({ id, name: id, createdAt, updatedAt: createdAt, documents: [] });
let priorScope: string;
let lockNames: string[];
beforeEach(async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  const held = new Set<string>(); lockNames = [];
  vi.stubGlobal('navigator', { locks: { request: async <T>(name: string, _options: unknown, callback: (lock: object | null) => Promise<T>): Promise<T> => {
    if (typeof _options === 'function') return (_options as () => Promise<T>)();
    lockNames.push(name);
    if (held.has(name)) return callback(null);
    held.add(name); try { return await callback({ name }); } finally { held.delete(name); }
  } } });
  priorScope = setResourceScope('cohort-test');
  await saveProject(project()); await saveProject(project('other'));
});
afterEach(() => { setResourceScope(priorScope); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
async function fixture(cohortId = 'cohort-1', projectId = 'project', itemCount = 1, imageMethod = false): Promise<GeneralImageCohortCreateInput> {
  const invocation = { parameters: [], referenceBindings: [] };
  const selectedDefinition: GeneralImageMethodDefinition = imageMethod ? { ...definition, schema: 'general-image-method-v2', artifact: { kind: 'image-service', target: 'task-allowed-area', promptParts: [{ kind: 'literal', text: 'Tint the fabric.' }] } } : definition;
  const imageService = imageMethod ? { provider: 'gemini', model: 'image-model', executionRevision: 'gemini-png-v1', maxCostMicrosPerCall: 400 } : null;
  const serviceContextDigest = imageService ? await digestGeneralImageImageServiceContext(imageService) : null;
  const method = { methodId: 'method-1', version: 1, contentDigest: await digestGeneralImageMethodDefinition(selectedDefinition), parentDigest: null, definition: selectedDefinition, provenance: { model: 'sol', route: 'repair' as const } };
  const selected = await listProjectMethods(projectId);
  if (selected.status !== 'ready') throw new Error('Missing method fence.');
  const sourceDigest = await digestGeneralImagePixelBytes(sourceBytes);
  const qualification = issueGeneralImageMethodQualification({ schema: 'general-image-method-qualification-v1', methodContentDigest: method.contentDigest, serviceContextDigest, scopeDigest: await digestGeneralImageMethodQualificationScope({ goal: 'Tint the photo', visualRequirements: [{ id: 'req-1', text: 'Visible tint' }] }), sourceDigest, candidateDigest: await digestGeneralImagePixelBytes(resultBytes), basis: 'human', expertReceipt: null });
  if (!qualification) throw new Error('Missing manual qualification fixture.');
  const saved = await saveProjectMethod(projectId, selected.fence, method, () => true, { basis: 'human', requirementCount: 1, sourceDigest, qualification, ...(serviceContextDigest ? { serviceContextDigest } : {}) });
  if (saved.status !== 'saved' && saved.status !== 'existing') throw new Error('Missing saved method.');
  const projectTicket = await store.captureProjectTicket(projectId, selected.fence);
  if (!projectTicket) throw new Error('Missing project ticket.');
  const items = [];
  const sources = [];
  for (let index = 0; index < itemCount; index += 1) {
    const bytes = new Uint8Array(sourceBytes); bytes[0] = bytes[0]! - index;
    const itemId = `item-${index + 1}`;
    items.push({ itemId, sourcePixelDigest: await digestGeneralImagePixelBytes(bytes), width: 2, height: 1, invocation: { parameters: [], referenceBindings: [] }, invocationDigest: await digestGeneralImageMethodInvocation(invocation) });
    sources.push({ itemId, name: `${itemId}.png`, sourcePng: png(bytes), thumbnail: null });
  }
  const manifest: GeneralImageCohortManifest = { cohortId, items, method, goal: 'Tint the photo', visualRequirements: [{ id: 'req-1', text: 'Visible tint' }], sharePreviews: true, shareImageService: imageMethod, imageService, serviceContextDigest, routingPolicy: policy, budgets: { modelMicros: 1000, imageMicros: imageMethod ? 1000 : 0, totalMicros: imageMethod ? 2000 : 1000 } };
  return { projectId, projectTicket, manifest, manifestDigest: await digestGeneralImageCohortManifest(manifest), sources };
}
async function working(input: GeneralImageCohortCreateInput, lease: GeneralImageCohortLease, dispatched = true, taskId?: string): Promise<GeneralImageCohortSnapshot> {
  let row: GeneralImageCohortSnapshot = await store.create(input, lease);
  row = await store.reserveItem({ fence: row.fence, itemId: 'item-1', expectedRevision: row.items[0]!.revision,
    ...(taskId ? { taskId } : {}), reservedBytes: minimumGeneralImageCohortOutputBytes(2, 1, { preparationOverlay: input.manifest.method.definition.regionPreparation !== undefined }), budget }, lease);
  if (dispatched) row = await store.markDispatched({ fence: row.fence, itemId: 'item-1', expectedRevision: row.items[0]!.revision }, lease);
  return row;
}
async function accepted(row: GeneralImageCohortSnapshot): Promise<GeneralImageCohortItemCommit> {
  const resultPng = png(resultBytes);
  const identity: GeneralImageCohortResultIdentity = { cohortId: row.fence.cohortId, itemId: 'item-1', manifestDigest: row.manifestDigest,
    sourcePixelDigest: row.items[0]!.sourcePixelDigest, candidatePixelDigest: await digestGeneralImagePixelBytes(resultBytes), candidatePngDigest: await sha256Blob(resultPng),
    methodContentDigest: row.manifest.method.contentDigest, invocationDigest: row.manifest.items[0]!.invocationDigest,
    visualRequirementsDigest: await digestGeneralImageCohortVisualRequirements(row.manifest.visualRequirements) };
  return { fence: row.fence, itemId: 'item-1', expectedRevision: row.items[0]!.revision, state: 'ready', resultPng, identity, reviewReceiptId: 'c'.repeat(64) };
}
const usage = () => runImageCohortTransaction('project', 'readonly', (_incarnation, rows) => cohortQuotaUsage(rows));
async function representativeInput(): Promise<GeneralImageCohortCreateInput> {
  const input = await fixture('cohort-1', 'project', 2); const geometry = GENERAL_IMAGE_COHORT_SELECTION_SHEET_LIMITS;
  const sheet = { version: GENERAL_IMAGE_COHORT_SELECTION_SHEET_SCHEMA, width: geometry.columns * geometry.cellWidth, height: geometry.cellHeight,
    pngSha256: 'd'.repeat(64), cells: input.manifest.items.map((item, index) => ({ index, sourcePixelDigest: item.sourcePixelDigest,
      sourceWidth: item.width, sourceHeight: item.height, x: index * geometry.cellWidth, y: 0, width: geometry.cellWidth, height: geometry.cellHeight })) };
  const canarySelectionPolicy = { kind: 'representative' as const, version: GENERAL_IMAGE_COHORT_SELECTION_SCHEMA, sheet,
    sheetDigest: await digestGeneralImageCohortSelectionSheet(sheet), routingPolicyId: input.manifest.routingPolicy.policyId,
    model: input.manifest.routingPolicy.routine.model, modelCeilingMicros: input.manifest.routingPolicy.routine.maxCostMicrosPerCall };
  const manifest = { ...input.manifest, canarySelectionPolicy };
  return { ...input, manifest, manifestDigest: await digestGeneralImageCohortManifest(manifest), selectionSheetPng: new Uint8Array([1, 2, 3]) };
}
async function holdSelection(row: GeneralImageCohortSnapshot, lease: GeneralImageCohortLease) {
  if (!row.selection) throw new Error('Missing selection state.');
  return store.reserveSelection({ fence: row.fence, expectedRevision: row.selection.revision, admissionId: 'parent-admission', stillAuthorized: () => true }, lease);
}
async function selectedResult(row: GeneralImageCohortSnapshot, chosenIndex = 1, fallback = false) {
  if (row.selection?.status !== 'selecting') throw new Error('Missing selection reservation.');
  const reservation = row.selection.reservation;
  const decision = fallback ? { kind: 'unsupported' as const, chosenIndex: null, reason: 'No clear representative' }
    : { kind: 'chosen' as const, chosenIndex, reason: 'Representative lighting', groups: [{ label: 'Samples', indexes: row.items.map((_item, index) => index) }] };
  const receipt = { ...reservation, schema: GENERAL_IMAGE_COHORT_SELECTION_SCHEMA, selectionId: 'selection-1',
    chosenIndex: fallback ? 0 : chosenIndex, chosenItemId: row.items[fallback ? 0 : chosenIndex]!.itemId,
    selectionKind: fallback ? 'first-photo-fallback' : 'model-choice', fallbackReason: fallback ? 'unsupported' : null,
    decisionDigest: await digestGeneralImageCohortSelectionDecision(decision), modelReceipt: { taskId: 'selection-1', intentEpoch: 0,
      policyId: reservation.routingPolicyId, route: 'routine', model: reservation.model, reservedMicros: reservation.reservedMicros,
      usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: reservation.reservedMicros } } };
  const result = issueGeneralImageCohortSelectionResult({ status: 'selected', receipt, decision }, row.items.length);
  if (!result) throw new Error('Invalid selection result fixture.');
  return result;
}

describe('representative selection storage and parent accounting', () => {
  it('retains ready QA against the reserved child and explicitly omits oversized diagnostics without losing accepted output', async () => {
    for (const oversized of [false, true]) {
      const input = await fixture(oversized ? 'cohort-large' : 'cohort-quality');
      await store.withLease(input.manifest.cohortId, async lease => {
        let row = await working(input, lease, true, 'task-quality'); const ready = await accepted(row);
        const previews = [await createGeneralImagePreview(encodeGeneralImagePixels(2, 1, sourceBytes)!, 'source', 'source'), await createGeneralImagePreview(encodeGeneralImagePixels(2, 1, resultBytes)!, 'candidate', 'candidate')];
        const qualityReviewContext = (await createGeneralImageQualityReviewContext({ taskId: 'task-quality', intentEpoch: 0, reviewUnitId: 'candidate', sourceSha256: ready.identity!.sourcePixelDigest, candidateSha256: ready.identity!.candidatePixelDigest, sourceWidth: 2, sourceHeight: 1 }, previews, [{ viewId: 'source-view', previewIndex: 0, kind: 'individual-full' }, { viewId: 'candidate-view', previewIndex: 1, kind: 'individual-full' }]))!;
        const observation = oversized ? `${'\u0000'.repeat(399)}x` : 'The legitimate product detail remains.';
        const finding = { requirementId: 'req-1', viewIds: ['source-view', 'candidate-view'], bbox: { x: 0, y: 0, width: 1, height: 1 }, category: 'assembly' as const, sourceObservation: observation, candidateObservation: observation, origin: 'intentional-or-valid' as const, disposition: 'nonissue' as const, severity: 'none' as const, confidence: 'high' as const, suggestedIntervention: 'none' as const };
        const qualityEvidence = { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, viewSetDigest: qualityReviewContext.viewSetDigest, findings: Array.from({ length: oversized ? 12 : 1 }, () => finding) };
        await expect(store.commitItem({ ...ready, stillAuthorized: () => true, qualityEvidence, qualityReviewContext: { ...qualityReviewContext, taskId: 'wrong-child' } }, lease)).rejects.toMatchObject({ reason: 'invalid' });
        row = await store.commitItem({ ...ready, stillAuthorized: () => true, qualityEvidence, qualityReviewContext }, lease);
        expect(row.items[0]).toMatchObject({ state: 'ready', taskId: 'task-quality', identity: ready.identity });
        const persisted = await store.read('project', input.manifest.cohortId);
        if (oversized) { expect(persisted!.items[0]).toMatchObject({ qualityEvidenceOmission: 'metadata-limit' }); expect(persisted!.items[0]).not.toHaveProperty('qualityEvidence'); }
        else { expect(persisted!.items[0]?.qualityEvidence).toEqual(qualityEvidence); expect(persisted!.items[0]?.qualityReviewContext).toEqual(qualityReviewContext); }
      });
    }
  });

  it('preserves first-photo records without injecting policy, selection state or preview bytes', async () => {
    const input = await fixture();
    await store.withLease('cohort-1', async lease => {
      const row = await store.create(input, lease);
      expect(row).not.toHaveProperty('selection'); expect(row.manifest).not.toHaveProperty('canarySelectionPolicy');
      await runImageCohortTransaction('project', 'readonly', (_identity, rows) => {
        const raw = rows.find(value => typeof value === 'object' && value !== null && 'id' in value && value.id === cohortRecordKey('project', 'cohort-1'));
        expect(raw).not.toHaveProperty('selection'); expect(raw).not.toHaveProperty('selectionSheetPng');
      });
      expect(await digestGeneralImageCohortManifest((await store.read('project', 'cohort-1'))!.manifest)).toBe(input.manifestDigest);
    });
  });

  it('holds the parent model ceiling once before selection and freezes the exact chosen member without persisting sheet pixels', async () => {
    await store.withLease('cohort-1', async lease => {
      let row: GeneralImageCohortSnapshot = await store.create(await representativeInput(), lease);
      const reserveChild = (itemId: string) => store.reserveItem({ fence: row.fence, itemId, expectedRevision: 1, budget,
        reservedBytes: minimumGeneralImageCohortOutputBytes(2, 1) }, lease);
      await expect(reserveChild('item-1')).rejects.toMatchObject({ reason: 'stale' });
      row = await holdSelection(row, lease);
      expect(row.reservedBudget).toEqual({ modelMicros: 10, imageMicros: 0, totalMicros: 10 });
      expect(row.selectionReservedBytes).toBe(64 * 1024); expect(row.reservedBytes).toBe(64 * 1024);
      await expect(reserveChild('item-1')).rejects.toMatchObject({ reason: 'stale' });
      const result = await selectedResult(row);
      row = await store.recordSelection({ fence: row.fence, expectedRevision: row.selection!.revision, result, stillAuthorized: () => true }, lease);
      expect(row.selection).toMatchObject({ status: 'selected', revision: 3, receipt: { chosenItemId: 'item-2', chosenIndex: 1 } });
      expect(row).not.toHaveProperty('selectionReservedBytes'); expect(row.reservedBytes).toBe(0);
      await expect(reserveChild('item-1')).rejects.toMatchObject({ reason: 'stale' });
      row = await reserveChild('item-2'); expect(row.reservedBudget.modelMicros).toBe(110);
      await expect(store.recordSelection({ fence: row.fence, expectedRevision: 2, result, stillAuthorized: () => true }, lease)).rejects.toMatchObject({ reason: 'stale' });
      const restored = (await store.read('project', 'cohort-1'))!;
      if (restored.selection?.status !== 'selected') throw new Error('Missing retained selection.');
      const { revision: _revision, ...inert } = restored.selection;
      expect(isIssuedGeneralImageCohortSelectionResult(inert)).toBe(false);
      expect(JSON.stringify(restored)).not.toContain('selectionSheetPng');
    });
  });

  it('keeps parent spend independent from child settlement and enforces the same combined allowance', async () => {
    await store.withLease('cohort-1', async lease => {
      let row = await holdSelection(await store.create(await representativeInput(), lease), lease);
      row = await store.recordSelection({ fence: row.fence, expectedRevision: row.selection!.revision, result: await selectedResult(row, 0), stillAuthorized: () => true }, lease);
      row = await store.reserveItem({ fence: row.fence, itemId: 'item-1', expectedRevision: 1,
        reservedBytes: minimumGeneralImageCohortOutputBytes(2, 1), budget: { modelMicros: 600, imageMicros: 0, totalMicros: 600 } }, lease);
      row = await store.markDispatched({ fence: row.fence, itemId: 'item-1', expectedRevision: row.items[0]!.revision }, lease);
      row = await store.commitItem({ ...await accepted(row), retainedBudget: { modelMicros: 20, imageMicros: 0, totalMicros: 20 }, stillAuthorized: () => true }, lease);
      expect(row.reservedBudget).toEqual({ modelMicros: 30, imageMicros: 0, totalMicros: 30 });
      await expect(store.reserveItem({ fence: row.fence, itemId: 'item-2', expectedRevision: 1, reservedBytes: minimumGeneralImageCohortOutputBytes(2, 1),
        budget: { modelMicros: 980, imageMicros: 0, totalMicros: 980 } }, lease)).rejects.toMatchObject({ reason: 'quota' });
      row = await store.reserveItem({ fence: row.fence, itemId: 'item-2', expectedRevision: 1, reservedBytes: minimumGeneralImageCohortOutputBytes(2, 1),
        budget: { modelMicros: 970, imageMicros: 0, totalMicros: 970 } }, lease);
      expect(row.reservedBudget.totalMicros).toBe(1000);
    });
  });

  it('retains charged uncertainty and observed overage in full while blocking all children and future selection', async () => {
    await store.withLease('cohort-1', async lease => {
      let row = await holdSelection(await store.create(await representativeInput(), lease), lease);
      if (row.selection?.status !== 'selecting') throw new Error('Missing held selection.');
      const result = issueGeneralImageCohortSelectionResult({ status: 'blocked', reason: 'accounting-uncertain', dispatch: 'dispatched',
        reservation: { ...row.selection.reservation, retainedMicros: 2000 } }, row.items.length)!;
      row = await store.recordSelection({ fence: row.fence, expectedRevision: row.selection.revision, result, stillAuthorized: () => true }, lease);
      expect(row.stopped).toBe(true); expect(row.reservedBudget.totalMicros).toBe(2000);
      expect(row.items.every(item => item.state === 'unresolved')).toBe(true);
      expect((await store.read('project', 'cohort-1'))?.reservedBudget.totalMicros).toBe(2000);
      await expect(store.reserveItem({ fence: row.fence, itemId: 'item-1', expectedRevision: row.items[0]!.revision, budget,
        reservedBytes: minimumGeneralImageCohortOutputBytes(2, 1) }, lease)).rejects.toMatchObject({ reason: 'stale' });
      await expect(holdSelection(row, lease)).rejects.toMatchObject({ reason: 'stale' });
    });
  });

  it('records a conclusive first-photo fallback truthfully without changing membership or the method', async () => {
    const input = await representativeInput();
    await store.withLease('cohort-1', async lease => {
      let row = await holdSelection(await store.create(input, lease), lease);
      row = await store.recordSelection({ fence: row.fence, expectedRevision: row.selection!.revision, result: await selectedResult(row, 0, true), stillAuthorized: () => true }, lease);
      expect(row.selection).toMatchObject({ status: 'selected', receipt: { selectionKind: 'first-photo-fallback', chosenItemId: 'item-1', fallbackReason: 'unsupported' } });
      expect(row.manifest.method).toEqual(input.manifest.method); expect(row.manifest.items).toEqual(input.manifest.items);
      expect(row.reservedBudget.totalMicros).toBe(10);
    });
  });

  it('refuses reconstructed and mismatched receipts, and concurrent reservation or choice replacement', async () => {
    await store.withLease('cohort-1', async lease => {
      const initial = await store.create(await representativeInput(), lease);
      const reserves = await Promise.allSettled([holdSelection(initial, lease), holdSelection(initial, lease)]);
      expect(reserves.filter(result => result.status === 'fulfilled')).toHaveLength(1);
      let row = (await store.read('project', 'cohort-1'))!;
      const result = await selectedResult(row);
      await expect(store.recordSelection({ fence: row.fence, expectedRevision: row.selection!.revision, result: { ...result }, stillAuthorized: () => true }, lease)).rejects.toMatchObject({ reason: 'invalid' });
      if (result.status !== 'selected') throw new Error('Missing chosen fixture.');
      const mismatched = issueGeneralImageCohortSelectionResult({ ...result, receipt: { ...result.receipt, admissionId: 'different-parent' } }, row.items.length)!;
      await expect(store.recordSelection({ fence: row.fence, expectedRevision: row.selection!.revision, result: mismatched, stillAuthorized: () => true }, lease)).rejects.toMatchObject({ reason: 'invalid' });
      const choices = await Promise.allSettled([result, await selectedResult(row, 0)].map(result => store.recordSelection({ fence: row.fence,
        expectedRevision: row.selection!.revision, result, stillAuthorized: () => true }, lease)));
      expect(choices.filter(result => result.status === 'fulfilled')).toHaveLength(1);
      row = (await store.read('project', 'cohort-1'))!; expect(row.selection?.status).toBe('selected');
      expect(row.reservedBudget.totalMicros).toBe(10);
    });
  });

  it('rejects a late choice after Stop while retaining its uncertain parent charge', async () => {
    await store.withLease('cohort-1', async lease => {
      const row = await holdSelection(await store.create(await representativeInput(), lease), lease); const result = await selectedResult(row);
      const entered = deferred<void>(); const gate = deferred<void>(); const original = crypto.subtle.digest.bind(crypto.subtle);
      vi.spyOn(crypto.subtle, 'digest').mockImplementation(async (...args) => { entered.resolve(); await gate.promise; return original(...args); });
      const pending = store.recordSelection({ fence: row.fence, expectedRevision: row.selection!.revision, result, stillAuthorized: () => true }, lease);
      await entered.promise; const stopped = await store.stop(row.fence, lease); gate.resolve();
      await expect(pending).rejects.toMatchObject({ reason: 'stale' });
      expect(stopped.selection).toMatchObject({ status: 'blocked', reason: 'stopped', dispatch: 'unknown' });
      expect(stopped.reservedBudget.totalMicros).toBe(10);
      expect(stopped.reservedBytes).toBe(0); expect(stopped).not.toHaveProperty('selectionReservedBytes');
    });
  });

  it('reserves compact response storage before the parent call and refuses when device capacity cannot hold it', async () => {
    await store.withLease('cohort-1', async lease => {
      const row = await store.create(await representativeInput(), lease);
      await store.withLease('cohort-other', async otherLease => {
        const other = await store.create(await fixture('cohort-other', 'other'), otherLease); const before = await usage();
        await store.reserveItem({ fence: other.fence, itemId: 'item-1', expectedRevision: 1, budget,
          reservedBytes: GENERAL_IMAGE_COHORT_QUOTA_BYTES - before.committedBytes - 32 * 1024 }, otherLease);
        await expect(holdSelection(row, lease)).rejects.toMatchObject({ reason: 'quota' });
        const unchanged = (await store.read('project', 'cohort-1'))!;
        expect(unchanged.selection?.status).toBe('pending'); expect(unchanged.reservedBudget.totalMicros).toBe(0);
      });
    });
  });

  it('releases only an issued conclusive never-dispatched hold and still blocks children', async () => {
    await store.withLease('cohort-1', async lease => {
      let row = await holdSelection(await store.create(await representativeInput(), lease), lease);
      if (row.selection?.status !== 'selecting') throw new Error('Missing selection hold.');
      const result = issueGeneralImageCohortSelectionResult({ status: 'blocked', reason: 'provider-unavailable', dispatch: 'not-dispatched',
        reservation: { ...row.selection.reservation, retainedMicros: 0 } }, row.items.length)!;
      row = await store.recordSelection({ fence: row.fence, expectedRevision: row.selection.revision, result, stillAuthorized: () => true }, lease);
      expect(row.stopped).toBe(true); expect(row.reservedBudget.totalMicros).toBe(0);
      expect(row.selection).toMatchObject({ status: 'blocked', dispatch: 'not-dispatched' });
    });
  });

  it('keeps recovered selection inert and quarantines the old owner without resending or changing its chosen member', async () => {
    let selected!: GeneralImageCohortSnapshot;
    await store.withLease('cohort-1', async lease => {
      const held = await holdSelection(await store.create(await representativeInput(), lease), lease);
      selected = await store.recordSelection({ fence: held.fence, expectedRevision: held.selection!.revision, result: await selectedResult(held), stillAuthorized: () => true }, lease);
    });
    await store.withLease('cohort-1', async lease => {
      await expect(store.reserveItem({ fence: selected.fence, itemId: 'item-2', expectedRevision: 1, budget,
        reservedBytes: minimumGeneralImageCohortOutputBytes(2, 1) }, lease)).rejects.toMatchObject({ reason: 'stale' });
      const quarantined = (await store.quarantineInflight('project', 'cohort-1', lease))!;
      expect(quarantined.stopped).toBe(true); expect(quarantined.selection).toEqual(selected.selection);
      expect(quarantined.reservedBudget.totalMicros).toBe(10);
    });
  });

  it.each(['forget', 'delete'] as const)('refuses a retained worker result after project %s without recreating the set', async action => {
    await store.withLease('cohort-1', async lease => {
      const row = await holdSelection(await store.create(await representativeInput(), lease), lease); const result = await selectedResult(row);
      if (action === 'forget') await forgetProjectContextV1({ projectId: 'project', expectedProjectRevision: 1 });
      if (action === 'delete') { await deleteProject('project'); await saveProject(project('project', 2)); }
      await expect(store.recordSelection({ fence: row.fence, expectedRevision: row.selection!.revision, result, stillAuthorized: () => true }, lease)).rejects.toMatchObject({ reason: 'stale' });
      expect(await store.list('project')).toEqual([]);
    });
  });

  it('checks retained advisory decision hashes without treating hints as execution evidence', async () => {
    await store.withLease('cohort-1', async lease => {
      const held = await holdSelection(await store.create(await representativeInput(), lease), lease);
      await store.recordSelection({ fence: held.fence, expectedRevision: held.selection!.revision, result: await selectedResult(held), stillAuthorized: () => true }, lease);
      await runImageCohortTransaction('project', 'readwrite', (_identity, rows, objectStore) => {
        const raw = rows.find(value => typeof value === 'object' && value !== null && 'id' in value && value.id === cohortRecordKey('project', 'cohort-1')) as
          Record<string, unknown> & { selection: { decision: object } };
        const changed = { ...raw, selection: { ...raw.selection, decision: { ...raw.selection.decision, reason: 'Tampered advice' } } };
        const actual = cohortStoredUsage(changed); objectStore.put({ ...changed, committedBytes: actual.committedBytes, reservedBytes: actual.reservedBytes });
      });
      await expect(store.list('project')).rejects.toMatchObject({ reason: 'corrupt' });
    });
  });
});
const preparationModel = { modelId: 'sam-3.1', checkpointSha256: '1'.repeat(64), executionRevision: 'sam31-text-v1' };
function preparedSummary(manifest: GeneralImageCohortManifest): GeneralImageMethodRegionPreparationSummary {
  const preparation = issueGeneralImageMethodRegionPreparationSummary({ methodContentDigest: manifest.method.contentDigest,
    originalInvocationDigest: manifest.items[0]!.invocationDigest, resolvedInvocationDigest: 'b'.repeat(64), sourceDigest: manifest.items[0]!.sourcePixelDigest,
    sourceSha256: manifest.items[0]!.sourcePixelDigest, protectionDigest: null, effectiveMaskSha256: 'c'.repeat(64), model: preparationModel, completedOperations: 1, proofRevision: 'sam-support-reuse-v1', logicalOperations: 1, supportOrigin: 'computed', originPreparationId: 'cohort-computation', supportKey: '8'.repeat(64) });
  if (!preparation) throw new Error('Invalid preparation fixture.');
  return preparation;
}
async function regionalInput(): Promise<GeneralImageCohortCreateInput> {
  const input = await fixture(); const selected = await listProjectMethods('project');
  if (selected.status !== 'ready') throw new Error('Missing method fence.');
  await deleteProjectMethod('project', selected.fence, input.manifest.method.methodId, input.manifest.method.contentDigest);
  const regional: GeneralImageMethodDefinition = { ...definition, schema: 'general-image-method-v3', referenceSlots: [],
    artifact: { kind: 'python', program: 'def edit(images, context): pass' },
    regionPreparation: { kind: 'sam-text', model: preparationModel, queryParts: [{ kind: 'literal', text: 'fabric' }], matches: 'exactly-one', target: 'inside' } };
  const method = { ...input.manifest.method, definition: regional, contentDigest: await digestGeneralImageMethodDefinition(regional) };
  const manifest = { ...input.manifest, method }; const preparation = preparedSummary(manifest);
  const qualification = issueGeneralImageMethodQualification({ schema: 'general-image-method-qualification-v1', methodContentDigest: method.contentDigest,
    serviceContextDigest: null, scopeDigest: await digestGeneralImageMethodQualificationScope({ goal: manifest.goal, visualRequirements: manifest.visualRequirements }),
    sourceDigest: preparation.sourceDigest, candidateDigest: await digestGeneralImagePixelBytes(resultBytes), preparation, basis: 'human', expertReceipt: null });
  if (!qualification) throw new Error('Invalid prepared method qualification.');
  const refreshed = await listProjectMethods('project');
  if (refreshed.status !== 'ready') throw new Error('Missing refreshed method fence.');
  const saved = await saveProjectMethod('project', refreshed.fence, method, () => true,
    { basis: 'human', requirementCount: 1, sourceDigest: preparation.sourceDigest, qualification, preparation });
  if (saved.status !== 'saved') throw new Error('Missing prepared saved method.');
  return { ...input, projectTicket: (await store.captureProjectTicket('project', refreshed.fence))!, manifest, manifestDigest: await digestGeneralImageCohortManifest(manifest) };
}
async function preparedCommit(row: GeneralImageCohortSnapshot): Promise<GeneralImageCohortItemCommit> {
  const ready = await accepted(row); const preparation = preparedSummary(row.manifest as GeneralImageCohortManifest);
  return { ...ready, preparation, preparationOverlayThumbnail: png(resultBytes), identity: { ...ready.identity!, preparation }, stillAuthorized: () => true };
}

describe('compact preparation storage and display permits', () => {
  it('persists compact original/resolved provenance, counts its overlay, and issues revision-bound display tokens without retaining full masks', async () => {
    await store.withLease('cohort-1', async lease => {
      let row = await working(await regionalInput(), lease); const reserved = await usage();
      row = await store.commitItem(await preparedCommit(row), lease);
      const request = { fence: row.fence, itemId: 'item-1', expectedRevision: row.items[0]!.revision };
      const preparation = (await store.readPreparation(request))!;
      expect(preparation.overlayThumbnail?.size).toBeGreaterThan(0);
      expect(preparation.overlayPngDigest).toBe(await sha256Blob(preparation.overlayThumbnail!));
      expect(preparation.preparation.originalInvocationDigest).toBe(row.manifest.items[0]!.invocationDigest);
      expect(row.items[0]?.identity?.invocationDigest).toBe(row.manifest.items[0]!.invocationDigest);
      expect(row.items[0]?.identity?.preparation).toEqual(preparation.preparation);
      expect(preparation.preparation).not.toHaveProperty('targetRegionId'); expect(preparation.preparation).not.toHaveProperty('effectiveMask');
      expect(await store.isPreparationCurrent(preparation)).toBe(true);
      expect(await store.isPreparationCurrent({ ...preparation })).toBe(false);
      expect((await usage()).reservedBytes).toBe(0); expect((await usage()).committedBytes).toBeLessThan(reserved.committedBytes + reserved.reservedBytes);
      const stopped = await store.stop(row.fence, lease);
      expect(await store.isPreparationCurrent(preparation)).toBe(false);
      expect(await store.readPreparation({ ...request, fence: stopped.fence })).not.toBeNull();
      expect(await store.readReadyResult('project', 'cohort-1', 'item-1')).not.toBeNull();
    });
  });

  it('requires extra overlay reservation and refuses unissued or substituted preparation before committing a result', async () => {
    const input = await regionalInput();
    await store.withLease('cohort-1', async lease => {
      let row: GeneralImageCohortSnapshot = await store.create(input, lease);
      await expect(store.reserveItem({ fence: row.fence, itemId: 'item-1', expectedRevision: 1, budget,
        reservedBytes: minimumGeneralImageCohortOutputBytes(2, 1) }, lease)).rejects.toMatchObject({ reason: 'quota' });
      row = await store.reserveItem({ fence: row.fence, itemId: 'item-1', expectedRevision: 1, budget,
        reservedBytes: minimumGeneralImageCohortOutputBytes(2, 1, { preparationOverlay: true }) }, lease);
      row = await store.markDispatched({ fence: row.fence, itemId: 'item-1', expectedRevision: row.items[0]!.revision }, lease);
      const ready = await preparedCommit(row);
      await expect(store.commitItem({ ...ready, preparation: { ...ready.preparation! } }, lease)).rejects.toMatchObject({ reason: 'invalid' });
      for (const field of ['originalInvocationDigest', 'resolvedInvocationDigest', 'sourceDigest', 'sourceSha256', 'effectiveMaskSha256'] as const) {
        await expect(store.commitItem({ ...ready, identity: { ...ready.identity!, preparation: { ...ready.preparation!, [field]: 'f'.repeat(64) } } }, lease)).rejects.toMatchObject({ reason: 'invalid' });
      }
      const wrongModel = issueGeneralImageMethodRegionPreparationSummary({ ...ready.preparation!, model: { ...preparationModel, checkpointSha256: '2'.repeat(64) } })!;
      await expect(store.commitItem({ ...ready, preparation: wrongModel, identity: { ...ready.identity!, preparation: wrongModel } }, lease)).rejects.toMatchObject({ reason: 'invalid' });
      await expect(store.commitItem({ ...ready, preparationOverlayThumbnail: new Blob([new Uint8Array(300 * 1024)], { type: 'image/png' }) }, lease)).rejects.toMatchObject({ reason: 'invalid' });
      expect((await store.read('project', 'cohort-1'))?.items[0]?.state).toBe('working');
    });
  });

  it('retains prepared failure support without inventing a result or reusing a task handle', async () => {
    await store.withLease('cohort-1', async lease => {
      let row = await working(await regionalInput(), lease, false);
      row = await store.commitItem({ fence: row.fence, itemId: 'item-1', expectedRevision: row.items[0]!.revision,
        state: 'needs-repair', preparation: preparedSummary(row.manifest as GeneralImageCohortManifest), preparationOverlayThumbnail: png(resultBytes), stillAuthorized: () => true }, lease);
      const preparation = await store.readPreparation({ fence: row.fence, itemId: 'item-1', expectedRevision: row.items[0]!.revision });
      expect(preparation?.overlayThumbnail).not.toBeNull(); expect(preparation?.preparation.model).toEqual(preparationModel);
      expect(await store.readReadyResult('project', 'cohort-1', 'item-1')).toBeNull();
      expect(row.reservedBudget.totalMicros).toBe(0);
    });
  });

  it('fences a preparation commit delayed during overlay decoding after Stop', async () => {
    await store.withLease('cohort-1', async lease => {
      const row = await working(await regionalInput(), lease); const ready = await preparedCommit(row);
      const entered = deferred<void>(); const gate = deferred<void>(); const original = Blob.prototype.arrayBuffer;
      vi.spyOn(Blob.prototype, 'arrayBuffer').mockImplementation(async function (this: Blob) {
        if (this === ready.preparationOverlayThumbnail) { entered.resolve(); await gate.promise; }
        return original.call(this);
      });
      const pending = store.commitItem(ready, lease); await entered.promise;
      const stopped = await store.stop(row.fence, lease); gate.resolve();
      await expect(pending).rejects.toMatchObject({ reason: 'stale' });
      expect(stopped.items[0]?.preparation).toBeUndefined(); expect(stopped.reservedBudget).toEqual(budget);
    });
  });

  it('rejects a stored overlay whose pixels no longer match its digest', async () => {
    await store.withLease('cohort-1', async lease => {
      let row = await working(await regionalInput(), lease); row = await store.commitItem(await preparedCommit(row), lease);
      await runImageCohortTransaction('project', 'readwrite', (_identity, rows, objectStore) => {
        const raw = rows.find(value => typeof value === 'object' && value !== null && 'id' in value && value.id === cohortRecordKey('project', 'cohort-1')) as { items: readonly object[] };
        const changed = { ...raw, items: raw.items.map(item => ({ ...item, preparationOverlayThumbnail: png(sourceBytes) })) };
        const actual = cohortStoredUsage(changed); objectStore.put({ ...changed, committedBytes: actual.committedBytes, reservedBytes: actual.reservedBytes });
      });
      await expect(store.readPreparation({ fence: row.fence, itemId: 'item-1', expectedRevision: row.items[0]!.revision })).rejects.toMatchObject({ reason: 'corrupt' });
    });
  });
});
const subsetRequest = (row: GeneralImageCohortSnapshot) => ({ fence: row.fence, manifestDigest: row.manifestDigest,
  items: row.items.map(item => ({ itemId: item.itemId, expectedRevision: item.revision,
    sourcePixelDigest: item.sourcePixelDigest, sourcePngDigest: item.sourcePngDigest })) });
async function subsetInput(originals: CheckedGeneralImageCohortOriginals, cohortId = 'cohort-fresh'): Promise<GeneralImageCohortCreateInput> {
  const fresh = await fixture(cohortId, originals.fence.projectId, originals.sources.length);
  const manifest = { ...fresh.manifest, items: fresh.manifest.items.map((member, index) => ({ ...member, itemId: `fresh-item-${index + 1}`,
    sourcePixelDigest: originals.sources[index]!.sourcePixelDigest, width: originals.sources[index]!.width, height: originals.sources[index]!.height })) };
  return { ...fresh, checkedOriginals: originals, manifest, manifestDigest: await digestGeneralImageCohortManifest(manifest),
    sources: originals.sources.map((source, index) => ({ itemId: manifest.items[index]!.itemId, name: source.name, sourcePng: source.png, thumbnail: null })) };
}

async function retainHistoricalPolicy(row: GeneralImageCohortSnapshot): Promise<GeneralImageCohortSnapshot> {
  const { plannerProvider: _provider, plannerAdapterRevision: _revision, ...historicalPolicy } = row.manifest.routingPolicy;
  const manifest = { ...row.manifest, routingPolicy: historicalPolicy };
  return rewriteStoredManifest(row, manifest);
}
async function rewriteStoredManifest(row: GeneralImageCohortSnapshot, manifest: GeneralImageStoredCohortManifest): Promise<GeneralImageCohortSnapshot> {
  const manifestDigest = await digestGeneralImageCohortManifest(manifest);
  await runImageCohortTransaction(row.fence.projectId, 'readwrite', (_incarnation, rows, objectStore) => {
    const value = rows.find(value => typeof value === 'object' && value !== null && 'id' in value && value.id === cohortRecordKey(row.fence.projectId, row.fence.cohortId)) as
      GeneralImageCohortSnapshot & { id: string; storageVersion: 1; ownerLeaseEpoch: string; items: readonly (GeneralImageCohortStoredItem & { sourcePng: Blob; resultPng: Blob | null; leaseEpoch: string | null })[] };
    const changed = { ...value, manifest, manifestDigest,
      items: value.items.map(item => ({ ...item, identity: item.identity ? { ...item.identity, manifestDigest } : null })) };
    const actual = cohortStoredUsage(changed);
    const stored = { ...changed, committedBytes: actual.committedBytes, reservedBytes: actual.reservedBytes };
    objectStore.put(stored);
    objectStore.put({ id: 'quota', ...cohortQuotaUsage([...rows.filter(value => typeof value !== 'object' || value === null || !('id' in value) || value.id !== stored.id), stored]) });
  });
  return { ...row, manifest, manifestDigest, items: row.items.map(item => ({ ...item, identity: item.identity ? { ...item.identity, manifestDigest } : null })) };
}

describe('historical cohort storage compatibility', () => {
  it('lists mixed policies and opens exact historical sources/results without rewriting their manifest or charges', async () => {
    await store.withLease('cohort-1', async lease => {
      let row = await working(await fixture(), lease);
      row = await store.commitItem(await accepted(row), lease);
      const historical = await retainHistoricalPolicy(row);
      const encodedManifest = JSON.stringify(historical.manifest);
      await store.withLease('cohort-current', async currentLease => store.create(await fixture('cohort-current'), currentLease));
      const rows = await store.list('project');
      expect(rows).toHaveLength(2);
      expect(rows.map(row => readGeneralImageCohortPolicyIdentity(row.manifest).kind)).toEqual(['historical-openai', 'current']);
      const read = (await store.read('project', 'cohort-1'))!;
      expect(JSON.stringify(read.manifest)).toBe(encodedManifest);
      expect(await digestGeneralImageCohortManifest(read.manifest)).toBe(historical.manifestDigest);
      expect(read.manifest.routingPolicy).not.toHaveProperty('plannerProvider');
      expect(read.manifest.routingPolicy).not.toHaveProperty('plannerAdapterRevision');
      expect(read.reservedBudget).toEqual(row.reservedBudget);
      const source = await store.readSource(read.fence, 'item-1');
      const result = await store.readReadyResult('project', 'cohort-1', 'item-1');
      expect((await decodeRgba8Png(new Uint8Array(await source.arrayBuffer()))).data).toEqual(sourceBytes);
      expect((await decodeRgba8Png(new Uint8Array(await result!.png.arrayBuffer()))).data).toEqual(resultBytes);
      expect(result!.identity.manifestDigest).toBe(historical.manifestDigest);
      expect(await store.isReadyResultCurrent(result!)).toBe(true);
      await store.markOpened(result!, lease);
      expect((await store.read('project', 'cohort-1'))?.reservedBudget).toEqual(row.reservedBudget);
      await runImageCohortTransaction('project', 'readonly', (_incarnation, values) => {
        const stored = values.find(value => typeof value === 'object' && value !== null && 'id' in value && value.id === cohortRecordKey('project', 'cohort-1')) as { storageVersion: number; manifest: unknown };
        expect(stored.storageVersion).toBe(1); expect(JSON.stringify(stored.manifest)).toBe(encodedManifest);
      });
    });
  });

  it('allows checked historical repair/subset sources but creates only fresh current-policy sets', async () => {
    await store.withLease('cohort-1', async lease => {
      let row = await working(await fixture(), lease);
      row = await store.commitItem({ fence: row.fence, itemId: 'item-1', expectedRevision: row.items[0]!.revision, state: 'needs-repair' }, lease);
      const historical = await retainHistoricalPolicy(row);
      const source = await store.readRepairSource({ fence: historical.fence, itemId: 'item-1', expectedRevision: historical.items[0]!.revision });
      expect(source).not.toBeNull(); expect(await store.isRepairSourceCurrent(source!)).toBe(true);
      const originals = await store.readSubsetOriginals(subsetRequest(historical)); expect(originals).not.toBeNull();
      const freshInput = await subsetInput(originals!);
      expect(parseGeneralImageCohortAdmission({ version: GENERAL_IMAGE_PROTOCOL, manifest: historical.manifest, manifestDigest: historical.manifestDigest })).toBeNull();
      await store.withLease('cohort-fresh', async freshLease => {
        await expect(store.create({ ...freshInput, manifest: historical.manifest as GeneralImageCohortManifest, manifestDigest: historical.manifestDigest }, freshLease)).rejects.toMatchObject({ reason: 'invalid' });
        const fresh = await store.create(freshInput, freshLease);
        expect(readGeneralImageCohortPolicyIdentity(fresh.manifest).kind).toBe('current');
        expect(fresh.items[0]?.state).toBe('queued'); expect(fresh.reservedBudget.totalMicros).toBe(0);
      });
      expect((await store.read('project', 'cohort-1'))?.reservedBudget).toEqual(historical.reservedBudget);
    });
  });

  it('rejects reservation, dispatch and execution settlement under an old policy even with the live owner lease', async () => {
    await store.withLease('cohort-1', async lease => {
      const queued = await store.create(await fixture(), lease);
      const historical = await retainHistoricalPolicy(queued);
      await expect(store.reserveItem({ fence: historical.fence, itemId: 'item-1', expectedRevision: 1, budget, reservedBytes: minimumGeneralImageCohortOutputBytes(2, 1) }, lease)).rejects.toMatchObject({ reason: 'stale' });
      expect((await store.read('project', 'cohort-1'))?.items[0]?.state).toBe('queued');
    });
    await store.withLease('cohort-2', async lease => {
      const workingRow = await working(await fixture('cohort-2'), lease, false);
      const historical = await retainHistoricalPolicy(workingRow);
      const request = { fence: historical.fence, itemId: 'item-1', expectedRevision: historical.items[0]!.revision };
      await expect(store.markDispatched(request, lease)).rejects.toMatchObject({ reason: 'stale' });
      await expect(store.commitItem({ ...request, state: 'unresolved' }, lease)).rejects.toMatchObject({ reason: 'stale' });
      expect((await store.read('project', 'cohort-2'))?.items[0]?.state).toBe('working');
    });
  });

  it('quarantines historical inflight work with its original uncertainty and permits explicit deletion', async () => {
    let historical!: GeneralImageCohortSnapshot;
    await store.withLease('cohort-1', async lease => { historical = await retainHistoricalPolicy(await working(await fixture(), lease)); });
    await store.withLease('cohort-1', async lease => {
      const quarantined = (await store.quarantineInflight('project', 'cohort-1', lease))!;
      expect(quarantined.stopped).toBe(true); expect(quarantined.items[0]?.state).toBe('unresolved');
      expect(quarantined.manifestDigest).toBe(historical.manifestDigest);
      expect(JSON.stringify(quarantined.manifest)).toBe(JSON.stringify(historical.manifest));
      expect(quarantined.reservedBudget).toEqual(historical.reservedBudget);
      await store.delete(quarantined.fence, lease); expect(await store.list('project')).toEqual([]);
    });
  });

  it('treats a partially recorded planner identity as corruption rather than legacy history', async () => {
    await store.withLease('cohort-1', async lease => {
      const historical = await retainHistoricalPolicy(await store.create(await fixture(), lease));
      const malformed = { ...historical.manifest, routingPolicy: { ...historical.manifest.routingPolicy, plannerProvider: 'openai' } };
      expect(parseGeneralImageStoredCohortManifest(malformed)).toBeNull();
      await rewriteStoredManifest(historical, malformed as GeneralImageCohortManifest);
      await expect(store.list('project')).rejects.toMatchObject({ reason: 'corrupt' });
    });
  });
});

describe('checked retained-original subsets', () => {
  it('creates a fresh queued set without carrying outcomes, acceptance or spent allowance', async () => {
    await store.withLease('cohort-1', async lease => {
      let row = await working(await fixture(), lease);
      row = await store.commitItem(await accepted(row), lease);
      const originals = await store.readSubsetOriginals(subsetRequest(row));
      expect(originals).not.toBeNull();
      expect(await store.isSubsetOriginalsCurrent(originals!)).toBe(true);
      expect(await store.isSubsetOriginalsCurrent({ ...originals! })).toBe(false);
      expect(Object.isFrozen(originals!.sources[0])).toBe(true);
      expect((await decodeRgba8Png(new Uint8Array(await originals!.sources[0]!.png.arrayBuffer()))).data).toEqual(sourceBytes);
      const input = await subsetInput(originals!);
      await store.withLease('cohort-fresh', async freshLease => {
        const fresh = await store.create(input, freshLease);
        expect(fresh.items[0]).toMatchObject({ itemId: 'fresh-item-1', revision: 1, state: 'queued', identity: null,
          reviewReceiptId: null, dispatched: false, opened: false, reservedBudget: { modelMicros: 0, imageMicros: 0, totalMicros: 0 } });
        expect(fresh.items[0]?.sourcePixelDigest).toBe(row.items[0]?.sourcePixelDigest);
      });
      expect(await store.read('project', 'cohort-1')).toEqual(row);
    });
  });

  it('refuses stale revisions, reordered or duplicate members, missing members and source mismatches', async () => {
    await store.withLease('cohort-1', async lease => {
      const row = await store.create(await fixture('cohort-1', 'project', 2), lease);
      const request = subsetRequest(row);
      for (const items of [
        [...request.items].reverse(), [request.items[0]!, request.items[0]!],
        [{ ...request.items[0]!, itemId: 'missing' }], [{ ...request.items[0]!, expectedRevision: 2 }],
        [{ ...request.items[0]!, sourcePixelDigest: 'f'.repeat(64) }], [{ ...request.items[0]!, sourcePngDigest: 'f'.repeat(64) }],
      ]) expect(await store.readSubsetOriginals({ ...request, items })).toBeNull();
      expect(await store.readSubsetOriginals({ ...request, manifestDigest: 'f'.repeat(64) })).toBeNull();
      const originals = await store.readSubsetOriginals(request);
      await store.reserveItem({ fence: row.fence, itemId: 'item-1', expectedRevision: 1, reservedBytes: minimumGeneralImageCohortOutputBytes(2, 1), budget }, lease);
      expect(await store.isSubsetOriginalsCurrent(originals!)).toBe(false);
    });
  });

  it.each(['delete', 'forget', 'erase', 'project-delete'] as const)('revokes retained originals after %s', async action => {
    await store.withLease('cohort-1', async lease => {
      const row = await store.create(await fixture(), lease);
      const originals = await store.readSubsetOriginals(subsetRequest(row));
      if (action === 'delete') await store.delete(row.fence, lease);
      if (action === 'forget') await forgetProjectContextV1({ projectId: 'project', expectedProjectRevision: 1 });
      if (action === 'erase') await clearCreativeExampleDataV1();
      if (action === 'project-delete') { await deleteProject('project'); await saveProject(project('project', 2)); }
      expect(await store.isSubsetOriginalsCurrent(originals!)).toBe(false);
      expect(await store.readSubsetOriginals(subsetRequest(row))).toBeNull();
    });
  });

  it('rejects a deleted source set in the atomic create after asynchronous PNG admission', async () => {
    await store.withLease('cohort-1', async lease => {
      const row = await store.create(await fixture(), lease);
      const originals = await store.readSubsetOriginals(subsetRequest(row));
      const input = await subsetInput(originals!);
      const entered = deferred<void>(); const gate = deferred<void>();
      const original = Blob.prototype.arrayBuffer;
      vi.spyOn(Blob.prototype, 'arrayBuffer').mockImplementation(async function (this: Blob) {
        if (this === input.sources[0]!.sourcePng) { entered.resolve(); await gate.promise; }
        return original.call(this);
      });
      await store.withLease('cohort-fresh', async freshLease => {
        const pending = store.create(input, freshLease); await entered.promise;
        await store.delete(row.fence, lease); gate.resolve();
        await expect(pending).rejects.toMatchObject({ reason: 'stale' });
      });
      expect(await store.list('project')).toEqual([]);
    });
  });

  it('does not issue originals deleted while retained PNG bytes are being checked', async () => {
    await store.withLease('cohort-1', async lease => {
      const row = await store.create(await fixture(), lease);
      const entered = deferred<void>(); const gate = deferred<void>(); let gated = false;
      const original = Blob.prototype.arrayBuffer;
      vi.spyOn(Blob.prototype, 'arrayBuffer').mockImplementation(async function (this: Blob) {
        if (!gated && this.type === 'image/png') { gated = true; entered.resolve(); await gate.promise; }
        return original.call(this);
      });
      const pending = store.readSubsetOriginals(subsetRequest(row)); await entered.promise;
      await store.delete(row.fence, lease); gate.resolve();
      expect(await pending).toBeNull();
    });
  });

  it('refuses forged issued objects and reordered or changed fresh sources', async () => {
    await store.withLease('cohort-1', async lease => {
      const row = await store.create(await fixture('cohort-1', 'project', 2), lease);
      const originals = await store.readSubsetOriginals(subsetRequest(row));
      const input = await subsetInput(originals!);
      await store.withLease('cohort-fresh', async freshLease => {
        await expect(store.create({ ...input, checkedOriginals: { ...originals! } }, freshLease)).rejects.toMatchObject({ reason: 'stale' });
        const reversed = { ...input.manifest, items: [...input.manifest.items].reverse() };
        await expect(store.create({ ...input, manifest: reversed, manifestDigest: await digestGeneralImageCohortManifest(reversed) }, freshLease)).rejects.toMatchObject({ reason: 'invalid' });
        const changedDigest = await digestGeneralImagePixelBytes(resultBytes);
        const changed = { ...input.manifest, items: input.manifest.items.map((item, index) => index ? item : { ...item, sourcePixelDigest: changedDigest }) };
        const changedSources = input.sources.map((source, index) => index ? source : { ...source, sourcePng: png(resultBytes) });
        await expect(store.create({ ...input, sources: changedSources, manifest: changed, manifestDigest: await digestGeneralImageCohortManifest(changed) }, freshLease)).rejects.toMatchObject({ reason: 'invalid' });
      });
      expect(await store.read('project', 'cohort-1')).toEqual(row);
    });
  });

  it('preserves the two-set cap and device quota without deleting retained sets', async () => {
    await store.withLease('cohort-1', async lease => {
      const row = await store.create(await fixture(), lease);
      const originals = await store.readSubsetOriginals(subsetRequest(row));
      const input = await subsetInput(originals!);
      await store.withLease('cohort-2', async secondLease => {
        const second = await store.create(await fixture('cohort-2'), secondLease);
        await store.withLease('cohort-fresh', async freshLease => expect(store.create(input, freshLease)).rejects.toMatchObject({ reason: 'quota' }));
        await store.delete(second.fence, secondLease);
      });
      await store.withLease('cohort-other', async otherLease => {
        const other = await store.create(await fixture('cohort-other', 'other'), otherLease);
        const before = await usage();
        await store.reserveItem({ fence: other.fence, itemId: 'item-1', expectedRevision: 1,
          reservedBytes: GENERAL_IMAGE_COHORT_QUOTA_BYTES - before.committedBytes - 512, budget }, otherLease);
        await store.withLease('cohort-fresh', async freshLease => expect(store.create(input, freshLease)).rejects.toMatchObject({ reason: 'quota' }));
      });
      expect(await store.read('project', 'cohort-1')).toEqual(row);
      expect(await store.list('project')).toHaveLength(1); expect(await store.list('other')).toHaveLength(1);
    });
  });
});

describe('device-local cohort storage', () => {
  it('ignores advisory method sidecars while checking the exact saved method for fresh cohort admission', async () => {
    const input = await fixture();
    await runImageMethodTransaction('project', 'readwrite', (_identity, rows, methods) => {
      const row = rows.find(value => typeof value === 'object' && value !== null && 'version' in value) as Record<string, unknown>;
      methods.put({ ...row, learningObservations: [{ malformed: 'Advisory data grants no authority.' }] });
    });
    await store.withLease('cohort-1', async lease => {
      const row = await store.create(input, lease);
      expect(row.manifest.method).toEqual(input.manifest.method);
      expect(row.items[0]?.state).toBe('queued');
    });
  });

  it('reads only a current settled repair source and revokes it on lifecycle change', async () => {
    await store.withLease('cohort-1', async lease => {
      let row = await working(await fixture(), lease);
      const request = () => ({ fence: row.fence, itemId: 'item-1', expectedRevision: row.items[0]!.revision });
      expect(await store.readRepairSource(request())).toBeNull();
      row = await store.commitItem({ ...request(), state: 'needs-repair', reason: 'Needs adjustment' }, lease);
      const source = await store.readRepairSource(request());
      expect(source?.context).toMatchObject({ goal: row.manifest.goal, failureReason: 'Needs adjustment', visualRequirements: row.manifest.visualRequirements });
      expect(await store.isRepairSourceCurrent(source!)).toBe(true);
      expect(await store.readRepairSource({ ...request(), expectedRevision: 1 })).toBeNull();
      row = await store.stop(row.fence, lease);
      expect(await store.isRepairSourceCurrent(source!)).toBe(false);
    });
  });

  it('retains exact low-alpha PNGs, settles output bytes and opens ready output after Stop', async () => {
    const input = await fixture();
    await store.withLease('cohort-1', async lease => {
      let row = await working(input, lease);
      const reserved = await usage(); expect(reserved.reservedBytes).toBe(minimumGeneralImageCohortOutputBytes(2, 1));
      expect(new Uint8Array((await decodeRgba8Png(new Uint8Array(await (await store.readSource(row.fence, 'item-1')).arrayBuffer()))).data)).toEqual(sourceBytes);
      row = await store.commitItem(await accepted(row), lease);
      const beforeStop = await store.readReadyResult('project', 'cohort-1', 'item-1'); expect(beforeStop).not.toBeNull();
      const stopped = await store.stop(row.fence, lease);
      expect(stopped.items[0]?.state).toBe('ready'); expect(stopped.fence.generation).toBe(row.fence.generation + 1);
      expect(await store.isReadyResultCurrent(beforeStop!)).toBe(false);
      const fresh = await store.readReadyResult('project', 'cohort-1', 'item-1'); expect(fresh).not.toBeNull();
      expect(new Uint8Array((await decodeRgba8Png(new Uint8Array(await fresh!.png.arrayBuffer()))).data)).toEqual(resultBytes);
      expect(await store.isReadyResultCurrent(fresh!)).toBe(true);
      await store.markOpened(fresh!, lease);
      expect((await store.read('project', 'cohort-1'))?.items[0]?.opened).toBe(true);
      expect((await usage()).reservedBytes).toBe(0);
      expect((await usage()).committedBytes).toBeLessThan(reserved.committedBytes + reserved.reservedBytes);
    });
  });

  it('atomically enforces device-global reservations across projects and never evicts', async () => {
    const first = await fixture(); const second = await fixture('cohort-2', 'other');
    await store.withLease('cohort-1', async a => store.withLease('cohort-2', async b => {
      const x = await store.create(first, a); const y = await store.create(second, b);
      const reserve = (row: GeneralImageCohortSnapshot, lease: GeneralImageCohortLease) => store.reserveItem({ fence: row.fence, itemId: 'item-1', expectedRevision: 1, reservedBytes: 70 * 1024 * 1024, budget }, lease);
      const outcomes = await Promise.allSettled([reserve(x, a), reserve(y, b)]);
      expect(outcomes.filter(result => result.status === 'fulfilled')).toHaveLength(1);
      expect(outcomes.filter(result => result.status === 'rejected')).toHaveLength(1);
      const totals = await usage(); expect(totals.committedBytes + totals.reservedBytes).toBeLessThanOrEqual(GENERAL_IMAGE_COHORT_QUOTA_BYTES);
      expect(await store.list('project')).toHaveLength(1); expect(await store.list('other')).toHaveLength(1);
    }));
  });

  it('caps project cohorts, active items and frozen aggregate money independently', async () => {
    const input = await fixture('cohort-1', 'project', 3);
    await store.withLease('cohort-1', async lease => {
      let row: GeneralImageCohortSnapshot = await store.create(input, lease);
      row = await store.reserveItem({ fence: row.fence, itemId: 'item-1', expectedRevision: 1, reservedBytes: minimumGeneralImageCohortOutputBytes(2, 1), budget: { modelMicros: 600, imageMicros: 0, totalMicros: 600 } }, lease);
      await expect(store.reserveItem({ fence: row.fence, itemId: 'item-2', expectedRevision: 1, reservedBytes: minimumGeneralImageCohortOutputBytes(2, 1), budget: { modelMicros: 600, imageMicros: 0, totalMicros: 600 } }, lease)).rejects.toMatchObject({ reason: 'quota' });
      row = await store.reserveItem({ fence: row.fence, itemId: 'item-2', expectedRevision: 1, reservedBytes: minimumGeneralImageCohortOutputBytes(2, 1), budget }, lease);
      await expect(store.reserveItem({ fence: row.fence, itemId: 'item-3', expectedRevision: 1, reservedBytes: minimumGeneralImageCohortOutputBytes(2, 1), budget }, lease)).rejects.toMatchObject({ reason: 'stale' });
    });
    await store.withLease('cohort-2', async lease => store.create(await fixture('cohort-2'), lease));
    await store.withLease('cohort-3', async lease => expect(store.create(await fixture('cohort-3'), lease)).rejects.toMatchObject({ reason: 'quota' }));
    expect(await store.list('project')).toHaveLength(2);
  });

  it('refuses insufficient output reservations and all candidate identity substitutions', async () => {
    await store.withLease('cohort-1', async lease => {
      let row: GeneralImageCohortSnapshot = await store.create(await fixture(), lease);
      await expect(store.reserveItem({ fence: row.fence, itemId: 'item-1', expectedRevision: 1, reservedBytes: 4, budget }, lease)).rejects.toMatchObject({ reason: 'quota' });
      row = await store.reserveItem({ fence: row.fence, itemId: 'item-1', expectedRevision: 1, reservedBytes: minimumGeneralImageCohortOutputBytes(2, 1), budget }, lease);
      const ready = await accepted(row);
      for (const key of ['manifestDigest', 'sourcePixelDigest', 'candidatePixelDigest', 'candidatePngDigest', 'methodContentDigest', 'invocationDigest', 'visualRequirementsDigest'] as const) {
        await expect(store.commitItem({ ...ready, identity: { ...ready.identity!, [key]: 'd'.repeat(64) } }, lease)).rejects.toMatchObject({ reason: 'invalid' });
      }
      await expect(store.commitItem({ ...ready, reviewReceiptId: 'invented-provider-receipt' }, lease)).rejects.toMatchObject({ reason: 'invalid' });
      expect((await store.read('project', 'cohort-1'))?.items[0]?.state).toBe('working');
    });
  });

  it('releases only unused future call ceilings on an authorized terminal commit and admits the next item', async () => {
    await store.withLease('cohort-1', async lease => {
      let row: GeneralImageCohortSnapshot = await store.create(await fixture('cohort-1', 'project', 2), lease);
      const held = { modelMicros: 600, imageMicros: 0, totalMicros: 600 };
      row = await store.reserveItem({ fence: row.fence, itemId: 'item-1', expectedRevision: 1, reservedBytes: minimumGeneralImageCohortOutputBytes(2, 1), budget: held }, lease);
      row = await store.markDispatched({ fence: row.fence, itemId: 'item-1', expectedRevision: row.items[0]!.revision }, lease);
      const request = { fence: row.fence, itemId: 'item-2', expectedRevision: 1, reservedBytes: minimumGeneralImageCohortOutputBytes(2, 1), budget: held };
      await expect(store.reserveItem(request, lease)).rejects.toMatchObject({ reason: 'quota' });
      row = await store.commitItem({ ...await accepted(row), retainedBudget: budget, stillAuthorized: () => true }, lease);
      expect(row.items[0]?.reservedBudget).toEqual(budget); expect(row.reservedBudget).toEqual(budget);
      row = await store.reserveItem(request, lease);
      expect(row.reservedBudget).toEqual({ modelMicros: 700, imageMicros: 0, totalMicros: 700 });
    });
  });

  it('retains the full failed image-call ceiling when no critic call was dispatched', async () => {
    await store.withLease('cohort-1', async lease => {
      let row: GeneralImageCohortSnapshot = await store.create(await fixture('cohort-1', 'project', 1, true), lease);
      row = await store.reserveItem({ fence: row.fence, itemId: 'item-1', expectedRevision: 1, reservedBytes: minimumGeneralImageCohortOutputBytes(2, 1), budget: { modelMicros: 100, imageMicros: 400, totalMicros: 500 } }, lease);
      row = await store.markDispatched({ fence: row.fence, itemId: 'item-1', expectedRevision: row.items[0]!.revision }, lease);
      const retained = { modelMicros: 0, imageMicros: 400, totalMicros: 400 };
      row = await store.commitItem({ fence: row.fence, itemId: 'item-1', expectedRevision: row.items[0]!.revision, state: 'needs-repair', retainedBudget: retained, stillAuthorized: () => true }, lease);
      expect(row.reservedBudget).toEqual(retained); expect(row.items[0]?.reservedBudget).toEqual(retained);
    });
  });

  it('refuses malformed or unauthorized terminal settlements and retains full unknown ceilings', async () => {
    await store.withLease('cohort-1', async lease => {
      let row = await working(await fixture(), lease);
      const base = { fence: row.fence, itemId: 'item-1', expectedRevision: row.items[0]!.revision, state: 'needs-repair' as const, stillAuthorized: () => true };
      for (const retained of [
        { modelMicros: 101, imageMicros: 0, totalMicros: 101 },
        { modelMicros: -1, imageMicros: 0, totalMicros: -1 },
        { modelMicros: 1.5, imageMicros: 0, totalMicros: 1.5 },
        { modelMicros: 10, imageMicros: 0, totalMicros: 11 },
        { modelMicros: 90, imageMicros: 1, totalMicros: 91 },
        { modelMicros: 0, imageMicros: 0, totalMicros: 0 },
      ]) await expect(store.commitItem({ ...base, retainedBudget: retained }, lease)).rejects.toMatchObject({ reason: 'invalid' });
      const retained = { modelMicros: 10, imageMicros: 0, totalMicros: 10 };
      await expect(store.commitItem({ ...base, retainedBudget: retained, stillAuthorized: undefined }, lease)).rejects.toMatchObject({ reason: 'invalid' });
      await expect(store.commitItem({ ...base, retainedBudget: retained, state: 'unresolved' }, lease)).rejects.toMatchObject({ reason: 'invalid' });
      await expect(store.commitItem({ ...base, retainedBudget: retained, stillAuthorized: () => false }, lease)).rejects.toMatchObject({ reason: 'stale' });
      await expect(store.commitItem({ ...base, retainedBudget: retained, fence: { ...row.fence, generation: row.fence.generation + 1 } }, lease)).rejects.toMatchObject({ reason: 'stale' });
      expect((await store.read('project', 'cohort-1'))?.reservedBudget).toEqual(budget);
      row = await store.commitItem({ ...base, state: 'unresolved' }, lease);
      expect(row.reservedBudget).toEqual(budget);
    });
  });

  it('commits only one compare-and-swap outcome and fences a decoded late write after Stop', async () => {
    await store.withLease('cohort-1', async lease => {
      let row = await working(await fixture(), lease);
      const ready = await accepted(row);
      const entered = deferred<void>(); const gate = deferred<void>();
      const original = Blob.prototype.arrayBuffer;
      vi.spyOn(Blob.prototype, 'arrayBuffer').mockImplementation(async function (this: Blob) {
        if (this === ready.resultPng) { entered.resolve(); await gate.promise; }
        return original.call(this);
      });
      const delayed = store.commitItem({ ...ready, retainedBudget: { modelMicros: 10, imageMicros: 0, totalMicros: 10 }, stillAuthorized: () => true }, lease); await entered.promise;
      row = await store.stop(row.fence, lease); gate.resolve();
      await expect(delayed).rejects.toMatchObject({ reason: 'stale' });
      expect(row.items[0]?.state).toBe('unresolved'); expect(row.reservedBudget).toEqual(budget);
      expect(row.reservedBytes).toBe(0);
    });
    await store.withLease('cohort-2', async lease => {
      const row = await working(await fixture('cohort-2'), lease);
      const ready = await accepted(row);
      const outcomes = await Promise.allSettled([store.commitItem(ready, lease), store.commitItem(ready, lease)]);
      expect(outcomes.filter(result => result.status === 'fulfilled')).toHaveLength(1);
      expect(outcomes.filter(result => result.status === 'rejected')).toHaveLength(1);
    });
  });

  it('rechecks deadline authorization inside the commit after asynchronous PNG validation', async () => {
    await store.withLease('cohort-1', async lease => {
      const row = await working(await fixture(), lease); const ready = await accepted(row);
      const entered = deferred<void>(); const gate = deferred<void>(); let authorized = true;
      const original = Blob.prototype.arrayBuffer;
      vi.spyOn(Blob.prototype, 'arrayBuffer').mockImplementation(async function (this: Blob) {
        if (this === ready.resultPng) { entered.resolve(); await gate.promise; }
        return original.call(this);
      });
      const completion = store.commitItem({ ...ready, retainedBudget: { modelMicros: 10, imageMicros: 0, totalMicros: 10 }, stillAuthorized: () => authorized }, lease);
      await entered.promise; authorized = false; gate.resolve();
      await expect(completion).rejects.toMatchObject({ reason: 'stale' });
      expect((await store.read('project', 'cohort-1'))?.reservedBudget).toEqual(budget);
      expect((await store.read('project', 'cohort-1'))?.items[0]?.state).toBe('working');
      await store.stop(row.fence, lease);
    });
  });

  it.each(['forget', 'erase', 'delete'] as const)('atomically removes cohort bytes and blocks late commits after %s', async action => {
    await store.withLease('cohort-1', async lease => {
      const row = await working(await fixture(), lease); const ready = await accepted(row);
      if (action === 'forget') expect(await forgetProjectContextV1({ projectId: 'project', expectedProjectRevision: 1 })).toMatchObject({ code: 'forgotten' });
      if (action === 'erase') expect(await clearCreativeExampleDataV1()).toBe(true);
      if (action === 'delete') { await deleteProject('project'); await saveProject(project('project', 2)); }
      expect(await store.read('project', 'cohort-1')).toBeNull(); expect((await usage()).reservedBytes).toBe(0);
      await expect(store.commitItem(ready, lease)).rejects.toMatchObject({ reason: 'stale' });
      expect((await store.list('project'))).toEqual([]);
    });
  });

  it('rolls back project deletion and cohort accounting when cleanup aborts', async () => {
    await store.withLease('cohort-1', async lease => store.create(await fixture(), lease));
    const before = await usage(); const remove = IDBObjectStore.prototype.delete;
    vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementation(function (this: IDBObjectStore, key: IDBValidKey | IDBKeyRange) {
      const request = remove.call(this, key); if (this.name === GENERAL_IMAGE_COHORT_STORE) this.transaction.abort(); return request;
    });
    await expect(deleteProjectWithTileIntegrity('project')).rejects.toThrow();
    expect(await loadProjectStrict('project')).not.toBeNull(); expect(await usage()).toEqual(before);
    expect(await store.list('project')).toHaveLength(1);
  });

  it('uses primary key ownership for cleanup even if row project metadata is damaged', async () => {
    await store.withLease('cohort-1', async lease => store.create(await fixture(), lease));
    await runImageCohortTransaction('project', 'readwrite', (_identity, values, objectStore) => {
      const row = values.find(value => typeof value === 'object' && value !== null && 'id' in value && value.id === cohortRecordKey('project', 'cohort-1')) as { fence: object };
      objectStore.put({ ...row, fence: { ...row.fence, projectId: 'other' } });
    });
    await deleteProject('project'); expect(await store.list('other')).toEqual([]);
    expect((await usage()).reservedBytes).toBe(0);
  });

  it('prevents same-cohort-ID delete/recreation from accepting an old completion', async () => {
    await store.withLease('cohort-1', async lease => {
      const input = await fixture(); const old = await working(input, lease); const ready = await accepted(old);
      await store.delete(old.fence, lease); const fresh = await working(input, lease);
      expect(fresh.fence.cohortEpoch).not.toBe(old.fence.cohortEpoch);
      await expect(store.commitItem(ready, lease)).rejects.toMatchObject({ reason: 'stale' });
    });
  });

  it('never quarantines a live owner from a read-only tab; only a later lock owner can quarantine', async () => {
    const entered = deferred<void>(); const release = deferred<void>(); let captured!: GeneralImageCohortLease;
    const owner = store.withLease('cohort-1', async lease => { captured = lease; await working(await fixture(), lease); entered.resolve(); await release.promise; });
    await entered.promise;
    expect((await store.quarantineInflight('project', 'cohort-1', captured))?.items[0]?.state).toBe('working');
    expect((await store.read('project', 'cohort-1'))?.items[0]?.state).toBe('working');
    const visitor = vi.fn(); expect(await store.withLease('cohort-1', visitor)).toBeNull(); expect(visitor).not.toHaveBeenCalled();
    await expect(store.quarantineInflight('project', 'cohort-1', {} as GeneralImageCohortLease)).rejects.toMatchObject({ reason: 'lease-required' });
    expect((await store.read('project', 'cohort-1'))?.items[0]?.state).toBe('working');
    release.resolve(); await owner;
    await expect(store.quarantineInflight('project', 'cohort-1', captured)).rejects.toMatchObject({ reason: 'lease-required' });
    await store.withLease('cohort-1', async lease => {
      const recovered = await store.quarantineInflight('project', 'cohort-1', lease);
      expect(recovered).toMatchObject({ stopped: true, items: [{ state: 'unresolved', dispatched: true }], reservedBytes: 0, reservedBudget: budget });
    });
    expect(lockNames.every(name => name.includes('gimpshop-automation-jobs-v1:cohort-test:image-cohort:'))).toBe(true);
  });

  it('quarantines a queued-only orphan only after a different owner acquires its lease', async () => {
    let queued!: GeneralImageCohortSnapshot;
    await store.withLease('cohort-1', async lease => {
      queued = await store.create(await fixture(), lease);
      expect((await store.quarantineInflight('project', 'cohort-1', lease))?.items[0]?.state).toBe('queued');
    });
    expect((await store.read('project', 'cohort-1'))?.items[0]?.state).toBe('queued');
    await store.withLease('cohort-1', async lease => {
      await expect(store.reserveItem({ fence: queued.fence, itemId: 'item-1', expectedRevision: 1, reservedBytes: minimumGeneralImageCohortOutputBytes(2, 1), budget }, lease)).rejects.toMatchObject({ reason: 'stale' });
      const recovered = await store.quarantineInflight('project', 'cohort-1', lease);
      expect(recovered).toMatchObject({ stopped: true, items: [{ state: 'unresolved', dispatched: false }] });
      expect(recovered?.fence.generation).toBe(queued.fence.generation + 1);
    });
  });

  it.each(['forget', 'erase', 'delete'] as const)('rejects preflight tickets and stale saved methods after %s before create', async action => {
    const input = await fixture(); const oldMethods = await listProjectMethods('project');
    if (oldMethods.status !== 'ready') throw new Error('Missing method fence.');
    if (action === 'forget') expect(await forgetProjectContextV1({ projectId: 'project', expectedProjectRevision: 1 })).toMatchObject({ code: 'forgotten' });
    if (action === 'erase') expect(await clearCreativeExampleDataV1()).toBe(true);
    if (action === 'delete') { await deleteProject('project'); await saveProject(project('project', 2)); }
    expect(await store.captureProjectTicket('project', oldMethods.fence)).toBeNull();
    await store.withLease('cohort-1', async lease => {
      await expect(store.create(input, lease)).rejects.toMatchObject({ reason: 'stale' });
      const current = await listProjectMethods('project'); if (current.status !== 'ready') throw new Error('Missing current method fence.');
      const freshTicket = await store.captureProjectTicket('project', current.fence);
      expect(freshTicket).not.toBeNull();
      await expect(store.create({ ...input, projectTicket: freshTicket! }, lease)).rejects.toMatchObject({ reason: 'stale' });
      await expect(store.create({ ...input, projectTicket: {} as typeof input.projectTicket }, lease)).rejects.toMatchObject({ reason: 'stale' });
      expect(await store.list('project')).toEqual([]);
    });
  });

  it('releases only proven undispatched money and fails closed without Web Locks', async () => {
    await store.withLease('cohort-1', async lease => {
      const row = await working(await fixture(), lease, false);
      const stopped = await store.stop(row.fence, lease); expect(stopped.reservedBudget).toEqual({ modelMicros: 0, imageMicros: 0, totalMicros: 0 });
    });
    vi.stubGlobal('navigator', {}); await expect(store.withLease('cohort-2', async () => undefined)).rejects.toMatchObject({ reason: 'locks-unavailable' });
  });

  it.each(['forget', 'erase', 'delete'] as const)('rejects a create captured before %s while hashing', async action => {
    const input = await fixture();
    const entered = deferred<void>(); const gate = deferred<void>();
    const subtle = crypto.subtle; const original = subtle.digest.bind(subtle);
    vi.spyOn(subtle, 'digest').mockImplementation(async (...args) => { entered.resolve(); await gate.promise; return original(...args); });
    await store.withLease('cohort-1', async lease => {
      const pending = store.create(input, lease); await entered.promise;
      if (action === 'forget') expect(await forgetProjectContextV1({ projectId: 'project', expectedProjectRevision: 1 })).toMatchObject({ code: 'forgotten' });
      if (action === 'erase') expect(await clearCreativeExampleDataV1()).toBe(true);
      if (action === 'delete') { await deleteProject('project'); await saveProject(project('project', 2)); }
      gate.resolve(); await expect(pending).rejects.toMatchObject({ reason: 'stale' });
      expect(await store.list('project')).toEqual([]);
    });
  });

  it('refuses a ready row whose stored source bytes no longer match its source proof', async () => {
    await store.withLease('cohort-1', async lease => {
      const workingRow = await working(await fixture(), lease);
      await store.commitItem(await accepted(workingRow), lease);
      await runImageCohortTransaction('project', 'readwrite', (_identity, rows, objectStore) => {
        const value = rows.find(row => typeof row === 'object' && row !== null && 'id' in row && row.id === cohortRecordKey('project', 'cohort-1')) as { items: readonly object[] };
        const changed = { ...value, items: value.items.map(item => ({ ...item, sourcePng: png(resultBytes) })) };
        const actual = cohortStoredUsage(changed);
        objectStore.put({ ...changed, committedBytes: actual.committedBytes, reservedBytes: actual.reservedBytes });
      });
      await expect(store.readReadyResult('project', 'cohort-1', 'item-1')).rejects.toThrow();
    });
  });

  it('removes only the forgotten project and keeps the other project quota intact', async () => {
    await store.withLease('cohort-1', async lease => working(await fixture(), lease));
    await store.withLease('cohort-2', async lease => working(await fixture('cohort-2', 'other'), lease));
    const before = await usage();
    expect(await forgetProjectContextV1({ projectId: 'project', expectedProjectRevision: 1 })).toMatchObject({ code: 'forgotten' });
    expect(await store.list('project')).toEqual([]); expect((await store.list('other'))[0]?.items[0]?.state).toBe('working');
    const after = await usage(); expect(after.committedBytes).toBeLessThan(before.committedBytes);
    expect(after.reservedBytes).toBe(minimumGeneralImageCohortOutputBytes(2, 1));
  });

  it('upgrades v6 additively while preserving project and provider rows', async () => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    const legacyProject = { ...project(), notes: 'Retained local notes' };
    const provider = { id: 'private-provider', opaque: 'local-value' };
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('gimpshop-library', 6);
      request.onupgradeneeded = () => {
        for (const name of ['projects', 'creativeExamples', 'creativeContinuity', 'imageMethods', 'recentAssets', 'providerKeys']) request.result.createObjectStore(name, { keyPath: 'id' });
        request.transaction!.objectStore('projects').put(legacyProject);
        request.transaction!.objectStore('providerKeys').put(provider);
      };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => { request.result.close(); resolve(); };
    });
    expect(await loadProjectStrict('project')).toEqual(legacyProject);
    await store.withLease('cohort-1', async lease => store.create(await fixture(), lease));
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('gimpshop-library');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result; expect(db.version).toBe(8); expect(db.objectStoreNames.contains(GENERAL_IMAGE_COHORT_STORE)).toBe(true);
        const transaction = db.transaction(['projects', 'providerKeys']);
        const savedProject = transaction.objectStore('projects').get('project'); const savedProvider = transaction.objectStore('providerKeys').get(provider.id);
        transaction.oncomplete = () => { expect(savedProject.result).toEqual(legacyProject); expect(savedProvider.result).toEqual(provider); db.close(); resolve(); };
        transaction.onabort = () => { db.close(); reject(transaction.error); };
      };
    });
  });

  it('rejects source bytes or dimensions that disagree with the frozen manifest', async () => {
    await store.withLease('cohort-1', async lease => {
      const input = await fixture();
      await expect(store.create({ ...input, sources: [{ ...input.sources[0]!, sourcePng: png(resultBytes) }] }, lease)).rejects.toMatchObject({ reason: 'invalid' });
      expect(await store.list('project')).toEqual([]);
    });
  });
});
