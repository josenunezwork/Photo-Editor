# ADR 0256 — Draft ADR: share one IS-Net across Method workers; do not tile the subject stage

Status: draft (lane w-memsharespike, design spike; no product change).

## Context

A forked Method run at 12 MP holds most of its memory outside JavaScript buffers. SAM 3.1 is already one child shared
by up to four workers. The object model (IS-Net, `scripts/marketplaceBatch/localObjectModel.ts`) is still compiled
once in every worker. The subject stage's full-size planes are the other candidate.

## Measurements

Measured on main at 1c23c1fd5f, Apple M5 Pro, 64 GB, Node 26.12.1. The input was 8 seeded synthetic 4000x3000 JPEGs
(`scripts/bench/modelShare/measure.ts`), run with `method run --catalogue-release --allow-smaller --brand-marks off`
and a `--shadow add` Look. Each job count ran 3 times; values are medians with the min-max range. The load average was
11 to 17 throughout because of other work on the machine, so wall times carry that noise.

Every synthetic photo took SAM 3.1 text first and was then admitted by the object model. All 8 receipt rows have the
`local-object-model` subject route, so every worker compiled IS-Net.

| | `--jobs 1` | `--jobs 4` |
|---|---|---|
| Wall, 8 photos | 98.5 s (96.6-103.4) | 61.3 s (60.9-67.2) |
| Worker peak RSS (largest worker) | 2843 MB (2813-2881) | 2830 MB (2820-2876) |
| Workers summed, peak snapshot | 2843 MB | 11004 MB (10922-11011) |
| Worker `footprint` peak | 2458 MB | 2568 MB |
| SAM 3.1 child peak RSS | 5364 MB | 5496 MB |
| Parent peak RSS | 713 MB | 871 MB |
| All processes, peak snapshot | 7179 MB | 13188 MB |

- **IS-Net resident size**, measured with the model loaded alone in a child after a full collection: RSS after one
  12 MP inference minus RSS before the load is **1460 MB** (1457-1461, 3 children). `footprint` agrees, with
  1628 MB total for the same process. Most of it is the LiteRT WASM heap, which never shrinks, so each worker keeps it
  until the worker exits. The worker remainder is 2843 - 1460 = 1383 MB.
- **IS-Net inference**: 1.33 s per call at the runtime's default thread count.
- **IPC cost** of sending one IS-Net input (1x3x1024x1024 Float32, 12.6 MB) out and its 1024x1024 Float32 output
  (4.2 MB) back, median of 20 round trips:
  - MessagePort with a copy: 1.0 ms.
  - MessagePort with a transfer: 0.1 ms.
  - Forked child IPC with `serialization: 'advanced'`, as Method workers use: **9.5 ms**.
- **Subject stage** at 12 MP (`scripts/bench/subjectTile/measure.ts`, 3 runs):
  - The classical routes run on the 768x576 working grid. IS-Net runs on its fixed 1024x1024 input. No plane in either
    grows with the photo.
  - Only the full-size planes can be banded: the classical matte upsampled to the source, which is the stage's output,
    and on the object route `keep`, `soft` and their minimum `alpha`.
  - The classical route at 12 MP holds 27 MB of arrayBuffers, including its 12 MB output, and takes 278 ms.
  - On the object route the whole-frame version holds 36.1 MB and takes 64.9 ms. A 64-row banded version holds
    12.6 MB and takes 64.6 ms, and its output is byte-identical (same SHA-256; equivalence test across sizes and
    bands).
  - Saving: 23.5 MB per worker at any job count.

The plan uses RSS, the number the owner's earlier figures used, and quotes `footprint` beside it. RSS counts pages
shared between processes in each of them, but a WASM heap is private, so the IS-Net figure does not double-count.

## Options (owner stop rule: under 10% of worker peak RSS or under 50 MB means do not build)

| Option | MB saved `--jobs 1` | MB saved `--jobs 4` | Wall change | Identity risk | Verdict |
|---|---|---|---|---|---|
| A. One IS-Net in a shared model child, like SAM's | 0, because one session is already one session | **4381** (3 x 1460): 33% of the run's 13188 MB peak, 155% of one worker's peak | +9.5 ms IPC per object-model photo, plus queueing (below) | Low. The same model, runtime and thread count run in another process, so the build must prove an equal output SHA-256 | **Build** |
| B. Band the subject stage's full-size planes | 23.5 | 23.5 per worker | about 0 | None measured (byte-identical) | Do not build (under 50 MB) |

Queueing for option A: at `--jobs 4` a single shared session answers one request at a time. These 8 photos needed
8 x 1.33 s = 10.6 s of model time in a 61 s run, so the session is busy about 17% of the time. The worst-case wait is
3 x 1.33 s = 4 s for one photo. Today each worker's inference already competes for the same cores, so the expected wall
change is small, but it has not been measured. Photos that the classical routes admit never reach the object model.
On those, sharing saves nothing and costs nothing. The 4.4 GB is the saving when photos do reach IS-Net. A run where
none does never compiles it in any worker.

## Decision (recommended build card, one)

**Shared object model child for Method runs.** The run's parent opens one IS-Net session per group of at most
`SHARED_SAM_MAX_WORKERS` workers, in a dedicated child, and each worker's `segmentObject` becomes a port to it. The
worker still does its own preprocessing and `salientObjectProbability`; only the Float32 tensor crosses the process
boundary. The person model (256x256, small) stays in the worker.

- **Files a build lane would own:** `scripts/marketplaceBatch/localObjectModel.ts` (split session and port),
  a new `sharedObjectModel.ts` beside `methodWorker.ts` (the child and its port), `scripts/catalogue/methodWorker.ts` (port
  wiring, worker memory estimate), `scripts/catalogue/methodRun.ts` (open and close per run), and their tests.
  `methodRun.ts` and `liteRtNode.ts` are claimed by w-threadsperjob, so the build waits for that lane to land.
- **Stop rules for the build:**
  - At `--jobs 4` on this bench, summed worker peak RSS must fall by at least 2000 MB.
  - Wall time must not rise more than 5% (median of 3).
  - The output PNG SHA-256 must equal main's for all 8 photos at both job counts.
- **Follow-up for the same lane:** lower the worker memory estimate so the default job count can use the freed memory.
  This is a separate measured step.

Option B is recorded and not built. The 23.5 MB is under the owner's 50 MB bar, and the remaining JavaScript peak in
the worker is elsewhere (w-bodycheckband: decode and output copies).
