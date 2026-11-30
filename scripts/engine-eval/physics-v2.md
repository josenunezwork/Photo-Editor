# Offline overlay removal physics

**Verdict:** V2 adds a 28-case development bank for vendor-style overlays. Use it alongside the historical 52-case bank. The two banks answer different questions about the same removal code.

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

Use `--v1-only` for historical identity comparisons. Identity applies the current replay drivers to each Git revision's engine and worker source. Census can consume a recorded admission map through `--baseline`. SAM recapture uses the same local model options as the v1 bank with `--physics-v2 --capture-masks --prepared`. The v2 capture touches only `find` cases. Classical grounding needs no SAM response.

`replayMarkRemoval.py prepare --physics-v2` prepares a separate set of the 12 registered requests for the admission replay. Its photo root is the named development `smb` directory. The same registered artwork appears in the 28-case structured bank.

## Measurement

The simulator evaluates Normal ink over black Multiply in gamma-encoded sRGB. The shadow uses the shifted, blurred and spread full glyph coverage before it is attenuated by glyph knockout. Two matched JPEG encodes of the marked and clean photos model prior 4:2:0 generation loss followed by a 4:4:4 final save. Retain the pristine decoded clean input as well as the exact clean counterfactual through that codec. The RGB change mask records compression spill independently of physical ink and shadow alpha. The native cases include four 4000 × 4000 photos.

Report case-weighted sRGB MAE inside nonzero ink and inside nonzero shadow outside ink. Outside-mark exactness compares output bytes to the marked input wherever the clean and marked codec paths were byte-identical. Also report unauthorized exterior writes separately. The unsigned ghost ratio is the magnitude of residual edge contrasts projected onto the marked edges. A value of 1 preserves the original edge contrast. Refusals retain the marked input for error and ghost scoring.

`validateRemovalPhysicsV2.py` reads named archived development inputs and the measurement receipts cited by the physics audit. It independently fits planted edge widths from locally straight glyph edges over low-variance truth and measures the v2 shadow alpha versus distance from ink. The saved vendor cases use the earlier audit's substrate proxies. The archived R12 is itself an uncompressed synthetic caption and has an exact pre-caption original. Use it as the pre-JPEG control in the comparison.
