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
  const tried = new Map<string, Set<string>>();
  const failedSources: Record<string, Set<string>> = Object.create(null);
  return {
    identify(verdict: Verdict, previous: readonly Doubt[], program: LayerProgram): Verdict {
      const used = new Set<string>();
      const doubts = verdict.doubts.map((doubt): TrackedFinding => {
        const lineage = repairLayerLineage(program, doubt.layerId);
        const match = previous.find(old => old.findingId && !used.has(old.findingId)
          && lineage.has(old.layerId) && doubt.from === old.from && doubt.primitive === old.primitive
          && overlaps(doubt.box, old.box));
        const findingId = doubt.findingId ?? match?.findingId ?? `f${++nextId}`;
        used.add(findingId);
        return { ...doubt, findingId };
      });
      return { ...verdict, doubts };
    },
    exhausted(doubt: Doubt): boolean {
      return doubt.findingId !== undefined && exhausted.has(doubt.findingId);
    },
    exhaust(doubt: Doubt) {
      if (doubt.findingId) exhausted.add(doubt.findingId);
    },
    exhaustRelatedSynthesisFindings(target: Doubt, doubts: readonly Doubt[], program: LayerProgram) {
      if (target.primitive !== 'intent' && target.primitive !== 'edit-effect' && target.primitive !== 'surface') return;
      if (target.about === 'where') return;
      const rootLineage = repairLayerLineage(program, target.layerId);
      for (const other of doubts) {
        if (other.from !== 'review' || other.gating || !other.findingId || !overlaps(target.box, other.box)) continue;
        if ([...repairLayerLineage(program, other.layerId)].some(id => rootLineage.has(id))) exhausted.add(other.findingId);
      }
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
