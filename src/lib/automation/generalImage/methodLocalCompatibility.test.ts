import { expect, it } from 'vitest';
import { installedLocalMethodCatalog, localMethodCapabilitiesMatch } from './methodLocalCompatibility';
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
