import type { CandidateRankSummary } from './layerProgramTypes';

// Seam and contact observations missed saved defects. Landmark counts can cover different parts of each draft.
const rankableMeasurements = new Set(['geometry', 'paint', 'hardware']);

/** Keep only measurements available for every candidate so an abstention cannot affect ranking. */
export function comparableProductFacts(candidates: readonly CandidateRankSummary[]): readonly CandidateRankSummary[] {
  if (candidates.length < 2) {
    return candidates.map(candidate => ({ ...candidate, productFacts: [] }));
  }
  const key = (fact: NonNullable<CandidateRankSummary['productFacts']>[number]) =>
    `${fact.layerId}\u0000${fact.measurement}`;
  const maps = candidates.map(candidate => new Map((candidate.productFacts ?? [])
    .filter(fact => rankableMeasurements.has(fact.measurement))
    .map(fact => [key(fact), fact])));
  const common = [...maps[0]!.keys()].filter(id => maps.every(map => map.has(id))).slice(0, 16);
  return candidates.map((candidate, index) => ({
    ...candidate,
    productFacts: common.map(id => maps[index]!.get(id)!),
  }));
}
