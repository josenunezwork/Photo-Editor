# IMP14 Lane A — Export: BMP, PDF, and copyright metadata

READ FIRST: `AGENTS.md`, then `PLAN.md` (the IMP14 section), then `docs/agents/spec-authoring.md`.
Three serial chunks in one lane because all three touch `src/lib/export/encode.ts` and
`src/ui/dialogs/ExportDialog.tsx` — do them **in order**, one commit each, and read `git log -p`
for the earlier chunks before starting a later one.

## Why this lane exists

`ExportFormat` is `'png' | 'jpeg' | 'webp' | 'avif' | 'tiff'` (`encode.ts:5`). Two gaps from the
IMP2/IMP3 vetted backlog remain, plus the metadata one:

- **BMP** — trivial uncompressed writer; the natural companion to the existing TIFF/PackBits
  writer (`src/lib/export/tiff.ts` is the pattern to copy: pure TS, byte assembly, unit-tested).
- **PDF** — a single-page PDF wrapping the exported raster. **No new dependency and no WASM**:
  a PDF is a byte container, and embedding an already-encoded JPEG (`DCTDecode`) or a Flate/raw
  image XObject is straightforward assembly, exactly like the TIFF writer.
- **Copyright metadata** — nothing in the tree writes EXIF/IPTC/XMP today (verified: no matches
  for `copyright|exif|iptc|xmp` under `src/lib`). Photographers exporting from a PM-first app
  expect at minimum an author/copyright field to survive.

## Chunk A1 — BMP export

Add `'bmp'` to `ExportFormat` and a `src/lib/export/bmp.ts` writer (BITMAPFILEHEADER +
BITMAPINFOHEADER; 32-bit BI_BITFIELDS if you keep alpha, 24-bit BI_RGB if you flatten — pick one
and justify it in a comment, bottom-up row order, 4-byte row padding).

Wire the four `encode.ts` spots the union forces (`exportMimeType`, `exportExtension`,
`blobMatchesExportFormat` magic bytes `42 4D`, and the encode dispatch) plus the dialog's format
list. Note `encodePixelsToBlob` already supports a `scale` option — the writer receives
already-scaled pixels; do not re-implement scaling.

Alpha decision is load-bearing: BMP alpha support is inconsistent across consumers. Recommended:
**24-bit, flattened onto the export matte** (the dialog already has matte/flatten machinery), with
the reason in the file's doc comment. Tests: header bytes, row padding at widths ≡ 1,2,3 (mod 4),
round-trip through the browser's own decoder if available in jsdom, matte flattening.

> **DEVIATION (implementation, 2026-08-04):** The claim that the BMP union addition
> forces only four `encode.ts` spots plus the dialog list was incomplete. Persisted
> export presets (`src/lib/export/workspace.ts`), export summaries and filename
> normalization (`src/lib/export/summary.ts`, `src/ui/layout/MenuBar.tsx`), and the
> dialog's quality/matte controls also contain closed format logic. A1 updates those
> export-facing seams so a saved BMP preset remains BMP, filenames do not accumulate
> extensions, and alpha flattening is visible and deterministic. No `CanvasView.tsx`
> clipboard path is changed.

## Chunk A2 — PDF export

Add `'pdf'`. `src/lib/export/pdf.ts` assembles: header, Catalog, Pages, one Page whose MediaBox is
the image size **in points** (`px / 72 * 72` at 72 dpi, or honor a dpi field if you add one —
state which), a Contents stream drawing the image XObject full-bleed, the image XObject itself,
then the xref table and trailer with correct byte offsets.

Constraints:
- **Embed, don't re-encode twice.** For JPEG source data use `/DCTDecode` with the JPEG bytes
  verbatim; for lossless use `/FlateDecode` (`CompressionStream('deflate')` is available in the
  browser; feature-detect and fall back to stored/raw if absent — never ship a silent failure).
- **Alpha**: PDF image XObjects carry alpha via an `/SMask`. Either implement the SMask or flatten
  onto the matte — implementing SMask is preferred; if you flatten, say so in the UI copy and the
  report, because "my transparency vanished" is a user-visible surprise.
- xref offsets are the classic bug source: compute them from the actual emitted byte lengths, and
  unit-test that every offset in the table points at the `N 0 obj` it claims to.
- `blobMatchesExportFormat` checks `%PDF-`.

Tests: structural (object count, xref offsets correct, trailer `/Root` resolves), MediaBox matches
pixel dimensions, DCTDecode path embeds the exact JPEG bytes, deflate fallback path.

> **DEVIATION (implementation, 2026-08-04):** The current export boundary provides
> the final compositor RGBA raster, not pre-existing compressed “JPEG source data.”
> For an opaque PDF, A2 therefore asks the existing browser encoder to prepare the
> final scaled/matted JPEG exactly once and embeds those exact returned bytes behind
> `/DCTDecode`; a transparent PDF takes the lossless RGB + `/SMask` path. The same
> closed-format helpers and persisted-preset parser identified in A1 also require
> PDF recognition. This keeps scaling, matte choice, and receipts coherent without
> adding a second codec pass or widening automation authority.

## Chunk A3 — Copyright / authorship metadata

Add an optional metadata block to `ExportOptions` — keep it small and honest:
`{ author?: string; copyright?: string; description?: string }`. **No location, no camera data,
no timestamps by default** — this is a privacy surface, and AGENTS.md's posture is that nothing
leaves the device unasked. Empty/omitted fields must emit **no** metadata chunk at all.

Per-format handling (byte-splicing; each needs its own test):
- **PNG** — `tEXt` (Latin-1) or `iTXt` (UTF-8) chunks with keywords `Author`, `Copyright`,
  `Description`, spliced after `IHDR`, with a correct CRC32 per chunk.
- **JPEG** — an `APP1` XMP packet (`http://ns.adobe.com/xap/1.0/\0` + RDF) inserted after `SOI`.
  Prefer XMP over a hand-rolled EXIF IFD; EXIF's offset arithmetic is far more fragile.
- **TIFF** — the writer is yours already: add the `Artist` (315) and `Copyright` (33432) tags.
- **PDF** — the trailer `/Info` dictionary (and optionally XMP); do this in the same lane since
  A2 built the writer.
- **WebP / AVIF / BMP** — out of scope; the dialog must **disable or clearly mark** the metadata
  fields for formats that will not carry them rather than silently dropping user input.

The last point is the one that makes this chunk worth doing properly: silently discarding a
copyright the user typed is worse than not offering the field.

> **DEVIATION (implementation, 2026-08-04):** The encoder type is
> `EncodeOptions`, not `ExportOptions`, and adding metadata there alone would not
> reach a real download. A3 therefore adds a human-UI-only canvas export request
> in `CanvasActionsContext.tsx` and the existing `CanvasView.tsx` export path,
> while leaving automation's `ExportRequest`, format allowlists, receipts, and
> reviewed authority unchanged; no clipboard path is touched. JPEG XMP is placed
> after leading APP0/APP14/Exif segments so identification and Exif markers remain
> first, rather than literally inserting immediately after SOI. TIFF's baseline ASCII tags
> cannot losslessly hold arbitrary Unicode, so exact UTF-8 values are carried in
> XMP tag 700 and legacy ImageDescription/Artist/Copyright tags are also emitted
> when their respective value is 7-bit ASCII. Description maps to TIFF tag 270.
> The preflight claim of no `exif|xmp` matches under `src/lib` was also too broad:
> generated-reference validation recognizes metadata but no existing export path
> writes it. These changes preserve byte-exact metadata and keep unsupported
> formats fail-closed without broadening agent authority.

## File ownership

`src/lib/export/**`, `src/ui/dialogs/ExportDialog.tsx`, and the export rows of
`src/lib/automation/recipe/editorCommandCatalogPin.ts` if new commands appear. Do **not** touch
`CanvasView.tsx`'s clipboard paths (Lane D owns those) or `MenuBar.tsx` beyond what the dialog
requires.

## Acceptance

- `npm run typecheck`, `npm run build` clean; full `npx vitest run` green.
- New pure-function tests per chunk as described (the export writers are the easiest code in the
  project to test properly — no excuses for shallow coverage).
- `npm run test:e2e` green; if you add a spec, it must match an existing project `testMatch`.
- `npm run docs:check`, `npm run automation:check`, `npm run automation:artifacts:check` green.
- **Real-consumer check, not just unit tests**: open each exported file in an actual viewer
  (Preview.app / a browser) and confirm it renders — a structurally-valid-by-our-tests PDF that
  no reader opens is a failed lane. Report which viewer you used.
- `CHANGELOG.md` entry under `[Unreleased]` (user-visible file-format change).

## Report

Per chunk: bytes written vs. spec references, the alpha/dpi decisions you made and why, which
viewers opened the output, and any format where metadata is deliberately not carried.
