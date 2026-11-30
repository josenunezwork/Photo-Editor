/** Bind the scene builder, repair ladder and native publication to the independent pixel audit. */
import { createSceneModelQueryResolver, runLayerProgramFlow } from '@/automationRuntime/generalImage/layerProgramFlow';
import { buildLayerProgramOperationRaster, renderLayerProgramPublication } from '@/lib/automation/generalImage/layerProgramKeep';
import type { Doubt, LayerProgram, MatteExpr, PixelRect, Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { buildTier0SceneModel, createScenePartMaskHandle, pixelBoxToNormalizedBox } from '@/lib/automation/generalImage/sceneModel';
import { analyzePartSurface, buildScenePartBounds } from '@/lib/automation/generalImage/sceneModelAnalysis';
import type { SceneModel, ScenePartKind } from '@/lib/automation/generalImage/sceneModelTypes';
import { contains, fixtureFor, grey, leftDoubt, rect, type MatrixRecipe } from './neighbourAttackCases';
import { type Grid, type NeighbourOutput } from './neighbourAttackHarness';

export function maskFor(size: Pick<Raster, 'width' | 'height'>, boxes: readonly PixelRect[]) {
  return Uint8Array.from({ length: size.width * size.height }, (_, i) =>
    boxes.some(box => contains(box, i % size.width, Math.floor(i / size.width))) ? 255 : 0);
}

export function registerPart(
  scene: SceneModel, name: string, kind: ScenePartKind, area: PixelRect, footprint: readonly PixelRect[] = [area],
) {
  const working = scene.geometry.working, native = scene.geometry.native;
  const alpha = maskFor(working, footprint);
  if (!alpha.some(Boolean)) throw new Error(`Cannot register fixture part ${name} on an empty mask.`);
  scene.registerPart({
    name, kind, label: name, tier: 1, provenance: 'derived', confidence: 1, scoreKind: 'classical',
    surface: analyzePartSurface(scene.source, alpha, area),
    markCore: kind === 'mark' ? alpha : undefined,
    bounds: buildScenePartBounds(area, working, native),
    coverage: alpha.reduce((sum, byte) => sum + Number(byte > 0), 0) / alpha.length,
    mask: createScenePartMaskHandle({ workingAlpha: alpha, working, native }),
  });
}

function scopedWhere(scene: SceneModel, scope: MatrixRecipe['scope']): MatteExpr {
  const mark = { part: 'mark' };
  const excluded = { part: 'excluded' };
  const allowed = { part: 'allowed' };
  switch (scope) {
    case 'plain':
    case 'permission':
    case 'near': return mark;
    case 'minus': return { minus: [mark, excluded] };
    case 'intersect': return { intersect: [mark, allowed] };
    case 'pick': return { intersect: [mark, { pick: scene.getPickForPart('allowed')! }] };
    case 'not': return { intersect: [mark, { not: excluded }] };
  }
}

export async function runNeighbourRepair(recipe: MatrixRecipe, grid: Grid): Promise<NeighbourOutput> {
  const fixture = fixtureFor(recipe);
  const preview = fixture.frame('preview');
  const output = grid === 'preview' ? preview : fixture.frame(grid);
  const working = preview.before, native = output.before;
  const workingSize = { width: working.width, height: working.height };
  const nativeSize = { width: native.width, height: native.height };
  const pixels = encodeGeneralImagePixels(working.width, working.height, working.data);
  const scene = pixels && buildTier0SceneModel({ pixels, nativeSize, documentRevision: recipe.id,
    ...(recipe.scope === 'near' ? { tools: {
      segmentBox: async () => [{ ...workingSize, alpha: maskFor(workingSize, [recipe.hull]), score: 0.94,
        scoreKind: 'predicted-iou' as const }],
    } } : {}),
  });
  if (!scene) throw new Error(`Could not build fixture scene for ${recipe.id}.`);
  const near = pixelBoxToNormalizedBox(rect(12, 34, 28, 32), workingSize);
  if (recipe.scope === 'near') {
    const grounded = await scene.groundPartQuery('mark', { kind: 'find', noun: 'red sticker', count: 'one', near });
    if (grounded.status !== 'resolved') return { after: null, route: `grounding:${grounded.status}` };
  } else {
    registerPart(scene, 'mark', 'mark', recipe.hull);
  }
  const part = recipe.geometry.protected[0];
  if (recipe.geometry.kind && part) registerPart(scene, 'protected', recipe.geometry.kind, part);
  registerPart(scene, 'allowed', 'custom', rect(0, 0, 40, 100));
  registerPart(scene, 'excluded', 'custom', rect(40, 0, 60, 100));
  const layerId = 'remove';
  const program: LayerProgram = {
    programId: recipe.id, sourceSha256: 'a'.repeat(64), steerEpoch: 0,
    pre: [{ id: layerId, kind: 'patch', where: scopedWhere(scene, recipe.scope), detail: 'none', source: { inpaint: 'donor' } }],
    post: [], reframe: null, queries: [], attempts: [],
    intent: [{ id: 'goal', layerId, say: 'Remove the temporary sticker.' }],
  };
  const doubt: Doubt = {
    layerId, primitive: recipe.protectedDetail ? 'protected-detail' : 'seam', about: recipe.about ?? 'where',
    from: 'review', gating: true, box: pixelBoxToNormalizedBox(recipe.doubt ?? leftDoubt, workingSize),
    note: 'There is an edge to repair.',
  };
  const realAtlas = scene.toPartAtlas(native);
  const atlas = recipe.unrefinedHull ? { ...realAtlas, getMarkCore: undefined } : realAtlas;
  const userPermissionMask = recipe.scope === 'permission' ? { size: workingSize, alpha: preview.permission } : undefined;
  const writePermissionMask = userPermissionMask && !recipe.workingPermissionOnly
    ? { size: nativeSize, alpha: output.permission } : undefined;
  const drafts: Raster[] = [];
  let reviews = 0;
  const outcome = await runLayerProgramFlow({
    programId: program.programId, sourceSha256: program.sourceSha256, workingSource: working, existingProgram: program,
    scene: { native: nativeSize, working: workingSize, backdrop: 'plain', subject: null, tilt: null, corners: [],
      logoReference: false, upscale: false, inpaintDonorAvailable: true, inpaintLamaAvailable: true, markRemoval: true, parts: [] },
    atlas, nativeSource: native, pace: 'until-complete', sharePreviews: true, imageServicesAllowed: false, steerEpoch: 0,
    isSteerEpochCurrent: () => true, signal: AbortSignal.timeout(30_000), userPermissionMask, writePermissionMask,
    runSource: (_method, crop) => {
      const data = crop.data.slice();
      for (let i = 0; i < data.length; i += 4) data.set(recipe.fill ?? grey, i);
      return { ...crop, data };
    },
    groundQuery: createSceneModelQueryResolver(scene), propose: async () => null,
    competitionConfig: { enabledKinds: { removal: false } },
    onDraftArrived: ({ execution }) => { drafts.push(execution.raster); },
    review: async () => reviews++ === 0 ? { state: 'look', doubts: [doubt] } : { state: 'clean', doubts: [] },
  });
  const route = outcome.program?.attempts.map(attempt => `${attempt.rung}:${attempt.outcome}`).join(', ') || outcome.status;
  if (!('execution' in outcome) || !outcome.execution) return { after: null, route };
  if (grid === 'preview') {
    const after = outcome.execution.raster;
    return { after, route, intermediate: drafts.filter(draft => draft !== after) };
  }
  const after = renderLayerProgramPublication(native, buildLayerProgramOperationRaster(outcome.execution).programSteps ?? [],
    writePermissionMask?.alpha).after;
  return { after, route };
}
