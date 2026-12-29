# ADR draft — The start may take 960 kB and the install 2,720 kB

Decided 2026-12-28 by the session coordinating the fifth interface round, under the owner's delegation: a size ceiling may
rise by a small step when it stalls the work, with old and new reported. Replaces the install number of ADR 2160.

- `BOOT_HARD_CEILING_GZIP_BYTES` rises from `950 kB` to `960 kB` gzip.
- `PRECACHE_JS_HARD_CEILING_GZIP_BYTES` rises from `2,680 kB` to `2,720 kB` gzip.
- The first file stays at `450 kB`; every background worker, first-use group and per-change alarm keeps its number.
- Measured before the step: start `948.55 kB`, install `2,680.70 kB`, with six joined pieces (Undo for everything done to a
  project, one page of found outlines, true colors of print files, large files in the Mac app, see-through photos on PNG,
  the edge check). The color table of print files then left the install. Other finished branches wait to land.
- Looked at first: what the start loads. Its largest files are the first file, the editor's core, the shared photo model and
  the everyday dialogs and commands. No group of them could load later as a whole without a wait at the first press.
- Cost by the figures in ADR 0162: about `5 ms` until the first usable page (`50.71 ms / 100 kB`) and about `18 ms` of
  offline-ready time (`460 ms / MB`). Both are estimates: the amendment of 2026-12-23 found that the second slope no longer
  holds and that its target is already missed. No new timing was taken.
- Why the offline install became slow stays open (ADR 2103).
