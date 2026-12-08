# ADR 0226 — Draft ADR (perf-edit): a whole-layer filter transfers its readback; rollback is proven on the GPU

Status: draft, decided by the perf-edit lane under the delegated-decisions rule. The integrator numbers it.

## Context

A whole-layer CPU filter (and Match Color) reads the layer back, runs a kernel in a worker and
commits the result in one checked transaction. The main thread kept the readback as the rollback
oracle and sent the worker a duplicate (`buffer.slice(0)`), a rule pinned by
`wholeLayerFilterWorkerBoundary.test.ts`.

That rule dates from when a failed commit was verified by a CPU readback compared with the original.
Both callers now pass `verifyRollback`, which proves rollback bit-exact on the GPU against the
backup snapshot, and the transaction reads `original` only when `verifyRollback` is absent. The
duplicate was therefore a synchronous full-layer copy on the main thread (48 MB at 12 MP, 192 MB at
48 MP; two of them for Match Color) that nothing read, held until the filter finished.

## Decision

- The readback's own buffer is transferred to the worker (`stageWholeLayerReadbackForWorker`); the
  main thread keeps only width, height and byte length.
- `WholeLayerPixelOpTransaction.original` may be `null`. With neither `verifyRollback` nor an
  original, a rollback is unconfirmed and the transaction raises its integrity error.
- The source pins now require, for both callers: no `buffer.slice(`, `original: null`, and the
  `verifyRollback` line. Removing the GPU proof turns the pins red.

## What does not change

The bytes the worker receives, the filter output, the publication fence, the backup and final
snapshots, History and Undo. Nothing new leaves the device.

## Also in this change (no decision needed)

Effect caches (effected layer, upstream prefix, intermediate blur) keep the finished pass target as
their retained texture and return the previous one to the framebuffer pool, instead of copying the
result into a second texture of the same format. The copy was an exact texel copy, so pixels are
unchanged; total retained GPU memory is unchanged.
