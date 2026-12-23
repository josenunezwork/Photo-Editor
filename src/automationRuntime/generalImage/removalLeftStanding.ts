import { GENERAL_IMAGE_LAYER_PROGRAM_COPY as COPY, layerProgramPartialDraftNote } from '@/lib/automation/generalImage/layerProgramCopy';
import { localRemovalTarget } from '@/lib/automation/generalImage/layerProgramRunner';
import type { Doubt, LayerProgram, PartAtlas, Raster, Verdict } from '@/lib/automation/generalImage/layerProgramTypes';
import { projectWriteScope, resolveMatte } from '@/lib/automation/generalImage/matteExpr';
import { removedObjectRefs } from '@/lib/automation/generalImage/matteWriteScope';
import type { Size } from '@/lib/marketplace/types';
import type { LayerProgramFlowOutcome } from './layerProgramFlow';

/** Share of a removal target whose pixels are exactly the photo's own at which the target counts as still in the picture. */
const STANDING_MIN_UNCHANGED = 0.9;

export interface RemovalStandingContext {
  readonly source: Raster;
  readonly atlas: PartAtlas;
  readonly goal?: string;
  /** Selections that fence the edit: a target's pixels outside one were not asked for. */
  readonly selections: readonly (Readonly<{ alpha: Uint8Array; size: Size }> | null | undefined)[];
}

/**
 * The local removals of `program` whose object is still the photo's own pixels in `after`, one doubt each. A mark is left to its own
 * residue checks: most of its area can rightly stay as it was.
 */
export function removalsLeftStanding(program: LayerProgram, after: Raster, context: RemovalStandingContext): readonly Doubt[] {
  const { source, atlas } = context, { width, height } = atlas.workingSize, count = width * height;
  if ([source, after].some(raster => raster.width !== width || raster.height !== height)) return [];
  const selections = context.selections.flatMap(selection => selection
    ? [projectWriteScope(selection.alpha, selection.size, atlas.workingSize, { x: 0, y: 0, width, height })] : []);
  return program.pre.flatMap(layer => {
    const target = localRemovalTarget(program, layer, atlas, context.goal);
    if (!target) return [];
    const asked = resolveMatte(target, layer.protect, atlas, 'working').alpha;
    if (asked.length !== count) return [];
    for (const ref of removedObjectRefs(target, atlas)) {
      const mask = atlas.isReliable(ref) ? atlas.getMask(ref, 'working') : null;
      if (mask?.length !== count) continue;
      let pixels = 0, unchanged = 0;
      for (let i = 0; i < count; i++) {
        if (mask[i]! < 128 || !asked[i] || selections.some(selection => !selection[i])) continue;
        pixels++;
        const o = i * 4;
        if (source.data[o] === after.data[o] && source.data[o + 1] === after.data[o + 1]
          && source.data[o + 2] === after.data[o + 2] && source.data[o + 3] === after.data[o + 3]) unchanged++;
      }
      if (!pixels || unchanged < STANDING_MIN_UNCHANGED * pixels) continue;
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
  const standing = removalsLeftStanding(program, program.reframe ? execution.preReframeRaster ?? execution.raster : execution.raster, context);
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
