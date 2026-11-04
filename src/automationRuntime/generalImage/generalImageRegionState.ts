import type { GeneralImageCurrentRegionInput } from '@/lib/automation/generalImage/currentRegionInputTypes';
import type { GeneralImageRegionReference, GeneralImageRegionResource } from '@/lib/automation/generalImage/regionTypes';

/** The controller mirrors worker-issued handles so a candidate cannot outlive its source task. */
export interface GeneralImageTaskRegionState {
  readonly references: readonly GeneralImageRegionReference[];
  readonly resources: ReadonlyMap<string, GeneralImageRegionResource>;
  readonly currentInputs: ReadonlyMap<string, GeneralImageCurrentRegionInput>;
  readonly operations: number;
  readonly refinements: ReadonlyMap<string, number>;
}

export function createGeneralImageTaskRegionState(): GeneralImageTaskRegionState {
  return Object.freeze({ references: Object.freeze([]), resources: new Map(), currentInputs: new Map(), operations: 0, refinements: new Map() });
}

export function addGeneralImageTaskRegions(
  state: GeneralImageTaskRegionState,
  regions: readonly GeneralImageRegionResource[],
  currentInput?: GeneralImageCurrentRegionInput,
): GeneralImageTaskRegionState {
  const resources = new Map(state.resources);
  const currentInputs = new Map(state.currentInputs);
  for (const region of regions) { if (region.sourceAssetId === 'CURRENT' && !currentInput) continue; resources.set(region.id, region); if (currentInput) currentInputs.set(region.id, currentInput); }
  return Object.freeze({
    ...state,
    references: Object.freeze([...resources.values()].map(({ alpha8Base64: _alpha8Base64, ...reference }) => Object.freeze(reference))),
    resources, currentInputs,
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

/** Drops handles the worker evicted or no longer recognises; refinement counts stay with their roots. */
export function retireGeneralImageTaskRegions(state: GeneralImageTaskRegionState, ids: readonly string[]): GeneralImageTaskRegionState {
  if (!ids.some(id => state.resources.has(id))) return state;
  const resources = new Map(state.resources), currentInputs = new Map(state.currentInputs);
  for (const id of ids) { resources.delete(id); currentInputs.delete(id); }
  return Object.freeze({ ...state, resources, currentInputs, references: Object.freeze([...resources.values()].map(({ alpha8Base64: _alpha, ...reference }) => Object.freeze(reference))) });
}

export function releaseGeneralImageTaskRegions(state?: GeneralImageTaskRegionState): GeneralImageTaskRegionState {
  return state === undefined ? createGeneralImageTaskRegionState() : Object.freeze({ references: Object.freeze([]), resources: new Map(), currentInputs: new Map(), operations: state.operations, refinements: new Map(state.refinements) });
}

export function sameGeneralImageCurrentRegionBase(left: GeneralImageCurrentRegionInput, right: GeneralImageCurrentRegionInput): boolean { return left.outputId === right.outputId && left.acceptedReviewId === right.acceptedReviewId && left.scopeDigest === right.scopeDigest && left.pixels === right.pixels; }
/** Execution nonces may change while the exact accepted raster and its existing handles remain current. */
export function generalImageTaskRegionCurrentInput(state: GeneralImageTaskRegionState, ids: readonly string[]): GeneralImageCurrentRegionInput | null | undefined {
  const values = ids.map(id => state.resources.has(id) ? state.currentInputs.get(id) ?? null : undefined);
  if (!values.length || values.some(value => value === undefined)) return undefined;
  const first = values[0];
  return values.every(value => first === null ? value === null : value !== null && sameGeneralImageCurrentRegionBase(first!, value!)) ? first : undefined;
}
export function retainGeneralImageTaskCurrentRegions(state: GeneralImageTaskRegionState, current: GeneralImageCurrentRegionInput | null): GeneralImageTaskRegionState {
  const resources = new Map(state.resources), currentInputs = new Map(state.currentInputs);
  for (const [id, input] of currentInputs) if (!current || !sameGeneralImageCurrentRegionBase(input, current)) { resources.delete(id); currentInputs.delete(id); }
  if (resources.size === state.resources.size) return state;
  return Object.freeze({ ...state, resources, currentInputs, references: Object.freeze([...resources.values()].map(({ alpha8Base64: _alpha, ...reference }) => Object.freeze(reference))) });
}
