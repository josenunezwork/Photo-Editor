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
  'src/lib/automation/generalImage/methodLocalSourceAlpha.ts',
  'src/lib/automation/generalImage/methodLocalLeakedBackdrop.ts',
  'src/lib/automation/generalImage/methodLocalLogoSigns.ts',
  'src/lib/automation/generalImage/methodLocalLaidOn.ts',
  'src/lib/automation/generalImage/methodLocalLettering.ts',
  'src/lib/automation/generalImage/methodBrandMarks.ts',
  'src/lib/automation/generalImage/methodLookPresentation.ts',
  'src/lib/automation/generalImage/methodLocalSam.ts',
  'src/lib/automation/generalImage/methodLocalCloserOutline.ts',
  'src/lib/automation/generalImage/methodLocalPrintedPanel.ts',
  'src/lib/automation/generalImage/methodLocalSmoothBackdrop.ts',
  'src/lib/automation/generalImage/sceneModelTypes.ts',
  'src/lib/automation/generalImage/methodSamProtocol.ts',
  'src/lib/segmentation/localSamIdentity.ts',
  'src/lib/segmentation/localSamRaster.ts',
  'src/lib/segmentation/sam31Protocol.ts',
  'src/lib/automation/generalImage/methodLocalPixels.ts',
  'src/lib/automation/generalImage/methodLocalFraming.ts',
  'src/lib/automation/generalImage/methodLocalCastShadow.ts',
  'src/lib/automation/generalImage/methodLocalContactShadow.ts',
  'src/lib/automation/generalImage/methodSmallPhoto.ts',
  'src/lib/automation/generalImage/methodLocalOperations.ts',
  'src/lib/automation/generalImage/methodRecipeProtocol.ts',
  'src/lib/automation/generalImage/methodCredentialSafePng.ts',
  'src/lib/automation/generalImage/methodRecipeSchema.ts',
  'src/lib/automation/generalImage/methodRecipeTypes.ts',
  'src/lib/automation/generalImage/methodInvocation.ts',
  'src/lib/automation/generalImage/methodJsonBudgets.ts',
  'src/lib/automation/generalImage/methodProtocol.ts',
  'src/lib/automation/generalImage/methodReferenceWitness.ts',
  'src/lib/automation/generalImage/methodRegionPreparationProtocol.ts',
  'src/lib/automation/generalImage/methodSupportSetPreparationProtocol.ts',
  'src/lib/automation/generalImage/catalogueSetSummary.ts',
  'src/lib/automation/generalImage/cylinderSurface.ts',
  'src/lib/automation/generalImage/surfaceQuadDetect.ts',
  'src/lib/automation/generalImage/roleProgram.ts',
  'src/lib/automation/generalImage/roleProgramTypes.ts',
  'src/lib/automation/generalImage/methodTypes.ts',
  'src/lib/automation/generalImage/methodSampleProof.ts',
  'src/lib/automation/core/methodSampleWitness.ts',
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
  'src/lib/automation/project/jobs/projectMethodBatch.worker.ts',
  'src/lib/automation/project/jobs/projectMethodCandidate.ts',
  'src/lib/automation/project/jobs/projectMethodKeep.ts',
  'src/lib/automation/project/jobs/projectMethodNativePixels.ts',
  'src/lib/automation/project/jobs/projectMethodExecutor.ts',
  'src/lib/automation/project/jobs/projectMethodPhotoPrepare.ts',
  'src/lib/automation/project/jobs/projectMethodPrepareItem.ts',
  'src/lib/automation/project/jobs/shownOutlineEvidence.ts',
  'src/lib/automation/project/jobs/projectMethodResources.ts',
  'src/lib/automation/project/jobs/projectMethodReviewRasters.ts',
  'src/lib/automation/project/jobs/projectMethodSourceReader.ts',
  'src/lib/automation/project/jobs/projectMethodApplyParallel.ts',
  'src/lib/automation/project/jobs/projectMethodBatchPool.ts',
  'src/lib/automation/project/jobs/projectMethodBatchProtocol.ts',
  'src/lib/automation/project/jobs/projectMethodPlan.ts',
  'src/lib/automation/project/jobs/projectMethodRunDriver.ts',
  'src/lib/library/captureMetadata.ts',
  'src/lib/library/projectDocuments.ts',
  'src/lib/automation/agent/agentColorDifference.ts',
  'src/lib/automation/agent/creativePartner/assignmentValidation.ts',
  'src/lib/automation/agent/creativePartner/colorTreatments.ts',
  'src/lib/automation/agent/creativePartner/treatmentMapping.ts',
  'src/lib/automation/agent/creativePartner/regions/subjectCutoutRefinement.ts',
  'src/lib/automation/agent/creativePartner/regions/subjectCutoutQuality.ts',
  'src/lib/automation/agent/creativePartner/regions/subjectCutoutGrid.ts',
  'src/lib/segmentation/localObjectSubject.ts',
  'src/lib/automation/generalImage/methodLocalPaperSubject.ts',
  'src/lib/segmentation/thingOrPerson.ts',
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
  'src/lib/export/fileTags.ts',
  'src/lib/export/metadata.ts',
  'src/lib/image/colorProfile.ts',
  'src/lib/image/decode.worker.ts',
  'src/lib/image/decodeImageSurface.ts',
  'src/lib/image/decodeWorkerClient.ts',
  'src/lib/image/documentColorSettings.ts',
  'src/lib/image/encodedDimensions.ts',
  'src/lib/image/fastHeaderProbe.ts',
  'src/lib/image/jpegXmpOrientation.ts',
  'src/lib/image/openableImageFile.ts',
  'src/lib/image/readSrgbExportBitmapPixels.ts',
  'src/lib/image/isobmffColorProfile.ts',
  'src/lib/image/nclxColorProfile.ts',
  'src/lib/image/open.ts',
  'src/lib/image/pngDecoder.ts',
  'src/lib/image/pngPixels.ts',
  'src/lib/image/plainPng.ts',
  'src/lib/image/srgbSource.ts',
  'src/lib/image/tiffIcc.ts',
  'src/lib/image/tiffDecoder.ts',
  'scripts/catalogue/localMethod.ts',
  'scripts/catalogue/methodRecurringCaptions.ts',
  'scripts/catalogue/methodRun.ts',
  'scripts/catalogue/methodWorker.ts',
  'scripts/catalogue/methodWorkerRecovery.ts', // which photos the shared marks and captions are learned without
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
  'src/lib/selection/photoSteps.ts',
  'src/lib/selection/keptShadowTears.ts',
  'src/lib/selection/backdropPatchShapes.ts',
  'src/lib/selection/softOpening.ts',
  'src/lib/selection/areaAverage.ts',
  'src/lib/selection/sourceAlphaCoverage.ts',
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
  'src/lib/marketplace/outlineAtFullSize.ts',
  'src/lib/marketplace/outlineFault.ts',
  'src/lib/marketplace/outlineFromPhoto.ts',
  'src/lib/marketplace/plainPaper.ts',
  'src/lib/pixelOps/connectedComponents.ts',
  'src/lib/pixelOps/filtersWasm.ts',
  'src/lib/marketplace/resample.ts',
  'src/lib/marketplace/toneMatch.ts',
  'src/lib/marketplace/toneSampling.ts',
  'src/lib/marketplace/types.ts',
  'src/lib/marketplace/wordsAndPictures.ts',
  'src/lib/color/color.ts',
  'src/lib/color/toneCurveEnds.ts',
  'src/lib/mathUtils.ts',
  'src/lib/bytes.ts',
  'src/lib/retainedBufferBytes.ts',
  'src/model/Selection.ts',
  'src/model/selectionBlockSummary.ts',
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
  'src/engine/ops/areaLevels.ts',
  'src/engine/ops/areaLightness.ts',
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
  'scripts/catalogue/projectRoleMethodFilesPeople.ts',
  'scripts/marketplaceBatch/colourWasm.ts',
  'scripts/marketplaceBatch/jpegDecodeRgba.ts',
  'scripts/marketplaceBatch/jpegTurboNative.ts',
  'scripts/marketplaceBatch/jpegWasmDecode.ts',
  'src/lib/automation/core/modelOperationRanges.ts',
  'src/lib/automation/generalImage/detailTransfer.ts',
  'src/lib/automation/generalImage/logoPlacement.ts',
  'src/lib/automation/generalImage/methodHandBuiltLimits.ts',
  'src/lib/automation/generalImage/projectMethodSynthesis.ts',
  'src/lib/automation/generalImage/projectRoleBatch.ts',
  'src/lib/automation/project/jobs/projectMethodResultResources.ts',
  'src/lib/homography.ts',
  'src/lib/image/foreignImageDecode.ts',
  'src/lib/image/heicPictureData.ts',
  'src/lib/image/iccTransformWasm.ts',
  'src/lib/image/libheifWasm.ts',
  'src/ui/projects/project-methods-lazy/projectMethodKeep.worker.ts',
] as const;
/**
 * The single digest that covered every part before the split. A digest below equals it
 * while its code is what it was then, so Looks, proofs and prepared photos stored under it stay valid as they are.
 */
const SPLIT_BASELINE_DIGEST = 'ef0ef382e9a6c59a230786efa11e31ea5629392a9b73bf16d8e96340a84e7ad7';
/**
 * An earlier digest whose covered files were byte for byte the baseline's: its change was reverted, then landed again. The two
 * digests around it lack that change to how the command line finishes small products, so Looks under them are not accepted.
 */
const SAME_LOOK_CODE_DIGESTS = ['68db006600507d1f11cd82c89d893e5d1a01aa1ac1dd419b539dc8e1b2f73785'] as const;
// Written only by `scripts/methodLocalDigest/cli.ts --settle`; scripts/methodLocalDigest/codeParts.ts says what each covers.
const LOCAL_METHOD_LOOK_DIGEST: string = '8553f1f63be741c4e70d33c6d427275ccbe533ada29bd21503ab3cd26eabaa12';
const LOCAL_METHOD_TONE_DIGEST: string = '7f99451f311db344bf09f5cb7ca87cdc6eeab90adb519745f4d700b1e8a2e00d';
/** For what is stored per photo file (prepared photos, result basis): the code any Look binds. */
export const LOCAL_METHOD_IMPLEMENTATION_DIGEST: string = '7f99451f311db344bf09f5cb7ca87cdc6eeab90adb519745f4d700b1e8a2e00d';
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

const installedDigest = (name: LocalHelperOp | LocalCheckMetric) =>
  name === 'reference-tone' || name === 'tone-clipping' ? LOCAL_METHOD_TONE_DIGEST : LOCAL_METHOD_LOOK_DIGEST;

function identityForImplementation<T extends LocalHelperOp | LocalCheckMetric>(name: T, implementationDigest: string): Promise<LocalMethodIdentity<T>> {
  const legacy = implementationDigest === LEGACY_IMPLEMENTATION_DIGEST;
  const helper = Object.hasOwn(helpers, name);
  const legacyDescriptions = { shadow: LEGACY_SHADOW_DESCRIPTION, 'reference-tone': LEGACY_REFERENCE_TONE_DESCRIPTION };
  const semantics = (legacy && legacyDescriptions[name as keyof typeof legacyDescriptions])
    || (helper ? helpers[name as LocalHelperOp] : checks[name as LocalCheckMetric]);
  if (!semantics) throw new Error('Unknown local method capability.');
  const revision = `${name}-v1`;
  return sha256Text(canonicalStableJson({ revision, semantics, implementationDigest, runner: 'local-method-runner-v1' }))
    .then(digest => ({ [helper ? 'op' : 'metric']: name, revision, digest }) as unknown as LocalMethodIdentity<T>);
}

export function localMethodIdentity<T extends LocalHelperOp | LocalCheckMetric>(name: T): Promise<LocalMethodIdentity<T>> {
  return identityForImplementation(name, installedDigest(name));
}

/** Lazy capabilities contain identities, so callers can check saved looks without loading pixel code. */
async function catalogForImplementation(digestOf: (name: LocalHelperOp | LocalCheckMetric) => string) {
  const { helpers: _helperCount, ...limits } = GENERAL_IMAGE_METHOD_RECIPE_LIMITS;
  return {
    revision: GENERAL_IMAGE_METHOD_LOCAL_REVISION,
    helpers: await Promise.all((Object.keys(helpers) as LocalHelperOp[]).map(name => identityForImplementation(name, digestOf(name)))),
    checks: await Promise.all((Object.keys(checks) as LocalCheckMetric[]).map(name => identityForImplementation(name, digestOf(name)))),
    requiredChecks: ['output-size', 'source-preservation'] as LocalCheckMetric[],
    recipeSteps: [{ type: 'fit-to-window' as const }], limits,
  };
}

export const localMethodCatalog = () => catalogForImplementation(installedDigest);

let retainedCatalogs: readonly Awaited<ReturnType<typeof localMethodCatalog>>[] = [];
let loadingRetainedCatalogs: Promise<typeof retainedCatalogs> | undefined;
/** The whole catalogs of the digests used before the split, as proofs recorded them; the baseline is first. */
export function loadRetainedLocalMethodCatalogs() {
  return loadingRetainedCatalogs ??= Promise.all([SPLIT_BASELINE_DIGEST, ...SAME_LOOK_CODE_DIGESTS].map(digest => catalogForImplementation(() => digest)))
    .then(catalogs => (retainedCatalogs = catalogs)).catch(error => {
      loadingRetainedCatalogs = undefined;
      throw error;
    });
}

/** The pre-split catalog this Look was bound to, when `current` still has the baseline identity of every step it uses. */
export function retainedLocalMethodCatalog(artifact: unknown, current: Awaited<ReturnType<typeof localMethodCatalog>>) {
  const catalog = retainedCatalogs.find(candidate => localMethodCatalogMatches(artifact, candidate));
  if (!catalog) return null;
  const { helpers: used, checks: measured } = artifact as Pick<typeof current, 'helpers' | 'checks'>;
  const baseline = retainedCatalogs[0]!;
  const asBaseline = { ...current,
    helpers: baseline.helpers.filter(({ op }) => used.some(step => step.op === op)),
    checks: baseline.checks.filter(({ metric }) => measured.some(step => step.metric === metric)) };
  return localMethodCatalogMatches({ ...asBaseline, capabilityRevision: current.revision }, current) ? catalog : null;
}

let legacyCatalog: Awaited<ReturnType<typeof localMethodCatalog>> | undefined;
let loadingLegacyCatalog: ReturnType<typeof localMethodCatalog> | undefined;
export function loadLegacyLocalMethodCatalog() {
  return loadingLegacyCatalog ??= catalogForImplementation(() => LEGACY_IMPLEMENTATION_DIGEST).then(catalog => (legacyCatalog = catalog)).catch(error => {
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
