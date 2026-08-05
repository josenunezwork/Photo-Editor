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

## DEVIATIONS
(record here)
