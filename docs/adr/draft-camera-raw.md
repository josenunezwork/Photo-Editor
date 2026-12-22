# ADR draft: camera RAW opens in the editor (DNG, NEF, ARW)

Status: draft (lane camera-raw, 2026-12-22). Decided by the lane under the task's delegation. Amends ADR 0262 (the
in-repo RAW decoder) and ADR 0011 (its `raw-wasm/` root and its reviewed-codec rule).

## Context

ADR 0262 gave the catalogue CLI a DNG decoder and left "the activation step" for the page: serving the binary and
listing `.dng` in the pickers. Nobody took it, so the page asked for a file the build never emitted and told people to
convert. Nothing was wrong with the plan; it was unfinished.

The decoder had also only been proven on generated files. On camera files it had defects: a monochrome sensor came out
solid red, blown highlights turned pink, the default crop and baseline exposure were ignored, and a DNG whose lossless
JPEG used a predictor other than 1 could not be read.

## Decision

- **DNG has its own reader** (`native/raw-wasm/src/dng.rs`, `ljpeg.rs`): both byte orders, tiles and strips,
  8 to 16 bits, lossless JPEG with all predictors, linearization table, black level per position, lens-shading gain
  maps, active area and default crop, as-shot white balance, baseline exposure, monochrome sensors. rawloader stays for
  the other containers.
- **NEF and ARW are admitted**, each opened from one real camera (Nikon 1 J2, Sony ILCE-7SM2). rawloader knows a fixed
  list of cameras; one it does not know is refused. The makers' reduced-size variants are refused.
- **Everything else stays refused**: lossy, JPEG XL and floating-point DNG; CR2, whose small-RAW variant came out with
  wrong colour; CR3, ORF, RW2, RAF and PEF, never tried on a real file.
- **The app opens a finished picture** (`decode_raw_photo`): highlights clipped to white after white balance, baseline
  exposure, and one fixed tone curve. The curve is not fitted to each photo, so a set shot alike stays alike. The plain
  colorimetric rendering stays for the colour tests. The CLI uses the finished picture too, so one photo looks the same
  in both; DNG results from the CLI therefore change.
- **Ratio-Corrected Demosaicing** is used for opening: 0.1 to 0.4 s more than bilinear on 10 to 16 MP files, without
  its zipper edges.
- **8 bits per channel**, like every other photo the editor opens. The 16-bit float decode has no caller on the page.
- **The binary ships as a lazy module** in `heic-lazy/`, under a content-hashed name, with its own budget
  (`raw-decode`, a reviewed codec: about 1,045 kB raw, 275 kB gzip). It is fetched when the first RAW opens and is
  `online-once` offline, not a background download, because most people never open a RAW. The `raw-wasm/` root keeps its
  zero budget.
- **A RAW whose decoder cannot be fetched is refused**, asking for a connection. It used to fall through to the TIFF
  decoder, which would open the small preview as if it were the photo.
- **Unsupported, damaged, too large and not downloaded** each have their own notice.

- **Licence.** rawloader (LGPL-2.1) is accepted on the terms ADR 0011 accepted libheif (LGPL-3.0) on 2026-12-15: a
  reviewed codec, shipped as its own replaceable file that anyone can rebuild from the crate here. About names the
  library, links its source and its licence, and `native/raw-wasm/` holds the NOTICE and the licence text.
- **The person is told** that a RAW was developed to 8 bits with the camera's white balance, once a session, in the
  notice the editor already uses for what an image lost on opening.
- **A RAW kind the decoder does not read is refused before any decoder runs** (`rawTiff.ts`), so its thumbnail never
  opens as the photo. A file that is a DNG inside is decoded as one under any name.

ADR 0262 asked for the result to be judged on real DNGs of 12 megapixels or more from several cameras. It was, outside a
browser, on five cameras' DNGs (iPhone 6s, Ricoh GR, Pentax K-01, a DJI drone and a Leica Monochrom), beside each
camera's own JPEG.

## Consequences

- The colour filter pattern and black levels start at the active area's corner, as the DNG specification says. Two
  tests assumed the sensor's corner; their references were corrected, not their thresholds.
- Decoding stays on the device. The size limit is that of every other decoded photo, 67 megapixels.
- To admit another camera format, open a real file from it, compare it with the camera's own JPEG, then add its
  container to `isDecodedRawContainer` and its extension to `RAW_DECODED_EXTENSIONS`.
- Project tools that hand the linked file straight to the browser (culling's large preview, version review, photo
  measurements, brand-mark search, Ask's set reads) get no picture from a RAW, as they already get none from a HEIC in
  a browser without HEIC support. Routing them through the shared converter is separate work covering both formats.
