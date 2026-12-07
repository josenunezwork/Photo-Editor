# File formats loop

Goal: people can open the image files they actually have. Each round scores the corpus, fixes the
biggest gaps, scores again and updates this page.

## Corpus

`tests/fixtures/formats/` holds small synthetic files (a 64×48 four-colour quadrant pattern, never
a photograph), regenerated on macOS with:

```bash
npx vite-node scripts/formats/makeCorpus.ts
```

The pattern and the per-file expectations (tolerance, layer count) are in
`scripts/formats/pattern.ts`. Files: PNG 8-bit, PNG 16-bit, PNG with Display P3, JPEG sRGB, JPEG
stored portrait with EXIF orientation 6, JPEG Adobe RGB, JPEG CMYK, lossless WebP, AVIF, HEIC,
TIFF uncompressed, TIFF LZW, TIFF CMYK, and a two-layer PSD. The landscape size makes a dropped
orientation visible; the quadrant colours make a flip visible.

## Scorer

```bash
npx vite-node scripts/formats/score.ts
```

Starts a Vite dev server of the checkout on a free port, drives the editor's own open path in
headless Chromium (`channel: 'chromium'`) the way File > Open and a canvas drop route a file
(PSD through the lazy PSD loader, everything else through `isSupportedImageFile` and
`openImageFile`), and checks size, orientation, pixels at the quadrant centres, PSD layer count
and a PNG export that is opened again. Prints one line per file and `SCORE <passed>/<total>`.
Verdicts are pure (`scripts/formats/judge.ts`).

The project folder import has its own, larger bench: `scripts/bench/compat/run.ts` over
`tests/fixtures/compat/` (see `docs/bench/compat/baseline.json`).

## How unsupported formats open

`src/lib/image/foreignImageFormat.ts` sniffs HEIC/HEIF and TIFF from the first bytes and, only
then, lazily imports `src/lib/image/foreignImageDecode.ts`, which decodes to a lossless PNG of the
same name. `openImageFile` and the place probe then treat it like any PNG. Provenance keeps the
original file's name, type and bytes.

- HEIC/HEIF: `libheif-js` (libheif, LGPL-3.0, WebAssembly). Not AGPL. Lazy chunk, about 0.7 MB
  gzip; loaded only when a HEIC file is opened.
- TIFF: `utif2` (MIT). First page; orientation tag applied; an RGB TIFF's ICC profile is carried
  into the PNG so the normal colour path converts it.
- PSD was already supported (`ag-psd`, MIT) and opens as layers.

## Score history

| Date | Round | Score | Notes |
| --- | --- | --- | --- |
| 2026-12-06 | 1, baseline | 10/14 | HEIC and all three TIFFs fail to decode in Chromium |
| 2026-12-06 | 1, after fix | 14/14 | HEIC via libheif, TIFF via utif2 |

The decoders also open every HEIC and TIFF in `tests/fixtures/compat/` (8/10-bit HEIC; 8/16-bit,
LZW, deflate, alpha, CMYK and multipage TIFF) at the right size in a Node probe.

## Next failures, ranked

1. Project folder import still skips `.heic`, `.tif`, `.tiff`, `.avif`, `.gif`, `.bmp` by
   extension (`classifyFileName` in `src/lib/library/bulkIngest.ts`, plus a copy in
   `src/ui/hub/ProjectsSection.tsx`); the compat bench scores 17 such files as skipped.
   The decode already works through `openImageFile`, so this is the extension lists.
2. HEIC colour: iPhone HEICs are Display P3; libheif-js returns RGB without the profile, so they
   open as if sRGB (slightly dull). Read the nclx/ICC and tag the PNG.
3. CMYK TIFF uses a naive conversion without the embedded profile (error 29 on the corpus, CMYK
   JPEG through Chromium is 16). Same for CMYK PSD, which is still refused (compat bench).
4. PSB and CMYK PSD fail to open (compat bench `decode-error`).
5. GIF and BMP: Chromium decodes them, but `isSupportedImageFile` only admits them by MIME type.
6. Ask and other AI-surface pickers still accept only `image/*` or PNG/JPEG/WebP; they decode
   with `createImageBitmap` directly and would need `toBrowserDecodableImageFile` first.
7. Bundle: the HEIC chunk inlines the wasm as base64; loading `libheif.wasm` as a separate asset
   would save about a third of its transfer.
