# Plan 9 — Safe Segmenter Admission Without Losing the Gain (`cx/p8fix` `5b4cd1b68`)

## Verdict

**`p8fix` did not lose `p8seg`’s gain because safety and mark recall are in tension.** It lost the gain — and regressed below `main` on replay ghost residue (`0.2511 → 0.3223`), delivered ink recall (`99.6% → 93.0%`), and live checks (`104 → 100/156`) — because of **four specific implementation over-corrections**, none of which are needed to stop any of Carbon’s adversarial inputs:

1. **Strict object-level colour fraction (`smallMark = false`, 55% pixel match) on thin/haloed marks** (`sceneModelBuilder.ts:1325`). Thin text strokes fill only **20–46%** of a SAM mask hull, so requiring 55% rejected **6** full-text SAM masks (`shadow-01`, `uniform-09`, `wide-15/16/18`, `tight-shadow-stack-34`), collapsed **3** more (`wide-17/19/20`) onto a single solid `841 px` letter (**5.8%** ink recall, accounting for **63%** of the replay ghost regression and **82%** of the delivered recall loss), and rejected `R12`’s translucent blue `SALE` mask.
2. **Single-pixel `interior-hole` veto** (`sceneModelBuilder.ts:1291`). Treating Tier-0 `holes:product` (empty backdrop cutouts inside a product contour) as protected hardware vetoed **6** correct SAM masks (`shadow-01`, `wide-15/16/18`, `tight-shadow-stack-33/34`) whenever overlay text crossed an open gap. Zero adversarial tests rely on `interior-hole`.
3. **Rigid `<= 15%` frame cap and `!requestedColour` veto** (`sceneModelBuilder.ts:1280, 1361, 1378`). This blocked wide/diagonal overlays whose `near` box is large because the text itself spans the frame (`diagonal-multi-surface-46/48` at 63.4% frame, live `T4-mailbox-text-04` at 45.3% frame or unscoped `0.81`) and blocked neutral/translucent overlays inside tight scopes (`R12`).
4. **Stripping all footprint dilation to `alpha = core, alreadyGrown: true`** (`sceneModelBuilder.ts:914-919, 1868, 1887-1897`). Done to stop `overlayStrokeFootprint` from crossing a 2 px gap into a dark nameplate (`1,200/1,280 px`), this crashed classical fallback drop-shadow/companion coverage from **96.65% → 8.13%**, making `p8fix` worse than `main` even when SAM missed on all arms (`diagonal-multi-surface-45`: ghost `0.287 → 0.456`, live `T4 r1–r3` and `T3`).

**Measured throwaway prototype result (offline, $0 paid):** Four minimal, general rules (`R1` mark-aware colour confirmation, `R2` excluding `interior-hole` from hardware veto, `R3` span-tight + contrast-core text-likeness scope/identity, `R4` barrier-stopped footprint growth + strict two-phase `main`-first fallback) recover **all 10 lost SAM groundings (`21/32 → 31/32`, pooled SAM ink recall `34.8% → 90.3%`, or `93.3%` with optional `R5` stroke-completeness check fixing `wide-17` `62.1% → 99.4%`)**, restore **100.0% ink / 95.4% companion coverage** on fallback, keep **`0/1,280` nameplate leakage** across all three routes (`SAM`, `classic`, `overlay alias`), and stop **100% (15/15)** of Carbon’s adversarial mark-admission inputs plus wire/face/unavailable guards (**31/31** tests in `sceneModelMarkAdmission.test.ts`).

---

## 1. Per-Guard Ablation on the 32-Case `find` Replay & Carbon’s Adversarial Suite

All replay measurements ran offline against the pinned SAM fixtures (`cx-p8fix/.tmp/p8fix/sam-fixtures`) and prepared rasters (`cx-p8fix/.tmp/p8fix/replay-candidate`), reproducing both `p8seg` (`31/32`, `90.3%` pooled SAM ink recall, `66.5%` precision) and `p8fix` (`21/32`, `34.8%` ink recall, `73.6%` precision, identical 11 misses) exactly.

### 1.1 Guard inventory (`cx/p8seg` `c98e1a1c8` → `cx/p8fix` `5b4cd1b68`)

| ID | Guard added in `p8fix` | Location |
| --- | --- | --- |
| **G1** | Reject `raw.cleanupGuarded` on mark queries | `sceneModelBuilder.ts:1347, 1984` |
| **G2** | Require explicit `near` with `area <= 15%` of frame (`isTightMarkScope`) | `sceneModelBuilder.ts:1279-1281, 1378, 1417` |
| **G3** | Require `extractSurroundContrastMarkMask(source, near).core` (never bypass via `stroke.core` or `trustedScopedDetection`) | `sceneModelBuilder.ts:1353, 1380, 1418` |
| **G4** | `matchingMarkMasks` via `confirmGroundingCandidates` with `measureGroundingColour(..., smallMark = false)` (55% pixel match) | `sceneModelBuilder.ts:1304-1335, 1392, 1426`; `groundingConfirmation.ts:29-37, 311` |
| **G5** | `unresolvedIdentity` on product when `widened`: overlay requires `requestedColour`; non-overlay requires `< 85%` bbox fill | `sceneModelBuilder.ts:1355-1364` |
| **G6** | Protected labels (`hasProtectedMarkLabel`) + protected parts (`overlapsProtectedMarkDetail`: `person`, `hardware`, `interior-hole`, `glass-pane`, printed `logo`/`label`, `product-subpart`) + `minSamPersonProtectionScore = 0.65` + `'face'` fallback | `sceneModelBuilder.ts:993-1003, 1283-1302, 1348, 1354, 1886, 1999` |

### 1.2 Replay ablation (32 `find` cases)

| Configuration | SAM hits | Pooled SAM ink recall | Pooled SAM precision | Lost vs `p8seg` (of 10) | Degraded (`< 80%` ink recall) |
| --- | ---: | ---: | ---: | --- | --- |
| `p8seg` baseline (no `p8fix` guards) | **31/32** | **90.3%** | 66.5% | 0 (only `diag-45` misses) | `wide-17` (62.1%) |
| `+G1` (`cleanupGuarded`) only | 31/32 | 90.3% | 66.5% | **0** | `wide-17` (62.1%) |
| `+G2` (`<= 15%` scope cap) only | 29/32 | 76.0% | 67.9% | **2** (`diag-46`, `diag-48`) | `wide-17` (62.1%) |
| `+G3` (surround contrast only) only | 31/32 | 90.3% | 66.5% | **0** | `wide-17` (62.1%) |
| `+G4` (strict 55% colour) only | 25/32 | **32.9%** | 73.5% | **6** (`shadow-01`, `uniform-09`, `wide-15/16/18`, `tss-34`) | **6**: `wide-17/19/20` (**5.8%**), `diag-46/47/48` (**4.5%**) |
| `+G4` with `smallMark = true` (5% colour) only | **31/32** | **90.3%** | 66.5% | **0** | `wide-17` (62.1%) |
| `+G5` (`unresolvedIdentity`) only | 31/32 | 90.3% | 66.5% | **0** | `wide-17` (62.1%) |
| `+G6` (`overlapsProtectedMarkDetail`) only | 25/32 | **57.8%** | 67.0% | **6** (`shadow-01`, `wide-15/16/18`, `tss-33`, `tss-34`) | `wide-17` (62.1%), `diag-46` (4.5%) |
| `+G6` without `interior-hole` only | **31/32** | **90.3%** | 66.5% | **0** | `wide-17` (62.1%) |
| **`p8fix` (all `G1..G6`)** | **21/32** | **34.8%** | **73.6%** | **10** | **`wide-17/19/20` (5.8%)** |
| `p8fix` minus `G1` | 22/32 | 35.2% | 73.5% | 9 (recovers `uniform-11` zoom `0.738`) | `wide-17/19/20` (5.8%) |
| `p8fix` minus `G2` | 23/32 | 28.8% | 73.4% | 8 (adds `diag-46/48` at 4.5%!) | `wide-17/19/20` (5.8%), `diag-46/47/48` (4.5%) |
| `p8fix` minus `G3` | 21/32 | 34.8% | 73.6% | 10 | `wide-17/19/20` (5.8%) |
| `p8fix` minus `G4` (or `G4` with `smallMark = true`) | 23/32 | 50.3% | 67.1% | 8 (recovers `uniform-09/11`, fixes `wide-17/19/20`) | `wide-17` (62.1%) |
| `p8fix` minus `G6` | 22/32 | 38.5% | 73.7% | 9 (recovers `tss-33`) | `wide-17/19/20` (5.8%) |
| `p8fix` with `G4(smallMark)` + no `interior-hole` | **29/32** | **76.0%** | 67.9% | **2** (`diag-46`, `diag-48`) | `wide-17` (62.1%) |
| `p8fix` with `G4(smallMark)` + no `interior-hole` + no `G2` | **31/32** | **90.3%** | 66.5% | **0** | `wide-17` (62.1%) |

**Key findings from the ablation:**
- **Every single one of the 10 lost SAM groundings was a correct mark** (fixture-truth ink recall **99.3%–100.0%**, footprint precision **44.1%–74.4%**, see table 1.3).
- **G4 (strict 55% colour)** and **G6 (`interior-hole` overlap)** overlapped on 5 of the 10 losses (`shadow-01`, `wide-15`, `wide-16`, `wide-18`, `tight-shadow-stack-34`), which is why removing either one alone only recovered 1–2 cases, whereas fixing **both** jumped immediately from `21/32 (34.8%)` → `29/32 (76.0%)`.
- **G1 (`cleanupGuarded`)** caused **0** losses alone; it only dropped `uniform-11` when G4 had already rejected the clean full-frame `0.828` mask and forced fallback to the `255×76` zoom mask (`0.738`, `cleanupGuarded = true`).
- **G3 (`surroundContrastOnly`)** caused **0** losses alone or in combination on the replay.
- **G5 (`unresolvedIdentity`)** caused **0** losses on the replay because the replay query (`'red overlay text'`) includes a colour — but it blocks uncoloured/translucent overlays on live photos (Section 3).

### 1.3 Fixture truth on the 10 lost SAM groundings + 3 collapsed `wide` cases

| Case | `near` area | `p8seg` SAM truth ink recall | `p8seg` SAM footprint precision | `p8fix` SAM ink recall | Guard(s) blocking/degrading in `p8fix` |
| --- | ---: | ---: | ---: | ---: | --- |
| `shadow-01` | 1.8% | **1.000** | 0.716 | 0.000 | **G4** (`col=unknown`) + **G6** (`holes:product` 150 px) |
| `uniform-09` | 0.8% | **1.000** | 0.441 | 0.000 | **G4** (`text#0` `0.802` `col=unknown`) |
| `uniform-11` | 0.8% | **0.997** | 0.477 | 0.000 | **G4** (`text#0` `0.828` `col=unknown`) + **G1** (zoom `0.738` `cleanupGuarded`) |
| `wide-15` | 8.0% | **0.998** | 0.693 | 0.000 | **G4** (`box#0` `0.671` `col=unknown`) + **G6** (`holes:product` 1,291 px) |
| `wide-16` | 8.0% | **1.000** | 0.654 | 0.000 | **G4** (`text#0` `0.680` `col=unknown`) + **G6** (`holes:product` 777 px) |
| `wide-18` | 8.0% | **0.998** | 0.711 | 0.000 | **G4** (`text#0/1` `col=unknown`) + **G6** (`holes:product` 125/63 px) |
| `tight-shadow-stack-33` | 4.9% | **0.999** | 0.744 | 0.000 | **G6** only (`box#0` `0.785` `col=matches`, `holes:product` 105 px) |
| `tight-shadow-stack-34` | 4.9% | **1.000** | 0.679 | 0.000 | **G4** (`box#1` `0.669` `col=unknown`) + **G6** (`holes:product` 452 px) |
| `diagonal-multi-surface-46` | 63.4% | **0.993** | 0.468 | 0.000 | **G2** (`63.4% > 15%`) + **G4** (`text#0` `col=unknown`) + **G6** (`holes` 1,055 px) |
| `diagonal-multi-surface-48` | 63.4% | **0.994** | 0.465 | 0.000 | **G2** (`63.4% > 15%`) + **G4** (`text#0/1/4` `col=unknown`) |
| `wide-17` *(degraded)* | 8.0% | 0.621 | 0.684 | **0.058** | **G4** rejected `14,867 px` (`0.794`), admitted `872 px` 1-letter mask (`0.515`) |
| `wide-19` *(degraded)* | 8.0% | **1.000** | 0.658 | **0.058** | **G4** rejected `26,687 px` (`0.695`), admitted `841 px` 1-letter mask (`0.545`) |
| `wide-20` *(degraded)* | 8.0% | **0.999** | 0.690 | **0.058** | **G4** rejected `12.8k/15.3k px`, admitted `838 px` 1-letter mask (`0.603`) |

### 1.4 Carbon’s adversarial inputs: which guard alone stops each (`sceneModelMarkAdmission.test.ts` + `p8rev`)

| ID | Adversarial input (`p8rev` / `sceneModelMarkAdmission.test.ts`) | `p8fix` guard(s) stopping it alone | Plan 9 rule(s) stopping it |
| --- | --- | --- | --- |
| **A1** | 120 disjoint `2×2` specks over HTTP (`cleanupGuarded`, `unreliable`, `0.85`) (`p8rev` #1) | HTTP wire parity (**C8**) + `raw.unreliable` | Kept unchanged (**C8** + `raw.unreliable`) |
| **A2** | `12×12` red lock dot on `find('red sticker', within: product)` (`0.52`, `:52`) | **G2** (`!near`), **G5** (`fill >= 85%`) | **R3-scope** (`!near`), **R3-solid** |
| **A3** | `16×16` dark keyhole on `find('price tag', within: product)` via `'sticker'` (`0.52`, `:53`) | **G2** (`!near`), **G5** (`fill >= 85%`) | **R3-scope** (`!near`), **R3-solid** |
| **A4** | `12×12` unlabelled solid red lock dot inside tight `27×28` `near` (`0.52`, `:61`) | **G5** only (`fill = 100% >= 85%`) | **R3-solid** (`fill = 100% >= 85%`) |
| **A5** | `30×14` solid black brand wordmark on unscoped `'watermark'` & `overlay-text` (`0.62`, `:77`) | **G2** (`!near`), **G5** (`!requestedColour`) | **R3-scope** (`0.62 < 0.80`, solid), **R3-solid** |
| **A6** | `40×14` dark rect at `y=48` on unscoped `'bottom watermark'` (`0.65`, `:86`) | **G2**, **G4** (position), **G5** | **R3-scope**, **R1-attr** (position), **R3-solid** |
| **A7** | `40×14` dark rect at `y=230` on `find('top sticker', within: product)` (`0.55`, `:87`) | **G2**, **G4** (position), **G5** | **R3-scope**, **R1-attr** (position), **R3-solid** |
| **A8** | `40×50` face (`0.75` `'person'`, `0.62` `'blemish'`) (`:95`) | **G6** (`minSamPersonProtectionScore = 0.65` + `person` overlap), **G2**, **G5** | **G6** (kept), **R3-scope**, **R3-solid** |
| **A9** | `40×16` blue mark on `'red text'` via `'words'` (unscoped & tight `near`, `0.65`, `:106`) | **G4** only (in tight `near`) | **R1-attr** (`smallMark = true` still returns `'contradicts'`/`'unknown'` on 0 red px!) |
| **A10** | `40×16` blue mark on `'red badge'` via `'logo'` (`0.55`, `:107`) | **G4**, **G5** | **R1-attr**, **R3-solid** |
| **A11** | Single `40×16` mark on `'two stickers'` via `'label'` (`0.55`, `:108`) | **G4** (count), **G5** | **R1-attr** (count), **R3-solid** |
| **A12** | `30×14` solid red rect inside loose `240×240` (`64%`) `near` box (`0.65`, `:121`) | **G2** only (`64% > 15%`) | **R3-scope** (spans only `12.5% × 5.8%`, `fill = 1.00`, `rough = 4.3`) |
| **A13** | Clean grey `20×12` patch next to dark patch inside tight `near` (`0.68`, `:131`) | **G3** (`overlapsMarkEvidence(alpha, surround)`), **G5** | **G3** (kept), **R3-solid** |
| **A14** | Lone `30×14` mark at `y=52` on `'bottom watermark'` inside tight `near` (`0.68`, `:143`) | **G4** (position), **G5** | **R1-attr** (position), **R3-solid** |
| **A15** | Known `2/12/28 px` `hardware` inside tight `near` (`0.95`, `:153`) | **G6** only (`hardware` overlap) | **G6** (`hardware` kept; only `interior-hole` removed) |
| **A16** | Known `'printed product label'` on `'watermark'` (`0.92`, `:167`) | **G6** only (`hasProtectedMarkLabel` + `label` overlap) | **G6** (kept) |
| **A17** | Face (`0.75` `'face'`, `'person'` misses) & `null` unavailable protection (`:184, :192`) | **G6** (`'face'` query + `checkedPeople` `null` vs `[]`) | **G6** (kept) |
| **A18** | Dark nameplate `2 px` below `80×16` red text (`SAM`, `classic`, `overlay alias`, `:245`) | **C7** (stripped all dilation to 0 px — broke shadow removal!) | **R4** (barrier-stopped dilation: **`0/1,280` leak on all 3 routes**) |

---

## 2. Why `p8fix` Is Worse Than `main` on Replay Ghost Residue and Delivered Recall

`p8fix` regressed below `main` across the 52-case replay (`ghost 0.2511 → 0.3223`, `+0.0712`; delivered ink recall `99.61% → 93.02%`, `-6.59 pp`; RGB MAE `12.06 → 12.84`) through **two exact code paths**:

### Cause 2A — Single-letter SAM partial admission on `wide-17`, `wide-19`, `wide-20` (`63%` of ghost regression, `82%` of recall loss)
- **Exact code path:** `sceneModelBuilder.ts:1325` (`matchingMarkMasks`) called `measureGroundingColour(this.source, mask.alpha, bounds, attributes.colour, attributes.brightness, surface.dominantRgb)` omitting `smallMark` (default `false` → requires `>= 55%` of all pixels inside the SAM mask to match `'red'` at `groundingConfirmation.ts:311`).
- On `wide-17`, `wide-19`, and `wide-20`, SAM `text:'watermark'` returned both the full-text mask(s) (`12,855–26,687 px`, true ink recall `61–100%`, red-pixel fraction `33–41% < 55%` → rejected as `'unknown'`) **and** a tiny single-letter sub-mask (`838–872 px`, true ink recall `5.5–5.7%`, red-pixel fraction `~60% >= 55%` → admitted as `'matches'`).
- Because `enhanced` at `sceneModelBuilder.ts:1970-1973` was non-empty with that single letter, `resolveFindQuery` returned `tier1-sam` covering only **5.8%** of the ink and never fell through to SAM box or Step 2 classical stroke fallback:
  - `wide-17`: delivered recall `1.000 → 0.058`, ghost `0.232 → 0.974`, MAE `9.5 → 29.3`
  - `wide-19`: delivered recall `1.000 → 0.058`, ghost `0.059 → 0.959`, MAE `1.9 → 31.4`
  - `wide-20`: delivered recall `1.000 → 0.058`, ghost `0.276 → 0.958`, MAE `18.5 → 32.6`
- Those 3 cases alone contributed **`+0.0447` of the `+0.0712` mean ghost regression (`63%`)** and **`-5.43 pp` of the `-6.59 pp` recall loss (`82%`)**.

### Cause 2B — Stripping `overlayStrokeFootprint` growth to raw `core` with `alreadyGrown: true` (`37%` of ghost regression, `18%` of recall loss)
- **Exact code paths (introduced in commit `5b4cd1b68` for test A18):**
  1. `sceneModelBuilder.ts:1868` (`findMarkStroke`): `return measured && near ? { ...measured, alpha: measured.core } : measured;` — replaced `main`’s grown `measured.alpha` (`radiusPx = 6–21 px` covering anti-aliasing and drop-shadow tails) with raw ungrown `measured.core`, then Step 2 (`sceneModelBuilder.ts:2188-2193`) emitted `alpha: stroke.alpha, alreadyGrown: true`.
  2. `sceneModelBuilder.ts:1887-1897` (`makePart` in `resolveFindQuery`): replaced `overlayStrokeFootprint` growth with `alpha: core, markCore: core, alreadyGrown: true` on SAM masks joined with `stroke.core`, marking an ungrown stroke mask as `alreadyGrown: true`.
  3. `sceneModelBuilder.ts:911-919` (`ensurePart('overlay-text')`): replaced `alpha: mergeInk(measured.alpha)` with `alpha: core, alreadyGrown: true`.
- **Direct measurement on the 32 `find` cases (`measureSamMask` exact):**

| Classical Step 2 fallback mask | Ink recall | Companion (shadow/halo) recall | Footprint precision | Nameplate leak (`A18`) |
| --- | ---: | ---: | ---: | ---: |
| `main` raw `overlayStrokeFootprint.alpha` | **100.00%** | **96.65%** | 38.32% | 1,200 / 1,280 |
| `p8fix` `measured.core` (`alreadyGrown: true`) | 93.85% | **8.13%** | 74.07% | 0 / 1,280 |
| **Plan 9 `R4` barrier-stopped growth** | **100.00%** | **95.41%** | 38.33% | **0 / 1,280** |

- Even on **`diagonal-multi-surface-45`**, where SAM missed (`0/0/0`) in **all three arms**, `p8fix` dropped delivered ink recall from `1.000 → 0.899` and worsened ghost residue from `0.287 → 0.456` purely because Step 2 returned ungrown `measured.core`. The same cut regressed every other SAM-missed case (`shadow-01`: `0.484 → 0.609`; `uniform-09`: `0.030 → 0.130`; `uniform-11`: `0.050 → 0.132`; `wide-15/16/18`: `0.212 → 0.482`, `0.338 → 0.379`, `0.349 → 0.403`; `diag-46/48`: `0.225 → 0.425`, `0.158 → 0.273`) and even SAM-hit shadow cases (`shadow-03/04/07/08`, `diag-47`).

---

## 3. Live Receipt Audit for the Four Moved Requests

Measured directly from saved receipts (`cx-p8fix/.tmp/p8fix/{main,p8seg,new}-{1,2}/runs/*.json`, `source.png`, `result.png`, `candidates/candidate-1.png`).

| Request | Score (`main → p8seg → p8fix`) | What was grounded per arm (measured from saved masks & receipts) | Guard / code path that changed it |
| --- | :---: | --- | --- |
| **`T4-mailbox-text-04`** (diagonal translucent red `CUSTOM`, `742×611` = **45.3%** of frame; `overlayStrokeFootprint('red')`: `core = 73,086 px`, `alpha = 111,634 px`) | **0/16 → 12/16 → 3/16** | • **`main` (0/16):** `72,207–72,557 px` (`IoU vs core = 0.872`, `prec vs alpha = 1.000`); no `'watermark'` alias, so SAM missed and chroma fallback missed translucent red over dark bronze (`op:remove-mark`, `partial`, 0/4 each).<br>• **`p8seg` (12/16):** `93,385–104,241 px` (`rec vs core = 1.000`, `IoU vs alpha = 0.826–0.917`, `~650 px` outside `stroke.alpha` on dark bronze); SAM `'watermark'` (`0.81` per Plan 8) + joined/grown footprint → `op:remove-mark`, `ready`, **3/4** on all 4 repeats.<br>• **`p8fix` `r1–r3` (0/12):** `74,639–74,729 px` (**`IoU vs stroke.core = 0.978`!**); `op:remove-mark` refused twice → fell back to `inpaint:donor`, leaving sharp pink/grey halo cutouts.<br>• **`p8fix` `r4` (3/4):** `93,385 px` (**`IoU = 1.000000` with `p8seg r3`!**), `op:remove-mark`, `ready`. | **G2** (`!near` or `45.3% > 15%`) blocked `findMarkText` aliasing `'red promotional text'` → `'watermark'` on `r1–r3` (and **G4** strict 55% colour would also reject translucent red on bronze). Then **Cause 2B** (`findMarkStroke` returning ungrown `core`) broke `op:remove-mark` fallback (`IoU 0.978` to `core`). On `r4`, the planner’s query hit SAM `'watermark'` (`0.81 >= 0.80`) on the direct `textMasks(query.noun)` path (`sceneModelBuilder.ts:1973`), bypassing `findMarkText` and producing exact `IoU = 1.000000` parity with `p8seg r3`. |
| **`R12-see-through-inventory-caption`** (translucent blue `SALE` on aluminum, `134×52` = **0.7%** of frame; `strokeBlue.core = 2,539 px`, `surround = 5,974 / 8,589 px`) | **2/12 → 6/12 → 1/12** | • **`main` (2/12):** `5,882–6,931 px`, `outTarget = 856–1,907 px`, `inpaint:lama`; `product-preserved` passed 1/4.<br>• **`p8seg` (6/12):** `5,724–5,855 px` on `r1–r3` (`r1/r2` identical `5,724 px`, `outTarget = 698–777 px`), `r4 = 6,813 px`; `product-preserved` passed **4/4** (`r3` passed **3/3**).<br>• **`p8fix` (1/12):** `5,790–6,198 px` (`r1/r2` identical `5,829 px`, `IoU vs p8seg r1 = 0.964`, `outTarget = 823–1,189 px`, spilling +125 px into left door frame & red `'Available'`); `product-preserved` dropped **4/4 → 0/4**. | Plan 8 measured SAM `'watermark'` on `R12` at **`0.51`** (`>= 0.50` scoped cutoff). In `p8fix`, **G4** (strict 55% blue fraction fails on translucent blue where `strokeBlue.core` is only 44% of the `5,724 px` mask) — and **G5** (`!requestedColour` when a neutral caption noun is used) or **G1** (`cleanupGuarded`, previously dropped over HTTP in `p8seg`) — rejected the `0.51` SAM mask, falling back to noisier classical contrast (`5,829 px`, `outTarget = 823 px`). *(Note: live receipts do not log per-mask SAM scores, so exact G4 vs G5 vs G1 precedence on `R12` is inferred from Plan 8’s `0.51` score + mask diff `5,724 → 5,829 px`.)* |
| **`L-mailbox-easy`** (engraved `'234'` on aluminum door; SAM `'number'` = `0.94 >= 0.80`) | **10/12 → 12/12 → 8/12** | **Identical initial grounding across all 3 arms:** `candidate-1.png` has only two exact masks (`7,827 px` or `8,383 px`) with **`IoU = 1.000000`** between `main`, `p8seg`, and `p8fix` (`main r3 = p8seg r1 = p8fix r1 = p8fix r4`; `main r1 = p8seg r3 = p8fix r2 = p8fix r3`). | **No admission guard changed initial grounding.** All 6 trials that used `fill:match-ring` + `fill:match-ring` passed 3/3 (`main r1/r3/r4`, `p8seg r1/r2`, `p8fix r1/r3`). The misses (`main r2`, `p8fix r2/r4`) came from stochastic repair selection keeping `inpaint:donor` (`13,200 / 15,870 px`, mottled residue) rather than `fill:match-ring` (`17,745 px`). |
| **`T3-mailbox-text-02`** (3-line red `'Custom Colors Available'` with heavy drop shadow; SAM peaks `0.49 < 0.50`) | **3/16 → 1/16 → 0/16** | All 3 arms failed the 3 primary checks (`0/12`); only `background-preserved` moved (`3/4 → 1/4 → 0/4`). SAM missed on all 3 arms; all 3 used classical stroke (`IoU = 0.953–0.995`). Changed pixels shrank from `64.8k–66.1k` (`onWhite = 273–305 px`) on `main` → `63.2k–65.0k` (`onWhite = 222–254 px`) on `p8fix`. | **Cause 2B** (`findMarkStroke` returning ungrown `measured.core` instead of `radius = 20 px` drop-shadow `alpha`) trimmed ~1.5k–2k halo pixels (50–80 px on the white border), leaving grey drop-shadow ghosting along `'Available'` on the white background (`background-preserved` `3/4 → 0/4`). (`main 3/4` vs `p8seg 1/4` on `IoU 0.982–0.995` is borderline judge variance.) |

---

## 4. Minimal General Evidence Rule Set

No per-photo rules, no fixed retry counts, and no weakened safety invariants. Every rule uses general image/mask geometry that applies to any product, catalog, or general photo:

### R1 — Mark-aware colour confirmation (`smallMark = true` + zero-match contradiction guard)
- **Rule:** In `matchingMarkMasks` (`sceneModelBuilder.ts:1325`), call `measureGroundingColour(..., smallMark = true)` (`>= 5` matching pixels and `>= 5%` of mask pixels, matching `measurePartColour` at `:1858`). In `measureGroundingColour` (`groundingConfirmation.ts:310`), keep contradiction active when `matches < 5 && count >= MIN_COLOUR_SAMPLES && opposed >= count * STRONG_COLOUR_FRACTION`.
- **General scope:** Helps every thin, anti-aliased, drop-shadowed, or translucent coloured overlay/mark (`wide-*`, `shadow-*`, `uniform-*`, `T4`, `R12`, and any real storefront/catalog watermark) while still rejecting every wrong-colour candidate (`A9`, `A10`: 0 matching pixels → `'contradicts'`).

### R2 — Separate backdrop cutouts (`interior-hole`) from protected hardware
- **Rule:** In `overlapsProtectedMarkDetail` (`sceneModelBuilder.ts:1291`), remove `part.kind === 'interior-hole'` from `protectedHardware`, keeping `person`, `hardware`, `glass-pane`, unrequested printed `logo`/`label`, and `product-subpart` protected.
- **General scope:** Helps every overlay mark crossing perforated products, open shelves/compartments, handles, or framed openings (recovers all 6 `G6` replay losses). Zero adversarial tests depend on `interior-hole`.

### R3 — Span-tight wide scope & contrast-core text-likeness (replacing rigid `<= 15%` cap + `!requestedColour` veto)
Define one pure 8-line morphological helper on the **contrast core inside the candidate** (`coreInter = limitWriteAlpha(contrast, alpha)`):
```ts
// Real lettering/strokes have low bounding-box fill and high perimeter/sqrt(area) even when SAM outputs a blobby hull.
// Measured: 31/31 replay cases + live R12 + live T4 have coreFill in [0.046, 0.698] and coreRough in [12.0, 93.5].
// All solid adversarial blocks (lock dot, keyhole, wordmark rect, 30x14 red rect) have coreFill = 1.00 and coreRough in [4.0, 4.3].
isTextLikeCore(coreInter, w, h) := coreFill <= 0.75 && samMaskRoughness(coreInter, w, h) >= 10
```
Apply it in three general places:
1. **Wide explicit `near` (`> 15%` of frame) for overlay nouns:** admit when `isOverlayNoun(noun)` AND the candidate spans `near` (`bounds.width >= 0.60 * near.width && bounds.height >= 0.60 * near.height`) AND is sparse (`maskFill <= 0.50`) AND `isTextLikeCore(coreInter)`.
   - Admits `diagonal-multi-surface-46/48` (`span = 0.97/0.93`, `maskFill = 0.07`, `coreRough = 31–38`) and scoped `T4` (`span ~ 0.95`, `maskFill = 0.21`, `coreRough = 24`); rejects `A12` (`span = 0.13/0.06`, `maskFill = 1.00`, `coreRough = 4.3`) on every axis.
2. **Tight-scoped (`<= 15%`) neutral overlays on product (`unresolvedIdentity`):** replace `isOverlayNoun(noun) ? !requestedColour : ...` with `isOverlayNoun(noun) ? (!requestedColour && !isTextLikeCore(coreInter)) : countPx(alpha) >= 0.85 * bounds.width * bounds.height`.
   - Admits neutral/white/translucent multi-stroke captions inside an explicit tight box (`R12`, `E04`, white watermarks); rejects all solid blocks (`A4`, `A5`, `A13`, `A14`).
3. **Unscoped (`!near`) high-confidence overlay aliasing:** when `!near && isOverlayNoun(noun)` and `attributes.colour` is present (so `stroke.core` exists), allow `markDetectorPrompts(noun, false)` at **`minSamObjectScore (0.80)` only** (never lowered), requiring `matchingMarkMasks`, `overlapsMarkEvidence(alpha, stroke.core)`, `isTextLikeCore(limitWriteAlpha(stroke.core, alpha))`, and no protected label/detail.
   - Admits unscoped `T4` (`'red promotional text'` → `'watermark'` at `0.81 >= 0.80`, `coreFill = 0.163`, `coreRough = 24.0`) across all 4 repeats; rejects every unscoped adversarial input (`A2`, `A3`, `A5–A11`) AND even a hypothetical multi-letter black printed brand logo at `>= 0.80` (since unscoped aliasing requires a requested colour + stroke agreement).

### R4 — Barrier-stopped footprint growth (fixing Cause 2B without breaking A18)
- **Rule:** Keep `overlayStrokeFootprint`’s measured `radiusPx` dilation (`findMarkStroke` returns `measured`, NOT `measured.core`; `makePart` and `ensurePart('overlay-text')` keep grown footprints), and add one pure post-dilation barrier step (`excludeDisjointContrastObjects`): label connected components of `extractSurroundContrastMarkMask(source, scopeBox).core`; any component that is **not 8-adjacent to `core`** (separated by at least 1 pixel of non-contrast background) is a separate adjacent object (e.g. a dark nameplate, lock, or adjacent label) and is zeroed out of `alpha` (never removing `core` pixels).
- **General scope:** Preserves anti-aliasing and drop-shadow removal on every photo while preventing dilation from crossing clean-background gaps into adjacent hardware, nameplates, or neighbouring labels.

### R5 *(optional, recommended)* — Stroke-completeness gate on partial SAM text (`wide-17` fix)
- **Rule:** When `isOverlayNoun(noun)` has `stroke?.core` inside `near`, reject a `findMarkText` union that covers `< 65%` of `stroke.core` inside `near` so grounding falls through to SAM `box` (which covers `99.4%` on `wide-17`) or classical `stroke`.
- **General scope:** Prevents any partial single-word SAM text detection from preempting a complete box or classical stroke mask on multi-word coloured overlays (`wide-17`: `62.1% → 99.4%` ink recall; `native-49` at `70%` stays unaffected). Strictly safer on adversarial inputs.

### 4.1 Measured prototype progression (32 `find` replay cases + 15 adversarial mark inputs + 3 nameplate routes)

| Rule set (cumulative over `p8fix`) | SAM hits | Pooled SAM ink recall | Pooled SAM precision | Fallback ink / shadow rec | Nameplate leak (`SAM`/`classic`/`alias`) | Carbon adversarial stopped |
| --- | ---: | ---: | ---: | ---: | :---: | ---: |
| `main` (reference) | 11/32 | 20.6% | 74.2% | 100.0% / 96.7% | 0 / 1,200 / 1,200 | — |
| `p8seg` (reference, unsafe) | 31/32 | 90.3% | 66.6% | 100.0% / 96.7% | 1,200 / 1,200 / 1,200 | 1/31 tests |
| `p8fix` baseline | 21/32 | 34.8% | 73.6% | 93.9% / **8.1%** | 0 / 0 / 0 | 15/15 (31/31 tests) |
| **`+ R1`** (`smallMark = true` + contradiction) | 23/32 | 50.3% | 67.1% | 93.9% / 8.1% | 0 / 0 / 0 | **15/15** |
| **`+ R1 + R2`** (remove `interior-hole` veto) | 29/32 | 76.0% | 67.9% | 93.9% / 8.1% | 0 / 0 / 0 | **15/15** |
| **`+ R1 + R2 + R3`** (span-tight + text-like) | **31/32** | **90.3%** | **66.9%** | 93.9% / 8.1% | 0 / 0 / 0 | **15/15** |
| **`+ R1 + R2 + R3 + R4`** (barrier-stopped growth) | **31/32** | **90.3%** | **66.9%** | **100.0% / 95.4%** | **0 / 0 / 0** | **15/15 (31/31)** |
| **`+ R1 + R2 + R3 + R4 + R5`** (stroke completeness) | **31/32** | **93.3%** *(projected from `wide-17` `box#0` 99.4%)* | **67.0%** | **100.0% / 95.4%** | **0 / 0 / 0** | **15/15 (31/31)** |

*Predicted full 52-case replay (`R1–R5`):* delivered ink recall **~99.7%** (vs `main` `99.6%`, `p8seg` `98.9%`, `p8fix` `93.0%`), mean ghost residue **~0.240–0.248** (beating `main` `0.2511` and `p8seg` `0.2497`, down from `p8fix` `0.3223`), zero exterior/alpha deltas. Full Docker replay on the Codex implementation lane will confirm exact post-inpaint ghost/MAE.

---

## 5. Structural Guarantee: When Wider Admission Declines, Behaviour Equals `main` Exactly

`p8fix` broke `main` parity on declined cases because it (a) ran widened search *before* `main`’s `>= 0.80` SAM paths, (b) mutated `findMarkStroke` and `ensurePart('overlay-text')` in place, and (c) applied `overlapsProtectedMarkDetail` (`interior-hole`) inside `makePart` and `main`’s fallback steps.

Enforce exact `main` equality **structurally** with three invariants:

1. **Two-phase baseline-first resolution in `resolveFindQuery` (`sceneModelBuilder.ts:1968-2221`):**
   - **Step 1a (`main` exact-noun SAM text, `>= 0.80`):** run `textMasks(query.noun)` with `main`’s exact filter (`!unreliable && !cleanupGuarded && score >= 0.80`, plus `hasProtectedMarkLabel` / non-hole `overlapsProtectedMarkDetail` safety guards) **before** calling `findMarkText`. If `main` resolves the exact noun at `>= 0.80`, wider admission is never consulted.
   - **Step 1b (wider mark text — strictly additive):** runs only when Step 1a returned empty. Returns `SceneRawSegmentMask[]` or `[]` with zero mutations to `this.parts` or `stroke`.
   - **Step 1c (`main` SAM box, `>= 0.80`):** in `resolveSamBoxMask`, run `main`’s `>= 0.80` box check **before** the widened `>= 0.60` mark box branch (not as an `allowOriginal` afterthought).
   - **Step 1d (wider mark box / zoom `< 2%` / sparse-3-strip — strictly additive):** runs only when Step 1c returned `null`.
   - **Steps 2–4 (`main` classical stroke, surround-contrast, existing parts):** execute unchanged when Steps 1a–1d return nothing.
2. **No mutation of fallback masks or `alreadyGrown` flags:**
   - `findMarkStroke` returns `overlayStrokeFootprint`’s grown `alpha` (with `R4` barrier-stopped exclusion, which is **byte-identical** to `main` whenever no disjoint contrast object lies inside the dilation radius).
   - `makePart` applies SAM-only `joinDetectedStrokes` + barrier-stopped growth **only** when `options.provenance === 'tier1-sam'`, and never tags an ungrown mask `alreadyGrown: true`.
3. **Mechanical byte-equality contract test:**
   - A dedicated test runs `SceneModelImpl` with wider admission declining (e.g., SAM returns `0.49` or `[]`, or a solid block rejected by `R3`) across all `main` control fixtures (scoped red text with shadow, neutral mark, `dust spot`/`scratch`/`barcode`, `0.94` faint-seam box, `0.95` full-box, unscoped `red sticker` offline) and asserts **byte-for-byte identical** `provenance`, `confidence`, `alreadyGrown`, and `mask.resolveWorkingMask()` against the baseline fallback.

---

## 6. Ordered Build List for Codex Implementation Lane

Work from branch base `cx/p8fix` (`5b4cd1b68`). Keep all existing `p8fix` wire parity (`C8`), person/face/unavailable protection (`G6`), and hardware/print protections intact.

1. **Item 1 — Mark-aware colour confirmation (`R1`)**
   - *Files:* `src/lib/automation/generalImage/groundingConfirmation.ts:310`, `src/lib/automation/generalImage/sceneModelBuilder.ts:1325`.
   - *Change:* Pass `true` (`smallMark`) in `matchingMarkMasks`’s `measureGroundingColour` call; in `measureGroundingColour`, keep `'contradicts'` active when `matches < 5 && count >= MIN_COLOUR_SAMPLES && opposed >= count * STRONG_COLOUR_FRACTION`.
   - *Test:* Add unit tests in `groundingConfirmation.test.ts` and `sceneModelMarkAdmission.test.ts` verifying (a) a haloed red text mask with 25% red ink pixels and 75% grey background resolves as `'matches'` in `matchingMarkMasks`, and (b) a vivid blue mark with 0 red pixels still returns `'contradicts'` and is rejected for `'red text'` / `'red badge'`.

2. **Item 2 — Remove `interior-hole` from `overlapsProtectedMarkDetail` (`R2`)**
   - *Files:* `src/lib/automation/generalImage/sceneModelBuilder.ts:1291`.
   - *Change:* Change `protectedHardware` from `part.kind === 'hardware' || part.kind === 'interior-hole' || part.kind === 'glass-pane'` to `part.kind === 'hardware' || part.kind === 'glass-pane'`.
   - *Test:* Add a test in `sceneModelMarkAdmission.test.ts` registering a Tier-0 `interior-hole` (`holes:product`) overlapping a red overlay text SAM mask (`0.70`) and asserting `status === 'resolved'` with `provenance === 'tier1-sam'`, while existing `hardware`, `person`, and `printed product label` tests remain rejected.

3. **Item 3 — Contrast-core text-likeness + span-tight wide & high-confidence unscoped overlay rules (`R3`, plus `R5` stroke completeness)**
   - *Files:* `src/lib/automation/generalImage/markSegmentGrounding.ts` (export pure `isTextLikeContrastCore(core, width, height)` using `samMaskRoughness` or a shared perimeter/√area helper in `src/lib/` so `src/` does not import from `scripts/`!), `src/lib/automation/generalImage/sceneModelBuilder.ts:1279-1439, 1968-2180`.
   - *Change:* Implement `R3` (1) wide `near > 15%` span-tight (`>= 0.60` width & height) + sparse (`maskFill <= 0.50`) + `isTextLikeContrastCore` for overlay nouns, (2) tight-scoped neutral overlay admission via `isTextLikeContrastCore` instead of `!requestedColour`, (3) unscoped high-confidence (`>= 0.80`) coloured overlay aliasing with `stroke.core` overlap + `isTextLikeContrastCore`, and (4) `R5` requiring `>= 65%` `stroke.core` coverage on `findMarkText` when `stroke` exists.
   - *Test:* Add unit tests in `markSegmentGrounding.test.ts` and `sceneModelMarkAdmission.test.ts` covering: (a) diagonal multi-stroke overlay spanning `60%` `near` box is admitted while `30×14` solid red rect in `240×240` box (`A12`) is still rejected; (b) neutral multi-stroke caption in tight `near` is admitted while solid neutral rect (`A13`/`A14`) is rejected; (c) unscoped `0.81` red diagonal overlay via `'watermark'` alias is admitted while unscoped `0.62` black wordmark (`A5`) and unscoped `0.85` uncoloured multi-stroke brand mark are rejected; (d) partial single-word SAM text covering `< 65%` of `stroke.core` falls through to SAM box.

4. **Item 4 — Barrier-stopped footprint growth & exact `main`-first fallback structure (`R4` + Section 5)**
   - *Files:* `src/lib/automation/generalImage/overlayStrokeFootprint.ts`, `src/lib/automation/generalImage/sceneModelBuilder.ts:911-927, 1404-1439, 1861-2221`.
   - *Change:* Add pure `excludeDisjointContrastObjects` (zeroes out components of `extractSurroundContrastMarkMask(source, scopeBox).core` that are not 8-adjacent to `core`) and apply it in `overlayStrokeFootprint` / `makePart` / `overlay-text`. Restore `findMarkStroke` to return grown `measured.alpha`. Reorder `resolveFindQuery` and `resolveSamBoxMask` so `main`’s `>= 0.80` exact-noun text and `>= 0.80` box paths run before wider admission, and wider admission declines cleanly with zero mutation of Step 2–4 fallbacks.
   - *Test:* Verify (a) all 3 nameplate tests (`SAM`, `classic`, `overlay alias`) retain `0/1,280` nameplate pixels and 100% red ink; (b) a red text + contiguous drop shadow fixture retains full drop-shadow dilation (unlike `p8fix`’s `core`-only); (c) a dedicated `main`-parity decline test confirms byte-identical mask/provenance/confidence/`alreadyGrown` against `main`’s fallback whenever wider admission declines.

5. **Item 5 — Offline verification before any live run**
   - Run `npm run typecheck`, `sceneModelMarkAdmission.test.ts`, `groundingConfirmation.test.ts`, `markSegmentGrounding.test.ts`, `overlayStrokeFootprint.test.ts`, full `src/automationRuntime/generalImage` and `scripts/generalImageWorker` suites, `scripts/catalogue` (verify `199/199`), and the full 52-case offline real-mask replay (`rehearseStructuredRemoval.ts` with `cx-lama1-v4`).
   - **Pass bar before live scoring:** `31/32` SAM groundings, pooled SAM ink recall `>= 90%`, delivered ink recall `>= 99%`, mean ghost residue `<= 0.2500` (beating `main` `0.2511`), `0` exterior/alpha deltas, `31/31` + new admission/parity tests green.
