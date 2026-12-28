# ADR draft — The install JavaScript ceiling is 2,680 kB

Decided 2026-12-28 by the session coordinating the fifth interface round, under the owner's delegation and the owner's
rule of 2026-12-22: a size ceiling may rise by a small step when it stalls a wave, with old and new reported.

- `PRECACHE_JS_HARD_CEILING_GZIP_BYTES` rises from `2,650 kB` to `2,680 kB` gzip. The ceilings of the first file and of the
  start stay at `450 kB` and `950 kB`.
- Measured: `2,657.20 kB` with an Auto Color that finds the fault of a photo before it cures it, saved looks that can be
  updated from the open photo, words that take the calmest place of a photo, and an edit that is given to all open photos.
- It is one step for the rest of the round, not the least that passes, because interrupted work still follows.
- Cost by the figures in ADR 0162 (`460 ms / MB`): about `14 ms` of offline-ready time. ADR 0162's amendment of 2026-12-23
  found that this slope no longer holds and that the target is already missed. The figure is an estimate; no new timing
  was taken.
- Two background workers get their measured size as well: Clean Up a Page `19 kB` to `23 kB` (`21.04 kB` measured) and
  Restore Old Photo `74 kB` to `79 kB` (`76.53 kB` measured). Both load only with their window.
- Why the offline install became slow stays open (ADR 2103).
