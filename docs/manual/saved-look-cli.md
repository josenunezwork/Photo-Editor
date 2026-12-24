# Apply a saved look from the command line

Run these commands from the GIMPshop Web checkout with its npm dependencies installed.
Use **Looks… → Saved Looks → More → Save Look to a File…** to get a
`.look.json` from the current editor. To create an on-device look directly from the
command line, choose a new look file and pass the settings you want to use.

```sh
npm --silent run method -- create --file /shop/studio.look.json --name "Shop studio" \
  --size 1000x1000 --background "#ffffff" --margin 0.12 --shadow remove \
  --replace-logo /shop/new-mark.png --logo-corner bottom-right --logo-width 0.16
```

Supply a still 8-bit sRGB PNG for the new mark. The run learns old marks from the
source photos. Inspect the output before using it in a catalog. The margin is
the space on each side of the product's limiting axis. The look may move the
product farther from a reserved logo corner to keep the two apart.

A PNG with any transparent pixels is placed by its visible ink (`canvas-anchor`):
transparent padding is trimmed, and `--logo-width` is a share of the canvas's
shorter edge given to that ink. A fully opaque PNG keeps `legacy` placement, where
`--logo-width` is a share of the canvas width and the whole file, background
included, is placed; the command prints a one-line note. Pass
`--logo-placement canvas-anchor` to key out an opaque logo's solid background, or
`--logo-placement legacy` to keep the padded file as drawn. `surface-quad` follows
the shape of the verified old mark and holds the photo as `logo-uncertain` when
there is none. A logo with no single background color to key out is refused
before the look is written.

Use `--when-too-small keep-size` to retain native product scale when the Look would
enlarge it past its limit. `--keep-size-min-fill` sets the minimum share of the span
inside the requested margins, from 0.1 to 1 with a default of 0.9 for new `keep-size`
Looks (older saved Looks without this field default to 0.5). The default policy
is `needs-check`. Pass `--anchor-clipped` when products cut off by the photo edge on a
transparent background should stay anchored flush against that edge.

Use a folder containing only the source photos.
Nested product folders are supported. Choose a new output directory outside the input tree
and put the redirected logs beside it. Pass `-- --pipelines` to `automation:agent-preflight` to
also check local Python (`python3 -I` with NumPy/SciPy), Chromium, `engine.json` model paths, and
the cached IS-Net weights file.

```sh
npm run automation:agent-preflight -- --pipelines
npm --silent run method -- run --help

npm --silent run method -- run --method /shop/studio.look.json \
  --in /shop/photos --out /shop/studio-results --dry-run > /shop/studio-plan.json

npm --silent run method -- run --method /shop/studio.look.json \
  --in /shop/photos --out /shop/studio-results --json \
  > /shop/studio-summary.json 2> /shop/studio-progress.log
```

The dry run checks the look, parameters, paths and input file metadata without
decoding images, starting workers or creating output. `planned` means a file
passed these prechecks. Its contents and the look’s image checks are evaluated in
the real run. Supply the same optional flags on both commands.

The run reads PNG, JPEG and WebP. CMYK JPEGs need an embedded ICC profile and
local Python 3 with Pillow and LittleCMS. Symlinks, unsupported files and photos that fail
checks get `needs-check` rows and processing continues. The command uploads no
photos and sends no provider requests. A look that needs a subject can use the
installed local SAM runtime. The optional local IS-Net fallback can download its
pinned model on first use. Set `GIMPSHOP_LOCAL_OBJECT_MODEL=off` before both
commands if the session must avoid that download.

With `--json`, stdout is one JSON object and stderr carries progress and fatal
errors. Keep `npm --silent` so npm does not add its own banner. Read the counts and
`photos` array. Each row has `source` relative to `--in`, `status` and `reason`.
`outputPath` is the verified PNG path relative to `--out`, or `null` when no
complete pair was delivered. Only use `written` rows as batch output.
Each photo also has a `verdict`: `pass` (use it), `look` (made, but look at it first, for example because the new
logo blends into the background) or `held` (do not use it). `verdictReason` says why in plain words. `receipt.json` has
the same two as `verdict` and `reason` on each row, and `verdicts` in the summary counts them.
`needs-check/` contains review drafts with both a PNG and editable `.gimpshop`
project where the method produced a result. The full `receipt.json` has all
output hashes and reasons. `exceptions.json` lists the failed checks.

A photo whose product would need more enlargement than the Look allows is held as `source-enlargement-required`. The last
line of the run counts these photos, and `--small-photos` answers for all of them at once:

| Answer | What the held photos become |
| --- | --- |
| `ask` | They stay held. This is what a run without the option does. |
| `finish` | The size the Look asks for, enlarged to the Look's limit, with the product smaller in the frame. |
| `larger` | The Look's own framing, enlarged up to 1.5 times. A photo that needs more stays held. |
| `keep-size` | The size the Look asks for, with the product at the size it has in the photo. |

The answer belongs to this run and is not saved in the Look. It is only used on photos that size alone holds, so every
other picture comes out as before, and a photo that fails another check stays held for that. `run.json` and `receipt.json`
record the answer. Each photo it finished has `smallPhoto` with the product's `scale` and its `margin` to the frame, and
`notes` in the receipt and the summary say in one sentence what the answer did. To answer after a run, repeat the command
with the answer and `--resume`. `finish` cannot be combined with `--baseline`, and an answer takes the place of
`--allow-smaller`: pictures that option made smaller are then made at the Look's size. The last line of the run names the
change that fits the options you gave.

`--allow-smaller` is the older option, for a picture that may be smaller than the Look's size. It cannot be combined with
`--small-photos`. If the source is smaller than
the target on either axis, the run tries a smaller frame at the same aspect ratio. If the source
is at least target size on both axes and the product meets the minimum fill, the run retries at
the original target size with the product at native scale. Successful fallback rows record
the actual dimensions and `smaller-frame` or `keep-size`. A `keep-size` row also records
`outputFill`, the fraction of the output spanned by the product on its most filled axis.

`exceptions.json` groups holds by reason and suggests the next action. Open `needs-check.html`
to inspect each held photo. `--escalate --image-cost-micros N` plans requests for possible or
confirmed on-product text overlays. Adding `--yes` writes `engine-queue.json` locally. Each request
asks only for removal and carries the saved method's absolute path and digest, `failureBoxes` where the
lettering was found (pixels of the upright original, found again on this device; absent when it was not found
or the original changed since the run), and a `then` entry with `command: "method run"` and an exact
`sources` list. The queue is a list on this computer and nothing sends it. When you have a cleaned photo,
put it under the same relative path in a separate input folder and run the Look
with the listed sources and a fresh output folder. If the full set shares corner
marks or captions, pass `--witness-sources` with the full set, or save corner marks
first with `--save-brand-marks` and reuse the file with `--brand-marks` on the
smaller follow-up.

Use `--sources lockers/front.jpg,lockers/side.jpg` to select exact input paths
in that order. For paths containing commas or larger lists, write a JSON array
of strings and use `--sources @/shop/sources.json` (up to 1 MB). Paths are
relative to `--in`. Use the same list and order on resume. This option applies
to ordinary Looks and is unavailable with `--layer-program`.

| Exit | Meaning |
| --- | --- |
| 0 | All photos were written, or all files passed dry-run prechecks. |
| 2 | The summary includes photos that need a check. Read their reasons and keep the successful rows. |
| 1 | Invocation failed validation or the run could not finish. Read stderr and inspect the output directory before retrying. |

## Package the written photos under SKU names

Write a JSON object whose keys are the exact `source` paths in the run's receipt.
Give each written photo a distinct name, including a view suffix when a product
has multiple photos. For example, `{"lockers/front.jpg":"LKR-001-front"}`.
Use up to 64 ASCII letters, digits, hyphens or underscores, starting with a
letter or digit. Names must also be distinct when compared without case.

```sh
npm --silent run method -- package --in /shop/photos --out /shop/studio-results \
  --file /shop/catalogue.zip --sku-map /shop/sku-map.json > /shop/catalogue-receipt.json
```

Use the same input folder and completed run. The command rechecks source and
output hashes and writes a ZIP containing only the written PNGs. Choose a fresh
file outside the source and run folders. The JSON receipt maps each ZIP name
back to its source, counts PNGs by their actual dimensions in `dimensions`,
and includes the ZIP's SHA-256. Add `--require-target-size 1000x1000` when the
delivery must be exactly that size. If any written PNG differs, the command
prints the complete dimension histogram, exits 1, and leaves no ZIP. This is
useful after a run with `--allow-smaller`. Exit 2 means the ZIP was
written with the successful subset. If nothing was written or verification
fails, exit 1 means no new ZIP was delivered.

## Let a named reviewer look at the stuck photos

Add `--review-pack DIR` to `method run`, then record the answers with `method run --out DIR --answers FILE --reviewer NAME`
and `--person` or `--owner-said "WORDS"`. For a run that is finished, `method run --out DIR --review-pack DIR` is enough. For a
photo without any picture the output says why, and what to do next. It works as described in
[the catalogue manual](catalogue.md#let-a-named-reviewer-look-at-the-stuck-photos). The receipt stays as it was; the
answers are in `accepted-by.json` in the run folder. `method package` puts an accepted photo under `accepted-by-NAME/`,
counts it as `accepted`, and needs its SKU too.

## Open the run as a review project

```sh
npm --silent run method -- review-project --in /shop/photos --out /shop/studio-results \
  --file /shop/studio-review.gimpshoproj --name "Shop catalogue review"
```

Open the `.gimpshoproj` with **Open File** in the editor. It imports as a fresh
Local project. In its photo filters, search for **Needs check**. A **Draft** has
the rendered result and the editable source. An **Original** is the unchanged
input when the look could not make a draft. The title gives the first failed
check. Written photos also retain Result and Original layers. Importing this
project does not apply the look to an existing project or mark any photo as
approved.

The CLI reports what it packed. Exit 2 means the archive was written with
exclusions. The editor reports separately what it could import from the archive.

## Reuse marks on small folders

A run learns old marks only from marks shared by at least three different
photos, so a SKU folder of one or two photos cannot learn them. Learn them once
from a larger folder of the same brand and save the set:

```sh
npm --silent run method -- run --method /shop/studio.look.json \
  --in /shop/photos/lockers --out /shop/lockers-results --save-brand-marks /shop/lockers-marks.json --json

npm --silent run method -- run --method /shop/studio.look.json \
  --in /shop/photos/LKR-014 --out /shop/LKR-014-results --brand-marks /shop/lockers-marks.json --json
```

`--save-brand-marks` needs `--brand-marks auto`, a path outside the input and
output folders, and a file that does not exist yet. It writes the set after the
run's reports, readable only by you, and refuses when the folder shared no mark.
`--brand-marks FILE` reads only a set saved this way, each mark seen on at least
three different photos. Every photo is still matched against the set: a photo
whose mark is not in it needs a check and nothing is written for it. The receipt
records `{"mode":"file"}` with the file name and the set's SHA-256.

## Upgrade a stale look file

When the editor changes code that can alter a look's output, how it reads photos included, an older
`general-image-method-v6` file can fail validation as stale. For a CLI-authored look
without a reference tone, refresh it into a new file, trying it on sample photos first:

```sh
npm --silent run method -- upgrade --in /shop/old.look.json --out /shop/new.look.json \
  --sample /shop/sample-photos
```

The command never overwrites `--out` and prints one JSON object with `file`,
`previousDigest`, `methodDigest`, `changed` and `sample`. It runs the refreshed look on the
sample folder, keeps the results in `new-sample` beside the new file for you to look at, and
writes the look only if at least one photo finished; `sample.held` says why any were held. A look
file holds no earlier results, so the command cannot tell you whether the new ones differ:
compare them yourself before you run the new look on a whole folder. Use
at least three different photos for a look that removes logos. A file that is already current
needs no sample. Looks with a reference tone are
refused because the reference photo must be measured again (recreate them with
`method create --reference-photo FILE` or in Make These Consistent). Older `v1`–`v5`
looks, recorded automations, role methods, looks with stale custom capabilities, and
looks whose settings a rebuild would not keep exactly are also refused without writing `--out`.

## Leave out reviewed margin marks

Use a folder of photos with repeated detached captions or graphics. The command reads
PNG, JPEG (`.jpg`, `.jpeg`, `.jpe`), WebP, HEIC/HEIF (`.heic`, `.heif`, `.hif`) and
camera RAW (`.dng`, `.nef`, `.arw`) files, skips dotfiles, and writes `[i/N]` progress lines to stderr. If you
saved a shared corner-mark set for these photos, add `--brand-marks FILE` to
both proposal and approval commands so the review follows the same cleaning
order as the Look.

```sh
npm --silent run method -- margin-marks --in /shop/captioned \
  --out /shop/margin-proposal.json --contact-sheet /shop/margin-review.html
```

Exit 2 means the proposal and contact sheet are ready to review. Nothing has
been approved. Open the sheet and inspect each crop and its list of source
photos. Captions can include ordering information or disclaimers. Approve
only the IDs whose text or graphics you want left out. Ambiguous groups
cannot be approved. Run the same selection against the same input folder,
using fresh paths for both outputs:

```sh
npm --silent run method -- margin-marks --in /shop/captioned \
  --out /shop/margin-approved.json --contact-sheet /shop/margin-approved.html \
  --approve-ids "$REVIEWED_IDS"

npm --silent run method -- create --file /shop/studio-without-captions.look.json \
  --name "Studio without captions" --size 1000x1000 \
  --leave-out-margin-marks /shop/margin-approved.json
```

Set `REVIEWED_IDS` to the comma-separated IDs copied from the sheet. Each ID
binds to the crop shown during review. If the approved marks exceed the Look's
storage limit, approve fewer per Look and review the remaining photos separately.
The Look only removes matching marks with a verified plain surround. Unseen
marks, ambiguous marks, and marks touching the product can still leave a photo
held for review.

## Keep different brands in one delivery

A look's replacement logo applies to the entire input folder, including nested
photos. For a catalog with different marks, run each direct child folder with
its own look and output directory. Put a map like this in `/shop/runs.json`.
Relative run paths are resolved beside that file.

```json
{"lockers":"lockers-results","mailboxes":"mailboxes-results"}
```

Use `--in /shop/photos --runs /shop/runs.json` in place of the single-run
`--in` and `--out` arguments when packaging either artifact. The SKU map uses
paths rooted at `/shop/photos`, such as `lockers/front.jpg`. The receipt
identifies each folder and its look digest.

## A second try at photos without an outline

If you set up a [second outline model](../OUTLINE_LOCAL_SETUP.md), a run also tries it on photos it held only because it
could not outline the product. The pictures are in the `second-outline` folder and listed in `second-outline.json`. In
`receipt.json` those photos stay held, and nothing packages them. Compare each picture with its original.
A run with `--mattes` skips this.

## Continue a run

Ctrl+C stops a run cleanly: it starts no new photo and finishes those in hand, which can take a minute. A second Ctrl+C
ends at once. Either way the command ends by that signal and not with an exit code, so one Ctrl+C also ends a shell loop
over folders. Run the same command again to continue an interrupted run. If it had `--fresh`, leave that out, or the
photos it already made are made again; the message after Ctrl+C says how to go on. A finished photo is kept only while
its original, the settings and its output files are the ones on record; anything else is made again. The shared corner
marks and captions are learned from the whole folder, so adding, removing or changing a photo usually makes every photo
again. The same happens when a `--witness-sources` photo changed, or when the last run had to learn them without a photo
because its worker died. A photo is also made again when its file in `--mattes` was added, changed or removed.

- If the look, an option or an on-device model setting changed, the command stops, names the change and leaves the
  folder as it was. Add `--resume` to make the photos again with the new settings.
- `--fresh` makes every photo again.
- A folder that no method run made, or a run of a different photo folder, is refused and left as it was.
- An earlier file is replaced only when its new one is ready, and a different earlier file is kept in
  `.replaced-outputs` inside `--out`, each version beside the last. The end of the run says how many files and how much
  space that folder holds. Delete it when you no longer need it.
- A second run on the same folder is refused while the first is active. A lock left by a killed run clears itself.

When a photo's worker process crashes, runs out of memory or gives no answer for 15 minutes, the photo is tried once
more on a fresh worker. If that fails too it is recorded as held, the run goes on, and the next run tries it again. Five
different photos in a row that end their workers stop the run with exit 1; the finished photos are saved.

The end of the run prints how many photos were done, retried, failed or already done. The JSON summary has the same
counts in `thisRun`. `resumed` counts the photos an earlier run had already finished.

Role methods (`--layer-program` with a `.role-method.json`) keep their own `--resume` and do not use these rules. Other
`--layer-program` runs need a new `--out`.
