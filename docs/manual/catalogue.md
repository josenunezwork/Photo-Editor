# Prepare a shop catalog from local listings

`catalogue:prepare` takes listing facts, local images and one presentation policy, then prepares
staged output images, a listing manifest and an exception ledger. It runs unattended on the
device, makes zero provider requests and spends zero provider money. It never follows listing URLs,
scrapes links, downloads a model, changes an editor document, or publishes to a shop.

The default release route starts with Prepare, runs Method with `logos: remove` on the
originals Prepare held, and reports verified native logo fallbacks and remaining holds. Use
`catalogue:fix` for a separately requested correction run.
[ADR 0187](../adr/0187-catalogue-prepare-then-method.md) records the release route and
[ADR 0191](../adr/0191-catalogue-method-removes-corner-logos.md) records the Method logo policy.

Method removes recurring detached margin captions by default, including ordering and optional-part
disclaimers, only when the existing plain-margin and product-clearance checks pass. It learns a
template from at least three distinct source photographs in the selected set; duplicates do not
supply extra witnesses. Overlays, ambiguous marks, product contact and unmatched text still hold.
Use `method run --keep-captions` or a Look with `marginText: "check"` to keep the prior review policy.
Explicitly approved margin templates remain an explicit Look setting.
[ADR 0190](../adr/0190-catalogue-recurring-margin-captions.md) records this default.

## One-command release

```sh
npm run catalogue:release -- --in /absolute/path/to/product-photos --out /private/work/release
# Optionally use an existing on-device Look with logos: remove:
npm run catalogue:release -- --in /absolute/path/to/product-photos --out /private/work/custom-release --look /private/work/shop.look.json
```

Flags: `--concurrency N` (Prepare photos at a time, 1 to 8) and `--jobs N` (Method workers, 1 to 32; the person check
uses up to 4 of them where memory allows)
default to this machine's cores and memory, capped at 8; they are not part of the saved run, so a
resume may use different numbers. `--baseline FRACTION` (greater than 0, at most 1) aligns product
ground lines at that fraction of output height in both Prepare and Method and is bound to the saved
run on resume. `--brand-marks FILE` passes a saved brand-mark file (made by
`--save-brand-marks` on a flat folder of at least three distinct products) to Method so small or
per-SKU `--recursive` folders can still remove shared corner logos; it is bound to the saved run on
resume. `--save-brand-marks FILE` writes marks learned by Method from a flat folder to a new file
(never overwritten, and cannot be combined with `--brand-marks` or `--recursive`). `--dry-run` checks the originals, Look and output folder, prints the
plan (photo count, source bytes, worker numbers) as JSON, and writes nothing to `--out`. `--help` anywhere
on the command line prints usage and exits 0.

Use a flat folder of PNG, JPEG, WebP or HEIC/HEIF originals and an existing private output parent outside that
folder. Prepare reads PNG and JPEG; WebP, HEIC (and `.jpe`) originals go straight to Method, which decodes
them (HEIC with the editor's own decoder, upright, color profile converted to sRGB). Other entries are not
processed but are listed under `skipped` in the dry-run plan and in `report.json`: TIFF, AVIF and other photo formats (`unsupported-format`) and subfolders
(`subfolder-not-read`) count in `skippedPhotos` and make the exit code 2; other files are listed as
`not-an-image`; dotfiles are ignored. Convert such photos to PNG or JPEG and run the same command again.
`--recursive` reads subfolders too: each folder that holds originals is released into the same
relative folder under `--out` with its own `report.json`, every folder gets the same canvas size,
and `release-tree.json` at the top sums them up and lists unreadable entries by relative path. Each
folder is its own set for tone matching. `--recursive` cannot be combined with `--paid-outline`. Without `--look`, the fallback Look is white, 7.5% margin, keep shadow, with JPEG
quality 95 for Prepare, and its square size comes from the folder: the largest of 1000, 1200,
1600 or 2000 px that is no longer than the 25th-percentile long edge of the originals (read from
headers; originals under 800 px count only when none reach it). A folder of 1000 px originals
gets a 1000 px frame, so Method is not asked to enlarge every photo. The fixed 2000 px size
applies only when that edge is 2000 or more, or when no original's size can be read from its
header. An original whose header cannot be read is left out of the count; the readable ones
decide. `audit-set` (below) derives its target with the same rule over the same readable headers, so
a folder whose headers can be read shows the same size in both. When no header is readable the two differ
by design: this fallback keeps 2000 px, while `audit-set` derives its size from the photos it decodes. The quickstart below is a separate, hand-written
2000 px example. Method writes PNGs and editable projects. A supplied Look's size,
background, default margin and shadow also configure Prepare; its other settings apply to Method.
The Look must use `logos: remove` (to run a replace-logo Look, use `npm run method -- run --method LOOK --in DIR --out DIR` instead). Neither stage calls a provider.

A product that would need more than the Look's enlargement limit (1.5x for the fallback Look, 1.25x for a Look that
names none) is never released past it without being marked. Prepare hands it to Method, which finishes it inside the
limit, so size alone does not hold a photo. Method tries, in order:

1. A smaller frame of the same shape, no larger than the original, when the original is smaller than the frame.
2. The Look's own frame with a wider margin, enlarged to the limit, while the product stays within 4 points of the share
   the Look asks for.
3. A smaller frame that shows the product at the Look's share.
4. The Look's own frame at the limit, then native scale.

A frame's shorter edge is never under 1000 px, the marketplace zoom minimum. The `report.json` row carries
`smaller: { width, height, note, fill, review }`: for example `released at 1200x1200, smaller than the 2000x2000 frame:
source too small`, or `released in the 1000x1000 frame enlarged only to the limit (product spans 64% of it): source too
small`. `fill` is the share of the frame the product spans. `review: true` marks a product more than 4 points under the
Look's share, or on a frame cut to its own size, and the review sheet lists it under Needs review.

The marks come from the scale and size of the released picture, whichever stage made it. A product shown small for
another reason, such as keeping clear of a corner logo, is marked too, with a note that does not blame the source.

If Method cannot finish the photo for another reason, Prepare's own picture is released and marked
`overEnlarged: { note, review }`, with the factor and what stopped Method. A photo Prepare held for any other reason
stays held. The report counts `releasedSmaller`, `releasedOverEnlarged` and `releasedForReview`, and the summary line
gives the number to review. Output names and folders are unchanged.

What this means for some options:

- `--no-smaller` turns off the smaller sizes above. A product past the limit is released from Prepare at the Look's full
  size and marked `overEnlarged`, also when the Look keeps small products at their own size. A photo Method would have had to fit stays held as `source-too-small`.
- A Look with a 1x limit is now obeyed by Prepare as well. Its small products are shown at native scale, where Prepare
  used to enlarge them, and are marked for review.
- `--baseline` pictures are the same as before, with no limit in Prepare. A product enlarged past the limit is marked
  `overEnlarged`, and one shown well under the Look's share is marked `smaller`, both for review.
- A release started by an older version, without this limit or with older checks, cannot be resumed. The command says so and changes nothing; use a
  new `--out`. With `--recursive`, every folder is checked before the first one starts.

A resumed run keeps the `--no-smaller` setting it started with.

A photo whose product runs out of its own frame is released with the advisory `the photo cuts the product off at the
bottom` (or `top`, `right`, `left`), and `productCutOff` counts them. It is a note, not a hold: the picture is the same
as without it, and the exit code does not change. The review sheet lists the photo under Needs review, and the package
leaves it out until you accept it. Prepare measures it on the photo's outermost row and column of pixels: the product
must cover more than 2.5% of one side. A product that only comes near the frame does not count, nor does a soft shadow
that runs out of it. `catalogue:prepare` shows the finding as
`render:product-touches-photo-edge(bottom=0.402,limit=0.025)` and lists the photo for review. Not checked: a photo with
its own transparency, one that Prepare cannot read (WebP, HEIC), and a saved Look run with `npm run method`.

A photo with a person or a hand in it is not released as a main image: it is held as a lifestyle photo
(`room-scene:lifestyle-source`, grouped under `room-scene`), whichever stage would have released it. Before the
report is written, every photo about to be released is checked on device with the bundled person model. A person
mask lying almost wholly on the product (the model can call a watch or a mug a person) is set aside only when the
object model measures it on the product and SAM 3.1, when installed, confidently sees no person or live animal (an
animal that SAM also sees as a toy or sculpture is the product); without SAM it keeps the hold. The row carries `personCheck: { verdict, personShare, samSeesPerson }` when the model found a
mask. A photo the check cannot read is held as `person-check-unavailable`. Its stage outputs stay on disk but are
not listed as released.

When a photo is held because its product could not be outlined, a [second model](../OUTLINE_LOCAL_SETUP.md) on this
device can try again, if you set one up. Its picture is only a draft: the photo stays held with
its reasons, and `secondOutline` on the row says that nothing has checked that the whole product is there. The package
leaves it out until you accept it on the review sheet.

The command saves its listings, presentation spec, Look and exact `prepare-held-sources.json`
list beside the `prepared/` and `method/` stage folders. `report.json` gives one row per photo,
released paths relative to the output directory, original stage reasons, holds grouped by the check
that held them (including `room-scene` and `source-too-small`; measured details stay in each row's
reasons), and an `advisory` on released photos: `logo kept: removal unsafe`, or `the photo cuts the product off at the …`
(see above). With `--paid-outline`, a photo cut out with the service's outline stays held, also when the picture passed
every check: no check can tell that such an outline holds the whole product. The picture is the photo's draft
(`draft.stage` is `outline`), its `advisory` says what to look for, and the exit code is 2. Accept it on the review page
to package it. A report from an older version may list such a picture as released; the review page and the package treat
it as one you still have to look at. A photo that needs a larger original is listed only under
`source-too-small`, and a room scene Method read as a busy scene only under `room-scene`; other groups can overlap,
so use the top-level `held` count for the number of held photos. Originals with Prepare errors
stay held. Method sees only held originals that Prepare has not already released.

Rerun the same command to resume. A finished release where nothing changed only checks the hashes of its originals and
pictures and gives the same report. After you replace, add or remove photos in the input folder, the same command makes
only those photos again and keeps the rest with their numbers and file names. `release-work.json` records what makes that
safe: each kept photo has the same original, the same output files, the same Look, and the same version of the code and
models. If any of these differs or cannot be read, the photo is made again; after an update of the tool that is every
photo. A photo Prepare failed on after an update stays marked until it is made again. Other photos can be made again too,
when a new one changes the brightness target of its product or the logos and captions shared across the folder. Method
learns those, so when every new photo passes Prepare, one kept Method photo is made again to find out; if they changed,
the other kept Method photos are too, and the run says how many. The canvas size stays as it was, also with
`--recursive`. An accept or reject about a replaced photo no longer counts, and the package leaves the photo out until
you answer again. An answer follows its original when the file gets another name, moves to another folder, or leaves and
comes back. Later Method
runs of a release are in `method-updates/`; earlier ones are left as they were. A release with paid outlines takes
changed photos too: only new ones are sent, a higher `--spend-cap` goes on with the photos that were left, and a run
without `--paid-outline` sends nothing and still shows the drafts made before.

`release-state.json` says whether the release is complete. It is `working` from a run's first write to its last, and
`catalogue:package` and `catalogue:review` answers are refused while it is `working`: run the same command again to
finish it. A release started with `--recursive` is always continued with it, and one started without it, without it;
the other form is refused before anything is written.

An unfinished run is continued: the stages reuse their journals, which verify their own outputs. Prepare's source logo check also keeps the
set's learned corner marks and each "nothing to clean" answer under `prepared/mark-guard/`, keyed by
file contents, so a resume rechecks only photos that had a mark or a hold. A changed Look or changed settings need a fresh
output directory. When the Look removes logos, Method sets a small detached piece in a corner of a plain backdrop aside as a
logo before it counts products (receipt `cornerMarksSetAside`), so a badged photo is no longer held as
"more than one product"; a mark pressed against the product is still not removed. Exit **0** means every photo released; **2** means the run completed with holds or skipped photos;
**1** means invalid inputs or an incomplete run. An interrupted stage writes `complete: false` and
exit code 1 in the combined report when possible. Do not publish an incomplete report. The commands
below remain available for listing metadata, custom Prepare specs, and manual stage execution.

## Batch quickstart for a local folder

Run from this checkout with its npm dependencies installed. `automation:agent-preflight` checks
the agent tools (Codex, agy, Node); pass `-- --pipelines` to also inspect local batch runtime
capabilities (isolated `python3 -I` with NumPy/SciPy, Playwright Chromium binary, configured
`engine.json` local model paths, and the local IS-Net weights cache) without launching a browser
or making network calls. The catalog's own stage requirements (Chromium with WebGL2,
NumPy/SciPy) are checked at the start of every Prepare run and saved as `preflight.json`. Set `PHOTO_INPUT` to a flat folder
of product PNG/JPEG originals. The private work directory must be outside that folder; outputs
and input JSON live there, while originals stay unchanged. No credentials or provider are needed.

```sh
npm run automation:agent-preflight -- --pipelines
export PHOTO_INPUT="/absolute/path/to/product-photos"
export BATCH_WORK="$(mktemp -d /private/tmp/catalogue-XXXXXX)"
node --input-type=module <<'JS'
import { readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const files = readdirSync(process.env.PHOTO_INPUT, { withFileTypes: true })
  .filter(f => f.isFile() && /\.(png|jpe?g)$/i.test(f.name))
  .map(f => f.name).sort();
if (!files.length) throw new Error('Choose a folder containing PNG/JPEG photographs.');
writeFileSync(join(process.env.BATCH_WORK, 'listings.json'), JSON.stringify({
  listings: files.map((path, i) => ({ id: `product-${i + 1}`, title: `Product ${i + 1}`, images: [{ path }] }))
}, null, 2));
writeFileSync(join(process.env.BATCH_WORK, 'spec.json'), JSON.stringify({
  version: 1, background: '#ffffff', shadow: 'keep',
  sizes: [{ name: 'square', width: 2000, height: 2000 }],
  format: 'jpeg', quality: 95, framing: { rule: 'centre', margin: 0.075 }, mark: null,
  filename: '{listingId}-{n}.{ext}',
  blockingQc: ['segmentation', 'drift', 'halo', 'fill', 'centre', 'background', 'components'],
  stages: { separation: 'editor', tone: 'match' }
}, null, 2));
JS
npm run catalogue:prepare -- --listings "$BATCH_WORK/listings.json" --assets "$PHOTO_INPUT" \
  --spec "$BATCH_WORK/spec.json" --out "$BATCH_WORK/prepared" \
  --local-only --on-error report-and-continue --dry-run
# Run the same plan; --resume also works on a new destination.
npm run catalogue:prepare -- --listings "$BATCH_WORK/listings.json" --assets "$PHOTO_INPUT" \
  --spec "$BATCH_WORK/spec.json" --out "$BATCH_WORK/prepared" \
  --local-only --on-error report-and-continue --resume
cat "$BATCH_WORK/prepared/summary.md"
```

Keep these JSON inputs stable for retries: rerun the final command to reuse intact output images
and retry errors, or add `--dry-run` to see each planned action first. The final output paths
are in `summary.json` and `manifest.json`; do not collect stage thumbnails as deliverables.
This example asks Prepare for 2000 px square JPEGs. The 0.075 margin requests 85% fill on the
whole product's longest axis (measured across matte bounds including thin straps, laces and glass
rims). With `stages.separation: "editor"`, the quickstart uses one reused local headless
Chromium + WebGL2 editor session to run the editor's cached on-device cutout
and GPU edge refinement across the whole set, converts CMYK and wide-gamut ICC inputs (Adobe RGB,
Display P3, ProPhoto RGB, ISO Coated CMYK) to sRGB automatically, normalizes product brightness
and white balance across the set when `stages.tone: "match"` is selected, and re-opens each
written JPEG/PNG to verify border purity, matte-to-source coverage sanity (catching label-only
shrinkage), edge-band halo freedom, framing, dimensions and 8-bit sRGB container headers. Images
that pass post-encoding qualification are marked `approvedForRelease: true` (`PASS` in
`summary.json`). Exit 0 means the report was completed, even with held rows; exit 1 means it was
completed and at least one photo failed.
Continue with the held-source handoff after Prepare completes successfully.

## Run Method on the originals Prepare held

Use the same `PHOTO_INPUT` as Prepare's `--assets` and keep the originals unchanged between runs.
Use `manifest.json` from the completed Prepare run. It identifies each row by listing and image
ID and gives the original path as `sourceImage`. Take the paths with `status: "held"` and
`approvedForRelease: false`. If several rows share an original, pass its path once. A source
already approved by Prepare is excluded, and its other listing rows can still need review.
Keep `error` rows and any unapproved `prepared` rows in the review report.

```sh
node --input-type=module <<'JS'
import { readFileSync, writeFileSync } from 'node:fs';
import { join, posix } from 'node:path';

const work = process.env.BATCH_WORK;
const manifest = JSON.parse(readFileSync(join(work, 'prepared', 'manifest.json'), 'utf8'));
if (manifest.schema !== 'catalogue-manifest-v1' || !manifest.rows.every(row => row.complete === true)) {
  throw new Error('Use the completed Prepare manifest.');
}
const sourcePath = row => posix.normalize(row.sourceImage);
const released = new Set(manifest.rows.filter(row => row.approvedForRelease === true).map(sourcePath));
const held = manifest.rows
  .filter(row => row.status === 'held' && row.approvedForRelease === false)
  .map(sourcePath)
  .filter(path => !released.has(path));
writeFileSync(join(work, 'prepare-held-sources.json'), JSON.stringify([...new Set(held)], null, 2) + '\n');
JS
```

If the list is empty, skip Method and report the Prepare results. Otherwise use an ordinary
on-device Saved Look with `artifact.logos.policy` set to `"remove"`. For the quickstart above, the
following creates a new Look with matching size, background, margin and shadow. Method's output
is a PNG and an editable project for each written photo.

```sh
npm --silent run method -- create --file "$BATCH_WORK/remove-logo.look.json" \
  --name "Catalogue fallback" --size 2000x2000 --background "#ffffff" --margin 0.075 --shadow keep --remove-logo

npm --silent run method -- run --method "$BATCH_WORK/remove-logo.look.json" \
  --in "$PHOTO_INPUT" --out "$BATCH_WORK/method" \
  --sources "@$BATCH_WORK/prepare-held-sources.json" --catalogue-release --json \
  > "$BATCH_WORK/method-summary.json" 2> "$BATCH_WORK/method-progress.log"
```

For a different presentation, use its approved settings with a remove-logo Look.
`--catalogue-release` retries a qualifying logo refusal once with the original photo and the
keep policy. A passing retry with a verified logo releases only at native size, in the same
corner and inset, with unchanged ink. A verified logo that fails those checks is held as
`logo-kept-not-native`. A passing retry with no verified mark uses the ordinary keep result.
Explicit keep Looks retain their existing behavior. The JSON list is limited to 1 MB and
contains paths relative to `--in`. Use regular original files. For larger sets, use disjoint
source lists and separate Method output directories. When running `method run` by hand with
`--sources` on a subset, add `--witness-sources` (same forms as `--sources`; it must include every
`--sources` path) so shared corner marks and captions are still learned from the wider set. The release
command does this itself, using every original in the folder, and does not accept the flag. See the [Saved Look CLI guide](saved-look-cli.md)
for model availability and how to reuse an existing brand-mark file when a subset is too small
to learn shared marks.

## Audit a folder before a run

`audit-set` reads a flat folder of PNG, JPEG, WebP or HEIC originals (`--recursive`: subfolders too, as
one set, photos named by relative path), derives the Look target a run would use,
and lists the photos that drift from the set. It is local, makes no provider request and writes
nothing unless `--out` or `--write-look` is given.

```sh
npm run catalogue:prepare -- audit-set --in /absolute/path/to/product-photos --out /private/work/audit
# Optionally also write a runnable .look.json from the derived target:
npm --silent run method -- audit-set --in /absolute/path/to/product-photos --write-look /private/work/derived.look.json
```

The same command also runs as `npm --silent run method -- audit-set ...`. `audit-set --help` prints
its usage and exits 0. `--write-look FILE.look.json` writes a new on-device Look built from the derived
target (size, margin, background, shadow, maximum enlargement, and `whenTooSmall`) when at least three
photos are measured, refuses to overwrite an existing file, and records `look: { file, methodDigest }`
in the JSON output; any derived `baselineFraction` stays in the audit JSON for runtime `--baseline`.

`--limit N` (3 to 500, default 48) caps how many photos are decoded and measured, spread evenly across
the folder; every header is still read for size drift. The table goes to stderr, the JSON to stdout, and
`--out` also saves it as `set-audit.json`. The rows below come from the tool run on synthetic photos (a test
rebuilds them and compares), so the two cannot drift apart; the header lines are illustrative:

```text
Set audit: 120 photos, 48 measured, 3 drifting.
Target: 1600x1600, margin 0.08, background #f4f2ee, shadow contact, small sources keep-size.
Set: backdrop #f4f2ee, shadow contact.

Photo | Why | $0 unlock
img-017.png | backdrop differs from the set backdrop | Recolour the backdrop to the set backdrop (local backdrop match).
img-093.png | source long edge 600 px needs more than 1.25x to fill 1600 px | Needs a cleaner original (at least 800 px on the long edge for the smallest frame, 1000 px), or keep the native size (whenTooSmall: keep-size).
img-101.png | source long edge 1100 px needs more than 1.25x to fill 1600 px | Keep the native size (whenTooSmall: keep-size) or fit a 1200 px canvas.
```

Read the table by row. Photo is the file name; Why lists what differs from the set median (backdrop
color, each margin, ground line, shadow style, strength, direction or edge softness) or that the
source is too small for the target canvas; $0 unlock is the local change that would fix it (re-frame,
recolor the backdrop, match the shadow, keep native size or use a smaller canvas). A smaller canvas
is offered only when the source can fill it within the 1.25x enlargement limit; a source below that
for the smallest (1000 px) canvas is told it needs a cleaner original. Photos that match the set do
not appear. A source is listed as too small only when its long edge times 1.25 falls short of the canvas, so a
1300 px source does not appear under a 1600 px canvas (1300 x 1.25 = 1625).
The JSON `drift` rows carry the measured value, set median and limit for each reason. `Target` needs at
least three measured photos; fewer print a note instead. Unreadable files are listed as `Unreadable:`,
including photos whose header cannot be read (left out of the size rule), photos in formats the run does
not read, and subfolders.

## Report the release and the remaining holds

- **Prepare releases.** Use the output paths on rows with `approvedForRelease: true` in
  Prepare's manifest.
- **Method releases.** Use the `written` rows in Method's `receipt.json`. Its `source` is relative
  to the same original folder as Prepare's `sourceImage`. Exit 2 is a partial run and retains the
  successful rows. Read stderr for exit 1 and treat the unfinished handoff as unresolved.
- **Verified native logo fallbacks.** Flag written rows with `execution.catalogueLogo.status`
  equal to `kept-unsafe`. Method's `exceptions.json` lists these as the advisory
  “logo kept: removal unsafe.” Report them separately from clean removals and count them as
  Method releases.
- **Holds for review.** List each remaining photo and its listing and image IDs, with the reasons
  from Prepare's `exceptions.json` and, when attempted, Method's `exceptions.json`. Include
  Prepare errors and unapproved rows that did not enter Method. Record the manifest status
  when a row has no exception reason. Keep images awaiting review with their evidence.

Count and charge each photo once, at the route that released it. Attribute stage measurements
to the route that ran those stages. Count safe logo removal at either stage as right. When
scoring a kept logo, inspect its native size, corner, inset and unchanged ink under
[ADR 0186](../adr/0186-catalogue-corner-vendor-logo-policy.md).

## Inspect and package a finished release

Five local commands inspect or package a finished release:

```sh
# Build review.html and review.json inside a flat or --recursive release folder
# (decodes PNG, JPEG, WebP, HEIC/HEIF, camera RAW and profiled CMYK previews)
npm run catalogue:review -- --release "$BATCH_WORK/release"

# Record your answers: the file the review page saved, or photos by name
npm run catalogue:review -- --release "$BATCH_WORK/release" --answers ~/Downloads/release-answers-20260101120000000.json
npm run catalogue:review -- --release "$BATCH_WORK/release" --accept mug.jpg --reject lamp.jpg

# Count each held photo once by the last stage that held it (flat or --recursive release)
npm run catalogue:holds -- --report "$BATCH_WORK/release"

# Compare two flat releases by original source byte hash
npm run catalogue:compare -- --a "$BATCH_WORK/release-a" --b "$BATCH_WORK/release-b"

# Audit margins, backdrop and route splits across released images (add --fail-on-drift for exit 2 on drift)
npm run catalogue:drift -- --release "$BATCH_WORK/release"

# Collect verified released outputs into one folder or ZIP (flat or --recursive release)
npm run catalogue:package -- --release "$BATCH_WORK/release" --dir "$BATCH_WORK/packaged"
npm run catalogue:package -- --release "$BATCH_WORK/release" --file "$BATCH_WORK/catalogue.zip" --sku-map "$BATCH_WORK/sku-map.json"
```

The review page shows a held photo's finished draft beside its original, marked **Draft, not released**, when a stage
finished one. The draft comes from the last stage that made a picture, and `report.json` names it under `draft`. Press
**Accept** or **Reject** on any picture, then **Save answers**, and run the command the page shows. The page keeps
unsaved answers in the browser until they are recorded. `--accept` and `--reject` do the same by photo name, for the
picture the last review page showed (in a `--recursive` release, name the photo with its folder).

Answers are kept in one `review-decisions.json` at the top of the release, also with `--recursive`, and rerunning the
release does not touch it. The last answer about a picture counts for every identical copy of the photo in the release,
at once. Answers that older versions kept in each folder are read in once; if two of them disagree, the photo stays out
and is listed for you to look at again. An answer
is about the exact picture and original you saw, not about the photo's name. If either changes, the answer no longer counts and the photo asks again.
Answers that cannot be tied to a present picture are listed and not recorded (exit **2**); the others are saved. Run the
same file again once the picture is back: answers already recorded are skipped, and the missing ones are tried again.

- `--accept` and `--reject` replace your earlier answer.
- A file saved by the review page replaces only an answer the page had shown you when you clicked. If you have answered
  that photo another way since, your present answer stays, and the photo is listed and not applied (exit **2**). To
  change it, use `--accept` or `--reject`, or make a new review page and answer there.
- To carry answers to a fresh `--out`, pass the old `review-decisions.json` to `--answers`. Only identical pictures take
  them, and only photos you have not answered in the new release. A different answer is listed and not applied (exit
  **2**); use `--accept` or `--reject` to change it. Any file that the review page did not save is treated this way.
- When one file holds both an accept and a reject for a picture and does not say which came last, the reject counts.

Dates in a file never decide which answer is newer. The release's own verdict in
`report.json` never changes.

### Let a named reviewer look at the stuck photos

```sh
# Finish the release, then write its stuck photos and their finished pictures to a new folder
npm run catalogue:release -- --in "$PHOTO_INPUT" --out "$BATCH_WORK/release" --review-pack "$BATCH_WORK/to-review"
# Or write the pack of a release that is finished, without running it again
npm run catalogue:release -- --out "$BATCH_WORK/release" --review-pack "$BATCH_WORK/to-review"
# Record the answers. This runs no batch and asks no model
npm run catalogue:release -- --out "$BATCH_WORK/release" --answers "$BATCH_WORK/answers.json" --reviewer Ana --person
npm run catalogue:release -- --out "$BATCH_WORK/release" --answers "$BATCH_WORK/answers.json" --reviewer claude --owner-said "yes, look at them"
```

The tool sends nothing. **Opening the folder in a coding agent sends those photos to that agent's provider**, so an agent
does it only when the owner of the photos asked for it in that session. The folder holds at most 60 stuck photos and is a
few hundred kB for each; `0-READ-FIRST.txt` says how to answer. Photos in which the device sees a person or a room are left
out. Delete the folder when you no longer need it.

An answer is the number of a picture, `keep` (the photo is better left as it is), `none` or `unsure`. Only a number accepts
anything; every other photo stays with you. An answer counts for the exact pictures that were looked at: if the photo or
its picture changes, it asks again. The same answers file twice gives the same result.

Some items are checks: pictures of this release that are known to be good, or were spoiled on purpose. The output says
how the reviewer did. An agent fails when it accepts two spoiled ones, or a single one with an old backdrop, also a pale one, a hard shadow
or a badge left in it. Then no agent has a say in this release. One that refuses most good ones can only suggest, and the
output names those pictures: look at them again, because the tool may be the one that is wrong. The checks find a careless
reviewer; they do not prove a good one. An agent has to answer every item, and gets one look at each photo; a later pack
is for you, and you may leave items out. Leave the folder as it is until the answers are recorded: when a check's picture
is gone or changed, an agent can only suggest, and when a text in it was changed, that pack takes no answers any more.
Write a new one then.

The first 30 pictures that agents accept on your computer are kept in `Pictures/GIMPshop/First agent accepts` in your home
folder. Open `index.html` there to see each beside its photo. They are copies; delete the folder when you have looked, and
the next 30 are kept again.

An accepted photo is **Accepted by NAME**, never Ready. In `report.json` it stays `held`, with `acceptedBy`, and the exit
code stays **2** while any photo is held. `catalogue:package` puts it in its own folder, `accepted-by-NAME/`, and counts it
under `acceptedBy`, not in `byRoute`. For now an agent can only suggest: its picks are marked `suggestedBy` and come
first on the review page. `--person` works only at a terminal, and an agent cannot use `catalogue:review --accept`. A
file given to `catalogue:review --answers` is always recorded as your own answers, whoever runs the command: give an agent
only a file that you saved on the review page.

`catalogue:holds` accepts a flat `report.json`, a recursive `release-tree.json`, or a release
folder (aggregating across `folders[].report` with folder-prefixed photo paths when
`release-tree.json` is present). `catalogue:drift` exits `0` after printing the JSON receipt and
summary table unless `--fail-on-drift` is passed, in which case it exits `2` when any per-row
flag, route split, backdrop drift against the Look, unreadable image output, or changed sidecar
is found (and `1` on usage or read errors).

`catalogue:package` reads `report.json` or `release-tree.json` from a completed release, verifies every packaged
file's SHA-256 against the report, and copies released outputs into a new/empty `--dir` or new `--file` `.zip`
without writing into the release or overwriting existing files. By default it keeps each photo's original relative
path with the real output extension (`.jpg` from Prepare, `.png` from Method or paid outline) and skips `.gimpshop`
editable projects; pass `--include-gimpshop` to copy them too, or `--sku-map FILE` (a JSON object from
release-relative source paths to unique portable SKUs) to name outputs by SKU. No format conversion is performed.
It leaves out held photos, released pictures still marked for review (`smaller` or `overEnlarged` with `review`, a
service's outline in an older report, a logo kept because removing it was unsafe, or a product the photo cuts off),
pictures you rejected, and photos whose picture changed after you answered.
A held draft or a marked picture goes in once you accept it on the review page. The receipt lists the photos left out
under `leftOut`, with the reason, and the summary names them.
It prints the JSON receipt to stdout and a short summary to stderr; exit **0** means every photo is in the package,
**2** means some photos were left out or not read, and **1** refuses incomplete,
empty, tampered or colliding packages without writing output.

## Prepare from existing listings

Set `PHOTO_INPUT` to the assets directory and `BATCH_WORK` to a private work directory outside
it. Supply your saved listing metadata and presentation spec, then use the same held-source
handoff and reporting steps.

```sh
npm run catalogue:prepare -- \
  --listings /shop/scrape/listings.json \
  --assets "$PHOTO_INPUT" \
  --spec /shop/shop-presentation.json \
  --out "$BATCH_WORK/prepared" \
  --local-only --on-error report-and-continue
```

Use Node 24 LTS (minimum Node 20.19), the repository's installed npm dependencies, and `python3`
with NumPy and SciPy importable in isolated mode (`python3 -I -c "import numpy, scipy"`). The
preflight prints each stage's requirements, status and exact remedy before creating output work.
The `editor` stage used in the quickstart requires local Chromium with WebGL2.
The `marketplace-cpu` separation route needs no container, GPU or browser unless ordinary tone
matching is selected. Optional SAM, tone backends and web delivery are separate capabilities.
Prepare never selects them automatically. The `web:delivery` pipeline requires Node major 24.

For listing/spec preparation, `--concurrency N` selects 1–8 supervised editor sessions within
one invocation. Without the flag, Prepare sizes the pool from the machine: one session per spare
CPU and per 4 GiB of available memory, at most 4 and at least 1 (an 18-core, 64 GB Mac gets 4).
Set `GIMPSHOP_PREPARE_CONCURRENCY=1` (any 1–8) to pin the automatic count, for example when a
scheduler gives the run one browser slot; an explicit `--concurrency` still wins. The pool never
exceeds the number of photos needing that pass. The log shows the resolved session count and
`requested auto` when no flag was given. On the 142 development photos, 4 sessions took Prepare
from 269.6 s to 123.4 s with byte-identical outputs and the same release decisions. Eight sessions were no faster than
four, even on an idle 30-core Mac, so the automatic count stops there.

On the development batches, one session peaked at 4.96 GiB of aggregate resident memory for
43 mailbox photos and 5.66 GiB for 99 locker photos. With `--concurrency 2`, those peaks rose to
8.46 GiB and 9.17 GiB. The second session added about 3.5 GiB in each batch, which is why the
automatic count budgets 4 GiB per session. Use these figures to budget headroom for a higher
`--concurrency` on a machine with more memory, then measure a
representative batch. The measurements include the CLI and its child processes, count shared pages
in each process, and vary with the input photos and output sizes.

Whole-set mark learning and tone planning remain ordered. Each photo renders on the session that
analyzed it, preserving eligibility for its cached analysis; cache eviction can still require a
new analysis. Rows and journal records publish in input order even when photos finish out of order.
Resume verifies the same identities and outputs at any concurrency. Concurrency changes execution
time, not the presentation spec, image bytes or release rules. Real manifest timings can differ.
The entire `marketplace-cpu` separation path stays serial, including with `--only`. The separate
`--program` route does not accept this flag. Batch scheduling still uses one `browser` slot per invocation,
so a scheduled run that must stay within one Chromium sets the pin above.

## Inputs

Listing metadata is retained as supplied. Each listing needs a unique nonempty `id`, `title`, and
an ordered nonempty `images` array. An image needs a path relative to `--assets`; subfolders are
supported. Absolute paths, parent traversal and symlinks escaping the assets root are refused.
Images are read locally. A missing or unsupported individual image becomes an exception.

```json
{
  "shop": "North Shop",
  "listings": [{
    "id": "SKU-005",
    "sku": "005",
    "title": "Red ceramic mug",
    "price": 18,
    "currency": "USD",
    "pageUrl": "https://example.invalid/products/005",
    "outboundLinks": ["https://supplier.invalid/005"],
    "attributes": { "colour": "red" },
    "images": [
      { "id": "front", "path": "images/005-front.png" },
      { "id": "side", "path": "images/005-side.jpg" }
    ]
  }]
}
```

An image's stable ID binds its listing ID and explicit image `id`, or its relative path when no
image ID is supplied. Explicit image IDs survive a source rename. Image order is retained separately;
reordering an array does not change image identity. Duplicate paths need distinct explicit image IDs.
Top-level scrape facts, arbitrary listing fields and per-image metadata remain in `manifest.json`.

The closed `shop-presentation.json` schema rejects unknown fields and unsupported policies with
a field-specific error. Every field below is required except `stages` and `shadow`:

```json
{
  "version": 1,
  "background": "#ffffff",
  "shadow": "keep",
  "sizes": [{ "name": "shop", "width": 800, "height": 800 }],
  "format": "png",
  "quality": 95,
  "framing": { "rule": "centre", "margin": 0.075 },
  "mark": { "file": "shop-mark.png", "anchor": "bottom-right", "inset": 24, "opacity": 75 },
  "filename": "{sku}-{n}-{slug}.{ext}",
  "blockingQc": ["segmentation", "drift", "enlargement"],
  "stages": { "separation": "editor", "tone": "match" }
}
```

- `background` accepts `#ffffff` on all stages and any 6-digit `#rrggbb` color when
  `stages.separation` is `"editor"`. `shadow` is optional (`"keep"`, `"rebuild"`, or `"none"`,
  default `"keep"`), controlling whether the original soft studio contact shadow is preserved or
  synthesized subtly on the policy background. Centered framing (`"centre"`) is the shipped rule.
- `margin` is the per-side margin on the subject's longest axis of the intermediate square:
  fill = `1 - 2 × margin`. It is between 0 and 0.475. Differently shaped products do not receive
  equal margins on all four sides. Rectangular targets contain that square, adding white padding.
  A long shadow cast to one side stays in the picture but does not count toward the size or the middle.
- Supply 1–32 named sizes, each up to 4000 px per side and 8 MP. The longest-side square master
  must also fit graphics pack's 16 MP source limit. Names are unique ignoring case.
  Images run independently so a catalog can exceed the inner tools' directory-entry limits.
  No catalog-wide 200-image ceiling is imposed. Inner memory/work limits still apply to an image.
- Format is `png` or `jpeg`; quality is an integer from 1 to 100 (ignored for lossless PNG).
  Graphics prepare/pack produces exact-size PNG masters; after optional marking, the shipped
  marketplace JPEG encoder produces 4:4:4 JPEGs at the requested quality. This lossy final step
  is decoded to check dimensions, but post-JPEG color and halo quality remain unchecked.
- Set `mark` to `null` for no mark. A supplied mark is relative to the spec file, has visible
  transparency and must fit each target at native size. Anchors are `top-left`, `top-right`,
  `bottom-left`, `bottom-right`; inset is integer pixels and opacity is 1–100 percent.
- For proportional placement, use `"mode": "relative"` with `widthFraction`, `insetFraction` and
  `minHeightPx` in place of `inset`. Width and inset are fractions of each output’s short edge
  (for example, `0.2` and `0.04`). The artwork keeps its original aspect ratio to the nearest
  pixel. Set `minHeightPx` to the smallest acceptable rendered artwork height. When the minimum
  increases the logo’s size, the variant is retained for review. If the logo cannot fit, would
  overlap the product, or loses measurable visibility, the variant is retained unmarked for review.
  Each variant records its actual placement and any review reason in `evidence.markPolicy`.
- Filename tokens are `{sku}`, `{listingId}`, `{imageId}`, `{n}` (one-based image order), `{slug}`
  (title), `{size}` and `{ext}`. `sku` falls back to the listing ID. Values become safe basenames;
  the selected format determines the extension. Collisions, including case-insensitive collisions
  and multiple sizes without `{size}`, receive a stable image-ID and size suffix. Template lookup
  never evaluates code or reads arbitrary metadata paths.
- `blockingQc` lists the shipped marketplace rules whose **non-pass** findings hold an image.
  Available rules: `background`, `fill`, `size`, `aspect`, `centre`, `halo`, `fringe`, `holes`,
  `components`, `shadow`, `drift`, `subjectArea`, `subjectVisible`, `sourceFrame`, `enlargement`,
  `segmentation`, `specks`, `subjectContrast`, `backdropLeak`. Every non-pass result is recorded,
  including advisory findings outside this list. Held output images remain available for review.
- `maxEnlargement` (optional, 1 to 64) holds an image whose product must be enlarged more than this to fill its frame,
  with the factor in the reason. It needs `stages.separation: "editor"`. Without it, only the `enlargement` rule in
  `blockingQc` can hold for size.
- `stages` defaults to the two names shown. `CatalogueStage` and `StageRegistry` in
  `scripts/catalogue/stages.ts` are the integration hooks for new local tone and separation adapters.
  Names select only reviewed repository registrations; a spec cannot choose executable paths,
  arbitrary imports, shell programs, provider recipients or spending. Unavailable names fail preflight.

The shipped separation is the marketplace CPU border/alpha heuristic. It can preserve clutter or
miss holes; it is not semantic product recognition. When no plain-background matte or qualified
local model is available, it retains the full photograph with a failed segmentation check
rather than cutting a product down to a high-contrast label. This preserves the source background;
85% frame fill then does not establish 85% subject fill. The `none` tone stage preserves color rather
than claiming measured color normalization. Enlargement can occur in marketplace layout and is
reported by its QC; include `enlargement` in blocking rules when that needs review. Graphics pack
does not upscale its already prepared master.

## Stages and outputs

The marketplace CPU path calls the production implementations behind `marketplace:batch`,
`graphics:prepare`, `graphics:pack`, and `studio:assets mark`. When invoking
`npm run marketplace:batch` directly from a coding agent, pass `-h` to print usage to stdout
(exit 0), or `--json` to send progress lines to stderr and emit one JSON summary object on
stdout when the run completes (usage and runtime errors still print to stderr and exit 2).
`--help` stays a usage error (exit 2).

Run directly, `marketplace:batch` ends every photo as `pass`, `look` or `held` with a `reason`:
`verdict`, `reason` and `damage` per image in `report.json`, `photoVerdict` and `photoReason` in
`report.csv`, and the counts as `verdicts` on stdout. `pass` means every checker rule passed; `look`
means a rule warned or failed and a person should check it (with `--mask-dir`, a failed rule means `held`); `held` means do not use it. A photo whose
product could not be cut out is held and gets no picture, instead of the whole photo in a white
border; one that already stands on white, with no usable cutout, keeps its picture and gets `look`. A cutout that lost, tore
or whitened a part, or kept old backdrop, is held and written to `held/<profile>/` instead of
`images/<profile>/`; a picture an earlier run in the same folder delivered for it is moved there too ([the damage check](catalogue-consistency.md#pass-look-or-held)). A supplied
`--mask-dir` cutout is not checked for damage. With `--on-error fail`, held photos also exit 2.

The command measures its own cutouts on the photo (`segmentation.confidence`): whether the outline follows edges, whether
backdrop is left inside, and whether anything is left outside. `pass` needs clean measures and one connected product. It
also needs two cutters that agree; a photo only one could cut out is `look`. So is any cutout, a transparent PNG's too, that
touches the edge of the photo, and a transparent PNG with an even pale area that may be backdrop. A plain backdrop with uneven light, a tint
or a dark color is cut out along the photo's edges; this leaves the cast shadow out. The same second cutter replaces a
damaged cutout when its own result is clean. Rooms, and people or products that reach the frame, stay held. A small photo
enlarged up to four times can pass; the row's `note` gives the factor.
`catalogue:prepare` runs without these holds and keeps its own rules.

The marketplace CPU path passes only report-designated
outputs to the next stage. The editor path applies the supplied mark to the framed pixels in
memory and keeps a hash-checked crop of the unmarked frame for the branding close-up in triage.
Every row gets an isolated immutable attempt folder with snapshots of the source and supplied mark.

The output directory must be separate from the assets, listings, spec and mark. It contains:

| Path | Contents |
| --- | --- |
| `manifest.json` | Full listing continuity, shared listing snapshots keyed by SHA-256, original filename, URL, source/output hashes, ordered image IDs, per-row spec, stage evidence, QC and zero-provider facts |
| `manifest.csv` | One row per output, or one row for an image without outputs, for spreadsheet review |
| `exceptions.json` | Image/listing identity, stage, reason, blocking status and available evidence for every failure or non-pass QC finding |
| `summary.md` | Counts, retained per-stage wall times, grouped exception reasons, consistency findings and unchecked claims |
| `summary.json` | Per-image status, retained wall time, output paths, reasons and recovery steps; checkpointed after each completed image |
| `consistency.json` | Shipped set-summary background checks, fill/center/groundline spreads and outliers across marketplace output images |
| `preflight.json` | The environment table for this invocation |
| `candidates/<input-and-spec-hash>/<attempt>/…` | Named final output images, separate from original sources and proof files |
| `stages/<image-id>/attempt-000001/…` | Original snapshots, intermediate reports, size/mark proofs and a final row record |

`prepared` means output preparation finished without a configured blocking finding. On the
legacy `marketplace-cpu` stage every row retains `approvedForRelease: false` for manual review.
On `stages.separation: "editor"`, every encoded output is re-opened from disk and checked for
8-bit sRGB container headers, exact dimensions, border-band background purity, silhouette coverage
against both cutout and source envelope, outer/inner edge-band halo freedom, and whole-product
framing; rows passing all checks set `approvedForRelease: true` (`PASS`), while any failed check
sets `status: "held"` and `approvedForRelease: false` with the check name and measured value.

Consistency is measured before marking and JPEG encoding, over the matte-defined background.
Clutter inside that matte can pass the background check. Badges, watermarks, title/picture mismatch,
missing parts, product-color fidelity, post-mark quality and semantic correctness are explicitly
unchecked. Inspect output photos and the retained proof pages before using them in a shop.

## Failure, resume and selective correction

**Exit convention:** with `--on-error report-and-continue`, exit **0** means no photo failed (some may
be held for your review) and exit **1** means the run finished and at least one photo failed. It counts
every photo in the manifest, so a photo that failed in an earlier run and was left out by `--only` or
`--shard` still gives exit 1. Read the manifest and exceptions rather than treating exit 0 as an
approved catalog. Corrupt, unsupported or missing images, stage failures and QC findings become rows while later images
continue. Usage, invalid JSON/schema, unavailable environment/backend, output isolation/ownership,
locked output, disk-full and filesystem-permission errors exit **2**. Fatal filesystem errors stop
the run; completed image checkpoints remain. `--on-error fail` exits **2** when any photo is not
`prepared`, held photos included. This normalizes differing inner-tool exit conventions.

**When a worker dies:** a photo whose worker process crashed, ran out of memory or timed out is sent to a
fresh worker up to two more times. If every try loses the worker, that photo is reported as failed with the
reason and the run goes on. Five different photos in a row that fail this way stop the run (exit 2), because
the cause is then the machine or the setup; finished photos are saved. The ledger (`rows.ndjson`) records one
outcome per photo per run, with `retries` when a photo needed them. With `--program`, if a photo is lost while the set's
shared logo and tone plan is made, the next run makes the plan again, and if it changed, renders every photo
again.

**When a run is interrupted:** run the same command again. Finished photos are kept; the photos in flight,
failed photos, and photos whose file changed are prepared. If the listings or settings differ from the run in
`--out`, the command refuses until you add `--resume` (continue with the new settings), `--fresh` (prepare
every photo again) or choose another folder. `--fresh` deletes nothing; if that run is
interrupted, the same command without it continues and keeps every finished photo, older ones included. A folder made before this check
existed also needs `--resume` once.

The run ends with a count of photos done, retried and done, failed (each with its reason), and skipped as
already done. `summary.json` holds the same under `thisRun`.

```sh
# Plan and preflight without writing output work; print per-image filenames and actions.
npm run catalogue:prepare -- --listings listings.json --assets . --spec shop-presentation.json \
  --out ../prepared --local-only --on-error report-and-continue --dry-run

# Continue with changed listings or settings: reuse unchanged outputs; retry errors and process new/changed rows.
npm run catalogue:prepare -- --listings listings.json --assets . --spec shop-presentation.json \
  --out ../prepared --local-only --on-error report-and-continue --resume

# Force a fresh attempt for all shots of selected listings; retain other existing rows.
npm run catalogue:prepare -- --listings listings.json --assets . --spec shop-presentation.json \
  --out ../prepared --local-only --on-error report-and-continue --only SKU-005 SKU-019

# Disjoint deterministic listing shards; use a separate output directory for each concurrent shard.
npm run catalogue:prepare -- --listings listings.json --assets . --spec shop-presentation.json \
  --out ../prepared-shard-1 --local-only --on-error report-and-continue --shard 1/4
```

The render fingerprint binds the original source bytes, normalized spec, mark bytes, image facts,
planned filenames, render and segmentation revisions, and the tone target. A price-only listing
change updates the listing snapshot and can reuse a render after its final output hashes have
been verified. Other listing changes are included in the render fingerprint.
An interrupted row gets a fresh attempt; previously completed work is not overwritten. An unchanged
failed row is retried once per invocation. Held outputs retain their QC exceptions without
repeating expensive work; use `--only` to force those rows. Changing the source or spec also
invalidates its fingerprint. `--only` forces selected rows even together with `--resume`. Existing
unselected rows retain their own presentation spec, so a selective policy change can produce a mixed
set; consistency reports differing layout policies and the manifest shows each policy. Run a full
resume with the desired spec to converge the whole set. Removed listings drop out of the current
manifest; older attempt/output bytes remain as evidence and are never deleted automatically.

A writer lock prevents simultaneous work in one output directory. Each run claims a file named
`<pid>-<id>` in the output's `.batch-locks/` folder; a later run removes a claim whose process has
stopped, so after Ctrl-C or a crash rerunning the same command resumes without manual cleanup. A
claim whose process is still running refuses the new run. Older outputs may hold a legacy
`catalogue.lock`, which is honored the same way. Do not edit saved
output bytes in place: if their digest differs, resume creates a fresh attempt and retains the
damaged evidence. Keep the source folder and fix/relink its image, then select the listing again.
Concurrent shards must use distinct output roots; there is no automatic shard-merging command.

Dry-run validates the output ownership/isolation rules and hashes source and saved output bytes
using the same reuse checks as execution. Each selected image prints `prepare`, `retry`, `reuse`
or `source-error`, its source, filenames and reason. It never decodes or renders photographs and
therefore cannot predict codec admission, segmentation, brightness or photographic quality.

The six-listing process fixture is a retained subset of the CLI survey's generated listings and
images, including multiple shots and a corrupt PNG. These are procedural images, not real photos.
The process test checks exit convention, listing continuity, deterministic final bytes and retries;
it does not establish photographic quality or throughput on arbitrary shop images.
