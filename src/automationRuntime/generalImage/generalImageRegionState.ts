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

/** Lineage depth prevents fresh child handles from resetting the per-target repair allowance. */
export function generalImageTaskRegionRefinementDepth(state: GeneralImageTaskRegionState, regionId: string): number {
  const visiting = new Set<string>();
  const resolved = new Map<string, number>();
  const depth = (id: string): number => {
    const cached = resolved.get(id);
    if (cached !== undefined) return cached;
    if (visiting.has(id)) return GENERAL_IMAGE_REGION_DEPTH_REFUSAL;
    visiting.add(id);
    const region = state.resources.get(id);
    if (region === undefined) { visiting.delete(id); return 0; }
    const direct = state.refinements.get(id) ?? 0;
    const parents = region.parentIds.map(parentId => depth(parentId));
    const result = parents.includes(GENERAL_IMAGE_REGION_DEPTH_REFUSAL)
      ? GENERAL_IMAGE_REGION_DEPTH_REFUSAL
      : direct + (parents.length === 0 ? 0 : Math.max(...parents));
    visiting.delete(id);
    resolved.set(id, result);
    return result;
  };
  return depth(regionId);
}

const GENERAL_IMAGE_REGION_DEPTH_REFUSAL = Number.MAX_SAFE_INTEGER;

export function releaseGeneralImageTaskRegions(): GeneralImageTaskRegionState {
  return createGeneralImageTaskRegionState();
}
