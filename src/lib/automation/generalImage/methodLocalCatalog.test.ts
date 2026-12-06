import { describe, expect, it } from 'vitest';
import { AUTOMATION_CORE_BUDGETS } from '@/lib/automation/core/budgets';
import { digestCanonicalJson } from '@/lib/automation/core/digest';
import {
  computeImplementationDigest, readBaseAcceptedTexts, readDeclarations, readEquivalentEntries, readIdentityDeclarations, readRequalifyEntries,
  settleImplementationDigest,
} from '@/../scripts/methodLocalDigest/methodLocalDigest';
import { localMethodCatalog, localMethodIdentity, LOCAL_METHOD_HELPER_DESCRIPTIONS, LOCAL_METHOD_IMPLEMENTATION_DIGEST, LOCAL_METHOD_IMPLEMENTATION_FILES, type LocalHelperOp } from './methodLocalCatalog';
import { localMethodCatalogForArtifact } from './methodLocalCompatibility';

// Lanes declare changed covered files under scripts/methodLocalDigest/entries/declare/; the landing settle step turns the
// declarations into hashes of the merged bytes (entries/accepted.json) or a digest bump (entries/requalify/).
const root = process.cwd();
const requalify = await readRequalifyEntries(root);

describe('installed local helper and check identities', () => {
  it('binds capability digests to the actual source algorithms, so stale proofs cannot survive helper changes', async () => {
    expect(LOCAL_METHOD_IMPLEMENTATION_FILES).toContain('src/lib/selection/groundedContactShadow.ts');
    // The landing settle step refuses a covered or pinned file that changed without a declaration, and an accepted.json that
    // --settle did not write (compared with the merge base); run it read-only here.
    const settle = await settleImplementationDigest(root, LOCAL_METHOD_IMPLEMENTATION_FILES, { write: false, bases: readBaseAcceptedTexts(root) });
    expect(settle.status, settle.status === 'refused' ? settle.reason : '').not.toBe('refused');
    const computed = await computeImplementationDigest(root, LOCAL_METHOD_IMPLEMENTATION_FILES, await readEquivalentEntries(root));
    // A lane that declares an identity change leaves the constant to the landing settle step; every other tree must match exactly.
    const identity = await readIdentityDeclarations(root);
    for (const declaration of identity) expect(Object.keys(LOCAL_METHOD_HELPER_DESCRIPTIONS), declaration.lane).toContain(declaration.op);
    if (identity.length) expect(computed).not.toBe(LOCAL_METHOD_IMPLEMENTATION_DIGEST);
    else expect(computed).toBe(LOCAL_METHOD_IMPLEMENTATION_DIGEST);
    if (!identity.length && !(await readDeclarations(root)).length) expect(settle.status).toBe('unchanged');
    const catalog = await localMethodCatalog();
    for (const entry of catalog.helpers) expect(entry).toEqual(await localMethodIdentity(entry.op));
    for (const entry of catalog.checks) expect(entry).toEqual(await localMethodIdentity(entry.metric));
    expect(catalog.helpers.map(h => h.op)).toEqual(expect.arrayContaining(['frame-subject', 'background-fill', 'shadow', 'reference-tone']));
  });

  it('keeps every requalified digest on record', () => {
    expect(requalify.length).toBeGreaterThanOrEqual(13);
    expect(requalify.map(entry => entry.implementationDigest)).not.toContain(LOCAL_METHOD_IMPLEMENTATION_DIGEST);
  });

  it.each(requalify.map(entry => ({ ...entry, op: entry.op as LocalHelperOp })))('requires fresh qualification of Looks bound to $runner', async ({ implementationDigest, op }) => {
    const catalog = await localMethodCatalog();
    const helper = await localMethodIdentity(op);
    const oldDigest = await digestCanonicalJson({
      revision: helper.revision,
      semantics: LOCAL_METHOD_HELPER_DESCRIPTIONS[op],
      implementationDigest,
      runner: 'local-method-runner-v1',
    }, AUTOMATION_CORE_BUDGETS.parser);
    const artifact = {
      capabilityRevision: catalog.revision,
      targetProfile: { shadow: 'keep' },
      checks: [],
    };
    await expect(localMethodCatalogForArtifact({ ...artifact, helpers: [{ ...helper, digest: oldDigest }] }))
      .resolves.toBeNull();
    await expect(localMethodCatalogForArtifact({ ...artifact, helpers: [helper] })).resolves.toEqual(catalog);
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
      'src/lib/automation/project/jobs/projectMethodKeep.ts',
      'src/lib/automation/project/jobs/projectMethodNativePixels.ts',
      'src/lib/automation/project/jobs/projectMethodExecutor.ts',
      'src/lib/automation/project/jobs/projectMethodPlan.ts',
      'src/lib/automation/project/jobs/projectMethodResources.ts',
      'src/lib/automation/project/jobs/projectMethodSourceReader.ts',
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
      'scripts/catalogue/methodRun.ts',
      'scripts/generalImageWorker/samCleanup.ts',
      'scripts/marketplaceBatch/iccConvert.ts',
    ]));
    expect(LOCAL_METHOD_IMPLEMENTATION_DIGEST).not.toBe('2aee6b0e09c75b751a76d14bc37595b29674410c41748a0c42bdaacdeb2885fb');
  });
});
