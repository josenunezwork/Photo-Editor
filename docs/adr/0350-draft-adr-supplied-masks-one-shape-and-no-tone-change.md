# ADR 0350 — Draft ADR: supplied masks, one shape, and no tone change

Date: 2026-12-22

Status: Draft

## Context

Three batch jobs could not be done from the command line. A supplied mask was refined again, enlarged to a marketplace
size and then failed by the checker. There was no way to give a set one shape while keeping each photo's backdrop. Photos
with related names were matched in brightness, with no way to turn that off.

On 29 real photos with supplied masks, every one failed, and the cause was not the enlargement: the drift rule compared
the picture after JPEG encoding, so JPEG rounding was read as a change to the product.

## Decision

- With `--mask-dir`, the mask is the cut-out. It skips the refinement child. Fully covered pixels keep the photo's bytes.
  Nothing is enlarged unless `--size` or `--upscale` asks for it, and the profile given to the checker carries the size
  that was made. The checks judge the finished picture before encoding; the written file is decoded and must match that
  picture. Runs without `--mask-dir`, `--size`, `--upscale` or `--no-upscale` are unchanged.
- `catalogue:one-shape` is its own command rather than a mode of `catalogue:fix`. It has no report step, no set targets
  and no cut-out, so sharing the command would mean refusing most of its options. It continues a backdrop only where a
  smooth fit describes the strip beside the edge, and holds the photo otherwise.
- `--keep-tone` removes every tone target from the report and the fix, and copies solid product pixels. The sweep analysis
  counts a firm cast shadow as product, so a search from the backdrop inward separates the soft shadow from the product.
- Matching related names stays the default. Turning it off would undo ADR 0155 for sets that rely on it.

## Consequences

- Photo-level `verdict` and `reason` are added fields. Existing fields and exit codes keep their meaning.
- Clearing a gray backdrop can lighten pale or gray product parts. Under `--keep-tone` such a photo is never
  `corrected-fully`: it carries the reason and goes to a person.
- Masks are matched to photos over the whole folder, so names that differ only in case or punctuation cannot cross.
- `catalogue:one-shape` holds many photos: scenes, cropped products and products at the photo's edge.
