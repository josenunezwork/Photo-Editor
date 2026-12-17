# ADR 0266 — A faster, exact JPEG decoder for the CLI and Method pipelines

## Status

Draft 2026-12-11 (lane w-turbo2, building on lane w-turbodecode).

## Context

The command-line and Method pipelines (`scripts/**`, Node only) decode every JPEG source with the vendored jpeg-js in
`decodeSource` (`scripts/marketplaceBatch/decode.ts`). It is the slowest step of decoding: about 40 ms per 1 MP photo and
about 660 ms per 12 MP photo.

Lane w-turbodecode measured two replacements: the libjpeg-turbo Node-API add-on `@julusian/jpeg-turbo` and mozjpeg's
decoder compiled to WASM (`@jsquash/jpeg`). Lane w-turbo2 compared both with Pillow's libjpeg-turbo 8.0 decode, the
reference that browsers also follow, on the 43 named development mailbox photos:

| Decoder | Mean channel delta to Pillow | Pure-white pixels moved off 255 | Median decode, 1 MP |
|---|---|---|---|
| jpeg-js | 0.105 | 34,241 | 40 ms |
| mozjpeg WASM | 0 (bit-exact) | 0 | 9 ms |
| libjpeg-turbo add-on | 0.912 | 27,998,294 | 2 ms |

The add-on hard-codes `TJFLAG_FASTDCT` in its decompress call. That inexact IDCT turns almost every pure-white backdrop
pixel into 254, and there is no option to change it.

## Decision

`decodeSource` decodes JPEG through mozjpeg WASM (`scripts/marketplaceBatch/jpegWasmDecode.ts`). `@jsquash/jpeg` becomes
a runtime dependency used only by scripts, never by the editor bundle. No native add-on is taken, so the
dependency policy's ban on native add-ons stands.

- jpeg-js stays as the fallback. It is used when the WASM does not load, when the WASM throws, or when libjpeg reports
  any warning. libjpeg grey-fills a truncated or corrupt file and returns it, whereas jpeg-js refuses such a file, so
  falling back keeps every refusal exactly as before.
- `GIMPSHOP_JPEG_DECODER=js` forces jpeg-js.
- `JPEG_DECODER_IDENTITY` in decode.ts names the package version, so an upgrade retires cached decodes.

## Consequences

- JPEG source pixels move to the reference decode. On the 43 mailbox photos (4:4:4) the mean change is 0.105/255. On the
  98 named locker JPEGs (66 of them 4:2:0) it is 0.26/255; the worst photo has a mean of 1.0 and a maximum of 34, because
  libjpeg upsamples 4:2:0 chroma with a triangle filter where jpeg-js replicates.
- Saved Looks proved on JPEG sources are qualified again through the identity-change declaration.
- The desktop (Electron) app needs no native packaging step. The WASM file ships with the package.

## Amendment 2026-12-11 (lane w-turbo3): a local libjpeg-turbo add-on first

The rejected add-on's fault was its hard-coded fast IDCT, not native code. `native/jpeg-turbo-node` is our own small
Node-API add-on over libjpeg-turbo 3 with the accurate IDCT, fancy upsampling and stop-on-warning. Its `build.sh`
links the static library and writes `.tmp/native/turbo_decode.node`; the binary is never committed and is not an npm
dependency, so the dependency policy's ban on npm native add-ons stands.

- Order: add-on, then mozjpeg WASM (unchanged), then jpeg-js. A missing or unloadable add-on means WASM; any add-on
  throw (truncated or corrupt data, and the 4:4:0, 4:4:1, arithmetic and lossless files it refuses on purpose) hands
  that file to the WASM path, so its result is exactly today's.
- Pixels are byte-identical to the WASM decoder on every shape the add-on accepts (`jpegTurboNative.test.ts`), so
  `JPEG_DECODER_IDENTITY`, cached decodes and saved Looks do not move.
- `GIMPSHOP_JPEG_DECODER=wasm` skips the add-on; `=js` forces jpeg-js.
- Measured on 12 MP synthetic sources: 13.7 ms per decode against 59.3 ms for WASM and 260 ms for jpeg-js. A Method
  `--jobs 1` run of six 12 MP photos took 15.7 s against 16.4 s (median of three, load under 20), with identical
  output files; decode is about 2% of a 12 MP photo's Method time either way.
