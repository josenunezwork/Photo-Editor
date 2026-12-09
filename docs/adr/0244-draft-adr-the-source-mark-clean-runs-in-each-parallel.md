# ADR 0244 — Draft ADR: the source mark clean runs in each parallel Prepare slot's child

Status: draft (lane speed-r2, 2026-12-06)

## Context

After post-encode qualification moved into per-slot children (draft-speed-r1b), the coordinator's main thread
was still about 26 s busy in a 69 s `catalogue:release` over the 30 bench photos. The largest item was
`cleanSource` in `scripts/catalogue/prepareMarkGuard.ts` (13.5 s inclusive, with its source decode). Every clean
ran on the coordinator, one at a time, behind a single promise chain in `run.ts`. The chain was there because
the guard's browser colour decoder (used for 16-bit and colour-managed sources) must not serve two photos at once.

## Decision

- `cleanSource` is a pure function of the decoded source and the set's learned marks (`cleanDecodedSource`).
  When Prepare runs more than one editor slot, each slot sends its cleans to the child it already has for
  qualification (`releaseQualifyWorker.ts`). The child receives the source bytes and the learned marks.
- The child decodes with the CPU decoder only. A source that needs the browser decoder is handed back, and the
  coordinator cleans it as before.
- The serialization moves from `run.ts` into the guard and covers only in-process cleans. Those include serial
  runs, partial-resume rechecks and transport fallbacks, so the shared decoder still serves one photo at a time.
- If the transport fails (spawn error, crash, 120 s timeout), that slot cleans in-process for the rest of the run,
  as qualification already does. The template-fallback counts that come back from children are added to the
  guard's `stats()`.
- No flag. Output bytes, findings, journal and exit codes are unchanged.

## Consequences

- Cleans for different slots now overlap, so the log line "Source mark guard checked N photos in X s" reports
  summed per-photo time rather than serial time.
- The key order in `stats().refusals` follows completion order. `stats()` is diagnostic only and is not written
  to any output.
- No new process: the child per slot added by speed-r1b does the work.
