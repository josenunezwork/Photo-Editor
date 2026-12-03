BLOCKED backdrop silhouette attachment regresses a qualified saved Look and restores an obvious white contact strip.

## Pre-mortem

Recorded in the conversation before code changes or runs. The assigned worktree was clean on `cx/cornerplate`, baseline `c92001e3ad5cae629fa44158d745f974e37e2741`.

1. Unrelated outputs change: caught by saved-input identity comparisons, strict backdrop-complement matching and the full required runtime/worker tests.
2. Offline replay misses the changed route: caught by loading saved A03/A01/P01 programs and source pixels through `adaptResolveMatteForRunner`, with path counters.
3. A guard disables ordinary edits: caught by eligible/ineligible AST cases and unchanged controls.
4. Product or artwork damage: caught by ring artwork, touching hardware, cropped native ROIs, fractional scale and native product-core tests.
5. Bundled changes hide regressions: caught by a plate-only ablation, retaining the baseline adapter.
6. Predictions substitute for evidence: report actual baseline/candidate numbers on identical inputs; retain the card's requested bounds without claiming its predicted values were measured.
7. Model judging masks defects: deterministic tests decide this gate. No model judging was needed or performed.
8. Noisy scores become a claim: no rubric-win claim, confidence interval or detectable-effect claim from this deterministic experiment.
9. Latency/packing: no added model calls or worker-Python changes. Packing guard runs before any live work; local latency is unmeasured.
10. Lost verdict: first-line verdict and committed numeric receipts.
11. Held-out access: exact development paths only, with forbidden-path checks; no fixture folders listed or walked.
12. Guards do not execute: required nonzero counters and two deliberate break-and-restore witnesses.
13. Scope expands: one corrected card; R7, reference tone and scene-model shadow changes stay out.
14. Port collision: free ephemeral port, strictPort, one browser and one private Vite server, both stopped.
15. Lost artifacts: save images/logs/receipts to the permanent lane archive; no images in git.
16. Wrong route: saved-program replay is explicitly not fresh default-route planner proof. Live must wait for the $0 gate.
17. Type drift: both typechecks must pass on the final source.
18. Photo bytes committed: only source/tests and numeric/text receipts are staged explicitly.
19. Saved-Look pins: inspect both pin lists; none of the three touched implementation files is pinned there. No re-pin was made.
20. Fixture-enumerating tests: do not run projectMethodShare or methodLocalCapabilityParity.
21. Spend bypass: no live dispatch before a passing $0 gate; no paid run was submitted and spend is $0.
22. Repository walkers: do not run lint:imports, gate, build, pins or other integrator checks.

Actual failures were classes 1 and 5: the plate improvement and the backdrop attachment have different safety outcomes. The shadow risk explicitly recorded in the planning handoff also materialized. The full policy folders caught a saved-Look regression missed by the five targeted files.

## Implementation and commits

- `6c4f48623`: failing-first synthetic ring and frozen A03 tests. Before implementation, A03 retained 6,470 plate pixels; two ring cases left white instead of grey.
- `19c3946b1`: complete requested candidate and additional tests. This commit is **not qualified for landing**.
- `src/lib/automation/generalImage/matteExpr.ts:180`: protect corner-logo ink plus enclosed holes, computed on the full working grid and cached per atlas. Positive targets retain the whole box. Protect expressions, bridge protections and edge bands use the helper.
- `src/lib/automation/generalImage/matteExpr.ts:214`: reliable complete-backdrop shape/complement detector, unique reliable product and cast-shadow consistency checks.
- `src/lib/automation/generalImage/matteExpr.ts:251`: padded eroded opaque-product core, including native tile boundaries. `silhouetteProtection` at line 600 uses it only for the matching protected product.
- `src/lib/automation/generalImage/matteWriteScope.ts:167`: artwork-aware edge protection and conservative native write ceilings.
- `src/automationRuntime/generalImage/layerProgramFlow.ts:623`: attach silhouette protection to matching positive backdrop expressions as well as the existing negated-product route; retain bounded edges.
- Tests: `matteExpr.test.ts:389`, `matteEdge.test.ts:512`, `matteWriteScope.test.ts:406`, `cornerPlateA03.test.ts:1`.

The mechanism is general to grounded detached corner logos with enclosed white artwork and complete-backdrop fills. No photo identifiers or task wording are used by production code.

## Deterministic result

All measurements use the same saved census5 source/program inputs, with Tier-0 metadata checked against the saved atlas. The archive contains later custom logo parts; the replay checks every reconstructed Tier-0 part rather than pretending those later unused parts were reconstructed.

| A03 metric | Baseline | Plate change only | Full card |
|---|---:|---:|---:|
| White plate pixels | 6,470 | 0 | 0 |
| Soft rim halo pixels, minimum RGB >=242 | 2,246 | 2,246 | 263 |
| Negated-product halo | 4,106 | 4,106 | 706 |
| Product-core changes | 0 | 0 | 0 |
| Logo-ink changes | 0 | 0 | 0 |
| Enclosed-artwork changes | 0 | 0 | 0 |
| White pixels in contact strip | 1 | 1 | 2,764 |

Full-card A03 outside-matte writes: **0**. A01 and P01 complete output RGBA hashes are byte-identical to baseline, with zero logo-ink/enclosed-artwork changes. P01 intentionally adjusts the product; its source-to-output product changes are not damage because its entire output equals baseline.

These are frozen default-planner program replays through the production runner adapter, not fresh live default-route results. They do not establish a broad gain or held-out generalization.

Execution evidence on A03: holes path 5 calls, holes computation 1, backdrop attachment 1, core-lock calls 2. Shape tests accept 3 cases and reject 9; native core test reaches the lock twice. No 52-case count is claimed.

## Blocking regression and ablation

The full required policy-folder run fails `scripts/generalImageWorker/service.planInputs.process.test.ts:258`, test “compiles a qualified v6 method hit at Open to a LayerProgram and delivers a draft at 0 Plan model calls.” Candidate delivers `partial` rather than `ready`, with the measured doubt: minimum subject margin is **6 px**, requested **13 px ±4 px**.

It reproduces alone: **1 passed, 1 failed**, 3.02 s. Replacing only the three implementation files with their exact baseline bytes in this assigned worktree gives **2 passed**, 2.60 s. All candidate bytes are restored afterward; no sibling checkout was edited. The lane's explicit worktree restriction takes precedence over the playbook's separate-worktree baseline suggestion.

Restoring **only the baseline runner adapter** while retaining the artwork helper also gives **2 passed**. That ablation removes the backdrop attachment and matching-product core-lock wiring, so it identifies the adapter change as the failing component; it does not distinguish those two lines in isolation. A03's plate still reaches 0, but halo remains 2,246, so that safe-looking subset does not satisfy the full card.

The A03 full-card raster visibly restores a jagged white strip beneath the black base. The atlas calls this geometric area `contact-shadow`, and existing `silhouetteProtection` restores it from the source. The planning handoff section 5.1 explicitly forbids dropping contact-shadow or changing sceneModelBuilder in this card. That preserved behavior now contradicts the zero-regression objective. The saved-Look margin regression's ultimate pixel cause has not been isolated beyond the adapter ablation; the contact-strip mechanism is confirmed for A03.

Required repair before landing: revise the new backdrop protection/attachment rule so it does not restore unrequested geometric contact bands, prove it still preserves real/explicitly protected shadows, and require the existing saved-Look test to remain ready at its requested margin. Do not weaken that assertion. The sibling implementation plan must be revised in section 5.1 before that broader change; this lane cannot edit the sibling worktree. No repository spec file was modified.

## Verification

- `npm run typecheck`: exit 0 on final source.
- `npm run typecheck:scripts`: exit 0.
- Five requested files: **67 passed**. Final frozen replay after adding the explicit outside-write assertion: **3 passed**, zero outside writes on A03/A01/P01.
- Complete `src/automationRuntime/generalImage` and `scripts/generalImageWorker`: **205 files passed, 1 failed; 2,844 tests passed, 1 failed, 5 skipped**. This is a real candidate regression, not a baseline failure or claimed flake.
- `npm run engine:guards -- packing`: **11 passed, 14 skipped** across two files. Packed worker code is unchanged; remaining byte headroom was not separately measured because no live run is permitted after the failed gate.
- Raw-markCore mutation: **2 tests fail**, enclosed white changes from 255 to 238. Restored closure passes.
- Removed-core-lock mutation: **2 tests fail**, including **768 changed native core pixels**. Restored lock gives 0.
- Existing grounded-product-cutout assertions remain unchanged and pass. Complete before/after hashes of every such case were not collected, so full byte identity of that whole set is not claimed.
- Real headless Chromium at 1440 × 900: mouse/keyboard comparison of saved outputs, 0 page errors. This is an output-comparison page, not an editor Keep/Undo check. Full image inspection also confirmed the contact-strip defect.
- `git diff --check`: clean. No dependency added, no eslint-disable removed, no pushes, no main/sibling writes. Browser/server stopped.

The requested $0 gate fails. **No bench job or live check was submitted, no provider response was produced, and image spend is $0.**

## Decisions and limits

Use `projectWriteScope` on inverted protection and invert back: its minimum-footprint semantics apply to allowances, while protection requires the maximum covered source value. This corrects the plan's direct projection and is covered by fractional native write-scope tests.

Treat the exterior corner plate as recolourable backdrop while retaining its ink and enclosed artwork. The default `getMask` remains unchanged so removal still targets the whole box.

Do not accept the combined card solely because A03's plate/halo counters pass. Preserve the failing saved-Look test and the white-strip evidence instead of dropping shadow protection outside the approved plan.

The named development photographs are 1000 × 1000, not 12 MP. No 52-case replay, fresh held-out qualification, 12 MP photographic review, live default-route check, editor browser Keep/Undo, full integrator gate, lint, build, pins or verify:quick was performed. No READY or main-green claim is made. Main was not edited.

Permanent evidence: `/Users/josenunez/.gimpshop-tools/paid-receipts/cornerplate/offline-c92001e3a-1/`. Numeric evidence is in `receipt.json`; exact product source hashes are in `source-hashes.json`. Photo-derived outputs remain outside git.

Co-Authored-By: Codex <noreply@openai.com>
