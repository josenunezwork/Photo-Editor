// Which code each saved-Look fingerprint covers. A covered file is in exactly one part; one that no list below names is in
// `look`, the code every Look runs, so a newly covered file fails safe. Subject, framing, fill, shadow and mark code stay
// one part: a Look needs all of them to make an output and they import each other, so splitting them would change no answer.
import { createHash } from 'node:crypto';

export const CODE_PARTS = {
  /** Only a Look with the reference-tone step runs these: they turn its measured correction into adjustment nodes. */
  tone: [
    'src/engine/ops/presets.ts',
    'src/engine/ops/registry.ts',
    'src/lib/automation/agent/creativePartner/assignmentValidation.ts',
    'src/lib/automation/agent/creativePartner/colorTreatments.ts',
    'src/lib/automation/agent/creativePartner/treatmentMapping.ts',
    'src/lib/automation/core/modelOperationRanges.ts',
    'src/lib/automation/generalImage/methodLocalOperations.ts',
  ],
  /** The renderer core. The browser never runs it for a saved Look, but every command-line run of a Look draws with it. */
  program: [
    'src/lib/automation/generalImage/compositeProductProtection.ts',
    'src/lib/automation/generalImage/cpuAdjustmentOps.ts',
    'src/lib/automation/generalImage/frameExtensionMatte.ts',
    'src/lib/automation/generalImage/framing.ts',
    'src/lib/automation/generalImage/framingRaster.ts',
    'src/lib/automation/generalImage/groundCompositeFrame.ts',
    'src/lib/automation/generalImage/groundingConfirmation.ts',
    'src/lib/automation/generalImage/layerProgramAdjustments.ts',
    'src/lib/automation/generalImage/layerProgramRunner.ts',
    'src/lib/automation/generalImage/markCollarRepair.ts',
    'src/lib/automation/generalImage/matteEdge.ts',
    'src/lib/automation/generalImage/matteExpr.ts',
    'src/lib/automation/generalImage/matteWriteScope.ts',
    'src/lib/automation/generalImage/nativeMaskReplay.ts',
    'src/lib/automation/generalImage/nativeRoiExecution.ts',
    'src/lib/automation/generalImage/operationRemoval.ts',
    'src/lib/automation/generalImage/overlayBridgeClosure.ts',
    'src/lib/automation/generalImage/paidMarkFootprint.ts',
    'src/lib/automation/generalImage/photoPhysicsProfile.ts',
    'src/lib/automation/generalImage/recolorLayer.ts',
    'src/lib/automation/generalImage/removalRequest.ts',
    'src/lib/automation/generalImage/roleProgram.ts',
    'src/lib/automation/generalImage/roleProgramTypes.ts',
    'src/lib/automation/generalImage/sceneModelAnalysis.ts',
    'src/lib/automation/generalImage/screenedPoissonBlend.ts',
    'src/lib/automation/generalImage/seamContourColour.ts',
    'src/lib/automation/generalImage/sources/bevelRimCleanup.ts',
    'src/lib/automation/generalImage/sources/layerSourceComposite.ts',
    'src/lib/automation/generalImage/sources/opSource.ts',
    'src/lib/automation/generalImage/sources/types.ts',
    'src/lib/automation/generalImage/sources/workerRefusalReasons.ts',
    'src/lib/automation/generalImage/structuralLineProtection.ts',
    'src/lib/automation/generalImage/structuralRemovalFill.ts',
  ],
  /** Renderer code no ordinary run of a Look reaches: fills, repairs, recolours and scene parts. Role methods, recorded automations and `--layer-program` run it. */
  role: [
    'scripts/catalogue/projectRoleMethodFilesPeople.ts',
    'scripts/catalogue/roleProgramCatalogue.ts',
    'src/engine/ops/areaLevels.ts',
    'src/engine/ops/areaLightness.ts',
    'src/engine/ops/curveMath.ts',
    'src/engine/ops/edgeSafeDetail.ts',
    'src/engine/ops/gaussianPyramid.ts',
    'src/engine/ops/studioLightField.ts',
    'src/lib/automation/generalImage/assetPlacement.ts',
    'src/lib/automation/generalImage/catalogueLayerRunner.ts',
    'src/lib/automation/generalImage/compressionRepair.ts',
    'src/lib/automation/generalImage/criticCoverageKernel.ts',
    'src/lib/automation/generalImage/glareRepair.ts',
    'src/lib/automation/generalImage/harmonizeAppearance.ts',
    'src/lib/automation/generalImage/localFrameRunner.ts',
    'src/lib/automation/generalImage/localFrameSubject.ts',
    'src/lib/automation/generalImage/measuredVerificationGeometry.ts',
    'src/lib/automation/generalImage/operationDeviceSkill.ts',
    'src/lib/automation/generalImage/operationRaster.ts',
    'src/lib/automation/generalImage/overlayStrokeMatte.ts',
    'src/lib/automation/generalImage/projectMethodSynthesis.ts',
    'src/lib/automation/generalImage/projectRoleBatch.ts',
    'src/lib/automation/generalImage/recolorMaterial.ts',
    'src/lib/automation/generalImage/recolorNamedSwatches.ts',
    'src/lib/automation/generalImage/recolorPhysics.ts',
    'src/lib/automation/generalImage/sceneModelBuilder.ts',
    'src/lib/automation/generalImage/sources/assetSource.ts',
    'src/lib/automation/generalImage/sources/fillSource.ts',
    'src/lib/automation/generalImage/sources/inpaintSource.ts',
    'src/lib/automation/generalImage/sources/railExtrusion.ts',
    'src/lib/automation/generalImage/sources/runSource.ts',
    'src/lib/automation/generalImage/sources/seamContinuation.ts',
    'src/lib/automation/generalImage/sources/silhouetteFacetPartition.ts',
    'src/lib/automation/generalImage/studioShadowRaster.ts',
    'src/lib/automation/generalImage/targetColorResolver.ts',
    'src/lib/selection/subjectBackgroundColours.ts',
    'src/tools/autoStraighten.ts',
  ],
  /** The command-line host around the same steps: what it holds, learns, retries smaller and cleans up. */
  cli: [
    'scripts/catalogue/lifestyleSource.ts',
    'scripts/catalogue/localMethod.ts',
    'scripts/catalogue/methodBrandMarkFile.ts',
    'scripts/catalogue/methodRecurringCaptions.ts',
    'scripts/catalogue/methodRun.ts',
    'scripts/catalogue/methodWorker.ts',
    'scripts/catalogue/methodWorkerRecovery.ts',
    'scripts/catalogue/pngWasmEncoder.ts',
    'scripts/catalogue/sharedObjectModel.ts',
    'scripts/generalImageWorker/sam31Runner.ts',
    'scripts/generalImageWorker/samCleanup.ts',
    'scripts/marketplaceBatch/liteRtNode.ts',
    'scripts/marketplaceBatch/localObjectModel.ts',
    'src/lib/automation/generalImage/methodOutputs.ts',
  ],
  /** How the browser turns a photo file or a project snapshot into pixels. */
  'decode-browser': [
    'src/lib/automation/project/jobs/projectMethodSourceReader.ts',
    'src/lib/image/decode.worker.ts',
    'src/lib/image/decodeImageSurface.ts',
    'src/lib/image/decodeWorkerClient.ts',
    'src/lib/image/documentColorSettings.ts',
    'src/lib/image/encodedDimensions.ts',
    'src/lib/image/open.ts',
    'src/lib/image/srgbSource.ts',
    'src/lib/library/projectDocuments.ts',
  ],
  /** How the command line turns a JPEG, PNG or WebP file into pixels. */
  'decode-cli': [
    'scripts/gate/pythonRuntime.mjs',
    'scripts/marketplaceBatch/colourWasm.ts',
    'scripts/marketplaceBatch/decode.ts',
    'scripts/marketplaceBatch/iccConvert.ts',
    'scripts/marketplaceBatch/jpegDecodeRgba.ts',
    'scripts/marketplaceBatch/jpegTurboNative.ts',
    'scripts/marketplaceBatch/jpegWasmDecode.ts',
    'scripts/marketplaceBatch/sourceGuard.ts',
  ],
  /** Colour-profile and header reading shared by every photo format. */
  'decode-colour': [
    'src/lib/export/metadata.ts',
    'src/lib/export/srgbProfile.ts',
    'src/lib/image/colorProfile.ts',
    'src/lib/image/fastHeaderProbe.ts',
    'src/lib/image/jpegXmpOrientation.ts',
    'src/lib/image/nclxColorProfile.ts',
    'src/lib/image/openableImageFile.ts',
    'src/lib/library/captureMetadata.ts',
  ],
  'decode-tiff': [
    'src/lib/image/tiffDecoder.ts',
    'src/lib/image/tiffIcc.ts',
  ],
  'decode-heic': [
    'src/lib/image/foreignImageDecode.ts',
    'src/lib/image/heicPictureData.ts',
    'src/lib/image/iccTransformWasm.ts',
    'src/lib/image/isobmffColorProfile.ts',
    'src/lib/image/libheifWasm.ts',
    'src/lib/image/readSrgbExportBitmapPixels.ts',
  ],
  /** RAW reading, with the container sniffing HEIC shares. */
  'decode-raw': [
    'scripts/catalogue/rawSource.ts',
    'src/lib/image/foreignImageFormat.ts',
    'src/lib/image/rawImageDecode.ts',
  ],
} as const satisfies Record<string, readonly string[]>;

export type CodePart = 'look' | keyof typeof CODE_PARTS;
export const CODE_PART_NAMES: readonly CodePart[] = ['look', ...Object.keys(CODE_PARTS) as (keyof typeof CODE_PARTS)[]];

const partByFile = new Map<string, CodePart>(Object.entries(CODE_PARTS).flatMap(([part, files]) => files.map(file => [file, part as CodePart] as const)));
export const codePartOf = (file: string): CodePart => partByFile.get(file) ?? 'look';

/**
 * What a saved Look binds. One stored Look runs in the browser and on the command line and carries no record of where it was
 * proven, so it binds the code of both, and how each reads every photo format.
 */
const LOOK_PARTS = ['look', 'program', 'cli', 'decode-browser', 'decode-cli', 'decode-colour', 'decode-tiff', 'decode-heic', 'decode-raw'] as const;

/** What each digest constant in methodLocalCatalog.ts covers. */
export const CATALOG_DIGESTS = {
  /** Every helper and check of a Look without a reference tone. */
  LOCAL_METHOD_LOOK_DIGEST: LOOK_PARTS,
  /** The reference-tone helper and the tone-clipping check. */
  LOCAL_METHOD_TONE_DIGEST: [...LOOK_PARTS, 'tone'],
  /** Prepared photos and results. */
  LOCAL_METHOD_IMPLEMENTATION_DIGEST: [...LOOK_PARTS, 'tone'],
} as const satisfies Record<string, readonly CodePart[]>;

export type PartFingerprints = Readonly<Record<string, string>>;
/** The single digest that covered every part before the split, and the fingerprints of the parts on that same tree. */
export interface FingerprintBaseline { readonly digest: string; readonly parts: PartFingerprints }

/**
 * The digest of some parts. While all of them are what they were at the split it is the old single digest, so everything
 * stored under that digest stays valid unchanged; it returns to that digest when the bytes do.
 */
export function codeDigest(manifest: { readonly baseline: FingerprintBaseline; readonly parts: PartFingerprints }, names: readonly CodePart[]): string {
  if (names.every(name => manifest.parts[name] === manifest.baseline.parts[name])) return manifest.baseline.digest;
  return createHash('sha256').update(JSON.stringify(['local-method-code-v2', ...[...names].sort().map(name => [name, manifest.parts[name]])])).digest('hex');
}
