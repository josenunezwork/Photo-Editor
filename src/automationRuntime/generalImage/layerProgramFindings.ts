import { repairLayerLineage } from '@/lib/automation/generalImage/layerProgramRepair';
import { measureFindingRegionDelta } from '@/lib/automation/generalImage/reviewContract';
import type { Doubt, LayerProgram, NormRect, Raster, TrackedFinding, Verdict } from '@/lib/automation/generalImage/layerProgramTypes';

function overlaps(a: NormRect | null, b: NormRect | null): boolean {
  if (!a || !b) return true;
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

export function createFindingLedger() {
  let nextId = 0;
  const exhausted = new Set<string>();
  const closedFamilies: Array<{ doubt: Doubt; lineage: ReadonlySet<string>; post: boolean }> = [];
  const tried = new Map<string, Set<string>>();
  const failedSources: Record<string, Set<string>> = Object.create(null);
  return {
    identify(verdict: Verdict, previous: readonly Doubt[], program: LayerProgram): Verdict {
      const explicit = new Set(verdict.doubts.flatMap(doubt => doubt.findingId ? [doubt.findingId] : []));
      const used = new Set<string>();
      const doubts = verdict.doubts.map((doubt): TrackedFinding => {
        const lineage = repairLayerLineage(program, doubt.layerId);
        const match = previous.find(old => old.findingId && !explicit.has(old.findingId) && !used.has(old.findingId)
          && lineage.has(old.layerId) && doubt.from === old.from && doubt.primitive === old.primitive
          && doubt.about === old.about && overlaps(doubt.box, old.box));
        let findingId = doubt.findingId && !used.has(doubt.findingId) ? doubt.findingId : match?.findingId;
        if (findingId === undefined) {
          do findingId = `f${++nextId}`; while (explicit.has(findingId) || used.has(findingId));
        }
        used.add(findingId);
        return { ...doubt, findingId };
      });
      return { ...verdict, doubts };
    },
    exhausted(doubt: Doubt, program?: LayerProgram): boolean {
      if (doubt.findingId && exhausted.has(doubt.findingId)) return true;
      if (!program || !closedFamilies.length) return false;
      const lineage = repairLayerLineage(program, doubt.layerId);
      const post = program.post.some(layer => layer.id === doubt.layerId);
      // A refusal cannot close a distinct defect or a measured finding discovered by a later review.
      return closedFamilies.some(closed => closed.doubt.from === doubt.from
        && closed.doubt.primitive === doubt.primitive && closed.doubt.about === doubt.about
        && overlaps(closed.doubt.box, doubt.box)
        && ([...lineage].some(id => closed.lineage.has(id))
          || ((!program.reframe || post === closed.post) && closed.doubt.box !== null && doubt.box !== null)));
    },
    exhaust(doubt: Doubt) {
      if (doubt.findingId) exhausted.add(doubt.findingId);
    },
    declareCannot(doubt: Doubt, program: LayerProgram) {
      if (doubt.findingId) exhausted.add(doubt.findingId);
      closedFamilies.push({
        doubt,
        lineage: repairLayerLineage(program, doubt.layerId),
        post: program.post.some(layer => layer.id === doubt.layerId),
      });
    },
    recordRung(doubt: Doubt, rung: string) {
      if (!doubt.findingId) return;
      const rungs = tried.get(doubt.findingId) ?? new Set<string>();
      rungs.add(rung);
      tried.set(doubt.findingId, rungs);
    },
    tried(doubt: Doubt): ReadonlySet<string> {
      return doubt.findingId ? tried.get(doubt.findingId) ?? new Set() : new Set();
    },
    failedSources,
    failSource(layerId: string, sourceKind: string) {
      (failedSources[layerId] ??= new Set()).add(sourceKind);
    },
  };
}

export function partitionReviewFindings(
  findings: readonly Doubt[], before: Raster, after: Raster, target: TrackedFinding, replayedLayers: ReadonlySet<string>,
) {
  const affected: TrackedFinding[] = [];
  const untouched: TrackedFinding[] = [];
  for (const doubt of findings) {
    if (doubt.from !== 'review' || !doubt.findingId) continue;
    const unchanged = doubt.findingId !== target.findingId && !replayedLayers.has(doubt.layerId)
      && doubt.box && measureFindingRegionDelta(before, after, doubt.box)?.maxDelta === 0;
    (unchanged ? untouched : affected).push({ ...doubt, findingId: doubt.findingId });
  }
  return { affected, untouched };
}
