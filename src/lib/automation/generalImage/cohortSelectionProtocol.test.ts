import { describe, expect, it } from 'vitest';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation } from './methodProtocol';
import { digestGeneralImageCohortManifest, parseGeneralImageCohortManifest, verifyGeneralImageCohortAdmission } from './cohortProtocol';
import { parseGeneralImageStoredCohortManifest } from './cohortHistory';
import { COHORT_MANIFEST_JSON_BUDGET } from './cohortManifestShape';
import { parseGeneralImageWorkerStatus } from './protocol';
import { GENERAL_IMAGE_PROTOCOL } from './types';
import type { GeneralImageCohortManifest } from './cohortTypes';
import { GENERAL_IMAGE_COHORT_SELECTION_SCHEMA, GENERAL_IMAGE_COHORT_SELECTION_SHEET_SCHEMA, type GeneralImageCohortSelectionDecision } from './cohortSelectionTypes';
import { issueGeneralImageCohortSelectionResult, isIssuedGeneralImageCohortSelectionResult, digestGeneralImageCohortSelectionDecision, digestGeneralImageCohortSelectionInput, digestGeneralImageCohortSelectionPolicy, digestGeneralImageCohortSelectionSheet, parseGeneralImageCohortSelectionDecision, parseGeneralImageCohortSelectionModelResult, parseGeneralImageCohortSelectionReceipt, parseGeneralImageCohortSelectionResult, parseGeneralImageCohortSelectionSheet, projectGeneralImageCohortSelectionModelRequest, verifyGeneralImageCohortSelectionRequest, verifyGeneralImageCohortSelectionResult } from './cohortSelectionProtocol';

async function fixture() {
  const definition = { schema: 'general-image-method-v1' as const, name: 'Tint', purpose: 'Tint the photo', appliesWhen: 'A photo is present', excludes: '', guidance: 'PRIVATE_GUIDANCE', parameters: [], referenceSlots: [], artifact: { kind: 'python' as const, program: 'PRIVATE_CODE' } };
  const items = await Promise.all(['a', 'b'].map(async (hash, index) => {
    const invocation = { parameters: [], referenceBindings: [] };
    return { itemId: `item-${index}`, sourcePixelDigest: hash.repeat(64), width: 1, height: 1, invocation, invocationDigest: await digestGeneralImageMethodInvocation(invocation) };
  }));
  const legacy: GeneralImageCohortManifest = { cohortId: 'cohort', items, method: { methodId: 'method', version: 1, contentDigest: await digestGeneralImageMethodDefinition(definition), parentDigest: null, definition, provenance: { model: 'routine', route: 'repair' } },
    goal: 'Tint the photo', visualRequirements: [{ id: 'req-1', text: 'Visible tint' }], sharePreviews: true, shareImageService: false, imageService: null, serviceContextDigest: null, routingPolicy: GENERAL_IMAGE_TEST_POLICY, budgets: { modelMicros: 1_000_000, imageMicros: 0, totalMicros: 1_000_000 } };
  const png = encodeRgba8Png({ width: 1152, height: 320, data: new Uint8Array(1152 * 320 * 4) });
  const sheet = { version: GENERAL_IMAGE_COHORT_SELECTION_SHEET_SCHEMA, width: 1152, height: 320, pngSha256: await sha256Bytes(png), cells: items.map((item, index) => ({ index, sourcePixelDigest: item.sourcePixelDigest, sourceWidth: item.width, sourceHeight: item.height, x: index * 384, y: 0, width: 384, height: 320 })) };
  const policy = { kind: 'representative' as const, version: GENERAL_IMAGE_COHORT_SELECTION_SCHEMA, sheet, sheetDigest: await digestGeneralImageCohortSelectionSheet(sheet), routingPolicyId: GENERAL_IMAGE_TEST_POLICY.policyId, model: GENERAL_IMAGE_TEST_POLICY.routine.model, modelCeilingMicros: GENERAL_IMAGE_TEST_POLICY.routine.maxCostMicrosPerCall };
  const manifest = { ...legacy, canarySelectionPolicy: policy };
  const request = { version: GENERAL_IMAGE_PROTOCOL, cohortId: manifest.cohortId, manifestDigest: await digestGeneralImageCohortManifest(manifest), admissionId: 'admission', selectionPolicyDigest: await digestGeneralImageCohortSelectionPolicy(policy), sheetDigest: policy.sheetDigest, sheetPngBase64: btoa(Array.from(png, byte => String.fromCharCode(byte)).join('')) };
  const reservation = { cohortId: request.cohortId, manifestDigest: request.manifestDigest, admissionId: request.admissionId, selectionPolicyDigest: request.selectionPolicyDigest, sheetDigest: request.sheetDigest, inputDigest: await digestGeneralImageCohortSelectionInput(manifest), routingPolicyId: policy.routingPolicyId, model: policy.model, reservedMicros: policy.modelCeilingMicros, retainedMicros: policy.modelCeilingMicros };
  const modelReceipt = { taskId: 'selection', intentEpoch: 0, policyId: policy.routingPolicyId, route: 'routine' as const, model: policy.model, reservedMicros: policy.modelCeilingMicros, usage: { inputTokens: 10, outputTokens: 2, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 1 } };
  return { legacy, manifest, request, reservation, modelReceipt };
}

describe('closed parent cohort representative selection', () => {
  it('discovers selection readiness separately from ordinary model readiness', () => {
    const status = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: GENERAL_IMAGE_TEST_POLICY.routine.model, providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null };
    expect(parseGeneralImageWorkerStatus(status)?.cohortSelection).toBeUndefined();
    expect(parseGeneralImageWorkerStatus({ ...status, cohortSelection: { version: GENERAL_IMAGE_COHORT_SELECTION_SCHEMA, ready: true } })?.cohortSelection?.ready).toBe(true);
    expect(parseGeneralImageWorkerStatus({ ...status, cohortSelection: { version: GENERAL_IMAGE_COHORT_SELECTION_SCHEMA, ready: true, endpoint: 'arbitrary' } })).toBeNull();
  });

  it('preserves legacy first-photo bytes without injecting defaults', async () => {
    const { legacy } = await fixture();
    const before = canonicalStableJson(legacy, COHORT_MANIFEST_JSON_BUDGET);
    const parsed = parseGeneralImageCohortManifest(legacy)!;
    expect(parsed).not.toHaveProperty('canarySelectionPolicy');
    expect(canonicalStableJson(parsed, COHORT_MANIFEST_JSON_BUDGET)).toBe(before);
    expect(parseGeneralImageStoredCohortManifest(legacy)?.manifest).toBe(legacy);
    expect(await digestGeneralImageCohortManifest(parsed)).toBe(await digestGeneralImageCohortManifest(legacy));
  });

  it('binds deterministic sheet geometry, every member, routine ceiling and PNG identity', async () => {
    const { manifest, request } = await fixture();
    expect(await verifyGeneralImageCohortSelectionRequest(request, manifest)).toBe(true);
    expect(await verifyGeneralImageCohortAdmission({ version: GENERAL_IMAGE_PROTOCOL, manifest, manifestDigest: request.manifestDigest })).toBe(true);
    const policy = manifest.canarySelectionPolicy;
    expect(parseGeneralImageCohortSelectionSheet({ ...policy.sheet, cells: policy.sheet.cells.map(cell => ({ ...cell, x: 0 })) })).toBeNull();
    expect(parseGeneralImageCohortManifest({ ...manifest, canarySelectionPolicy: { ...policy, modelCeilingMicros: policy.modelCeilingMicros + 1 } })).toBeNull();
    expect(parseGeneralImageCohortManifest({ ...manifest, canarySelectionPolicy: { ...policy, sheet: { ...policy.sheet, cells: [...policy.sheet.cells].reverse() } } })).toBeNull();
    expect(await verifyGeneralImageCohortSelectionRequest({ ...request, manifestDigest: 'f'.repeat(64) }, manifest)).toBe(false);
    expect(await verifyGeneralImageCohortSelectionRequest(request, { ...manifest, goal: 'Substituted goal' })).toBe(false);
    expect(await verifyGeneralImageCohortSelectionRequest({ ...request, sheetPngBase64: 'not-png' }, manifest)).toBe(false);
  });

  it('accepts only in-range choices, exact group partitions and unique bounded hints', () => {
    const decision = { kind: 'chosen', chosenIndex: 1, reason: 'Different angle.', groups: [{ label: 'Front', indexes: [0] }, { label: 'Side', indexes: [1] }], hints: [{ index: 1, suitability: 'uncertain', reason: 'Small target.' }] };
    expect(parseGeneralImageCohortSelectionDecision(decision, 2)).toEqual(decision);
    expect(parseGeneralImageCohortSelectionDecision({ ...decision, chosenIndex: 2 }, 2)).toBeNull();
    expect(parseGeneralImageCohortSelectionDecision({ ...decision, groups: [{ label: 'Duplicate', indexes: [0, 0] }] }, 2)).toBeNull();
    expect(parseGeneralImageCohortSelectionDecision({ ...decision, groups: [{ label: 'Missing', indexes: [0] }] }, 2)).toBeNull();
    expect(parseGeneralImageCohortSelectionDecision({ ...decision, hints: [decision.hints[0], decision.hints[0]] }, 2)).toBeNull();
    expect(parseGeneralImageCohortSelectionDecision({ ...decision, sourceId: 'invented' }, 2)).toBeNull();
    expect(parseGeneralImageCohortSelectionDecision({ ...decision, kind: 'unsupported', chosenIndex: null }, 2)?.kind).toBe('unsupported');
    expect(parseGeneralImageCohortSelectionDecision({ ...decision, reason: 'x'.repeat(401) }, 2)).toBeNull();
  });

  it('projects only preview/index and declarative task context to the provider', async () => {
    const { manifest, request } = await fixture();
    const projected = projectGeneralImageCohortSelectionModelRequest(manifest, 'selection', request.sheetPngBase64)!;
    const encoded = JSON.stringify(projected);
    expect(projected.sheet.cells).toEqual([{ index: 0, x: 0, y: 0, width: 384, height: 320 }, { index: 1, x: 384, y: 0, width: 384, height: 320 }]);
    for (const privateValue of ['PRIVATE_CODE', 'PRIVATE_GUIDANCE', 'sourcePixelDigest', 'contentDigest', 'qualification', 'invocation', 'itemId', 'cohortId']) expect(encoded).not.toContain(privateValue);
    expect(projected).not.toHaveProperty('proposal');
  });

  it('distinguishes accounted model choice or fallback from blocked uncertainty', async () => {
    const { manifest, request, reservation, modelReceipt } = await fixture();
    const decision: GeneralImageCohortSelectionDecision = { kind: 'chosen', chosenIndex: 1, reason: 'Useful angle.' };
    const receipt = { ...reservation, schema: GENERAL_IMAGE_COHORT_SELECTION_SCHEMA, selectionId: 'selection', chosenIndex: 1, chosenItemId: 'item-1', selectionKind: 'model-choice' as const, fallbackReason: null, decisionDigest: await digestGeneralImageCohortSelectionDecision(decision), modelReceipt };
    const selected = { status: 'selected' as const, receipt, decision };
    expect(await verifyGeneralImageCohortSelectionResult(request, manifest, selected)).toBe(true);
    expect(isIssuedGeneralImageCohortSelectionResult(selected)).toBe(false);
    const memberCount: number = manifest.items.length;
    expect(parseGeneralImageCohortSelectionReceipt(receipt, memberCount)).not.toBeNull();
    expect(parseGeneralImageCohortSelectionResult(selected, memberCount)).not.toBeNull();
    for (const invalidCount of [0, 1, 13, 2.5]) {
      expect(parseGeneralImageCohortSelectionReceipt(receipt, invalidCount)).toBeNull();
      expect(parseGeneralImageCohortSelectionResult(selected, invalidCount)).toBeNull();
      expect(issueGeneralImageCohortSelectionResult(selected, invalidCount)).toBeNull();
    }
    const issued = issueGeneralImageCohortSelectionResult(selected, memberCount)!;
    expect(isIssuedGeneralImageCohortSelectionResult(issued)).toBe(true);
    expect(isIssuedGeneralImageCohortSelectionResult(JSON.parse(JSON.stringify(issued)))).toBe(false);
    expect(issued.status === 'selected' && Object.isFrozen(issued.receipt.modelReceipt.usage)).toBe(true);
    expect(await verifyGeneralImageCohortSelectionResult(request, manifest, { ...selected, receipt: { ...receipt, chosenItemId: 'item-0' } })).toBe(false);
    const unsupported: GeneralImageCohortSelectionDecision = { kind: 'unsupported', chosenIndex: null, reason: 'No useful distinction.' };
    const fallback = { status: 'selected' as const, receipt: { ...receipt, chosenIndex: 0, chosenItemId: 'item-0', selectionKind: 'first-photo-fallback' as const, fallbackReason: 'unsupported' as const, decisionDigest: await digestGeneralImageCohortSelectionDecision(unsupported) }, decision: unsupported };
    expect(await verifyGeneralImageCohortSelectionResult(request, manifest, fallback)).toBe(true);
    expect(parseGeneralImageCohortSelectionModelResult({ decision: null, receipt: modelReceipt }, 2)).toEqual({ decision: null, receipt: modelReceipt });
    expect(parseGeneralImageCohortSelectionModelResult({ decision: null, receipt: { ...modelReceipt, usage: null } }, 2)).toBeNull();
    expect(parseGeneralImageCohortSelectionReceipt({ ...receipt, modelReceipt: { ...modelReceipt, usage: null } })).toBeNull();
    const blocked = { status: 'blocked' as const, reason: 'transport-uncertain' as const, dispatch: 'unknown' as const, reservation };
    expect(await verifyGeneralImageCohortSelectionResult(request, manifest, blocked)).toBe(true);
    expect(parseGeneralImageCohortSelectionResult({ ...blocked, reservation: { ...reservation, retainedMicros: 0 } })).toBeNull();
    expect(parseGeneralImageCohortSelectionResult({ ...blocked, chosenIndex: 0 })).toBeNull();
    expect(parseGeneralImageCohortSelectionResult({ ...selected, decision: { ...decision, chosenIndex: 0 } })).toBeNull();
  });
});
