# ADR draft — CMYK TIFFs through their profile, and WebP by its Exif orientation

Status: accepted (decided by the lane `mb-u5-exportcolor`, 28 December 2026, on the owner's order)

## Decision

1. A CMYK TIFF with a table profile (`A2B0`, types `mft1` and `mft2`) is converted through it, by `cmykIccTable.ts`. This
   replaces the last consequence of ADR 0243, which kept the plain ink formula. The reader follows LittleCMS with its
   defaults: perceptual table, no black point compensation. A version 4 table (`mAB `) or a damaged one still falls back to
   the plain formula, with the notice that the profile was not applied. Untagged CMYK is read as before.
2. A WebP whose Exif block says it is stored turned is read upright in the editor, projects, Convert Photos and the command
   line. The command line used to leave it turned, to match the browser's reading; the editor no longer reads it that way.

## Consequences

- Saved results made from such files come out differently when they are made again. No other file changes.
- Chromium reads a CMYK JPEG by itself, and lighter in the darkest parts than its profile says, so a JPEG and a TIFF of the
  same inks differ by about 4 of 255 levels.
