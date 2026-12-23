import { expect, it } from 'vitest';
import { readBaseFingerprintTexts, settleImplementationDigest } from '@/../scripts/methodLocalDigest/methodLocalDigest';
import { AUTOMATION_CORE_BUDGETS } from '@/lib/automation/core/budgets';
import { digestCanonicalJson } from '@/lib/automation/core/digest';
import { localMethodCatalog, LOCAL_METHOD_IMPLEMENTATION_FILES } from './methodLocalCatalog';
import { localMethodCatalogForArtifact } from './methodLocalCompatibility';

it('binds saved Looks to the code on disk: every covered change is declared, so a stale proof cannot survive one', async () => {
  // Runs the landing settle step read-only; scripts/methodLocalDigest/README.md says what to do when it refuses.
  const root = process.cwd();
  const settle = await settleImplementationDigest(root, LOCAL_METHOD_IMPLEMENTATION_FILES, { write: false, bases: readBaseFingerprintTexts(root) });
  expect(settle.status, settle.status === 'refused' ? settle.reason : '').not.toBe('refused');
});

it('accepts Looks proven under the digests just before the split, whose Look code is identical, and no older one', async () => {
  const catalog = await localMethodCatalog();
  const { LOCAL_METHOD_HELPER_DESCRIPTIONS } = await import('./methodLocalCatalog');
  const boundTo = async (implementationDigest: string) => ({ capabilityRevision: catalog.revision, targetProfile: { shadow: 'keep' }, checks: [],
    helpers: [{ op: 'frame-subject', revision: 'frame-subject-v1', digest: await digestCanonicalJson({
      revision: 'frame-subject-v1', semantics: LOCAL_METHOD_HELPER_DESCRIPTIONS['frame-subject'], implementationDigest, runner: 'local-method-runner-v1',
    }, AUTOMATION_CORE_BUDGETS.parser) }] });
  await expect(localMethodCatalogForArtifact(await boundTo('2aee6b0e09c75b751a76d14bc37595b29674410c41748a0c42bdaacdeb2885fb'))).resolves.toBeNull();
  const baseline = await localMethodCatalogForArtifact(await boundTo('ef0ef382e9a6c59a230786efa11e31ea5629392a9b73bf16d8e96340a84e7ad7'));
  // Once Look code changes, they are stale together.
  const same = await localMethodCatalogForArtifact(await boundTo('aade9c8f296045f83ecf6d833212c980ee325d586978a541b26b85d5c53e1e8f'));
  expect(same === null).toBe(baseline === null);
});
