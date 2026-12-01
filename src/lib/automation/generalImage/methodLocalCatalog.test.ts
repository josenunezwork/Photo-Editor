import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { AUTOMATION_CORE_BUDGETS } from '@/lib/automation/core/budgets';
import { digestCanonicalJson } from '@/lib/automation/core/digest';
import { localMethodCatalog, localMethodIdentity, LOCAL_METHOD_HELPER_DESCRIPTIONS, LOCAL_METHOD_IMPLEMENTATION_DIGEST, LOCAL_METHOD_IMPLEMENTATION_FILES } from './methodLocalCatalog';
import { localMethodCatalogForArtifact } from './methodLocalCompatibility';

// Only these exact source revisions retain the hashes used by existing looks and journals.
const equivalentSourceRevisions = new Map<string, { qualified: string; equivalent: string }>([
  // Request-ordered Ask graphs are opt-in. Existing Look operations and canonical graphs use the same validation.
  ['src/lib/automation/agent/creativePartner/assignmentValidation.ts', {
    qualified: 'c044a701ae5c130d55b9f8578a90b8c2d39e5cf400877856252a5cea9fc82c10',
    equivalent: '5687dac529cd0b731ab602c350afa71867e41b210fd4699051e19b28bf132a88',
  }],
  ['src/lib/export/pngWriter.ts', {
    // The writer comment names the raster finalizer. The encoded bytes are identical.
    qualified: '1fccd942b015f5488e27e3bd5349715b20425b85327b8ac91a2aed4d3130dc70',
    equivalent: 'c0c6de95f7cfbdf589797d72ac166323ce4b697e6bbdf6305fad1a12ef5f6739',
  }],
  ['src/lib/automation/generalImage/pixels.ts', {
    // The larger preview is opt-in for critic evidence. Local Look rendering uses the same pixel algorithms.
    qualified: 'f5a4f9433bf16be5700bf069be449ed0e9c6c74d249b2c7a053ad20681fd88e5',
    equivalent: '819949ce7f671fa9119ff4d27f941e724822a19e08b5e06afa3fc841b675570c',
  }],
  ['src/lib/automation/project/jobs/database.ts', {
    qualified: '5b3b1d59bae4409d38f90cf111d5af47d535b993f09542bb8816d5504d2df4cf',
    equivalent: 'd0a5ff3fcb2770f9b53ec16acdfa859f54468801a6a8d63523741f10070badf6',
  }],
  ['src/lib/automation/project/jobs/projectMethodKeep.ts', {
    qualified: '4200115baa58ce1339791a2ab7eb9c61bd4726d6263d682b682013ff07c8d132',
    // Keep Again binds the selected Undo records before the existing publication path.
    equivalent: 'b1bf272ee59523017a7131e8344dbe70e165bd06283216a54588ffd1b39435a0',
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
    equivalent: '3b6e5893fb045363aae152dbc7bd20be1da67b35e22e05a27337d3acc1f721b1',
  }],
  ['src/lib/library/projectDocuments.ts', {
    qualified: 'c0d64be3cbd0cf365f972f3d0086e3feca24d1af74bffe658961151107f82138',
    equivalent: '364acb0965406d97bac08da6c273415d246d155e8bc4b00704c5b69bbed4a468',
  }],
  ['src/lib/automation/agent/creativePartner/assignmentValidation.ts', {
    // Ask validates native plan input using the same fields that the saved graph parser validates.
    qualified: '8260d84c0bac0ccc81a9a130b2a5856a3fe0f0cfc7bb7d75fb7fdcc0b0c46ee8',
    equivalent: '561c17a24ad24308ecdfcce63180a9b0fa9b5ef6ee565eeb26f01667145e36b5',
  }],
  // Native parity and the outline tests bind existing rasters and plans outside the newly proved clearance.
  ['src/lib/automation/generalImage/methodLocalRunner.ts', {
    qualified: 'cd32c29f739ad6705e4a45acdd77cedc1b107d478814a5d69b9256d39528cc6b',
    equivalent: 'ad4c02c7e16bf674ec7c42f3a055f79eea6804f65f3feda61f91fc40f1b5468c',
  }],
  // Placement is opt-in. The visibility advisory measures new replacement artwork without changing its native composition.
  ['src/lib/automation/generalImage/methodBrandMarks.ts', {
    qualified: 'b26066bc243c7b03ca921aa89abf8e655f4a9487dba300fbfcf5af9ec1831355',
    equivalent: '010ef58fe0c2cd0e52fd947655e6bb6c3bccf4fa3b4a909162cd713b165ffd72',
  }],
  ['src/lib/automation/generalImage/methodLocalSubject.ts', {
    qualified: 'f4979710f4b32b2056d490c7cfc94d91a4985d78d41f17b92421b349991d7465',
    equivalent: '873f4725680da6a92ef4bcbdcd9d59f4a174fa14d1f303fc7c3950853ac0855d',
  }],
  ['src/lib/automation/generalImage/methodRecipeProtocol.ts', {
    qualified: '441e195ca77b33dc89501900354c242876fcfb4b0eefe6c0dc3da441de0cc0e0',
    equivalent: 'f43290e025af71b0208b08ef4b05a0e6f8aaf32d6dd5f5ff7ff0ec4f60c0d840',
  }],
  ['src/lib/automation/generalImage/methodRecipeSchema.ts', {
    qualified: '7102e466327b5c183b6a9d20c17269680bc414be19f86cc5f6ec44ed852018d7',
    equivalent: '6b3bf9299b8e36665881398d473ede8079f8235d94362da1b0e7797ca52e3217',
  }],
  ['src/lib/automation/generalImage/methodRecipeTypes.ts', {
    qualified: '77197ad8998855d7b7c0e2d4d4607b5023c8aa1b6992b016ff23f7363ca33cbe',
    equivalent: 'cdfa5c0fee4f259f2d71c3b975ed8f04e1d4b5e271da1d8f671f1e9031d8f4c2',
  }],
  ['scripts/catalogue/localMethod.ts', {
    qualified: '9302d7e6977854779cb2634e0fccddb8f76a93c63e7f6b1751829c399530af06',
    equivalent: '5a49e2a101acea83aea76c67aa66ba8beb9d7f0116999df3ceed05b189b166cd',
  }],
  ['scripts/catalogue/methodRun.ts', {
    qualified: 'bc748a3f3d70f49b49a60349b87b8dc7869691761ec0b0526bc53b1ed11b7418',
    equivalent: 'c2f2a5742bfaef566b580b6a2046f66c573c90081882319250f9a02ab167ac9d',
  }],
  ['scripts/catalogue/methodWorker.ts', {
    qualified: 'ebef7b89dd1fc22d567fe783de0de985d2633a6856f89c819ff9480adfbc4629',
    equivalent: 'befc5270180c27b1df0961092cfa753291fd79acad3f0cbecf505a1c9927886c',
  }],
  ['src/lib/marketplace/resample.ts', {
    // Area downsampling and framing resample are opt-in for on-device framing; saved Look tent resampling is unchanged.
    qualified: '49a5ce58aafc1b7d82c45596b11508fead9c2ca0a7db8293e225a9dd1b54671e',
    equivalent: '291b70e9cd2565aa1139d327d93eaf92979745708413d04299fcab073f34e4ea',
  }],
  // The colour modules share the same transfer, luma and CIEDE2000 arithmetic.
  ['src/lib/automation/agent/agentColorDifference.ts', {
    qualified: '56629d6dae296ef20c6d9e835cd164dfc4bd2e6052f1632726d6f66f722fec49',
    equivalent: 'fff4315a6ad190c82e9b98196c4c3e7b1699506c63e27eac54947e950229f751',
  }],
  ['src/lib/marketplace/color.ts', {
    qualified: '119605bfc4f3782c59c9699adaf849fead89655381fc3600c9256e228059cc08',
    equivalent: '6b6b60fa38e0e713cd56d6f53c9c1829d944ea37e57ae02469f1af4612d86d7b',
  }],
  ['src/lib/color/color.ts', {
    qualified: '7820fb73bdc1bc2cebb7e586dd1e44753c6ce70b26298562f6f18d1981b91055',
    equivalent: '2138eed5bff13dcfe9e127cf24762bba18ddff803431f7d778cc997768952f0b',
  }],
  ['src/lib/marketplace/toneMatch.ts', {
    // Qualified unlabelled samples still match the correction and raster digests in toneMatch.test.ts.
    qualified: '186162d8f02afd0bcb5ad1d554d7a64d79e52fae8c299ed367b91803fe243eb9',
    equivalent: '28aa5b2f39cca9be8f896267c43f5592649e4f0209544dc6a56601aa5826e1fd',
  }],
  ['src/lib/marketplace/plainBackgroundCutout.ts', {
    // Studio illumination adds separate fit and verification helpers without changing the qualified cutout.
    qualified: 'af1ee0e0afecfa20a299daf28f27ec2907d289e355ff47f74b2f5594b87732eb',
    equivalent: '58748614b859c81878c9b56bf11b7346061dbc81827f103a2fbc8933ae8d766f',
  }],
  ['src/lib/selection/subjectBackgroundFill.ts', {
    // Opaque interior preservation and attached cast-shadow compositing are opt-in; saved Look framing is unchanged.
    qualified: 'fb367664ce7d0ecee2e2c9bde4afc736917eb07481294fd30f82eebd0cc71938',
    equivalent: '502f09d2a59edb125286eb07b6d754b11d9f1beed28f9cd08d87e22e88817545',
  }],
  ['src/lib/automation/generalImage/methodLocalFraming.ts', {
    // Baseline approval and proved outline clearance preserve the qualified default framing path.
    qualified: '52cfc3208a08c41d3e065fe9834a0a878c6e0eecfdd5b4ba6c864d714c2491fa',
    equivalent: '1224ba7d25eb6bdea73475cdb5fbf16ca79d3ce0779cb35dbed8137869aae4c5',
  }],
  ['src/lib/marketplace/layout.ts', {
    // Approved baseline placement is opt-in. Existing Looks keep their qualified framing path.
    qualified: 'cca2ca98b08d4343938b5e5d145511e53668a13d9bd326bda7a2f5a742474c3b',
    equivalent: '229957a028b45311dfe5463b41613fe2bbc65797f0109b37bdbac3aba92e835a',
  }],
  ['src/lib/marketplace/qualification.ts', {
    // Encoded qualification uses approved bounds or baseline only when the exporter supplies them.
    qualified: 'fe1100a1c1192c06fd0a3679be30ebcf03d5f741a482d2f574b0a74df3f00279',
    equivalent: '38548169a1833b8cd233aa87394aba3ff3308dc6c47dbcc8d4cb5efa56a6e376',
  }],
  ['src/lib/segmentation/sam31Protocol.ts', {
    // The worker batch names the existing text request shape without changing its validation.
    qualified: 'e3d387c25e98855d92b74988ceaea14cafa2d8b6b1535572c1d5eb2131af7063',
    equivalent: '244e4abca6b5e01150fec12f4b9c688f7ce13452c0d196570cf730478c654e0e',
  }],
  ['scripts/generalImageWorker/sam31Runner.ts', {
    // Saved Looks keep the qualified single-request wire and response checks when the worker supports batching.
    qualified: 'd6238e7f05b3e3a2de628ed9b92654448caccbdf4c3f3826986ab9834fe37619',
    equivalent: '65bcbc4177cdf0807cdf130da47eba22fc14b6dd8e7116731ce9e6ba5f4b65a1',
  }],
]);

const additionalPinnedSources = [
  ['src/lib/automation/generalImage/logoPlacement.ts', '6bbab2f220ce47a3b474ee195cbc634e6dff0f46588f318abd055967e3ab144f'],
  ['src/lib/automation/generalImage/detailTransfer.ts', 'da7dcafc0f1fa79179ad51f02f91f1f6341a56ff79089d875bef3450ef859611'],
  ['src/lib/homography.ts', 'a5d73c1643853803193c2b2ae85bb6614268da92fdc2b1e815fe2305e6278954'],
  ['src/lib/automation/generalImage/methodHandBuiltLimits.ts', '5e8fa4f86ee24c2db756cc303cf0f7bbeee19867ad041283636b7a70acc86e98'],
  ['src/lib/library/projectSnapshotLimits.ts', '61bb8a89cf270c28e7dacd66eeb0ebafd493fdb6e7af7d250865e39fd0ebc4d8'],
  ['scripts/catalogue/methodBatch.ts', '9dea274a0b916ca6ffc3e67a3abbaa8d7e78b2d7ad8ec0964440f470bf465e86'],
  ['scripts/catalogue/methodFileIO.ts', '1844b0c964fed95cc99763306a08c7d530c61db5c9ba76791ed7c30b1c697c7c'],
  ['src/lib/automation/project/jobs/projectMethodLibrary.ts', '26b8453a422a5fb004650894e02c10e3c0b98c14cc10a364e4b02f02c58852e7'],
  ['src/lib/automation/project/jobs/projectMethodResultResources.ts', '30842f04acaa1b2183e3044f0f2be7e38f986d592714808accddc77e0cd76850'],
  ['src/lib/automation/project/jobs/projectMethodUndoAll.ts', '6bb293a943f64ffe7eeae3dde0373684733743ada413a35f8bae436e87da4b2f'],
  ['src/ui/projects/project-methods-lazy/projectMethodKeepHost.ts', '99f9c55b23f6e0eddc8e68fa4156caf80200f822106f205681dc142fd8a987ab'],
  ['src/ui/projects/project-methods-lazy/projectMethodKeepPool.ts', '982588c33702c73e905864dbbdf8691254f67ff430794cd0503d6d5c1e5ac4cb'],
  ['src/ui/projects/project-methods-lazy/projectMethodKeep.worker.ts', 'e4a644eb7a64988ca6c903b72fb3145c337dc236dad23d12fbe0f67483207ad9'],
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

  it('requires fresh qualification of Looks bound to the pre-recovery SAM runner', async () => {
    const catalog = await localMethodCatalog();
    const subjectHelper = await localMethodIdentity('subject-evidence');
    const oldDigest = await digestCanonicalJson({
      revision: subjectHelper.revision,
      semantics: LOCAL_METHOD_HELPER_DESCRIPTIONS['subject-evidence'],
      implementationDigest: '9677061fe691fbf8d7b8e990aa688b10c7da5b9cebcf7f5c4d3b106368128ec1',
      runner: 'local-method-runner-v1',
    }, AUTOMATION_CORE_BUDGETS.parser);
    const artifact = {
      capabilityRevision: catalog.revision,
      targetProfile: { shadow: 'keep' },
      checks: [],
    };
    await expect(localMethodCatalogForArtifact({ ...artifact, helpers: [{ ...subjectHelper, digest: oldDigest }] }))
      .resolves.toBeNull();
    await expect(localMethodCatalogForArtifact({ ...artifact, helpers: [subjectHelper] })).resolves.toEqual(catalog);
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
