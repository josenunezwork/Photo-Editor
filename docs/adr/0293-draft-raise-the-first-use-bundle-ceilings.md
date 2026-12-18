# ADR 0293 — Draft — Raise the first-use bundle ceilings

## Status

Draft, decided by the owner on 2026-12-17. Lane `cx/mb-budget`; the integrator numbers it.

## Decision

The hard ceilings in `scripts/check-bundle-budget.ts` rise:

- First-use chunk ceiling (`FIRST_USE_CHUNK_HARD_CEILING_GZIP_BYTES`): `425 kB` to `500 kB` gzip.
- First-use closure ceiling (`FIRST_USE_CLOSURE_HARD_CEILING_GZIP_BYTES`): `1,500 kB` to `1,750 kB` gzip.

This supersedes those two ceilings in ADR 0162. Nothing else in the budget moves: the warn thresholds (`150 kB` chunk, `750 kB` and `1,150 kB` closure), the entry, boot and precache ceilings, the WASM budgets, the baseline and the pins are unchanged, so growth stays visible as warnings.

## Reason

The Ask redesign left under 2 kB of headroom under the old ceilings, and landing lanes were being refused for a few hundred bytes.

## Cost

Cold Ask open on the reference profile (4x CPU, 20 Mbps, 40 ms RTT) is derived, not measured, at about `445 ms` at the new chunk ceiling: `370.1 ms + (500 - 352.34) kB x 50.71 ms / 100 kB`. That is above the `400 ms` reference. The closure ceiling derives to about `890 ms` wire and eval at the same rate.
