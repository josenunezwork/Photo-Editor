# Three-Class Edit Feasibility Specification & Split `mark-replace` Bar

This specification defines what automated local and generative photo edits may invent, what they must recover from verifiable evidence, and what they must flag at `$0.00` for a clean original. It is the shared acceptance contract for batch catalogue triage (`scripts/catalogue/`), interactive **Ask** escalation (`src/automationRuntime/generalImage/`), and offline truth-bank scoring (`scripts/engine-eval/rehearseInsertionBlend.ts`).

---

## 1. The 15–30 Minute Skilled-Retoucher Rule

Before assigning an automated pass bar or spending paid provider calls on a task family, apply the **skilled-retoucher test**:

> *Could a skilled commercial retoucher working in GIMP / Photoshop for 15–30 minutes—given only the supplied photo(s) and no private client asset—produce a listing-ready image without misrepresenting the physical SKU?*

The answer separates work into **three** feasibility classes—not two. A binary "plausible vs. impossible" split misclassifies semi-transparent overlays and periodic multi-door hardware (for example the 275-photo red-artwork mailbox cohort, where overlay opacity is `α ∈ [0.658, 0.719]` and `30–50%` of the true underlying reflectance remains in the source bytes).

| Class | Code | Retoucher Time | What May Be Synthesized | What Must Be Evidence-Locked | Routing & Spend Policy |
|---|---|---|---|---|---|
| **Class P** | `plausible-surface` | 5–15 min | Plain painted panels, studio sweep, brushed/textured substrate, grain, lighting/shading continuity, and straight continuous rails/seams witnessed on both sides. | Exterior pixels outside the authorized matte (`0` delta), source alpha (`0` delta), protected neighbours, and newly inserted brand artwork (`subject`). | Local `$0` first; escalate remaining failures to `$0.047` Clean-Plate Sandwich (opt-in `--paid --spend-cap`). Plausible fill is 100% shop-ready. |
| **Class E** | `evidence-recoverable` | 15–30 min | Surrounding panel tone, smooth shading, and substrate grain. | Locks, fasteners, vents, hinges, and sequential door/compartment plates (`1P`–`7P`, `U.S. MAIL`) recovered from (a) semi-transparent ink (`transmittance >= 0.15`, ink-nullspace gradient `SNR_⊥ >= 4.5`), (b) a registered clean sibling (`siblingFill.py`), or (c) a verified identical-hardware periodic lattice (`hardwareInventoryGuard.py`). **Never invent or clone mismatched hardware.** | Step 1 `$0` sibling fill -> Step 2 `$0` local + through-ink hardware recovery (`cohortHardwareRecovery.py`) + `hardwareInventoryGuard.py` -> Step 3 opt-in Clean-Plate Sandwich with hardware lock. |
| **Class H** | `needs-clean-source` | Impossible without client asset | Nothing may be shipped as auto-ready. | N/A — required information is absent from the input(s) (opaque occlusion `transmittance < 0.12` and `SNR_⊥ < 2.5` over unique non-repeating text/serials/faces/unique hardware with zero sibling and no periodic lattice; tiny `<= 320 px` source requiring `>= 3×` detail invention; framing-mismatched reference; or wrong-product listing mismatch). | **Flag at `$0.00` before opening any paid provider reservation.** See §3 for CLI, interactive Ask, and benchmark handling (avoiding the `v2int1c` zero-score trap). |

### Non-Negotiable SKU Identity Invariant

"Plausible retouching" applies **strictly to surfaces, lighting, grain, and continuous linear moulding**—**never to functional product hardware or identifying markings**. Inventing a horizontal pull handle over two flush fasteners (`v2-catalogue-mask-0131`) or cloning `"2P"` onto door `"1P"` (`v2-catalogue-mask-0473`) is a product misrepresentation defect regardless of how clean the crop looks at thumbnail scale.

---

## 2. Named Development Anchor Cases (5 per Class)

Every anchor below is an explicit development-set case cited from committed evaluation receipts (no held-out fixtures are referenced or inspected).

### 2.1 Class P — `plausible-surface`

| Anchor Case | Source / Regime | Physical Structure Under Edit | Why Class P & Expected Outcome |
|---|---|---|---|
| `v2-catalogue-mask-0291` | Mailbox red-artwork cohort (`1000 × 1000` vendor) | Plain painted door panel and continuous vertical rail; no occluded unique lock or plate text. | First strict `1:1` shop-ready pass in the clean-plate pilot (`$0.0475/photo`, `0` exterior writes). Plausible panel + rail continuation is fully shop-ready. |
| `v2-catalogue-mask-0083` | Mailbox diagonal red-artwork cohort (`1000 × 1000` vendor; `scripts/catalogue/proof/catalogueRailCrossingProof.md:32,56`) | Diagonal promotional text crossing a plain panel and straight jamb (`2` witnessed rail crossings, `2,348` px changed). | Remaining faults (red slivers at the jamb/shelf) are ordinary local retouching defects, not hidden-content impossibilities. |
| `T6-badge-55` | Dev benchmark canary (`docs/engine-loop/ledger.md:117`, `6/6` Sol, `5/6` Gemini) | Corner promotional badge over a plain painted locker panel. | Standard plausible surface fill; `0` exterior writes; passes cleanly at `$0`. |
| `E01-blue-corner-logo` | Dev benchmark canary (`docs/engine-loop/ledger.md:124`, `6/6` Sol, `5/6` Gemini) | Corner vendor logo over a uniform painted blue locker face. | Standard plausible surface fill with matched grain and tone; passes cleanly at `$0`. |
| `03-perspective-insertion-mark-replace-0` | Perspective insertion truth bank (`test`, `vendor` 1 MP, `18-aluminum-mailbox-6-doors-standard-system.jpg`) | Gamma-baked old badge (`α = 231/255` body + opaque strokes) over brushed aluminum panel, replaced by projected new artwork. | Uncovered `oldOnly` substrate requires plausible seam/grain/chroma rather than exact 8-bit quantization recovery; new graphic (`subject`) requires accurate colour/shading and `<= 1.5 px` corner placement. |

### 2.2 Class E — `evidence-recoverable`

| Anchor Case | Source / Regime | Physical Evidence Present | Why Class E & Guard Requirement |
|---|---|---|---|
| `v2-catalogue-mask-0615` | Mailbox stacked red-artwork cohort (`scripts/catalogue/proof/siblingFillProof.md`, `catalogueRailCrossingProof.md:55`) | Unmarked catalogue sibling (`siblingFill.py`) registers densely against the photo (`median native ring P90 = 6.31/255`) and supplies true uprights, door numbers, and locks. | Recovers true product hardware to `1:1` shop-readiness at `$0.00` without generative synthesis. |
| `v2-catalogue-mask-0131` | Mailbox stacked red-artwork cohort (`ig-red` pilot) | Semi-transparent overlay (`α ∈ [0.658, 0.719]`) plus matching lower-door periodic lattice witness a **two-fastener pair** above the top door's centre lock. | Rejected when a generative clean plate invented a plausible horizontal pull handle instead of the real fasteners. Hardware must be evidence-locked (`cohortHardwareRecovery.py` + `hardwareInventoryGuard.py`). |
| `v2-catalogue-mask-0756` | Mailbox stacked red-artwork cohort (`catalogueRailCrossingProof.md:55`, `docs/engine-loop/plans/imggen-in-core-flow.md:39`) | Semi-transparent red artwork crossing `3P`/`7P` door number plates and locks; `30–50%` of reflectance remains in the ink-nullspace gradient (`SNR_⊥ >= 4.5`). | Fails whenever opaque donor/clean-plate fill paints over the plates; requires through-ink recovery plus tone harmonisation so real `3P`/`7P` labels survive. |
| `v2-catalogue-mask-0473` | Mailbox stacked red-artwork cohort (`catalogueRailCrossingProof.md:55`, `docs/engine-loop/plans/imggen-in-core-flow.md:39,49`) | Semi-transparent red artwork over door `"1P"` beside clean door `"2P"`. | Local donor inpainting cloned `"2P"` onto `"1P"`, creating a duplicate-label SKU defect. Caught deterministically by `hardwareInventoryGuard.py` (`NCC >= 0.78` duplicate-donor guard). |
| `R04-wood-door-seam-price-tag` | Removal truth bank (`docs/engine-loop/colour-math-removal-proof.json:1476`, `docs/engine-loop/plans/imggen-in-core-flow.md:49-50`) | Price tag crossing a wood door seam and adjacent hardware boundary. | Seam axis and adjacent door hardware are witnessed outside the tag while surrounding wood grain is plausible; seam continuity and hardware geometry must align without erasing or inventing hardware. |

### 2.3 Class H — `needs-clean-source`

| Anchor Case | Source / Regime | Missing / Contradictory Information | Why Class H & Expected Outcome |
|---|---|---|---|
| `H06` | Dev frontier task (`docs/engine-loop/ledger.md:156`, `docs/engine-loop/plans/plan2-repair-rounds.md:14`) | Tiny `320 px` source requesting `>= 3×` enlargement with crisp fine detail. | Required high-frequency detail was never captured in the `320 px` file; exceeds the marketplace enlargement ceiling (`> 2.5×` hold / `> 4.0×` hard fail). Flag at `$0.00` for higher-resolution source. |
| `T9` | Quarantined benchmark fixture (`docs/engine-loop/ledger.md:25,106`, `docs/engine-loop/lessons.md:15`) | Benchmark source and native comparison reference have different camera framing. | Even a pixel-faithful enlargement fails geometric/framing comparison against a differently framed reference. Kept quarantined; never spend paid calls trying to match mismatched framing. |
| `badge-22` | Removal error-budget bank (`docs/engine-loop/error-budget-cases.csv:212`, `1367 × 600`; `docs/engine-loop/plans/plan5-removal-fill.md:14`) | Opaque sticker covering a unique lock/keypad with no clean sibling and no identical periodic copy (`49.70` RGB MAE on main; LaMa collapses gradient energy `25.9 → 9.2`). | Keypad layout and legend under opaque print cannot be recovered from a single isolated view and must not be fabricated. Flag at `$0.00`. |
| `v2-r08-brushed-lock-parts-label` | v2 removal bank (`docs/engine-loop/colour-math-removal-proof.json:1491`, `colour-math-removal-follow-up.json:84`) | Opaque label covering unique printed parts/lock nomenclature on brushed metal with no sibling donor. | Unique printed nomenclature under opaque print is physically unrecoverable; fabricating part text misrepresents the SKU. Flag at `$0.00`. |
| `SKU-017` | Catalogue qualification set (`scripts/catalogue/qualification.md:45`) | Listing title and supplied product photograph depict different items. | No pixel edit can reconcile a wrong photograph with the listing metadata. Hold in triage (`approvedForRelease: false`) and request the matching original photo. |

---

## 3. Routing Policy & Avoiding the `v2int1c` Benchmark Trap

An up-front empty refusal (`0` draft) scored `0.00` on benchmark tasks whose visual rubrics award partial credit for scene preservation (`docs/engine-loop/lessons.md:132`). Class H therefore behaves differently by surface while **never** spending paid provider budget or auto-releasing an unverified SKU:

1. **CLI Batch (`scripts/catalogue/`):** Class H routes directly to `status: 'review'`, `reason: 'needs-clean-source'` (`approvedForRelease: false`) in `batchTriage.ts` at **`$0.00` spend** so the owner receives an exportable "Request clean original" list.
2. **Interactive Ask (`src/automationRuntime/generalImage/`):** Class H blocks automatic paid escalation (`$0.00` spent), delivers the best `$0` local surface fill as an explicit advisory draft stating that exact hidden detail is not in the photo, and leaves Keep or clean-source replacement to the person.
3. **Engine Evaluation (`scripts/engine-eval/`):** Tasks carry an explicit `feasibilityClass: 'plausible-surface' | 'evidence-recoverable' | 'needs-clean-source'` tag so Class H tasks evaluate honest `$0` flagging rather than penalizing it against partial-credit rubrics.

---

## 4. Two-Tier Batch Acceptance Bar

Batch qualification optimizes **auto-release precision (`>= 98%`)** rather than forcing `100%` unattended pass rates. Every tier enforces four zero-tolerance invariants:

1. **Container & Write Scope:** valid 8-bit sRGB output, exact dimensions, `outsideAuthorizedMaxDelta === 0`, `protectedMaxDelta === 0`, `alphaMaxDelta === 0`, and zero person-protection violations.
2. **SKU & Hardware Identity:** zero invented hardware features (`0131`), zero duplicated donor labels (`0473`, `NCC >= 0.78`), and `>= 75%` edge retention on witnessed through-ink hardware (`SNR_⊥ >= 4.5`).
3. **Zero Readable Promotional Ghosts:** zero readable residual vendor text and zero artwork-shaped interior luminance bands (`|r_footprint| < 0.25`).
4. **Honest Class H Hold:** `0%` auto-release on `needs-clean-source` items.

Scale-dependent perceptual tolerances separate marketplace delivery from `1:1` studio inspection:

| Dimension | Tier 1A: Grid Thumbnail (`144–400 px`) | Tier 1B: Marketplace Card (`800–2048 px`, default batch bar) | Tier 2: Strict Native (`12–24 MP` `1:1`) |
|---|---|---|---|
| Patch seam step (deliverable scale) | `P90 <= 5.0` sRGB | `P90 <= 3.5` sRGB (`P95 <= 5.5` sRGB) | `P90 <= 2.0` sRGB (`P95 <= 3.5` sRGB) |
| Uncovered substrate (`oldOnly`) colour/shading | `ΔE00 p90 <= 6.0` vs surround | `ΔE00 p90 <= 4.0` vs surround; `|r_footprint| < 0.25` | `ΔE00 p95 <= 2.5` vs surround |
| Micro-grain ratio (`|grainRatio - 1|`) | Exempt after downsample | `<= 0.35` (relaxed on flat surfaces `expectedRms < 1.0`) | `<= 0.15` at native sensor scale |
| Replacement brand graphic (`subject`) | `ΔE00 p95 <= 3.5` | `ΔE00 p95 <= 2.0`, corner error `<= 1.5 px` | `ΔE00 p95 <= 1.5`, corner error `<= 1.0 px` |
| Enlargement ceiling | `<= 2.0×` | `<= 2.0×` clean (`> 4.0×` hard fail) | `<= 1.25×` |

---

## 5. Split `mark-replace` Truth-Bank Evaluation Specification

### 5.1 Why Pooled `inside` `dE00 p95 <= 2.0` Fails Physically

In the 80-case perspective insertion truth bank (`scripts/engine-eval/insertionBlendTruthBank.py`, bank SHA `adf747ff4d21312cdfae29a4fd6ccaf190bcd9f534aca20d9c08ba7850e50ade`), `mark-replace` bakes an old badge (`α = 231/255`, transmittance `t = 24/255` = `10.625` sRGB levels per 8-bit quantization bin, plus `~20%` completely opaque `α = 255` border and `"LOT NN"` glyph strokes) over real textured photographs, then inserts a replacement graphic whose `subject` partially overlaps `oldMark` (`~40%` of `subject` pixels) while leaving `10–35%` of `inside` as uncovered substrate (`oldOnly = oldMark \ subject`).

Evaluating pooled `inside = oldMark ∪ subject` against `dE00 p95 <= 2.0` violates the 8-bit quantization floor:

- `oracleQuantMid` (given exact `t = 24/255`, exact colour offset `b`, **and exact ground-truth `clean` on 100% of opaque strokes**) passes pooled `inside dE00 p95 <= 2.0` on only **`3/20` (`fit`) / `8/20` (`test`)**.
- `oracleCleanBox5` (exact `clean` blurred only by a `5 × 5` box, `σ ≈ 1.4 px`) passes pooled `inside dE00 p95 <= 2.0` on only **`4/20` (`fit`) / `5/20` (`test`)**.

### 5.2 Orthogonal Sub-Region Decomposition (`rehearseInsertionBlend.ts`)

`scripts/engine-eval/rehearseInsertionBlend.ts` replaces the single pooled `inside dE00 p95 <= 2.0` gate on `mark-replace` with two orthogonal sub-region evaluations (while preserving all existing receipt fields and `160/160` standard bank digests):

1. **`subject` (new replacement graphic) — strict fidelity gate:**
   - `subjectDeltaE00P95 <= 2.0` across all replacement-graphic pixels (`subject > 0`) AND `placementCornerPxError <= 1.5 px`.
   - **Secondary overlap diagnostic (important physical ceiling):** `rehearseInsertionBlend.ts` also reports `subjectUnoccludedDeltaE00P95` (`subject \ oldMark`, where the underlying substrate was observed directly in `source`) and `subjectOverlapDeltaE00P95` (`subject ∩ oldMark`, where `insertionBlendTruthBank.py:278-279` modulates the planted graphic with `shade(clean)` and `0.55 * grain(clean)` from the occluded substrate).
   - **Measured `subject ∩ oldMark` oracle ceiling on `test` (`N = 20`):** Because `subject ∩ oldMark` inherits substrate micro-grain and shading from `afterRemove`, **even `oracleQuantMid` reaches only `13/20` (`test`) / `8/20` (`fit`) on `subjectDeltaE00P95 <= 2.0`**, and `oracleCleanBox5` reaches **`10/20` (`test`) / `7/20` (`fit`)**, whereas `exactClean` passes **`20/20` (`test`)**. On `subject \ oldMark`, `exactClean`, `oracleQuantMid`, and `cx/cf-b11d` all pass **`20/20` (`test`)**. Future algorithm lanes targeting `mark-replace` must read both `subjectDeltaE00P95` (end-to-end replacement accuracy including substrate-shading propagation) and `subjectUnoccludedDeltaE00P95` (pure graphic-rendering fidelity) rather than chasing an unreachable `>= 17/20` floor on occluded micro-grain.

2. **`oldOnly` (`oldMark \ subject`, uncovered textured substrate) — retoucher-plausibility gate:**
   - **Write-scope lock:** `outsideAuthorizedMaxDelta === 0`, `(protectedMaxDelta ?? 0) === 0`, and `alphaMaxDelta === 0`.
   - **Seam continuity:** `boundaryStepP95 <= 6.5` sRGB (also reporting `oldOnlyBoundaryStepP95` across `oldOnly <-> !inside` edges).
   - **Micro-grain match:** `oldOnlyGrainRatioError <= 0.50` on interior `oldOnly` pixels (exempt/`null` on flat substrates where truth high-pass luma RMS `< 1.0` sRGB).
   - **Residual ink chroma:** `oldOnlyResidualInkChromaP95 <= 6.0` CIELAB units, measured as excess along the old-badge chromaticity vector `u_ink = normalize(mean_oldOnly(ab(source) - ab(truth)))` above the 95th percentile of a tight clean surround ring around `oldMark` (falling back to Lab chromaticity error when the old badge is achromatic, `< 3.0` Lab).
   - **MAE relative to `oracleQuantMid`:** `oldOnlyRgbMae <= max(4.5, 3.0 * oldOnlyOracleQuantMidMae + 2.5)` sRGB, where `oldOnlyOracleQuantMidMae` is estimated directly from `(source, truth, oldOnly)` via robust Theil-Sen / OLS regression on interior translucent pixels without hardcoding `t = 24/255`.
