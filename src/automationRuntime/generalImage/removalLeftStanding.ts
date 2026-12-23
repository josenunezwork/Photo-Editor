import { dilateDamageMask } from '@/lib/automation/generalImage/damageDetectors';
import { GENERAL_IMAGE_LAYER_PROGRAM_COPY as COPY, layerProgramPartialDraftNote } from '@/lib/automation/generalImage/layerProgramCopy';
import { localRemovalTarget, type LayerProgramExecutionResult } from '@/lib/automation/generalImage/layerProgramRunner';
import type { Doubt, LayerProgram, PartAtlas, Raster, Verdict } from '@/lib/automation/generalImage/layerProgramTypes';
import { projectWriteScope, resolveMatte } from '@/lib/automation/generalImage/matteExpr';
import { removedObjectRefs } from '@/lib/automation/generalImage/matteWriteScope';
import type { Size } from '@/lib/marketplace/types';
import type { LayerProgramFlowOutcome } from './layerProgramFlow';

/** Share of an object's visible pixels that are exactly the photo's own at which the object counts as still in the picture. */
const STANDING_MIN_UNCHANGED = 0.8;
/** Levels by which a pixel differs from the surface around the object before it shows as the object. */
const VISIBLE_MIN_DIFFERENCE = 12;
/** Fewer visible pixels than this, or than this share of the object, cannot say whether the object is still there. */
const VISIBLE_MIN_PIXELS = 16;
const VISIBLE_MIN_SHARE = 0.005;
/** Pixels of rim around the object that the surface is not read from. */
const SURFACE_GAP = 2;

export interface RemovalStandingContext {
  readonly source: Raster;
  readonly atlas: PartAtlas;
  readonly goal?: string;
  /** Selections that fence the edit: a target's pixels outside one were not asked for. */
  readonly selections: readonly (Readonly<{ alpha: Uint8Array; size: Size }> | null | undefined)[];
}

/**
 * The pixels of `object` that show against the surface expected there: unlike the nearest surface to the left, right,
 * above and below, and unlike their mix by distance. A white product's own white on a white floor does not show.
 */
function visiblePixels(object: Uint8Array, covered: Uint8Array, { data, width, height }: Raster): readonly number[] {
  const count = width * height, nearest = [-1, 1, -width, width].map(step => {
    const from = new Int32Array(count).fill(-1);
    for (let k = 0; k < count; k++) {
      const i = step < 0 ? k : count - 1 - k, x = i % width, next = i + step;
      if (!covered[i]) from[i] = i;
      else if (next >= 0 && next < count && (Math.abs(step) !== 1 || x + step >= 0 && x + step < width)) from[i] = from[next]!;
    }
    return { from, step: Math.abs(step) };
  });
  const visible: number[] = [], unlike = (i: number, colour: readonly number[]) =>
    colour.some((value, c) => Math.abs(value - data[i * 4 + c]!) > VISIBLE_MIN_DIFFERENCE);
  for (let i = 0; i < count; i++) {
    if (!object[i]) continue;
    const mix = [0, 0, 0];
    let weight = 0, shows = true;
    for (const { from, step } of nearest) {
      const at = from[i]!;
      if (at < 0) continue;
      const colour = [data[at * 4]!, data[at * 4 + 1]!, data[at * 4 + 2]!], w = step / Math.max(step, Math.abs(at - i));
      shows &&= unlike(i, colour);
      weight += w;
      for (let c = 0; c < 3; c++) mix[c]! += colour[c]! * w;
    }
    if (weight && shows && unlike(i, mix.map(value => value / weight))) visible.push(i);
  }
  return visible;
}

/**
 * Whether a pixel of the finished picture is the photo's own. A whole-photo change moves every pixel, so with one in
 * the program each patch is read as it was drawn, before that change; null when a patch did not keep that.
 */
function photoPixelReader(program: LayerProgram, execution: LayerProgramExecutionResult, source: Raster): ((i: number) => boolean) | null {
  const after = program.reframe ? execution.preReframeRaster ?? execution.raster : execution.raster;
  if (after.width !== source.width || after.height !== source.height) return null;
  const same = (i: number, raster: Raster, at: number) => [0, 1, 2, 3].every(c => source.data[i * 4 + c] === raster.data[at * 4 + c]);
  if (![...program.pre, ...program.post].some(layer => layer.kind === 'adjust')) return i => same(i, after, i);
  const patches = execution.retainedPatches.filter(patch => patch.section === 'pre' || !program.reframe);
  if (patches.some(patch => !patch.written)) return null;
  return i => patches.every(({ roi, written }) => {
    const x = i % source.width - roi.x, y = Math.floor(i / source.width) - roi.y;
    return x < 0 || y < 0 || x >= roi.width || y >= roi.height || same(i, written!, y * roi.width + x);
  });
}

/**
 * The local removals of `program` whose object is still the photo's own pixels in the finished picture, one doubt each.
 * Only pixels where the object showed are counted. A mark is left to its own residue checks: most of its area can
 * rightly stay as it was.
 */
export function removalsLeftStanding(
  program: LayerProgram, execution: LayerProgramExecutionResult, context: RemovalStandingContext,
): readonly Doubt[] {
  const { source, atlas } = context, { width, height } = atlas.workingSize, count = width * height;
  const unchanged = source.width === width && source.height === height ? photoPixelReader(program, execution, source) : null;
  if (!unchanged) return [];
  const selections = context.selections.flatMap(selection => selection
    ? [projectWriteScope(selection.alpha, selection.size, atlas.workingSize, { x: 0, y: 0, width, height })] : []);
  return program.pre.flatMap(layer => {
    const target = localRemovalTarget(program, layer, atlas, context.goal);
    if (!target) return [];
    const asked = resolveMatte(target, layer.protect, atlas, 'working').alpha;
    if (asked.length !== count) return [];
    const covered = dilateDamageMask(asked.map(value => value ? 1 : 0), width, height, SURFACE_GAP);
    for (const ref of removedObjectRefs(target, atlas)) {
      const mask = atlas.isReliable(ref) ? atlas.getFoundMask?.(ref) ?? atlas.getMask(ref, 'working') : null;
      if (mask?.length !== count) continue;
      const object = mask.map((value, i) => value >= 128 && asked[i] && selections.every(selection => selection[i]) ? 1 : 0);
      const visible = visiblePixels(object, covered, source), pixels = object.reduce((sum, value) => sum + value, 0);
      if (visible.length < Math.max(VISIBLE_MIN_PIXELS, VISIBLE_MIN_SHARE * pixels)
        || visible.filter(unchanged).length < STANDING_MIN_UNCHANGED * visible.length) continue;
      const id = atlas.getPartMeta?.(ref)?.id ?? ('part' in ref ? ref.part : undefined);
      const query = program.queries.find(entry => entry.id === id)?.query;
      return [Object.freeze({
        layerId: layer.id, primitive: 'edit-effect' as const, about: 'what' as const, box: atlas.getPartMeta?.(ref)?.box ?? null,
        from: 'measured' as const, gating: true, note: COPY.removalLeftStanding(query?.kind === 'find' ? query.noun : null),
      })];
    }
    return [];
  });
}

/**
 * A finished run whose local removal left its target in the picture ends as one that could not meet the request, with
 * the draft still offered. Every other outcome is returned as it is.
 */
export function withStandingRemovalRefused(outcome: LayerProgramFlowOutcome, context: RemovalStandingContext): LayerProgramFlowOutcome {
  if (outcome.status !== 'completed') return outcome;
  const { program, execution, modelCalls, reviewCalls, repairSteps } = outcome;
  const standing = removalsLeftStanding(program, execution, context);
  if (!standing.length) return outcome;
  const said = new Set(standing.map(doubt => doubt.layerId));
  const verdict: Verdict = Object.freeze({ ...outcome.verdict, state: 'partial' as const, doubts: Object.freeze([
    ...standing, ...outcome.verdict.doubts.filter(doubt => doubt.primitive !== 'edit-effect' || !said.has(doubt.layerId)),
  ]) });
  return Object.freeze({
    status: 'cannot-meet' as const, program, execution, verdict, reason: standing[0]!.note, deliverBestDraft: true,
    partialDraftNote: layerProgramPartialDraftNote(verdict.doubts, 'cannot-meet'), modelCalls, reviewCalls, repairSteps,
  });
}
