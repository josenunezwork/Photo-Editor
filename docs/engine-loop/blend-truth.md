# Insertion and blend truth bank

This offline development bank measures how existing image-engine routes insert a graphic, replace a mark, ground a cutout, or harmonize a pasted layer. Each case contains a known RGB target and explicit masks for measuring edit quality and writes outside the allowed area. The bank can compare placement, edge transitions, lighting and texture on mailboxes, lockers and packaged products.

## Reproduce

From the repository root, use the project's installed Node packages and Python 3.11 with NumPy, SciPy, Pillow and pytest. The baseline used Python 3.11.12, NumPy 1.26.4, SciPy 1.11.4 and Pillow 10.2.0. JPEG/PNG decode, Pillow's built-in font and floating-point library versions can affect packet bytes. Compare the manifest digest before comparing revisions.

```sh
PYTHON=/opt/homebrew/bin/python3.11
export PATH="${PYTHON%/*}:$PATH"
export OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1
OUT=.tmp/insertion-blend-replay
mkdir -p "$OUT"
"$PYTHON" -m pytest -s scripts/engine-eval/test_insertion_blend_bank.py
"$PYTHON" scripts/engine-eval/insertionBlendTruthBank.py --out "$OUT/bank"
npx --no-install vite-node --script scripts/engine-eval/rehearseInsertionBlend.ts \
  "$OUT/bank" "$OUT/main.json"
```

Use a fresh bank directory and receipt filename for each run. The generator defaults to the main checkout's development fixture root. Supply `--photos` to use a different checkout with the same registered originals. The [photo table](../../scripts/engine-eval/insertionBlendTruthBank.py) names every source in `smb/mailboxes`, `smb/lockers-1000`, `stores/eatfishwife.com` and `stores/www.studioneat.com`. The generator opens those exact files. Both tools reject forbidden path names and link targets before following them. Rehearsal needs local Python with NumPy and SciPy and executes the prepared ground-composite program against packet assets. It uses zero provider calls.

## Cases and packets

The bank has 160 cases from 12 original photographs. Each of the four edit families has ten cases for each combination of development split (`fit` or `test`) and source-size regime (1 MP vendor or 12–16 MP native). Each split has six originals with disjoint SHA-256s. Alternate views of the same adapter stay in `fit`. The `test` split is part of this development bank. The generator reads EXIF-oriented 320 × 256 crops at source pixel scale and keeps the JPEG block alignment where the crop bounds allow it.

| Family | Input and truth |
| --- | --- |
| Surface graphic add | The input is an unmarked crop. The target projects 96 × 48 artwork into a known quad in linear light with sampled surface shading, bevel and grain. |
| Mark replace | The input has a separate, gamma-baked old mark. Truth is the clean crop with new projected artwork. Scoring covers both marks so residual old material counts as error. |
| Cutout composite blend | The input has planted exposure, colour, fringe and fine-texture errors and a cleaned floor. The target is the observed crop with its original contact shadow. A second input removes the shadow for the studio-shadow diagnostic. |
| Layer paste harmonize | The input has a feathered paste with known ±1.2 EV, ±1,800 K and texture changes. The unmodified crop is the target. |

`manifest.json` records schema and grid sizes. Each row identifies the source and split, original-byte SHA-256, source size, crop origin, seed, planted parameters, packet SHA-256 and truth self-score. `layout` maps field names to `[byte offset, byte length]` in the case `.bin`. Rasters are tightly packed row-major RGBA8 on the crop grid. `asset`, when present, uses the artwork grid. Optional fields include `foreground`, `plate`, `cleanForeground`, `shadowedPlate` and `studio`. Masks are one byte per crop pixel. `authorized` bounds permitted edits, `inside` defines the quality region, and `protected` marks a product or boundary witness. `subject` stores fractional coverage quantized to 8 bits. `floor`, `halo`, `shadow` and `grain` identify route scopes or metric regions. The ground-composite diagnostic treats subject coverage of at least 128 as protected. Studio shadow excludes any nonzero subject coverage from the authorized floor.

### Perspective insertion

Generate the 80-case extension from the same photo registry. It has 20 additions and 20 replacements in each development split. Every case places an authored four-edge plane over a native-pixel crop. The generator projects supplied artwork into that plane and uses a Gaussian estimate of local light and fine texture from the photographed substrate. The original photographs provide the substrate. The authored plane supplies the geometry reference.

```sh
"$PYTHON" scripts/engine-eval/insertionBlendTruthBank.py --perspective --out "$OUT/perspective"
npx --no-install vite-node --script scripts/engine-eval/rehearseInsertionBlend.ts \
  "$OUT/perspective" "$OUT/perspective-candidate.json"
```

Use the same manifest and replay driver on both engine revisions. The engine receives the rasterized panel matte and artwork. The scorer uses the authored corners and RGB reference. Replacement adds a separately planted old graphic, exposes its support as `oldMark` and runs the local `match-ring` fill before inserting the replacement asset. Its score includes both marks and reports error on old-only pixels.

Replay runs a 213 × 171 preview, publishes the retained steps onto the original 320 × 256 native grid, then executes the program cold on that native grid. Corner error uses the actual fitted placement, expressed in native pixels in both renders. The driver confirms that the measured perspective placement reproduces the asset source output before counting it. It also counts raw changes outside the matte, on its protected neighbour and on blank pixels within the matte. Append `--inspect <case-id>` to export the source, truth, preview and both native renders as PNGs beside the receipt. Marketplace JPEG qualification uses the catalogue encoder and mark-product check separately.

### Gap families (opt-in, pre-registered 2026-12-09, before the bank run)

Three cases the default bank cannot see are generated by a flag, as a separate bank with its own manifest. The default bank, its seeds, packets and manifest digest are untouched, so every existing receipt stays comparable (a test pins the default digest and rebuilds it from the photos). The gap bank is `"bank": "bank-gaps-v1"`, schema 3, 120 cases (10 per split, size regime and family), built from the same twelve registered photographs and split by photo as above.

```sh
"$PYTHON" scripts/engine-eval/insertionBlendTruthBank.py --gaps --out "$OUT/gaps"
npx --no-install vite-node --script scripts/engine-eval/rehearseInsertionBlend.ts "$OUT/gaps" "$OUT/gaps-main.json"
```

| Family | Input and truth | Routes |
| --- | --- | --- |
| `layer-paste-crossscene` | The plate is a crop of photo A. The pasted layer is a crop of a different photo B from the same split and size regime (map `GAP_DONORS`; the two views of one adapter never pair). The paste carries the planted ±1.2 EV, ±1,800 K and texture shift of the harmonize family. Truth: the plate with the paste re-lit to the plate's measured illuminant by the rule below. | `match-reference-look`, `masked-tone`, `harmonize-appearance` |
| `studio-softedge` | A synthetic product (rounded box, light or dark, alternating by variant) on a floor colour and grain taken from the registered contact crop's bottom strip. Its matte is anti-aliased over 3 or 4 px. Input: no shadow. Truth: the same scene with a planted contact shadow (amplitude 0.30 or 0.42, sigma 10 or 16 px) composited in linear light so a matte-edge pixel loses only its backdrop share. | `studio-shadow` |
| `studio-softbase` | As above with a sharp silhouette, then a known vertical Gaussian (sigma 3, 4.5, 6 or 8 px) blends in from 40 px above the contact row to full 16 px above it, over alpha, input and truth alike. The contact row (the sharp base) is recorded in the manifest, independent of any edge in the image. | `studio-shadow` |

**Relight rule (cross-scene truth).** `relightGain`: per-channel linear gain `g = mean(plate ring) / mean(paste core)`, clipped to [1/16, 16]. The core is paste coverage at least 0.5; the ring is plate pixels with coverage 0 within 24 px of the paste. The truth layer is the donor times `g`, clipped to [0, 1]. Because the rule is a per-channel gain match, it is invariant to a planted per-channel gain: an oracle that applies the same rule to the shifted paste, knowing nothing of the shift, recovers the truth (the oracle test measures this on synthetic pixels). The donor is first scaled so its 99.5th percentile peak is at most 0.30 linear (truth-neutral, since the rule is gain-invariant) so the plant does not clip; the manifest records `donorScale`, `relightGain` and `shiftClipFraction` (measured mean 0.0000, max 0.0023). `masked-tone` still receives only the inverse planted EV, so it is an oracle for exposure and says nothing about colour.

**Soft-matte scoring.** The legacy studio-shadow mask removes every pixel with nonzero subject coverage from the allowed floor, so the matte band is never measured. For `studio-softedge` and `studio-softbase` the allowed floor keeps the band, only fully covered pixels are protected, and the band's RGB RMS is reported as `haloRms` (the legacy studio rows still report none). `studio-softbase` rows also report `contactRow` per case (`renderRow`, `truthRow`, `rowError`: the row of the largest per-row luminance-drop sum of the render against the truth) and `contactRowErrorPxMean` and `contactRowAbsErrorPxMean` in the summary. Existing receipt fields are unchanged.

Measured on main `b8a7967270f14c00d593bb84b1635f7e5ba20e5a` (2026-12-09), rehearsal commit `7e9857c23a8338242f6714f6aa80ef01845fc726` (scripts only; the engine source equals that main). Default bank manifest SHA-256 `1d2a1c014502bce50a9ae45c95e26a04ca4b3378bfd032bf569d2560db5e661d` (unchanged). Gap bank manifest SHA-256 `d840e53cb461dfb80d0cd2fbe73f35c4c6a2c55f1ee181ce50a4755d307e6529`. Receipt SHA-256 `8e59be82cc00a2f255941c06344466a62c962c707f0ae66e683db07c30f98ffb`; zero provider calls and no worker. Native publication, means over rendered cases; maximum exterior, protected and alpha byte deltas were zero on all 151 rendered rows (of 200 rows).

| Family and route | Fit rendered | Fit RGB MAE, input → render | Test rendered | Test RGB MAE, input → render |
| --- | ---: | ---: | ---: | ---: |
| Cross-scene paste, `harmonize-appearance` | 18/20 | 41.02 → 26.47 | 17/20 | 55.34 → 41.66 |
| Cross-scene paste, `masked-tone` (oracle) | 20/20 | 41.02 → 35.75 | 20/20 | 55.34 → 57.63 |
| Cross-scene paste, `match-reference-look` | 0/20 | 41.02 → refused | 0/20 | 55.34 → refused |
| Soft-edge studio shadow, `studio-shadow` | 20/20 | 16.73 → 9.90 | 20/20 | 17.31 → 10.31 |
| Soft-base studio shadow, `studio-shadow` | 18/20 | 13.28 → 9.94 | 18/20 | 13.13 → 9.46 |

Soft-edge by product (both splits): light, 24 cases, shadow MAE 17.19 → 10.60, band halo RMS 3.45; dark, 16 cases, 16.77 → 9.37, band halo RMS 4.00. Soft-edge shape score, fit and test: correlation 0.85 and 0.85, IoU 0.55 and 0.55, contact row offset 0.45 and 0.45 px, centroid column offset 0.36 and 0.35 px (re-measured 2026-12-09; the retired argmax field read 73.7 and 91.6 px because a flat-topped drop map has an arbitrary argmax column). Soft-base shape: correlation 0.72 and 0.73, IoU 0.36 and 0.39, contact row offset 3.00 and 2.80 px, centroid column offset 0.64 and 0.64 px (retired argmax field: 124.8 and 124.0 px). Soft-base contact-row error (render minus truth, rendered cases): fit mean -0.94 px and mean absolute 2.61 px, test -0.67 and 2.22 px. Soft-base by product: light, 24 cases, shadow MAE 12.89 → 8.78, band halo RMS 11.92; dark, 12 cases, 14.11 → 11.56, band halo RMS 17.32. Soft-base refusals (4 of 40): "couldn't find a clear product base on a plain backdrop bright enough to show the shadow". Cross-scene refusals: `match-reference-look` 40 of 40 (no measurable adjustment, as on the default bank) and `harmonize-appearance` 5 of 40 (it would change the object's own colours too much). No pass bar is set from these numbers.

## Metrics

The generator self-scores each truth against its source and target. The rehearsal scores the preview and retained publication separately. Missing or empty measurement regions produce `null` in the receipt.

| Metric | Definition |
| --- | --- |
| Inside RGB MAE and ΔE00 p95 | Mean absolute 8-bit RGB difference from truth across `inside` pixels and channels, and nearest-rank 95th percentile of per-pixel CIEDE2000. The receipt also scores input RGB MAE on the same region. |
| Placement corner error | Maximum distance in pixels between the planted projective corners and the axis-aligned contain rectangle computed from the input slot and artwork size. |
| Boundary step p95 | Nearest-rank 95th percentile of the absolute error in a BT.709 luma step across horizontal or vertical neighbours that straddle the `inside` boundary. Luma uses encoded RGB byte values. |
| Halo RMS and shadow profile MAE | RGB root-mean-square error in `halo` and mean absolute RGB error in `shadow`, in byte units. The studio-shadow inside MAE uses the shadow region intersected with its allowed floor. |
| Grain ratio error | Absolute deviation from one of the candidate-to-truth RMS ratio of encoded-space BT.709 luma residuals in `grain`. A residual subtracts the mean of four adjacent pixels. |
| Encoded block product spill | Protected pixels with identical raw source and candidate RGB that differ after both rasters are independently round-tripped through `jpeg-js` at quality 90. |
| Exterior, protected and alpha deltas | Maximum absolute byte difference from the corresponding input. Exterior and protected include RGBA. Alpha is measured across the entire crop. |

The receipt records the Git revisions, engine diff, bank hash, worker helper hashes, route counters and per-attempt scores and raster hashes. A `main` label requires byte-equivalent tracked runtime source, worker files and package manifests at the recorded `origin/main`. A `candidate` label records the differing paths. Compare matched cases and route-level refusals alongside means. The summaries average per-case MAE across cases with a metric.

### Studio-shadow shape score (pre-registered 2026-12-09, before the bank run)

MAE on the studio-shadow route measures distance to the photo's own faint shadow, so a deliberately visible shadow scores as a regression. The route therefore also reports a shape score beside MAE (never replacing it). It is computed on the floor region (`floor` minus any subject coverage, the route's `allowed` mask) from two drop maps: `drop(x) = max(0, L(input) - L(x))`, with `L` the BT.709 luma of encoded RGB bytes, for `x` = render and `x` = truth.

| Field | Definition |
| --- | --- |
| `shadowShapeCorrelation` | Pearson correlation of the two drop maps over the region. `null` if either map has zero variance. Scale-invariant: a render that is the truth drop times 2 scores 1. |
| `shadowShapeIou` | Intersection over union of the supports `drop >= 2` luma levels (threshold `SHADOW_SHAPE_SUPPORT_THRESHOLD = 2`). `null` if both supports are empty. |
| `contactRowOffsetPx` | Absolute difference between the rows where the per-row sum of drop is largest, render versus truth (first index on ties). `null` if either map is all zero. Pixels on the crop grid. |
| `centroidColOffsetPx` | Absolute difference between the drop-weighted centroid columns of the two maps (sum of column times per-column drop, over total drop). `null` if either map is all zero. Pixels on the crop grid. |

Reading: correlation near 1 and IoU near 1 with a large MAE means the shadow has the right shape and a different strength (a deliberately visible shadow). A non-zero row or centroid-column offset means the shadow sits in the wrong place. Rename (2026-12-09, q7-shapemetric): the earlier single field `shadowContactOffsetPx` (Euclidean distance between row-argmax and column-argmax positions) is retired and no new receipt carries it. Per-column drop is flat across wide products, so the column argmax landed at either end by tie-break: about 97 % of the old number was that artefact (row offset median 0 to 3 px, column 77 to 111 px). Summary rows report `shadowContactRowOffsetPxMean` and `shadowCentroidColOffsetPxMean`. No pass bar is set from these numbers; they are diagnostics. The fields appear only on `studio-shadow` rows (preview and native) and as `shadowShape*Mean` in that route's summary rows; every other receipt field is unchanged.

## Baseline

Main revision `6a90b4ad9862879ad900801326348c54db269394`, measured from rehearsal commit `cde9b6f16922a3d81e1676967990682817f34598` with an empty engine diff. Bank manifest SHA-256 `1d2a1c014502bce50a9ae45c95e26a04ca4b3378bfd032bf569d2560db5e661d`. The receipt from that run has SHA-256 `b07c36a192a7360a3aa365944372397b05611239ccc040068a5c5251e6934e50`.

The two cutout rows (`ground-composite`, `studio-shadow`) were re-measured on main `e9797a38bf6d4d086c5ee006cadbdaa2b2fe6c4f` (2026-12-09), same bank hash, after the rehearsal's native Keep began passing `productInterior`. Receipt SHA-256 `33333d1488bd6078b2dada8ef0fb6726dd4beccab2b6a5557067484a4df55c4b` (the 40 cutout cases, worker at 512 MiB and 1 CPU). The other rows keep the earlier numbers; the layer-paste rows were re-run on the same main and matched.

| Family and route | Fit rendered | Fit RGB MAE, input → render | Test rendered | Test RGB MAE, input → render |
| --- | ---: | ---: | ---: | ---: |
| Surface graphic add, `assetSource` | 20/20 | 34.78 → 32.09 | 20/20 | 36.60 → 38.16 |
| Mark replace, `assetSource` | 20/20 | 58.79 → 31.21 | 20/20 | 63.10 → 34.36 |
| Cutout composite blend, `ground-composite` | 20/20 | 14.39 → 14.15 (halo RMS 49.35) | 20/20 | 15.43 → 15.21 (halo RMS 55.31) |
| Cutout composite blend, `studio-shadow` | 20/20 | 5.48 → 17.49 | 20/20 | 7.76 → 21.08 |
| Layer paste harmonize, `match-reference-look` | 0/20 | 38.50 → refused | 0/20 | 42.49 → refused |
| Layer paste harmonize, `masked-tone` | 20/20 | 38.50 → 10.60 | 20/20 | 42.49 → 18.79 |

`masked-tone` is an oracle: it is handed the inverse of the planted EV, so its score shows what an exposure-only fix can reach when the answer is known, not what a route earns from the photo. `studio-shadow` MAE on clipped-white floors measures the distance to the photo's own faint shadow; it is a diagnostic, not a quality gate (decision recorded 2026-12-09).

The shape score was first measured on main `9901da5d04f239bf000dc23b226ff216a5797a7e` (2026-12-09), rehearsal commit `c6b27292ee82c5628fece240035bde0913a74208` (empty engine diff), same bank hash `1d2a1c014502bce50a9ae45c95e26a04ca4b3378bfd032bf569d2560db5e661d`, over the 40 cutout cases. Receipt SHA-256 `4ededa20bfa382e54eb9e135077340423e4fc9b2578a7b4b1af7f564e923065f`. The studio-shadow MAE and every other number matched the table above (fit 5.48 → 17.49, test 7.76 → 21.08). Means over rendered cases, native publication:

| Split | Correlation | IoU (drop >= 2) | Contact offset, px (retired argmax field) |
| --- | ---: | ---: | ---: |
| Fit | 0.42 | 0.28 | 80.2 |
| Test | 0.45 | 0.16 | 107.4 |

Re-measured with the replacement fields (2026-12-09) on main `b73dd2f934ff8ed1f18acc74240055f6ac772dec` (the receipt's recorded merge-base `def89c2208c9eb9d5f88ff8b84f4a3b606a3d6d1` for the default bank, `039a5d67800b3e2428231a01a9aabe6cd4532c3b` for the gaps bank), rehearsal head `2bd154e6ac7a507e3fa59178948cb3b3f911f1be` (scorer change only). Default bank manifest SHA-256 `1d2a1c014502bce50a9ae45c95e26a04ca4b3378bfd032bf569d2560db5e661d` (unchanged), receipt `f61570604509d0e4213d579d531cb215066b229932c13a918bba553e2ec4dd1a`. Gaps bank manifest SHA-256 `d840e53cb461dfb80d0cd2fbe73f35c4c6a2c55f1ee181ce50a4755d307e6529`, receipt `c0c95538ce7709229bbf9614dcebc992a91154b9c690d2b69e0e23907806d6ba`. Means over rendered cases:

| Bank, family, split | Correlation | IoU | Contact row offset, px | Centroid column offset, px |
| --- | ---: | ---: | ---: | ---: |
| Default, cutout, fit | 0.42 | 0.28 | 5.90 | 20.7 |
| Default, cutout, test | 0.41 | 0.16 | 11.65 | 29.2 |
| Gaps, soft-edge, fit | 0.85 | 0.54 | 0.45 | 0.36 |
| Gaps, soft-edge, test | 0.84 | 0.53 | 0.45 | 0.35 |
| Gaps, soft-base, fit | 0.69 | 0.33 | 3.00 | 0.64 |
| Gaps, soft-base, test | 0.69 | 0.36 | 2.80 | 0.64 |

Reading: on the gaps families the shadow is placed correctly (centroid within 1 px, rows within 3 px); the 74 to 125 px offsets quoted before were the column-argmax artefact. On the default cutout bank the placement error is real but moderate (about 6 to 12 rows, 21 to 29 columns), not 80 to 107 px. The test correlation moved 0.45 to 0.41 because main moved between the two measurements; correlation and IoU code is unchanged.

Reading: the route's shadow is only weakly shaped like the photo's own (correlation about 0.4, low overlap), and its drop peaks far from the truth's (about 80 to 107 px on a 320 × 256 crop). The large offset means it is placed in a different part of the floor, not merely weaker, so the MAE regression is not explained by strength alone. No pass bar is set.

The reference-look route read an unmodified strip of each input and refused all 40 cases because it found no measurable lighting or backdrop adjustment. The `masked-tone` control received the inverse planted EV. Its remaining colour and grain errors reflect the limits of an exposure-only diagnostic. All 40 ground worker requests reached `executeWorkerLayerSource`, executed the prepared local program and reported `groundApplied = 1`.

Before the Keep fix the bank's native Keep skipped the product's rim restore, so `ground-composite` scored a Keep nobody gets: 17 of 40 cases differed between preview and Keep (23/40 matched) and the fit and test halo RMS read 50.99 and 56.93 with inside MAE 14.17 and 15.24. The rehearsal now passes the retained operation's `productInterior` to the publication, as `layerProgramFlow.ts` and `generalImageCanvasHost.ts` do. Preview and Keep now match on 40/40, and the halo is lower on 17 cases and higher on none. Every other route is byte-identical to before (240 rows compared across the cutout and layer-paste cases). The old halo and MAE for this route should not be compared with the new ones.

All other rendered attempts changed pixels. Their preview and retained-publication rasters matched byte-for-byte. Across 400 scored rasters, the maximum exterior, protected and alpha byte deltas were each zero. All 240 result rows matched the earlier rehearsal on main `4d9147559de342ac49abd3570beef69dd562c293`.

## Limits

The cutout foreground, clean floor and shadowed backing plates are **inferred from the observed crops**. Their reconstruction reproduces observed RGB exactly before packet quantization. That constraint admits multiple alpha and plate decompositions, so the bank measures agreement with the observed RGB and the registered witnesses. It cannot determine the physically correct matte or recover a separately photographed clean plate.

The shared crop grid permits native-pixel comparisons of retained publication and preview. Full-photo resampling, Keep and Undo through the editor, live planning, container qualification and visual acceptance require their own evidence. These scores establish a development baseline for evaluating later changes to placement and multi-band blending.
