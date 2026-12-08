/**
 * The closed table of worker refusals that are a property of the request, not of the moment. Each string is copied
 * verbatim from the worker site that emits it; `workerRefusalReasons.contract.test.ts` reads those files as text and
 * fails when a string here is no longer present in the file it is attributed to, so a wording edit in the worker cannot
 * silently turn the guards off. This module has no imports so any layer (runner, worker sources, composite, failure
 * brief) can read it without an import cycle.
 *
 * `region`: the solver declines what the region is, so a re-sent crop of the same layer at another grid or with a wider
 * backdrop refuses again. `context`: the crop held too little backdrop, so a wider crop may still succeed.
 * A reason not listed here (sandbox codes, timeouts, LaMa tile failures, transport) is treated as transient.
 */
export type WorkerRefusalBehaviour = 'region' | 'context';

// measuredMarkRemoval.py edit() finish(...) with removalMethod 0, refused by layerSourceExecutor.ts as `op:remove-mark`.
export const MARK_REMOVAL_NO_SUPPORTED_REMOVAL = 'The available methods could not establish a supported removal.';
export const MARK_REMOVAL_REPEATING_PATTERN = 'The mark overlaps a repeating vent or louver pattern that local inpainting would smear.';
export const MARK_REMOVAL_TOO_LITTLE_CONTEXT = 'There is too little opaque context around the mark.';
export const MARK_REMOVAL_CROSSES_SURFACE = 'The mark boundary crosses a different surface.';
export const MARK_REMOVAL_NEEDS_OPAQUE_REGION = 'The mark needs an opaque source region.';
export const MARK_REMOVAL_NO_MARK_FOUND = 'No mark found to remove.';
// layerSourceExecutor.ts, remove-mark result with patch synthesis beside a LaMa candidate.
export const MARK_REMOVAL_PATCH_SYNTHESIS_BESIDE_LAMA = 'Patch synthesis is not offered when LaMa can inpaint the region.';
// layerSourceProtocol.ts GENERAL_IMAGE_DONOR_PHASE_REFUSAL (pinned equal by the contract test), sent by layerSourceExecutor.ts.
export const DONOR_PHASE_UNVERIFIED = 'The repeat could not be verified on both sides of the mark.';
// donorInpaint.py _edit_donor summary.
export const DONOR_NO_VERIFIED_PATCH = 'No verified same-photo donor patch was available for the masked region.';
// layerSourceExecutor.ts executeTiledLama.
export const LAMA_EMPTY_TARGET_MASK = 'LaMa requires a nonempty target mask.';
export const LAMA_NO_UNMASKED_CONTEXT = 'LaMa requires visible unmasked context around the target mask.';
export const LAMA_UNCHANGED_TARGET = 'LaMa did not change the target pixels.';

/**
 * The refusal the worker sends when the sandbox ran out of memory on a request. Deliberately not a table row: it is a
 * property of the request's size, not of the backdrop, so it has no `region` or `context` behaviour. It is exported
 * here so the runner, the worker-sources wrapper and the composite compare one string.
 */
export const WORKER_SANDBOX_MEMORY_REFUSAL =
  'The local image worker ran out of memory. Try selecting a smaller area or editing the photo in sections.';

/** The worker file each reason is copied from, relative to the repository root. */
export type WorkerRefusalSite =
  | 'scripts/generalImageWorker/measuredMarkRemoval.py'
  | 'scripts/generalImageWorker/donorInpaint.py'
  | 'scripts/generalImageWorker/layerSourceExecutor.ts'
  | 'src/lib/automation/generalImage/layerSourceProtocol.ts';

export interface WorkerRefusalEntry {
  readonly sourceKind: string;
  readonly reason: string;
  readonly behaviour: WorkerRefusalBehaviour;
  readonly site: WorkerRefusalSite;
}

const MARK_REMOVAL_PY = 'scripts/generalImageWorker/measuredMarkRemoval.py';
const EXECUTOR_TS = 'scripts/generalImageWorker/layerSourceExecutor.ts';

export const WORKER_REFUSAL_ENTRIES: readonly WorkerRefusalEntry[] = Object.freeze([
  { sourceKind: 'op:remove-mark', reason: MARK_REMOVAL_NO_SUPPORTED_REMOVAL, behaviour: 'region', site: MARK_REMOVAL_PY },
  { sourceKind: 'op:remove-mark', reason: MARK_REMOVAL_PATCH_SYNTHESIS_BESIDE_LAMA, behaviour: 'region', site: EXECUTOR_TS },
  { sourceKind: 'op:remove-mark', reason: MARK_REMOVAL_REPEATING_PATTERN, behaviour: 'region', site: MARK_REMOVAL_PY },
  { sourceKind: 'op:remove-mark', reason: MARK_REMOVAL_TOO_LITTLE_CONTEXT, behaviour: 'context', site: MARK_REMOVAL_PY },
  { sourceKind: 'op:remove-mark', reason: MARK_REMOVAL_CROSSES_SURFACE, behaviour: 'context', site: MARK_REMOVAL_PY },
  // An empty mask, or a mask over pixels that are not fully opaque: the mask and its pixels, not the backdrop.
  { sourceKind: 'op:remove-mark', reason: MARK_REMOVAL_NEEDS_OPAQUE_REGION, behaviour: 'region', site: MARK_REMOVAL_PY },
  // The masked pixels match the plain surround the removal would fill with: nothing in the region to remove.
  { sourceKind: 'op:remove-mark', reason: MARK_REMOVAL_NO_MARK_FOUND, behaviour: 'region', site: MARK_REMOVAL_PY },
  { sourceKind: 'inpaint:donor', reason: DONOR_PHASE_UNVERIFIED, behaviour: 'region', site: 'src/lib/automation/generalImage/layerSourceProtocol.ts' },
  { sourceKind: 'inpaint:donor', reason: DONOR_NO_VERIFIED_PATCH, behaviour: 'region', site: 'scripts/generalImageWorker/donorInpaint.py' },
  // The target mask has no pixels: no crop of the same layer has any.
  { sourceKind: 'inpaint:lama', reason: LAMA_EMPTY_TARGET_MASK, behaviour: 'region', site: EXECUTOR_TS },
  // No window around a remaining tile holds enough opaque unmasked pixels: a wider crop may.
  { sourceKind: 'inpaint:lama', reason: LAMA_NO_UNMASKED_CONTEXT, behaviour: 'context', site: EXECUTOR_TS },
  // The model reproduced the source exactly inside the mask: the region reads as already clean.
  { sourceKind: 'inpaint:lama', reason: LAMA_UNCHANGED_TARGET, behaviour: 'region', site: EXECUTOR_TS },
] satisfies readonly WorkerRefusalEntry[]);

export const DETERMINISTIC_WORKER_REFUSALS: Readonly<Record<string, Readonly<Record<string, WorkerRefusalBehaviour>>>> =
  Object.freeze(WORKER_REFUSAL_ENTRIES.reduce<Record<string, Record<string, WorkerRefusalBehaviour>>>((table, entry) => {
    (table[entry.sourceKind] ??= {})[entry.reason] = entry.behaviour;
    return table;
  }, {}));

/** How a worker refusal behaves on a re-sent request: `region`, `context` (see above), or null for transient. */
export function workerRefusalBehaviour(sourceKind: string, reason: string): WorkerRefusalBehaviour | null {
  const reasons = Object.hasOwn(DETERMINISTIC_WORKER_REFUSALS, sourceKind) ? DETERMINISTIC_WORKER_REFUSALS[sourceKind]! : null;
  return reasons && Object.hasOwn(reasons, reason) ? reasons[reason]! : null;
}
