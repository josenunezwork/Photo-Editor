import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { AUTOMATION_CORE_BUDGETS } from '@/lib/automation/core/budgets';
import { digestCanonicalJson } from '@/lib/automation/core/digest';
import { localMethodCatalog, localMethodIdentity, LOCAL_METHOD_IMPLEMENTATION_DIGEST, LOCAL_METHOD_IMPLEMENTATION_FILES } from './methodLocalCatalog';

// Only these exact source revisions retain the hashes used by existing looks and journals.
const equivalentSourceRevisions = new Map<string, { qualified: string; equivalent: string }>([
  // Request-ordered Ask graphs are opt-in. Existing Look operations and canonical graphs use the same validation.
  ['src/lib/automation/agent/creativePartner/assignmentValidation.ts', {
    qualified: 'c044a701ae5c130d55b9f8578a90b8c2d39e5cf400877856252a5cea9fc82c10',
    equivalent: '5687dac529cd0b731ab602c350afa71867e41b210fd4699051e19b28bf132a88',
  }],
  ['scripts/catalogue/methodRun.ts', {
    qualified: 'bc748a3f3d70f49b49a60349b87b8dc7869691761ec0b0526bc53b1ed11b7418',
    equivalent: 'e020c98261f26134885cded643f642144a36f0a1961d71670be52631950eaebf',
  }],
  ['scripts/catalogue/methodWorker.ts', {
    qualified: 'ebef7b89dd1fc22d567fe783de0de985d2633a6856f89c819ff9480adfbc4629',
    equivalent: '2fd442dd8be41aa6febae36f2476fae466bacc7fc5bc093622e0e66b272fff85',
  }],
  ['src/lib/automation/project/jobs/database.ts', {
    qualified: '5b3b1d59bae4409d38f90cf111d5af47d535b993f09542bb8816d5504d2df4cf',
    equivalent: 'c55a398e05ea50b41ba95c3286d68c21a52fa33d4030b8c7ab77b06f8ae5b5b2',
  }],
  ['src/lib/automation/project/jobs/projectMethodKeep.ts', {
    qualified: '4200115baa58ce1339791a2ab7eb9c61bd4726d6263d682b682013ff07c8d132',
    equivalent: 'a843ec8c8e4345cae7c8b39e24973a7471397fa11c567d3776bef5976bff1540',
  }],
  ['src/lib/automation/project/jobs/projectMethodResources.ts', {
    qualified: 'b9cd5376dde80482f8f277c1d4e783004c95b43cd3d7ac0ee2d9116be79628c0',
    equivalent: '8f564475bbf902a9fd3b372adc833e88094ca99e00fe25e7137e8309a20c981f',
  }],
  ['src/lib/automation/project/jobs/projectMethodSourceReader.ts', {
    qualified: '0597e97fd7997ed7fca18bdfabf23056da4a46036572deca448efa65e78d6984',
    equivalent: '84f91eed320ad5f7ed4152d566849bc67f5f0472635f281a2fff331b88d4c734',
  }],
  ['src/lib/automation/project/jobs/projectMethodStorage.ts', {
    qualified: '4a7f220ebe8a9716b3db294843aa2883198dc042cb14bcf5618037d352d9bb9d',
    equivalent: 'b1be7467c2a8b039c2f92f3162236c1aecffc7743eefcb8687ff068dec835e41',
  }],
  ['src/lib/library/projectDocuments.ts', {
    qualified: '4f1583a338514c9261022c42f66853117bf65c9c6be486bc55f65dc62e90e1b4',
    equivalent: 'fd587d6f3854b8fd92f9e4750414664062610755984b6608ce6388e3c14d5a97',
  }],
]);

const additionalPinnedSources = [
  ['scripts/catalogue/methodBatch.ts', '9dea274a0b916ca6ffc3e67a3abbaa8d7e78b2d7ad8ec0964440f470bf465e86'],
  ['src/lib/automation/project/jobs/projectMethodLibrary.ts', '33965b70164df2f18deb4ffdfc1e4e2ed395f33e6d15f9d9b293b964873d4c04'],
  ['src/lib/automation/project/jobs/projectMethodResultResources.ts', '1b63a6f0f426ebfed64d5f8930d9ef5560a9b7659c5ad284afd68be681fd7c97'],
  ['src/lib/automation/project/jobs/projectMethodUndoAll.ts', 'd2e34743a5eee127b01786a14b3a082a6aef34514fe71f28773ae70e8adb5c2a'],
  ['src/ui/projects/project-methods-lazy/projectMethodKeepHost.ts', '8451a0a62d2e37900d0c9139f97a7f15f75182d016bc85165b2f0b3bbfe8d32e'],
  ['src/ui/projects/project-methods-lazy/projectMethodKeepPool.ts', 'b955fe211e335a06d39e892ee0f388ac4d3554ab4d4ca7e34354105f2fbd286c'],
  ['src/ui/projects/project-methods-lazy/projectMethodKeep.worker.ts', 'f1b7007e609474ce7be22cf18b3fae7c55164128ae8388dee67f960585cbe985'],
] as const;
const digestFile = async (file: string) => createHash('sha256').update(await readFile(file)).digest('hex');

describe('installed local helper and check identities', () => {
  it('binds capability digests to the actual source algorithms, so stale proofs cannot survive helper changes', async () => {
    for (const [file, digest] of additionalPinnedSources) expect(await digestFile(file), file).toBe(digest);
    const files = await Promise.all(LOCAL_METHOD_IMPLEMENTATION_FILES.map(async file => {
      const actual = await digestFile(file);
      const compatible = equivalentSourceRevisions.get(file);
      return [file, compatible?.equivalent === actual ? compatible.qualified : actual];
    }));
    const canonical = canonicalStableJson(files, { maxDepth: 4, maxNodes: 1000, maxStringCodeUnits: 30000, maxUtf8Bytes: 40000 });
    expect(createHash('sha256').update(canonical).digest('hex')).toBe(LOCAL_METHOD_IMPLEMENTATION_DIGEST);
    const catalog = await localMethodCatalog();
    for (const entry of catalog.helpers) expect(entry).toEqual(await localMethodIdentity(entry.op));
    for (const entry of catalog.checks) expect(entry).toEqual(await localMethodIdentity(entry.metric));
    expect(catalog.helpers.map(h => h.op)).toEqual(expect.arrayContaining(['frame-subject', 'background-fill', 'shadow', 'reference-tone']));
  });

  it('produces independent catalog data with stable canonical digests', async () => {
    const first = await localMethodCatalog(), second = await localMethodCatalog();
    const budget = AUTOMATION_CORE_BUDGETS.parser;
    expect(await digestCanonicalJson(first, budget)).toBe(await digestCanonicalJson(second, budget));
    await expect(digestCanonicalJson([first, second], budget)).resolves.toMatch(/^[a-f0-9]{64}$/);
    expect(LOCAL_METHOD_IMPLEMENTATION_FILES).toEqual(expect.arrayContaining([
      'src/lib/automation/generalImage/methodBrandMarks.ts',
      'src/lib/automation/generalImage/methodRecipeSchema.ts',
      'src/lib/automation/generalImage/methodRecipeTypes.ts',
      'src/lib/automation/generalImage/methodInvocation.ts',
      'src/lib/automation/generalImage/methodJsonBudgets.ts',
      'src/lib/automation/generalImage/methodLearning.ts',
      'src/lib/automation/generalImage/methodLibrary.ts',
      'src/lib/automation/generalImage/methodLibrarySidecar.ts',
      'src/lib/automation/generalImage/methodLocalCompatibility.ts',
      'src/lib/automation/generalImage/methodProtocol.ts',
      'src/lib/automation/generalImage/methodQualification.ts',
      'src/lib/automation/generalImage/methodReferenceWitness.ts',
      'src/lib/automation/generalImage/methodRegionPreparationProtocol.ts',
      'src/lib/automation/generalImage/methodSampleProof.ts',
      'src/lib/automation/generalImage/methodSupportSetPreparationProtocol.ts',
      'src/lib/automation/generalImage/methodUnavailable.ts',
      'src/lib/automation/generalImage/pixelDigest.ts',
      'src/lib/automation/core/canonicalJson.ts',
      'src/lib/automation/core/digest.ts',
      'src/lib/automation/core/exactData.ts',
      'src/lib/automation/core/planningGoalSafety.ts',
      'src/lib/automation/core/sourceFileWitness.ts',
      'src/lib/selection/subjectBackgroundFill.ts',
      'src/lib/automation/project/jobs/database.ts',
      'src/lib/automation/project/jobs/projectMethodCandidate.ts',
      'src/lib/automation/project/jobs/projectMethodCoverage.ts',
      'src/lib/automation/project/jobs/projectMethodKeep.ts',
      'src/lib/automation/project/jobs/projectMethodNativePixels.ts',
      'src/lib/automation/project/jobs/projectMethodExecutor.ts',
      'src/lib/automation/project/jobs/projectMethodPlan.ts',
      'src/lib/automation/project/jobs/projectMethodResources.ts',
      'src/lib/automation/project/jobs/projectMethodSourceReader.ts',
      'src/lib/automation/project/jobs/projectMethodStaleResult.ts',
      'src/lib/automation/project/jobs/projectMethodStorage.ts',
      'src/lib/automation/project/jobs/projectMethodTypes.ts',
      'src/lib/automation/project/jobs/types.ts',
      'src/lib/library/captureMetadata.ts',
      'src/lib/library/projectDocuments.ts',
      'src/lib/library/projectPhotoHead.ts',
      'src/lib/marketplace/maskSanity.ts',
      'src/lib/pixelOps/connectedComponents.ts',
      'src/tools/select/fuzzy.ts',
      'src/ui/projects/project-methods-lazy/projectMethodBrandMarks.ts',
      'src/ui/projects/project-methods-lazy/projectMethodBrowserSubject.ts',
      'src/ui/projects/project-methods-lazy/projectMethodFlow.ts',
      'src/ui/projects/project-methods-lazy/projectMethodReviewResolve.ts',
      'src/ui/projects/project-methods-lazy/projectMethodSampleSubject.ts',
      'src/lib/image/decode.worker.ts',
      'src/lib/image/decodeWorkerClient.ts',
      'src/lib/image/documentColorSettings.ts',
      'src/lib/image/encodedDimensions.ts',
      'src/lib/image/open.ts',
      'src/lib/image/pngDecoder.ts',
      'src/lib/image/plainPng.ts',
      'src/lib/image/srgbSource.ts',
      'src/automationRuntime/AutomationJobCoordinatorProvider.tsx',
      'scripts/catalogue/methodRun.ts',
      'scripts/generalImageWorker/samCleanup.ts',
      'scripts/marketplaceBatch/iccConvert.ts',
    ]));
    expect(LOCAL_METHOD_IMPLEMENTATION_DIGEST).not.toBe('2aee6b0e09c75b751a76d14bc37595b29674410c41748a0c42bdaacdeb2885fb');
  });
});
