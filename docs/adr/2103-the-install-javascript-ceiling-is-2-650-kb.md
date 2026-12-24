# ADR 2103 — The install JavaScript ceiling is 2,650 kB

Decided 2026-12-24 by the session coordinating the second interface round, under the owner's delegation and the owner's
rule of 2026-12-22: a size ceiling may rise by a small step when it stalls a wave, with old and new reported.

- `PRECACHE_JS_HARD_CEILING_GZIP_BYTES` rises from `2,600 kB` to `2,650 kB` gzip. No other ceiling or alarm changes.
- Measured: `2,605.8 kB` with the drawn glyphs and the controls that replace word buttons in the options row, Layers, Adjust,
  History and Color. Drawings that nothing uses are left out of the build.
- It is one step for the round, not the least that passes, because more slimmed button rows and redrawn controls follow.
- Cost by the figures in ADR 0162 (`460 ms / MB`): about `16 ms` of offline-ready time for `35 kB` on Profile (b), so about
  `23 ms` for this step, against a target of `2.0 s`. The amendment of 2026-12-23 found that this slope no longer holds
  and that the target is already missed, so the figure is an estimate and no new timing was taken.
- That amendment asked why the offline install became slow. This change does not answer it, and the question stays open.
