# Post-draft damage and repair truth bank

The bank supplies a photographed source with a planted edit target, the exact clean result of that edit, and a post-draft raster with known damage. It isolates six repair failures so a new detector or repair can be compared against the same pixels and a fixed write scope. The entire run costs $0.

## Cases

Each development split contains 72 defective drafts and 12 clean shams. Every split has six cases per damage family on 1 MP vendor JPEGs and six on 12–16 MP camera photos. The 24 scenes use 20 photos with disjoint source SHA-256 sets for fit and test. Two camera photos in each split contribute two non-overlapping crops. The generator opens only the registered files in named development directories.

| Family | Planted evidence |
| --- | --- |
| Chroma sliver ghost | Red, blue or amber 1–3 px diagonal ink fragments |
| Knockout shadow cloud | A directional shadow 3–18 px from the ink, offset 6–14 px horizontally, plus a bright rim offset by 22% of the shadow strength |
| Broken rail and junction | A feathered gap through a rail or an orthogonal rail junction |
| Silhouette notch and seam step | A shifted silhouette segment with backdrop bleed and a 9–14-level target tone step nearby |
| Erased and duplicated hardware | Erased `U.S. MAIL` or `1P` relief and a displaced duplicate of the neighbouring `2P` stamp |
| Wiped grain and rim halo | Blurred directional grain with a 2 px bright edge |
| Clean sham | 12 untouched drafts and 12 with coherent low-level sensor noise already present in clean truth |

ROIs are 256 × 256 at the original pixel scale. The generator records the oriented full-frame dimensions, source digest and crop origin. `full_frame` uses those fields to reconstruct any of the three rasters at full size. The underlying photos supply colour, texture and context. The generator supplies the known artwork, structural features and defects. Pillow converts embedded colour profiles to sRGB. Glyphs and knockout shadows use gamma-sRGB with the glyph cutting out the shadow. Surface blending, blur and grain operate in linear light. The authorized matte excludes a same-colour touching stroke, a rivet and a nearby detail strip.

## Generate and replay

Run from the repository root with Python 3.11, NumPy, SciPy and Pillow. Set `--photo-root` and `DAMAGE_REPAIR_PHOTO_ROOT` if the named development fixtures live outside the default photo root. The generator needs a new output directory and the replay needs a new receipt file.

```sh
mkdir -p .tmp
python3.11 -m pytest -s scripts/engine-eval/test_damage_repair_bank.py
python3.11 scripts/engine-eval/damageRepairTruthBank.py --out .tmp/damage-repair-bank
npx --no-install vite-node --script scripts/engine-eval/rehearseDamageRepair.ts \
  --bank .tmp/damage-repair-bank --out .tmp/damage-repair-main.json
```

`manifest.json` lists the ordered cases, geometry, generation parameters, component names and hashes. Each `<case>.bin.z` is a zlib stream of source, truth and draft in row-major straight RGBA8, followed by the original overlay footprint, authorized, protected and exact defect masks, followed by the component masks in manifest order. Each mask is one byte per pixel, 0 or 255. The case SHA-256 covers the expanded bytes and the bank SHA-256 covers the canonical manifest rows. The replay verifies case digests before running.

## Baseline protocol

Both arms run `runLayerProgramFlow` and assert byte identity of the first admitted raster with the planted draft. The measured-only arm leaves preview sharing off so it can count the existing measured checks. The second arm supplies an in-process finding with the planted class and its bounds, uses the production calibration and focused delta review, and refuses model replacements locally. It reports a finding resolved when its defect-mask MAE drops below 6. This fixed oracle simplifies the reviewer and exposes what the actual host ladder does with a correctly located finding. The repair sources receive input pixels and authorized mattes. They have no access to the clean truth. Any donor rung executes the production device donor fallback. The fixture supplies the initial matte and any requested touch-up box, skips initial source competition, and never starts a worker, transport, planner, critic or image provider.

MAE averages RGB channel error on the exact defect mask and is weighted equally per defective case. The authorized-area metric also includes pixels that were already correct. A case worsens if either metric increases. The four-pixel collar uses Manhattan distance from the exact defect mask. The output records writes beyond that collar, hard-scope, protected and alpha drift, and exact preview versus native publication parity on the ROI. The rollback count covers the flow's rollback callback. Its precision is the share of rolled-back candidates that were worse against the truth. No rollback event means that precision is undefined.

## Measured `main` receipt

Engine revision `9303106ff3943980a0735fd80db984717ad33b75`. The worktree's `src` and `scripts/generalImageWorker` matched that revision. Bank SHA-256 `79f1ad42d24099328350d68696608f277cd53fd2a0278ac0bea429ed76ce6d9e`. The minimum seeded defect MAE was **9.375369** and **0/24** shams had a planted truth mismatch.

| Arm or split | Defects | Defect-mask MAE before → after | Reduction | Authorized-area MAE before → after | Worsened |
| --- | ---: | ---: | ---: | ---: | ---: |
| Measured only | 144 | 43.4394 → 43.4394 | 0.00% | 2.4762 → 2.4762 | 0 |
| Supplied findings, all | 144 | 43.4394 → 37.7410 | 13.12% | 2.4762 → 5.1264 | 24 |
| Supplied findings, fit | 72 | 42.0235 → 37.6701 | 10.36% | 2.3692 → 4.3890 | 12 |
| Supplied findings, test | 72 | 44.8552 → 37.8119 | 15.70% | 2.5831 → 5.8638 | 12 |

| Supplied-finding family | Defect-mask MAE before → after | Worsened of 24 |
| --- | ---: | ---: |
| Chroma sliver ghost | 34.1089 → 23.3639 | 6 |
| Knockout shadow cloud | 38.2641 → 25.5940 | 4 |
| Broken rail and junction | 87.8062 → 87.8062 | 0 |
| Silhouette notch and seam step | 25.4644 → 17.0657 | 8 |
| Erased and duplicated hardware | 52.7323 → 52.7323 | 0 |
| Wiped grain and rim halo | 22.2604 → 19.8841 | 6 |

- Measured checks processed 168 drafts, flagged zero, and dispatched zero repairs. Recall was 0/144. Precision was undefined because no case was flagged.
- Supplied findings sent 144 cases into the repair ladder. Calibration gated 24 findings. The host also processed the advisory findings. The device donor ran 120 times, with 120 focused reviews, 92 truth-worsening candidate rollbacks, and 28 donor results retained. The local model stub returned no replacement for 92 requests. Those requests incurred zero model calls.
- Retained repairs wrote 295,127 pixels beyond the four-pixel defect collar but inside the authorized matte. In both arms the maximum exterior, protected and alpha channel deltas were **0**. There were **0** changed sham pixels and **0** preview versus native ROI publication mismatches across 336 replays.
- Both arms and all 336 case rows reproduced exactly in two runs, excluding elapsed time. They took 13.767 and 13.538 seconds. The packing guard passed 11 tests with 14 deselected by its filter. Measured removal occupied at most 20,524 of 32,768 UTF-16 code units, leaving 12,244 free.

The 24/144 worsening rate is for this bank and the production host ladder with supplied findings. The programme's historical 45/153 count measured the standalone overlay-residue helper on a different fixture set. The receipt does not measure whether a live critic would provide the same findings.
