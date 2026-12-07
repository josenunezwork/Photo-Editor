import { repairLayerLineage } from '@/lib/automation/generalImage/layerProgramRepair';
import { measureFindingRegionDelta } from '@/lib/automation/generalImage/reviewContract';
import type { Doubt, LayerProgram, NormRect, Raster, TrackedFinding, Verdict } from '@/lib/automation/generalImage/layerProgramTypes';

function overlaps(a: NormRect | null, b: NormRect | null): boolean {
  if (!a || !b) return false;
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

export function createFindingLedger() {
  let nextId = 0;
  const exhausted = new Set<string>();
  const findingFrames = new Map<string, string>();
  const closedFamilies: Array<{ doubt: Doubt; lineage: ReadonlySet<string>; frame: string }> = [];
  const tried = new Map<string, Set<string>>();
  const failedSources: Record<string, Set<string>> = Object.create(null);
  return {
    identify(verdict: Verdict, previous: readonly Doubt[], program: LayerProgram): Verdict {
      const frame = JSON.stringify(program.reframe);
      const explicit = new Set(verdict.doubts.flatMap(doubt => doubt.findingId &&
        (!findingFrames.has(doubt.findingId) || findingFrames.get(doubt.findingId) === frame) ? [doubt.findingId] : []));
      const used = new Set<string>();
      const doubts = verdict.doubts.map((doubt): TrackedFinding => {
        const lineage = repairLayerLineage(program, doubt.layerId);
        const match = previous.find(old => old.findingId && !explicit.has(old.findingId) && !used.has(old.findingId)
          && findingFrames.get(old.findingId) === frame
          && lineage.has(old.layerId) && doubt.from === old.from && doubt.primitive === old.primitive
          && doubt.about === old.about && doubt.note === old.note
          && (overlaps(doubt.box, old.box) || !doubt.box && !old.box && doubt.layerId === old.layerId));
        let findingId = doubt.findingId && explicit.has(doubt.findingId) && !used.has(doubt.findingId) ? doubt.findingId : match?.findingId;
        if (findingId === undefined) {
          do findingId = `f${++nextId}`; while (explicit.has(findingId) || used.has(findingId) || findingFrames.has(findingId));
        }
        used.add(findingId);
        findingFrames.set(findingId, frame);
        return { ...doubt, findingId };
      });
      // A re-review may word the same defect differently and get a new id. Its tried rungs carry over only from an old
      // finding that is gone from this verdict, on the same layer lineage, of the same kind (from, primitive, about)
      // and place (overlapping boxes, or both unboxed). A different, still-open finding never donates its rungs.
      const current = new Set(doubts.map(doubt => doubt.findingId));
      for (const doubt of doubts) {
        if (tried.has(doubt.findingId)) continue;
        const lineage = repairLayerLineage(program, doubt.layerId);
        const carried = new Set<string>();
        for (const old of previous) {
          if (!old.findingId || current.has(old.findingId) || !lineage.has(old.layerId) || old.from !== doubt.from
            || old.primitive !== doubt.primitive || old.about !== doubt.about
            || !(overlaps(old.box, doubt.box) || (!old.box && !doubt.box))) continue;
          for (const rung of tried.get(old.findingId) ?? []) carried.add(rung);
        }
        if (carried.size) tried.set(doubt.findingId, carried);
      }
      return { ...verdict, doubts };
    },
    exhausted(doubt: Doubt, program?: LayerProgram): boolean {
      if (doubt.findingId && exhausted.has(doubt.findingId)) return true;
      if (!program || !closedFamilies.length) return false;
      const lineage = repairLayerLineage(program, doubt.layerId);
      // A refusal cannot close a distinct defect or a measured finding discovered by a later review.
      return closedFamilies.some(closed => closed.doubt.from === doubt.from
        && closed.doubt.primitive === doubt.primitive && closed.doubt.about === doubt.about
        && closed.doubt.note === doubt.note && closed.frame === JSON.stringify(program.reframe)
        && overlaps(closed.doubt.box, doubt.box)
        && [...lineage].some(id => closed.lineage.has(id)));
    },
    exhaust(doubt: Doubt) {
      if (doubt.findingId) exhausted.add(doubt.findingId);
    },
    declareCannot(doubt: Doubt, program: LayerProgram) {
      if (doubt.findingId) exhausted.add(doubt.findingId);
      closedFamilies.push({
        doubt,
        lineage: repairLayerLineage(program, doubt.layerId),
        frame: JSON.stringify(program.reframe),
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
