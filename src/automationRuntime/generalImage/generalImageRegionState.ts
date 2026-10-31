import type { GeneralImageRegionReference, GeneralImageRegionResource } from '@/lib/automation/generalImage/regionTypes';

/** The controller mirrors worker-issued handles so a candidate cannot outlive its source task. */
export interface GeneralImageTaskRegionState {
  readonly references: readonly GeneralImageRegionReference[];
  readonly resources: ReadonlyMap<string, GeneralImageRegionResource>;
  readonly operations: number;
  readonly refinements: ReadonlyMap<string, number>;
}

export function createGeneralImageTaskRegionState(): GeneralImageTaskRegionState {
  return Object.freeze({ references: Object.freeze([]), resources: new Map(), operations: 0, refinements: new Map() });
}

export function addGeneralImageTaskRegions(
  state: GeneralImageTaskRegionState,
  regions: readonly GeneralImageRegionResource[],
): GeneralImageTaskRegionState {
  const resources = new Map(state.resources);
  for (const region of regions) resources.set(region.id, region);
  return Object.freeze({
    ...state,
    references: Object.freeze([...resources.values()].map(({ alpha8Base64: _alpha8Base64, ...reference }) => Object.freeze(reference))),
    resources,
    operations: state.operations + 1,
  });
}

export function recordGeneralImageTaskRegionRefinement(
  state: GeneralImageTaskRegionState,
  regionId: string,
): GeneralImageTaskRegionState {
  const refinements = new Map(state.refinements);
  refinements.set(regionId, (refinements.get(regionId) ?? 0) + 1);
  return Object.freeze({ ...state, refinements });
}

export function releaseGeneralImageTaskRegions(): GeneralImageTaskRegionState {
  return createGeneralImageTaskRegionState();
}
