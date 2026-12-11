import { methodWorkerMemoryEstimate, SHARED_SAM_MAX_WORKERS } from './methodWorker';

/**
 * How many worker processes, and how many SAM 3.1 children shared among them, a run starts on this machine: as many
 * children as fit in the memory free now, `ratio` workers per child, capped by the cores and a ceiling. Pure; every
 * input is injected so tests can stand in for any machine.
 */
const GIB = 1024 ** 3;
/** Memory left free for everything else. */
const HEADROOM_BYTES = GIB;

export interface SamWorkerPlanInput {
  /** Bytes free now (`process.availableMemory()`). */
  readonly available: number;
  readonly cores: number;
  /** One worker's peak, without its SAM 3.1 child. */
  readonly perWorkerBytes: number;
  /** One shared SAM 3.1 child's peak. */
  readonly childBytes: number;
  /** Workers per shared child. */
  readonly ratio: number;
  readonly maxWorkers: number;
  /** An explicit worker count (`--jobs`, `--concurrency`): returned as given. */
  readonly explicit?: number;
}
export interface SamWorkerPlan { readonly children: number; readonly workers: number; readonly perChild: number }

export function samWorkerPlan(input: SamWorkerPlanInput): SamWorkerPlan {
  const perChild = Math.max(1, Math.floor(input.ratio));
  if (input.explicit !== undefined) return { workers: input.explicit, children: Math.ceil(input.explicit / perChild), perChild };
  const free = input.available - HEADROOM_BYTES;
  const children = Math.max(1, Math.floor(free / (input.childBytes + perChild * input.perWorkerBytes)));
  // With one child that does not fully fit, the workers are what is left after it (at least one).
  const fit = Math.floor((free - children * input.childBytes) / input.perWorkerBytes);
  const workers = Math.max(1, Math.min(children * perChild, input.cores, input.maxWorkers, fit));
  return { workers, children: Math.ceil(workers / perChild), perChild };
}

/**
 * One shared SAM 3.1 child's peak `top` footprint (MPS memory included) during a Method run: 4.48-5.06 GiB across every
 * arm from 4/1 to 12/3 on 16 synthetic textured 1000x1000 photos that all needed SAM 3.1 (w-samscale, 2026-12-10,
 * MPS encoder: Core ML was not installed in the SAM 3.1 venv). Rounded up to a quarter GiB. It was 6.75 GiB
 * (`SHARED_SAM_RESERVE_BYTES`, from a 6.68 GiB peak w-samshare measured on 12 photos).
 */
export const SAM_METHOD_CHILD_BYTES = 5.25 * GIB;


/**
 * The most workers a default SAM 3.1 Method run starts: two shared children of SHARED_SAM_MAX_WORKERS each. Measured
 * 2026-12-10 (w-samscale, 16 synthetic photos that all needed SAM 3.1): 8 workers on two children 151.7 s against 204.6 s
 * for 4 on one. The release caps its own count at the same number (`MAX_RELEASE_WORKERS`).
 */
export const SAM_METHOD_MAX_WORKERS = 8;
/**
 * The least memory one Method worker is budgeted beside a shared SAM 3.1 child, whatever its photo size: each worker
 * process peaked at 1.90 GiB on 12 synthetic 1000x1000 photos (w-samshare, `top` footprint), rounded up. Mirrors the
 * release's `RELEASE_METHOD_WORKER_MIN_BYTES` so plain `method run` and the release plan the same count.
 */
export const SAM_METHOD_WORKER_MIN_BYTES = 2 * GIB;

/**
 * The automatic worker plan for a Method run with SAM 3.1 on, for a machine and the set's largest source (undefined
 * takes the largest estimate). Plain `method run` and the release both size from this shape.
 */
export function methodRunSamWorkers(input: { readonly available: number; readonly cores: number; readonly largestSourcePixels?: number }): SamWorkerPlan {
  return samWorkerPlan({
    available: input.available, cores: input.cores,
    perWorkerBytes: Math.max(SAM_METHOD_WORKER_MIN_BYTES, methodWorkerMemoryEstimate(input.largestSourcePixels)),
    childBytes: SAM_METHOD_CHILD_BYTES, ratio: SHARED_SAM_MAX_WORKERS, maxWorkers: SAM_METHOD_MAX_WORKERS,
  });
}
