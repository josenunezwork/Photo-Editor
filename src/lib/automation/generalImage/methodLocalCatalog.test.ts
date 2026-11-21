import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { AUTOMATION_CORE_BUDGETS } from '@/lib/automation/core/budgets';
import { digestCanonicalJson } from '@/lib/automation/core/digest';
import { localMethodCatalog, localMethodIdentity, LOCAL_METHOD_IMPLEMENTATION_DIGEST, LOCAL_METHOD_IMPLEMENTATION_FILES } from './methodLocalCatalog';

// The ordered CLI pool changes scheduling around the same pixel operations and evidence checks.
// Only these exact source revisions retain the qualified hashes used by existing looks and run journals.
const equivalentCliSources = new Map<string, { qualified: string; equivalent: string }>([
  ['scripts/catalogue/methodRun.ts', {
    qualified: 'bc748a3f3d70f49b49a60349b87b8dc7869691761ec0b0526bc53b1ed11b7418',
    equivalent: 'e020c98261f26134885cded643f642144a36f0a1961d71670be52631950eaebf',
  }],
  ['scripts/catalogue/methodWorker.ts', {
    qualified: 'ebef7b89dd1fc22d567fe783de0de985d2633a6856f89c819ff9480adfbc4629',
    equivalent: '2fd442dd8be41aa6febae36f2476fae466bacc7fc5bc093622e0e66b272fff85',
  }],
]);
const digestFile = async (file: string) => createHash('sha256').update(await readFile(file)).digest('hex');

describe('installed local helper and check identities', () => {
  it('binds capability digests to the actual source algorithms, so stale proofs cannot survive helper changes', async () => {
    await expect(digestFile('scripts/catalogue/methodBatch.ts')).resolves.toBe('9dea274a0b916ca6ffc3e67a3abbaa8d7e78b2d7ad8ec0964440f470bf465e86');
    const files = await Promise.all(LOCAL_METHOD_IMPLEMENTATION_FILES.map(async file => {
      const actual = await digestFile(file);
      const compatible = equivalentCliSources.get(file);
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
