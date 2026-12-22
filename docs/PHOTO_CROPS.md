# Local Subject-Preserving Photo Crops

Mark the content to keep once per photograph, render several explicit sizes,
then select individual finished PNGs. Every output fills its requested canvas
without padding, stretching, upscaling or generative fill. This local CLI is
separate from the browser/editor install graph and uses no provider or model.
It preserves marked content, not an inferred face, whole product or unseen logo.

## Ordinary workflow

Use this checkout's installed npm dependencies and Node 20 or newer. Put the
intended approved opaque sRGB originals in one flat folder. Choose target names
and exact pixel dimensions. Paths are literal; output parents must exist and
output folders must be fresh and disjoint from inputs and earlier stages.

```sh
npm run studio:crops -- prepare --input /work/approved-photos \
  --size square=600x600 --size landscape=800x600 --size portrait=600x800 \
  --out /work/crop-job --approved-srgb --grant-crop
```

The two flags assert your source approval, sRGB interpretation and permission to
prepare crops. They cannot override unsupported colour or orientation metadata.
The complete flat set is pinned automatically; there is no SHA to type per file.
Held sources stay visible. Subfolders, links, ambiguous names and unsafe paths
refuse the folder. Other regular file extensions are held, not silently omitted.

Open `/work/crop-job/review.html` locally, with or without network access.
The first view shows the entire photo and its marking controls. Draw one to four
required rectangles. A single rectangle may cover all the required content;
separate rectangles can protect a product and its distant brand mark. Describe
what the marks cover, optionally place a focal point and enter breathing room
in native pixels, then check the photo's crop authorization. Repeat once per
photograph. Changes revoke that photograph's authorization until reviewed again.

Gold/blue outlines are protected regions, green is the proposed crop, and gray
is a blind centered comparison. The target selector previews each requested
ratio. **Adjust** exposes region selection, edge/move controls and touch arrows.
With the photo focused, arrow keys move the selected region by 1 native pixel;
Shift uses 10 pixels. These are original-pixel coordinates, regardless of zoom.
For a drawn rectangle, the optional **Exact Coordinates** disclosure starts
closed. Select the rectangle in **Adjust**, enter Left, Top, Right and Bottom,
then use the single **Apply Rectangle** action (also reachable by Tab and Enter).
These fields require integer native coordinates: left/top may be zero and
right/bottom may equal the original width/height. Right must exceed left and
bottom must exceed top. Focus and breathing room remain separate controls.
Entering any coordinate immediately revokes the crop grant. Invalid values stay
visible with a field-specific error and leave applied geometry unchanged.
Apply or explicitly **Discard Coordinate Edits** before switching photo,
rectangle or drawing tool, importing, saving or downloading. Neither action
restores a grant. Review the marks and deliberately authorize again. Invalid
breathing-room input likewise stays visible and blocks continuation until fixed;
it never silently resets to the previous authorized value.

Protected content and review notes accept up to 500 UTF-16 code units, including
short multiline descriptions. LF and CRLF line breaks are preserved in the
version 1 return; other C0/C1 controls (including tabs and bare CR) and Unicode
format characters are refused with a field-specific message. Nothing is silently
stripped or normalized by validation. Text stays inert when displayed and scope
line breaks/spacing remain visible. A browser textarea displays CRLF as LF and
uses LF when edited, while an untouched imported string stays exact in the
return. Grants and rejection reasons require visible content, not whitespace or
combining marks alone. The same rules apply before granting, saving/loading a
partial, downloading and CLI consumption, including optional notes. Refused
imports leave the current draft intact. Text edits require a deliberate regrant;
loading a return never invents missing authorization or repairs malformed data.

Fit shows the whole image; Native shows one image pixel per CSS pixel and allows
scrolling. The scope can expressly permit cropping peripheral scene content;
protecting lettering alone does not promise retention of its whole package.

**Save Partial** downloads work in progress; **Load Partial** checks its exact
job and photo bindings. **Download Framing** exports the explicit request. Keep
all downloaded returns outside the prepared/rendered folders. Photos without
an authorized completed mark stay held when rendering; they never auto-pass.
Client retouch requests are a different schema and are refused here.
The page asks before leaving unsaved work where the browser supports departure
prompts; it has no automatic persistence. Download a partial before closing.

```sh
npm run studio:crops -- render --job /work/crop-job \
  --framing /work/framing.json --out /work/crop-render
```

Open `/work/crop-render/review.html`. It contains every photo/target row, including
holds, with the original, actual crop outlines, pixel dimensions, actual output
and blind-center comparison. **All Photos and Targets** is a compact contact
proof. The actual native-size files are private candidates at this stage.

Inspect each ready result using Fit and Native. Original and Blind Center show
what changed. Select the individual file or reject its framing with a reason.
A geometrically legal portrait can still cut off a chin; reject it. Viewing a
file is interaction evidence, not proof that a person evaluated it. There is no
select-all or wildcard approval. Save/load partial selection is available.
Download one selection return when every ready row has been selected or rejected.

```sh
npm run studio:crops -- publish --render /work/crop-render \
  --selection /work/selection.json --out /work/crop-delivery
npm run studio:crops -- verify --out /work/crop-delivery
```

Publish rechecks the inputs, framing, implementation and rendered PNGs, then
copies only selected actual bytes into `crop-delivery/deliverables/` and
`crop-delivery/delivery.zip`. The ZIP contains only those PNGs. The surrounding
plan, completion and accounting files are private verification records; do not
send the whole job directory as the delivery. Originals, mappings and proofs
never enter the deliverables folder or ZIP. Zero selected files cannot publish.

`verify --out` also accepts a prepared or rendered folder. Keep all original
paths and return files unchanged and available: verification reconstructs the
source-dependent pixels, not merely a checksum list. A changed source, framing,
selection, output, script, inventory or implementation invalidates verification.
A fresh job is required after an implementation change.

```sh
npm run studio:crops -- stop --out /work/crop-job
npm run studio:crops -- --help
```

Stop writes a permanent marker. A stopped source job blocks its render and
publication descendants. SIGINT/SIGTERM is observed between bounded operations;
a partial operation has no valid completion marker. Native synchronous work
already underway must return before the next stop check. Retry in a new folder;
there is no overwrite, destructive cleanup or silent resume command.

| Exit | Meaning |
| --- | --- |
| 0 | Completed without holds/omissions, or help/Stop |
| 2 | Completed with source/geometry holds or an explicitly selected subset |
| 1 | Invalid, stale, changed, stopped or incomplete; not a delivery |

Do not chain intentional partial runs with `&&`. Check exit 2, inspect its rows,
and proceed only with the selected subset.

## Geometry and pixel contract

For target W:H, reduce by gcd to a:b. Use the largest source-contained integer
rectangle `a*k × b*k`, where `k = floor(min(sourceWidth/a, sourceHeight/b))`.
Require `k >= gcd(W,H)` so no axis enlarges. Every protected half-open rectangle,
its requested integer margin and the optional half-open focal point must fit.
Margin is never clipped away to manufacture a pass. If the legal origin interval
is empty, hold that target and retain ready siblings.

Center on the supplied focus, or the protected union midpoint when no focus was
requested. Choose the nearest feasible integer origin, with half ties toward
the smaller top/left coordinate. Rectangles may use 0.001-native-pixel precision;
drawing rounds outward to integer pixels. Right/bottom source-edge focal points
are invalid; right/bottom rectangle edges may equal the source dimensions.

The legal region is copied directly from the original decoded raster. The
same separable Lanczos-3 filter as normal export runs in linear-light RGB,
stretched over `1/scale`, held within the range of the nearest source pixels and
normalized only over pixels inside that region. There is no outside bleed, padded
pixel, sibling-output resize or intermediate JPEG.
The local lossless PNG writer preserves the exact output bytes. Every candidate
fully round-trips at the exact requested dimensions with opaque alpha, and nine
samples agree with the independent two-dimensional linear oracle to at most one
sRGB code value. The fixture tests additionally compare all pixels of small
controls, including native identity and differently coloured crop exteriors.

Source admission reuses the qualified [Graphics Pack](GRAPHICS_PACK.md) native
codec unchanged. PNG metadata, JPEG orientation/ICC and unsupported formats
remain holds. Alpha must be 255 everywhere. Use [Camera Intake](CAMERA_INTAKE.md)
as a separate reviewed operation where applicable. A camera-admitted PNG is a
new input with its own exact bytes and crop grant; a QA original/canonical map
never authorizes cropping, and this command never strips metadata to pass intake.

## Limits and evidence

| Bound | Maximum |
| --- | --- |
| Flat files / named targets / pairs | 64 / 16 / 512 |
| Source bytes | 32 MiB each, 512 MiB total |
| Source dimensions | 8192 px per side, 16 million pixels each, 240 million total |
| Target dimensions | 4096 px per side, 8 million pixels |
| Estimated work | Existing 100 million sampler units per row, 2 billion per job, including comparisons |
| Sampler weights / scratch | Existing 96 MiB / 512 MiB; bounded original/crop buffers in addition |
| Disk reservation / observed RSS / pass time | 4 GiB / 1.5 GiB / 15 minutes |

Processing is sequential and decodes each photograph once per pass. Verification
is a separate pass. `accounting.json` records source bytes, attempted decodes,
decode/render time, renders and candidate output bytes through completion
preparation; CLI wall seconds include final sealing. Render counts include the
private blind-center comparisons. These are measured operations and seconds,
not estimates of designer time saved.

Exclusive file writes and physical-path, identity and byte checks preserve
originals and refuse symlinks/hardlinks. Keep the directories quiescent. This is
not a filesystem sandbox against a hostile process running as the same user.
Unsigned hashes detect changes; a coordinated malicious rewrite of all inputs,
receipts and approvals is not authenticated provenance.

The qualification policy and actual CLI were frozen before candidate inspection
under the external `subject-crops-20261106/qualification/implementation/POLICY.md`
and `subject-crops-20261106/briefs/cli.txt`. The initial bank's 10/24 mathematical
opportunities are distinct from strict source eligibility and creative selection.
The eight raw JPEG originals remain intake negatives. Local operator QA is not
customer approval or a claim of platform, advertising or universal face compliance.

The bounded authoring correction is qualified separately under the external
`subject-crops-20261106/qualification/framing-precision/POLICY.md`. It preserves
the original independent attempts, uses fresh blank-page gestures and genuine
downloaded returns, and compares grouped coordinate entry with the previously
recorded 64 one-pixel edge nudges. That action count is not a measurement of
human time. Qualification records distinguish native pixel fidelity, exact
subset publication and local operator inspection from customer approval.

## Previous framing as an unapproved draft

For repeated sizes of the same originals, prepare a fresh folder with both
optional history arguments. The previous render must be complete, and the
framing file must contain the exact bytes used by that render:

```sh
npm run studio:crops -- prepare --input /work/approved-photos \
  --size square360=360x360 --size portrait400=320x400 \
  --out /work/new-crop-job --approved-srgb --grant-crop \
  --draft-render /work/previous-crop-render \
  --draft-framing /work/previous-framing.json
```

This route supports only **version 1** `photo-crop-job`, `photo-crop-render` and
`photo-crop-framing` history. It validates their exact grammar, completed job and
render inventories/checksums, source snapshots, explicit framing digest, row
bindings and recorded geometry. It does not run old scripts, replace their
producer identity, or certify old pixels against the current implementation.
Ordinary `verify` continues to require the exact producer. Unsupported historical
schemas, missing files, changed historical sources and tampering refuse preparation.
A byte-identical framing copy may be supplied explicitly; the historical
framing path is not treated as authority.

Matching uses the full source SHA-256, native width/height and orientation, with
admission required both previously and now. Names, order and photo IDs do not
match sources. A source key must occur exactly once in each job: all duplicate
current or previous keys remain unseeded, including identical duplicates.
Changed/new/unsupported files remain blank. Each current row records and displays
its match or refusal reason; the private draft record also lists absent prior
photos. Previous files need not be in the new folder but must remain available
at their original historical paths for validation.

The new version-2 prepared job contains a version-1 `photo-crop-draft-seed` record
with the prior job/render/schema/producer and framing digest. Only exact
rectangles, focus, margin and plain supplied description become editable marks.
Every grant starts **false**. Supplied words, including any agent/customer labels,
carry no authority. The initial page explains the imported unapproved state and
per-photo matches/holds before any fresh grant. Review all marks against each
new aspect and deliberately grant each source again. Impossible aspects remain
held under the existing solver. All rendered selections start undecided and all
Fit/Native review flags start false; earlier selections cannot bind a new render.

Seeding occurs once at preparation, before the page can have edits. It adds no
browser import action, persistence or reusable authorization. **Load Partial**
retains its exact same-job semantics, including saved grants, refusal of old-job
returns, pending-coordinate guards and interruption when an asynchronous read
would overwrite newer edits. A seeded version-2 job is deliberately not accepted
as historical input by this bounded version-1 adapter.

Preparation and later render/publication/verification passes revalidate the
history as well as current source and producer fences. Accounting reports
`historicalValidationCount`, `historicalValidationSeconds` and
`historicalValidationBytes` (summed inventoried payload, source and explicit
framing bytes per validation; not total operating-system I/O). CLI wall time
includes this overhead. New source decoding and rendering metrics remain separate.
The existing geometry, linear-light sampler and pixel verification are unchanged.

The prospective contract, exact sizes and expected crop outcomes are frozen in
the external `subject-crops-20261106/qualification/draft-reuse/POLICY.md` and
`expected.json`. Qualification uses the genuine three-camera framing and the
corrected three-product framing, preserves their original receipts, and counts
real UI drawing/edit events separately from fresh grants and image reviews.
It does not reuse the earlier 64 one-pixel correction clicks as ongoing savings
or translate action counts into designer hours. This lane supplies local QA;
independent acceptance remains a separate root responsibility.

The final local receipts live in `qualification/draft-reuse/final/` beneath that
external study. On the real camera set, the ordinary direct authoring path used
11 drawing/edit actions (three rectangles, two focus placements, three margins
and three descriptions) plus five tool-mode clicks; reuse used zero of those,
with three fresh grants in both paths. All nine ready camera outputs and three
ready product outputs received fresh individual Fit/Native reviews and selections.
Three new banner aspects and six whole-product aspects stayed held. Independent
geometry enumeration and a separate full-pixel oracle found zero channel
error across 1,621,200 pixels. Cold and seeded camera renders were byte-identical.
These are local automated QA action counts and inspected results, not designer
hours, customer authorization or independent root acceptance. The focused 48-test
suite, crop typecheck and crop lint passed. The broader `verify:quick` stopped on
unchanged General Image app type errors; `final/audit.json` records their exact
baseline identity and the separate validation scope.
