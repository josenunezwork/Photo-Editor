import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CAPABILITY_RUNTIME_SOURCE_FILES } from './capability/capabilityRuntimeManifest';
import { LOCAL_METHOD_IMPLEMENTATION_FILES } from './methodLocalCatalog';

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
const MATTE_MODULE = /^src\/lib\/(marketplace|selection|segmentation|pixelOps)\/|^src\/model\/Selection|^src\/tools\/select\/|creativePartner\/regions\/|generalImage\/(methodLocal(Subject|Sam|SmoothBackdrop|Framing)|logoPlacement|methodSamProtocol|methodBrandMarks)\.ts$/;
// Reached but not deciding pixels, mattes or holds (ADR 0201). The catalog itself carries the digest.
const NOT_COVERED = new Set(['src/lib/automation/generalImage/methodLocalCatalog.ts']);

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
  [gi('types')]: 'engine hub; framing reads GENERAL_IMAGE_LIMITS.maxPixels only for preview sizing',
  [gi('layerProgramContract')]: 'wire parsing; roleProgram uses parseNormRect for template queries, the Method atlas is built from admitted masks',
  [gi('layerProgramCopy')]: 'copy',
  [gi('sources/types')]: 'error class and source labels',
  [gi('sources/workerRefusalReasons')]: 'worker refusal classification; Method sources are local assets',
  [gi('sources/bevelRimCleanup')]: 'mark-removal targets only; Method patches carry no removal intent',
  [gi('structuralLineProtection')]: 'removal sources and mark targets only',
  [gi('framingRaster')]: 'reframe rendering; replaced by the Method executeReframe callback',
  [gi('selectiveCrop')]: 'crop reframe only; the Method frame is kind frame',
  [gi('perspectiveStraighten')]: 'perspective reframe only',
  [gi('perspectiveStraightenRequest')]: 'perspective reframe only',
  [gi('upscale')]: 'upscale reframe only',
  [gi('upscaleRaster')]: 'upscale reframe only',
  [gi('wholePhotoScale')]: 'photo resize reframe only',
  [gi('sceneModelAnalysis')]: 'straighten reframe only',
  [gi('operationPlanRunner')]: 'retained operation frames only; the Method passes no retainedReframe',
  [gi('layerProgramAdjustments')]: 'adjust layers only; the Method program has asset patches only',
  [gi('recolorLayer')]: 'recolor sources only',
  [gi('referenceLookMatch')]: 'match-reference-look op only',
  [gi('nativeMaskReplay')]: 'adjust-layer mask snapping only',
  [gi('measuredVerification')]: 'preview-target grouped mark checks; the Method renders native-keep',
  [gi('nativeRoiExecution')]: 'needs nativeSource or readNativeRoi; the Method passes neither',
};

describe('saved-Look digest coverage', () => {
  it('lists every file in the import closure of the Method matte and hold decision', () => {
    const pinned = new Set(readdirSync(join(root, 'scripts/methodLocalDigest/entries/pinned'))
      .map(name => name.replace(/\.json$/, '').replaceAll('__', '/')));
    const listed = new Set<string>(LOCAL_METHOD_IMPLEMENTATION_FILES);
    const reached = matteHoldClosure();
    expect(reached.size).toBeGreaterThan(20);
    const missing = [...reached].filter(file => !listed.has(file) && !pinned.has(file) && !NOT_COVERED.has(file));
    expect(missing).toEqual([]);
  });

  it('lists the hold decisions the Method runner and catalogue runner call outside the matte modules', () => {
    for (const file of [
      'src/lib/automation/generalImage/catalogueSetSummary.ts',
      'src/lib/automation/generalImage/methodEscalation.ts',
      'scripts/catalogue/lifestyleSource.ts',
    ]) expect(LOCAL_METHOD_IMPLEMENTATION_FILES).toContain(file);
  });

  it('lists every file that decides pixels, mattes or holds on the saved-Look role-program route', () => {
    const pinned = new Set(readdirSync(join(root, 'scripts/methodLocalDigest/entries/pinned'))
      .map(name => name.replace(/\.json$/, '').replaceAll('__', '/')));
    const listed = new Set<string>(LOCAL_METHOD_IMPLEMENTATION_FILES);
    const runtime = new Set<string>(CAPABILITY_RUNTIME_SOURCE_FILES);
    const route = closure(ROUTE_SEEDS, ROUTE_MODULE);
    expect(route.has(gi('layerProgramRunner'))).toBe(true);
    expect(route.has(gi('capability/capabilityBrowserSandbox'))).toBe(true);
    const missing = [...route].filter(file => !listed.has(file) && !pinned.has(file) && !runtime.has(file)
      && !NOT_COVERED.has(file) && !Object.hasOwn(OFF_ROUTE, file));
    expect(missing).toEqual([]);
    // An exclusion that is listed or no longer reached is stale.
    expect(Object.keys(OFF_ROUTE).filter(file => listed.has(file) || !route.has(file))).toEqual([]);
    expect(runtime.has('scripts/catalogue/capabilityNodeSandbox.ts')).toBe(true);
  });
});
