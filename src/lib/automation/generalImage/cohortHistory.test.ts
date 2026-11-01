import { describe, expect, it } from 'vitest';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { sha256Text } from '@/lib/automation/core/digest';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_PROTOCOL } from './types';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation } from './methodProtocol';
import type { GeneralImageCohortManifest } from './cohortTypes';
import { digestGeneralImageCohortManifest, parseGeneralImageCohortAdmission, parseGeneralImageCohortManifest } from './cohortProtocol';
import { COHORT_MANIFEST_JSON_BUDGET } from './cohortManifestShape';
import { parseGeneralImageStoredCohortManifest, readGeneralImageCohortPolicyIdentity } from './cohortHistory';

async function fixture(): Promise<GeneralImageCohortManifest> {
  const definition = { schema: 'general-image-method-v1' as const, name: 'Tint', purpose: 'Tint the photo', appliesWhen: 'A photo is present',
    excludes: '', guidance: '', parameters: [], referenceSlots: [], artifact: { kind: 'python' as const, program: 'def edit(images, context): pass' } };
  const invocation = { parameters: [], referenceBindings: [] };
  return { cohortId: 'cohort-history', goal: 'Tint the photo', method: { methodId: 'method-1', version: 1,
    contentDigest: await digestGeneralImageMethodDefinition(definition), parentDigest: null, definition, provenance: { model: 'routine', route: 'repair' } },
    items: [{ itemId: 'item-1', width: 1, height: 1, sourcePixelDigest: 'a'.repeat(64), invocation, invocationDigest: await digestGeneralImageMethodInvocation(invocation) }],
    visualRequirements: [{ id: 'req-1', text: 'A visible tint' }], sharePreviews: true, shareImageService: false, imageService: null,
    serviceContextDigest: null, routingPolicy: GENERAL_IMAGE_TEST_POLICY, budgets: { modelMicros: 100, imageMicros: 0, totalMicros: 100 } };
}

describe('storage-only cohort manifest compatibility', () => {
  it('discriminates old history without adding an identity or changing original canonical bytes and digest domain', async () => {
    const current = await fixture();
    const { plannerProvider: _provider, plannerAdapterRevision: _revision, ...policy } = current.routingPolicy;
    const historical = { ...current, routingPolicy: policy };
    const encoded = JSON.stringify(historical);
    const canonical = canonicalStableJson(historical, COHORT_MANIFEST_JSON_BUDGET);
    const originalDigest = await sha256Text(canonical, { domain: 'general-image-cohort-manifest-v1' });
    const parsed = parseGeneralImageStoredCohortManifest(historical);
    expect(parsed?.kind).toBe('historical-openai'); expect(parsed?.manifest).toBe(historical);
    expect(JSON.stringify(parsed?.manifest)).toBe(encoded);
    expect(canonicalStableJson(parsed?.manifest, COHORT_MANIFEST_JSON_BUDGET)).toBe(canonical);
    expect(await digestGeneralImageCohortManifest(parsed!.manifest)).toBe(originalDigest);
    expect(readGeneralImageCohortPolicyIdentity(parsed!.manifest)).toEqual({ kind: 'historical-openai', plannerProvider: 'openai', plannerAdapterRevision: null });
    expect(parsed!.manifest.routingPolicy).not.toHaveProperty('plannerProvider');
    expect(parsed!.manifest.routingPolicy).not.toHaveProperty('plannerAdapterRevision');
    expect(parseGeneralImageCohortManifest(historical)).toBeNull();
    expect(parseGeneralImageCohortAdmission({ version: GENERAL_IMAGE_PROTOCOL, manifest: historical, manifestDigest: originalDigest })).toBeNull();
  });

  it('preserves a fully recorded current policy and its separate display identity', async () => {
    const current = await fixture();
    const parsed = parseGeneralImageStoredCohortManifest(current);
    expect(parsed?.kind).toBe('current'); expect(parsed?.manifest).toBe(current);
    expect(readGeneralImageCohortPolicyIdentity(parsed!.manifest)).toEqual({ kind: 'current',
      plannerProvider: current.routingPolicy.plannerProvider, plannerAdapterRevision: current.routingPolicy.plannerAdapterRevision });
    expect(parseGeneralImageCohortManifest(current)).not.toBeNull();
  });

  it('rejects partially recorded, undefined, unknown and mismatched identities rather than falling back to history', async () => {
    const current = await fixture();
    const { plannerProvider: _provider, plannerAdapterRevision: _revision, ...policy } = current.routingPolicy;
    for (const routingPolicy of [
      { ...policy, plannerProvider: 'openai' }, { ...policy, plannerAdapterRevision: 'openai-responses-v1' },
      { ...policy, plannerProvider: undefined }, { ...policy, plannerAdapterRevision: undefined },
      { ...policy, plannerProvider: 'gemini', plannerAdapterRevision: 'openai-responses-v1' },
      { ...policy, plannerProvider: 'openai', plannerAdapterRevision: 'unrecorded' },
      { ...policy, extra: 'ignored' }, { ...policy, maxRepairCallsPerTask: 0 },
      { ...policy, critic: { model: 'critic', maxCostMicrosPerCall: 0 } },
    ]) expect(parseGeneralImageStoredCohortManifest({ ...current, routingPolicy })).toBeNull();
  });

  it('retains strict method, membership and allowance validation for old records', async () => {
    const current = await fixture();
    const { plannerProvider: _provider, plannerAdapterRevision: _revision, ...routingPolicy } = current.routingPolicy;
    const historical = { ...current, routingPolicy };
    expect(parseGeneralImageStoredCohortManifest({ ...historical, items: [historical.items[0], historical.items[0]] })).toBeNull();
    expect(parseGeneralImageStoredCohortManifest({ ...historical, budgets: { ...historical.budgets, modelMicros: 0 } })).toBeNull();
    expect(parseGeneralImageStoredCohortManifest({ ...historical, method: { ...historical.method, unexpected: true } })).toBeNull();
  });
});
