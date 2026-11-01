import { describe, expect, it } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation } from '@/lib/automation/generalImage/methodProtocol';
import { digestGeneralImageCohortManifest } from '@/lib/automation/generalImage/cohortProtocol';
import type { GeneralImageCohortManifest } from '@/lib/automation/generalImage/cohortTypes';
import { GENERAL_IMAGE_COHORT_SELECTION_SCHEMA, GENERAL_IMAGE_COHORT_SELECTION_SHEET_SCHEMA, type GeneralImageCohortSelectionResult } from '@/lib/automation/generalImage/cohortSelectionTypes';
import { GENERAL_IMAGE_PROTOCOL } from '@/lib/automation/generalImage/types';
import { digestGeneralImageCohortSelectionDecision, digestGeneralImageCohortSelectionInput, digestGeneralImageCohortSelectionPolicy, digestGeneralImageCohortSelectionSheet, isIssuedGeneralImageCohortSelectionResult } from '@/lib/automation/generalImage/cohortSelectionProtocol';
import { isVerifiedGeneralImageCohortSelection, verifyGeneralImageCohortSelection } from './generalImageCohortSelection';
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

describe('current browser cohort selection evidence', () => {
  it('issues a current chosen-member token without promoting JSON history or advisory hints', async () => {
    const f = await fixture();
    const decision = { kind: 'chosen' as const, chosenIndex: 1, reason: 'A different angle.', hints: [{ index: 0, suitability: 'unsuitable' as const, reason: 'Small target.' }] };
    const result: GeneralImageCohortSelectionResult = { status: 'selected', decision, receipt: { ...f.reservation, schema: GENERAL_IMAGE_COHORT_SELECTION_SCHEMA, selectionId: 'selection', chosenIndex: 1, chosenItemId: f.manifest.items[1]!.itemId, selectionKind: 'model-choice', fallbackReason: null, decisionDigest: await digestGeneralImageCohortSelectionDecision(decision), modelReceipt: f.modelReceipt } };
    const token = (await verifyGeneralImageCohortSelection(f.request, f.manifest, result, () => true))!;
    expect(token.chosenItemId).toBe(f.manifest.items[1]!.itemId);
    expect(isVerifiedGeneralImageCohortSelection(token)).toBe(true);
    expect(isIssuedGeneralImageCohortSelectionResult(token.result)).toBe(true);
    expect(isVerifiedGeneralImageCohortSelection(JSON.parse(JSON.stringify(token)))).toBe(false);
    expect(f.manifest.items).toHaveLength(2);
    expect(await verifyGeneralImageCohortSelection(f.request, f.manifest, result, () => false)).toBeNull();
    expect(await verifyGeneralImageCohortSelection(f.request, f.manifest, { ...result, receipt: { ...result.receipt, chosenItemId: f.manifest.items[0]!.itemId } }, () => true)).toBeNull();
    expect(await verifyGeneralImageCohortSelection(f.request, f.manifest, { ...result, receipt: { ...result.receipt, modelReceipt: { ...f.modelReceipt, usage: { ...f.modelReceipt.usage, inputTokens: f.manifest.routingPolicy.maxInputTokens + 1 } } } }, () => true)).toBeNull();
  });

  it('allows only an explicitly settled fallback and retains authenticated blocked overage in full', async () => {
    const f = await fixture();
    const fallback: GeneralImageCohortSelectionResult = { status: 'selected', decision: null, receipt: { ...f.reservation, schema: GENERAL_IMAGE_COHORT_SELECTION_SCHEMA, selectionId: 'selection', chosenIndex: 0, chosenItemId: f.manifest.items[0]!.itemId, selectionKind: 'first-photo-fallback', fallbackReason: 'schema-invalid', decisionDigest: null, modelReceipt: f.modelReceipt } };
    expect((await verifyGeneralImageCohortSelection(f.request, f.manifest, fallback, () => true))?.chosenItemId).toBe(f.manifest.items[0]!.itemId);
    const blocked: GeneralImageCohortSelectionResult = { status: 'blocked', reason: 'accounting-uncertain', dispatch: 'dispatched', reservation: { ...f.reservation, retainedMicros: f.reservation.reservedMicros + 10 } };
    const token = (await verifyGeneralImageCohortSelection(f.request, f.manifest, blocked, () => true))!;
    expect(token.chosenItemId).toBeNull();
    expect(token.result.status === 'blocked' && token.result.reservation.retainedMicros).toBe(f.reservation.reservedMicros + 10);
  });
});
