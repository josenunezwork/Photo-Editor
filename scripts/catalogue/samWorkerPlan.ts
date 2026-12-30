import { methodWorkerMemoryEstimate } from './methodWorker';

const GIB = 1024 ** 3;
const HEADROOM_BYTES = GIB;

export interface SamWorkerPlanInput {
  readonly available: number;
  readonly cores: number;
  readonly perWorkerBytes: number;
  readonly childBytes: number;
  readonly ratio: number;
  readonly maxWorkers: number;
  readonly explicit?: number;
}
export interface SamWorkerPlan { readonly children: number; readonly workers: number; readonly perChild: number }

export function samWorkerPlan(input: SamWorkerPlanInput): SamWorkerPlan {
  const perChild = Math.max(1, Math.floor(input.ratio));
  if (input.explicit !== undefined) return { workers: input.explicit, children: Math.ceil(input.explicit / perChild), perChild };
  const free = input.available - HEADROOM_BYTES;
  const children = Math.max(1, Math.floor(free / (input.childBytes + perChild * input.perWorkerBytes)));
  const fit = Math.floor((free - children * input.childBytes) / input.perWorkerBytes);
  const workers = Math.max(1, Math.min(children * perChild, input.cores, input.maxWorkers, fit));
  return { workers, children: Math.ceil(workers / perChild), perChild };
}

/**
 * One shared SAM 3.1 child's peak `top` footprint (MPS memory included) during a Method run: 4.48-5.06 GiB across every
 * arm from 4/1 to 12/3 on 16 synthetic textured 1000x1000 photos that all needed SAM 3.1 (w-samscale, 2026-12-10,
 * MPS encoder). With the Core ML encoder on (w-samcoremlratio, 2026-12-11, run.json encoder `coreml-fp16`) the same
 * set peaked at 4.10-5.05 GiB, so the number stands: Core ML's model memory does not show in the child's footprint.
 * Rounded up to a quarter GiB. It was 6.75 GiB (`SHARED_SAM_RESERVE_BYTES`, from a 6.68 GiB peak w-samshare measured
 * on 12 photos).
 */
export const SAM_METHOD_CHILD_BYTES = 5.25 * GIB;

// Measured cap: 4-on-4 runs with Core ML spiked swap 1.7-3.4 GB in ~25 s and failed.
// A lower ratio also starts fewer workers at 24 GiB free.
export const SAM_METHOD_WORKERS_PER_CHILD = 4;
export const SAM_PERSON_WORKERS_PER_CHILD = 4;


/**
 * The most workers a default SAM 3.1 Method run starts: two shared children of SAM_METHOD_WORKERS_PER_CHILD each. Measured
 * 2026-12-10 (w-samscale, 16 synthetic photos that all needed SAM 3.1): 8 workers on two children 151.7 s against 204.6 s
 * for 4 on one. The release caps its own count at the same number (`MAX_RELEASE_WORKERS`).
 */
export const SAM_METHOD_MAX_WORKERS = 8;
// Measured 1.90 GiB worker peak rounded up to 2 GiB.
// Must stay equal to RELEASE_METHOD_WORKER_MIN_BYTES so method run and release plan identical counts.
export const SAM_METHOD_WORKER_MIN_BYTES = 2 * GIB;

export function methodRunSamWorkers(input: { readonly available: number; readonly cores: number; readonly largestSourcePixels?: number }): SamWorkerPlan {
  return samWorkerPlan({
    available: input.available, cores: input.cores,
    perWorkerBytes: Math.max(SAM_METHOD_WORKER_MIN_BYTES, methodWorkerMemoryEstimate(input.largestSourcePixels)),
    childBytes: SAM_METHOD_CHILD_BYTES, ratio: SAM_METHOD_WORKERS_PER_CHILD, maxWorkers: SAM_METHOD_MAX_WORKERS,
  });
}
