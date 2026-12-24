# Compare and normalize a product catalog locally

Use this optional correction route when a batch calls for a consistency report or Fix candidates.
For a catalog release, follow [Prepare then Method](catalogue.md).

Default grouping follows [ADR 0155](../adr/0155-catalogue-tone-within-product-groups.md).
SKU file names such as `ABC123_1.jpg` and `ABC123_2.jpg` take precedence, followed by the
relative parent folder. Other files at the input root are measured individually.
The commands leave originals untouched and run offline. Ordinary 8-bit sRGB PNG and JPEG files
use the Node decoder. CMYK JPEGs with an embedded ICC profile use local Python 3 with
Pillow and LittleCMS, with all image data passed in memory over pipes. RGB LUT-based
ICC profiles and 16-bit PNGs use the installed local Chromium color-managed decoder.
Create a fresh consistency report before fixing CMYK photos previously measured with Chromium.

```sh
npm run catalogue:consistency -- --input /catalogue/products --out /catalogue/review \
  --width 1200 --height 1200 --margin 0.075 --concurrency 4
# Preview matched and skipped files without decoding or creating output:
npm run catalogue:consistency -- --input /catalogue/products --out /catalogue/review \
  --formats all --dry-run
# Inspect review/report.json and review/contact-sheet.html, then:
npm run catalogue:fix -- --report /catalogue/review/report.json --out /catalogue/candidates --concurrency 4
```

By default `catalogue:consistency` scans PNG and JPEG files (ignoring dotfiles). Pass
`--include-webp` to include WebP files alongside PNG and JPEG, or `--formats all` to include PNG,
JPEG, WebP, HEIC/HEIF and camera RAW (DNG, NEF, ARW) originals; the selected format mode is recorded in `report.json` so
`catalogue:fix --report` reads the same files. Pass `--dry-run` to `catalogue:consistency` or
`catalogue:fix --report` to check inputs, symlinks and paths and print matched and skipped file
counts as JSON without decoding images or creating `--out`. `--hero` also decodes PNG, JPEG, WebP,
HEIC/HEIF, camera RAW and profiled CMYK originals.

`catalogue:tone` reads PNG and JPEG files and checks input paths, `--assume-srgb` and unsupported
photo extensions before starting Chromium; WebP, HEIC and other listed formats still fail per file. Pass `--dry-run` to list supported files,
unsupported image formats and skipped entries as JSON without launching Chromium or creating `--out`.

Each output directory must be outside the original input tree. To continue an interrupted run, or to
retry failed photos, run the same command again with the same `--out`; no flag is needed:

- A photo is kept when its original, its settings and its output files are all unchanged. Photos that were
  in progress, failed, changed, missing or damaged are made again.
- `--concurrency`, `--on-error`, `--formats` and `--include-webp` may change between runs; the report covers the photos
  of the latest run. If another setting differs from the one recorded
  in `--out`, the command stops and names it. Add `--resume` to continue with the new settings (photos they
  change are made again), `--fresh` to make every photo again, or use another folder. For `catalogue:fix`
  the settings are those of the report; a report measured again after you added photos continues.
- No picture is deleted. One that a different picture takes the place of is kept in `.replaced-outputs` inside `--out`,
  each version beside the last; only you may delete that folder. Files the new settings no longer use stay. Use `--fresh`
  after updating GIMPshop if you want every photo made by the new version.
- A folder made before settings were recorded continues too. Each photo is checked by itself, and the run
  says how many it kept and how many it made again.
- A folder with other files in it, or with a run of another command or another photo folder, is refused.
  So is a folder that another run is writing to.

Each run ends with a count on stderr of photos done, retried and done, failed with the reason, and already
done, and says how many of them still need your review. The result JSON on stdout and the exit codes are
unchanged: a refused folder exits 1. `marketplace:batch` continues in the same way; there the messages are on
stdout (stderr with `--json`) and a refused folder exits 2.

The answer for each photo is also in `run-v1/` inside `--out`, in one form for every batch command: see
[reading a run](../run-contract.md). `npm run run:read -- OUT` shows it, and `--exit-codes run-v1` makes the command use
the shared exit codes.

Fixed PNGs
and the correction manifest are byte-identical for the same input bytes, grouping, report,
policy and installed implementation. Runtime measurements live in a separate file and vary.
Neither command changes an editor document, approves an output or publishes to a shop.
Both commands accept `--concurrency` from 1 to 16. Without it the count follows the
machine: the cores that are idle, less a quarter of all cores kept free, and only as many workers as free memory holds
for the largest photo, with an eighth of the RAM kept back. A machine busy with other work, or a Mac that has
moved more than a quarter of its RAM to swap, gets at most four, and fewer where memory is short.
The count never changes a picture. Choose `--concurrency 1` to process one image at a time.

## Never change light or color

Photos with related names (`SKU_1.jpg`, `SKU_2.jpg`) are matched in brightness and white balance, by up to 0.5 EV.
Related names can also belong to different products, for example a pale and a dark version. Pass `--keep-tone` to stop
every such change, whatever the names:

```sh
npm run catalogue:consistency -- --input /catalogue/products --out /catalogue/review --keep-tone
npm run catalogue:fix -- --report /catalogue/review/report.json --out /catalogue/candidates
```

A report made with `--keep-tone` keeps it for the fix. An earlier report can be fixed with `--keep-tone` too. The
backdrop still becomes white, with a soft cast shadow. Solid product pixels are copied from the resized photo without a
change; only a band of a few pixels at the edge is blended. One exception: a flat part inside the product that has the gray
backdrop's own color, or is evenly up to about 12 steps darker, looks like an opening and is whitened with the backdrop.
Such a photo is always `corrected-partly`, with the reason named below. Pale or gray parts of
the product, such as white lettering or cream cloth, are kept apart from the backdrop. Where that cannot be shown, and so
on every photo with a gray backdrop that is made white, the photo is `corrected-partly` with that reason. Without the
switch lightened parts of the product get their tone back too, apart from the match in brightness and white balance; a
photo with more than 0.2% of its pixels in doubt and lightened by more than 10 steps is `corrected-partly` with the same reason. The switch cannot be combined with
`--tone-anchors=hardware` or `--tone-scope=whole-set`.

## One shape with the photo's own backdrop

`catalogue:one-shape` gives every photo in a folder the same shape and size, with the product centered at the same margin.
Nothing is cut out and light and color stay as they are:

```sh
npm run catalogue:one-shape -- --input /catalogue/products --out /catalogue/one-shape \
  --width 1200 --height 1200 --margin 0.075 --format jpeg
```

Where the new shape needs more backdrop than the photo has, a plain backdrop is continued with its own shading and grain.
Mild vignetting, a soft shadow and JPEG noise still count as plain. Where the photo is larger than the shape, only plain
backdrop is cropped. The margin is measured from the product alone: a cast shadow and lettering beside it stay in the
picture but do not move it. The photo itself is only scaled, with one exception: a
faint line of up to 4 pixels along its edge, no more than 8 of 255 steps from the backdrop beside it, is painted over, and
`frameLine` in the photo's row says how many pixels on each side. Anything stronger there is left alone and usually held.
`manifest.json` gives each photo a `verdict`, a `reason` and the `output` path; `triage.html` shows before and after.

- **pass**: the picture is ready.
- **look**: a picture was written, with a reason to check it: it was enlarged more than 2 times, the product
  is smaller or off center so that its shadow or lettering stays in the picture, something faint was counted with the
  product or may be cut at the edge, the join with the added backdrop may show, or a transparent background became white.
- **held**: no picture. The backdrop is a scene or not plain enough to continue, the product touches the edge of the
  photo or was not found, or the photo would be enlarged more than 3 times.

Exit codes match the fix: **0** when all pass, **2** when a photo is look or held, **1** for errors. Running the
same command again continues the run, as described above for the other commands. A photo that is now held loses its earlier
picture in `images/` (it moves to `held/`). `--on-error report-and-continue` turns **2** into **0**.

## Approve comparable views

Pass `--comparable-views FILE` to `catalogue:consistency`, to `catalogue:prepare` with tone
matching enabled, or to `catalogue:tone` with `--cohere`. For new approvals, record the view
and finish together with the SHA-256 of the exact original file you reviewed. For example, run
`shasum -a 256 SKU_01.jpg` and use the 64 lowercase hexadecimal digits in `sourceSha256`.

```json
{
  "schema": "catalogue-comparable-views-v1",
  "labels": [
    {
      "path": "SKU_01.jpg",
      "view": "front",
      "finish": "painted",
      "sourceSha256": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
    }
  ]
}
```

Use the path relative to the input or assets directory. If an identical original moves, update
its path and keep its digest. Re-encoded or replacement files need their own approval. An
unverified row's report records the reason and skips its comparable-view subject correction.
Verified peers can still form independent cohorts. Backdrop and other independently planned
stages may still apply.

Existing JSON arrays of `{path, view, finish}` continue to associate labels by path alone. Use the
versioned object to require byte verification, including when a label has a missing digest.

## Existing coverage and this extension

`catalogue:prepare` already coordinates listing continuity, marketplace cutouts, sizing, marks,
hash-bound resume and an exception ledger. It summarizes prepared-output geometry and
background across a set. `marketplace:batch` already implements source decoding, alpha and
plain-background separation, linear-light resampling, marketplace quality checks and contact
sheets. `catalogue:tone` already applies explicit local tone policies with editable projects.

This extension reuses the marketplace decoder, local plain-background cutout, centered layout
and linear-light resampler. It adds **source** measurements per product, inferred bounded tone
matching and an independent second command for corrections. Its outputs are flattened PNG
outputs with operation records; use `catalogue:tone` when an editable tone project is needed.
It does not duplicate listing scraping, marks, campaign editions, web delivery, photo crops or
marketplace release checks. Each report includes the existing-coverage explanation.

## What the report measures

`report.json` uses schema `catalogue-consistency-v1`, records source SHA-256 digests and the
explicit target policy, per-product medians/ranges, pixel-size variants and outlier paths, and includes every image, decode error and per-product target. The
HTML contact sheet retains local thumbnails, measured outlier numbers, tolerances and expandable
measurement details. It uses no external fonts, images or scripts.

| Measurement | Units / reference | Flag threshold |
| --- | --- | --- |
| Background color | Median border sRGB triplet, nominal target `[255,255,255]` | Any channel differs by more than 3 |
| Background evenness | RMS channel deviation from border median, over sampled matte-defined exterior; border-only when separation is uncertain | More than 4 sRGB code values |
| Subject size / margins | Bounding box at alpha ≥ 128; fill is maximum relative side; margins are left, top, right, bottom fractions | Fill differs by more than 0.04 from `1 − 2 × margin` |
| Subject position | Bounding-box center as fractions of image width/height | Either axis differs from 0.5 by more than 0.025 |
| Aspect ratio | Oriented width / height | Relative difference from target exceeds 1% |
| Pixel size | Oriented width and height; megapixels also retained | Any difference from target |
| White balance against set | `log2(Rlinear/Glinear)`, `log2(Blinear/Glinear)` of a pale near-neutral border, compared with per-product medians; neutral cast also compares with `[0,0]` | Any difference exceeds 0.04 stops |
| Exposure against set | `log2` median unclipped subject linear luminance, after reference-based neutralization, compared with the comparable product median | More than 0.2 EV |

The report samples at most about 65,536 image positions on a deterministic regular grid for
color/exposure statistics; cutout and bounds use the full source grid. Full-frame exposure is
recorded separately when subject bounds are unavailable; it is never matched to a subject-only
median. Set targets are medians of available measured values. `sets.images` counts subject-exposure
measurements; `sets.frameImages` counts full-frame measurements. A reference must
have a plain border, all channels ≥ 160 and a channel range ≤ 30. Product color is never used
as a gray card. Source alpha has no inferred neutral reference. Unavailable white balance,
exposure or subject measurements are explicit flags, not zero-valued passes. Transparent inputs
have no background samples; the border triplet in that case is unused storage color.

When a set is grouped by folder alone, subject exposure matching requires either an unclipped
neutral reference or a subject exposure measurement from a photo without a clipped white backdrop.
A textured photo with only a full-frame measurement cannot supply that evidence. Re-run
`catalogue:consistency` before fixing to apply this rule to an earlier report.
This also applies to a folder that really contains views of one product. Use SKU file names or
`--comparable-views` to confirm which photos can be matched. `--tone-anchors=hardware` can use
measurable hardware instead of the backdrop. An explicit `--tone-scope=whole-set` uses a common
target across products.

The layout policy supports 16–4000 px per side, at most 8 MP total, and margins 0.025–0.4.
The margin is a minimum per side on the subject's limiting axis; differently shaped products
retain larger margins on the other axis. Fixed-size framing may enlarge a small product;
the exact scale is recorded and should be reviewed for softness.

## What the fix does and withholds

Before creating its output directory, the fix verifies every original SHA-256 against the
report. When a source with a content-bound approval has changed since measurement, the fix
withholds that row and recalculates the cohort for the sources it can still verify. Other
changed or missing sources stop the fix. Both commands refuse input symlinks and escaping
paths. The fix also refuses duplicate sources and invalid policies. Output directories must
be separate from the input directory. Each file is written under a temporary name and then renamed.

For a usable source alpha or single-component plain-background cutout, the fix:

1. Matches a measured pale background cast to the product-set median with recorded linear RGB
   gains, preserving mean reference luminance. A colored or absent reference leaves white balance unchanged.
2. Matches subject exposure towards the product median with a maximum ±0.5 EV change. It needs
   two measured images. The requested and applied EV and clipped-channel count are recorded.
3. Fits and centers the cutout in the exact target aspect/size with the target minimum margin,
   then composites onto exact white using the shipped linear-light Lanczos-3 resampler, the filter
   **Export Image** uses.
4. Encodes deterministic PNGs, decodes them and measures their color/exposure. Post-fix geometry
   uses the actual output matte, avoiding errors from re-segmenting antialiased edges.

Each correction is independent. Exact background replacement (`cutout`) runs only when source alpha
is supplied or a single-component shadow-free plain-background cutout has at least 95% color-line
edge confidence and 90% sharp outer-boundary contrast. When exact replacement is withheld on an
already-plain pale studio sweep (including smooth lighting gradients, contact shadows, multi-piece
products, chains and reflective rims), `plain-background` mode fits a smooth low-frequency
background illumination field, flattens the unshadowed background to exact white in linear light
while preserving contact shadows and original product edges, and centers non-bleeding subjects at
the target margin. Subjects touching the source border retain full-frame placement on the normalized
white background so edges are never severed in mid-air. When a non-pale plain background cannot be
normalized, a usable subject box still permits a crop (`bounds-and-tone`) while preserving original
edges and background, or fits the full frame with measured plain-background padding when that crop
cannot fit inside the source.

`plain-background` mode then looks for backdrop its illumination field missed: a darker side, a gap between
parts, the opening of a handle. An area is cleared only when it joins the backdrop at the frame without
crossing an edge, or is an even opening in the backdrop's own tone with a strong step all round it. A darker
area that stands by the product and fades away from it is kept as its shadow. An area that could be product
is left as it was. When a patch had been taken for part of the product, the product is centered again
without it. `operations.mendedBackdrop` records the `patches` cleared and the source `pixels` involved, and
is absent when nothing was mended. Small detached parts, such as a line of lettering under a label, are kept
on the canvas, and a cutout that would erase them is withheld in favor of `plain-background`.

Textured/lifestyle backgrounds and preserved frames receive `tone-and-size-only` outputs:
no background removal or inferred subject crop. Full-frame exposure uses only other full-frame
measurements in that product set, needs two comparable images and is bounded to ±0.25 EV;
subject exposure remains bounded to ±0.5 EV. On a partial plain-background correction, exposure
leaves pixels within 12 sRGB channel values of the measured backdrop unchanged and smoothly
reaches its full strength at distance 48. This avoids turning retained white backgrounds gray
without trusting their exact edges; the thresholds and smoothstep interpolation are recorded.
Partial corrections also roll exposure strength off smoothly for neutral highlights between
0.75 and 1 in the minimum linear RGB channel, including frames without a plain backdrop.
Pure white stays white; saturated colors retain the requested exposure. The curve is recorded
and numerical exposure matching can remain incomplete. Without a neutral reference, white balance is
unchanged. An uncertain cutout alone never withholds all output. Empty source alpha and decode
failures do skip output, with exact reasons.

Admitted plain-background cutouts reuse the conservative enclosed-background and attached-detail
recovery. Sharp nonrectangular holes matching the border can be removed, while rectangular pale
labels and ambiguous detail stay protected.
The heuristic can still misidentify products, shadows, holes or reflections. A uniform border is
not semantic evidence of a correct cutout. Exposure varies legitimately with view, product contents
and composition; a measured match is a proposal, not proof of faithful color. Inspect the
before/after sheet and full-size edges, detail and clipping before using outputs.

`manifest.json` (`catalogue-consistency-fix-v1`) binds the input report hash and each source/output
hash. Each row records exact gains, EV, clipping, source box, transform, separation route, before/
after flags and withheld corrections. Additive fields retain the v1 schemas: each row has
`status` (`corrected-fully`, `corrected-partly`, `skipped`) and `confidence`, with separate
`applied`, `confidence` (`high`, `medium`, `low`, `unavailable`) and `reason` records for background,
framing, white balance, exposure and size. “Fully” means all five correction paths were available
without a bounded exposure shortfall; it is not photographic approval. The operations record
also identifies `cutout`, `plain-background`, `bounds-and-tone` or `tone-and-size-only` mode. Older reports without
full-frame set targets still produce size-only outputs and explicitly withhold frame exposure.

### Pass, look or held

Every row of the fix manifest also ends in one `verdict` with a `reason` (null for `pass`):

| `verdict` | When | Triage status |
| --- | --- | --- |
| `pass` | The photo is finished; tone may have stayed as it was for lack of evidence | `completed` |
| `look` | A person should check it: background, framing or size was withheld, or the source is too small | `review`, `needs-clean-source` |
| `held` | Do not use it: the damage check found something, or there is no corrected file | `review` or `needs-clean-source` with a `Held:` reason, `failed`, `abstained` |

The damage check compares the corrected photo with its source on the device. It reports
`part-gone`, `backdrop-left`, `pale-turned-white` and `lettering-ragged`, each in the row's `damage`
list with a reason, a `box` in source pixels and the `measure` that crossed its limit. The corrected
file stays in `images/` for inspection. Where the backdrop was not changed only missing parts are
checked. Hardware tone keeps every source pixel in place and is not checked. A soft shadow that fades
out is not damage; a shadow or backdrop that ends in a straight line or a hard edge is. The check
measures outlines and color, not meaning: it can miss faint damage and can hold a good photo.
Stdout and `manifest.json` carry the counts as `verdicts`. A held photo with a file counts in
`needsReview` or `needsCleanSource`, so the exit codes keep their meaning.

`images/` contains the outputs; `previews/` retains original
thumbnails; `contact-sheet.html` compares before and after. Per-image exceptions continue to the
next image. `performance.json` holds worker wall time and peak process RSS per image, including
runtime and codecs. Worker wall time excludes launch. `processWallMs` includes launch and IPC.
Each worker handles one image at a time and is reused, so its peak RSS can reflect earlier images.
Decode failures have an exception row and no worker cost record.

The report and fix commands use the exit codes in [ADR 0185](../adr/0185-catalogue-consistency-exit-codes.md).

- **0** means the batch completed without skipped photos or required review. A fix can still record
  `corrected-partly` when background, framing and size meet the target and tone stays unchanged
  solely because a neutral reference, comparable peer or folder product evidence is missing.
- **2** means the batch wrote its artifacts and a photo needs attention. For `catalogue:consistency`,
  this means a measurement error or an unverified content-bound view approval. Source outlier
  flags alone are diagnostic. For `catalogue:fix --report`, this means a skipped output or a written
  candidate that needs review. See `triage.html` for the rows and reasons.
- **1** means invalid arguments or input, unsafe paths, an invalid or stale report without an
  applicable view approval, or a fatal failure. A crash may leave partial files in the output
  directory.

`--on-error report-and-continue` turns exit **2** into **0** while preserving the artifacts and
counts. The default and `--on-error fail` keep exit **2**. Fatal errors always exit **1**.

The report's stdout JSON includes `unverifiedViews`, the number of measured rows with an unverified
content-bound approval. The fix adds `toneKept` for partial candidates that can proceed and
`needsReview` for written candidates that need inspection. Both summaries include
`unverifiedFolders`, the number of set targets that lacked folder product evidence for exposure
matching. This count is informational. `partial` still counts all `corrected-partly` manifest rows,
and the manifest retains each withheld correction. Review the images before publishing them.

## Repeated translucent text

Run the text mode on an explicitly labeled set of local product photos.

```sh
npm run catalogue:fix -- --input DIR --out NEW_DIR --remove-shared-overlay \
  --text-census census.json --text-artwork artwork-label[,another-label]
```

Supply one census row per input image, with its `sourceName`, `sha256`, native
`pixelSize` as `[width, height]`, and `marks`. Each selected mark has a normalized
`box` as `[left, top, right, bottom]`. Include `productHandles` where known so
alternate views of the same product do not contribute extra fitting votes.
Use distinct lower-case labels for different glyph sets. Supply a fresh output
directory and a local `python3` with the project's existing NumPy, SciPy and
Pillow libraries.

The matcher uses red chroma to align repeated reddish lettering across photographs.
The fit uses products with varied underlying tones to estimate ink and knockout
shadow in gamma-encoded sRGB. It writes native PNG candidates
in `images/`, copies originals byte-for-byte on abstention, and records input
and output digests, fit evidence and each decision in `shared-overlay.json`.
The 16-bit coverage PNGs, color and physical parameters in `estimates/` and
the receipt define the reusable estimate. Inspect lettering edges, flat panels,
dark cavities and product print at 1:1 before using candidates. JPEG chroma
blur can leave readable outlines even when the physical inversion removes the
ink color.

### Repeated text as engine grounding

Supply an already installed local removal worker image to the repeated-text command
to try the engine’s existing removal competition on the cohort’s registered letter
and shadow shapes.

```sh
npm run catalogue:fix -- --input DIR --out NEW_DIR --remove-shared-overlay \
  --text-census census.json --text-artwork artwork-label[,another-label] \
  --cohort-mask-engine LOCAL_WORKER_IMAGE
```

The catalog records registration confidence, fitted luma and chroma spread, and a
native PNG containing binary ink and shadow support and a soft matte. A trusted mask
limits both the working draft and the full-size write. Each photo first gets the
ordinary engine result. The cohort-grounded competition runs if that result fails
the per-photo review and the cohort matches with enough evidence. The worker runs
locally with networking disabled. `cohort-removal.json` records the selected output,
the route and the rejection reasons. Use the files in `images/` for export. A photo
that fails review is copied there byte-for-byte.

### Paid clean plates in the class cascade

Add `--class-cascade` to try a registered sibling photo first, then local removal, then
one paid clean plate from Google for a photo both leave unfinished. `--no-paid` keeps
the run on the device. `--spend-cap USD` sets the limit (default and maximum $3).

What is sent for one photo:

- One crop of the photo around the artwork, at the photo's own resolution, at least
  512 px a side and at most one megapixel.
- A black and white mask of the same size.
- A fixed instruction.

The model is `gemini-nano-banana-3`. The crop is never more than half of the photo, and
no file name or catalog text is sent. Only pixels inside the artwork's permission are written back.

Some photos cannot take that crop: a photo under 512 px a side, one with transparent
pixels, one where another object touches the artwork or the artwork has a separate
shadow, or one where the crop would be more than half of the photo. These are sent the earlier
way, to `gemini-nano-banana-2.1`: the artwork's box with its margin, resampled to at
most 1024 px, a mask, and for repeating hardware one clean crop of at most 256 px from
the same photo. `cascade-routing.json` records the route and the reason for each photo.
`--clean-plate-envelope` sends every clean plate the earlier way.

One clean plate holds its quote while it runs (about $0.12 for the crop, up to $0.14
the earlier way). It settles at the cost of the usage Google reports, about $0.04 to
$0.05. The quote for the crop is not a ceiling: `gemini-nano-banana-3` accepts no
output limit, so a reply that costs more than its quote is charged at its real cost
and stops further paid work. `--paid-batch` sends the same requests through the Batch
API, one job per model, and holds and settles the same amounts. No batch discount is
assumed. A batch job is sent whole, so if its replies cost more than their quotes the
run can end above the cap by that excess; a normal run stops after the first such
reply.
