import { canonicalStableJson as stableJson } from '@/lib/automation/core/canonicalJson';
import { sha256Text } from '@/lib/automation/core/digest';
import { isRecord } from '@/lib/guards';
import { GENERAL_IMAGE_METHOD_DEFINITION_JSON_BUDGET } from './methodJsonBudgets';
import type { GeneralImageMethodRecipeHelper, GeneralImageMethodRecipeCheck } from './methodRecipeTypes';
const canonicalStableJson = (value: unknown) => stableJson(value, GENERAL_IMAGE_METHOD_DEFINITION_JSON_BUDGET);

export const GENERAL_IMAGE_METHOD_LOCAL_REVISION = 'project-method-local-v1' as const;
export const GENERAL_IMAGE_METHOD_RECIPE_LIMITS = Object.freeze({ steps: 64, helpers: 16, checks: 32, pixels: 268435456, bytes: 1073741824, memoryBytes: 8589934592, milliseconds: 1200000 });

/**
 * Source pins bind qualification to the installed algorithms and evidence verifiers: code that determines output pixels, mattes,
 * tones, holds or the recorded proof. Scheduling, progress, copy and UI-only files stay off the list (docs/adr/0201-saved-look-digest-changes-are-declared-not-hashed-and-the.md).
 * Changing a listed file needs a declaration in scripts/methodLocalDigest/entries/declare/ (see its README).
 */
export const LOCAL_METHOD_IMPLEMENTATION_FILES = [
  'src/lib/automation/generalImage/methodLocalRunner.ts',
  'src/lib/automation/generalImage/methodLocalSubject.ts',
  'src/lib/automation/generalImage/methodBrandMarks.ts',
  'src/lib/automation/generalImage/methodLocalSam.ts',
  'src/lib/automation/generalImage/methodLocalSmoothBackdrop.ts',
  'src/lib/automation/generalImage/sceneModelTypes.ts',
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
  'src/lib/automation/generalImage/catalogueSetSummary.ts',
  'src/lib/automation/generalImage/methodEscalation.ts',
  'src/lib/automation/generalImage/cylinderSurface.ts',
  'src/lib/automation/generalImage/surfaceQuadDetect.ts',
  'src/lib/automation/generalImage/roleProgram.ts',
  'src/lib/automation/generalImage/roleProgramTypes.ts',
  'src/lib/automation/generalImage/methodTypes.ts',
  'src/lib/automation/generalImage/layerProgramRunner.ts',
  'src/lib/automation/generalImage/groundCompositeFrame.ts',
  'src/lib/automation/generalImage/matteExpr.ts',
  'src/lib/automation/generalImage/groundingConfirmation.ts',
  'src/lib/automation/generalImage/overlayBridgeClosure.ts',
  'src/lib/automation/generalImage/structuralRemovalFill.ts',
  'src/lib/automation/generalImage/framing.ts',
  'src/lib/automation/generalImage/matteWriteScope.ts',
  'src/lib/automation/generalImage/markCollarRepair.ts',
  'src/lib/automation/generalImage/matteEdge.ts',
  'src/lib/automation/generalImage/screenedPoissonBlend.ts',
  'src/lib/automation/generalImage/seamContourColour.ts',
  'src/lib/automation/generalImage/photoPhysicsProfile.ts',
  'src/lib/automation/generalImage/compositeProductProtection.ts',
  'src/lib/automation/generalImage/sources/layerSourceComposite.ts',
  'src/lib/automation/generalImage/paidMarkFootprint.ts',
  'src/lib/automation/generalImage/frameExtensionMatte.ts',
  'src/lib/automation/generalImage/removalRequest.ts',
  'src/lib/automation/generalImage/methodCapabilitySessions.ts',
  'src/lib/automation/generalImage/capability/capabilityProof.ts',
  'src/lib/automation/generalImage/catalogueLayerRunner.ts',
  'src/lib/automation/agent/creativePartner/regions/faceRegionMask.ts', // person-matte hold share read by catalogueLayerRunner
  'src/lib/automation/generalImage/methodOutputs.ts',
  'src/lib/dimensions.ts',
  'src/lib/automation/generalImage/pixelDigest.ts',
  'src/lib/automation/generalImage/pixels.ts',
  'src/lib/automation/generalImage/pixelStringCache.ts', // memoised validity, digest and preview read by pixels.ts and pixelDigest.ts
  'src/lib/automation/core/canonicalJson.ts',
  'src/lib/automation/core/digest.ts',
  'src/lib/automation/core/exactData.ts',
  'src/lib/automation/core/planningGoalSafety.ts',
  'src/lib/automation/core/sourceFileWitness.ts',
  'src/lib/automation/guards.ts',
  'src/lib/guards.ts',
  'src/lib/automation/recipe/recipeSchemas.ts',
  'src/lib/automation/recipe/recipeValidation.ts',
  'src/lib/automation/project/jobs/database.ts',
  'src/lib/automation/project/jobs/projectMethodApplyParallel.ts',
  'src/lib/automation/project/jobs/projectMethodBatchPool.ts',
  'src/lib/automation/project/jobs/projectMethodBatchProtocol.ts',
  'src/lib/automation/project/jobs/projectMethodBatch.worker.ts',
  'src/lib/automation/project/jobs/projectMethodCandidate.ts',
  'src/lib/automation/project/jobs/projectMethodKeep.ts',
  'src/lib/automation/project/jobs/projectMethodNativePixels.ts',
  'src/lib/automation/project/jobs/projectMethodExecutor.ts',
  'src/lib/automation/project/jobs/projectMethodPhotoPrepare.ts',
  'src/lib/automation/project/jobs/projectMethodPlan.ts',
  'src/lib/automation/project/jobs/projectMethodPrepareItem.ts',
  'src/lib/automation/project/jobs/projectMethodResources.ts',
  'src/lib/automation/project/jobs/projectMethodReviewRasters.ts',
  'src/lib/automation/project/jobs/projectMethodRunCommit.ts',
  'src/lib/automation/project/jobs/projectMethodRunDriver.ts',
  'src/lib/automation/project/jobs/projectMethodSourceReader.ts',
  'src/lib/automation/project/jobs/projectMethodStorage.ts',
  'src/lib/automation/project/jobs/projectMethodTypes.ts',
  'src/lib/automation/project/jobs/types.ts',
  'src/lib/library/captureMetadata.ts',
  'src/lib/library/projectDocuments.ts',
  'src/lib/library/projectPhotoHead.ts',
  'src/lib/library/tileIntegrity.ts',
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
  'src/lib/segmentation/salientObjectModelFacts.ts',
  'src/lib/automation/spatial/localSegmentation.ts',
  'src/ui/canvas/segmentation-lazy/localObjectEvidence.ts',
  'src/ui/canvas/segmentation-lazy/localSegmentationRuntime.ts',
  'src/ui/canvas/segmentation-lazy/objectSegmentationRuntime.ts',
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
  'src/lib/export/srgbProfile.ts',
  'src/lib/image/colorProfile.ts',
  'src/lib/image/decode.worker.ts',
  'src/lib/image/decodeImageSurface.ts',
  'src/lib/image/decodeWorkerClient.ts',
  'src/lib/image/documentColorSettings.ts',
  'src/lib/image/encodedDimensions.ts',
  'src/lib/image/fastHeaderProbe.ts',
  'src/lib/image/isobmffColorProfile.ts',
  'src/lib/image/nclxColorProfile.ts',
  'src/lib/image/open.ts',
  'src/lib/image/pngDecoder.ts',
  'src/lib/image/plainPng.ts',
  'src/lib/image/srgbSource.ts',
  'src/lib/image/tiffIcc.ts',
  'scripts/catalogue/localMethod.ts',
  'scripts/catalogue/methodRun.ts',
  'scripts/catalogue/methodRecurringCaptions.ts',
  'scripts/catalogue/methodSubjectAdmission.ts',
  'scripts/catalogue/methodWorker.ts',
  'scripts/catalogue/sharedObjectModel.ts',
  'scripts/catalogue/pngWasmEncoder.ts',
  'scripts/catalogue/lifestyleSource.ts',
  'scripts/catalogue/methodBrandMarkFile.ts',
  'scripts/catalogue/roleProgramCatalogue.ts',
  'scripts/generalImageWorker/sam31Runner.ts',
  'scripts/generalImageWorker/samCleanup.ts',
  'scripts/gate/pythonRuntime.mjs',
  'scripts/marketplaceBatch/decode.ts',
  'scripts/marketplaceBatch/iccConvert.ts',
  'scripts/marketplaceBatch/sourceGuard.ts',
  'scripts/marketplaceBatch/liteRtNode.ts',
  'scripts/marketplaceBatch/localObjectModel.ts',
  // Camera RAW (DNG) decode on the catalogue CLI (rawSource.decodeRawSource); the wasm sha256 is pinned in rawImageDecode.ts.
  'scripts/catalogue/rawSource.ts',
  'src/lib/image/foreignImageFormat.ts',
  'src/lib/image/rawImageDecode.ts',
  'src/lib/selection/subjectMask.ts',
  'src/lib/selection/subjectMattePreparation.ts',
  'src/lib/selection/contactShadowRoi.ts',
  'src/lib/selection/subjectBackgroundFill.ts',
  'src/lib/selection/groundedContactShadow.ts',
  'src/tools/select/fuzzy.ts',
  'src/lib/marketplace/layout.ts',
  'src/lib/marketplace/brandMarks.ts',
  'src/lib/marketplace/cornerGraphic.ts',
  'src/lib/marketplace/maskSanity.ts',
  'src/lib/marketplace/plainBackgroundCutout.ts',
  'src/lib/marketplace/smoothBackdropCutout.ts',
  'src/lib/marketplace/contrastSubjectCutout.ts',
  'src/lib/marketplace/busySceneCutout.ts',
  'src/lib/marketplace/pointObjectParts.ts',
  'src/lib/marketplace/subject.ts',
  'src/lib/marketplace/qualification.ts',
  'src/lib/marketplace/cutoutDetails.ts',
  'src/lib/marketplace/color.ts',
  'src/lib/marketplace/morphology.ts',
  'src/lib/marketplace/outlineSpecks.ts',
  'src/lib/pixelOps/connectedComponents.ts',
  'src/lib/pixelOps/filtersWasm.ts',
  'src/lib/marketplace/resample.ts',
  'src/lib/marketplace/toneMatch.ts',
  'src/lib/marketplace/toneSampling.ts',
  'src/lib/marketplace/types.ts',
  'src/lib/color/color.ts',
  'src/lib/mathUtils.ts',
  'src/lib/bytes.ts',
  'src/lib/retainedBufferBytes.ts',
  'src/lib/shell/copyFormat.ts',
  'src/model/Selection.ts',
  'src/model/selectionBlockSummary.ts',
  'src/lib/automation/agent/creativePartner/setFramingCopy.ts',
  'src/lib/automation/generalImage/perceptualBracket.ts',
  'src/engine/ops/registry.ts',
  'src/engine/ops/presets.ts',
  'src/lib/automation/generalImage/generalImageLimits.ts',
  'src/lib/automation/generalImage/sources/runSource.ts',
  'src/lib/automation/generalImage/sources/types.ts',
  'src/lib/automation/generalImage/sources/fillSource.ts',
  'src/lib/automation/generalImage/sources/inpaintSource.ts',
  'src/lib/automation/generalImage/sources/opSource.ts',
  'src/lib/automation/generalImage/sources/assetSource.ts',
  'src/lib/automation/generalImage/sources/railExtrusion.ts',
  'src/lib/automation/generalImage/sources/seamContinuation.ts',
  'src/lib/automation/generalImage/sources/silhouetteFacetPartition.ts',
  'src/lib/automation/generalImage/sources/bevelRimCleanup.ts',
  'src/lib/automation/generalImage/sources/workerRefusalReasons.ts',
  'src/lib/automation/generalImage/criticCoverageKernel.ts',
  'src/lib/automation/generalImage/sceneModelBuilder.ts',
  'src/lib/automation/generalImage/sceneModelAnalysis.ts',
  'src/lib/automation/generalImage/localFrameSubject.ts',
  'src/lib/automation/generalImage/operationRaster.ts',
  'src/lib/automation/generalImage/studioShadowRaster.ts',
  'src/lib/automation/generalImage/recolorLayer.ts',
  'src/lib/automation/generalImage/recolorMaterial.ts',
  'src/lib/automation/generalImage/recolorPhysics.ts',
  'src/lib/automation/generalImage/targetColorResolver.ts',
  'src/lib/automation/generalImage/recolorNamedSwatches.ts',
  'src/lib/automation/generalImage/glareRepair.ts',
  'src/lib/automation/generalImage/structuralLineProtection.ts',
  'src/lib/automation/generalImage/framingRaster.ts',
  'src/lib/automation/generalImage/layerProgramAdjustments.ts',
  'src/lib/automation/generalImage/cpuAdjustmentOps.ts', // which operations the CPU path refuses instead of drawing
  'src/engine/ops/edgeSafeDetail.ts',
  'src/lib/automation/generalImage/nativeMaskReplay.ts',
  'src/lib/automation/generalImage/nativeRoiExecution.ts',
  'src/lib/automation/generalImage/wholePhotoScale.ts',
  'src/lib/automation/generalImage/pixelLock.ts',
  'src/lib/automation/generalImage/areaEdit.ts',
  'src/lib/automation/generalImage/operationDeviceSkill.ts',
  'src/lib/automation/generalImage/compressionRepair.ts',
  'src/lib/automation/generalImage/harmonizeAppearance.ts',
  'src/lib/automation/generalImage/localFrameRunner.ts',
  'src/lib/automation/generalImage/assetPlacement.ts',
  'src/lib/automation/generalImage/operationRemoval.ts',
  'src/lib/selection/subjectBackgroundColours.ts',
  'src/lib/selection/areaMaskFeather.ts',
  'src/engine/ops/curveMath.ts',
  'src/engine/ops/studioLightField.ts',
  'src/engine/ops/gaussianPyramid.ts',
  'src/tools/autoStraighten.ts',
  'src/lib/automation/generalImage/measuredVerificationGeometry.ts',
  'src/lib/automation/generalImage/overlayStrokeMatte.ts', // overlay-strokes grounding, imported by sceneModelBuilder
] as const;
// Saved Looks bind source decoding and rendering so proof from different input pixels cannot qualify an output.
export const LOCAL_METHOD_IMPLEMENTATION_DIGEST = 'ef0ef382e9a6c59a230786efa11e31ea5629392a9b73bf16d8e96340a84e7ad7';
const LEGACY_IMPLEMENTATION_DIGEST = 'a67441a9fa44cdf9e23867eec8d1cf1ac85ffff0b5dbcdd0ee4fa5862f1cb679';
const LEGACY_REFERENCE_TONE_DESCRIPTION = 'Frozen comparable-product or neutral-reference target, source-bound evidence, bounded EV and native effect nodes.';
const LEGACY_SHADOW_DESCRIPTION = 'Retain grounded contact shadow or remove it; no invented shadow.';

const helpers = {
  'measure-source': 'Fresh source bounds, exterior statistics and linear subject tone; unknown stays unavailable.',
  'subject-evidence': 'Source alpha, studio or bounded scene separation, a digest-bound agent matte, or a locally inferred matte admitted by independent piece, frame, size, edge, exclusion and model-confidence checks. When available, local SAM 3.1 precedes IS-Net on eligible refusals.',
  'cutout-subject': 'Only a fresh source-bound host matte with measured confidence. On-device inference sends no photo pixels to a provider.',
  'frame-subject': 'Uniform limiting-axis fill 1-2*margin and centre; retain complete source and editable transform.',
  'background-fill': 'Linear-light subject decontamination and background replacement from fresh admitted evidence.',
  shadow: 'Retain or remove grounded contact shadow, or synthesize a soft contact shadow outside subject coverage.',
  'reference-tone': 'Frozen reference target with measured subject luminance and illuminant, bounded EV and native effect nodes.',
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
type LocalMethodIdentity<T extends LocalHelperOp | LocalCheckMetric> =
  (T extends LocalHelperOp ? { op: T } : { metric: T }) & { revision: string; digest: string };

function identityForImplementation<T extends LocalHelperOp | LocalCheckMetric>(name: T, legacy: boolean): Promise<LocalMethodIdentity<T>> {
  const helper = Object.hasOwn(helpers, name);
  const legacyDescriptions = { shadow: LEGACY_SHADOW_DESCRIPTION, 'reference-tone': LEGACY_REFERENCE_TONE_DESCRIPTION };
  const semantics = (legacy && legacyDescriptions[name as keyof typeof legacyDescriptions])
    || (helper ? helpers[name as LocalHelperOp] : checks[name as LocalCheckMetric]);
  if (!semantics) throw new Error('Unknown local method capability.');
  const revision = `${name}-v1`;
  const implementationDigest = legacy ? LEGACY_IMPLEMENTATION_DIGEST : LOCAL_METHOD_IMPLEMENTATION_DIGEST;
  return sha256Text(canonicalStableJson({ revision, semantics, implementationDigest, runner: 'local-method-runner-v1' }))
    .then(digest => ({ [helper ? 'op' : 'metric']: name, revision, digest }) as unknown as LocalMethodIdentity<T>);
}

export function localMethodIdentity<T extends LocalHelperOp | LocalCheckMetric>(name: T): Promise<LocalMethodIdentity<T>> {
  return identityForImplementation(name, false);
}

/** Lazy capabilities contain identities, so callers can check saved looks without loading pixel code. */
async function catalogForImplementation(legacy: boolean) {
  const { helpers: _helperCount, ...limits } = GENERAL_IMAGE_METHOD_RECIPE_LIMITS;
  return {
    revision: GENERAL_IMAGE_METHOD_LOCAL_REVISION,
    helpers: await Promise.all((Object.keys(helpers) as LocalHelperOp[]).map(name => identityForImplementation(name, legacy))),
    checks: await Promise.all((Object.keys(checks) as LocalCheckMetric[]).map(name => identityForImplementation(name, legacy))),
    requiredChecks: ['output-size', 'source-preservation'] as LocalCheckMetric[],
    recipeSteps: [{ type: 'fit-to-window' as const }], limits,
  };
}

export const localMethodCatalog = () => catalogForImplementation(false);

let legacyCatalog: Awaited<ReturnType<typeof localMethodCatalog>> | undefined;
let loadingLegacyCatalog: ReturnType<typeof localMethodCatalog> | undefined;
export function loadLegacyLocalMethodCatalog() {
  return loadingLegacyCatalog ??= catalogForImplementation(true).then(catalog => (legacyCatalog = catalog)).catch(error => {
    loadingLegacyCatalog = undefined;
    throw error;
  });
}

export function localMethodCatalogMatches(artifact: unknown, catalog: Awaited<ReturnType<typeof localMethodCatalog>>): boolean {
  return isRecord(artifact) && artifact.capabilityRevision === catalog.revision
    && Array.isArray(artifact.helpers) && artifact.helpers.every(helper => isRecord(helper)
      && catalog.helpers.some(current => current.op === helper.op && current.revision === helper.revision && current.digest === helper.digest))
    && Array.isArray(artifact.checks) && artifact.checks.every(check => isRecord(check)
      && catalog.checks.some(current => current.metric === check.metric && current.revision === check.revision && current.digest === check.digest));
}

export function matchesLegacyLocalMethodCatalog(artifact: unknown): boolean {
  // Saved proofs keep their original catalog digest only for policies available under that catalog.
  return legacyCatalog !== undefined && isRecord(artifact) && isRecord(artifact.targetProfile)
    && (artifact.targetProfile.shadow === 'keep' || artifact.targetProfile.shadow === 'remove')
    && (!isRecord(artifact.targetProfile.tone) || artifact.targetProfile.tone.evidence !== 'project-photo')
    && localMethodCatalogMatches(artifact, legacyCatalog);
}

export const LOCAL_METHOD_HELPER_DESCRIPTIONS = helpers;
export const LOCAL_METHOD_CHECK_DESCRIPTIONS = checks;
