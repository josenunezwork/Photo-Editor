# ADR 0216 — Draft ADR: post-encode qualification runs in a child per parallel Prepare slot

Status: draft (lane speed-r1b, 2026-12-06)

## Context

`catalogue:release` (Prepare, then Method) spent most of its Prepare phase waiting on the coordinator's single
main thread. A per-process CPU profile over the 30 bench photos showed the coordinator about 59 s busy in an
88 s run while each headless-editor worker was about 8 s busy. `qualifyEncodedProductImage` and its morphology
were the largest coordinator item (21 s inclusive), and the re-decode of the written file added about 4 s.

## Decision

When Prepare runs more than one editor slot, each slot also gets one persistent child process
(`scripts/catalogue/releaseQualifyWorker.ts`, driven through the existing `PersistentPhotoWorker`). The slot
reads its written output back from disk on the coordinator as before, then hands the re-decode, the two
decode checks and the qualification to its child, and waits for the result while the coordinator serves the
other slots. The mark reference stays on the coordinator because spill evidence keeps it.

- A serial run (`--concurrency 1`) qualifies in-process, as before.
- Errors cross the process boundary as data: `StageFailure` keeps its stage, reason and evidence; other errors
  keep their message, so row exceptions are unchanged.
- A transport failure (spawn error, crash, 120 s timeout) logs one line and qualifies that slot in-process for
  the rest of the run. A photo is never held because a child died.
- No flag: output bytes, journal, manifest and exit codes are unchanged.

## Consequences

- Measured (ABBA, 5 runs each, same 30 photos, loaded machine): median 76.4 s before, 64.6 s after; every
  output file byte-identical across all ten runs.
- Memory: up to one extra Node process per slot (six by default here), about 850 MiB RSS each at peak.
  The slot count still comes from the editor budget, which does not count these children yet.
