# IMP17 Lane I — EXIF capture metadata (sweep second tier; owner-approved for this round)

Read `.codex/imp17-common.md` + `AGENTS.md` first. Brief: `imp17-sweep-brief.md` §B second tier.

## Owned surface
A new bounded EXIF parser module in the LAZY library-ingest chunk (verify the chunk boundary —
entry must not reach it), the library ingest path that stores per-document capture metadata,
library sort/filter UI in `src/ui/projects/**` (capture-time sort), and the library DB
metadata field (additive).

## Work items (re-verify anchors first)
1. **Bounded parser**: TIFF/EXIF IFD walk for JPEG (APP1) and TIFF containers — capture time
   (DateTimeOriginal), camera make/model, orientation, and nothing else. Hard byte/entry
   bounds (this is a parser of untrusted input: cap IFD entries, no recursion, no allocation
   proportional to claimed sizes). Unit tests with crafted fixtures (written, unrun).
2. **Local-only**: metadata is display/sort-only and never leaves the device — consistent
   with the export-privacy posture; note the relationship to the generated-references
   EXIF-stripping path in a code comment (that stripper is for OUTPUT; this is INPUT-side
   display).
3. **Library UX**: sort/filter a project's documents by capture time (a Lightroom-shaped
   library currently cannot sort a shoot by capture time). Additive DB field; older records
   sort by their existing timestamps.
4. Keep the parser out of the entry chunk (lazy ingest import point); state the import chain
   in your report.

## DEVIATIONS
(record here)
