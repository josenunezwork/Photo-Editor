# Catalogue rail crossings

Result files and trial scripts named here that are not in this folder are in git history. Read one with `git show 3460a750a6:scripts/catalogue/proof/FILE`.

**Keep `--rail-extrusion` experimental.** It restores real upright and rail segments in the red-artwork catalogue. The fixed 48-photo review found zero shop-ready results before and after.

## Pre-mortem

| Failure | Prevention or detection |
| --- | --- |
| Ordinary output changes | The crossing pass runs inside the catalogue opt-in. The fast identity replay compares 94 saved outputs on the same worker image. |
| A replay misses the production entry point | The planted integration test and two fresh real-photo pilots enter `runCatalogueRemoval` and count actual local fits, writes and worker requests. |
| A guard excludes the entire target | Census all 275 resolved mattes and require positive local fits on an oversized planted matte. Log support, overlap, flank and span refusals. |
| A nearby part gets painted | Demand full permission on both grids, opaque source and draft, and independence from protected pixels. Audit RGB and alpha on protected print, partial permission and a non-integer native grid. |
| The result bundles several changes | Reuse the same competition winner and apply only the extruded strips. |
| A predicted score becomes the bar | Compare against the exact prior draft where retained and a single fresh local winner otherwise. Use the previous visual acceptance criteria. |
| Review misses a visible defect | Inspect the full photos and all six original 1:1 crop locations on the fixed 48. |
| Judge or provider noise obscures the result | The fitter, compositor and comparison use local computation. There are no model judge calls. |
| The crop cap causes another no-op or latency grows | Measure every local window and time the full crossing pass. It adds zero worker requests and zero packed characters. |
| The comparison loses its binding | Retain the source, mask, plan, control and result digests and record the measured source revision. |
| A scan exposes reserved images | Resolve explicitly named development paths, reject reserved terms, and only open manifest-selected source leaves. |
| A green guard never executes the changed path | Require fitter and compositor counts in plants and pilots. Record all census guard counts. |
| Rebuilding the full cohort overruns the lane | Reuse digest-matched native controls and census the known zero cases without a worker rerun. Prioritize the aligned diagonal and stacked cohorts for missing controls. |
| Browser contention blocks review | Use one headless Chromium session and a private Vite server on a free loopback port. Close both after the check. |

## Implementation and checks

The catalogue pass runs after the same removal competition and overlays on its winner. It scans narrow oriented strips for masked spans, then fits only the local bounding window around each crossing. The fit measures two clean multi-band cross-sections, requires their geometry and profiles to agree, and checks that the current fill lost the transverse structure. It blends RGB in linear light at the strip edges. The native pass maps the witnessed geometry to pixel centres and checks the independent native permission plane. The same approach can repair straight moulding, cabinet uprights, shelf edges and straight borders on other products when both ends remain visible.

Current main already applies a different single-window fit to ordinary removal. The prior catalogue lane globally suppressed that fit. The initial 94-output replay exposed changed routed pixels and write masks on the saved wood-door-seam and ribbed-metal cases. Restoring current main's competition and original proof entry point made all 94 outputs match, including the 16 MP native Keep, with an empty allow-list. The 52-case rehearsal and three retained mailbox cases never enter the new catalogue-only pass. All 30 saved-look and 30 role-program default catalogue PNG hashes also matched. None of the 275 target mattes could fit the original whole-window limit.

The fitter limit is 65,536 working pixels. The largest reached local window was 18,573 pixels. The census entered the local fitter 780,841 times, rejected 778,465 hypotheses on profile evidence and passed 2,376 witnessed windows after overlap suppression. It skipped 615,974 overlong gap hypotheses before fitting. No proposed local window exceeded the crop cap. The census median was 0.79 s per photo, with a maximum of 2.69 s. These times include the local scan and fit, plus the composite where a retained control was available. They exclude decoding and upstream worker time.

The two fresh pilots matched the archived control in every RGBA byte. Case 0083 extruded 2 crossings and changed 2,348 pixels. Case 0640 extruded 5 crossings and changed 6,114 pixels. They added 1.69 s and 0.64 s after competition and used six local worker requests apiece, all from the existing competition. No preview or native candidate wrote outside the independent scope.

The focused run passed 15 tests and skipped two archived-bank tests behind their existing opt-in. The selected packing and wire guards passed 11 tests. Application typecheck passed. Script typecheck still reports the three previously recorded errors in `scripts/catalogueTone/run.ts` and `scripts/generalImageWorker/service.layerSource.process.test.ts`.

## Cohort results

| Cohort | Photos | Crossings witnessed | Crossings extruded | Photos changed | Shop-ready before → after in the fixed review |
| --- | ---: | ---: | ---: | ---: | ---: |
| All red artwork | 275 | 2,376 | 789 | 195 | 0/48 → 0/48 |
| Aligned diagonal Custom | 80 | 253 | 34 | 23 | 0/24 → 0/24 |
| Aligned stacked Custom Colors Available | 50 | 405 | 268 | 47 | 0/24 → 0/24 |
| Fixed native review | 48 | 277 | 146 | 34 | 0/48 → 0/48 |

The census found at least one witness on 254 of 275 photos. It retained the fixed 48 controls and regenerated the other 193 controls whose winners could be affected. All 193 before PNG hashes matched their archived fallback hashes and all 193 routes matched. The remaining 34 cases had no witness or no delivered control. These had zero extrusions. No candidate exceeded the scope in the paired preview and native audits. The fresh replay took 35 min 50 s across three network-disabled workers. Its largest packed request was 20,524 of 32,768 characters, leaving 12,244 characters. The crossing pass added zero worker characters and requests.

Source-bound results and artifact hashes (`catalogueRailCrossingResults.json`)

## Native review

The review includes 48 before/after whole-image pairs and 288 fixed 1:1 crop locations. Chromium at 1440 × 900 opened three 1,000 × 1,000 whole images with Enter and their 492 × 720 crop sheets by mouse. The crop sheets displayed at native dimensions. These are real 1 MP catalogue sources.

A separate 4,000 × 4,000 real development photo with planted occlusions over two metal shafts exercised the new native render. Four fitted windows reduced masked RGB mean absolute error against the clean original from 71.05 for a deliberately flat fill to 7.95. The scope audit recorded zero exterior changes on the 1,024 × 1,024 preview and the native raster. The shafts regained continuity at 1:1, with visible texture loss and seams beside the restored metal.

- **Stacked artwork.** Cases 0640, 0756, 0615 and 0231 regained long vertical sections. The results still show missing locks, numbers, horizontal borders or abrupt changes in panel tone. The white band in 0473 remains visible. The doubled plate lettering in 0086 remains.
- **Diagonal artwork.** Case 0083's jamb is more continuous in the repaired areas, while red slivers at the jamb and shelf survive. Cases 0731, 0745 and 0518 retain small red fragments. Five withheld drafts in the fixed set still show the original artwork.
- **Visual gate.** Reject legible artwork, visible replacement seams, and altered product geometry, hardware or labels. No fixed pair crossed this threshold.


## Reproduction

Use the restored `cx-n6redrail` development `batch` and fixed `review` as
`BATCH` and `ARCHIVE`. Use the explicitly named `catalogue-full/mailboxes`
development directory as `PHOTOS`. Use fresh output directories for each
run.

```sh
proof=scripts/catalogue/proof
out=.tmp/n6redrail2
slot="$HOME/.gimpshop-tools/scheduler/slot"
image=sha256:fddb1fa12abc247a4cb2399804c105ca2f49e6f5052d5769a04ba9333c0efe87
npx --no-install vite-node --script "$proof/catalogueRailCrossingReplay.ts" \
  --batch "$BATCH" --archive "$ARCHIVE" --catalogue "$PHOTOS" --out "$out/final-census"
"$slot" run --class test -- npx --no-install vite-node --script "$proof/catalogueRailCrossingControls.ts" \
  --batch "$BATCH" --census "$out/final-census/replay.json" --image "$image" \
  --out "$out/fresh-controls" --workers 3 --minutes 42
PYTHONPATH=scripts/catalogue:scripts/catalogue/proof OPENBLAS_NUM_THREADS=1 \
  python3 -B "$proof/catalogueRailCrossingReview.py" \
  --replay "$out/final-census" --archive "$ARCHIVE" --out "$out/review"
```

The fixed review opens from `.tmp/n6redrail2/review/index.html`. A bounded
fresh replay keeps each completed pair and case receipt. When it reaches the
time limit, pass its directory with `--prior`, the same census and worker
image, and a new `--out` directory.
