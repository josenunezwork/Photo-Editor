# ADR 0345 — Draft ADR: photo crops take ordinary shop photos and supplied marks

- Status: accepted (decided by the lane under the owner's delegated product decisions, 2026-12-22)

## Context

`studio:crops prepare` held all 120 real shop photos it was tried on, because any EXIF, any colour profile (sRGB too) and
anything over 16 megapixels was refused. A folder of more than 64 photos was refused whole. Each photo then needed a
person to draw its marks.

## Decision

1. Photos the strict codec refuses go through the `marketplace:batch` decoder, which converts colour profiles to sRGB. A
   profile that cannot be read holds the photo. The batch decoder reads such a file as sRGB, as browsers do; here nobody
   may see the photo before it is cropped, so it is held.
2. The size limit is 64 megapixels, the decoder's own, with 512 photos a job. Cropping stays at full size.
3. `--mask-dir` and `--boxes` supply marks. `--grant-crop` plus a supplied mark is the authorization to crop that photo.
   Publishing still needs a person's selection of each file.
4. Each photo gets `verdict` (pass, look, held) and `reason`. A supplied mask is trusted but checked where that is cheap:
   its size, empty or full masks, a product at an edge, and a crop that slices something unmarked on a plain backdrop.
5. Transparent photos stay held: a crop must be opaque, and choosing the backdrop is the person's decision.

## Consequences

Jobs prepared by an earlier version must be prepared again, as after any implementation change. Photos taken before keep
the same pixels.
