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
with `page.evaluate`, and stops both when it ends. It takes about two minutes for 41 files on two
surfaces. Receipts go to `.tmp/bench/compat/receipt-<time>.json`. The committed baseline is
[`docs/bench/compat/baseline.json`](../bench/compat/baseline.json).

## What counts

- **Opens:** `isIngestableFileName` accepts the name, `ingestFilesToProject` adds a project photo with
  the expected size (after EXIF orientation), and the photo's full-size pixels match the expected
  sample values. Layered containers must also keep at least their expected number of layers.
- **Exports:** `exportConfiguredProjectPhotoDetailed` (the project batch export) writes PNG and JPEG
  (quality 90) that, decoded again by pngjs and jpeg-js, match the same samples. JPEG export is not
  checked on translucent samples, since it flattens them.
- `SCORE` is files that pass both, over all files. `OPENS` is files that open.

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
`export-mismatch`.

## Tolerance

Colour is compared with CIEDE2000 on the mean of a 5x5 window at each patch centre; alpha with an
absolute 0..255 delta. Colour is not compared where the expected alpha is below 64. Limits per file:
lossless 1.5, colour-managed lossless 2, JPEG q95 3, lossy HEIC/AVIF/WebP 4 (alpha 3, or 8 for lossy).
CIEDE2000 keeps codec noise below the limit and a missed profile above it: ignoring a Display P3 tag
costs about 4 on pure red and more on green; ignoring Adobe RGB or ProPhoto costs more. A per-channel
delta would not: 8-bit ProPhoto cyan legitimately round-trips 26 steps off in the red channel (0.2
CIEDE2000).

## The corpus

`tests/fixtures/compat/` holds 41 files (about 2 MB) made from a procedural 240x160 chart: saturated
patches, a grey ramp, a gradient, text-like edges, mid-tones and an alpha ramp. It is never made from
a photograph. `manifest.json` lists each file, the tool that made it, the expected size, expected sRGB
samples and limits, and the tool versions. The committed files are the source of truth.

Regenerate only to change the corpus, and review the manifest diff:

```bash
npx vite-node scripts/bench/compat/makeCorpus.ts
```

It needs `cjpeg`, `tiffcp`, `heif-enc`, `avifenc`, `cwebp` and Python 3 with Pillow (`COMPAT_PYTHON`
picks the interpreter). Output is byte-identical between runs with the same tool versions. The wide-gamut ICC profiles
are written from the colour math in `scripts/bench/compat/colour.ts`, so no vendor profile is
embedded. CMYK files are untagged; the expected result is naive CMYK to RGB.

## Changing the bench

- Pure parts (colour math, manifest validation, classification, scoring) have unit tests in
  `scripts/bench/compat/*.test.ts`.
- `harness.ts` runs in the page and must stay self-contained; it decodes nothing itself.
- Add a format by adding a builder in `makeCorpus.ts`, regenerating, and re-running with `--baseline`
  once the change that makes it pass has landed.
