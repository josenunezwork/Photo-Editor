# ADR 2027 — Draft ADR: a file from anywhere cannot freeze or exhaust the editor

Decided by the cx-mb-open-guard lane, 2026-12-22, under the delegated-decisions rule.

## Context

Hostile files were run through the app's own readers and through headless Chromium. Chromium already refuses or bounds
the PNG, GIF, APNG, WebP and JPEG cases tried, in a worker. Three readers of our own had no limit: a 3 MB PNG colour
profile froze the page for 16 s, a 3 MB `.gimpshop` with a false size for 15 s, and a 3 MB Photoshop channel took 6 GB.

## Decision

- PNG profiles and ZIP entries unpack through `inflateWithin`, which stops one byte past the limit.
- One Photoshop channel may unpack to 512 MB, and one file to 2 GB.
- A JPEG with more than 100 scans is refused before a decoder has it. Chromium refuses fewer, so nothing that opened
  there stops opening. An image over 2^29 pixels is refused at the same place its size is fitted to the device.
- A `.gimpshoproj` holding a name that climbs out of it (`..`, an absolute path, a drive letter) is refused before
  anything is restored. No reader here writes entries to disk by name; such a file was built for one that does.
  OpenRaster files already refuse such paths where a layer uses one.
- The command line's `sourceGuard.ts` stays separate. It inflates whole images with Node's zlib because pngjs needs that;
  the app's PNG reader checks as it goes, and sharing would have changed the scripts.

## Consequences

SVG is read only for a brand kit logo, drawn through an image element. A file with scripts, styles, fonts, images and
frames pointing at a server made no request in Chromium.

Colour is unchanged: embedded profiles and cICP are converted to sRGB. A PNG with only cHRM, and a JPEG that says Adobe
RGB only in EXIF, are shown as sRGB, where the command line converts them.
