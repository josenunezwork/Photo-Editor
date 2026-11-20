import { expect, it } from 'vitest';
import {
  computeInstalledCapabilityRuntimeDigest,
  installedLocalMethodCatalog,
  localMethodCapabilitiesMatch,
} from './methodLocalCompatibility';
import { buildMethodCapabilityBinding } from './methodRecipeProtocol';
import { CAPABILITY_RUNTIME_DIGEST } from './capability/capabilityProof';
import { sampleTestVersion } from './methodSampleTestFixtures';

it('matches installed operation and check digests and rejects either kind of stale identity', async () => {
  const { definition } = await sampleTestVersion();
  const catalog = await installedLocalMethodCatalog();
  if (definition.schema !== 'general-image-method-v6') throw new Error('Expected a local fixture');
  const { artifact } = definition;
  expect(localMethodCapabilitiesMatch(artifact, catalog)).toBe(true);
  const differentDigest = <T extends { digest: string }>(identity: T): T => ({ ...identity, digest: '0'.repeat(64) });
  expect(localMethodCapabilitiesMatch({ ...artifact, helpers: artifact.helpers.map(differentDigest) }, catalog)).toBe(false);
  expect(localMethodCapabilitiesMatch({ ...artifact, checks: artifact.checks.map(differentDigest) }, catalog)).toBe(false);
  expect(localMethodCapabilitiesMatch({ ...artifact, capabilityRevision: 'older' }, catalog)).toBe(false);
});

it('matches CAPABILITY_RUNTIME_DIGEST exactly and marks a look stale when the capability runtime digest changes', async () => {
  const installedDigest = await computeInstalledCapabilityRuntimeDigest();
  expect(installedDigest).toBe(CAPABILITY_RUNTIME_DIGEST);

  const { definition } = await sampleTestVersion();
  const catalog = await installedLocalMethodCatalog();
  if (definition.schema !== 'general-image-method-v6') throw new Error('Expected a local fixture');

  const binding = await buildMethodCapabilityBinding({
    capabilityId: 'cap-verdict-rooms',
    name: 'Hold room scenes',
    sentence: 'Hold full-room photographs for manual review.',
    runtime: 'capability-js-v1',
    stdRevision: 'capability-std-v2',
    runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
    stage: 'pre-check',
    inputKind: 'photo-rgba8',
    outputKind: 'verdict',
    limits: { maxCodeBytes: 4096, maxMemoryBytes: 8 * 1024 * 1024, maxFuel: 2_000_000, maxMilliseconds: 250 },
    source: 'function run(photo, std, summary) { const o = std.u8(2); o[0] = 1; o[1] = 0; return o; }',
    proofDigest: 'c'.repeat(64),
  });

  const withCap = { ...definition.artifact, capabilities: [binding] };
  expect(localMethodCapabilitiesMatch(withCap, catalog)).toBe(true);
  // Changing the installed runtime digest marks the look stale immediately.
  expect(localMethodCapabilitiesMatch(withCap, catalog, 'd'.repeat(64))).toBe(false);
  // A binding saved under an older runtime digest is stale against the installed runtime.
  expect(localMethodCapabilitiesMatch({
    ...definition.artifact,
    capabilities: [{ ...binding, runtimeDigest: 'e'.repeat(64) }],
  }, catalog)).toBe(false);
  // Both std v1 and v2 are supported; unknown revisions are refused.
  expect(localMethodCapabilitiesMatch({
    ...definition.artifact,
    capabilities: [{ ...binding, stdRevision: 'capability-std-v1' }],
  }, catalog)).toBe(true);
  expect(localMethodCapabilitiesMatch({
    ...definition.artifact,
    capabilities: [{ ...binding, stdRevision: 'capability-std-v99' }],
  }, catalog)).toBe(false);
});
