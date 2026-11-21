import { canonicalStableJson as stableJson } from '@/lib/automation/core/canonicalJson';
import { sha256Text } from '@/lib/automation/core/digest';
import { GENERAL_IMAGE_METHOD_DEFINITION_JSON_BUDGET } from './methodJsonBudgets';
import type { GeneralImageMethodRecipeHelper, GeneralImageMethodRecipeCheck } from './methodRecipeTypes';
const canonicalStableJson = (value: unknown) => stableJson(value, GENERAL_IMAGE_METHOD_DEFINITION_JSON_BUDGET);

export const GENERAL_IMAGE_METHOD_LOCAL_REVISION = 'project-method-local-v1' as const;
export const GENERAL_IMAGE_METHOD_RECIPE_LIMITS = Object.freeze({ steps: 64, helpers: 16, checks: 32, pixels: 268435456, bytes: 1073741824, memoryBytes: 8589934592, milliseconds: 1200000 });

/** Source pins bind qualification to the installed algorithms and evidence verifiers. The contract test detects a stale pin. */
export const LOCAL_METHOD_IMPLEMENTATION_FILES = [
  'src/lib/automation/generalImage/methodLocalRunner.ts',
  'src/lib/automation/generalImage/methodLocalSubject.ts',
  'src/lib/automation/generalImage/methodBrandMarks.ts',
  'src/lib/automation/generalImage/methodLocalSam.ts',
  'src/lib/automation/generalImage/methodSamProtocol.ts',
  'src/lib/segmentation/localSamIdentity.ts',
  'src/lib/segmentation/localSamRaster.ts',
  'src/lib/segmentation/sam31Protocol.ts',
  'src/lib/automation/generalImage/methodLocalPixels.ts',
  'src/lib/automation/generalImage/methodLocalFraming.ts',
  'src/lib/automation/generalImage/methodLocalOperations.ts',
  'src/lib/automation/generalImage/methodRecipeProtocol.ts',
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
  'src/lib/automation/generalImage/pixels.ts',
  'src/lib/automation/core/canonicalJson.ts',
  'src/lib/automation/core/digest.ts',
  'src/lib/automation/core/exactData.ts',
  'src/lib/automation/core/planningGoalSafety.ts',
  'src/lib/automation/core/sourceFileWitness.ts',
  'src/lib/automation/recipe/recipeSchemas.ts',
  'src/lib/automation/recipe/recipeValidation.ts',
  'src/lib/automation/project/jobs/database.ts',
  'src/lib/automation/project/jobs/projectMethodApplyParallel.ts',
  'src/lib/automation/project/jobs/projectMethodBatchPool.ts',
  'src/lib/automation/project/jobs/projectMethodBatchProtocol.ts',
  'src/lib/automation/project/jobs/projectMethodBatch.worker.ts',
  'src/lib/automation/project/jobs/projectMethodCandidate.ts',
  'src/lib/automation/project/jobs/projectMethodCoverage.ts',
  'src/lib/automation/project/jobs/projectMethodKeep.ts',
  'src/lib/automation/project/jobs/projectMethodNativePixels.ts',
  'src/lib/automation/project/jobs/projectMethodExecutor.ts',
  'src/lib/automation/project/jobs/projectMethodPlan.ts',
  'src/lib/automation/project/jobs/projectMethodPrepareItem.ts',
  'src/lib/automation/project/jobs/projectMethodResources.ts',
  'src/lib/automation/project/jobs/projectMethodReviewRasters.ts',
  'src/lib/automation/project/jobs/projectMethodSourceReader.ts',
  'src/lib/automation/project/jobs/projectMethodStaleResult.ts',
  'src/lib/automation/project/jobs/projectMethodStorage.ts',
  'src/lib/automation/project/jobs/projectMethodTypes.ts',
  'src/lib/automation/project/jobs/types.ts',
  'src/lib/library/captureMetadata.ts',
  'src/lib/library/projectDocuments.ts',
  'src/lib/library/projectPhotoHead.ts',
  'src/lib/library/tileIntegrity.ts',
  'src/automationRuntime/AutomationJobCoordinatorProvider.tsx',
  'src/lib/automation/agent/agentColorDifference.ts',
  'src/lib/automation/agent/creativePartner/assignmentValidation.ts',
  'src/lib/automation/agent/creativePartner/colorTreatments.ts',
  'src/lib/automation/agent/creativePartner/treatmentMapping.ts',
  'src/lib/automation/agent/creativePartner/regions/subjectCutoutRefinement.ts',
  'src/lib/automation/agent/creativePartner/regions/subjectCutoutQuality.ts',
  'src/lib/automation/agent/creativePartner/regions/subjectCutoutGrid.ts',
  'src/lib/segmentation/localObjectSubject.ts',
  'src/lib/segmentation/objectSegmentationPort.ts',
  'src/lib/segmentation/salientObjectModel.ts',
  'src/lib/automation/spatial/localSegmentation.ts',
  'src/ui/canvas/segmentation-lazy/localObjectEvidence.ts',
  'src/ui/canvas/segmentation-lazy/localSegmentationRuntime.ts',
  'src/ui/canvas/segmentation-lazy/objectSegmentationRuntime.ts',
  'src/ui/projects/project-methods-lazy/projectMethodSamConnection.ts',
  'src/ui/projects/project-methods-lazy/projectMethodBrandMarks.ts',
  'src/ui/projects/project-methods-lazy/projectMethodBrandMarks.worker.ts',
  'src/ui/projects/project-methods-lazy/projectMethodBrowserSubject.ts',
  'src/ui/projects/project-methods-lazy/projectMethodFlow.ts',
  'src/ui/projects/project-methods-lazy/projectMethodReviewResolve.ts',
  'src/ui/projects/project-methods-lazy/projectMethodSampleSubject.ts',
  'src/ui/projects/project-methods-lazy/projectMethodSampleSubject.worker.ts',
  'src/lib/library/projectPhotoBrandRaster.ts',
  'src/lib/library/projectPhotoPrep.worker.ts',
  'src/lib/library/projectPhotoPrepClassical.ts',
  'src/lib/library/projectPhotoPrepStore.ts',
  'src/lib/library/projectPhotoPrepSubject.ts',
  'src/lib/export/pngWriter.ts',
  'src/lib/image/colorProfile.ts',
  'src/lib/image/decode.worker.ts',
  'src/lib/image/decodeImageSurface.ts',
  'src/lib/image/decodeWorkerClient.ts',
  'src/lib/image/documentColorSettings.ts',
  'src/lib/image/encodedDimensions.ts',
  'src/lib/image/fastHeaderProbe.ts',
  'src/lib/image/open.ts',
  'src/lib/image/pngDecoder.ts',
  'src/lib/image/plainPng.ts',
  'src/lib/image/srgbSource.ts',
  'scripts/catalogue/localMethod.ts',
  'scripts/catalogue/methodRun.ts',
  'scripts/catalogue/methodSubjectAdmission.ts',
  'scripts/catalogue/methodWorker.ts',
  'scripts/generalImageWorker/sam31Runner.ts',
  'scripts/generalImageWorker/samCleanup.ts',
  'scripts/marketplaceBatch/decode.ts',
  'scripts/marketplaceBatch/iccConvert.ts',
  'scripts/marketplaceBatch/liteRtNode.ts',
  'scripts/marketplaceBatch/localObjectModel.ts',
  'src/lib/selection/subjectMask.ts',
  'src/lib/selection/subjectMattePreparation.ts',
  'src/lib/selection/subjectBackgroundFill.ts',
  'src/tools/select/fuzzy.ts',
  'src/lib/marketplace/layout.ts',
  'src/lib/marketplace/brandMarks.ts',
  'src/lib/marketplace/maskSanity.ts',
  'src/lib/marketplace/plainBackgroundCutout.ts',
  'src/lib/marketplace/contrastSubjectCutout.ts',
  'src/lib/marketplace/busySceneCutout.ts',
  'src/lib/marketplace/subject.ts',
  'src/lib/marketplace/qualification.ts',
  'src/lib/marketplace/cutoutDetails.ts',
  'src/lib/marketplace/color.ts',
  'src/lib/marketplace/morphology.ts',
  'src/lib/marketplace/resample.ts',
  'src/lib/marketplace/toneMatch.ts',
  'src/lib/color/color.ts',
  'src/engine/ops/registry.ts',
  'src/engine/ops/presets.ts',
] as const;
export const LOCAL_METHOD_IMPLEMENTATION_DIGEST = '013561680cb0226ab688ac3cb5693fa68ea4dba3d21acf30ec36041742e62e0b';

const helpers = {
  'measure-source': 'Fresh source bounds, exterior statistics and linear subject tone; unknown stays unavailable.',
  'subject-evidence': 'Source alpha, studio or bounded scene separation, a digest-bound agent matte, or a locally inferred matte admitted by independent piece, frame, size, edge, exclusion and model-confidence checks. When available, local SAM 3.1 precedes IS-Net on eligible refusals.',
  'cutout-subject': 'Only a fresh source-bound host matte with measured confidence. On-device inference sends no photo pixels to a provider.',
  'frame-subject': 'Uniform limiting-axis fill 1-2*margin and centre; retain complete source and editable transform.',
  'background-fill': 'Linear-light subject decontamination and background replacement from fresh admitted evidence.',
  shadow: 'Retain grounded contact shadow or remove it; no invented shadow.',
  'reference-tone': 'Frozen comparable-product or neutral-reference target, source-bound evidence, bounded EV and native effect nodes.',
} as const;
const checks = {
  'subject-position': 'Actual rendered alpha bbox centre distance on each output axis.',
  'subject-fill': 'Actual rendered alpha bbox limiting-axis fill against 1-2*margin.',
  'background-evenness': 'RMS exterior RGB deviation from target; exclude measured contact-shadow footprint.',
  'background-residual': 'Maximum local exterior tile RMS; unavailable without exterior samples; not semantic glass certification.',
  'tone-clipping': 'Fraction of newly clipped subject channels under declared effects.',
  'source-preservation': 'Original pixel identity and transformed subject coverage; semantic identity is not measured.',
  'output-size': 'Exact rendered output dimensions.',
} as const;
export type LocalHelperOp = GeneralImageMethodRecipeHelper['op'];
export type LocalCheckMetric = GeneralImageMethodRecipeCheck['metric'];
export async function localMethodIdentity<T extends LocalHelperOp | LocalCheckMetric>(name: T): Promise<(T extends LocalHelperOp ? { op: T } : { metric: T }) & { revision: string; digest: string }> {
  const helper = Object.hasOwn(helpers, name);
  const semantics = helper ? helpers[name as LocalHelperOp] : checks[name as LocalCheckMetric];
  if (!semantics) throw new Error('Unknown local method capability.');
  const revision = `${name}-v1`;
  const digest = await sha256Text(canonicalStableJson({ revision, semantics, implementationDigest: LOCAL_METHOD_IMPLEMENTATION_DIGEST, runner: 'local-method-runner-v1' }));
  return { [helper ? 'op' : 'metric']: name, revision, digest } as unknown as (T extends LocalHelperOp ? { op: T } : { metric: T }) & { revision: string; digest: string };
}
/** Lazy capabilities contain identities, not imports of heavy segmentation or rendering implementations. */
export async function localMethodCatalog() {
  const { helpers: _helperCount, ...limits } = GENERAL_IMAGE_METHOD_RECIPE_LIMITS;
  return {
    revision: GENERAL_IMAGE_METHOD_LOCAL_REVISION,
    helpers: await Promise.all((Object.keys(helpers) as LocalHelperOp[]).map(localMethodIdentity)),
    checks: await Promise.all((Object.keys(checks) as LocalCheckMetric[]).map(localMethodIdentity)),
    requiredChecks: ['output-size', 'source-preservation'] as LocalCheckMetric[],
    recipeSteps: [{ type: 'fit-to-window' as const }], limits,
  };
}
export const LOCAL_METHOD_HELPER_DESCRIPTIONS = helpers;
export const LOCAL_METHOD_CHECK_DESCRIPTIONS = checks;
