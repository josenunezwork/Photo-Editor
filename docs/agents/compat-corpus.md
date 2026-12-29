# File compatibility corpus and bench

The bench answers one question: of the file formats people bring to a project, what share opens and
exports correctly through the editor's real project folder import? It scores a committed corpus of
real-format files against expectations from colour math, not from what the editor produces today.

## Run it

```bash
npx vite-node scripts/bench/compat/run.ts                 # score, print table, write a receipt
npx vite-node scripts/bench/compat/run.ts -- --only png-iccp-p3.png
npx vite-node scripts/bench/compat/run.ts -- --baseline   # also refresh docs/bench/compat/baseline.json
```

The runner starts a Vite dev server of the checkout with the app's own `vite.config.ts` on a free port
(`strictPort`), opens headless Chromium with the shared GPU launch options, drives the editor modules
with `page.evaluate`, and stops both when it ends. It takes about two minutes for 66 files on two
surfaces. Receipts go to `.tmp/bench/compat/receipt-<time>.json`. The committed baseline is
[`docs/bench/compat/baseline.json`](../bench/compat/baseline.json); its `commit` field names the
editor code it measured.

## What counts

- **Opens:** `isIngestableFileName` accepts the name, `ingestFilesToProject` adds a project photo with
  the expected size (after EXIF orientation), and the photo's full-size pixels match the expected
  sample values. Layered containers must also keep at least their expected number of layers.
- **Exports:** `exportConfiguredProjectPhotoDetailed` (the project batch export) writes PNG and JPEG
  (quality 90) that, decoded again by pngjs and jpeg-js, match the same samples. JPEG export is not
  checked on translucent samples, since it flattens them.
- **Fails safely:** a file whose manifest outcome is `refuse` (empty, truncated) passes only when
  nothing is added to the project and the import gives a reason, or the name is not admitted. An
  `open-or-refuse` file (a format the editor may legitimately not support, such as JPEG XL) passes
  either by opening correctly or by failing safely.
- `SCORE` is files that pass, over all files. `OPENS` is files that open. `FAILS-SAFELY` counts the
  passes that were safe refusals.
- Images above 16 megapixels come back from the page as their top-left 512x512 crop plus their real
  size, so the bench never ships hundreds of MB through `page.evaluate`. The 96 MP file keeps its chart
  in that corner.

Two surfaces are scored:

| Surface | When it happens | Where the photo is decoded |
| --- | --- | --- |
| `handle` (headline) | Chromium folder pick or drop in Project Detail | `openImageFile` / `readLinkedLayeredFileComposite` when opened; `decodeProjectPhoto` when exported |
| `snapshot` | Drop or picker without a file handle | Ingest decodes and stores full pixels; export reads the stored composite |

The batch CLI has no separate Node decoder. `scripts/catalogue/methodRun.ts` admits only
`.png/.jpg/.jpeg/.webp` and decodes inside headless Chromium via `scripts/catalogue/editorSession.ts`,
so the browser surfaces cover it.

## Failure classes

Each failing file gets the first class that applies, in this order: `skipped-extension`,
`decode-error`, `wrong-dimensions` / `wrong-orientation` (size swapped, or pixels match the chart
turned 180 degrees), `alpha-lost`, `wrong-colour`, `layers-lost`, then `export-error` and
`export-mismatch`. Files expected to be refused fail as `accepted-invalid` (the import added a photo)
or `unsafe-failure` (no reason given, or the harness timed out or crashed).

## Tolerance

Colour is compared with CIEDE2000 on the mean of a 5x5 window at each patch centre; alpha with an
absolute 0..255 delta. Colour is not compared where the expected alpha is below 64. Limits per file:
lossless 1.5, colour-managed lossless 2, JPEG q95 3, lossy HEIC/AVIF/WebP 4 (alpha 3, or 8 for lossy).
CIEDE2000 keeps codec noise below the limit and a missed profile above it: ignoring a Display P3 tag
costs about 4 on pure red and more on green; ignoring Adobe RGB or ProPhoto costs more. A per-channel
delta would not: 8-bit ProPhoto cyan legitimately round-trips 26 steps off in the red channel (0.2
CIEDE2000).

## The corpus

`tests/fixtures/compat/` holds 66 files (about 4 MB; keep it under 12 MB) made from a procedural
240x160 chart: saturated patches, a grey ramp, a gradient, text-like edges, mid-tones and an alpha
ramp. It is never made from a photograph. `manifest.json` (version 2) lists each file, the tool that
made it, the expected outcome, size, sRGB samples and limits, and the tool versions. The committed
files are the source of truth.

Round 2 added the files people bring that round 1 did not cover: ICC v4 (parametric curves) and cICP
tags, 16-bit ProPhoto PNG and TIFF, Adobe RGB TIFF, 32-bit float TIFF and PSD (linear light, tagged
with a linear sRGB profile), a grey JPEG with a gamma 2.2 profile, JPEG XL, animated WebP and APNG
(first frame expected), a PSD with smart-object, text and adjustment layers (its composite is computed
from the layers in the generator), a TIFF with Photoshop layers, an XMP-only orientation, a 12000x8000
JPEG, 1x1 and 3x2 images, empty and truncated files, content under the wrong extension, and Unicode
and emoji names (NFC). Two expectations are judgements, recorded in
`docs/adr/0217-draft-adr-compatibility-corpus-round-2-refusals-as-an.md`: an XMP `tiff:Orientation` without Exif is honoured, and a TIFF's
Photoshop layers are kept.

Regenerate only to change the corpus, and review the manifest diff:

```bash
npx vite-node scripts/bench/compat/makeCorpus.ts
```

It needs `cjpeg`, `tiffcp`, `heif-enc`, `avifenc`, `cwebp`, `img2webp`, `cjxl` and Python 3 with Pillow (`COMPAT_PYTHON`
picks the interpreter). Output is byte-identical between runs with the same tool versions. The wide-gamut ICC profiles
are written from the colour math in `scripts/bench/compat/colour.ts`, so no vendor profile is
embedded. Expected values never come from the editor's output; an independent check through Pillow and
LittleCMS (ICC files) and libtiff (TIFF structure) agreed with them when round 2 was made. CMYK files are untagged; the expected result is naive CMYK to RGB.

## What a Photoshop file holds, thing by thing

`photoshopFeatures.ts` makes one small file per blend mode, mask, fill, adjustment, effect and color mode (`photoshopCases.ts`), draws
it from its layers with our reader and renderer, and compares with the flattened picture in the file. `--python <python>` adds
psd-tools as an independent judge, `--dir <folder>` does the same for files of your own, whose flattened picture is the truth.
`photoshopLoad.ts` measures time and memory at 24 megapixels. psd-tools needs scipy to draw soft effects, gradients, curves and
hue/saturation; without it those files have no judge.

```bash
npx vite-node scripts/bench/compat/photoshopFeatures.ts -- --python <python with psd-tools>
npx vite-node scripts/bench/compat/photoshopLoad.ts -- --layers 5,30,100
```

## Changing the bench

- Pure parts (colour math, manifest validation, classification, scoring) have unit tests in
  `scripts/bench/compat/*.test.ts`.
- `harness.ts` runs in the page and must stay self-contained; it decodes nothing itself.
- Add a format by adding a builder in `makeCorpus.ts`, regenerating, and re-running with `--baseline`
  once the change that makes it pass has landed.
