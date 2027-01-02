# Rail extrusion for cohort-masked catalogue artwork

Result files and trial scripts named here that are not in this folder are in git history. Read one with `git show 3460a750a6:scripts/catalogue/proof/FILE`.

## Pre-mortem

| Failure | Prevention or detection |
| --- | --- |
| Default results drift | The automatic candidate requires an explicit opt-in and a substituted cohort mask. The default competition test counts fit calls. Landing identity and the frozen catalogue digests compare the default rasters separately. |
| An offline test bypasses the candidate | The paired catalogue runner counts the attempt from within `runLayerCompetition`. The census calls `fitRailExtrusion` on the same resolved working matte. A rebuild must reproduce the saved mask hashes per photo. |
| A guard excludes ordinary masks | The default path never enters the new fit. The catalogue receipt counts entry, crop area, witnesses and selection for every eligible development photo. |
| The fit overwrites nearby print or hardware | Plant the same red inside protected support. Audit preview and native output against independent permission planes, including partial permission and downsampled boundaries. |
| Several fills hide each other's effect | Keep the same pre-rail winner from the same competition. Compare only the rail fallback. Keep the archived sibling fills separate from that pair. |
| A forecast becomes a pass bar | Count the observed results on identical inputs and retain the existing visual acceptance criteria. |
| A judge overlooks defects | Use whole images and the six existing 1:1 crops for each fixed case. Any reuse must match the archived prior raster by digest. |
| Run-to-run variance obscures the comparison | Use one local worker pass per pair. The fit is deterministic and has no judge, model or provider step. |
| Latency or worker packing regresses | Time the actual rail attempt and retain the packing check. The local fallback adds zero worker program characters and zero worker requests. |
| The comparison loses its source binding | Retain the original plan digest, rebuilt mask digests, fixed cases, raw receipt and measured source revision. |
| A path reaches reserved imagery | Use the explicitly named development mailbox catalogue. Both the supplied and resolved paths pass the development-only checks before reading any photo. |
| A green guard runs zero real attempts | Require a witnessed positive plant, a protected native publication and a count of actual fitter executions on the development masks. |
| A full upstream rerun consumes the lane | Pilot the complete worker route. A refused fit cannot affect any upstream winner, so verify that refusal on the exact masks before deciding whether any more upstream worker replays are needed. |

## Integration and pilot

`catalogue:fix` accepts `--rail-extrusion` only with `--cohort-mask-engine`.
The ordinary arm runs first and keeps any draft that passes its existing
catalogue checks. The remaining photos can enter the cohort arm, where the
opt-in competes the fitted moulding against the current winner. The candidate
requires compatible sections on both sides of the mark and evidence that the
current draft lost the structure. The same mechanism applies to narrow gaps
across repeated rails, uprights and moulding on other manufactured products.

The inherited code tried rail extrusion in default removal. The new default
test reproduced that call before the opt-in was wired. A separate positive
plant reaches `fitRailExtrusion` through `runCatalogueRemoval`, selects the
rail, and returns the control from the same worker replies. The protected-print
controls audit preview and native replay, including a partly permitted edge.

The full network-disabled pilot ran on matched masks for 0012, 0046 and 0083.
Each case reached the automatic rail attempt and retained the control. The
pilot control and output also matched the archived control in all RGBA
pixels for each case. Five candidate rasters were audited at each of preview
and native resolution with zero exterior writes. There were 18 local worker
requests across the two paired arms because both arms shared the same
upstream work. The longest packed program was 20,524 of 32,768 characters,
leaving 12,244 characters. The observed rail attempt took 1.1–2.6 ms per
photo. The largest scoped crops here were 154,818, 487,942 and 488,579
pixels, each above the fitter’s 65,536-pixel bound.

## Development comparison

The previous mask working directory was unavailable. The rebuilt bank
reproduced all 275 archived mask PNGs byte for byte and
matched all 275 source identities. `fitRailExtrusion` ran on the actual
resolved working mattes. It found zero witnesses. Every crop exceeded the
size bound, with areas of 154,452–490,752 pixels. The aligned diagonal
crops covered 487,305–490,752 pixels. Each aligned stacked crop covered
154,818 pixels. The fitter alone took 2.0 ms across all 275 calls. That
timing excludes input decoding, grounding and competition overhead.

The refusal happens before the existing winner is considered. It therefore
cannot change any winner on these exact masks. The three full-competition
pilots independently reproduced their archived controls. The comparison
below carries the archive’s machine and visual decisions forward for the
unchanged rasters. The full local worker competition was rerun on the three
pilot cases, and the rail stage was rerun on all 275 cases.

| Group | Photos | Machine accepted before → after | Shop-ready before → after | Earlier whole-sibling shop-ready |
| --- | ---: | ---: | ---: | ---: |
| All red artwork | 275 | 171 → 171 | 0 → 0 | 3 |
| Aligned diagonal CUSTOM | 80 | 52 → 52 | 0 → 0 | 0 |
| Aligned stacked Custom Colors Available | 50 | 17 → 17 | 0 → 0 | 3 |
| Fixed native review | 48 | 28 → 28 | 0 → 0 | 1 |

The fixed review matched all 48 prior draft hashes. It regenerated both
whole images and the six 1:1 crops per photo, and the before and after PNG
digests matched all 48 archive digests. Chromium at 1,440 × 900 opened both
the 0083 and 0640 whole images with Enter and both 492 × 720 crop sheets by
mouse. The images came from real 1,000 × 1,000 catalogue sources. The browser
and its private Vite server were stopped after the check.
Measurements and artifact digests (`catalogueRailResults.json`)

## Visible failure modes

The fixed prior whole-image review still showed red artwork on refusals such
as 0787. At 1:1, 0083 and 0731 retained red slivers along jambs even where
the cabinet still looked intact at catalogue scale. In the stacked set,
0640 had interrupted uprights, 0615 lost horizontal plate borders and
hardware detail, and 0473 had a wide white band across the cabinet. These
are distinct defects in mask coverage, structural continuity and substrate
reconstruction. Case 0086 also showed duplicated number plates. The
whole-sibling draft for 0615 preserved the rails and the plate in the
separately archived comparison.

## Verification

The landing identity comparison from `1f5d66212` to `d4d636f64` matched all
94 outputs, including the 16 MP native Keep. It recorded zero unexpected
differences, zero allowed differences and an empty allow-list. The 94 cases
include the 52-case rehearsal and the three retained mailbox drafts. The
default path omits the rail candidate in those replays. The separate earlier
rail-enabled replay in `rail-extrusion-evidence.json` recorded 52 fit calls,
two witnesses and zero changed outputs on the 52 cases. It recorded three
fit calls and zero witnesses on the retained mailbox drafts.

The refreshed landing comparison from `ea4942690` to `fd6370573` also
matched all 94 outputs, including native Keep, with an empty allow-list.
The later upstream merge changed editor text placement and generated
metadata. Its engine and catalogue source files match the refreshed
comparison revision.

The six focused Vitest files passed 49 tests. Worker packing and wire parity
passed 11 selected tests. The catalogue Python suites passed 24 tests under
Python 3.11’s `unittest` because `pytest` is absent from that interpreter.
Application typecheck passed. The additional script typecheck reported three
errors in `catalogueTone/run.ts` and `service.layerSource.process.test.ts`.
The same three script errors reproduced on `1f5d66212`.
The frozen role-program run matched all 30 trials in a diagnostic copy
with a longer deadline. The default saved-look test hit its deadline in
both the standard run and the diagnostic copy. A single pass through the
same saved-look entrypoint matched all ten frozen output hashes in 43.4
seconds with zero provider requests.

The full runtime and worker suite reported 187 passing files, five failing
files, 2,530 passing tests and 15 failing tests. The run included deadline
failures, assertions in the HTTP LayerProgram suite and an unhandled Vitest
RPC timeout. The failure count is reported independently of the landing
identity and catalogue measurements. The five files reran serially with
105 passing tests and one timeout on the 16 MP whole-photo adjustment and
generative patch Keep and Undo control. The three originally failing HTTP
assertions selected for the baseline also passed on `1f5d66212`. The last
native Keep and Undo control passed alone in 13.1 seconds on the lane
and 11.3 seconds on `1f5d66212`, with the original test deadlines.

## Reproduction

Use the explicit development `catalogue-full/mailboxes` directory. The first
command reconstructs the inputs and checks all mask bytes against the sibling
receipt. The second recomputes the rail witness on the resolved working
matte. Pass a fresh output directory or filename in each run.

```sh
slot="$HOME/.gimpshop-tools/scheduler/slot"
proof=scripts/catalogue/proof
PYTHONPATH=scripts/catalogue OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 MKL_NUM_THREADS=1 \
  "$slot" run --class test -- /opt/homebrew/bin/python3.11 -B "$proof/rebuildCatalogueRailBank.py" \
  --input "$PHOTOS" --out .tmp/n6redrail/batch \
  --measured "$proof/cohortMaskCatalogueMeasurements.json" \
  --sibling "$proof/siblingPatchResults.json" --fixed "$proof/cohortMaskCataloguePlan.json"
"$slot" run --class test -- npx vite-node --script "$proof/catalogueRailWitnessCensus.ts" \
  --batch .tmp/n6redrail/batch --sibling "$proof/siblingPatchResults.json" \
  --out .tmp/n6redrail/witness-census.json
```

`cohortMaskCatalogueShards.ts --arm cohort --compare-rail` records both
rasters from the same local worker computation. Finish the shards with
`--finish --validate-only` to validate both arms without publishing exports.
`cohortFillReview.py` assembles the six fixed crops and whole-image pairs from
those captures. The batch CLI opt-in requires `--remove-shared-overlay`,
`--cohort-mask-engine`, `--text-census`, `--text-artwork`, `--input` and
`--out` alongside `--rail-extrusion`.
