# 0098 — SAM 3.1 as the Only Segmenter

## Status

Accepted under the owner's 2026-11-12 instruction to replace SAM 2 with SAM 3.1. The number is assigned by
[the harness reduction spec](../../.codex/gia-harness-reduction.md) (Lane A, decision 2). It **supersedes
[0095](0095-fixed-native-sam-selection.md)'s choice of model** (SAM 2.1 Small) for the editor's local object
selection, and **amends [0096](0096-task-bound-sam-regions.md)'s sentence** "SAM 2.1 remains an available qualified
backend". Everything else in 0095 and 0096 — the paired loopback broker, data-only native child, operator-owned
paths, source binding, explicit acceptance, Undo, and task-bound region rules — is unchanged.

## Context

SAM 2.1 served three things: the editor's **Select → Object** dialog (`/v1/sam/*`), the marketplace batch's box and
point fallback, and geometric task regions. The fixed SAM 3.1 adapter already served task regions, text discovery and
the delivery gate, and accepts every prompt SAM 2.1 accepts. Two native models meant two checkpoints, two flag
groups, two protocols and two runners to qualify and keep alive.

## Decision

1. **One segmenter.** The fixed SAM 3.1 runner (`sam3.1-multiplex`, checkpoint SHA-256
   `0567debeec80ba4ac6369540c6c248025283cb3ff2b92827509e57e2b3541cb6`) serves editor selection, every task-region
   prompt (geometric and text), method preparation, the delivery gate and the marketplace fallback. The SAM 2.1
   runner, its Python child, its protocol and its `--sam-python`, `--sam-checkpoint`, `--sam-code-root` flags are
   deleted.
2. **Truthful identity.** Nothing relabels SAM 3.1 as SAM 2. Selection uses a neutral browser-safe protocol,
   `sam-selection-v1` (`src/lib/segmentation/samSelectionProtocol.ts`), whose status and responses carry the real
   model id, checkpoint digest and each mask's `scoreKind` (`predicted-iou`). The routes stay `/v1/sam/status` and
   `/v1/sam/segment` with the same pairing, pixel and wire limits and the 16-point prompt cap. A worker-side adapter
   maps it to SAM 3.1 interactive mode; without a configured runner, status reports SAM 3.1 as unavailable.
3. **The browser boundary stays closed.** `check-segmentation-lazy-boundary` still fails the build if any browser
   source map reaches the SAM 3.1 protocol or runner. Only its allow-list of selection files is renamed.
4. **Stored identifiers.** The command id `editor.select.sam2` is kept as an identifier because recipes, shortcuts
   and pins may hold it; its label and copy say SAM 3.1. A stored region, method preparation or reference that names
   `sam2.1-hiera-small` still parses; the model is simply not advertised, so the controller refuses the proposal, the
   worker refuses the region or refinement, and a saved method reports `preparation-model-missing` and is prepared
   afresh. Nothing new is written with that id.
5. **Marketplace batch.** `--sam` accepts `none` and `sam31`. The box and saliency-point fallback runs as SAM 3.1
   interactive prompts and is reported as `sam31-box`. A cached mask whose sidecar records the old `sam2-box` route
   is not reused.
6. **Removed flags stop the worker.** Passing a removed flag (the SAM 2.1 group, or `--intermediate-stage-bytes`)
   stops the worker with one sentence naming the replacement, instead of being ignored.

## Consequences

- The SAM 3.1 runner does not respawn after a failure, cancellation or timeout. Because it now also serves editor
  selection, a stopped runner stops **Select → SAM 3.1 Object** as well as task regions until the worker restarts.
  This is recorded, not fixed here.
- SAM 3.1 loads a 3.5 GB checkpoint: readiness took about 6 s here against under 1 s for SAM 2.1, and the first
  prompt on a new image encodes for about 0.4–0.5 s longer (see the evidence below).
- Operators who started the worker with only the SAM 2.1 flags must switch to the `--sam31-*` group; the worker
  tells them so.
- 2026-11-12: SAM 3.1 masks are cleaned at the source. Before selection or a task region derives a digest, bound or
  coverage, `scripts/generalImageWorker/samMaskCleanup.ts` removes specks and fills pinholes under
  `max(24 px, 0.2 %)` of the largest part, and keeps the model's mask when that would change more than 5 % of it.
  The three scattered box masks in the evidence below change by 5–8 % and so are returned as they were: their
  scatter is a wrong mask, not speckle, and cleanup does not repair it ([gia-rough-edges](../../.codex/gia-rough-edges.md#evidence)).

## What is and is not measured

- SAM 3.1 geometric and text inference passed on MPS on this Mac, through the runner and through the worker route
  with the neutral protocol (a point and a box prompt on one photo returned the same top masks as the runner called
  directly).
- There is no qualified head-to-head of SAM 3.1 against SAM 2.1 for point and box selection beyond the small
  agreement check below, which measures agreement between the two models, not accuracy against ground truth.
- The marketplace fallback that rescued 17 of 81 images with SAM 2.1 boxes has **not** been re-measured on SAM 3.1.

## Evidence: SAM 2.1 and SAM 3.1 agreement, 2026-11-12

N = 11 photos on one Apple Silicon Mac (MPS): the three SAM sample photos and eight Amazon Berkeley Objects product
photos (CC BY 4.0). Each image got one box prompt and one single-foreground-point prompt, identical for both models
(published prompts for the sample photos; for the products, the non-white bounding box and the subject pixel nearest
its centre off the decal). "IoU top" compares each model's highest-scoring candidate; "best SAM 3.1 candidate" is
the SAM 3.1 candidate closest to SAM 2.1's top mask. Times are wall time per call; the point call is each image's
first and includes the image encode.

| Image | Size | Prompt | IoU top | IoU best SAM 3.1 cand. | SAM 2.1 score | SAM 3.1 score | SAM 2.1 area | SAM 3.1 area | SAM 2.1 ms | SAM 3.1 ms |
|---|---|---|---|---|---|---|---|---|---|---|
| truck | 1800 × 1200 | point | 0.151 | 0.841 | 0.930 | 0.983 | 0.045 | 0.298 | 506 | 1934 |
| truck | 1800 × 1200 | box | 0.988 | 0.990 | 0.992 | 0.985 | 0.295 | 0.298 | 256 | 441 |
| groceries | 800 × 534 | point | 0.975 | 0.975 | 0.975 | 0.966 | 0.026 | 0.026 | 153 | 585 |
| groceries | 800 × 534 | box | 0.890 | 0.890 | 0.928 | 0.911 | 0.105 | 0.116 | 40 | 41 |
| cars | 2250 × 1500 | point | 0.972 | 0.972 | 0.925 | 0.948 | 0.125 | 0.124 | 572 | 961 |
| cars | 2250 × 1500 | box | 0.985 | 0.985 | 0.987 | 0.981 | 0.126 | 0.126 | 478 | 449 |
| abo-0058 | 640 × 640 | point | 0.953 | 0.956 | 0.982 | 0.992 | 0.502 | 0.526 | 136 | 561 |
| abo-0058 | 640 × 640 | box | 0.992 | 0.994 | 0.989 | 0.986 | 0.513 | 0.515 | 36 | 38 |
| abo-0104 | 500 × 500 | point | 0.481 | 0.924 | 0.965 | 0.927 | 0.380 | 0.205 | 115 | 542 |
| abo-0104 | 500 × 500 | box | 0.971 | 0.971 | 0.958 | 0.949 | 0.405 | 0.414 | 24 | 25 |
| abo-0138 | 492 × 640 | point | 0.965 | 0.965 | 0.759 | 0.857 | 0.090 | 0.092 | 120 | 539 |
| abo-0138 | 492 × 640 | box | 0.939 | 0.944 | 0.794 | 0.862 | 0.090 | 0.095 | 28 | 28 |
| abo-0266 | 640 × 407 | point | 0.023 | 0.901 | 0.884 | 0.810 | 0.012 | 0.526 | 116 | 536 |
| abo-0266 | 640 × 407 | box | 0.407 | 0.940 | 0.934 | 0.906 | 0.444 | 0.776 | 24 | 26 |
| abo-0306 | 640 × 640 | point | 0.014 | 0.487 | 0.936 | 0.692 | 0.004 | 0.260 | 127 | 552 |
| abo-0306 | 640 × 640 | box | 0.422 | 0.836 | 0.857 | 0.721 | 0.704 | 0.366 | 38 | 37 |
| abo-0448 | 640 × 640 | point | 0.833 | 0.903 | 0.803 | 0.832 | 0.054 | 0.047 | 126 | 547 |
| abo-0448 | 640 × 640 | box | 0.972 | 0.979 | 0.988 | 0.970 | 0.529 | 0.519 | 35 | 36 |
| abo-0474 | 500 × 452 | point | 0.098 | 0.670 | 0.859 | 0.871 | 0.022 | 0.221 | 113 | 535 |
| abo-0474 | 500 × 452 | box | 0.580 | 0.706 | 0.918 | 0.826 | 0.489 | 0.297 | 22 | 24 |
| abo-0500 | 640 × 640 | point | 0.962 | 0.962 | 0.887 | 0.904 | 0.075 | 0.074 | 125 | 547 |
| abo-0500 | 640 × 640 | box | 0.955 | 0.961 | 0.966 | 0.961 | 0.076 | 0.078 | 34 | 35 |

- Point: IoU top median 0.833 (mean 0.584, min 0.014), 5 of 11 at ≥ 0.9; best SAM 3.1 candidate median 0.924, 8 of
  11 at ≥ 0.9. Median wall time 126 ms (SAM 2.1) and 547 ms (SAM 3.1), including the encode.
- Box: IoU top median 0.955 (mean 0.827, min 0.407), 7 of 11 at ≥ 0.9; best SAM 3.1 candidate median 0.961, 8 of
  11 at ≥ 0.9. Median wall time 35 ms and 36 ms.
- Model readiness 885 ms (SAM 2.1) and 6,217 ms (SAM 3.1).
- On abo-0266, abo-0306 and abo-0474 the SAM 3.1 top box mask was scattered with isolated pixels: boundary length
  per √area 60, 78 and 51, against 10, 24 and 20 for SAM 2.1 (about 5–15 on the other images for both models).

Caveat: this is 11 images on one machine. A single point is ambiguous, so the two models' top point candidates often
pick different parts of the same object; low point agreement says the top pick differs, not which model is right.

*2026-11-12, later:* the delivery identity gate's masks are cleaned at the source as well (`deliveryGate.ts`).

*2026-11-12, cross-check:* text answers keep up to twelve detections (interactive prompts four), a segment box may
carry the object's name as `label`, and the worker then also asks by that name: when the cleaned top box mask and the
name's detections inside the box disagree (IoU below 0.85) the union of those detections replaces it, marked
`detectionUnion` `name-cross-check`. Every model region whose cleaned boundary length per √area exceeds 30 is marked
`unreliable`. On the eleven photos above this replaced the three wrong box masks (abo-0266, abo-0306, abo-0474) and
changed none of the others ([gia-sam-cross-check](../../.codex/gia-sam-cross-check.md#evidence)). The label is data
for SAM's text prompt, never an operation; the closed grammar of [0096](0096-task-bound-sam-regions.md) is unchanged.
