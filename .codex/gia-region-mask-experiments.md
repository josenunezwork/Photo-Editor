# General Image: region masks and target-job helpers for local experiments (2026-11-11)

Recorded after implementation, as a bounded contract addition found by a code review of the planner's capabilities.

## Problem

A generated Python program received at most one region mask, as `images["mask"]`, and the host reset every pixel outside
that region. `add_contact_shadow` needs the subject's mask and paints outside it, and takes an optional floor mask, so the
planner could not call it as its own guidance described. Framing a product to a marketplace rule and recolouring to a
stated swatch had no deterministic helper and no measurement, so both went to generative edits judged by eye.

## Contract

- An `experiment` proposal may carry `maskRegionIds`: one to three distinct handles of the task's own regions segmented
  on the original source. It is never combined with `targetRegionId` or `input`.
- The worker appends each region's effective mask to the program's assets under the region's own handle
  (`images["<regionId>"]`, RGBA on the source grid, alpha is the mask). These masks bound nothing: with no
  `targetRegionId` the result is limited by the task permission and the existing verified facts only.
- Each mask is one more source-sized raster under `GENERAL_IMAGE_LIMITS.maxTotalPixels` and `maxAssets`. The planner
  schema offers only as many as fit beside the task assets and a previous-candidate reference; a request over the limit
  does not parse. A 2048 px source therefore gets none, and a 1300 px source with a task mask gets one.
- The planner schema branch depends on whether the task can hold regions, not on how many exist, so the response schema
  stays byte-identical across the turns of a task. The handles are validated against the request's regions.
- Unavailable under a collection or cohort binding, on a plan-required turn, for intermediate tasks, and for a method.
- `GENERAL_IMAGE_PROTOCOL` is unchanged: the field is optional on both sides and old outputs still fit the schema.

## Helpers

Shipped as source preludes, like the existing three, so the container image is unchanged. Each needs the toolkit image
(NumPy and SciPy).

- `measure_product_frame(image_rgba, subject_mask, *, white_tolerance=0)`: bounding box, share of the frame the longest
  side fills, centre offset, and how white the background is.
- `fit_product_to_frame(image_rgba, subject_mask, *, fill=0.875, background=(255, 255, 255), feather_px=1.0)`: rescales
  the subject to the fill, centres it on a flat background in linear light, keeps the canvas size and source alpha, and
  returns the same measurements for the result. More than 4x enlargement is refused.
- `recolor_to_target(image_rgba, edit_mask, target_srgb, *, match_lightness=True, strength=1.0, feather_px=1.0)`: moves
  the region's median CIELAB colour onto the swatch while each pixel keeps its offset, changes nothing outside the mask,
  and reports CIEDE2000 to the target before and after.

## Evidence

- Python tests beside each helper (`productFrame_test.py`, `recolorToTarget_test.py`), including published CIEDE2000
  reference pairs.
- In the toolkit container at 1600 px: fit reached 0.849 fill, centred, pure white in about 1 s; recolour went from a
  colour difference of 40.3 to 0.57 in about 0.7 s. At 4 megapixels on the host both stay under 200 MiB.
- In the toolkit container, `add_contact_shadow` with separate subject and floor masks darkened 4,692 floor pixels and
  changed no subject or wall pixel.
- Unit coverage: proposal and request parsing, the planner schema branch and its stability, worker asset assembly, and
  the controller pass-through.

## Not covered

The generated Python result remains source-sized. Exact frame size is available through the worker’s typed
`frame-photo:` experiment, which reads the requested size and derives the transform from the admitted original
and, for product placement, its retained mask. The recorded transform aligns preservation checks, and Keep
replays it against the full-resolution document. Multi-channel output and the marketplace checker in
`src/lib/marketplace` remain outside this experiment contract.
