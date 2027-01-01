import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CAPABILITY_RUNTIME_SOURCE_FILES } from './capability/capabilityRuntimeManifest';
import { CATALOG_DIGESTS, CODE_PARTS, codePartOf } from '@/../scripts/methodLocalDigest/codeParts';
import { LOCAL_METHOD_IMPLEMENTATION_FILES } from './methodLocalCatalog';
import { buildCataloguePartAtlas } from './catalogueLayerRunner';
import * as criticCoverageKernel from './criticCoverageKernel';
import { GENERAL_IMAGE_LIMITS as LISTED_LIMITS } from './generalImageLimits';
import * as measuredVerification from './measuredVerification';
import * as measuredVerificationGeometry from './measuredVerificationGeometry';
import { GENERAL_IMAGE_STRAIGHTEN_MAX_DEGREES, GENERAL_IMAGE_STUDIO_SHADOW_DEFAULTS } from './operationRegistry';
import { GENERAL_IMAGE_LIMITS } from './types';

// The saved-Look digest must cover every file that decides a Method matte or hold. Walk the value imports (type-only imports
// never decide pixels) from the matte/hold entry points, recursing only through matte/hold modules so generic hubs
// (types.ts, pixels.ts) do not pull in the whole engine, and require each reached file to be listed or pinned.
const root = process.cwd();
const SEEDS = [
  'src/lib/automation/generalImage/methodLocalSubject.ts',
  'src/lib/automation/generalImage/methodLocalSam.ts',
  'src/lib/automation/generalImage/methodLocalSmoothBackdrop.ts',
  'src/lib/marketplace/smoothBackdropCutout.ts',
  'src/lib/marketplace/plainBackgroundCutout.ts',
] as const;
const MATTE_MODULE = /^src\/lib\/(marketplace|selection|segmentation|pixelOps)\/|^src\/model\/Selection|^src\/tools\/select\/|creativePartner\/regions\/|generalImage\/(methodLocal(Subject|SourceAlpha|LeakedBackdrop|Sam|SmoothBackdrop|Framing)|logoPlacement|methodSamProtocol|methodBrandMarks)\.ts$/;
// Reached but not deciding pixels, mattes or holds (ADR 0201). The catalog itself carries the digest.
const NOT_COVERED = new Set([
  'src/lib/automation/generalImage/methodLocalCatalog.ts',
  'src/lib/automation/generalImage/methodLocalCompatibility.ts', // decides whether a stored proof still binds, not what it renders
  'src/lib/automation/generalImage/methodEscalation.ts', // lists photos after their holds are decided
  'src/lib/automation/agent/creativePartner/setFramingCopy.ts', // copy
  'src/lib/shell/copyFormat.ts', // copy
]);

function resolveImport(from: string, spec: string): string | null {
  const base = spec.startsWith('@/') ? join('src', spec.slice(2)) : spec.startsWith('.') ? join(dirname(from), spec) : null;
  if (!base) return null;
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts')]) {
    const path = join(root, candidate);
    if (existsSync(path) && statSync(path).isFile()) return normalize(candidate);
  }
  return null;
}

function valueImports(file: string): string[] {
  const text = readFileSync(join(root, file), 'utf8');
  const found: string[] = [];
  for (const m of text.matchAll(/(?:^|\n)\s*(?:import|export)\s+(type\s+)?([^'";]*?)\s*from\s+['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)(?!\s*\.(?!then\b))/g)) {
    const names = m[2]?.trim() ?? '';
    const braced = /^\{[^}]*\}$/.test(names) ? names.slice(1, -1).split(',').map(s => s.trim()).filter(Boolean) : [];
    if (m[1] || (braced.length && braced.every(n => n.startsWith('type ')))) continue;
    const resolved = resolveImport(file, (m[3] ?? m[4])!);
    if (resolved) found.push(resolved);
  }
  return found;
}

function closure(seeds: readonly string[], recurse: RegExp): Set<string> {
  const seen = new Set<string>();
  const queue: string[] = [...seeds];
  while (queue.length) {
    const file = queue.shift()!;
    if (seen.has(file)) continue;
    seen.add(file);
    if (seeds.includes(file) || recurse.test(file)) queue.push(...valueImports(file));
  }
  return seen;
}
const matteHoldClosure = () => closure(SEEDS, MATTE_MODULE);

// A saved Look with a role program renders through methodLocalRunner.renderLocalMethodProgram: the role template is
// compiled with only asset patches (method-clean, method-logo), the frame is rendered by the runner's executeReframe
// callback, the target is native-keep and no native ROI reader is passed. Recurse through the modules that decide those
// pixels, mattes and holds; capability sandboxes are bound per binding by CAPABILITY_RUNTIME_DIGEST instead.
const ROUTE_SEEDS = [
  'src/lib/automation/generalImage/methodLocalRunner.ts',
  'src/lib/automation/generalImage/methodCapabilitySessions.ts',
] as const;
const ROUTE_MODULE = /generalImage\/(layerProgramRunner|roleProgram|roleProgramTypes|methodTypes|matteExpr|groundingConfirmation|overlayBridgeClosure|structuralRemovalFill|framing|matteWriteScope|markCollarRepair|matteEdge|screenedPoissonBlend|seamContourColour|photoPhysicsProfile)\.ts$/;
const gi = (name: string) => `src/lib/automation/generalImage/${name}.ts`;
// Reached on the role-program route but never run there, or not deciding pixels (ADR 0201). Each names why.
const OFF_ROUTE: Readonly<Record<string, string>> = {
  [gi('types')]: 'engine hub; GENERAL_IMAGE_LIMITS (frame admission in the listed pixels.ts and framing.ts) lives in the listed generalImageLimits.ts',
  [gi('layerProgramContract')]: 'wire parsing; roleProgram uses parseNormRect for template queries, the Method atlas is built from admitted masks',
  [gi('layerProgramCopy')]: 'copy',
  [gi('selectiveCrop')]: 'crop reframe only; the Method frame is kind frame',
  [gi('perspectiveStraighten')]: 'perspective reframe only',
  [gi('perspectiveStraightenRequest')]: 'perspective reframe only',
  [gi('upscale')]: 'upscale reframe only',
  [gi('upscaleRaster')]: 'upscale reframe only',
  [gi('operationPlanRunner')]: 'retained operation frames only; the Method passes no retainedReframe',
  [gi('referenceLookMatch')]: 'match-reference-look op only',
  [gi('measuredVerification')]: 'preview-target grouped mark checks; the Method renders native-keep',
};

// The catalogue saved-Look runner (npm run method). Recurse through its own modules; catalogueLayerRunner's closure is
// walked by the next case. Capability sandboxes are bound by CAPABILITY_RUNTIME_DIGEST.
const CATALOGUE_SEEDS = ['scripts/catalogue/methodRun.ts'] as const;
const CATALOGUE_MODULE = /^scripts\/catalogue\/(methodWorker|methodBrandMarkFile|roleProgramCatalogue|localMethod|methodSubjectAdmission|methodRecurringCaptions|lifestyleSource)\.ts$|generalImage\/methodOutputs\.ts$/;
// Reached from methodRun.ts but not deciding pixels, mattes or holds (ADR 0201). Each names why.
const CATALOGUE_OFF_ROUTE: Readonly<Record<string, string>> = {
  'src/lib/automation/generalImage/methodRunAnswers.ts': 'names the answers of a run, says which of them it takes and drops the ones not given; what an answer does to a photo is in the listed methodSmallPhoto.ts',
  'scripts/catalogue/methodSubjectAdmission.ts': 'compares what run.json bound with this run',
  'src/lib/automation/project/jobs/projectMethodStorage.ts': 'the size limit of an imported mark set',
  'scripts/catalogue/methodBatch.ts': 'worker scheduling',
  'scripts/catalogue/methodFileIO.ts': 'bounded file reads',
  'scripts/methodLocalDigest/runCode.ts': 'names the code identity itself',
  'src/lib/platform/archiveLimits.ts': 'bounds the read-back of an already verified output when a completed run is delivered',
  'scripts/catalogue/batchJournal.ts': 'held-out path guard (refuseHeldOutPath) on input and output paths; no output pixel, matte or hold depends on it',
  'scripts/catalogue/nameOnDisk.ts': 'refuses a run in which two results would be one file; no output pixel, matte or hold depends on it',
  'scripts/catalogue/publishNewFile.ts': 'gives a finished output its name and never replaces a file; the bytes are the listed pngWriter\'s',
  'scripts/batchBuild/built.ts': 'which program starts a worker: the source, or vite-node\'s own output for exactly the checked-out commit; the photo is still computed by the listed methodWorker.ts',
  'scripts/catalogue/batchSupervisor.ts': 'worker death handling: retry, stop and process cleanup; a photo is only ever computed by the listed methodWorker.ts',
  'scripts/catalogue/methodVerdict.ts': 'words for people, from a row whose hold is already decided',
  'scripts/catalogue/standSmaller.ts': 'words and lists for people, from a row whose state is already decided',
  'scripts/catalogue/catalogueFolderInput.ts': 'which folder entries are inputs',
  'scripts/catalogue/report.ts': 'exception report grouping and text after holds are decided',
  'scripts/catalogue/proofSheet.ts': 'contact sheet for people, not a product output',
  'scripts/catalogue/storage.ts': 'output path containment',
  'scripts/catalogue/samWorkerPlan.ts': 'how many workers and shared SAM 3.1 children a run starts; no output pixel, matte or hold depends on it',
  'scripts/catalogue/releasePersonCheck.ts': "a release's look for people in originals after Method's run has ended; no photo of a saved Look asks for it",
  'scripts/engine-eval/imageIo.ts': 'encodePngBytes only wraps the listed pngWriter',
  'scripts/generalImageWorker/engineSettings.ts': 'launcher settings; the SAM identity is bound by the listed localSamIdentity and sam31Protocol',
  'src/model/Document.ts': 'editable .gimpshop container; result.png pixels come from the listed pngWriter',
  'src/model/Layer.ts': 'editable .gimpshop container; result.png pixels come from the listed pngWriter',
  'src/lib/project/gimpshop.ts': 'editable .gimpshop container; result.png pixels come from the listed pngWriter',
  'src/lib/project/projectFileKinds.ts': 'names the ending of the editable file; no output pixel, matte or hold depends on it',
};

// The catalogue role-program renderer behind a saved Look (catalogueLayerRunner). Unlike the Method browser route, a catalogue
// template may carry adjust layers, fill/inpaint/op/asset patches and frame/straighten/upscale reframes, and the runner passes
// no executeReframe, so recurse through the source registry, the layer renderer, its reframe and adjustment code and the Tier-0
// scene model that grounds product, backdrop, shadow and corner-mark mattes. measuredVerificationGeometry is seeded because
// the runner reads normRectToPixelRect through measuredVerification's re-export.
const RUNNER_SEEDS = [gi('catalogueLayerRunner'), gi('measuredVerificationGeometry')] as const;
const RUNNER_MODULE = new RegExp('generalImage/(catalogueLayerRunner|layerProgramRunner|layerProgramAdjustments|sources/(runSource|types'
  + '|layerSourceComposite|fillSource|assetSource|inpaintSource|opSource|railExtrusion|seamContinuation|silhouetteFacetPartition'
  + '|bevelRimCleanup|workerRefusalReasons)|sceneModelBuilder|sceneModelAnalysis|localFrameSubject|localFrameRunner|operationRaster'
  + '|operationDeviceSkill|criticCoverageKernel|measuredVerificationGeometry|compressionRepair|glareRepair|harmonizeAppearance'
  + '|assetPlacement|operationRemoval|cylinderSurface|detailTransfer|pixelLock|wholePhotoScale|areaEdit|nativeMaskReplay'
  + '|nativeRoiExecution|studioShadowRaster|recolorLayer|recolorMaterial|recolorPhysics|targetColorResolver|recolorNamedSwatches'
  + '|framingRaster|structuralLineProtection)\\.ts$|^src/lib/selection/(subjectBackgroundColours|areaMaskFeather)\\.ts$'
  + '|^src/tools/autoStraighten\\.ts$|^src/engine/ops/(curveMath|studioLightField)\\.ts$');
const sceneTier1 = 'Tier-1 grounding or scene summary; buildTier0SceneModel and the part-mask reads the catalogue makes never call it';
const paidOnly = 'paid path; it needs ctx.runGenerative, which the catalogue source context never sets';
// Reached from catalogueLayerRunner but not deciding pixels, mattes or holds on a saved Look's route (ADR 0201). Each names why.
const RUNNER_OFF_ROUTE: Readonly<Record<string, string>> = {
  [gi('types')]: 'engine hub; GENERAL_IMAGE_LIMITS lives in the listed generalImageLimits.ts and GENERAL_IMAGE_CRITIC_OVERVIEW_EDGE sizes the critic overview only',
  [gi('measuredVerification')]: 'deriveChecks result is discarded; sampleResolvedMatteBuffer and normRectToPixelRect are re-exports of listed modules; the catalogue atlas has no grounded mark targets (all asserted below)',
  [gi('logoPlacementCopy')]: 'copy',
  [gi('layerProgramCopy')]: 'copy',
  [gi('pixelLockCopy')]: 'copy',
  [gi('collateralFacts')]: 'rankCrops only; no catalogue caller invokes the ports rankCrops',
  [gi('selectiveCrop')]: 'crop reframe only; role programs compile frame, straighten and upscale reframes',
  [gi('selectiveCropBackdrop')]: 'renderSelectiveCrop only (crop reframe)',
  [gi('perspectiveStraighten')]: 'perspective reframe only; role programs compile frame, straighten and upscale reframes',
  [gi('perspectiveStraightenRequest')]: 'perspective reframe only',
  [gi('upscale')]: 'upscale copy strings only on this route',
  [gi('upscaleRaster')]: 'model-backed upscale needs input.upscaleReframe, which the catalogue renderer never passes',
  [gi('operationPlanRunner')]: 'retained operation frames only; the catalogue renderer passes no retainedReframe',
  [gi('referenceLookMatch')]: 'match-reference-look only; role-program parsing drops it and the catalogue passes no tone reference',
  [gi('sources/generativeSource')]: 'runCatalogueSource refuses generative sources before the registry runs',
  [gi('sources/paidPatchCompetition')]: 'measuredRemovalNeedsPaidPatch only sets diagnostic counters; the catalogue context sets no onDiagnostics or runGenerative and disallows clean-plate escalation',
  [gi('sources/generatedDraftSelection')]: paidOnly,
  [gi('sources/graphicPrintSource')]: paidOnly,
  [gi('paidPatchPrompt')]: paidOnly,
  [gi('localFrameRequest')]: 'goal-text parsing for prepareLocalPhotoFrame; the replace-background Source builds its frame request from params',
  [gi('base64Shape')]: 'base64 alphabet for wire-string byte counts; the catalogue renders rasters',
  [gi('operationRegistry')]: 'planner registry; the two constants the route reads (straighten clamp, studio-shadow defaults) are pinned below',
  [gi('nativeMarkGrounding')]: 'native-ROI part masks only; Tier-0 parts carry no nativeRoi',
  [gi('objectShadowGrounding')]: sceneTier1,
  [gi('localRemovalShadow')]: 'getLocalRemovalExtra only, which Ask reads in layerProgramFlow; no file on a saved Look route calls it (asserted below)',
  [gi('markResidue')]: sceneTier1,
  [gi('scatteredSpecks')]: sceneTier1,
  [gi('colorRegionQuery')]: sceneTier1,
  [gi('markSegmentGrounding')]: sceneTier1,
  [gi('neutralOverlayGrounding')]: sceneTier1,
  [gi('overlayStrokeFootprint')]: sceneTier1,
  [gi('overlayInkCoverage')]: sceneTier1,
  [gi('sceneModelProtocol')]: sceneTier1,
  [gi('deliveryGateTypes')]: sceneTier1,
};

describe('saved-Look digest coverage', () => {
  it('lists every file in the import closure of the Method matte and hold decision', () => {
    const listed = new Set<string>(LOCAL_METHOD_IMPLEMENTATION_FILES);
    const reached = matteHoldClosure();
    expect(reached.size).toBeGreaterThan(20);
    const missing = [...reached].filter(file => !listed.has(file) && !NOT_COVERED.has(file));
    expect(missing).toEqual([]);
  });

  it('puts code in a part that not every Look depends on only when no Look step reaches it otherwise', () => {
    // A file wrongly taken out of `look` would let a Look outlive a change to code it runs.
    const listed = new Set<string>(LOCAL_METHOD_IMPLEMENTATION_FILES);
    expect(Object.values(CODE_PARTS).flat().filter(file => !listed.has(file))).toEqual([]);
    // Each named import is only reached by something no ordinary run of a Look has.
    const elsewhere: Readonly<Record<string, readonly string[]>> = {
      // With a reference tone.
      [gi('methodLocalRunner')]: [gi('methodLocalOperations'), 'src/lib/automation/agent/creativePartner/treatmentMapping.ts'],
      // With --layer-program, which says its results are not covered by the Look's samples.
      'scripts/catalogue/methodRun.ts': ['scripts/catalogue/roleProgramCatalogue.ts', gi('catalogueLayerRunner')],
      // For a fill, repair, recolour or adjust layer. A compiled Look has only asset patches, drawn by its own runner.
      [gi('sources/layerSourceComposite')]: [gi('studioShadowRaster'), gi('sources/fillSource'), gi('sources/inpaintSource'),
        gi('sources/railExtrusion'), gi('sources/seamContinuation'), gi('glareRepair')],
      [gi('paidMarkFootprint')]: [gi('criticCoverageKernel')],
      [gi('recolorLayer')]: [gi('recolorMaterial'), gi('recolorPhysics'), gi('targetColorResolver')],
      // An asset patch reaches only its check for a whole-photo operation, which it is not.
      [gi('sources/opSource')]: [gi('methodLocalOperations'), gi('operationDeviceSkill'), gi('operationRaster'), gi('compressionRepair'), gi('glareRepair'),
        gi('harmonizeAppearance'), gi('localFrameRunner'), gi('sources/fillSource'), 'src/lib/selection/subjectBackgroundColours.ts'],
      [gi('layerProgramAdjustments')]: ['src/engine/ops/registry.ts', 'src/engine/ops/areaLevels.ts', 'src/engine/ops/areaLightness.ts', 'src/engine/ops/edgeSafeDetail.ts', 'src/engine/ops/curveMath.ts', 'src/engine/ops/studioLightField.ts', 'src/engine/ops/gaussianPyramid.ts'],
      // For measuring a scene, which a Look's own masks replace.
      [gi('sceneModelAnalysis')]: ['src/tools/autoStraighten.ts', gi('recolorMaterial')],
    };
    const lookParts: readonly string[] = CATALOG_DIGESTS.LOCAL_METHOD_LOOK_DIGEST;
    const stray = [...listed].flatMap(file => lookParts.includes(codePartOf(file)) ? valueImports(file)
      .filter(imported => listed.has(imported) && !lookParts.includes(codePartOf(imported)) && !elsewhere[file]?.includes(imported))
      .map(imported => `${file} -> ${imported}`) : []);
    expect(stray).toEqual([]);
  });

  it('lists the hold decisions the Method runner and catalogue runner call outside the matte modules', () => {
    for (const file of [
      'src/lib/automation/generalImage/catalogueSetSummary.ts',
      'scripts/catalogue/lifestyleSource.ts',
    ]) expect(LOCAL_METHOD_IMPLEMENTATION_FILES).toContain(file);
  });

  it('lists every file that decides pixels, mattes or holds on the saved-Look role-program route', () => {
    const listed = new Set<string>(LOCAL_METHOD_IMPLEMENTATION_FILES);
    const runtime = new Set<string>(CAPABILITY_RUNTIME_SOURCE_FILES);
    const route = closure(ROUTE_SEEDS, ROUTE_MODULE);
    expect(route.has(gi('layerProgramRunner'))).toBe(true);
    expect(route.has(gi('capability/capabilityBrowserSandbox'))).toBe(true);
    const missing = [...route].filter(file => !listed.has(file) && !runtime.has(file)
      && !NOT_COVERED.has(file) && !Object.hasOwn(OFF_ROUTE, file));
    expect(missing).toEqual([]);
    // An exclusion that is listed or no longer reached is stale.
    expect(Object.keys(OFF_ROUTE).filter(file => listed.has(file) || !route.has(file))).toEqual([]);
    expect(runtime.has('scripts/catalogue/capabilityNodeSandbox.ts')).toBe(true);
  });

  it('lists every file that decides pixels, mattes or holds on the catalogue saved-Look runner', () => {
    const listed = new Set<string>(LOCAL_METHOD_IMPLEMENTATION_FILES);
    const runtime = new Set<string>(CAPABILITY_RUNTIME_SOURCE_FILES);
    const route = closure(CATALOGUE_SEEDS, CATALOGUE_MODULE);
    expect(route.has('scripts/catalogue/methodWorker.ts')).toBe(true);
    expect(route.has(gi('methodOutputs'))).toBe(true);
    const missing = [...route].filter(file => !listed.has(file) && !runtime.has(file)
      && !NOT_COVERED.has(file) && !Object.hasOwn(CATALOGUE_OFF_ROUTE, file));
    expect(missing).toEqual([]);
    expect(Object.keys(CATALOGUE_OFF_ROUTE).filter(file => listed.has(file) || !route.has(file))).toEqual([]);
  });

  it('binds every value import of the capability runtime by the runtime manifest or the saved-Look list', () => {
    // capabilityProtocol admits an empty-self-test definition through capabilityProof's predicate. capabilityProof computes
    // the runtime digest (the manifest's self-hash boundary, scripts/source-closure.test.ts), so it is bound here instead.
    const listed = new Set<string>(LOCAL_METHOD_IMPLEMENTATION_FILES);
    const runtime = new Set<string>(CAPABILITY_RUNTIME_SOURCE_FILES);
    const imports = CAPABILITY_RUNTIME_SOURCE_FILES.flatMap(file => valueImports(file));
    expect(imports).toContain(gi('capability/capabilityProof'));
    expect(imports.filter(file => !runtime.has(file) && !listed.has(file))).toEqual([]);
  });

  it('lists every file that decides pixels, mattes or holds behind the catalogue role-program renderer', () => {
    const listed = new Set<string>(LOCAL_METHOD_IMPLEMENTATION_FILES);
    const runtime = new Set<string>(CAPABILITY_RUNTIME_SOURCE_FILES);
    const route = closure(RUNNER_SEEDS, RUNNER_MODULE);
    for (const file of [gi('sources/opSource'), gi('sources/assetSource'), gi('sceneModelBuilder'), gi('layerProgramAdjustments')]) {
      expect(route.has(file)).toBe(true);
    }
    const missing = [...route].filter(file => !listed.has(file) && !runtime.has(file)
      && !NOT_COVERED.has(file) && !Object.hasOwn(RUNNER_OFF_ROUTE, file));
    expect(missing).toEqual([]);
    expect(Object.keys(RUNNER_OFF_ROUTE).filter(file => listed.has(file) || !route.has(file))).toEqual([]);
  });

  it('keeps the catalogue runner exclusions true', () => {
    // measuredVerification passes listed implementations through unchanged.
    expect(measuredVerification.sampleResolvedMatteBuffer).toBe(criticCoverageKernel.sampleResolvedMatteBuffer);
    expect(measuredVerification.normRectToPixelRect).toBe(measuredVerificationGeometry.normRectToPixelRect);
    // runRoleProgramPhoto derives checks for their side effects only and discards the result.
    const runner = readFileSync(join(root, gi('catalogueLayerRunner')), 'utf8');
    expect(runner.match(/deriveChecks\(/g)).toHaveLength(1);
    expect(runner).toMatch(/^\s*ports\.deriveChecks\(layer\);$/m);
    expect(runner).toMatch(/if \('generative' in source\) \{\s*throw new Error\('Device-local catalogue runner refuses generative sources\.'\);/);
    expect(runner).not.toMatch(/runGenerative|onDiagnostics|upscaleReframe|retainedReframe|readToneReference|executeReframe/);
    expect(runner).toMatch(/allowCleanPlateEscalation: false/);
    // The catalogue atlas exposes no grounded mark targets and keeps one grid, so grouped mark coverage and native-ROI rendering never run.
    const size = 8;
    const data = new Uint8Array(size * size * 4).fill(255);
    const atlas = buildCataloguePartAtlas({ width: size, height: size, data }, '0'.repeat(64));
    expect('getGroundedMarkTargets' in atlas).toBe(false);
    expect(atlas.workingSize).toEqual(atlas.nativeSize);
    // Only Ask's flow reads getLocalRemovalExtra, the one method that reaches localRemovalShadow. No file on any saved Look
    // route names it but the two that define it, no route reaches the flow, and the builder calls it from nowhere else.
    const flow = 'src/automationRuntime/generalImage/layerProgramFlow.ts';
    const routes = [matteHoldClosure(), closure(ROUTE_SEEDS, ROUTE_MODULE), closure(CATALOGUE_SEEDS, CATALOGUE_MODULE), closure(RUNNER_SEEDS, RUNNER_MODULE)];
    const reached = new Set([...routes.flatMap(route => [...route]), ...LOCAL_METHOD_IMPLEMENTATION_FILES, 'scripts/catalogue/methodWorker.ts']);
    expect(reached.has(flow)).toBe(false);
    expect([...reached].filter(file => /getLocalRemovalExtra/.test(readFileSync(join(root, file), 'utf8'))).sort())
      .toEqual([gi('sceneModelBuilder'), gi('sceneModelTypes')]);
    // Any form of import counts, and any call: the builder defines the method and never calls it itself.
    expect([...reached].filter(file => /['"`][^'"`\n]*\/localRemovalShadow(?:\.\w+)?['"`]/.test(readFileSync(join(root, file), 'utf8'))))
      .toEqual([gi('sceneModelBuilder')]);
    const builder = readFileSync(join(root, gi('sceneModelBuilder')), 'utf8').replace(/^\s*(?:\/?\*|\/\/).*$/gm, '');
    expect(builder.match(/\w*LocalRemovalExtra\b|\bmeasureLocalRemovalShadow\(|\bspread\(/g)).toEqual([
      'getLocalRemovalExtra', 'measureLocalRemovalExtra', 'measureLocalRemovalExtra', 'spread(', 'measureLocalRemovalShadow(']);
    // Route constants read from the unlisted planner registry.
    expect(GENERAL_IMAGE_STRAIGHTEN_MAX_DEGREES).toBe(15);
    expect(GENERAL_IMAGE_STUDIO_SHADOW_DEFAULTS).toEqual({ light: 'top-front', strength: 0.5 });
  });

  it('reads the engine limits from the listed module through the types.ts hub', () => {
    // pixels.generalImageByteLength and framing.frameSize admit or refuse a frame by GENERAL_IMAGE_LIMITS.maxPixels.
    expect(LOCAL_METHOD_IMPLEMENTATION_FILES).toContain(gi('generalImageLimits'));
    expect(GENERAL_IMAGE_LIMITS).toBe(LISTED_LIMITS);
    expect(readFileSync(join(root, gi('types')), 'utf8')).not.toMatch(/GENERAL_IMAGE_LIMITS\s*=/);
  });
});
