import { describe, expect, it } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { digestGeneralImageCollectionSampleSheet } from '@/lib/automation/generalImage/collection/collectionSampleSelectionProtocol';
import { digestGeneralImageMethodReferenceWitness } from '@/lib/automation/generalImage/methodReferenceWitness';
import { isIssuedGeneralImageMethodRegionPreparationSummary } from '@/lib/automation/generalImage/methodRegionPreparationProtocol';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation } from '@/lib/automation/generalImage/methodProtocol';
import type { GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodeRgba8Png } from '@/lib/image/pngDecoder';
import { collectionSpoolKey } from '@/lib/library/imageCollectionSchema';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { digestGeneralImageCollectionManifest, digestGeneralImageCollectionVisualRequirements } from './collectionProtocol';
import { digestGeneralImageCollectionRepairNegative } from './collectionRepairProtocol';
import { digestGeneralImageCollectionSelectionInput, digestGeneralImageCollectionSelectionPolicy } from './collectionSelectionProtocol';
import type { GeneralImageCollectionSamplePolicy, GeneralImageCollectionSelectionSettlement } from './collectionSelectionTypes';
import type { GeneralImageCollectionRepairProof } from './collectionRepairTypes';
import { digestGeneralImageCollectionReferenceSet, projectGeneralImageCollectionReferenceWitness } from './collectionReferenceProtocol';
import { GENERAL_IMAGE_COLLECTION_REFERENCE_STORAGE_TAG } from './collectionReferenceStorage';
import type { GeneralImageCollectionReferencePolicy } from './collectionReferenceTypes';
import { createCollectionReadPorts } from './collectionReadPorts';
import type { CollectionStoreInternals, CollectionStoreState } from './collectionStoreInternals';
import type { GeneralImageCollectionManifest, GeneralImageCollectionResultIdentity } from './collectionTypes';
import type { StoredCollectionHeader, StoredCollectionItem } from './collectionStoredRecords';

const hash = (n: number) => n.toString(16).padStart(64, '0');
const pixels = new Uint8Array([255, 120, 3, 1, 111, 99, 88, 0]);
const candidate = new Uint8Array([80, 140, 250, 1, 44, 55, 66, 0]);
const png = (bytes: Uint8Array) => new Blob([Uint8Array.from(bytes).buffer], { type: 'image/png' });
function deferred() { let resolve!: () => void; const promise = new Promise<void>(done => { resolve = done; }); return { promise, resolve }; }
async function fixture(prepared = false) {
  const sourceBytes = encodeRgba8Png({ width: 2, height: 1, data: pixels });
  const resultBytes = encodeRgba8Png({ width: 2, height: 1, data: candidate });
  const model = { modelId: 'sam', checkpointSha256: hash(9), executionRevision: 'native-v1' };
  const base = { name: 'Tint', purpose: 'Tint the photo', appliesWhen: 'A photo is present', excludes: '', guidance: '',
    parameters: [], referenceSlots: [], artifact: { kind: 'python' as const, program: 'def edit(images, context): pass' } };
  const definition: GeneralImageMethodDefinition = prepared ? { ...base, schema: 'general-image-method-v3', referenceSlots: [] as const, regionPreparation: {
    kind: 'sam-text', model, queryParts: [{ kind: 'literal', text: 'truck' }], matches: 'exactly-one', target: 'inside' } }
    : { ...base, schema: 'general-image-method-v1' };
  const invocation = { parameters: [], referenceBindings: [] };
  const invocationDigest = await digestGeneralImageMethodInvocation(invocation);
  const source = { originalSha256: await sha256Bytes(sourceBytes), sourcePixelDigest: await sha256Bytes(pixels),
    width: 2, height: 1, encodedBytes: sourceBytes.length, decodeRevision: 'general-image-raster-decode-v1' as const };
  const manifest: GeneralImageCollectionManifest = { schema: 'general-image-collection-v1', collectionId: 'collection',
    members: [{ memberId: 'member', index: 0, kind: 'image', source, invocation, invocationDigest }],
    method: { methodId: 'method', version: 1, contentDigest: await digestGeneralImageMethodDefinition(definition), parentDigest: null,
      definition, provenance: { model: 'test', route: 'repair' } }, goal: 'Tint the photo', visualRequirements: [{ id: 'req', text: 'Visible tint' }],
    sharePreviews: true, shareImageService: false, imageService: null, serviceContextDigest: null, routingPolicy: GENERAL_IMAGE_TEST_POLICY,
    budgets: { modelMicros: 1_000_000, imageMicros: 0, totalMicros: 1_000_000 }, canaryPolicy: { kind: 'first-eligible' } };
  const manifestDigest = await digestGeneralImageCollectionManifest(manifest);
  const preparation = prepared ? { methodContentDigest: manifest.method.contentDigest, originalInvocationDigest: invocationDigest,
    resolvedInvocationDigest: hash(30), sourceDigest: source.sourcePixelDigest, sourceSha256: source.sourcePixelDigest,
    protectionDigest: null, effectiveMaskSha256: hash(31), model, completedOperations: 2 } : undefined;
  const result: GeneralImageCollectionResultIdentity = { collectionId: 'collection', memberId: 'member', attemptId: 'attempt', executionEpoch: 1,
    manifestDigest, sourceOriginalSha256: source.originalSha256, sourcePixelDigest: source.sourcePixelDigest,
    methodContentDigest: manifest.method.contentDigest, invocationDigest, candidatePixelDigest: await sha256Bytes(candidate),
    candidatePngDigest: await sha256Bytes(resultBytes), visualRequirementsDigest: await digestGeneralImageCollectionVisualRequirements(manifest.visualRequirements),
    reviewReceiptId: hash(40), ...(preparation ? { preparation, resolvedInvocationDigest: preparation.resolvedInvocationDigest } : {}) };
  const retained = { modelMicros: 10, imageMicros: 0, totalMicros: 10 };
  const fence = { projectId: 'project', projectIncarnation: 'incarnation', collectionId: 'collection', forgetEpoch: null,
    eraseEpoch: null, collectionEpoch: 'epoch', generation: 1 };
  const header: StoredCollectionHeader = { fence, revision: 1, manifest, manifestDigest, createdAt: 1, stopped: false,
    parentReceipt: { collectionId: 'collection', manifestDigest, ledgerId: 'ledger', admissionId: 'parent', executionEpoch: 1,
      ledgerRevision: 2, retained, authorizedMemberIds: ['member'], canaryMemberId: 'member', continued: false, stopped: false },
    retainedBudget: retained, ledgerRevision: 2, ownerLeaseEpoch: 'lease', metadataReservedBytes: 0, balanceRevision: 2 };
  const item: StoredCollectionItem = { memberId: 'member', name: 'photo.png', index: 0, revision: 3, executionState: 'ready',
    deliveryState: 'awaiting-destination', sourceRequired: false, attemptId: 'attempt', taskId: 'task', deadlineAt: 100,
    reason: null, deliveryIntent: null, active: false, reservedBytes: 0, metadataHoldBytes: 0, budget: retained, admission: null,
    terminal: { collectionBinding: { collectionId: 'collection', manifestDigest, admissionId: 'parent', executionEpoch: 1,
      memberId: 'member', attemptId: 'attempt' }, ledgerId: 'ledger', ledgerRevision: 2, taskId: 'task', outcome: 'ready',
      dispatch: 'dispatched', retained, conclusive: true, result }, attempts: [], deliveryHistory: [], leaseEpoch: null,
    sourcePngDigest: await sha256Bytes(sourceBytes), previewPngDigest: null, overlayPngDigest: prepared ? await sha256Bytes(sourceBytes) : null,
    ...(preparation ? { preparation } : {}) };
  const spool = { id: collectionSpoolKey('project', 'collection', 'member'), storageVersion: 1 as const,
    sourcePng: png(sourceBytes), resultPng: png(resultBytes), previewPng: null, overlayPng: prepared ? png(sourceBytes) : null };
  const holder = { value: { header, items: [item], rows: { headers: [], items: [], sources: [], spool: [spool] } } as CollectionStoreState, current: true };
  const ports: CollectionStoreInternals = { load: async () => holder.value, isCurrent: async () => holder.current,
    mutate: async () => { throw new Error('Read ports do not mutate storage.'); } };
  return { reads: createCollectionReadPorts(ports), holder, item, header, spool, sourceBytes, resultBytes,
    input: { fence, memberId: 'member', expectedRevision: item.revision } };
}

async function repairFixture() {
  const fixtureData = await fixture(); const { holder, item, header } = fixtureData;
  const original = header.manifest.members[0]!;
  if (original.kind !== 'image') throw new Error('An image member is required.');
  const baseDefinition = header.manifest.method.definition;
  if (baseDefinition.schema !== 'general-image-method-v1' && baseDefinition.schema !== 'general-image-method-v2') throw new Error('Repair requires a V1/V2 method.');
  const definition: GeneralImageMethodDefinition = { ...baseDefinition, schema: 'general-image-method-v1',
    parameters: [{ name: 'tint', type: 'number', min: 0, max: 10, default: 1 }] };
  const invocation = { parameters: [{ name: 'tint', value: 1 }], referenceBindings: [] };
  const invocationDigest = await digestGeneralImageMethodInvocation(invocation);
  const member = { ...original, index: 1, invocation, invocationDigest };
  const manifest: GeneralImageCollectionManifest = { ...header.manifest,
    members: [structuredClone({ ...member, memberId: 'canary', index: 0 }), member],
    method: { ...header.manifest.method, definition, contentDigest: await digestGeneralImageMethodDefinition(definition) },
    numericRepair: { version: 'general-image-collection-numeric-repair-v1', numericParameters: ['tint'] } };
  const manifestDigest = await digestGeneralImageCollectionManifest(manifest);
  const negative = { candidatePixelDigest: hash(80), reviewReceiptId: hash(81), verdict: 'revise' as const,
    summary: 'The tint is too weak', issues: ['Increase the tint'], metRequirementIds: [], unmetRequirementIds: ['req'] };
  const repair: GeneralImageCollectionRepairProof = { schema: 'general-image-collection-numeric-repair-v1', variantId: 'variant',
    sourcePixelDigest: member.source.sourcePixelDigest, methodContentDigest: manifest.method.contentDigest,
    originalInvocationDigest: invocationDigest, variantInvocationDigest: await digestGeneralImageMethodInvocation({ ...invocation, parameters: [{ name: 'tint', value: 2 }] }),
    negative, negativeDigest: await digestGeneralImageCollectionRepairNegative(negative), changes: [{ name: 'tint', value: 2 }], deadlineAt: item.deadlineAt!,
    proposalReceipt: { taskId: item.taskId!, intentEpoch: 0, policyId: manifest.routingPolicy.policyId, route: 'routine',
      model: manifest.routingPolicy.routine.model, reservedMicros: manifest.routingPolicy.routine.maxCostMicrosPerCall,
      usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 1 } } };
  const trace = { phase: 'repair-executed' as const, variant: repair };
  const terminal = { ...item.terminal!, collectionBinding: { ...item.terminal!.collectionBinding, manifestDigest },
    result: { ...item.terminal!.result!, manifestDigest, methodContentDigest: manifest.method.contentDigest, invocationDigest, repair } };
  const repairedItem: StoredCollectionItem = { ...item, index: 1, repair: trace, terminal,
    admission: { ...terminal.collectionBinding, ledgerId: terminal.ledgerId, ledgerRevision: 1, taskId: item.taskId!, sourceIdentity: member.source,
      methodContentDigest: manifest.method.contentDigest, invocationDigest, visualRequirementsDigest: terminal.result.visualRequirementsDigest,
      budgets: item.budget, deadlineAt: item.deadlineAt!, isCanary: false } };
  const repairedHeader: StoredCollectionHeader = { ...header, manifest, manifestDigest,
    parentReceipt: { ...header.parentReceipt!, manifestDigest, canaryMemberId: 'canary', authorizedMemberIds: ['canary', 'member'], continued: true } };
  holder.value = { ...holder.value, header: repairedHeader, items: [repairedItem] };
  return { ...fixtureData, item: repairedItem, header: repairedHeader, repair };
}

async function sampledHistoryFixture(repaired = false, targetFirst = false, chooseTarget = true) {
  const f = repaired ? await repairFixture() : await fixture();
  const target = f.header.manifest.members.find(member => member.memberId === f.input.memberId);
  if (target?.kind !== 'image') throw new Error('An image member is required.');
  const targetIndex = targetFirst ? 0 : 1;
  const other = structuredClone({ ...target, memberId: 'other', index: targetFirst ? 1 : 0,
    source: { ...target.source, originalSha256: hash(90), sourcePixelDigest: hash(91) } });
  const members = targetFirst ? [{ ...target, index: targetIndex }, other] : [other, { ...target, index: targetIndex }];
  const sheet = { version: 'general-image-cohort-contact-sheet-v1' as const, width: 1152, height: 320, pngSha256: hash(92),
    cells: members.map((member, index) => ({ index, sourcePixelDigest: member.source.sourcePixelDigest, sourceWidth: member.source.width,
      sourceHeight: member.source.height, x: index * 384, y: 0, width: 384, height: 320 })) };
  const routing = f.header.manifest.routingPolicy;
  const policy: GeneralImageCollectionSamplePolicy = { kind: 'sample-trial', version: 'general-image-collection-sample-trial-v1',
    recipeVersion: 'general-image-collection-metadata-strata-v1', memberIds: members.map(member => member.memberId), sheet,
    sheetDigest: await digestGeneralImageCollectionSampleSheet(sheet), routingPolicyId: routing.policyId,
    model: routing.routine.model, modelCeilingMicros: routing.routine.maxCostMicrosPerCall };
  const manifest: GeneralImageCollectionManifest = { ...f.header.manifest, members, canaryPolicy: policy };
  const manifestDigest = await digestGeneralImageCollectionManifest(manifest);
  const chosenMemberId = chooseTarget ? target.memberId : other.memberId;
  const chosenIndex = members.findIndex(member => member.memberId === chosenMemberId);
  const settlement: GeneralImageCollectionSelectionSettlement = { schema: policy.version, collectionId: manifest.collectionId,
    manifestDigest, ledgerId: 'ledger', admissionId: 'parent', executionEpoch: 1, selectionId: 'selection',
    selectionPolicyDigest: await digestGeneralImageCollectionSelectionPolicy(policy), sheetDigest: policy.sheetDigest,
    inputDigest: await digestGeneralImageCollectionSelectionInput(manifest), routingPolicyId: routing.policyId, model: policy.model,
    reservedMicros: policy.modelCeilingMicros, retainedMicros: policy.modelCeilingMicros, chosenIndex, chosenMemberId,
    selectionKind: 'model-choice', fallbackReason: null, decisionDigest: hash(93), reason: 'Selected from the bounded sample',
    modelReceipt: { taskId: 'selection', intentEpoch: 0, policyId: routing.policyId, route: 'routine', model: policy.model,
      reservedMicros: policy.modelCeilingMicros, usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 1 } } };
  const retained = { modelMicros: policy.modelCeilingMicros + f.header.retainedBudget.modelMicros,
    imageMicros: 0, totalMicros: policy.modelCeilingMicros + f.header.retainedBudget.totalMicros };
  const header: StoredCollectionHeader = { ...f.header, manifest, manifestDigest, retainedBudget: retained,
    selection: { status: 'selected', selectionId: settlement.selectionId },
    parentReceipt: { ...f.header.parentReceipt!, manifestDigest, canaryMemberId: chosenMemberId,
      authorizedMemberIds: members.map(member => member.memberId), retained, selection: { state: 'selected', settlement } } };
  const item: StoredCollectionItem = { ...f.item, index: targetIndex,
    terminal: { ...f.item.terminal!, retained, collectionBinding: { ...f.item.terminal!.collectionBinding, manifestDigest },
      result: { ...f.item.terminal!.result!, manifestDigest } },
    admission: f.item.admission ? { ...f.item.admission, manifestDigest, isCanary: chosenMemberId === target.memberId } : null };
  f.holder.value = { ...f.holder.value, header, items: [item] };
  return { ...f, header, item, settlement };
}

async function referenceResultFixture() {
  const f = await fixture(); const original = f.header.manifest.members[0]!;
  if (original.kind !== 'image' || f.header.manifest.method.definition.schema !== 'general-image-method-v1') throw new Error('A V1 image method is required.');
  const definition: GeneralImageMethodDefinition = { ...f.header.manifest.method.definition, referenceSlots: [{ name: 'logo', required: true }] };
  const invocation = { parameters: [], referenceBindings: [{ name: 'logo', assetId: 'collection-reference' }] };
  const invocationDigest = await digestGeneralImageMethodInvocation(invocation);
  const policy: GeneralImageCollectionReferencePolicy = { version: 'general-image-collection-reference-v1', executionRevision: 'fixed-png-reference-v1',
    assetId: 'collection-reference', source: { ...original.source, originalSha256: hash(75) },
    canonicalPngDigest: await sha256Bytes(f.sourceBytes), canonicalPngBytes: f.sourceBytes.length,
    bindings: [{ name: 'logo', assetId: 'collection-reference' }] };
  const manifest: GeneralImageCollectionManifest = { ...f.header.manifest, members: [{ ...original, invocation, invocationDigest }],
    method: { ...f.header.manifest.method, definition, contentDigest: await digestGeneralImageMethodDefinition(definition) }, sharedReference: policy };
  const manifestDigest = await digestGeneralImageCollectionManifest(manifest);
  const referenceSetDigest = await digestGeneralImageCollectionReferenceSet(policy);
  const item: StoredCollectionItem = { ...f.item, terminal: { ...f.item.terminal!, collectionBinding: { ...f.item.terminal!.collectionBinding,
    manifestDigest, referenceSetDigest }, result: { ...f.item.terminal!.result!, manifestDigest, invocationDigest,
      methodContentDigest: manifest.method.contentDigest, referenceSetDigest } } };
  const header: StoredCollectionHeader = { ...f.header, manifest, manifestDigest,
    parentReceipt: { ...f.header.parentReceipt!, manifestDigest }, reference: { storageTag: GENERAL_IMAGE_COLLECTION_REFERENCE_STORAGE_TAG,
      revision: 1, state: 'missing', referenceSetDigest, reservedBytes: 0, thumbnailPngDigest: null, lastRegistration: null } };
  f.holder.value = { ...f.holder.value, header, items: [item] };
  return { ...f, header, item, referenceSetDigest };
}

describe('checked collection history readers', () => {
  it('issues immutable canonical low-alpha source/result tokens and rejects copied or substituted objects', async () => {
    const { reads, input, sourceBytes, resultBytes } = await fixture();
    const source = (await reads.readSource(input))!; const result = (await reads.readResult(input))!;
    expect(Object.isFrozen(source)).toBe(true); expect(Object.isFrozen(source.png)).toBe(true); expect(Object.isFrozen(result.identity)).toBe(true);
    expect(new Uint8Array(await source.png.arrayBuffer())).toEqual(sourceBytes);
    expect(new Uint8Array(await result.png.arrayBuffer())).toEqual(resultBytes);
    expect((await decodeRgba8Png(new Uint8Array(await result.png.arrayBuffer()))).data).toEqual(candidate);
    expect(await reads.isSourceCurrent(source)).toBe(true); expect(await reads.isResultCurrent(result)).toBe(true);
    expect(reads.isIssuedResult(result)).toBe(true); expect(reads.isIssuedResult({ ...result })).toBe(false);
    expect(await reads.isSourceCurrent({ ...source })).toBe(false);
    expect(await reads.isResultCurrent({ ...result, png: source.png })).toBe(false);
  });

  it('refuses changed source pixels, method/base invocation identities and non-accepted terminal receipts', async () => {
    for (const change of ['source', 'invocation', 'method', 'terminal'] as const) {
      const { reads, holder, item, spool, input } = await fixture();
      const result = item.terminal!.result!;
      const changed = change === 'terminal' ? { ...item, executionState: 'unresolved' as const } : change === 'source' ? item
        : { ...item, terminal: { ...item.terminal!, result: { ...result, ...(change === 'invocation' ? { invocationDigest: hash(90) } : { methodContentDigest: hash(90) }) } } };
      holder.value = { ...holder.value, items: [changed], rows: { ...holder.value.rows,
        spool: [{ ...spool, ...(change === 'source' ? { resultPng: spool.sourcePng } : {}) }] } };
      expect(await reads.readResult(input)).toBeNull();
    }
  });

  it('rejects a lifecycle change while awaiting source bytes and a same-revision metadata substitution', async () => {
    const { reads, holder, spool, input } = await fixture(); const entered = deferred(); const gate = deferred();
    class PendingBlob extends Blob { override async arrayBuffer(): Promise<ArrayBuffer> { entered.resolve(); await gate.promise; return super.arrayBuffer(); } }
    holder.value = { ...holder.value, rows: { ...holder.value.rows, spool: [{ ...spool,
      sourcePng: new PendingBlob([await spool.sourcePng.arrayBuffer()], { type: 'image/png' }) }] } };
    const pending = reads.readSource(input); await entered.promise; holder.current = false; gate.resolve();
    expect(await pending).toBeNull();
    holder.current = true; const result = (await reads.readResult(input))!;
    holder.value = { ...holder.value, items: [{ ...holder.value.items[0]!, taskId: 'substituted-task' }] };
    expect(await reads.isResultCurrent(result)).toBe(false);
  });

  it('allows stopped history but rejects stale revisions and released result bytes', async () => {
    const { reads, holder, header, item, spool, input } = await fixture();
    holder.value = { ...holder.value, header: { ...header, stopped: true } };
    const result = (await reads.readResult(input))!; expect(await reads.isResultCurrent(result)).toBe(true);
    holder.value = { ...holder.value, items: [{ ...item, revision: item.revision + 1 }] };
    expect(await reads.isResultCurrent(result)).toBe(false); expect(await reads.readResult(input)).toBeNull();
    holder.value = { ...holder.value, items: [item], rows: { ...holder.value.rows, spool: [{ ...spool, resultPng: null }] } };
    expect(await reads.isResultCurrent(result)).toBe(false); expect(await reads.readResult(input)).toBeNull();
  });

  it('requires the actual canary and exact V3 proof/overlay, registering the token as a checked result too', async () => {
    const { reads, holder, header, item, spool, input } = await fixture(true);
    const token = (await reads.readCanary(input))!;
    expect(token.overlay).not.toBeNull(); expect(token.preparation).toEqual(item.preparation);
    expect(reads.isIssuedResult(token)).toBe(true); expect(await reads.isResultCurrent(token)).toBe(true);
    expect(await reads.isCanaryCurrent(token)).toBe(true); expect(await reads.isCanaryCurrent({ ...token })).toBe(false);
    holder.value = { ...holder.value, header: { ...header, parentReceipt: { ...header.parentReceipt!, canaryMemberId: 'another' } } };
    expect(await reads.isCanaryCurrent(token)).toBe(false); expect(await reads.readCanary(input)).toBeNull();
    holder.value = { ...holder.value, header, rows: { ...holder.value.rows, spool: [{ ...spool, overlayPng: null }] } };
    expect(await reads.readCanary(input)).toBeNull();
    holder.value = { ...holder.value, rows: { ...holder.value.rows, spool: [spool] }, items: [{ ...item, overlayPngDigest: hash(99) }] };
    expect(await reads.readCanary(input)).toBeNull();
  });
});

describe('checked numeric-repair collection results', () => {
  it('rejects a repaired result for the actual chosen trial and invalidates an earlier token when the choice changes', async () => {
    const { reads, input, holder, header } = await repairFixture();
    const result = (await reads.readResult(input))!;
    holder.value = { ...holder.value, header: { ...header, parentReceipt: { ...header.parentReceipt!, canaryMemberId: input.memberId } } };
    expect(await reads.readResult(input)).toBeNull(); expect(await reads.isResultCurrent(result)).toBe(false);
  });

  it('retains the original invocation and full inert proof, without failed-candidate pixels or V3 resolution fields', async () => {
    const { reads, input, holder, repair, resultBytes } = await repairFixture();
    const result = (await reads.readResult(input))!;
    expect(result.identity.invocationDigest).toBe(repair.originalInvocationDigest);
    expect(result.identity.repair).toEqual(repair); expect(result.identity.resolvedInvocationDigest).toBeUndefined();
    expect(Object.isFrozen(result.identity.repair?.changes)).toBe(true);
    expect(new Uint8Array(await result.png.arrayBuffer())).toEqual(resultBytes);
    expect(Object.keys(result).sort()).toEqual(['fence', 'identity', 'memberId', 'png', 'revision']);
    expect(await reads.isResultCurrent(result)).toBe(true);
    holder.value = { ...holder.value, header: { ...holder.value.header, stopped: true } };
    expect(await reads.isResultCurrent(result)).toBe(true);
    expect(reads.isIssuedResult({ ...result })).toBe(false);
  });

  it('refuses disabled policy, out-of-range changes and altered negative/proposal/source/method identities', async () => {
    for (const change of ['policy', 'range', 'negative', 'proposal', 'source', 'method', 'variant', 'old-proof'] as const) {
      const { reads, input, holder, header, item, repair } = await repairFixture();
      if (change === 'policy') {
        const { numericRepair: omitted, ...manifest } = header.manifest; void omitted;
        const manifestDigest = await digestGeneralImageCollectionManifest(manifest);
        holder.value = { ...holder.value, header: { ...header, manifest, manifestDigest }, items: [{ ...item, terminal: { ...item.terminal!,
          collectionBinding: { ...item.terminal!.collectionBinding, manifestDigest }, result: { ...item.terminal!.result!, manifestDigest } } }] };
      } else {
        const changed: GeneralImageCollectionRepairProof = { ...repair,
          ...(change === 'range' ? { changes: [{ name: 'tint', value: 11 }] } : {}),
          ...(change === 'negative' ? { negative: { ...repair.negative, unmetRequirementIds: ['another-requirement'] } } : {}),
          ...(change === 'proposal' ? { proposalReceipt: { ...repair.proposalReceipt, model: 'another-model' } } : {}),
          ...(change === 'source' ? { sourcePixelDigest: hash(99) } : {}),
          ...(change === 'method' ? { methodContentDigest: hash(99) } : {}),
          ...(change === 'variant' ? { variantInvocationDigest: hash(99) } : {}),
          ...(change === 'old-proof' ? { schema: 'old-proof' as GeneralImageCollectionRepairProof['schema'] } : {}) };
        const trace = { phase: 'repair-executed' as const, variant: changed };
        holder.value = { ...holder.value, items: [{ ...item, repair: trace, terminal: { ...item.terminal!,
          result: { ...item.terminal!.result!, repair: changed } } }] };
      }
      expect(await reads.readResult(input)).toBeNull();
    }
  });

  it('requires the exact stored task, attempt, deadline and executed trace, including currentness after issuance', async () => {
    for (const change of ['task', 'attempt', 'deadline', 'trace', 'phase', 'duplicate-ready-proof'] as const) {
      const { reads, input, holder, item, repair } = await repairFixture();
      const result = (await reads.readResult(input))!;
      const changed: StoredCollectionItem = { ...item, ...(change === 'task' ? { taskId: 'substitute' } : {}),
        ...(change === 'attempt' ? { attemptId: 'substitute' } : {}), ...(change === 'deadline' ? { deadlineAt: item.deadlineAt! + 1 } : {}),
        ...(change === 'trace' ? { repair: { phase: 'repair-executed', variant: { ...repair, variantId: 'substitute' } } } : {}),
        ...(change === 'phase' ? { repair: { phase: 'variant-issued', variant: repair } } : {}),
        ...(change === 'duplicate-ready-proof' ? { terminal: { ...item.terminal!, repair: { phase: 'repair-executed', variant: repair } } } : {}) };
      holder.value = { ...holder.value, items: [changed] };
      expect(await reads.isResultCurrent(result)).toBe(false); expect(await reads.readResult(input)).toBeNull();
    }
  });

  it('rejects unchanged failed-candidate pixels even when the retained PNG itself is valid', async () => {
    const { reads, input, holder, item, repair } = await repairFixture();
    const negative = { ...repair.negative, candidatePixelDigest: item.terminal!.result!.candidatePixelDigest };
    const changed = { ...repair, negative, negativeDigest: await digestGeneralImageCollectionRepairNegative(negative) };
    const trace = { phase: 'repair-executed' as const, variant: changed };
    holder.value = { ...holder.value, items: [{ ...item, repair: trace, terminal: { ...item.terminal!,
      result: { ...item.terminal!.result!, repair: changed } } }] };
    expect(await reads.readResult(input)).toBeNull();
  });

  it('rechecks the repair deadline after awaiting retained result bytes', async () => {
    const { reads, input, holder, item, spool } = await repairFixture(); const entered = deferred(); const gate = deferred();
    class PendingBlob extends Blob { override async arrayBuffer(): Promise<ArrayBuffer> { entered.resolve(); await gate.promise; return super.arrayBuffer(); } }
    holder.value = { ...holder.value, rows: { ...holder.value.rows, spool: [{ ...spool,
      resultPng: new PendingBlob([await spool.resultPng.arrayBuffer()], { type: 'image/png' }) }] } };
    const pending = reads.readResult(input); await entered.promise;
    holder.value = { ...holder.value, items: [{ ...item, deadlineAt: item.deadlineAt! + 1 }] };
    gate.resolve(); expect(await pending).toBeNull();
  });
});

describe('sampled collection trial readers', () => {
  it('issues the worker-selected second member without persisting sample pixels or issuing copied history objects', async () => {
    const { reads, input, holder } = await sampledHistoryFixture();
    const token = (await reads.readCanary(input))!;
    expect(token.memberId).toBe(input.memberId); expect(await reads.isCanaryCurrent(token)).toBe(true);
    expect(await reads.isCanaryCurrent({ ...token })).toBe(false); expect(reads.isIssuedResult({ ...token })).toBe(false);
    expect(holder.value.rows.spool).toHaveLength(1); expect(token).not.toHaveProperty('sheet');
    expect(token).not.toHaveProperty('selection');
  });

  it('never falls back to first eligibility for pending or blocked history', async () => {
    for (const state of ['pending', 'blocked'] as const) {
      const { reads, input, holder, header, settlement } = await sampledHistoryFixture(false, true);
      const selection = state === 'pending' ? { state: 'pending' as const } : { state: 'blocked' as const, reason: 'transport-uncertain' as const,
        reservation: { selectionId: settlement.selectionId, selectionPolicyDigest: settlement.selectionPolicyDigest,
          sheetDigest: settlement.sheetDigest, inputDigest: settlement.inputDigest, reservedMicros: settlement.reservedMicros,
          retainedMicros: settlement.retainedMicros, dispatch: 'unknown' as const, modelReceipt: null, decisionDigest: null } };
      holder.value = { ...holder.value, header: { ...header, parentReceipt: { ...header.parentReceipt!, canaryMemberId: null,
        continued: false, authorizedMemberIds: [], selection } } };
      expect(await reads.readCanary(input)).toBeNull(); expect(await reads.readResult(input)).toBeNull();
    }
  });

  it('allows repair of the unchosen first member but refuses repair of the actual chosen member', async () => {
    const unchosen = await sampledHistoryFixture(true, true, false);
    expect(await unchosen.reads.readResult(unchosen.input)).not.toBeNull();
    const chosen = await sampledHistoryFixture(true, false, true);
    expect(await chosen.reads.readResult(chosen.input)).toBeNull();
  });

  it('keeps a late stopped worker choice inert when local selection remains interrupted', async () => {
    const { reads, input, holder, header } = await sampledHistoryFixture();
    const token = (await reads.readCanary(input))!;
    holder.value = { ...holder.value, header: { ...header, selection: { status: 'blocked', reason: 'interrupted', reservation: null },
      parentReceipt: { ...header.parentReceipt!, stopped: true } } };
    expect(await reads.readResult(input)).toBeNull(); expect(await reads.readCanary(input)).toBeNull();
    expect(await reads.isResultCurrent(token)).toBe(false); expect(await reads.isCanaryCurrent(token)).toBe(false);
  });
});

describe('reference-bound accepted collection results', () => {
  it('verifies the exact reference set without requiring retained reference PNGs for result delivery', async () => {
    const { reads, input, holder, header, referenceSetDigest } = await referenceResultFixture();
    const result = (await reads.readResult(input))!;
    expect(result.identity.referenceSetDigest).toBe(referenceSetDigest);
    expect(await reads.isResultCurrent(result)).toBe(true);
    holder.value = { ...holder.value, header: { ...header, reference: { ...header.reference!, revision: header.reference!.revision + 1 } } };
    expect(await reads.isResultCurrent(result)).toBe(true);
    expect(holder.value.rows.spool).toHaveLength(1);
  });

  it('rejects an omitted or substituted set digest under a frozen reference policy', async () => {
    for (const change of ['omitted', 'substituted'] as const) {
      const { reads, input, holder, item } = await referenceResultFixture();
      const { referenceSetDigest: omittedResult, ...result } = item.terminal!.result!; void omittedResult;
      const { referenceSetDigest: omittedBinding, ...binding } = item.terminal!.collectionBinding; void omittedBinding;
      holder.value = { ...holder.value, items: [{ ...item, terminal: { ...item.terminal!,
        collectionBinding: { ...binding, ...(change === 'substituted' ? { referenceSetDigest: hash(77) } : {}) },
        result: { ...result, ...(change === 'substituted' ? { referenceSetDigest: hash(77) } : {}) } } }] };
      expect(await reads.readResult(input)).toBeNull();
    }
  });

  it('rejects an unexpected reference digest on legacy results and invalidates changed reference policy metadata', async () => {
    const legacy = await fixture(); const item = legacy.item;
    const original = (await legacy.reads.readResult(legacy.input))!;
    expect(original.identity).not.toHaveProperty('referenceSetDigest');
    legacy.holder.value = { ...legacy.holder.value, items: [{ ...item, terminal: { ...item.terminal!,
      collectionBinding: { ...item.terminal!.collectionBinding, referenceSetDigest: hash(77) },
      result: { ...item.terminal!.result!, referenceSetDigest: hash(77) } } }] };
    expect(await legacy.reads.readResult(legacy.input)).toBeNull();
    const f = await referenceResultFixture(); const result = (await f.reads.readResult(f.input))!;
    f.holder.value = { ...f.holder.value, header: { ...f.header, manifest: { ...f.header.manifest,
      sharedReference: { ...f.header.manifest.sharedReference!, canonicalPngDigest: hash(78) } } } };
    expect(await f.reads.isResultCurrent(result)).toBe(false); expect(await f.reads.readResult(f.input)).toBeNull();
  });
});


describe('inert V4 collection canary reads', () => {
  it('checks stored reference-aware support without requiring a live capability or issuing preparation', async () => {
    const f = await referenceResultFixture(); const member = f.header.manifest.members[0]!; if (member.kind !== 'image') throw new Error('image');
    const model = { modelId: 'sam', checkpointSha256: hash(9), executionRevision: 'native-v1' };
    const definition: GeneralImageMethodDefinition = { ...f.header.manifest.method.definition, schema: 'general-image-method-v4', artifact: { kind: 'python', program: 'def edit(images, context): pass' },
      referenceSlots: [{ name: 'logo', required: true }], regionPreparation: { kind: 'sam-text', model, queryParts: [{ kind: 'literal', text: 'truck' }], matches: 'exactly-one', target: 'inside' } };
    const manifest = { ...f.header.manifest, method: { ...f.header.manifest.method, definition, contentDigest: await digestGeneralImageMethodDefinition(definition) } };
    const manifestDigest = await digestGeneralImageCollectionManifest(manifest);
    const witness = projectGeneralImageCollectionReferenceWitness(manifest.sharedReference!, 'logo')!;
    const preparation = { methodContentDigest: manifest.method.contentDigest, originalInvocationDigest: member.invocationDigest, resolvedInvocationDigest: hash(30),
      sourceDigest: member.source.sourcePixelDigest, sourceSha256: member.source.sourcePixelDigest, protectionDigest: null, effectiveMaskSha256: hash(31), model,
      completedOperations: 1, logicalOperations: 1, supportOrigin: 'computed' as const, originPreparationId: 'preparation', supportKey: hash(32), proofRevision: 'sam-source-reference-v1' as const,
      referenceWitness: witness, referenceWitnessDigest: await digestGeneralImageMethodReferenceWitness(witness) };
    const terminal = { ...f.item.terminal!, collectionBinding: { ...f.item.terminal!.collectionBinding, manifestDigest }, result: { ...f.item.terminal!.result!, manifestDigest,
      methodContentDigest: manifest.method.contentDigest, preparation, resolvedInvocationDigest: preparation.resolvedInvocationDigest } };
    const item = { ...f.item, preparation, terminal, overlayPngDigest: await sha256Bytes(f.sourceBytes) };
    const header = { ...f.header, manifest, manifestDigest, stopped: true, parentReceipt: { ...f.header.parentReceipt!, manifestDigest, stopped: true } };
    const spool = { ...f.spool, overlayPng: png(f.sourceBytes) };
    f.holder.value = { ...f.holder.value, header, items: [item], rows: { ...f.holder.value.rows, spool: [spool] } };
    const result = (await f.reads.readResult(f.input))!; const canary = (await f.reads.readCanary(f.input))!;
    expect(result.identity.preparation).toEqual(preparation); expect(canary.overlay).not.toBeNull(); expect(canary.preparation).toEqual(preparation);
    expect(isIssuedGeneralImageMethodRegionPreparationSummary(canary.preparation)).toBe(false);
    expect(await f.reads.isCanaryCurrent(canary)).toBe(true);
    f.holder.value = { ...f.holder.value, rows: { ...f.holder.value.rows, spool: [{ ...spool, overlayPng: null }] } };
    expect(await f.reads.readCanary(f.input)).toBeNull();
    f.holder.value = { ...f.holder.value, rows: { ...f.holder.value.rows, spool: [spool] }, items: [{ ...item, preparation: { ...preparation, referenceWitnessDigest: hash(0) },
      terminal: { ...terminal, result: { ...terminal.result, preparation: { ...preparation, referenceWitnessDigest: hash(0) } } } }] };
    expect(await f.reads.readResult(f.input)).toBeNull(); expect(await f.reads.readCanary(f.input)).toBeNull();
  });
});
