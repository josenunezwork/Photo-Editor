# ADR draft — Results the keep worker builds itself reach the project record

## Status

Proposed by the ps-keeptap lane, 2026-12-17. The integrator numbers it. Guarded file: the keep worker. Extends the
recorder draft (draft-ps-m1-recorder.md); changes nothing Keep accepts, keeps or refuses.

## Context

The keep host tells the project record about each full-size result through `onFullSizeResult`. It did so only when
the host handed the worker a full-size raster from the review. When the worker built the full-size raster itself
(the photo had no review raster, or the one offered did not validate), nobody told the record. Those results got no
full-size row, and Details read them as not measured.

## Decision

1. **One optional field.** The keep worker's answer gains `fullSize?: { receipt, reviewOverride? }`, set only when
   the worker materialized the full-size result itself. It carries the same facts the tap already carries: no
   pixels, paths or file names. An answer without the field (an older worker, a raster handed by the host, a
   candidate that needed no full-size step) decodes and behaves exactly as before.
2. **The host forwards and removes it.** When Keep takes a prepared result, the host passes the field to the
   existing tap, but only if the answer names the job and photo Keep asked for. Keep then gets the result without
   the field, so what it publishes is the same object as before.
3. **The record never touches Keep.** The tap is called once, synchronously, inside try/catch, and never awaited. A
   throwing listener, a listener whose work never ends, and no listener all give Keep the same result at once.
4. **Kept only.** Nothing new decides when the row is written: the recorder already holds Keep's measurement
   until the photo's keep journal says kept, so a result Keep then refuses still writes nothing.

## Consequences

- Hand Keeps of drafts the full-size pass could not measure now get a full-size row once kept.
- A prepared result that Keep never takes (the run stopped first) is not told; it is not kept either.
- The editor-thread fallback (when the worker returns nothing) still writes no full-size row; Details keeps
  reading a missing row as not measured.
