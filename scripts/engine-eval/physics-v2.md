# Offline overlay removal physics

**Verdict:** V2 is ready as a deterministic 28-case development baseline alongside the historical 52 cases. It captures knockout shadows, JPEG generation loss and both grounding paths. The saved data still shows wider Cr edges and more dark-surface SAM omissions than the ordinary v2 cases.

## Pre-mortem

| Failure | Prevention |
| --- | --- |
| 1. v2 changes old cases or existing edits | V2 has separate IDs, manifests and SAM responses. The default Python prepare path preserves v1. The identity comparison checks input, scene, matte, output and native Keep digests. |
| 2. Offline data skips the faulty step | Identical v2 shadow and diagonal rasters run through both real grounding paths, then local candidate competition and native replay. The comparison includes saved T3, T4, T5 and R12 inputs. |
| 3. A guard silently turns ordinary cases into refusals | The census records admission for both banks. The score includes refused cases at their unrecovered error. A broken worker, absent fixture or missing case invalidates the receipt. |
| 4. A change escapes a seam, nameplate, hardware detail or selection edge | The score measures exact encoded mark collateral and authorized preview and native writes independently. A one-level change to a touching same-tone neighbour fails the pixel audit. The existing neighbour guards also run. |
| 5. Bundled interventions obscure which mechanism matters | The identical-raster route pairs isolate grounding. Unit controls isolate knockout and JPEG spill. The comparison reports shadow tails, edge widths and output residuals separately. |
| 6. Predicted improvement becomes a pass bar | The baseline records the observed metrics and keeps the real-photo comparisons diagnostic. |
| 7. Model ordering or refusal contaminates the result | The benchmark invokes zero live planners, reviewers, judges or image services. The local SAM observations are saved by input digest and exact request. |
| 8. Raster or codec differences look like branch differences | Both identity arms share the same prepared inputs and fixture files. The bank records codec versions, exact original and encoded truth digests, and raw-byte input identity. |
| 9. Runtime growth or worker packing prevents delivery | The evaluator adds zero production latency and zero packed worker units. The audited packed worker left 1,967 UTF-16 units. The v2 replay checkpoints attempt rows and records time. |
| 10. The evidence is lost or linked to the wrong source revision | The committed receipts bind the development inputs, base, local Docker image and reported measurements. |
| 11. A recursive scan or symlink opens fresh qualification data | V2 enumerates named dev photos, rejects raw and resolved held-out paths, and tests aliases and traversal. |

## Reproduce

Set `DEV_PHOTOS` to the local development photo collection, `LOCAL_WORKER_IMAGE` to the pinned local worker image, and place Python 3.11 with NumPy, SciPy and Pillow first on `PATH`. The baseline used Pillow 10.2.0 with libjpeg-turbo 3.0.1. The captured SAM fixture keys bind the decoded RGBA, so a different decoder, font or codec may require regenerating captures before replay. The reference run keeps offline Docker networking disabled and disables pull.

```sh
slot="$HOME/.gimpshop-tools/scheduler/slot"
"$slot" run --class test -- npx --no-install vite-node --script scripts/engine-eval/rehearseStructuredRemoval.ts \
  --physics-v2 --photo-root "$DEV_PHOTOS" --docker-image "$LOCAL_WORKER_IMAGE" --out .tmp/removal-physics-v2

npm run engine:guards -- identity --photo-root "$DEV_PHOTOS" --docker-image "$LOCAL_WORKER_IMAGE" \
  --prepared-v2 .tmp/removal-physics-v2 --out .tmp/removal-physics-identity.json

npm run engine:guards -- census --replay-dir "$PREPARED_V1" --physics-v2-dir .tmp/removal-physics-v2 \
  --out .tmp/removal-physics-census.json
```

Use `--v1-only` for historical identity comparisons and `--v2-only` for a scoped v2 retry. Each bank gets a fresh local sandbox. Identity applies the current replay drivers to each Git revision's engine and worker source. Census can consume a recorded admission map through `--baseline`. SAM recapture uses the same local model options as the v1 bank with `--physics-v2 --capture-masks --prepared`. The v2 capture touches only `find` cases. Classical grounding needs no SAM response.

`replayMarkRemoval.py prepare --physics-v2` prepares a separate set of the 12 registered requests for the admission replay. Its photo root is the named development `smb` directory. The same registered artwork appears in the 28-case structured bank.

## Measurement

The simulator evaluates Normal ink over black Multiply in gamma-encoded sRGB. The shadow uses the shifted, blurred and spread full glyph coverage before it is attenuated by glyph knockout. Two matched JPEG encodes of the marked and clean photos model prior 4:2:0 generation loss followed by a 4:4:4 final save. Retain the pristine decoded clean input as well as the exact clean counterfactual through that codec. The RGB change mask records compression spill independently of physical ink and shadow alpha. The native cases include four 4000 × 4000 photos.

Report case-weighted sRGB MAE inside nonzero ink and inside nonzero shadow outside ink. Outside-mark exactness compares output bytes to the marked input wherever the clean and marked codec paths were byte-identical. Also report unauthorized exterior writes separately. The unsigned ghost ratio is the magnitude of residual edge contrasts projected onto the marked edges. A value of 1 preserves the original edge contrast. Refusals retain the marked input for error and ghost scoring.

`validateRemovalPhysicsV2.py` reads named archived development inputs and the measurement receipts cited by the physics audit. It independently fits planted edge widths from locally straight glyph edges over low-variance truth and measures the v2 shadow alpha versus distance from ink. The saved vendor cases use the earlier audit's substrate proxies. The archived R12 is itself an uncompressed synthetic caption and has an exact pre-caption original. Use it as the pre-JPEG control in the comparison.

```sh
"$slot" run --class test -- python3 scripts/engine-eval/validateRemovalPhysicsV2.py \
  --v1 "$PREPARED_V1" --v2 .tmp/removal-physics-v2 --registered "$REGISTERED_V1" \
  --audit "$PHYSICS_AUDIT_RECEIPTS" --live "$SAVED_DEV_RUNS" \
  --out .tmp/removal-physics-validation.json
```

The archived physics audit uses the development `C-p1/runs` inputs and the reference JSON named by the validator. The v1 comparator reads only the designated v1 case rasters. The tabulated shadow support and the shadow-coverage score use separate thresholds and are reported with their denominators.

## Main baseline at `9884b1b3e`

| Family | Delivered | Ink MAE | Shadow-only MAE | Outside-mark exact | Unsigned ghost |
| --- | ---: | ---: | ---: | ---: | ---: |
| All | 28/28 | 23.44 | 26.33 | 98.892% | 0.486 |
| Shadow | 6/6 | 37.62 | 26.36 | 99.994% | 0.513 |
| Diagonal | 6/6 | 13.04 | — | 95.062% | 0.310 |
| Native | 4/4 | 24.34 | 26.24 | 99.736% | 0.509 |
| Opaque | 10/10 | 20.24 | — | 99.969% | 0.542 |
| Caption | 2/2 | 26.24 | — | 99.999% | 0.605 |

Main changed zero pixels outside the preview matte or the native write envelope. The reference revision lacks a per-pixel native admission observer, so the four native cases report bounds against the envelope. The diagonal cases explain most of the gap in exactness outside the planted mark. Their three `mark-stroke` drafts changed 58,481 such pixels in total, including 20,462 on the 320 × 320 case. The authorization check and the quality check answer independent questions about those writes.

All six shadow cases delivered. Main's routed shadow coverage averaged 73.5% for `find` and 83.3% for `mark-stroke`. That reverses the expected ordering. Before removal, the resolved working mattes already cover 70.6% by `find` and 80.6% by `mark-stroke`. Main's classical detector can include cast shadow in the detected component before adding a collar. The independently restricted two-pixel collar covers 29.7–32.6% of the v2 shadow support. The earlier 19.5% figure was a narrow-mask counterfactual on different planted geometry. Use the recorded v2 result as the baseline.

The first offline worker run exited before emitting a complete receipt. A fresh run using a 1 GiB sandbox and per-case attempt records delivered the 28 cases. The routed case timings sum to 563.9 seconds, including the local competition. The production worker program and first-draft latency have zero added code or work. At 1:1 on the 16 MP originals, the first native draft smears the printed design. The third native draft leaves a visible light outline on the white margin and patchy texture on the black product, despite full dark-ink admission in the projected mask.

## Calibration against saved inputs

Edge widths are 10–90% widths in native pixels, in the order **Y / Cr / Cb**. Vendor numbers use the physics audit's verified clean substrate proxies. Planted widths use exact glyph geometry and the matched clean image. The codec control plants the same slanted edge on three constant reflectances and changes only the codec.

| Saved input or property | Saved measurement | Historical v1 | V2 |
| --- | --- | --- | --- |
| T3, white-side edges | 1.16 / 3.06 / 3.55 px | Single 4:2:0 shadow-bank Cr 1.54–3.29, Cb 1.22–2.85 px. Several luma fits reached the lower bound. | Shadow-bank **1.24–2.68 / 2.94–3.69 / 4.15–4.77 px**. The no-shadow ablation measures 0.52–0.85 px luma on the same glyphs, confirming that the shadow changes these fits. |
| T4, bronze edges | 1.40 / 4.20 / 4.79 px | Diagonal-bank geometry supplied no fit that passed the straight-edge sample filter. | Diagonal-bank **1.18–1.35 / 2.56–2.90 / 3.49–3.63 px**. Luma matches the vendor scale. Both chroma channels remain narrower on these photos. |
| T5, aluminum edges | 0.97 / 4.10 / 5.62 px | Same diagonal-bank limit. | The same diagonal bank captures chroma spreading and understates its width on aluminum. |
| R12, blue caption on metal | 0.73 / 0.65 / 0.65 px. Archived source equals regenerated v1 RGBA. | **0.63 / 0.64 / 0.61 px** by the planted-edge fit. | **0.83 / 3.41 / 2.86 px** on the same caption after JPEG generations. |
| Isolated codec control | Vendor Y 0.97–1.40 px, Cr 3.05–4.20 px, Cb 3.55–5.62 px | Uncompressed roughly **0.82 / 0.82 / 0.82 px**. Single 4:2:0 control **0.84–0.95 / 2.19–2.91 / 4.51–5.37 px**. | **0.93–1.08 / 2.28–3.02 / 4.33–5.44 px**. The remaining Cr gap is largest on white. |
| T3, directional shadow and knockout | Fit offset (+3.16, −3.90), sigma 4.25 px, spread 0.643. Visible tail reaches roughly 15–18 px. Essentially zero measured core-darkening slope. | Shadow family mean max 10.68 px and mean peak 0.277. V1 adds 12.74 sRGB levels at the 90th percentile of false core darkening. | Max **14.76–16.55 px**, visible peak **0.451–0.514** and zero shadow opacity on eroded full-ink cores. The apparent 98th-percentile exposed darkening is 0.396–0.454, below the strongest vendor shadow. |
| T3, embossed residual | 76.2% of residual pixel energy at 5–15 px outside strokes. | Mean shadow ghost ratio 0.309 on v1 with 93.4% shadow coverage. | A raised-looking rim is visible on the engraved silver sample. All three shadowed `mark-stroke` drafts retain dark luma in the 5–15 px band, averaging **7.83–15.45 levels** per case. |
| T4, holes on dark substrate | The holey SAM result concentrates 75.6% of outline-gradient energy within 0–2 px. | Retained audit does not supply this failure signature for a matching planted control. | Fragmented light and dark residue is visible on the black nameplate, but the two `find` drafts on dark substrates leave **zero** dark ink unadmitted. The aperture stress below reproduces missed dark ink when the gap is present. |

The separate publication stress reuses completed v2 drafts and changes only the write limit. A true two-pixel collar lowers coverage to **29.3–32.0%**, raises dark tail residue to **20.94–25.17 levels**, and raises ghost on each shadow draft. A closed gap deliberately withheld over dark strokes leaves **30.9% and 39.6%** of dark ink unchanged in the black nameplate and grey locker cases. The two stressed drafts have zero writes outside the tightened permission. This reproduces the consequence of narrow and holey mattes. Use the saved T4 mask for the observed SAM omissions and the saved vendor profiles for the wider Cr qualification.

## Verification

- The v1 manifest and all 260 PNGs match regenerated artifacts from the unmodified main prepare script byte for byte.
- Typecheck and script typecheck passed. Catalogue and focused evaluator Vitest runs passed all 221 tests across 32 files, including 30/30 saved-look and 30/30 role-program digests. Six Python tests checked the compositor, codec, exact collateral and held-out path rejection.
- Packing passed 11 selected tests. Neighbour audit and worker audit matched the same 29 and 60 failing cells on main. Census matched all 117 original rows, including 14 existing findings, and all 28 new rows grounded without a finding. No live services or held-out sources were used.
- The first combined identity run replayed the 14 retained and 52 v1 cases in both arms. Its shared 512 MiB worker exited with 137 during v2 in both arms, before it wrote a complete combined digest receipt. The scoped retry used fresh 1 GiB v2 workers and matched all 28 cases against main, with zero allowed or unexpected digest differences. The registered v2 prepare entry point also produced byte-identical marked PNGs and encoded truth masks for R11 and R12 compared with the structured bank.
