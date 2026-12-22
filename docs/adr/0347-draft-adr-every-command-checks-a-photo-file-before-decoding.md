# ADR 0347 — Draft ADR: every command checks a photo file before decoding it

- Status: accepted (decided by the lane under the owner's delegated product decisions, 2026-12-22)

## Context

A 700 KB PNG with a second header, a 2 MB interlaced PNG and a 200 KB JPEG with 600 scans each took `marketplace:batch` to
between 3.4 and 4.3 GB; larger ones take more. Only `studio:crops` refused them. Two kinds of file were also read as sRGB
although they say otherwise: a PNG that gives only its primaries (`cHRM`), and a JPEG that says Adobe RGB only in EXIF.

## Decision

1. The checks live in `scripts/marketplaceBatch/sourceGuard.ts`. `decodeSource`, which every command's photo decode goes
   through, asks them first. A PNG mask from disk is read with `readPng`, not with pngjs directly.
2. A refused photo is that photo's ordinary failure, with a reason in words. The run continues and exit codes keep their
   meaning. An interlaced PNG is refused only when it unpacks to more than its size allows. Any PNG is refused when its colour
   profile unpacks past 16 MiB (a 3 MB file took 30 seconds) or when rows are missing (pngjs filled them from memory).
3. Primaries alone are converted with sRGB's curve, and EXIF Adobe RGB (colour space 2, or index R03) with the Adobe RGB
   (1998) profile. Both give the pixels of the same photo with a real profile. macOS's `sips` ignores both, so such
   a photo can look duller in other programs than in our output. "Uncalibrated" EXIF alone says nothing and stays sRGB.
4. Held instead of read as sRGB: HDR or wide `cICP` that cannot be converted, a greyscale profile on a colour photo, two
   conflicting JPEG profiles, and a 16-bit PNG that gives only wide primaries.

## Consequences

Saved Looks are qualified again, because the command line can give such photos other pixels or hold them. All other photos
decode to the same bytes. The check for missing rows unpacks a PNG a second time: about 70 ms at 12 megapixels.
