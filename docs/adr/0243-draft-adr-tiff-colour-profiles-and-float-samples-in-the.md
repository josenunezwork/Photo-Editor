# ADR 0243 — Draft ADR: TIFF colour profiles and float samples in the decoder, and straight APNG readback

Status: draft (lane compat-r3, 2026-12-06). Builds on `draft-compat-r1.md` and `draft-compat-corpus2.md`.

## Context

On the 66-file compatibility corpus, three files opened with the wrong colour and one TIFF was refused:

- `tiff-prophoto16.tif` (dE2000 14.05) and `tiff-adobergb8.tif` (7.79): the TIFF decoder ignored the
  embedded ICC profile (tag 34675) and read the samples as sRGB.
- `tiff-float32.tif`: 32-bit IEEE float samples (SampleFormat 3) were refused.
- `apng-animated.png` (39.9 at alpha 64, folder-handle surface only): an animated PNG always takes the
  sRGB-canvas path in `decodeImageSurface` (`srgbSource` will not pick an animation's still frame), and
  that path handed over the canvas's premultiplied backing. compat-r1 fixed the same symptom for AVIF.

## Decision

1. **Profiles are applied inside the decoder, by a small pure matrix/TRC transform
   (`src/lib/image/tiffIcc.ts`), not by the browser's colour management.** The brief preferred wrapping
   the samples in a PNG with an `iCCP` chunk and letting `createImageBitmap` convert. That was rejected:
   - `decodeTiff` is synchronous and has two callers: `decodeImageSurface` and
     `bulkIngest.readLinkedLayeredFileComposite`, which the folder-handle surface reads before anything
     else (export and grid previews). A browser decode is asynchronous. Using it would mean changing
     both callers' contracts, and `bulkIngest.ts` belongs to another lane this round.
   - The pure transform runs in Node, so unit tests check sample values against the corpus manifest,
     and it gives the same bytes in every browser.
   - It is what LittleCMS and skcms do for these profiles: TRC to linear, colorants to XYZ (D50), the
     Bradford-adapted XYZ(D50) to linear sRGB matrix, clip, sRGB encode. That is relative colorimetric
     intent. An independent numpy computation from the raw Adobe RGB samples gives the same values.
   - Scope: RGB and grey profiles with an XYZ PCS whose curves are `curv` (identity, gamma or table)
     or `para` (types 0 to 4). This covers sRGB, Adobe RGB, ProPhoto, Display P3 and linear sRGB. If a
     profile also has A2B LUTs, the matrix/TRC tags are used. A LUT-only profile, a Lab PCS, or a CMYK
     or mismatched profile is not converted.
2. **A profile is never a reason to fail the decode.** A corrupt, out-of-file, wrongly typed,
   unsupported or mismatched profile gives `colourProfile: 'ignored'`, a warning in
   `DecodedTiff.warnings` ("The embedded colour profile was not applied; sRGB was assumed: <reason>"),
   and the untagged reading. `parseIccProfile` checks every bound before it reads. compat-r1's
   review fix added a fixed "not applied" warning for every tagged TIFF. That warning is replaced: a
   warning now appears only when the profile really falls back.
   - The document colour summary (`colorProfile.extractTiffProfile`) makes the same decision through
     the same `resolveTiffProfile`.
   - An applied or sRGB-equivalent profile is summarised and kept as the embedded profile, like a PNG
     or JPEG profile (`source: 'embedded'`, `importConversion: 'browser-managed-srgb'`).
   - Only a fallback reads "Embedded profile not applied (treated as sRGB)", with `data` null.
3. **sRGB-tagged TIFFs stay byte-identical.** If a profile moves no 8-bit level by half a level or more
   (matrix within 0.0015 of the identity, and each curve within half a level of sRGB at all 256
   levels), it is reported as `srgb` and not applied. Untagged integer TIFFs take the exact earlier
   code path, with no converter.
4. **Float samples are linear light.** This is the TIFF convention, and GIMP loads an untagged float
   TIFF as linear sRGB. The corpus file carries a linear-sRGB profile and the manifest expects
   sRGB-encoded output. With an RGB or grey profile, the samples go through it. Without one, they are
   read as linear sRGB. Values are clipped to 0..1 in linear light, then sRGB-encoded; NaN becomes 0.
   Float alpha is clipped to 0..1. 16-bit half floats are also read. The floating-point predictor (3),
   signed samples and 64-bit floats are still refused with a typed error.
5. **APNG uses the AVIF readback.** In `decodeImageSurface`, an `acTL` chunk before the first `IDAT`
   (`isAnimatedPng`) joins AVIF on the straight `getImageData` readback of the same sRGB canvas. Values
   are identical for opaque pixels. Still PNGs and every other format keep their path.

## Cost

Synthetic 4000 × 3000 TIFF, `decodeTiff` in Node (one thread, median of three):

- 8-bit RGB: 103 ms untagged, 168 ms with a ProPhoto profile (+65 ms).
- 16-bit RGB: 168 ms untagged, 322 ms with a ProPhoto profile (+154 ms).
- 32-bit float RGB: 303 ms untagged (linear default), 353 ms with a linear profile, 602 ms with ProPhoto.
  Float curves are evaluated per sample, not through a table.

For integer samples, the per-level tables (256 or 65,536 entries per curve) are built on every decode.

## Consequences

- The open path does not show `warnings` as a notice yet. The colour summary does reflect a
  fallback (follow-up: surface the warning in the open/import notice).
- CMYK TIFFs keep the naive device conversion even when they carry a CMYK profile. A CMYK profile is a
  LUT profile, and only a full CMS reads LUT profiles.
