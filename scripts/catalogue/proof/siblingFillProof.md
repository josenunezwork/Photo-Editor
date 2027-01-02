# Clean sibling fills for catalogue artwork

Result files and trial scripts named here that are not in this folder are in git history. Read one with `git show 3460a750a6:scripts/catalogue/proof/FILE`.

**Verdict. Keep this as a review-only batch option.** Three of 275 mailbox
photos were shop-ready in visual review, including one of the fixed 48.
The previously reviewed catalogue path produced zero. All three sibling
results were in the aligned stacked cohort. None of the 80 aligned
diagonal targets had an admissible donor in the search.

## Pre-mortem

| Failure | Prevention and evidence |
| --- | --- |
| Previously good outputs drift | An explicit command writes to a fresh draft directory. Both frozen default entry points check 30 output digests each. |
| A replay skips the change | The 275 digest-bound native catalogue sources and masks exercise the real search and fill. The 52 Ask rehearsal cases and the separate saved Ask drafts lack the catalogue inputs required by this command. |
| Refusals accidentally disable ordinary cases | The command reports every search, dense fit, native attempt and refusal. The perspective plant and the catalogue positives must reach a completed write. |
| A touching label, edge or rounding cell changes | `artwork_planes` excludes protected and translucent source pixels. `tone_and_fill` and the proof both audit full RGBA byte equality outside that plane. The two-grid plant includes touching red ink, a conflicting protected flag and partial alpha. |
| Changes obscure one another | Keep the source, masks, shortlist and prior path fixed. Measure ring-based scheduling, background tone and structure checks in separate passes. |
| A prediction becomes a gate | Report actual coverage and compare the same frozen cases under the prior whole-image and native-crop criterion. |
| A judge misses a defect | Inspect images and crops locally. Allow the visual and prior optical verdicts to disagree in the receipt. |
| Repeated scoring adds noise | Run deterministic local matching without a model, judge or network request. |
| Search time or payload limits interfere | Cache features, compare 24 candidates per target and refine at most five. The standalone command adds zero worker payload or Ask latency. |
| Receipts are lost | Keep the plan, source, mask, donor and draft hashes with per-photo reach and fit summaries. Keep private images in `.tmp/p32donor/`. |
| Reserved imagery is touched | Read the named development mailbox directory by manifest entry and use only the named prior proof artifacts. Reject reserved supplied or canonical paths and photo aliases before reading. |
| A green guard bypasses the changed function | The tests assert reach and effects in `match_candidates` and `tone_and_fill`. The shifted-perspective plant must recover rails. The two hardware plants must reach `visible_structure` after a passing native ring. |
| The lane grows beyond one item | Deliver an explicit local draft path and its comparison. Keep publication and Ask outside this experiment. |

## Mechanism

The frozen census supplies the artwork mask and excludes marked donor
photos. Listing associations prioritise plausible siblings. None of the
275 targets shared an exact listing handle with an unmarked photo, so
matching also considers related listings. A bounded search fits a
projective transform from mutual corner matches, assesses dense residuals
on visible product around the mask, refines the best fits and checks
separate native ring samples. Native registration checks compare visible
edges through flat translucent ink to the aligned donor, including
clustered and distributed disagreements. This should help repeated views
of manufactured products where a clean variant carries the same rails,
fasteners, labels or panel seams below the artwork.

Tone is fit on the native ring with a separate neutral-background estimate
when both photos supply enough white samples. The blend feathers inward
within the writable mask. The three accepted drafts preserve the exact
source exterior and alpha and carry the source ICC profile. The command
writes review drafts and a receipt. Existing catalogue exports remain on
their default paths.

## Development results

| Group | Photos | Feature fit | Dense fit | Draft | Prior shop-ready | Sibling shop-ready |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All red artwork | 275 | 274 | 15 | 3 | 0 | 3 |
| Aligned diagonal CUSTOM | 80 | 80 | 11 | 0 | 0 | 0 |
| Aligned stacked Custom Colors Available | 50 | 50 | 3 | 3 | 0 | 3 |
| Fixed native review | 48 | 48 | 5 | 1 | 0 | 1 |

The shortlist searched 6,600 pairs against 519 feature-bearing donors.
Dense refinement ran on 830 pairs. Native checks ran on 25 pairs. The
structure check ran on ten and refused seven, including six rejected
by a local block and one detected by the aggregate check. It retained
the three visually clean stacked drafts. The summary and per-photo
reach are in `siblingFillResults.json`.

On the same frozen inputs, scheduling dense refinement by ring residual
instead of feature inlier count increased draft coverage from five to
eight. Keeping neutral background tone separate fixed the prominent gray
or blue lettering on white areas in four drafts, with the selected donors
and registration residuals unchanged. Those four still altered panel
edges or hardware. The native structure check rejected all four. The
aggregate check then rejected 0789, a replacement-door photograph that
matched the exterior ring while interrupting the upright and rails.

The full run took 129.38 seconds with a 0.336-second median per
target. For the three written drafts, median working-grid edge P90 was
11.32/255 before and after refinement. Median native ring P90 was 6.31/255
with a maximum of 6.56/255.

The final visual passes were 0322, 0602 and 0615. All had continuous
uprights and rails, retained door labels and locks, and showed no readable
artwork or conspicuous seam at whole-image scale or in the six native
crops. 0615 is the only new raster in the fixed 48. The other 47 fixed
pairs retain the digest-matched prior draft and the original crop boxes.
The prior optical validator accepted 0615 and flagged 0322 and 0602 as
`visible-native-residual`. Earlier in the ablation it also accepted
visibly damaged drafts. Visual and automatic results are recorded
independently. The 1,000 × 1,000 test photos were the available native
catalogue sources for these targets.

## Reproduction

Use the saved `cx-p32fill/.tmp/p32fill/final` batch as `BATCH`, the named
`catalogue-full/mailboxes` directory as `PHOTOS`, and an empty output
location within the current worktree. The frozen mask plan digest is
`b717fefd7ab3ed04cd079e253b3d21c809c692a9e905b74ab1a9637547645087`.

```sh
export OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 MKL_NUM_THREADS=1
python3 -B scripts/catalogue/siblingFill.py \
  --input "$PHOTOS" --listings "$PHOTOS/manifest.jsonl" --batch "$BATCH" \
  --plan-sha256 b717fefd7ab3ed04cd079e253b3d21c809c692a9e905b74ab1a9637547645087 \
  --out .tmp/p32donor/drafts-verified
python3 -B scripts/catalogue/proof/siblingFillReview.py \
  --batch "$BATCH" --drafts .tmp/p32donor/drafts-verified \
  --out .tmp/p32donor/review-verified
```

The local review is `.tmp/p32donor/review-verified/index.html`. Default
saved-look and role-program parity passed 30/30 each. Nine Python controls,
11 packing and wire checks, application typecheck and script typecheck
passed. Chromium at 1,440 × 900 opened the 1,000 × 1,000 draft by
keyboard and its 492 × 720 native crop sheet by mouse. The refused case
showed the retained prior result. The private server used IPv6 loopback
on port 6321 because another lane was bound to the requested IPv4
address. The private server and Chromium exited after the check.

No provider was called. This run establishes development coverage
and visual examples. A wider or differently lit catalogue remains
unverified.
