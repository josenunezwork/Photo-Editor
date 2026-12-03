BLOCKED: two unchanged-group JPEGs shift through tone matching.

# markfallback evidence

## Pre-mortem (recorded before implementation and runs)

1. Existing successful photos change: caught by primary PNG identity tests and identical-input batch comparisons.
2. Offline evidence misses the path: caught by real `cleanSource` calls and fallback entry/application/refusal counters; the saved inputs are the 97 dbatch manifest photos.
3. A guard disables ordinary cleaning: caught by unchanged primary controls and per-photo refusal counts.
4. A neighbor is erased: caught by zero-gap, two-pixel-gap, gradient, overlay, outside-box and injected outside-mask attacks; break and restore the independent pixel guard.
5. Bundled ideas obscure causality: cannot happen because this implements only the fallback, with no coverage or hero changes.
6. Predictions masquerade as measurements: caught by recording the measured identical-input baseline and candidate separately from the card threshold.
7. Model judging fails: cannot affect this deterministic test; no model judge is used.
8. Rubric noise hides losses: caught by exact hashes, planted truth and mask arithmetic rather than rubric scores.
9. Latency or packing limits bite: no worker/planner code changes, hence zero packed-program bytes and no added Ask latency; record catalogue guard time separately without claiming an uncontended speed measurement.
10. The report is lost or misread: caught by a verdict-first final handoff and committed numeric receipts.
11. Held-out data is exposed: prevented by exact manifest filenames, rejection of forbidden raw/resolved paths, and no fixture directory discovery.
12. A guard never runs: caught by fallback counters, real validation returning cleaned pixels in the two-pixel attack, and mutation tests.
13. The lane grows too large: one fallback and its end-to-end proof only; a failed gate prevents READY.
14. Browser port collision: caught by selecting a free port and using strictPort for the single visual inspection server; close started processes.
15. Evidence disappears or images are committed: archive crops and logs outside git; commit only text/numeric receipts.
16. Opt-in results are called default: label the actual catalogue route; no Ask quality claim. This CLI requires local-only and has no provider route.
17. Static errors block landing: both app and scripts typechecks are required.
18. Photo-derived images enter git: explicit-path commits contain TypeScript and numeric/text evidence only.
19. Saved-Look behavior drifts: cannot happen because no source pin or LOCAL_METHOD_IMPLEMENTATION_FILES member changes.
20. A test discovers protected fixtures: run only the named catalogue test; do not run projectMethodShare or methodLocalCapabilityParity.
21. Spend escapes its cap: no paid call is relevant to this catalogue-only change; no keys or providers are used.
22. A broad check walks fixtures: no lint:imports, pins, build or gate in this lane.

## Implementation and plan corrections

The exclusion guard remains the primary path. Only its two specified refusal reasons can enter the fallback, with a learned mark, no overlay and detached boxes contained in the learned box plus two pixels. The existing evidence builder and validator must authorize a clean with touchesProduct strictly false; the independent native pixel check bounds all changed pixels and checks their three-pixel neighborhoods; residual mark detection remains mandatory.

The mechanism is general for learned corner marks on plain backdrops near product edges, legs or plinths that the larger exclusion-mask probe reaches. It does not special-case names, photos, wording, or product families.

The proposed synthetic plate had too little light lettering to survive template downscaling/validation. The test fixture uses larger lettering; no product threshold changed. The plan's CPU-only resume test could reach prepared but could never prove approvedForRelease because that route lacks editor qualification. The committed test uses the real editor route instead. run.ts remains unchanged.

The newer lane instructions prohibit ADR/CHANGELOG/PLAN/index edits, overriding the plan's draft ADR step. Numeric receipts are committed as the owner's handoff requires; images remain outside git.

## Decisions for the integrator

Amend ADR 0182 condition 1 to admit template-verified removal after the primary exclusion guard refuses, subject to the corrected card's bounds, neighborhood and residual checks. The implementation revision becomes prepare-mark-clean-v2, making resumed cleaned-source identities current.

The CLI path has no provider route (scripts/catalogue/args.ts), so a paid default-Ask run cannot execute this change. Its live proof is the actual local catalogue command and editor renderer; paid spend is zero.

## Verification

Final measurements are recorded in markfallback-receipt.json and the permanent archive named there. The implementation commit is ad4cdd558; all source imports and run.ts are read-only, with no changes to saved-Look digests.


## Measured outcome and actual pre-mortem failures

The default local catalogue route releases **56 → 63** photos, with zero newly held rows. The seven releases are 40, 78, 08, 09, 63, 92 and 65. The fallback cleans 15 additional sources (58 → 73): 16 entries, 15 applications and one neighborhood refusal. The other two primary refusals never enter: 36 has a detached top-left box outside the learned mark; 50-FreeStanding has no learned mark.

All 58 primary-cleaned source PNGs are byte-identical. All 82 sources outside the newly cleaned group are byte-identical, and all 97 source hashes and evidence-source bindings agree. Outside-mask writes are zero. Released-output reinspection has zero vendor findings; all 16 overlay rows stay held; 50-FreeStanding also stays held.

**The batch gate fails:** unchanged-group output JPEGs are only 80/82 identical (primary-cleaned 57/58, remaining uncleaned 23/24). `lockers-specialty/73-92368BLU-A_Featured.png` changes 329,393 output pixels, max channel delta 11; `lockers-specialty/79-92368gy-u_f2.jpg` changes 56,470, max delta 6. Both remain released. The lockers-specialty tone target and white-balance gains change because cleanForTone analyzes fallback-cleaned sources. This is actual pre-mortem failure 1, not a permission to lower the byte-identity bar.

The first synthetic fixture did not learn a template (pre-mortem failure 12 caught before acceptance), and the proposed CPU resume path lacked release qualification (failure 2). Both proof defects were repaired without changing product thresholds. Both typechecks pass, and the final scoped test run is 18/18. With the corrected fixtures, baseline fails all 10 fallback tests; bypassing Step 2 fails exactly the two-pixel-neighbor and outside-mask tests; restoring it passes 17/17, followed by 18/18 after adding the residual detector control.

All 15 newly cleaned native corner pairs were visually inspected, including 92's right edge and 65's plinth. No product-edge damage was observed. Faint background traces remain in some removed-mark regions despite zero detector findings; these are not claimed artifact-free. The named photos range from 320 × 320 to 2000 × 1341; none is 12 MP, and no fixture search was performed to find more.

A single private Vite inspection at 1440 × 900 used real mouse clicks and keyboard navigation across all 15 pairs at natural size, with zero page errors. Chromium and Vite were closed. No layout changed, so no 1280 × 720 inspection was required.

## What is undone, and the exact integration change needed

Do not land the candidate as verified: preserve the pre-fallback tone-analysis input in `scripts/catalogue/run.ts`'s cleanForTone while retaining the fallback cleaned source in plannedCleans for cleanForRow. Re-run the identical 97-photo comparison to prove 58/58 primary JPEGs and every still-uncleaned JPEG stay identical. This is outside the card's run.ts exception (resume already passes without an edit), so this lane does not change it or silently special-case the affected photos.

No ADR draft, changelog, PLAN, index, saved-Look pin, source module, main checkout or sibling worktree was edited. The integrator must record the decision and explicitly expand that file guard before implementing the tone separation. No checked-in spec file required repair; the planning artifact needs the synthetic-lettering and editor-resume corrections described above.

No paid run, Ask live check, fresh-cohort qualification, 12 MP evaluation, full worker/runtime suites, lint, build, pins, verify:quick or integration gate was run. The local-only route has no provider; the paid gate remains closed anyway because the deterministic identity requirement failed. Total provider spend is $0.00. No process started by this lane remains running; nothing was pushed.
