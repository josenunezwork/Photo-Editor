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
  });
}

/** A dispatch consumes task capacity before the worker can fail or be cancelled. */
export function reserveGeneralImageTaskRegionOperation(state: GeneralImageTaskRegionState): GeneralImageTaskRegionState {
  return Object.freeze({ ...state, operations: state.operations + 1 });
}

function regionRoot(state: GeneralImageTaskRegionState, regionId: string): string | null {
  const seen = new Set<string>();
  let current = regionId;
  while (true) {
    if (seen.has(current)) return null;
    seen.add(current);
    const region = state.resources.get(current);
    if (!region) return null;
    const parent = region.provenance === 'derived' ? region.parentIds[0] : region.parentIds.length === 1 ? region.parentIds[0] : undefined;
    if (parent === undefined) return current;
    current = parent;
  }
}

export function recordGeneralImageTaskRegionRefinement(state: GeneralImageTaskRegionState, regionId: string): GeneralImageTaskRegionState {
  const root = regionRoot(state, regionId);
  if (root === null) return state;
  const refinements = new Map(state.refinements);
  refinements.set(root, (refinements.get(root) ?? 0) + 1);
  return Object.freeze({ ...state, refinements });
}

/** Both lineage depth and root-wide reservations constrain refinement. */
export function generalImageTaskRegionRefinementDepth(state: GeneralImageTaskRegionState, regionId: string): number {
  const root = regionRoot(state, regionId);
  if (root === null) return GENERAL_IMAGE_REGION_DEPTH_REFUSAL;
  const visiting = new Set<string>();
  const depth = (id: string): number => {
    if (visiting.has(id)) return GENERAL_IMAGE_REGION_DEPTH_REFUSAL;
    visiting.add(id);
    const region = state.resources.get(id);
    if (!region) return GENERAL_IMAGE_REGION_DEPTH_REFUSAL;
    if (region.provenance === 'derived' || region.parentIds.length !== 1) return 0;
    const parent = depth(region.parentIds[0]!);
    return parent === GENERAL_IMAGE_REGION_DEPTH_REFUSAL ? parent : parent + 1;
  };
  return Math.max(depth(regionId), state.refinements.get(root) ?? 0);
}

const GENERAL_IMAGE_REGION_DEPTH_REFUSAL = Number.MAX_SAFE_INTEGER;

export function releaseGeneralImageTaskRegions(state?: GeneralImageTaskRegionState): GeneralImageTaskRegionState {
  return state === undefined ? createGeneralImageTaskRegionState() : Object.freeze({ references: Object.freeze([]), resources: new Map(), operations: state.operations, refinements: new Map(state.refinements) });
}
