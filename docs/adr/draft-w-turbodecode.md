# ADR draft — A native JPEG decoder for the CLI and Method pipelines

## Status

Draft 2026-12-11. Lane w-turbodecode measured the decoder (21x faster per 12 MP photo, 31.6 ms against 664 ms) but
left `decodeSource` on jpeg-js because a Method worker's peak RSS fell only 52 MB. Lane w-turbo2 wires it in for the
speed alone: on the 43 named development photos the decoded pixels move by a mean of 0.90/255 per channel (worst photo
1.00, max 15), and a Method run over them keeps every photo's outcome (33 written, 10 need a check, same reasons).

## Context

`scripts/dependency-policy.json` says the project takes no native add-ons, so that the editor stays client-side and
offline-first. The command-line and Method pipelines (`scripts/**`, Node only) decode every JPEG source with the
vendored jpeg-js. That takes about 1 s and several hundred MB per 12 MP photo. libjpeg-turbo takes about 30 ms.

## Decision

The scripts may use one optional Node-API add-on, `@julusian/jpeg-turbo`. It wraps libjpeg-turbo under Apache-2.0,
and libjpeg-turbo is IJG/BSD. The npm tarball already contains the prebuilt binaries, so `npm ci` downloads no binary,
needs no compiler, and works offline from the lockfile cache.

- It is an `optionalDependency`. It is loaded only by `scripts/marketplaceBatch/jpegTurboDecode.ts` and never by the
  editor bundle.
- If the add-on is missing, decoding falls back to jpeg-js, so such a machine gets exactly the pre-turbo pixels rather
  than a third decoder's. `GIMPSHOP_JPEG_DECODER=turbo|wasm|js` picks the decoder; `wasm` (mozjpeg's decoder,
  `@jsquash/jpeg`, a devDependency) is for benches only and also falls back to jpeg-js.
- The policy's native-add-on ban still holds for the editor and for `src/**`.

## Consequences

- JPEG source pixels change by IDCT rounding. 4:2:0 chroma is now upsampled with libjpeg's triangle filter, as
  browsers and Pillow do. Saved Looks are qualified again through the identity-change declaration.
- Packaging the add-on in the desktop (Electron) app is a separate follow-up. Without it, the desktop app uses jpeg-js.
