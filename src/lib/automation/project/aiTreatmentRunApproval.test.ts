import { describe, expect, it } from 'vitest';

import { createAiTreatmentPlanArtifact } from './aiTreatmentPlan';
import {
  AI_TREATMENT_RUN_APPROVAL_MAX_BYTES,
  AI_TREATMENT_RUN_APPROVAL_MAX_EVIDENCE_BYTES,
  AI_TREATMENT_RUN_APPROVAL_MAX_SOURCE_BYTES,
  aiTreatmentRunApprovalCanaryMatches,
  aiTreatmentRunApprovalTargetsMatch,
  createAiTreatmentRunApproval,
  parseAiTreatmentRunApproval,
  serializeAiTreatmentRunApproval,
} from './aiTreatmentRunApproval';

const digest = (letter: string) => letter.repeat(64);

function plan() {
  return createAiTreatmentPlanArtifact({
    createdAt: '2026-07-28T12:00:00.000Z', goal: 'Reduce chroma noise without removing grain.', modelLabel: 'Gemini Flash', providerLabel: 'Gemini',
    projectId: 'project-1', projectUpdatedAt: 42,
    recipeSnapshot: { id: 'denoise', name: 'Denoise', description: 'Reduce noise.', loop: 'product-cleanup', tags: ['ai'], steps: [{ type: 'apply-photo-action', action: 'denoise' }, { type: 'export', export: { fileSuffix: 'ai-treatment', format: 'png' } }] },
    selectedProjectRefIds: ['document-1'], toolCallSummaries: [{ command: 'run-recipe-json', stepCount: 2, tool: 'gimpshop.apply_recipe' }],
  });
}

async function approval() {
  return await createAiTreatmentRunApproval({
    createdAt: '2026-07-28T12:01:00.000Z', planningMode: 'mock', plan: plan(),
    targets: [
      { ordinal: 1, mediaType: 'image/png', sourceWitness: { kind: 'file-content-v2', byteLength: 5, lastModified: 7, sha256: digest('a') } },
      { ordinal: 2, mediaType: 'image/jpeg', sourceWitness: { kind: 'file-content-v2', byteLength: 6, lastModified: 8, sha256: digest('b') } },
    ],
    canary: {
      targetOrdinal: 1,
      screenshot: { relativePath: 'evidence/canary.png', byteLength: 11, sha256: digest('c') },
      export: { relativePath: 'exports/canary.png', byteLength: 12, sha256: digest('d') },
    },
  });
}

describe('external AI treatment approval artifact', () => {
  it('is deterministic, canonical, and revalidates its nested plan fingerprint', async () => {
    const first = await approval();
    const second = await approval();
    const serialized = await serializeAiTreatmentRunApproval(first);
    expect(await serializeAiTreatmentRunApproval(second)).toBe(serialized);
    expect((await parseAiTreatmentRunApproval(serialized)).artifact).toEqual(first);
    expect(serialized).not.toMatch(/sentinel|data:|secret|credential|endpoint/i);

    const tamperedPlan = JSON.parse(serialized) as Record<string, unknown>;
    (tamperedPlan.plan as Record<string, unknown>).goal = 'Changed after review.';
    expect((await parseAiTreatmentRunApproval(JSON.stringify(tamperedPlan))).artifact).toBeNull();
  });

  it('rejects fingerprint, canary, target, and wrapper tampering', async () => {
    const parsed = JSON.parse(await serializeAiTreatmentRunApproval(await approval())) as Record<string, unknown>;
    for (const mutate of [
      (value: Record<string, unknown>) => { value.approvalFingerprint = 'sha256:' + digest('0'); },
      (value: Record<string, unknown>) => { ((value.canary as Record<string, unknown>).export as Record<string, unknown>).sha256 = digest('e'); },
      (value: Record<string, unknown>) => { ((value.targets as Record<string, unknown>[])[1]!).ordinal = 1; },
      (value: Record<string, unknown>) => { (value.targets as unknown[]).reverse(); },
      (value: Record<string, unknown>) => { ((value.targets as Record<string, unknown>[])[0]!).mediaType = 'image/gif'; },
      (value: Record<string, unknown>) => { ((value.targets as Record<string, unknown>[])[0]!.sourceWitness as Record<string, unknown>).sha256 = digest('f'); },
    ]) {
      const copy = JSON.parse(JSON.stringify(parsed)) as Record<string, unknown>;
      mutate(copy);
      expect((await parseAiTreatmentRunApproval(JSON.stringify(copy))).artifact).toBeNull();
    }
  });

  it('compares the exact ordered target witnesses and fixed canary evidence', async () => {
    const artifact = await approval();
    const targetSet = artifact.targets.map(({ mediaType, sourceWitness }) => ({ mediaType, sourceWitness }));
    expect(aiTreatmentRunApprovalTargetsMatch(artifact, targetSet)).toBe(true);
    expect(aiTreatmentRunApprovalTargetsMatch(artifact, [...targetSet].reverse())).toBe(false);
    expect(aiTreatmentRunApprovalTargetsMatch(artifact, [{ ...targetSet[0]!, sourceWitness: { ...targetSet[0]!.sourceWitness, sha256: digest('e') } }, targetSet[1]!])).toBe(false);
    expect(aiTreatmentRunApprovalCanaryMatches(artifact, artifact.canary)).toBe(true);
    expect(aiTreatmentRunApprovalCanaryMatches(artifact, { ...artifact.canary, screenshot: { ...artifact.canary.screenshot, relativePath: 'exports/canary.png' } } as unknown as typeof artifact.canary)).toBe(false);
    const forged = { ...artifact, approvalFingerprint: 'sha256:' + digest('0') };
    expect(aiTreatmentRunApprovalTargetsMatch(forged, targetSet)).toBe(false);
    expect(aiTreatmentRunApprovalCanaryMatches(forged, artifact.canary)).toBe(false);
  });

  it('fails closed for extra keys, unsafe text, accessor, toJSON, prototype, and oversized input', async () => {
    const serialized = await serializeAiTreatmentRunApproval(await approval());
    const parsed = JSON.parse(serialized) as Record<string, unknown>;
    for (const mutate of [
      (value: Record<string, unknown>) => { value.extra = true; },
      (value: Record<string, unknown>) => { value.createdAt = '2026-07-28T12:01:00.000Z\u202e'; },
      (value: Record<string, unknown>) => { Object.defineProperty(value, 'planningMode', { enumerable: true, get: () => 'mock' }); },
      (value: Record<string, unknown>) => { value.toJSON = () => value; },
    ]) {
      const copy = JSON.parse(serialized) as Record<string, unknown>;
      mutate(copy);
      expect((await parseAiTreatmentRunApproval(copy)).artifact).toBeNull();
    }
    const prototypeValue = Object.create(JSON.parse(serialized)) as Record<string, unknown>;
    expect((await parseAiTreatmentRunApproval(prototypeValue)).artifact).toBeNull();
    expect((await parseAiTreatmentRunApproval('x'.repeat(AI_TREATMENT_RUN_APPROVAL_MAX_BYTES + 1))).artifact).toBeNull();
  });

  it('accepts reviewed multiline plan text but rejects format controls in either boundary', async () => {
    const multilinePlan = createAiTreatmentPlanArtifact({
      createdAt: '2026-07-28T12:00:00.000Z', goal: 'Keep texture.\nUse a\tgentle pass.\rNo smoothing.', modelLabel: 'Gemini Flash', providerLabel: 'Gemini', projectId: 'project-1', projectUpdatedAt: 42,
      recipeSnapshot: { id: 'denoise', name: 'Denoise', description: 'Reduce noise.', loop: 'product-cleanup', tags: ['ai'], steps: [{ type: 'apply-photo-action', action: 'denoise' }, { type: 'export', export: { fileSuffix: 'ai-treatment', format: 'png' } }] }, selectedProjectRefIds: ['document-1'], toolCallSummaries: [{ command: 'run-recipe-json', stepCount: 2, tool: 'gimpshop.apply_recipe' }],
    });
    const artifact = await createAiTreatmentRunApproval({ ...(await approval()), plan: multilinePlan, createdAt: '2026-07-28T12:01:00.000Z' });
    expect((await parseAiTreatmentRunApproval(await serializeAiTreatmentRunApproval(artifact))).artifact?.plan.goal).toContain('\n');
    for (const mark of ['\u061c', '\u200e', '\u200f', '\u202e']) {
      const bad = JSON.parse(await serializeAiTreatmentRunApproval(artifact)) as Record<string, unknown>;
      (bad.plan as Record<string, unknown>).goal = 'bad' + mark;
      expect((await parseAiTreatmentRunApproval(bad)).artifact).toBeNull();
    }
  });

  it('rejects non-canonical/duplicate-key JSON and hostile object graphs without throwing', async () => {
    const serialized = await serializeAiTreatmentRunApproval(await approval());
    expect((await parseAiTreatmentRunApproval(' ' + serialized)).artifact).toBeNull();
    expect((await parseAiTreatmentRunApproval(serialized.replace('"version":1', '"version":1,"version":1'))).artifact).toBeNull();
    const throwing = new Proxy({}, { getPrototypeOf() { throw new Error('trap'); } });
    await expect(parseAiTreatmentRunApproval(throwing)).resolves.toEqual({ artifact: null, errors: ['AI treatment approval is invalid.'] });
    let deep: unknown = [];
    for (let index = 0; index < 20_000; index += 1) deep = [deep];
    await expect(parseAiTreatmentRunApproval(deep)).resolves.toMatchObject({ artifact: null });
  });

  it('rejects hidden/symbol/custom-array members, comparison getters, incoherent dates, and unusable lengths', async () => {
    const artifact = await approval();
    const hidden = JSON.parse(await serializeAiTreatmentRunApproval(artifact)) as Record<string, unknown>;
    Object.defineProperty(hidden, 'hidden', { value: true });
    expect((await parseAiTreatmentRunApproval(hidden)).artifact).toBeNull();
    const symbol = JSON.parse(await serializeAiTreatmentRunApproval(artifact)) as Record<string | symbol, unknown>;
    symbol[Symbol('hidden')] = true;
    expect((await parseAiTreatmentRunApproval(symbol)).artifact).toBeNull();
    const specialKey = JSON.parse(await serializeAiTreatmentRunApproval(artifact)) as Record<string, unknown>;
    Object.defineProperty(specialKey.plan as object, '__proto__', { enumerable: true, value: { polluted: true } });
    expect((await parseAiTreatmentRunApproval(specialKey)).artifact).toBeNull();
    const customArray = JSON.parse(await serializeAiTreatmentRunApproval(artifact)) as Record<string, unknown>;
    Object.setPrototypeOf(customArray.targets as object, {});
    expect((await parseAiTreatmentRunApproval(customArray)).artifact).toBeNull();
    const getter = [{ mediaType: 'image/png', get sourceWitness() { throw new Error('getter'); } }];
    expect(aiTreatmentRunApprovalTargetsMatch(artifact, getter as never)).toBe(false);
    const inverted = JSON.parse(await serializeAiTreatmentRunApproval(artifact)) as Record<string, unknown>;
    inverted.createdAt = '2026-07-28T11:59:59.000Z';
    expect((await parseAiTreatmentRunApproval(inverted)).artifact).toBeNull();
    for (const [field, limit] of [['sourceWitness', AI_TREATMENT_RUN_APPROVAL_MAX_SOURCE_BYTES], ['screenshot', AI_TREATMENT_RUN_APPROVAL_MAX_EVIDENCE_BYTES]] as const) {
      const malformed = JSON.parse(await serializeAiTreatmentRunApproval(artifact)) as Record<string, unknown>;
      const witness = field === 'sourceWitness'
        ? ((malformed.targets as Record<string, unknown>[])[0]!.sourceWitness as Record<string, unknown>)
        : ((malformed.canary as Record<string, unknown>).screenshot as Record<string, unknown>);
      witness.byteLength = 0;
      expect((await parseAiTreatmentRunApproval(malformed)).artifact).toBeNull();
      witness.byteLength = limit + 1;
      expect((await parseAiTreatmentRunApproval(malformed)).artifact).toBeNull();
      witness.byteLength = Number.MAX_SAFE_INTEGER;
      expect((await parseAiTreatmentRunApproval(malformed)).artifact).toBeNull();
    }
  });
});
