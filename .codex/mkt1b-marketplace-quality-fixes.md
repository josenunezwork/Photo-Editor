# MKT1b — Marketplace batch quality fixes: baked shadows, junk cut-outs, graphics, holes (2026-11-06)

**READ FIRST:** `AGENTS.md` (Directory layout, Session hygiene, Guardrails), then `PLAN.md`, then
`.codex/mkt1-marketplace-ready-batch.md` **in full, including every DEVIATION block** (it is the
contract this round amends), then `docs/agents/spec-authoring.md` (spec-then-falsify) and
`docs/agents/verify-baseline.md`. This is a single lane on top of MKT1 as merged at `main`
`db40beebd`. It adds no agent authority, no automation command and no editor code.

Implementer: one Codex lane in its own git worktree on branch `harness/mkt1b-marketplace-quality-fixes`,
branched from `db40beebd`. Copy dependencies
with `cp -Rc node_modules <worktree>/` (never symlink). You get this spec and a short brief; this
file is meant to be self-contained. Every factual claim below is a hypothesis: check it against the
code before building on it, and record each one that falsifies as a dated
`> **DEVIATION (implementation, YYYY-MM-DD): …**` block at the end of this file.

## Why this lane exists (measured)

The MKT1 audit run `marketplace-bench/runs/20261106T-mkt3-audit` (all 132 bench images, profiles
`amazon-main,shopify`, fresh local SAM masks, code at `49dbcc9b6`, identical in behaviour to
`main` `db40beebd`) gives these numbers on amazon-main:

| group | pass | warn | fail |
|---|---|---|---|
| ABO white (49) | 23 | 26 | 0 |
| Openverse products (57) | 2 | 45 | 10 |
| Openverse background-only (26) | 0 | 14 | 12 |

Evidence files (read them; they are outside git):

- `/Users/josenunez/Projects/Photo Editor Research/marketplace-bench/runs/20261106T-mkt3-audit/audit.json`:
  per-image human judgements of all 50 passing cells (`passAudit`) and a seeded sample of 25
  non-passes (`nonPassAudit`), plus `remainingIssues`.
- `…/20261106T-mkt3-audit/analysis.json`: verdict tallies by group and tag, and `canvasRows` (stem → group).
- `…/20261106T-mkt3-audit/out/report.json`: every metric and rule for every image.
- `…/20261106T-mkt3-audit/audit/pass/*.png`, `audit/nonpass/*.png`: four-panel views (source | SAM
  mask | non-white map | output). `audit/handbag_reflection.png`, `audit/zoom_chair_scissors_plush.png`.
- Session summary of the fix round: `/private/tmp/claude-501/-Users-josenunez-Projects-Photo-Editor/a7d01ca6-0f1e-4b36-8eb4-a0f2fdaea3a9/scratchpad/marketplace/fix2-result.json`
  (if this scratchpad path is gone, everything you need is in `audit.json` and the MKT1 spec).

The four defects this lane fixes:

1. **Shadows and reflections baked into the source are kept as product, and pass.**
   `abo_table_813sMMYikUL` (a slatted cast shadow about half the frame — major),
   `abo_plumbing_fixture_71FRS1SISiL` (grey floor blotch round the base),
   `abo_handbag_71FRy1UhHGL` (floor reflection chopped with a ragged lower edge; the preset contact
   shadow then follows the ragged edge), `abo_chair_81azQGjL4LL` and `abo_chair_81mw5lMgZZL` (light
   cast shadows). All five are white-route images (`segmentation.route = "white"`). Cause: the white
   flood in `scripts/generalImageWorker/marketplaceCutout.py:115-122` treats every pixel more than
   CIEDE2000 3 from the border colour as product, so a grey shadow on the sweep is product. No
   checker rule looks for it. The same mechanism plausibly drives the `sourceFrame` warns on
   `abo_boot_71DaL945sTL`, `abo_boot_81aylTvruPL`, `abo_boot_91cPlY9t9wL` (contact 0.087–0.102) and
   `abo_beauty_61vYPSGoUQL` (0.0225; audit: "chopped baked reflection leaves a ragged ghost strip"):
   the floor reflection reaches the bottom frame edge (`audit/nonpass/003_abo_boot_91cPlY9t9wL_amazon-main.png`
   shows the reflection inside the matte). **Hypothesis — verify.**
2. **Junk and wrong-object cut-outs only warn.**
   - `ov_wristwatch_1d08d10c` (SAM 2.1 box, a fragment of a macro watch face): `subjectContrast`
     edge ratio 1.017 against the fail limit 1.0, plus specks 25, components 3, sourceFrame 0.048 and
     holes — five warnings, no fail.
   - `ov_white-paper_dfd978cd` (one sheet cut out of a pile of white sheets): its only non-pass is
     the colour-overlap warn (0.946, ring gradient 12.3); edge ratio 8.45.
   - `ov_bag-on-table_eda43579`: the per-image noun `bag on table` and the default `product`
     returned no sane mask, so the fallback noun `object` picked a blurry floor lamp
     (`segmentation.candidate = 'sam31-text "object"#0'`); it warns only on size and enlargement (2.42).
3. **A logo is cut out as the product.** `abo_plumbing_fixture_61w4fs2ESyL` is only the
   amazonbasics wordmark on white (`audit/nonpass/009_…png`). It warns on fringe (28.1) and
   components (3); nothing rejects a flat graphic or text-only subject.
4. **`holes` false-warns on non-white backdrops.** 28 of 57 Openverse products warn on `holes`.
   The audit judged the warning false on `ov_scissors_e5c19681` (holes is its only non-pass;
   finger loops are open), `ov_white-mug_78a2e3e7` (holes 27: dark decoration matching a dark
   backdrop; only non-pass), `ov_plush_2225b2af`, `ov_chair_892cc83b`, and `ov_silver-teapot_ec65dd4b`
   (26: dark reflections in silver). Cause (`src/lib/marketplace/checker.ts:343-365`): a region
   counts as a suspected filled hole when its source colour is within ΔE2000 6 of **one global
   median** backdrop colour (`estimateSourceBackground`, `checker.ts:243-255`), at any area above
   0.05 % of the bbox, with no shape, texture or local-backdrop test. On a dark or coloured
   backdrop, product shading and decoration match it.

There is a fifth, consequential fact: **the ABO target cannot be met by 1–4 alone.** ABO passes are
23/49; the target below is 30/49. The audit sampled 9 ABO warns and judged 7 usable
("FALSE NON-PASS"). The ABO warns come from `fringe` (14), `components` (9), `sourceFrame` (5),
`specks` (3), `drift` warn (2), `halo` (1). Reflection removal (fix 1) may clear the four
`sourceFrame` warns above. The `components` warns on multi-piece products — `abo_drinking_cup_71VF1mChMuL`
(2 glasses), `abo_drinking_cup_813fKG04Q6L` (audit: "six glasses, several components by design"),
`abo_flatware_71WiS0sbsaL` (5), `abo_fineearring_71uAkEgLuZL` (a pair), `abo_light_bulb_71TwBblHdxL`
(6) — each have `components` as their **only** non-pass. Fix 5 below addresses that class.

## Goal

After this lane, on a re-run of the full bench (§ Acceptance):

- **0 false passes** in a visual audit of every passing cell;
- **ABO pass rate ≥ 60 % on amazon-main** (≥ 30 of 49);
- **no new false fails** among the 25 images that passed before (list in § Acceptance);
- the named defects behave as follows: the five baked-shadow images either pass with the shadow or
  reflection gone (visually confirmed) or are flagged by the new rule; `ov_wristwatch_1d08d10c`,
  `ov_bag-on-table_eda43579` and `abo_plumbing_fixture_61w4fs2ESyL` **fail**; `ov_white-paper_dfd978cd`
  fails if a calibrated limit honestly separates it (see fix 2c); `ov_scissors_e5c19681` and
  `ov_white-mug_78a2e3e7` no longer warn on `holes`.

If the honest numbers fall short, report the numbers you actually reach and why. **Do not tune a
threshold so the bench passes.** Every new limit is either a round, meaningful value checked by
leave-one-category-out (LOCO), or a LOCO-fitted value whose fold range you report. A limit chosen
with one image in view must say so in its comment, as MKT1 did (`checker.ts:66-74`).

## Constraints

1. **Product pixels are never edited.** MKT1 constraint 1 holds: fixes change the **matte**
   (which pixels are product), never product colours. The cutout's core-verbatim assertion
   (`marketplaceCutout.py:313-314`) stays and must keep passing. Removing a shadow from the matte
   is allowed; recolouring or inpainting it is not.
2. **Deterministic, no network, no paid API.** NumPy/SciPy/Pillow on host `python3 -I`, pure
   TypeScript in `src/lib/marketplace`. SAM runs only locally (the weights paths below). No
   provider calls of any kind.
3. **The checker stays independent of the stage it checks.** The new checker rules measure the
   source and the final matte themselves (TypeScript), and do not trust a measurement the Python
   child reports. A separation bug must show up as a checker warn/fail, not be hidden by it.
4. **Never fail a good product to fail a bad one.** Every new fail is judged against all 106
   product images (49 ABO + 57 Openverse) with LOCO by category. Use MKT1's fold definition
   (`profiles.ts` comment above `SUBJECT_CONTRAST_RULES`, "39 categories: 15 ABO, 7 Openverse
   product, 17 background kinds"): for a product image the category is the `category` field of its
   entry in `/Users/josenunez/Projects/Photo Editor Research/marketplace-bench/manifest.json`
   (`images[]`, matched by file basename = stem; 15 ABO categories, 7 Openverse-product categories
   such as `chrome`, `glass`, `thin-holes`); for a background-only image (manifest `category`
   `background`) it is the second `_`-separated stem token (`ov_brick-wall_…` → `brick-wall`, 17
   kinds). The group of a stem (`abo-white`, `openverse-products`, `openverse-backgrounds`) is the
   manifest `source` field, or `analysis.json` `canvasRows[].group`. Do **not** use the stem token
   for products: it gives about 67 mostly one- or two-image folds and makes LOCO meaningless.
5. **Rules are data.** New numeric limits live in the profile (`SubjectRules`,
   `src/lib/marketplace/profiles.ts:30-66`) or as exported, commented constants next to the ones
   in `checker.ts:25-92`. `parseCustomProfile` (`profiles.ts:371-444`) must require every new
   profile field (MKT1's "nothing is defaulted silently" rule), and its error messages follow the
   existing pattern.
6. **Mask cache compatibility.** Do **not** bump `SEGMENTATION_REVISION`
   (`scripts/marketplaceBatch/segmentation.ts:25`) unless you change which candidate is chosen.
   Fix 2b is designed to be derived from the cached sidecar (`candidate`, `prompts`), so the
   acceptance run can reuse the mkt3 mask cache and skip SAM. If you must bump it, say so in the
   report; the acceptance run then needs fresh local SAM (≈ 30 min at concurrency 3).
7. **Report schema stays `marketplace-batch-report-v1`.** Add fields; do not rename or remove
   any. `validateMarketplaceReport` (`src/lib/marketplace/report.ts:163`) must accept old reports.
   Add CSV columns at the end of `CSV_COLUMNS` (`scripts/marketplaceBatch/csv.ts:6-10`) only, and
   run the full batch test after changing them (MKT1 crashed once on a stale CSV field).
8. **Editor boundaries hold.** Nothing here enters the editor bundle. No new dependency.
9. **Report-shape invariants the validator enforces** (`src/lib/marketplace/report.ts`
   `validateOutput`): `metrics.components` must stay a finite **number** (put the judged count in a
   new sibling metric, never turn `components` into an object); `verdict.notChecked` must still list
   `text`, `props` and `packaging-claims` — leave `NOT_CHECKED` (`checker.ts`) unchanged even though
   fix 3 now catches text-only subjects. Every new rule id must be added to the `RuleId` union
   (`checker.ts`, `export type RuleId`).

## Suggested design

*Suggested. You have read more of the code than the author has. Deviate with justification and
record each deviation in this file.*

### Fix 1 — baked shadow and reflection separation (Python) plus a checker rule (TypeScript)

**1a. Separation in the cutout stage** (`marketplaceCutout.py`, white-flood route only — the branch
at `marketplaceCutout.py:220-226`; that route is also taken by the CLI's `border-flood` route,
which calls the child with `bgHint: "white"`, `scripts/marketplaceBatch/pipeline.ts:333`). Add a
new keyword `baked_shadow="remove" | "keep-contact" | "keep"` to `marketplace_cutout`
(`marketplaceCutout.py:183-184`), default `"remove"`, and expose it in the child's
`CUTOUT_OPTIONS` (`marketplaceCutoutChild.py:31-32`) as `bakedShadow`/`baked_shadow`. Insert a new
step `_mkc_separate_baked(rgb, coarse, border_lab)` inside the `if coarse_mask is None:` branch,
directly after `coarse, closed_px = _mkc_close_bays(coarse)` (`marketplaceCutout.py:225`) and so
before the bbox/trimap code that starts at `box = _mkc_bbox(coarse)` (`marketplaceCutout.py:242`);
the mask route (`else:` branch, SAM or supplied masks) is untouched. Note both CLI routes that reach
this branch: `white-fast-path` sends `bgHint: "auto"` with no mask, `border-flood` sends
`bgHint: "white"` with no mask. In mkt3 all 49 ABO images took `white-fast-path`. It returns the product mask with shadow and reflection removed, the
two removed masks, and measurements. `"keep"` skips the step (the MKT1 behaviour, for owners who
want the source's own floor). Suggested algorithm, all on the source grid:

- *Backdrop-relative colour.* Let `B` be the border colour (`border8`, `border_lab`). For each coarse
  pixel compute `ΔL = L*_B − L*` and the chroma of `(a* − a*_B, b* − b*_B)`. A pixel is
  **shadow-coloured** when `2 ≤ ΔL ≤ 45` and that chroma is at most `4 + 0.1·ΔL` (a cast shadow is a
  near-neutral attenuation of the backdrop, so it keeps the backdrop's hue).
- *Seeds on a soft outline.* A shadow fades into the backdrop; a product outline is a step. Seed
  pixels are shadow-coloured coarse pixels adjacent to the flood background whose L* step across
  the boundary (mean |ΔL*| over 3 px outward) is below a softness limit; product outline pixels
  are above it. Measure the two distributions on the ABO set before fixing the limit.
- *Grow.* The shadow candidate is the geodesic reconstruction of the seeds inside the
  shadow-coloured set (8-connected). The **body** is `coarse − candidate`, cleaned with a small
  opening and `_mkc_drop_specks`.
- *Floor-plane guard.* Keep a candidate component only if (i) its centroid lies below the body's
  vertical centroid, (ii) it touches or lies below the body's lower 40 %, and (iii) removing it
  keeps at least 50 % of the coarse mask. A white product's bottom shading sits inside a sharp
  silhouette and has no soft seed, so it should survive; prove that with the fixture in § Tests
  and with the ABO white-on-white images (`abo_kitchen_71CxUHc-4iL`, `abo_food_service_supply_71hVsRrvKKL`,
  `abo_boot_71MK3xWAArL`).
- *Reflection.* Let the contact row per column be the body's lowest row. A **reflection** is the
  part of the coarse mask below the contact rows whose L* (normalised, after subtracting the local
  mean) correlates with the body's rows mirrored about the contact row: normalised
  cross-correlation ≥ a limit over a sliding window, and mean ΔL lower than the mirrored body's
  (a reflection is the object blended toward the backdrop). Remove reflection pixels from the mask.
- *Keep-contact mode.* In `"keep-contact"` the removed shadow pixels within a band below the
  contact rows (suggested `max(3 px, 2 % of body height)`) are turned into a **darkening field**
  `d = clip(1 − Y/Y_B, 0, 1)` in linear luminance, Gaussian-smoothed (σ ≈ band/3) and returned as
  `bakedShadowF32` (HxW float32); everything else removed stays removed. The child returns it as
  `bakedShadowF32Base64`. In the pipeline, `keep-contact` requires `--shadow none` (usage error
  otherwise: one shadow source per run, MKT1 constraint 8). Resample the field with the same
  layout transform (reuse the resampling arithmetic in `src/lib/marketplace/resample.ts` — add an
  exported single-plane resampler there if none fits, with a test), apply it to background pixels
  in linear light exactly as the preset shadow is applied, and pass it to the checker
  (the preset darkening is applied **in Python**, not TypeScript: `contactShadow.py` produces it and
  `marketplaceCutoutChild.py` `scaled_shadow` applies `lin = lut[before] * (1 − darkening)` to
  pixels with `cover < 0.5`, lines ~160-170. Do the keep-contact application the same way: add a
  child op, e.g. `{op: "darken", id, width, height, rgbaBase64, alphaF32Base64, darkeningF32Base64}
  -> {rgbaBase64, darkeningF32Base64, measurements}`, in `marketplaceCutoutChild.py` reusing that
  arithmetic (factor it into a helper; do not change `scaled_shadow`'s output), document it in the
  child's header comment, and cover it in the child round-trip test. `contactShadow.py` stays
  untouched) as the shadow
  footprint (`shadowFootprintFromDarkening`, `checker.ts:220`) with a declared kind `contact`.
  The `shadow` rule (`checker.ts:610-614`) currently derives the kind from the preset id; extend
  the judge context with the declared kind so `contact-only` profiles accept it. Report
  `bakedShadowMode` per run.
- *Measurements* (add to the cutout `measurements` dict, `marketplaceCutout.py:319-328`):
  `bakedShadowMode`, `bakedShadowPixels`, `bakedReflectionPixels`, `bakedShadowShare` (removed ÷
  coarse), and `bakedContactPixels`. Bump `MARKETPLACE_CUTOUT_REVISION` (`marketplaceCutout.py:26`)
  to `marketplace-cutout-v2` and `CHILD_REVISION` (`marketplaceCutoutChild.py:27`) to `…-v2`.
  The existing child test pins the old value (`marketplaceCutout_test.py:143`,
  `assertEqual(hello["helpers"]["cutout"], "marketplace-cutout-v1")`); updating that one literal to
  `-v2` is a required revision update, not a weakened test. The revisions flow into
  `report.toolRevisions` through the child's `hello` (`pipeline.ts:230-233`) automatically.

CLI: add `--baked-shadow remove|keep-contact|keep` to `scripts/marketplaceBatch/args.ts` (USAGE at
`args.ts:4-8`, `VALUE_FLAGS` at `args.ts:36`, default `remove`), pass it through `cutoutRequest`
(`pipeline.ts:333`), and record it in `report.run` (optional field; the validator accepts its
absence).

**1b. Checker rule `bakedShadow`** (new TypeScript measurement; suggested new file
`src/lib/marketplace/subjectQuality.ts`, exported from `index.ts`). Measured on the **source grid**
in `processImage` beside `measureSourceSubject` (`pipeline.ts:374`) and carried in
`SourceSubjectEvidence` (`subject.ts:82-101`) as an optional `bakedShadow` field, so old callers
still compile. It is the same physics as 1a, measured independently on the **final matte**:

- applicable only when the source's 2 px border is uniform (share within ΔE2000 3 of its median
  ≥ 0.85 — the white-path definition in `segmentation.ts:60-83`, without the near-white condition);
  otherwise `measured: false` and the rule passes with the limit text "not applicable: backdrop not
  uniform" (shadow on cluttered backdrops is out of scope; say so in the report);
- `shadowShare`: share of matte (`alpha ≥ 0.5`) pixels that are shadow-coloured, connected
  through shadow-coloured matte pixels to a soft stretch of the matte outline, and below the body
  centroid (as in 1a); `reflectionShare`: share below the contact rows that mirror-correlates.
- Rule: warn when `shadowShare + reflectionShare ≥ bakedShadowWarn`, fail when
  `≥ bakedShadowFail`. Calibrate on the **old** mattes (run the TS measurement over the mkt3 report's
  inputs with the v1 cutout, i.e. `--baked-shadow keep`): the five audit positives must warn or fail,
  with `abo_table_813sMMYikUL` failing; the 20 clean passes must pass. Then with the v2 cutout
  (`remove`) the same five should pass because the shadow is gone. Both runs go in the report.
- Report fields: `metrics.source.bakedShadow = { measured, shadowShare, reflectionShare }`; CSV
  column `bakedShadowShare`.

### Fix 2 — junk and wrong-object cut-outs fail

**2a. Corroborated weak outline → fail.** `ov_wristwatch_1d08d10c` sits at edge ratio 1.017; moving
`edgeRatioFail` (`profiles.ts:163-168`) to catch it would be fitting one image. Instead add a rule
`cutoutEvidence` that counts independent cut-out-quality signals from metrics the checker already
has, and **fails at ≥ K signals** (suggested K = 3). Signals: `subjectContrast` below
`edgeRatioWarn` or the colour-overlap pile condition (`checker.ts:671-673`); `specks > 0`;
`components > 1` (after fix 5, fragment-type components only); `sourceFrame` above warn;
`enlargement` above warn; `backdropLeaks > 0`; the prompt-fallback flag from 2b. Do **not** count
`fringe`, `halo`, `size`, `holes` or `drift` (they fire on usable ABO and Openverse products).
Measured on mkt3 (amazon-main), with the signals sc/sp/cm/sf/en/gen:

- ABO: every image has ≤ 2 (most 0 or 1).
- Openverse products with ≥ 3: `ov_wristwatch_1d08d10c` (5), `ov_whisk_d217cbac`, `ov_fur-hat_ecb5b5c6`,
  `ov_tools-on-workbench_cbea7d56` (all three already fail), `ov_tools-on-workbench_32179842` (4),
  `ov_white-plate_bed763f2` (3), `ov_white-porcelain-cup_8c58ab7e` (3). The last three were not in
  the audit sample: **look at their four-panel output before accepting K = 3** and record the
  judgement. If either white item is a usable product, K = 3 is wrong for this signal set; adjust the
  signal set (not K) with a stated reason, or report it as a residual.
- Background-only: 12 of 26 have ≥ 3.
Run LOCO over the 39 categories for K ∈ {2, 3, 4}; report products failed and backgrounds failed
per K.

**2b. Generic fallback noun on a small subject → segmentation uncertain.** The SAM 3.1 prompts are
`--text-prompt` (default `product`), the per-image nouns, then `SAM31_FALLBACK_NOUNS = ['object',
'item']` (`segmentation.ts:240`, order in `samPrompts`, `segmentation.ts:346-353`; loop
`segmentation.ts:412-419`). Add `promptFallback: boolean` to the CLI segmentation record
(`pipeline.ts:362`): true when the chosen candidate came from a fallback noun **and** at least one
non-fallback prompt was tried first. Derive it from `candidate` and the prompt list, so it also
works for a cache hit (`segmentation.ts:393-395` returns `candidate`). Exact definition: parse the
noun from a `sam31-text` candidate label (format `sam31-text "<noun>"#<index>`, built at
`segmentation.ts:415`); `promptFallback` is true iff the label is a `sam31-text` label, the noun is
in `SAM31_FALLBACK_NOUNS`, the noun is **not** among the caller's own prompts
(`[textPrompt, ...extraPrompts]` — so `--text-prompt object` is never a fallback), and `samPrompts`
places at least one caller prompt before it. `sam2-box#…` labels, white/border routes and a missing
`candidate` give `false`. Put this in an exported pure function in `segmentation.ts` so it is
unit-testable. Carry it into
`SourceSubjectEvidence.segmentation` and the report's `segmentation` object (optional field).
Rule (inside `segmentation`, `checker.ts:677-678`, or a new rule — your call): **fail** when
`promptFallback` and `enlargement > enlargementWarn`. On mkt3 that pattern (en + gen) occurs on
`ov_bag-on-table_eda43579` (the target), `ov_bag-on-table_bed1e919`, `ov_shoe-rack_d313cf44`,
`ov_toys-on-table_9ac9dd36` (all already fail; the last is the audit's "desk lamp" wrong object) and
two background-only living rooms; fallback-picked products that are **not** enlarged
(`ov_silver-ring_1180bc95`, `ov_white-mug_7e3beadd`, `ov_mesh_83c6a4e5` — audit: acceptable) are
unaffected. Verify these counts yourself; the `product` default noun is **not** a fallback
(`ov_perfume-bottle_e5d22b33` passes via `product`).

**2c. Pile of the same stuff → fail, only if LOCO supports it.** `ov_white-paper_dfd978cd` has
colour overlap 0.946 on a ring gradient of 12.3. Among the other products with a textured ring
(≥ 2), the highest overlap is about 0.92 (`ov_glass-jar_2e6db9a7`, audit: borderline), and wine
glasses legitimately reach 0.90. Add `colourOverlapFail` to `SubjectRules` only if a LOCO fit (the
maximum product overlap over textured rings, excluding audited junk, per fold) leaves a margin of at
least 0.01 below 0.946 in **every** fold. Otherwise do not add it: report white-paper as a residual
with the margin you measured. Do not set the limit with this image in view and call it calibrated.

### Fix 3 — flat graphics and text-only subjects fail

Add `measureFlatGraphic(rgba, alpha, size)` to `subjectQuality.ts`, measured on the source grid
(reduce to 512 px like `measureSubjectContrast`, `subject.ts:159-211`). Suggested features:

- `paletteShare`: share of eroded-matte pixels within ΔE2000 5 of the two most frequent coarse
  Lab bins' mean colours (a wordmark is one or two inks; a photographed product has shading);
- `interiorFlatness`: share of eroded-matte pixels with L* Sobel gradient below a small value;
- `strokeWidth`: the matte's maximum inscribed radius over the subject's long side (letters are thin
  strokes; most products have a thick body).
Rule `flatGraphic`: **fail** when `paletteShare ≥ p` and `strokeWidth ≤ s` (and, if needed,
`interiorFlatness ≥ f`). It must fail `abo_plumbing_fixture_61w4fs2ESyL` and no other product image,
with LOCO margins reported for each limit. Watch black or monochrome products with specular
shading (`abo_eyewear_618AQkQqZNL`, `abo_headphones_*`, `abo_table_813sMMYikUL`'s dark slats,
`ov_cutlery_8dca20e4`) and thin products (flatware, necklaces, `abo_hardware_handle_71CYpbIimRL`).
The rule applies on every route.

### Fix 4 — holes: compare locally, require a hole-like region

Change the suspected-filled-hole test (`checker.ts:343-365`) so a region counts only when:

- each pixel's source colour is within ΔE2000 6 of the **local** clear backdrop — the nearest
  clear background pixel, as `measureBackdropLeaks` already does (`checker.ts:473-486`), falling back
  to the global estimate beyond `BACKDROP_LOCAL_STEPS` — for at least 80 % of the region;
- it is hole-shaped: area ≥ a share of the bbox well above the current 0.0005 and inscribed width
  ≥ max(4 px, a share of the subject long side) — decoration strokes and specular glints are thin;
- its colour distribution matches the local backdrop's (Bhattacharyya over coarse Lab bins of the
  region vs. the clear-backdrop ring around the subject ≥ a limit) — a real hole shows the backdrop's
  texture, not a single matching shade.
Keep `suspectedFilledHoles` and add the new count as `suspectedFilledHoles.visibleHoles` (or a
renamed internal pass) so the old metric stays comparable; the `holes` rule (`checker.ts:600-604`)
judges the new count, still only when `backdropVisible`.
**Calibration with constructed positives:** for every Openverse product whose final matte has real
open holes (`enclosedBackgroundComponents.count > 0` in the mkt3 report — scissors loops, chair
backs, handles), make a mutated matte with those holes filled (alpha 1 over the hole), re-run the
checker on it, and require the rule to warn; the unmutated matte must not warn. Use LOCO across
these. This gives true positives on real backdrops without hand labels. Report recall on the
constructed positives and the false-warn count on the 57 originals, naming each remaining warn.

### Fix 5 — components: a set of like parts is not a prop

`components` (`checker.ts:371-373`, rule at `checker.ts:608`) warns on any second part above 0.5 %
of the bbox area. Props are already `notChecked`. Count a secondary component only when it is
**unlike** the largest: area < a share of the largest (a fragment), or mean source colour ΔE2000 to
the largest's > a limit. Keep `components` (raw count) and add `componentsUnlike` (judged).
Calibrate on ABO multi-part products (drinking cups, flatware, earrings, light bulbs: audit says
by design) against fragments (`ov_wristwatch_1d08d10c`, `ov_whisk_d217cbac`, wood-texture pieces,
`abo_office_products_61BDs8qhLCL` — look at it and judge). This is the step most likely to look
like bench-tuning: state the round values you chose and why before you look at the pass count.

## File ownership

This lane owns, in its worktree:

| Path | What |
|---|---|
| `src/lib/marketplace/checker.ts`, `subject.ts`, `profiles.ts`, `report.ts`, `resample.ts`, `index.ts` | rules, metrics, profile fields, report fields, plane resampler |
| `src/lib/marketplace/subjectQuality.ts` (new) and `subjectQuality.test.ts` (new) | baked shadow, flat graphic measurements |
| `src/lib/marketplace/*.test.ts`, `testFixtures.ts` | tests and synthetic fixtures |
| `scripts/generalImageWorker/marketplaceCutout.py`, `marketplaceCutoutChild.py`, `marketplaceCutout_test.py` | separation, child option, Python tests |
| `scripts/marketplaceBatch/**` | args, pipeline, segmentation flag, csv, contact sheet, tests |
| `.codex/mkt1b-marketplace-quality-fixes.md` (this file, copied in) and its row in `.codex/README.md` § "MKT — marketplace-ready batch" (`.codex/README.md:761-765`) | the spec record; `docs:check` enforces the index |
| `/Users/josenunez/Projects/Photo Editor Research/marketplace-bench/runs/<UTC stamp>-mkt1b*/` (outside git) | acceptance runs, calibration scripts and their outputs, audit panels |

**Do not touch:** `scripts/generalImageWorker/collateralGate.ts`, `identityGate.ts`,
`defringeSubjectEdges.py`, `contactShadow.py` (other lanes read them), `sam2Runner.ts`,
`sam31Runner.ts`, anything under `src/ui`, `src/lib/automation` (import only), `AGENTS.md`,
`PLAN.md`, `CHANGELOG`/docs other than the `.codex` record (the integration owner updates PLAN and
the changelog), `package.json` (no new script or dependency), the bench's `downloads/`,
`synthetic-gt/`, `tools/` and earlier `runs/*` folders (read only), and `.codex/mkt1-marketplace-ready-batch.md`
(append nothing; this spec is the record). Do not delete any `eslint-disable` comment.

**Sibling lanes running in parallel** (other worktrees, same base): `cx1-codex-cli-roles`
(new `scripts/generalImageWorker/codexCli*.ts`, two lines in `src/lib/automation/generalImage/`, and
files in an external runner directory), `dg2-browser-hard-checks` (new `deliveryGate*` files,
`service.ts`, the general-image task controller/UI host, an ADR, and `.codex/README.md`), and
`mkt2-marketplace-editor-ui` (marketplace editor UI). None of them owns a path in your table, with
two shared points: (1) `.codex/README.md` — dg2 adds a new `## DG — delivery-first hard checks`
section; you add exactly one table row directly under the `mkt1-marketplace-ready-batch.md` row and
change nothing else in that file, so the integration owner resolves the expected adjacent-line
conflict by keeping both; (2) the mkt2 UI lane may import from `src/lib/marketplace` — keep every
existing export of `src/lib/marketplace/index.ts` and every existing exported signature unchanged
(additions only, new parameters optional), so it keeps compiling against your changes.

## Step-by-step plan

Commit after each green step on your branch (message ends with the repo's attribution line if
your harness provides one). Before each commit run the **lane fast tier** below, not bare
`npm run verify:quick`: `verify:quick` chains `typecheck && typecheck:scripts && lint:cached &&
test:fast`, and `typecheck` is already red at `db40beebd` (37 errors, none in marketplace files), so
it exits at the first step and never runs lint or tests. Lane fast tier:

```bash
npx tsc --noEmit 2>&1 | grep -c 'error TS'                           # must stay 37
npx tsc -p tsconfig.scripts.json 2>&1 | grep -c 'error TS'           # must stay 43
npx tsc --noEmit 2>&1 | grep 'error TS' | grep -c -i marketplace     # must be 0
npx tsc -p tsconfig.scripts.json 2>&1 | grep 'error TS' | grep -c -i marketplace  # must be 0
npx eslint src/lib/marketplace scripts/marketplaceBatch              # clean (it is clean at base)
npx vitest run src/lib/marketplace scripts/marketplaceBatch          # all green
python3 -I scripts/generalImageWorker/marketplaceCutout_test.py      # all green
```

1. **Recon (no code).** Read every file in the ownership table that exists. Confirm or falsify the
   line citations and the five hypotheses flagged above (boots' `sourceFrame` from reflection;
   `promptFallback` derivable from cache; components-only ABO list; holes cause; the K-signal
   counts). Record falsified ones as DEVIATION blocks before building.
2. **Calibration harness (outside git).** In `runs/<stamp>-mkt1b-calib/`, write a small `vite-node`
   or Node script (use the bench's `tools/vite.bench.config.mjs` pattern, `@/` → your worktree's
   `src`) that loads the mkt3 `out/report.json`, the inputs, and the mkt3 mask cache, and evaluates
   candidate metrics per image. Dump a per-image table (stem, group, category, every new feature).
   This is where LOCO runs. Keep the scripts; the report cites them.
3. **Fix 4 (holes)** in `checker.ts` + tests. Smallest blast radius; validates the harness.
4. **Fix 5 (components)** in `checker.ts` + tests.
5. **Fix 3 (flat graphic)** in `subjectQuality.ts`, `profiles.ts`, wiring in `pipeline.ts` + tests.
6. **Fix 2b (prompt fallback)** in `segmentation.ts`/`pipeline.ts`/`report.ts`/`checker.ts` + tests;
   then **2a (cutoutEvidence)**; then **2c** only if LOCO allows.
7. **Fix 1a (Python separation)** + `marketplaceCutout_test.py`; then the child option, the CLI flag,
   and keep-contact compositing + batch tests; then **1b (checker rule)** + tests.
8. **Report and CSV fields**, validator, contact-sheet label if useful.
9. **Acceptance run and visual audit** (§ Acceptance). Fix what it finds; re-run once.
10. **Spec record:** copy this file to `.codex/mkt1b-marketplace-quality-fixes.md`, append your
    DEVIATION blocks and a `## Results` section, add the README row, run `npm run docs:check` and
    confirm the only red is the pre-existing `service.ts` section-map failure. **Caveat:**
    `docs:check` throws at that section-map check (`scripts/check-docs.ts:957`,
    `checkSectionMaps`) and exits, so the later checks — the `.codex/README.md` index completeness
    check (`scripts/check-docs-indexes.ts`) and the dangling source-citation ratchet (every
    `<src|scripts|tests|supabase>/<path>.ts:<line>` citation in a `.codex/*.md` must name an existing path) —
    never run on this tree. Check those two by hand:

    ```bash
    grep -c 'mkt1b-marketplace-quality-fixes.md' .codex/README.md        # 1
    grep -oE '\b(src|scripts|tests|supabase)/[A-Za-z0-9_./-]+\.(ts|tsx|mjs|js|sql):[0-9]+' \
      .codex/mkt1b-marketplace-quality-fixes.md | sed 's/:[0-9]*$//' | sort -u | \
      while read -r p; do [ -e "$p" ] || echo "DANGLING $p"; done              # no output
    ```
    Also run `npm run comments:check`: it is red at base with 4 violations, none in an owned file;
    add none (`grep -E 'marketplace' ` on its output must be empty).

## Tests (focused)

TypeScript (`npx vitest run src/lib/marketplace scripts/marketplaceBatch`; 90 tests pass at base):

- holes: a dark-backdrop disk product with an enclosed, filled ring region showing the backdrop's
  texture → `holes` warns; the same product with thin dark decoration strokes and a single dark
  glint matching the backdrop → no warn; a local-vs-global case (backdrop graded left to right, the
  hole matches its local side only) → warns.
- components: two equal discs of one colour → `componentsUnlike` 1, no warn; a disc plus a small
  differently-coloured fragment → warns. The existing test `'counts separate parts as components
  and warns'` (`checker.test.ts:210`) renders two discs of the **same** colour `[40, 40, 40]`
  (radius 30 and 25), which fix 5 by design no longer warns on. Keep its `components === 2`
  assertion, and change its scene (make the second part unlike: a different colour or a fragment
  below the area share) so the `components` warn assertion still holds; add the same-colour pair as
  the new like-parts case. This is a required spec change, not a weakened test; record it in the
  report.
- flat graphic: two-ink glyph bars on white → `flatGraphic` fails; a shaded (radial-gradient) dark
  disk and a thin shaded rod → pass.
- prompt fallback: `promptFallback` true only for a fallback noun after a non-fallback prompt;
  false for `product`; false for a cache hit made from a specific noun; the fail fires only with
  enlargement above warn (boundary at the limit).
- cutoutEvidence: K−1 signals → not fail; K → fail; `fringe`/`halo`/`size` never count.
- bakedShadow (TS): a white-sweep fixture with an object plus a soft-edged neutral shadow attached
  below → shadowShare above warn; a mirrored, faded copy below the baseline → reflectionShare above
  warn; a white box with grey shading inside a sharp outline → below warn; a non-uniform border →
  `measured: false`, rule passes "not applicable".
- profiles: every new `SubjectRules` field required by `parseCustomProfile`, with a range error.
- report: the validator accepts a mkt3-era report without the new fields and a new report with them.
- batch (`scripts/marketplaceBatch/batch.test.ts`): `--baked-shadow` parsing; `keep-contact` with
  `--shadow contact-soft` exits 2; a white-sweep image with a baked shadow is exported without it
  under `remove` and with a contact footprint under `keep-contact`; CSV row count and the new
  columns; byte-determinism still holds (`batch.test.ts:84`).

Python (`python3 -I scripts/generalImageWorker/marketplaceCutout_test.py`; 9 pass at base):

- a dark slatted object over white with a soft slatted neutral cast shadow on the floor → removed
  (IoU with the true object ≥ 0.97, shadow pixels in alpha ≥ 0.5: 0);
- a reflection fixture (object plus mirrored faded copy below the baseline) → reflection removed;
- the existing white-on-white box (`white_on_white`, test a) and a white box with soft grey shading
  inside its outline → nothing of the product removed;
- `keep-contact` returns a darkening field confined to the band under the contact rows;
- `keep` reproduces v1 `alpha` and `foreground` arrays byte for byte on the existing fixtures
  (compare the arrays, not the file's `digest()` helper: `digest` hashes `measurements` too, which
  gain the new `baked*` keys);
- determinism (two runs identical) and the child round trip with `bakedShadow`.

**Mutation receipts** (required for every new guard; restore byte-identically and confirm with
`cmp`): disable the soft-seed test (separation must then eat the white-box shading → test fails);
drop the floor-plane guard; make `holes` use the global backdrop again; count `fringe` as a
cutoutEvidence signal; make `promptFallback` true for `product`; drop the stroke-width condition
from `flatGraphic`; count like components again. Each must be killed by a named test.

Known-red baselines (do not chase; reproduce alone against `db40beebd` before attributing anything
to this lane): the generalImageWorker folder suite has 14 failures, the controller+lib suite 68;
`tsc --noEmit` 37 errors and `tsc -p tsconfig.scripts.json` 43 errors; `npm run docs:check` is red
on the `scripts/generalImageWorker/service.ts` section map. Your change must not add to any of these
counts.

## Acceptance

Commands (from the worktree root):

```bash
# the lane fast tier from § Step-by-step plan (typecheck counts 37 / 43 with 0 marketplace errors,
# eslint clean, vitest + Python green), then:
npm run docs:check 2>&1 | grep -v '^    at ' | tail -4   # only "Section map check failed … service.ts"
# plus the two hand checks and comments:check from plan step 10
```

Do not use `npm run verify:quick` as an acceptance signal: it is red at base (see plan).

Bench run (local SAM only, no paid API; reuse the mkt3 mask cache so SAM is not re-run):

```bash
B="/Users/josenunez/Projects/Photo Editor Research/marketplace-bench"
R="$B/runs/$(date -u +%Y%m%dT%H%M%S)-mkt1b"; mkdir -p "$R/out"
cp -R "$B/runs/20261106T-mkt3-audit/out/masks" "$R/out/masks"     # valid while SEGMENTATION_REVISION is unchanged
caffeinate -i npm run marketplace:batch -- --in "$B/runs/20261106T-mkt3-audit/input" --out "$R/out" \
  --profile amazon-main,shopify --shadow contact-soft --baked-shadow remove --sam sam31 \
  --sam-python /Users/josenunez/Projects/sam-mac-evaluation-20261031/.venv/bin/python \
  --sam-checkpoint /Users/josenunez/Projects/sam-mac-evaluation-20261031/weights/sam2.1_hiera_small.pt \
  --sam-code-root /Users/josenunez/Projects/sam-mac-evaluation-20261031/muggled_sam \
  --sam31-python /Users/josenunez/Projects/sam-mac-evaluation-20261031/.venv/bin/python \
  --sam31-checkpoint /Users/josenunez/Projects/sam-mac-evaluation-20261031/weights/sam3.1_multiplex.pt \
  --sam31-code-root /Users/josenunez/Projects/sam-mac-evaluation-20261031/muggled_sam \
  --prompt-map "$B/runs/20261106T-mkt3-audit/prompt-map.json" --concurrency 3 > "$R/run.log" 2>&1
echo "EXIT=$?" >> "$R/run.log"; tail -3 "$R/run.log"
```

The command is written without a pipe so `$?` is the batch's own exit code in any shell (zsh has no
`PIPESTATUS`). Branch on `EXIT=0`. The last log line before it reads
`marketplace:batch wrote … (132 images, 264 checked: … 0 errors, …)`. Check the mask cache was used:
`grep -c '"method": *"mask-cache"' "$R/out/report.json"` should be 81 (64 sam31-text + 17 sam2-box in
mkt3) and the run should take minutes, not ~30 min; if routes show `sam31-text`/`sam2-box` instead,
SAM re-ran — stop and find out why (prompt list or revision mismatch). A fresh-SAM run takes
about 30 min at concurrency 3; with the cache it should be clearly shorter.

Two extra runs (separate output folders; same SAM flags so SAM-routed images reuse the cache):

```bash
RK="$R-keep"; mkdir -p "$RK/out"; cp -R "$B/runs/20261106T-mkt3-audit/out/masks" "$RK/out/masks"
caffeinate -i npm run marketplace:batch -- --in "$B/runs/20261106T-mkt3-audit/input" --out "$RK/out" \
  --profile amazon-main,shopify --shadow contact-soft --baked-shadow keep <same --sam*/--prompt-map/--concurrency flags as above> \
  > "$RK/run.log" 2>&1; echo "EXIT=$?" >> "$RK/run.log"
# keep-contact on the 49 ABO images only. All 49 take white-fast-path (no SAM), so --sam none is safe;
# downloads/abo-white also holds LICENSE/JSON files, which the batch skips (only .jpg/.jpeg/.png are read).
RC="$R-keepcontact"; mkdir -p "$RC/out"
caffeinate -i npm run marketplace:batch -- --in "$B/downloads/abo-white" --out "$RC/out" \
  --profile amazon-main,shopify --shadow none --baked-shadow keep-contact --sam none --concurrency 3 \
  > "$RC/run.log" 2>&1; echo "EXIT=$?" >> "$RC/run.log"
```

The `keep` run shows the bakedShadow rule flags the old behaviour; in `keep-contact`, confirm every
ABO image still reports `segmentation.method = "white-fast-path"` (if any does not, its route
changed because of `--sam none`; say so). Look at the five baked-shadow images in each run.

Then a **visual audit**: build four-panel views (source | final matte | non-white map | output) for
every passing cell and for every cell whose verdict changed versus mkt3, in the same style as
`runs/20261106T-mkt3-audit/audit/` (look at those panels first). Judge each by eye. Write
`$R/audit.json` with the same keys as the mkt3 `audit.json` (`passAudit`, `changesVsPrevAudit`,
`acceptanceTargets`, `remainingIssues`). No panel builder exists in the bench `tools/`; write one
(Python + Pillow, `python3 -I`) in `$R/` from the run's `out/report.json`, the inputs and
`out/images/<profile>/<stem>.png`; the "final matte" panel needs the alpha, so either have the
script recompute it by calling the cutout child, or add an opt-in `--debug-mattes` CLI flag that
writes `out/mattes/<stem>.png` (alpha8) — if you add the flag, cover it in `batch.test.ts`. **You
must actually look at the PNGs** (open them with your image viewing tool). If you cannot view images
in this environment, build the panels anyway, write `audit.json` with every judgement `"pending
orchestrator review"`, and report criterion 1 as **not verified** — never infer "0 false passes"
from metrics.

Pass criteria:

1. **0 false passes**: no passing cell has a wrong, missing, fragment or garbage product, a logo, or
   a visible baked cast shadow, blotch or chopped reflection.
2. **ABO amazon-main pass ≥ 30 / 49.**
3. **No new false fails among the 25 images that passed at mkt3** (amazon-main and shopify):
   `abo_boot_71MK3xWAArL`, `abo_boot_81R77488-wL`, `abo_chair_81azQGjL4LL`, `abo_chair_81mw5lMgZZL`,
   `abo_charging_adapter_61NVQzPRNsL`, `abo_finering_71Iqn-08JuL`, `abo_finering_71Z91buVr7L`,
   `abo_food_service_supply_71hVsRrvKKL`, `abo_handbag_71FRy1UhHGL`, `abo_handbag_81K8KqT7QiL`,
   `abo_hardware_handle_71CYpbIimRL`, `abo_kitchen_71CxUHc-4iL`, `abo_lamp_718WtA2A3iL`,
   `abo_lamp_81oTHF1PcUL`, `abo_plumbing_fixture_71FRS1SISiL`, `abo_sandal_61kNJ3sbJML`,
   `abo_sandal_71xEPtq1jmL`, `abo_shoes_71njC39VppL`, `abo_shoes_810Eg_knIhL`, `abo_sofa_916RSLGY0GL`,
   `abo_stool_seating_81gm0PRJhdL`, `abo_table_517lLOhb-QL`, `abo_table_813sMMYikUL`,
   `ov_cutlery_8dca20e4`, `ov_perfume-bottle_e5d22b33`.
   For the five baked-shadow images (`abo_table_813sMMYikUL`, `abo_plumbing_fixture_71FRS1SISiL`,
   `abo_handbag_71FRy1UhHGL`, both chairs) a warn or fail is **correct** only if the baked shadow or
   reflection is still visible in the output; if it was removed and the image still does not pass,
   that is a false non-pass to explain. Any other of the 25 moving to `fail` is a regression.
4. Named targets: `ov_wristwatch_1d08d10c`, `ov_bag-on-table_eda43579`,
   `abo_plumbing_fixture_61w4fs2ESyL` fail on amazon-main; `ov_white-paper_dfd978cd` fails or is a
   documented residual with its LOCO margin; `ov_scissors_e5c19681` and `ov_white-mug_78a2e3e7` have
   no `holes` warn; Openverse `holes` warns drop from 28 and every remaining one is named and judged.
5. Background-only: 0 / 26 pass on both profiles; report fail/warn counts versus 12/14 (amazon).
6. Drift failures only on background-only images (mkt3: 6, all on brick wall, grass, sand).
7. Exit 0, 0 errors, report.json validates.

## Stop conditions

Stop and report (return what you have, with the reason) when:

- a fix would require editing product pixels, a generative step, a network call, a paid API, or a
  file outside your ownership;
- the core-verbatim assertion or drift fails on any non-background image after your change;
- a calibrated limit can only separate a named target by fitting it alone (report the margin;
  leave the target as a residual rather than overfit);
- LOCO shows a new fail rule would fail any usable product image;
- the acceptance run errors, or SAM would have to re-run because of a revision bump you did not
  intend;
- three attempts at the same step stay red;
- you cannot view the audit PNGs (finish everything else, then report as in § Acceptance).
Never weaken, skip or delete an existing test to get green. Never push; the integration owner
reviews and lands.

## Report (your final message)

- commits (hashes, one line each) and the worktree path;
- each DEVIATION, one line;
- per fix: the rule, its limits, how each limit was set (round value / LOCO range / fitted with an
  image in view), LOCO tables (products failed, backgrounds failed, per fold range);
- before/after tables by group and profile versus mkt3 (pass/warn/fail), rule distribution on
  amazon-main, and the change list (warn→pass, pass→warn, …);
- the five baked-shadow images: removed pixel share and the visual verdict under `remove`, `keep`
  and `keep-contact`;
- the named targets' verdicts and the Openverse `holes` residuals;
- acceptance criteria 1–7, each met or not with the number;
- test counts (TS, Python), mutation receipts, typecheck/lint/docs counts versus baseline;
- residuals you deliberately did not fix (for example the 14 ABO `fringe` warns, Shopify's fixed
  canvas, and shadows on non-uniform backdrops).
