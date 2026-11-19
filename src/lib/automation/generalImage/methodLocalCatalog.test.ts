import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { AUTOMATION_CORE_BUDGETS } from '@/lib/automation/core/budgets';
import { digestCanonicalJson } from '@/lib/automation/core/digest';
import { localMethodCatalog, localMethodIdentity, LOCAL_METHOD_IMPLEMENTATION_DIGEST, LOCAL_METHOD_IMPLEMENTATION_FILES } from './methodLocalCatalog';

describe('installed local helper and check identities', () => {
  it('binds capability digests to the actual source algorithms, so stale proofs cannot survive helper changes', async () => {
    const files = await Promise.all(LOCAL_METHOD_IMPLEMENTATION_FILES.map(async file => [file, createHash('sha256').update(await readFile(file)).digest('hex')]));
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
