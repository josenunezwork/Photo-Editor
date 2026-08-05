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

### Anchor re-verification (2026-08-05, post-IMP16 tree)

- **Gap confirmed.** `src/ui/projects/browserModel.ts:15` still reads
  `export type DocumentSortOrder = 'added' | 'rating' | 'title';` and
  `ProjectDetail.tsx`'s `DOCUMENT_SORT_OPTIONS` offers only Added / Rating / Title. There is
  no capture-time ordering anywhere in the Library. IMP16 did not touch this surface.
- **No EXIF reader exists on the import side.** The only EXIF-aware code in `src/` is
  *output*-side or *rejection*-side: `src/lib/generatedReferences/encodedImage.ts` strips
  `eXIf`/`EXIF`/`XMP `/`ICCP` from generated-reference blobs, `src/lib/export/metadata.ts`
  embeds an APP1 block on export, and `src/lib/image/encodedDimensions.ts` skips past EXIF
  while probing headers. None of them read capture fields. Confirmed gap.
- **Chunk boundary confirmed.** `src/lib/library/bulkIngest.ts` is reached only through
  `await import('@/lib/library/bulkIngest')` (CanvasView.tsx:6101, ProjectsSection.tsx:260,
  ProjectDetail.tsx:649/699/1767); every other reference is `import type` (erased) or a test.
  There is no `src/lib/library/index.ts` barrel that could re-pin it. The new parser is
  imported *only* by `bulkIngest.ts`, so it inherits that lazy chunk.
- **Local-only is structural, not incidental.** `src/lib/hosted/syncEngine.ts`
  `toSyncableProject` and `src/lib/project/projectArchive.ts` both project document refs
  through an explicit field **allowlist**, so a new `capture` field cannot leak into the
  cloud row or the portable archive by omission. Verified by reading both projections.

### Decisions / deviations from the work order

1. **`orientation` is stored but not applied.** Browser decoders already honour EXIF
   orientation when rasterizing, so re-applying it to thumbnails would double-rotate. The
   field is captured (as the work order requires) and exposed through
   `documentOrientation()`; it drives no rendering.
2. **Capture sort is ASCENDING (oldest first)** while every other document sort is
   descending. This is deliberate: the named use case is reviewing a shoot in chronological
   order (Lightroom's own capture-time default). Documented at the sort site.
3. **`.tif`/`.tiff` files are still not ingestable.** The parser handles bare TIFF
   containers (the EXIF APP1 payload *is* a TIFF stream, so it is the same walker), but
   `classifyFileName` in `bulkIngest.ts` accepts only png/jpg/jpeg/webp because
   `openImageFile` cannot decode TIFF in the browser. Adding TIFF ingest is a decoder
   change, out of this lane's surface.
4. **No date-range filter UI shipped.** The work order says "sort/filter"; the parenthetical
   names only sorting. A capture *filter* needs a date-range picker (new control, bundle
   cost, new copy) that does not fit the existing chip row. Shipped: the sort, plus the
   capture date and camera surfaced on each document tile
   (`data-project-doc-captured` / `data-project-doc-camera`) so the metadata is legible and
   testable. A range filter is a clean follow-up.
   The tile rows are plain muted text, not Radix tooltips: the tile's existing metadata
   ("Opened …", "N edits since added") uses that idiom, and a tooltip would need
   `tabIndex={0}` to stay keyboard-reachable — one extra tab stop on every tile in the
   culling flow, for a decorative detail.
5. **Guard cap is looser than the parser cap, on purpose.** `captureMetadata.ts` caps a
   decoded string at 64 bytes; `libraryDb.ts`'s load guard accepts up to 128 chars and
   defines that limit locally rather than importing the parser constant — importing it would
   create a static edge from the entry-reachable `libraryDb.ts` into the lazy parser module
   and re-pin it into the entry chunk.
6. **Shape guard not added.** The IMP16 Lane F precedent would add
   `'src/lib/library/captureMetadata.'` to `ENTRY_FORBIDDEN_SOURCE_PREFIXES` in
   `scripts/check-bundle-budget.ts`. That file belongs to **Lane A** this round, so this lane
   did not touch it; the one-line addition is recommended to the orchestrator instead.
7. **Shared files touched additively.** `src/lib/library/libraryDb.ts` (+ its test) is also
   on **Lane G**'s surface for `clearRecentAssets` wiring; this lane's edits there are a new
   type guard and one clause in `isLibraryDocumentRef`, appended without restructuring.
