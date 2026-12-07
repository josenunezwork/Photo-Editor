# ADR 0217 — Draft ADR: compatibility corpus round 2, refusals as an outcome

Status: draft (lane compat-corpus2), 2026-12-06.

## Context

The file compatibility corpus (`tests/fixtures/compat/`, bench in `scripts/bench/compat/`) scored 37/41
after round 1. It needed the files people actually bring, including files no editor can open.

## Decisions

1. **A safe refusal is a pass for files that cannot be opened.** Manifest version 2 adds
   `expected.outcome`: `open` (default), `open-or-refuse` (JPEG XL: support is optional) and `refuse`
   (empty or truncated files). A refusal is safe when nothing is added to the project and the import
   gives a reason, or the name is not admitted. Adding a photo from a broken file is
   `accepted-invalid`; a silent refusal or a harness timeout is `unsafe-failure`. Safe refusals count
   in `SCORE` and are reported as `FAILS-SAFELY`.
2. **XMP-only orientation is honoured.** `jpeg-xmp-orient6.jpg` has `tiff:Orientation` 6 in XMP and no
   Exif. The metadata says the image displays rotated, so the expected display is rotated. Browsers
   read only Exif, so this is a decision, not a fact about decoders; drop the file if the owner prefers
   Exif-only behaviour.
3. **A TIFF's Photoshop layers are expected to survive** (`minLayers: 2`), as they do in GIMP and
   Photoshop. Flattening to the composite scores `layers-lost`.
4. **Float files carry a linear sRGB profile** so their expected colour follows from colour math
   rather than from a convention about untagged float data.
5. **Very large images are cropped in the page** (above 16 MP, top-left 512x512 plus the real size)
   so the bench measures the editor rather than the harness's transfer limits.
6. **The committed baseline measures round 1's code** (`cx/compat-r1`, `7f41090bb`), the state main
   will be in once both land; the receipt's `commit` field records it.
