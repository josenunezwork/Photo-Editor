# IMP17 Lane E — print/metadata exit (sweep B4)

Read `.codex/imp17-common.md` + `AGENTS.md` first. Brief: `imp17-sweep-brief.md` §B4.

## Owned surface
`src/lib/export/**` (the flat writers: PDF, TIFF, BMP, PNG + `EncodeOptions`), the import
density read in `src/lib/image/**` (open path), and the minimal ExportDialog plumbing needed
to pass `resolution` through. Nothing else in the dialogs.

## Work items (re-verify anchors first)
1. `Document.dpi` is user-set, advertised (USER_GUIDE), round-trips all three project formats,
   and reaches ZERO flat exports. Thread `resolution` through `EncodeOptions` into:
   - **PDF**: page geometry from dpi — today hardcoded 1 px = 1 pt, so the 2550×3300 "Print"
     preset exports a 35×46-inch page. Target: @300 dpi ⇒ 8.5×11 in MediaBox.
   - **TIFF**: tags 282/283 (XResolution/YResolution) + 296 (ResolutionUnit) — you must add
     the missing `TYPE_RATIONAL` constant to the writer.
   - **BMP**: real pelsPerMeter (currently an actively false 72-DPI constant).
   - **PNG**: pHYs chunk (the fourth flat writer — the sweep verified the other three;
     confirm the writer shape before assuming).
   - **Import**: read density on open (TIFF/PNG/BMP/JPEG where present) into `Document.dpi`.
2. Cheap color tags while there: TIFF ICC (tag 34675, sRGB) and PDF ICCBased sRGB output
   intent. Import-side ICC conversion stays OUT of scope (documented sRGB boundary, already
   warned at open — brief refuted that complaint).
3. PDF byte-exact tests + the qpdf guarantee: regenerate deliberately, never loosen. Write
   round-trip unit tests for density (unrun).

## Anchor re-verification (2026-08-05, against `imp17-e` at 4bf55bf)

Every §B4 anchor was re-opened before any edit. All of the substantive findings still hold:

- `Document.dpi` is user-set (`src/lib/emptyCanvas.ts:39` `DEFAULT_DPI = 72`, `documentSetupSummary`),
  advertised at `docs/USER_GUIDE.md:69` **exactly as cited**, and round-trips `gimpshop` /
  `openRaster` / `photoshop`.
- PDF geometry was hardcoded 1 px = 1 pt (`pdf.ts` MediaBox and `cm` matrix both took raw pixel
  counts; the doc comment said "fixed at 72 DPI"). The "Print" preset is `documentPresets.ts:11`
  `{ label: 'Print', width: 2550, height: 3300 }`, so it did export a 35x46-inch page.
- TIFF omitted 282/283/296 and had only `TYPE_BYTE/ASCII/SHORT/LONG` — the missing
  `TYPE_RATIONAL` the brief flagged is real.
- BMP wrote `PIXELS_PER_METER_72_DPI = 2_835` unconditionally.
- Import read the ICC profile but never a density.
- The refuted ICC complaint: `open.ts:300` is still the embedded-profile warning, at that exact
  line. Import-side conversion stayed out of scope.

Two anchors drifted:

- **PNG has no writer.** PNG and JPEG are produced by the browser canvas encoder, not by a
  fourth flat writer. `pHYs` therefore ships as post-encode chunk surgery in `metadata.ts`,
  beside the existing `iTXt` splice. (The spec's "confirm the writer shape before assuming"
  was warranted.)
- **There is no qpdf gate to regenerate.** No qpdf/Ghostscript check exists anywhere in the
  repo; the "guarantee" is the PLAN.md:5703 record of a manual IMP14 Lane A verification. The
  automated proxy is `pdf.test.ts`'s exact-xref/MediaBox structure assertions, which were
  extended (ICC object numbering, density geometry) and never loosened.

## DEVIATIONS

1. **JPEG added beyond the four listed containers.** Work item 1 enumerates PDF/TIFF/BMP/PNG for
   export but asks import to read JPEG density. Writing a density we can read back but never
   write would be indefensible, and JPEG is the dominant photo export, so `embedJpegPixelDensity`
   patches (or inserts) the JFIF APP0. JFIF densities are `uint16`, so a fractional dpi is
   rounded to whole dots per inch; TIFF and PDF still carry the exact value.
2. **"PDF ICCBased sRGB output intent" shipped as an ICCBased colour space, not an
   `/OutputIntents` entry.** Every `/OutputIntents` subtype (`GTS_PDFA1`, `GTS_PDFX`) is a
   conformance claim for PDF/A or PDF/X, which these files are not, and a false claim is worse
   than none. The ICCBased colour space on the image XObject and the transparency group is what
   actually tells a reader how to interpret the samples — and matches the brief's own wording
   ("PDF ICCBased sRGB").
3. **The sRGB profile is generated, not vendored.** No ICC binary existed in the repo and
   shipping a licensed blob was not on the table, so `src/lib/export/srgbProfile.ts` assembles a
   minimal ICC v2.1 matrix/TRC profile: D50-adapted sRGB primaries, the Bradford `chad` matrix,
   and a 1024-entry curve sampled from the exact sRGB transfer function (not a 2.2 gamma). It is
   ~2.5 KB, fully fixed (no timestamp, no machine identity), shared by TIFF 34675 and PDF
   `/ICCBased`, and lazily imported so the builder stays off the eager entry path.
4. **`scale` and `resolution` are independent.** Scaling resamples the pixel grid and leaves the
   density alone, so a 50% export of a 300 dpi Print document is 1275x1650 px on a 4.25x5.5 in
   page. This matches how resampling behaves elsewhere in the editor and is documented on
   `EncodeOptions.resolution`.
5. **Three lines outside the owned surface.** `MenuBar.tsx` passes `documentDpi` into
   `ExportDialog` (a prop cannot originate anywhere else), and `CanvasView.tsx` passes
   `resolution: currentDocument.dpi` at the two real export sites (`runCompositeExport` and the
   reviewed/agent export). Without them the whole lane is inert.
6. **Two tests deliberately regenerated, none loosened.** `tiff.test.ts`'s baseline tag list goes
   10 -> 13 tags with the recomputed strip offset (282/283/296 are baseline-*required*, so they
   are written for every file, default included), and `encode.test.ts`'s `/Info 6 0 R` becomes
   `/Info 7 0 R` because the ICC stream is now object 6. Both are structural consequences, and
   both assertions became stricter, not weaker.
7. **Import keeps the authored density when the raster is downscaled** to fit the GPU texture
   limit. The printed size then changes, consistent with resampling elsewhere, and the resize
   already surfaces its own warning.
8. **The ExportDialog PNG fast-path estimate now understates by 21 bytes** (the `pHYs` chunk),
   because it reuses the snapshot blob's size when unscaled and metadata-free. Forcing a full
   decode + re-encode on every PNG preview to recover 21 bytes of an estimate was not worth it.
9. **The JPEG the PDF flatten path encodes is deliberately not density-stamped.** The PDF page
   box is the authoritative physical size and readers ignore a JFIF density inside a DCTDecode
   stream; leaving it out also keeps that path byte-identical.
