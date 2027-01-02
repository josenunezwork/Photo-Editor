# Local sibling patches for catalogue artwork

Result files and trial scripts named here that are not in this folder are in git history. Read one with `git show 3460a750a6:scripts/catalogue/proof/FILE`.

**Verdict. Keep the patch route experimental.** It found local matches on all
80 diagonal photos, but produced zero complete drafts. The existing whole-sibling
route retains its three visually approved drafts.

## Pre-mortem

| Failure | Prevention and evidence |
| --- | --- |
| Default outputs drift | The patch fill is a separate command. The saved-look and role-program digest tests exercise the two default entry points against the frozen outputs. |
| Replay misses the changed step | The frozen 275-case mailbox batch supplies native sources, approved write planes and the cohort fallback rasters. The 52 Ask cases and saved engine drafts lack these inputs. |
| A guard rejects ordinary inputs | The new checks run only in the explicit patch command. Synthetic positives must write a draft. The receipt counts every affine fit, native check, fallback overlap and seam check on the development photos. |
| A neighbouring label, scope edge or alpha pixel changes | The native mask excludes protected and translucent source pixels. A two-size test puts touching red and partial alpha against the repair. Each written draft is audited at full size. |
| Combined changes hide the cause | The cohort sources, write planes, fallback and crop boxes are frozen. Per-tile and per-photo counts separate match supply, native rejection, structural fallback and seam rejection. |
| A forecast becomes a gate | The comparison counts observed coverage and uses the existing whole-image and six-crop visual criteria. |
| A judge overlooks a visual defect | Inspect actual draft images and six unscaled crops. Reuse an earlier visual call only after matching the raster digest. |
| An unstable score looks like a win | The search, scope audit and comparison are deterministic. No model ranks or judges drafts. |
| Search latency or worker packing becomes a blocker | Every family match gets two coarse framing seeds. Each tile refines at most eight donors. All work runs in the offline command, adding zero worker payload or first-draft latency in Ask. |
| A measurement cannot be reproduced | Receipts bind the source, support, fallback, listing manifest and selected donors by SHA-256. Private review assets stay under the worktree's temporary directory. |
| A path exposes reserved images | The command reads the explicitly named development mailbox bank from the digest-bound manifest. Supplied and resolved paths reject reserved terms, and each image is a regular file without aliases. |
| A passing test bypasses the change | The positive plant requires two independently shifted donors, all tile comparisons and a checked seam. The false rail match must reach the native ring and structure checks before the fallback guard refuses it. |
| The lane is too large to finish | The change is one offline patch route and one paired development comparison. Runtime integration and publication are outside the experiment. |

## Mechanism

Visible parallel boundaries set the tile extent. The listing manifest restricts
donors to unmarked images of the same series and column layout or the same
listing. All admitted siblings enter the coarse ring search when the tile has
enough texture. A local affine fit uses spatially separated fit and check
samples. A bounded gain and offset correct lighting and tone, with a separate
white-backdrop estimate. The native RGB ring P90 must be at or below the
target's measured flat-region noise floor.

A donor must continue agreeing rail or plate flanks where they cross the mask
and preserve strong edges visible through translucent ink. The fallback is
the saved cohort fill, limited to the same authorised native raster support.
Any fallback coverage of a traced structural line refuses the photo. Inward
feathering preserves the ring and preserves full donor coverage on structure
pixels. Adjacent donors contribute only where their overlaps agree.

This may help manufactured products with repeated local details shared by
different sibling views, including cabinet rails, locker doors and equipment
faceplates. Coverage depends on there being an independently checkable clean
ring around each local region.

## Development comparison

| Frozen group | Photos | Donor tiles | Photos with a donor tile | Fully covered | Shop-ready local / whole sibling |
| --- | ---: | ---: | ---: | ---: | ---: |
| All artwork | 275 | 1,306 / 11,099 | 176 | 0 | 0 / 3 |
| Aligned diagonal CUSTOM | 80 | 878 / 3,835 | 80 | 0 | 0 / 0 |
| Aligned stacked Custom Colors Available | 50 | 13 / 1,438 | 8 | 0 | 0 / 3 |
| Fixed native review | 48 | 261 / 1,819 | 29 | 0 | 0 / 1 |

The candidate bank contained 519 unmarked photos. The tile search made
244,735 family comparisons and reached 24,534 native ring checks. The ring
check refused 22,674 fits. The median source noise threshold was 2.27 code
values and the maximum was 5.77. The structure continuity check ran on 970
candidate patches and refused 554. Donor tiles covered 139,364 of 6,490,063
pixels classified as structure risk across the authorized supports. All
275 writes were refused for uncovered structure. A diagnostic that counted
only bilateral contour evidence or edges visible through ink still found
uncovered structure in 275 of 275, covering 2,842,692 pixels. No real photo
reached the donor seam check. The positive plant reached it and wrote a
draft, and a separate plant rejected a disagreeing seam.

The clearest difference between local matching and usable restoration was
0787. Its 33 donor tiles cover much of the white sweep. The gaps still cross
the upright, the open compartment and the rails. In the paired 0615 crops,
the older whole-sibling raster kept the rails, upright and mail plate that
the cohort fallback interrupted. All three previous whole-sibling candidate
hashes matched. The review retained the prior cohort raster exactly for
the other 47 fixed cases. The local run used the available 1,000 × 1,000
native catalogue files and took 387.55 seconds, with a 1.15-second median
and a 6.64-second maximum per photo.

[Per-photo reach and receipt digests](siblingPatchResults.json)

## Verification

Typecheck passed. The focused local and whole-sibling Python tests reported
14 passes. The worker packing and wire filter reported 11 passes and 10
filtered tests. The saved-look and role-program defaults each matched 30
frozen PNG hashes. The first role-program run timed out at its 90-second
deadline. The isolated copy that extended only the deadline completed the
assertions in 65.55 seconds.

Chromium at 1,440 × 900 opened both 1,000 × 1,000 rasters with the keyboard,
both 492 × 720 sheets with the mouse, and the 0787 coverage overlay. The
review produced 51 six-crop sheets. Chromium and the private Vite server
exited after the check. No providers were called. Larger and reserved
images were outside this comparison.

## Reproduction

Use the named development mailbox bank as `PHOTOS`, the saved
`cx-p32fill/.tmp/p32fill/final` batch as `BATCH`, and the previous
`cx-p32donor/.tmp/p32donor/drafts-verified` output as `WHOLE`. Use fresh
destination directories under the current worktree.

```sh
export OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 MKL_NUM_THREADS=1
slot="$HOME/.gimpshop-tools/scheduler/slot"
"$slot" run --class test -- python3 -B scripts/catalogue/siblingPatchFill.py \
  --input "$PHOTOS" --listings "$PHOTOS/manifest.jsonl" --batch "$BATCH" \
  --plan-sha256 b717fefd7ab3ed04cd079e253b3d21c809c692a9e905b74ab1a9637547645087 \
  --out .tmp/p32donor2/drafts
"$slot" run --class test -- python3 -B scripts/catalogue/proof/siblingFillReview.py \
  --batch "$BATCH" --whole "$WHOLE" --drafts .tmp/p32donor2/drafts \
  --out .tmp/p32donor2/review
```

The local review is `.tmp/p32donor2/review/index.html`. The complete
tile-to-donor transforms and residuals are in
`.tmp/p32donor2/drafts/sibling-patches.json`. The diagnostic and its
per-photo result are `.tmp/p32donor2/auditConfirmedRisk.py` and
`.tmp/p32donor2/confirmed-risk.json`.
