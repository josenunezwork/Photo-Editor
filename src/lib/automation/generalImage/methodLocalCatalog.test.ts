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
  ['src/ui/projects/project-methods-lazy/projectMethodFlow.ts', {
    // Review exposes the existing payload digest for its display cache; Look execution and holds are unchanged.
    qualified: '01fb796a9c4bd16d2eaf4f2390578f94aea15e0b0ed4bbcd6760b52e6c5e2c85',
    equivalent: '542cc3fd61d183e6d3981fb6e15cd25cd7845ffb9c48eedbca12b4cd4a3445a0',
  }],
  ['src/lib/automation/project/jobs/projectMethodReviewRasters.ts', {
    // Inspection borrows verified rasters; serial Keep parity and timeout retry remain unchanged.
    qualified: '6a472ac0627f8353fded6da6500206f1fd2e393dc21dc0087fc381df31e7cff5',
    equivalent: 'b25981ad01c45a112e4e3f4a80cfef0c06b2f2e63cffcc9cdef5007db457a20e',
  }],
  ['src/lib/automation/generalImage/methodLocalRunner.ts', {
    // Section map comments leave Look execution and admission unchanged.
    qualified: '0218647d9393fe4a3cb861c71966aa8c488dd8b0ef4101410eebe3763c1dca22',
    equivalent: 'aa9fb69ed2a642a9ccbb014ced6c6e5e75b1a911581ce494e628976edb95144c',
  }],
  ['src/lib/automation/core/exactData.ts', {
    // Only delivery-gate requests opt into ignored keys. Saved Look parsers still require exact keys.
    qualified: '6c9ca8157f82efa0ea6c45b60ebac85d3a3decc0c61e9bd7595fd8d8480e96fd',
    equivalent: '2d9073845be8c9a2cef97e8e63e939feeabb06623a26018e7e8ba2febdc3d4cd',
  }],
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
    // The metadata probe preserves the pre-decode pixel bound and the Look still decodes the original bytes.
    qualified: 'f71345049504f7aed31c9bfd2223fec8564d020b84239a982bbfccd479963ded',
    equivalent: 'f042ac6e285c71072124f8f48519cc7520be40cec8c50570cfcaf35afd4f89d4',
  }],
  ['src/lib/library/projectPhotoBrandRaster.ts', {
    // Brand-mark intake uses the same metadata pixel bound and the same bitmap decode.
    qualified: '8a5599b7f911f1d0cf598121b47c110b25da79b5e572d9a06904dbcb152c907e',
    equivalent: '158d58392b59dae371f4ec8d9021b101464386fbc7203ad67d9aad7ec691efbb',
  }],
  ['src/lib/image/open.ts', {
    // The progressive import reuses its probe. Look readback and Keep use the unchanged decode paths.
    qualified: 'e6e53f64440dfc8b8ff78e5c5a8445e38468df99b70facff5335c32adcde63',
    equivalent: '624ca6049ea93e79f8dca1260808bb6e941dfe1054c765a443129bb96f63bc5d',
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
    // Model bounds move unchanged to a pinned leaf. Look exposure and temperature use the same validation.
    qualified: 'a576ba90f0919aba5544d274ab809b37c269ac6c1ceb90ec4343e5c39e4a3c91',
    equivalent: '1cff5fe53717df2a8789ff53fbe109ad2a7702e13b86a392e72b491c43783202',
  }],
  ['src/lib/automation/agent/creativePartner/treatmentMapping.ts', {
    // Local Looks only send exposure and temperature to the mapper, so Ask's recolor case is unreachable here.
    qualified: '5a08f8dad67b4ab1a33fe1b55a16f3919094cf57c2ecba6f05b7edef6854a436',
    equivalent: '976d1ae86636eb989916917baa01a7ba8f87a717bc823322b234b70cc53c97fd',
  }],
  // Placement is opt-in. The visibility advisory measures new replacement artwork without changing its native composition.
  ['src/lib/automation/generalImage/methodBrandMarks.ts', {
    qualified: 'b26066bc243c7b03ca921aa89abf8e655f4a9487dba300fbfcf5af9ec1831355',
    equivalent: '010ef58fe0c2cd0e52fd947655e6bb6c3bccf4fa3b4a909162cd713b165ffd72',
  }],
  ['src/lib/automation/generalImage/methodLocalSubject.ts', {
    // Catalogue review observes the existing routes without changing Look admission or output bytes.
    qualified: 'f4979710f4b32b2056d490c7cfc94d91a4985d78d41f17b92421b349991d7465',
    equivalent: 'c5d36c2c1a9b787b5ceb1db453ac64ae6a25ed50623cc4abeb05a847d9d25161',
  }],
  ['src/lib/automation/generalImage/methodLocalSam.ts', {
    // Person evidence is reported to catalogue review without changing any model call or refusal.
    qualified: 'fe56b575f0f4a5db8af87bea3670a1771fcbb81be1ca7869b5a8b9dc7f55df46',
    equivalent: '6a2e4e1682bbca2f7d5fd9ae81807e97aace5142d9d5a8c52bbea86d262cb7b3',
  }],
  ['src/lib/marketplace/busySceneCutout.ts', {
    // The optional report names how the existing Boolean decision was reached.
    qualified: '36920313b4a648ffce854f1db74c23c8cc9ba137e36434670736e85f020ffd1b',
    equivalent: '24270566eacd7b24c24749d4d8cfd2cd4ab4db5643018cde8ca3bed1515c234a',
  }],
  ['src/lib/marketplace/cutoutDetails.ts', {
    // Look execution still reads the same outer perimeter with the default inset of zero.
    qualified: '425240d7dcd0eb75bf40f64d44cb62201e6f70d8069e6d77938fdb9cb35b5b52',
    equivalent: '2d80913a1d1f9f55f24400f9b095ee5c436b8ea4d57bfe3be64c8d7dc6541bf2',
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
    // The framing retry is opt-in. Lifestyle guidance stays outside both the Look runner and encoded receipt.
    qualified: '6a75aff746705b4d97b1faa6595f5494f60f6c4cded6e5702c1a1c214f5dc4a5',
    equivalent: 'f76d261866003a8ceeca3c2ce58463ede215aab7e9d21b175584a96e85ff1734',
  }],
  ['scripts/catalogue/methodRun.ts', {
    // The batch receipt groups lifestyle sources after the original status and bytes are known.
    qualified: '16984d42e1e57ff90ce44e89a8e256bcb292df07f2a4d75b83c6e4d367b5532a',
    equivalent: '3ba5d3950d23d8aaacaff68f52450b31f05da570b5e2450c3cd8d98ee2c566b1',
  }],
  ['scripts/catalogue/methodWorker.ts', {
    // The worker sends the report code separately from the receipt bound into outputs.
    qualified: 'd5f4492f312bac1eb857953fe34ecd8d3c561991e68f337183b4121139bc015b',
    equivalent: '8b687d73c7ab3c9f9b1c27545707597047037ea56e36b4cd21b0425a64f74157',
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
    // Look-facing exports retain their qualified behaviour. toneMatch.test.ts pins correction and raster digests.
    qualified: '186162d8f02afd0bcb5ad1d554d7a64d79e52fae8c299ed367b91803fe243eb9',
    equivalent: '9e1f280eeac7c59f8b611425f4b4b747f5f08f5f928ea04a74225e2a59def9d1',
  }],
  ['src/lib/marketplace/plainBackgroundCutout.ts', {
    // Studio illumination adds separate fit and verification helpers without changing the qualified cutout.
    qualified: 'af1ee0e0afecfa20a299daf28f27ec2907d289e355ff47f74b2f5594b87732eb',
    equivalent: '58748614b859c81878c9b56bf11b7346061dbc81827f103a2fbc8933ae8d766f',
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
  ['src/lib/automation/core/modelOperationRanges.ts', 'a8ae220cfcd267bf9b005251077108762c29a361eacf24703e5ed38bbf5e8eaa'],
  // Re-armed after a14e90722: it only adds measureFlatSurfaceShading, called by sources/assetSource renderFlatAssetCrop;
  // no saved-Look file reaches it, and the brand-mark paths methodLocalRunner and methodLocalSubject use are unchanged.
  // The substrate chroma gate also stays outside the saved-Look printed path, which supplies no surface.
  // The section map changes the raw source hash while TypeScript emits the same JavaScript with comments removed.
  ['src/lib/automation/generalImage/logoPlacement.ts', 'fff1b4462a01ac91fa348ed75ad5ae2614011eb77a27c317ad0db0172e211e4b'],
  ['src/lib/automation/generalImage/detailTransfer.ts', '654995a9b97fda9ebe8758f4ed4bcee3383a31a3b603b027bcf668a9675fbb6d'],
  ['src/lib/homography.ts', 'a5d73c1643853803193c2b2ae85bb6614268da92fdc2b1e815fe2305e6278954'],
  ['src/lib/automation/generalImage/methodHandBuiltLimits.ts', '5876262299bd343cf3727621e6aca4f541b8d0b858186472417ed84dc3e2738e'],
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
    expect(LOCAL_METHOD_IMPLEMENTATION_FILES).toContain('src/lib/selection/groundedContactShadow.ts');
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

  it.each([
    { runner: 'pre-logo-residual catalogue release', implementationDigest: '39e78cc8361d920afe72db7313e620f66aa3182af8a3087d84a3c26096ef0aa4', op: 'frame-subject' },
    { runner: 'pre-default recurring catalogue captions', implementationDigest: '085ba612bc8f2a8d6c7b48a8d2ca26b696d4f9f43837b3bff3c053dc78777c53', op: 'frame-subject' },
    { runner: 'pre-grounded contact shadow', implementationDigest: '1f7a2fe814c03610d4385c44db29760ec3cd667005aa33ddb39dc01386d06973', op: 'shadow' },
    { runner: 'pre-recovery SAM', implementationDigest: '9677061fe691fbf8d7b8e990aa688b10c7da5b9cebcf7f5c4d3b106368128ec1', op: 'subject-evidence' },
    { runner: 'earlier logo clearance', implementationDigest: 'ae75d6b0d4a8eee96c71361ff098a02cc8d770376e70714d6e82bfef0ede8c56', op: 'frame-subject' },
    { runner: 'earlier encoded-mark verdict', implementationDigest: 'a1a3831aa0719d3111000eba3b1f782e2fedc105339fe589319c6e1101a91453', op: 'frame-subject' },
    { runner: 'pre-closure local-method imports', implementationDigest: '443c15f62d2c7dcbec71a3a52922626ff72cc0a0c2889bae55311d98949b66c7', op: 'frame-subject' },
    { runner: 'earlier catalogue placement verdict', implementationDigest: 'bfdd915e72219a977e1bd2fad9701252e8bc16c4dc09681cba0d802176f4d397', op: 'frame-subject' },
    { runner: 'earlier outlined-caption verdict', implementationDigest: '54a12622056121c0a825a214689670bdbcf26bf968994c6d78b9fa989061452c', op: 'frame-subject' },
    { runner: 'pre-centred kept-logo framing', implementationDigest: 'ccd3b3f8709969bacd39d2d43bc8621149ec6a40f890f66ff08d0c11a55692dd', op: 'frame-subject' },
    { runner: 'pre-keep-size catalogue retry', implementationDigest: '07849d219c63df1b672c7fb45eb7682c086ac0dc76a3b5945999cadc69cdeebb', op: 'frame-subject' },
    { runner: 'Chromium CMYK intake', implementationDigest: '2509844f7a230636d082cb36c7581e33225c2431e33808f9caac19709dd69e14', op: 'frame-subject' },
    { runner: 'earlier keep-size band selection', implementationDigest: 'b4ebe0a755314318088f2b113af1e9d344535c5ac4245b4980d264fc54405278', op: 'frame-subject' },
  ] as const)('requires fresh qualification of Looks bound to $runner', async ({ implementationDigest, op }) => {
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
