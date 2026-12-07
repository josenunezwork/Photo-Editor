# ADR 0218 — Draft ADR: one single-image file list, and an in-repo TIFF decoder

Status: draft (lane compat-r1, 2026-12-06)

## Context

The compatibility bench (`draft-compatcorpus.md`) scored 22/41. In 17 of the 19 failures the file was
refused by name before any decoder saw it. Four hand-kept lists decided which names were admitted:
project import (`bulkIngest.classifyFileName`), the editor's open routing (`CanvasView.isOpenableFileName`),
the project screen's picker and the batch CLI (`methodRun.isSupportedInput`). Chromium already decodes
GIF, BMP and AVIF. Nothing in the editor decoded TIFF.

## Decision

- `src/lib/image/openableImageFile.ts` is the one list of single-image extensions: `.png .jpg .jpeg .jpe
  .webp .gif .bmp .avif` (browser-decoded) and `.tif .tiff` (decoded by the editor). It is matched in any
  letter case. Layered and project formats keep their own routing in each caller. The module has no
  imports, so it costs nothing in the entry chunk.
- The batch CLI admits only the part of that list its decoder reads. `scripts/marketplaceBatch/decode.ts`
  sniffs JPEG, PNG and WebP bytes, so the CLI gains `.jpe` and nothing else this round. Admitting TIFF,
  GIF, BMP or AVIF there without a decoder would replace today's clean `unsupported-input-format` hold
  with decode failures in the middle of a run.
- TIFF is decoded by `src/lib/image/tiffDecoder.ts`: pure TypeScript, no DOM, no new dependency (fflate
  for Deflate). It is only reached through dynamic `import()`. It reads the first page of a baseline TIFF:
  strips or tiles, chunky or planar, no compression, LZW, Deflate or PackBits, the horizontal predictor,
  8- and 16-bit samples (1/2/4-bit for greyscale and palette), greyscale, RGB, palette, CMYK, alpha
  (associated or unassociated) and Orientation.
  - The output is the payload the PNG path gives: straight 8-bit RGBA. A 16-bit sample becomes
    `round(v × 255 / 65535)`. The editor's PNG decoder also produces 8-bit surfaces only; 16-bit PNG
    goes through the browser.
  - CMYK uses the naive device conversion `R = (255 − C)(255 − K) / 255`. The editor has no CMYK
    conversion of its own (the browser decodes CMYK JPEG), and the corpus expects the naive result for
    an untagged CMYK TIFF. An embedded ICC profile in a TIFF is not applied yet.
  - An unspecified extra sample is read as unassociated alpha, as GIMP does by default.
  - Corrupt input throws `TiffDecodeError` (`not-tiff`, `truncated`, `corrupt`, `unsupported`,
    `too-large`). Every chunk is checked against the file length and the codec's largest possible
    expansion before any pixel buffer is allocated.
- A linked (file-handle) TIFF is answered by `readLinkedLayeredFileComposite`, the existing fallback that
  batch export and grid previews already use when the browser cannot decode a file.
- AVIF always declares colour, so it goes through the sRGB canvas normalisation. Its pixels are read back
  with `getImageData` (straight alpha) rather than handed over as the canvas's premultiplied bitmap. With
  the bitmap, a 25%-alpha pixel showed at about a quarter of its brightness (ΔE 40 in the bench). Other
  formats keep their existing path byte for byte.

## Consequences

- The handle surface goes from 22/41 to 37/41 and the snapshot surface from 22/41 to 37/41. No file that
  passed before regressed. What remains: HEIC/HEIF (needs a WASM decoder), CMYK PSD and PSB.
- The hub's own copy of the list (`src/ui/hub/ProjectsSection.tsx`, filtering drops on the hub) still
  lists the old extensions. It should call `isIngestableFileName`.
- Tagged PNG and WebP sources with alpha that miss the exact PNG path probably share the premultiplied
  readback defect fixed here for AVIF. That needs its own measured change.
