import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelTurnResult } from '@/lib/automation/generalImage/types';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation } from '@/lib/automation/generalImage/methodProtocol';
import { parseGeneralImageWorkerStatus } from '@/lib/automation/generalImage/protocol';
import { GENERAL_IMAGE_COLLECTION_DECODE_REVISION, GENERAL_IMAGE_COLLECTION_SCHEMA, type GeneralImageCollectionManifest } from './collectionTypes';
import { GENERAL_IMAGE_COLLECTION_REPAIR_SCHEMA } from './collectionRepairTypes';
import { applyGeneralImageCollectionRepairProposal, createGeneralImageCollectionRepairPolicy, deriveGeneralImageCollectionRepairNegative, digestGeneralImageCollectionRepairNegative, parseGeneralImageCollectionRepairExecuteRequest, parseGeneralImageCollectionRepairModelProposal, parseGeneralImageCollectionRepairProposeRequest, parseGeneralImageCollectionRepairProof, projectGeneralImageCollectionRepairModelRequest, verifyGeneralImageCollectionRepairProof } from './collectionRepairProtocol';
import { issueGeneralImageCollectionRepairTrace, isIssuedGeneralImageCollectionRepairTrace } from './collectionIssuanceProtocol';
import { digestGeneralImageCollectionManifest, parseGeneralImageCollectionManifest, parseGeneralImageCollectionAdmission, verifyGeneralImageCollectionManifest } from './collectionManifestProtocol';
import { GENERAL_IMAGE_COLLECTION_MODEL_WIRE_CEILING, collectionAttemptBudget } from './collectionRepairBudget';

const hash = (value: number) => value.toString(16).padStart(64, '0');
async function fixture(enabled = true): Promise<GeneralImageCollectionManifest> {
  const definition = { schema: 'general-image-method-v1' as const, name: 'Warmth', purpose: 'Warm the fabric', appliesWhen: 'A fabric photo', excludes: '', guidance: 'PRIVATE_GUIDANCE', referenceSlots: [],
    parameters: [{ name: 'strength', type: 'number' as const, min: 0, max: 1, default: 0.5 }, { name: 'warmth', type: 'number' as const, min: -1, max: 1, default: 0 }, { name: 'keepAlpha', type: 'boolean' as const, default: true }], artifact: { kind: 'python' as const, program: 'PRIVATE_PROGRAM' } };
  const members = await Promise.all([0, 1].map(async index => {
    const invocation = { parameters: [{ name: 'warmth', value: 0 }, { name: 'strength', value: 0.5 }, { name: 'keepAlpha', value: true }], referenceBindings: [] };
    return { kind: 'image' as const, memberId: `member-${index}`, index, source: { originalSha256: hash(index + 1), sourcePixelDigest: hash(index + 10), width: 1, height: 1, encodedBytes: 4, decodeRevision: GENERAL_IMAGE_COLLECTION_DECODE_REVISION }, invocation, invocationDigest: await digestGeneralImageMethodInvocation(invocation) };
  }));
  return { schema: GENERAL_IMAGE_COLLECTION_SCHEMA, collectionId: 'collection', members, method: { methodId: 'method', version: 1, contentDigest: await digestGeneralImageMethodDefinition(definition), parentDigest: null, definition, provenance: { model: 'test', route: 'repair' } }, goal: 'Warm the fabric', visualRequirements: [{ id: 'req-1', text: 'Warm fabric' }, { id: 'req-2', text: 'Preserve texture' }], sharePreviews: true, shareImageService: false, imageService: null, serviceContextDigest: null, routingPolicy: GENERAL_IMAGE_TEST_POLICY, budgets: { modelMicros: 10_000_000, imageMicros: 0, totalMicros: 10_000_000 }, canaryPolicy: { kind: 'first-eligible' }, ...(enabled ? { numericRepair: createGeneralImageCollectionRepairPolicy(definition)! } : {}) };
}
function turn(verdict: 'reject' | 'uncertain' = 'reject'): GeneralImageModelTurnResult {
  return { receipt: { taskId: 'task', intentEpoch: 0, policyId: GENERAL_IMAGE_TEST_POLICY.policyId, route: 'critic', model: GENERAL_IMAGE_TEST_POLICY.critic.model, reservedMicros: GENERAL_IMAGE_TEST_POLICY.critic.maxCostMicrosPerCall, usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 1 } }, proposal: { kind: 'critique', verdict, ...(verdict === 'uncertain' ? { uncertainReason: 'ambiguous-result' as const } : {}), summary: ' Needs   a warmer tone. ', issues: [' Too   cool. '], metRequirementIds: ['req-2'], unmetRequirementIds: ['req-1'] } };
}

describe('one bounded collection numeric repair', () => {
  it('keeps old manifest bytes and unsupported census readable without a repair grant', async () => {
    const old = await fixture(false);
    const parsed = parseGeneralImageCollectionManifest(old)!;
    expect(parsed).not.toHaveProperty('numericRepair');
    expect(await digestGeneralImageCollectionManifest(parsed)).toBe(await digestGeneralImageCollectionManifest(old));
    const unsupported = { ...old, members: [{ kind: 'unsupported' as const, memberId: 'unsupported', index: 0, originalSha256: hash(1), encodedBytes: 4, reason: 'unsupported-format' as const }] };
    expect(await verifyGeneralImageCollectionManifest(unsupported)).toBe(true);
    expect(parseGeneralImageCollectionAdmission({ version: GENERAL_IMAGE_PROTOCOL, manifest: unsupported, manifestDigest: await digestGeneralImageCollectionManifest(unsupported) })).toBeNull();
  });

  it('admits only ordered numeric subsets with a genuine bounded change and preserves other fields', async () => {
    const manifest = await fixture(); const member = manifest.members[1]!;
    if (member.kind !== 'image') throw new Error('Image fixture required.');
    const definition = manifest.method.definition;
    if (definition.schema !== 'general-image-method-v1' || definition.artifact.kind !== 'python') throw new Error('A V1 Python repair fixture is required.');
    expect(manifest.numericRepair?.numericParameters).toEqual(['strength', 'warmth']);
    const parameters = [{ name: 'strength', min: 0, max: 1, current: 0.5 }, { name: 'warmth', min: -1, max: 1, current: 0 }];
    const proposal = { kind: 'adjust', changes: [{ name: 'strength', value: 0 }, { name: 'warmth', value: 0.2 }], reason: null };
    expect(parseGeneralImageCollectionRepairModelProposal(proposal, parameters)).toEqual(proposal);
    expect(parseGeneralImageCollectionRepairModelProposal({ ...proposal, changes: [...proposal.changes].reverse() }, parameters)).toBeNull();
    expect(parseGeneralImageCollectionRepairModelProposal({ ...proposal, changes: [{ name: 'strength', value: 0.5 }] }, parameters)).toBeNull();
    expect(parseGeneralImageCollectionRepairModelProposal({ ...proposal, changes: [{ name: 'strength', value: 2 }] }, parameters)).toBeNull();
    expect(parseGeneralImageCollectionRepairModelProposal({ ...proposal, changes: [{ name: 'keepAlpha', value: 0 }] }, parameters)).toBeNull();
    const variant = applyGeneralImageCollectionRepairProposal(manifest.method.definition, member.invocation, manifest.numericRepair!, proposal)!;
    expect(variant.parameters.map(parameter => parameter.name)).toEqual(member.invocation.parameters.map(parameter => parameter.name));
    expect(variant.parameters.find(parameter => parameter.name === 'keepAlpha')?.value).toBe(true);
    expect(variant.parameters.find(parameter => parameter.name === 'strength')?.value).toBe(0);
    expect(createGeneralImageCollectionRepairPolicy({ ...definition, referenceSlots: [{ name: 'reference', required: false }] })).toBeNull();
    expect(parseGeneralImageCollectionManifest({ ...manifest, numericRepair: { ...manifest.numericRepair, numericParameters: ['keepAlpha'] } })).toBeNull();
  });

  it('holds the full possible sequence before original work without increasing task limits', async () => {
    const enabled = await fixture(); const disabled = await fixture(false);
    const c = enabled.routingPolicy.critic.maxCostMicrosPerCall; const e = enabled.routingPolicy['expert-critic'].maxCostMicrosPerCall; const p = enabled.routingPolicy.routine.maxCostMicrosPerCall;
    const r = Math.max(5 * c + e, 4 * c + 2 * e);
    expect(collectionAttemptBudget(disabled, false)).toEqual({ modelMicros: r, imageMicros: 0, totalMicros: r });
    expect(collectionAttemptBudget(enabled, false)).toEqual({ modelMicros: 2 * r + p, imageMicros: 0, totalMicros: 2 * r + p });
    expect(collectionAttemptBudget(enabled, true).modelMicros).toBe(2 * e);
  });

  it('refuses live admission when the full repair hold cannot fit the existing wire limit', async () => {
    const enabled = await fixture();
    const price = { model: 'priced', maxCostMicrosPerCall: 10_000_000 };
    const manifest = { ...enabled, budgets: { modelMicros: 1_000_000_000, imageMicros: 0, totalMicros: 1_000_000_000 }, routingPolicy: { ...enabled.routingPolicy, routine: { ...price }, repair: { ...price }, critic: { ...price }, 'expert-critic': { ...price } } };
    expect(GENERAL_IMAGE_COLLECTION_MODEL_WIRE_CEILING).toBe(100_000_000);
    expect(() => collectionAttemptBudget(manifest, false)).toThrow();
    expect(collectionAttemptBudget(manifest, true).modelMicros).toBe(20_000_000);
    expect(await verifyGeneralImageCollectionManifest(manifest)).toBe(true);
    expect(parseGeneralImageCollectionManifest(manifest)?.numericRepair).toEqual(manifest.numericRepair);
    expect(parseGeneralImageCollectionAdmission({ version: GENERAL_IMAGE_PROTOCOL, manifest, manifestDigest: await digestGeneralImageCollectionManifest(manifest) })).toBeNull();
    const { numericRepair: _numericRepair, ...originalOnly } = manifest;
    expect(collectionAttemptBudget(originalOnly, false).modelMicros).toBe(60_000_000);
    expect(parseGeneralImageCollectionAdmission({ version: GENERAL_IMAGE_PROTOCOL, manifest: originalOnly, manifestDigest: await digestGeneralImageCollectionManifest(originalOnly) })).not.toBeNull();
  });

  it('excludes fixed numeric controls while retaining useful adjustable controls', async () => {
    const manifest = await fixture();
    const fixed = { name: 'constant', type: 'number' as const, min: 1, max: 1, default: 1 };
    const definition = { ...manifest.method.definition, parameters: [...manifest.method.definition.parameters, fixed] };
    expect(createGeneralImageCollectionRepairPolicy(definition)?.numericParameters).toEqual(['strength', 'warmth']);
    const fixedOnly = { ...definition, parameters: [fixed] };
    expect(createGeneralImageCollectionRepairPolicy(fixedOnly)).toBeNull();
    const changedManifest = { ...manifest, method: { ...manifest.method, definition, contentDigest: await digestGeneralImageMethodDefinition(definition) }, numericRepair: { version: GENERAL_IMAGE_COLLECTION_REPAIR_SCHEMA, numericParameters: ['constant'] } };
    expect(parseGeneralImageCollectionManifest(changedManifest)).toBeNull();
    expect(parseGeneralImageCollectionRepairModelProposal({ kind: 'adjust', changes: [{ name: 'constant', value: 1 }], reason: null }, [{ name: 'constant', min: 1, max: 1, current: 1 }])).toBeNull();
  });

  it('derives only a complete conclusive negative and projects no code or other-member history', async () => {
    const manifest = await fixture();
    const negative = deriveGeneralImageCollectionRepairNegative(turn(), hash(20), hash(21), manifest.visualRequirements)!;
    expect(negative.summary).toBe('Needs a warmer tone.');
    expect(negative.issues).toEqual(['Too cool.']);
    expect(deriveGeneralImageCollectionRepairNegative(turn('uncertain'), hash(20), hash(21), manifest.visualRequirements)).toBeNull();
    expect(deriveGeneralImageCollectionRepairNegative(turn(), hash(20), hash(21), [...manifest.visualRequirements, { id: 'missing' }])).toBeNull();
    const request = projectGeneralImageCollectionRepairModelRequest(manifest, 'member-1', 'task', negative, { source: { assetId: 'private-source-id', role: 'source', dataUrl: 'data:image/png;base64,AA==', width: 1, height: 1 }, rejectedResult: { assetId: 'private-result-id', role: 'candidate', dataUrl: 'data:image/png;base64,AA==', width: 1, height: 1 } })!;
    const serialized = JSON.stringify(request);
    for (const privateValue of ['PRIVATE_PROGRAM', 'PRIVATE_GUIDANCE', 'originalInvocationDigest', 'sourcePixelDigest', 'qualification', 'learningObservations', 'private-source-id']) expect(serialized).not.toContain(privateValue);
    expect(projectGeneralImageCollectionRepairModelRequest(manifest, 'member-0', 'task', negative, request.previews)).toBeNull();
  });

  it('binds inert repair proof and issued trace to the same live attempt, source and deadline', async () => {
    const manifest = await fixture(); const member = manifest.members[1]!;
    if (member.kind !== 'image') throw new Error('Image fixture required.');
    const negative = deriveGeneralImageCollectionRepairNegative(turn(), hash(20), hash(21), manifest.visualRequirements)!;
    const changes = [{ name: 'strength', value: 0.8 }];
    const variant = applyGeneralImageCollectionRepairProposal(manifest.method.definition, member.invocation, manifest.numericRepair!, { kind: 'adjust', changes, reason: null })!;
    const proof = { schema: GENERAL_IMAGE_COLLECTION_REPAIR_SCHEMA, variantId: 'variant', sourcePixelDigest: member.source.sourcePixelDigest, methodContentDigest: manifest.method.contentDigest, originalInvocationDigest: member.invocationDigest, variantInvocationDigest: await digestGeneralImageMethodInvocation(variant), negative, negativeDigest: await digestGeneralImageCollectionRepairNegative(negative), changes, proposalReceipt: { ...turn().receipt, route: 'routine' as const, model: manifest.routingPolicy.routine.model }, deadlineAt: 1000 };
    expect(parseGeneralImageCollectionRepairProof(proof)).toEqual(proof);
    expect(await verifyGeneralImageCollectionRepairProof(proof, manifest, member.memberId)).toBe(true);
    expect(await verifyGeneralImageCollectionRepairProof(proof, manifest, 'member-0')).toBe(false);
    const context = { collectionBinding: { collectionId: manifest.collectionId, manifestDigest: await digestGeneralImageCollectionManifest(manifest), admissionId: 'admission', executionEpoch: 1, memberId: member.memberId, attemptId: 'attempt' }, taskId: 'task', sourcePixelDigest: member.source.sourcePixelDigest, methodContentDigest: manifest.method.contentDigest, originalInvocationDigest: member.invocationDigest, deadlineAt: 1000 };
    const trace = issueGeneralImageCollectionRepairTrace({ phase: 'repair-executed', variant: proof }, context)!;
    expect(isIssuedGeneralImageCollectionRepairTrace(trace, context)).toBe(true);
    expect(isIssuedGeneralImageCollectionRepairTrace(JSON.parse(JSON.stringify(trace)), context)).toBe(false);
    expect(isIssuedGeneralImageCollectionRepairTrace(trace, { ...context, collectionBinding: { ...context.collectionBinding, attemptId: 'other-attempt' } })).toBe(false);
    expect(issueGeneralImageCollectionRepairTrace(trace, { ...context, deadlineAt: 2000 })).toBeNull();
  });

  it('keeps propose and execute requests free of caller-supplied executable variants', () => {
    const collectionBinding = { collectionId: 'collection', manifestDigest: hash(1), admissionId: 'admission', executionEpoch: 1, memberId: 'member', attemptId: 'attempt' };
    const propose = { version: GENERAL_IMAGE_PROTOCOL, collectionBinding, taskId: 'task', originalCandidateDigest: hash(2), originalReviewReceiptId: hash(3) };
    expect(parseGeneralImageCollectionRepairProposeRequest(propose)).toEqual(propose);
    expect(parseGeneralImageCollectionRepairProposeRequest({ ...propose, source: {} })).toBeNull();
    const execute = { version: GENERAL_IMAGE_PROTOCOL, collectionBinding, taskId: 'task', variantId: 'variant' };
    expect(parseGeneralImageCollectionRepairExecuteRequest(execute)).toEqual(execute);
    expect(parseGeneralImageCollectionRepairExecuteRequest({ ...execute, invocation: {} })).toBeNull();
    expect(parseGeneralImageCollectionRepairExecuteRequest({ ...execute, program: 'x' })).toBeNull();
    const status = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: GENERAL_IMAGE_TEST_POLICY.routine.model, providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null, collectionRepair: { version: GENERAL_IMAGE_COLLECTION_REPAIR_SCHEMA, ready: true } };
    expect(parseGeneralImageWorkerStatus(status)?.collectionRepair?.ready).toBe(true);
    expect(parseGeneralImageWorkerStatus({ ...status, collectionRepair: { ...status.collectionRepair, version: 'unknown' } })).toBeNull();
  });
});
