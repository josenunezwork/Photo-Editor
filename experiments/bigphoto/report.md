| Size | Request | Before | Send → result (s) | Keep → receipt (s) | JS heap (MiB) | After | Send → result (s) | Keep → receipt (s) | JS heap (MiB) |
|---|---|---|---:|---:|---:|---|---:|---:|---:|
| 12 MP | warmer | D | 3.037 | 0.187 | 335.8 | D | 1.678 | 2.498 | 399.9 |
| 12 MP | enhance | D | 3.542 | 0.198 | 313.5 | D | 1.685 | 2.489 | 375.9 |
| 12 MP | noir with vignette | P | 3.589 | 0.226 | 370.4 | D | 1.673 | 2.521 | 283.0 |
| 12 MP | add grain | E | 1.627 | — | 128.6 | D | 1.679 | 2.598 | 376.1 |
| 12 MP | sepia | E | 1.651 | — | 128.4 | D | 1.675 | 2.500 | 375.7 |
| 12 MP | lift the shadows | E | 1.628 | — | 128.7 | D | 1.674 | 2.558 | 329.4 |
| 12 MP | make the sky bluer | E | 1.646 | — | 128.9 | D | 1.683 | 2.470 | 398.4 |
| 12 MP | teal and orange | E | 1.626 | — | 128.9 | D | 1.676 | 2.501 | 399.9 |
| 12 MP | blur the background | C | 1.767 | — | 122.9 | N | 2.305 | — | 374.9 |
| 12 MP | darken the background | C | 2.251 | — | 325.5 | N | 1.915 | — | 183.5 |
| 12 MP | colour pop | C | 1.753 | — | 122.9 | N | 2.294 | — | 296.8 |
| 12 MP | warmer in the selected area | D | 4.840 | 2.049 | 583.2 | D | 2.095 | 6.684 | 658.4 |
| 24 MP | warmer | D | 6.795 | 0.158 | 507.3 | D | 3.910 | 3.125 | 506.7 |
| 24 MP | enhance | D | 6.794 | 0.186 | 518.0 | D | 3.909 | 3.112 | 530.6 |
| 24 MP | noir with vignette | P | 6.815 | 0.241 | 528.5 | D | 3.925 | 3.057 | 518.2 |
| 24 MP | add grain | E | 4.151 | — | 594.2 | D | 3.906 | 3.101 | 513.7 |
| 24 MP | sepia | E | 4.128 | — | 593.9 | D | 3.900 | 3.073 | 532.0 |
| 24 MP | lift the shadows | E | 4.016 | — | 594.3 | D | 3.921 | 3.191 | 526.1 |
| 24 MP | make the sky bluer | E | 4.009 | — | 594.4 | D | 3.910 | 3.124 | 526.7 |
| 24 MP | teal and orange | E | 3.965 | — | 594.5 | D | 3.902 | 3.083 | 533.0 |
| 24 MP | blur the background | C | 3.975 | — | 582.3 | N | 4.399 | — | 514.9 |
| 24 MP | darken the background | C | 3.906 | — | 582.2 | N | 4.256 | — | 514.8 |
| 24 MP | colour pop | C | 3.920 | — | 582.3 | N | 4.134 | — | 515.1 |
| 24 MP | warmer in the selected area | D/K | 8.882 | — | 200.6 | D | 4.744 | 11.484 | 372.6 |
| 48 MP | warmer | U | 0.031 | — | 471.6 | D | 6.369 | 5.741 | 533.1 |
| 48 MP | enhance | U | 0.024 | — | 484.9 | D | 6.406 | 5.778 | 158.3 |
| 48 MP | noir with vignette | U | 0.024 | — | 470.5 | D | 6.391 | 5.731 | 518.6 |
| 48 MP | add grain | U | 0.027 | — | 470.5 | D | 6.379 | 7.333 | 296.5 |
| 48 MP | sepia | U | 0.032 | — | 470.5 | D | 6.391 | 5.701 | 531.5 |
| 48 MP | lift the shadows | U | 0.033 | — | 483.8 | D | 6.386 | 5.791 | 536.9 |
| 48 MP | make the sky bluer | U | 0.023 | — | 485.0 | D | 6.385 | 5.737 | 581.1 |
| 48 MP | teal and orange | U | 0.023 | — | 470.7 | D | 6.381 | 5.738 | 535.8 |
| 48 MP | blur the background | C | 0.028 | — | 471.5 | N | 6.650 | — | 137.9 |
| 48 MP | darken the background | C | 0.030 | — | 484.0 | N | 6.714 | — | 138.0 |
| 48 MP | colour pop | C | 0.025 | — | 468.4 | N | 6.647 | — | 138.1 |
| 48 MP | warmer in the selected area | U | 0.033 | — | 587.0 | D | 8.764 | 25.717 | 293.7 |

D = complete draft; P = partial draft; D/K = drafted but Keep refused; C/E/U/N = request refused. Exact sentences:
- **P:** “Noir, with a vignette. I couldn’t do “vignette” here yet.”
- **C:** “Subject and background drafts support photos up to 3 megapixels.”
- **E:** “This change needs the image engine, which is not connected.”
- **U:** “This request includes a change this workflow cannot make yet.”
- **N:** “I couldn’t find a clear subject in this photo.”
- **K:** “This draft could not be kept. Review the current photo before continuing.”

## Method and limits

4032×3024, 6000×4000 and 8064×6048 opaque procedural PNGs were generated in each browser page. The measured environment is retained in [environment.json](environment.json). Each request starts in a fresh Chromium context at 1440×900, device pixel ratio 1. The before/after matrix uses the same blue/gray/green gradient and skin-coloured ellipse. The selected-area request sends “warmer” with the left half selected. Import and image generation are excluded from timing; source admission can overlap the measured Send interval.

Send → result starts at the submit click and ends when Keep is enabled or a final refusal appears. Keep → receipt ends when Ask displays its kept receipt. A History-counter change alone proved insufficient: an asynchronous ordinary selection command can increment History while a later Keep refuses. The 24 MP selected baseline is therefore a failed Keep. Its 120-second receipt timeout is not reported as a Keep duration. [The refusal screenshot](24mp-selected-baseline-refused.png) retains the exact alert.

JS heap is a post-action `performance.memory.usedJSHeapSize` sample, not RSS, GPU memory or peak allocation. Garbage collection and the failed baseline wait affect these samples. There is one settled sample per final cell and no statistical performance claim.

The immutable baseline is `a1011a8654f2e8c150fe7f95ef5aa91beada1786`, extracted with `git archive HEAD src` and served by a scratch Vite loader with its watcher disabled. It did not consume implementation edits. The final after matrix used the normal private server on port 12200 with the implementation through `98a321358`. All on-device draft cells were repeated with kept-receipt checks; refusal cells retain their earlier samples because the later publication fix is unreachable there. The original counter-only probes remain in [before-original.json](before-original.json) and [after-original.json](after-original.json). Final records are [before.json](before.json) and [after.json](after.json). Playwright scripts and detailed logs remain in the authorized `scratchpad/cx-bigphoto/` directory.

The final matrix has eight baseline drafts, seven of which reach a kept receipt, and 27 complete after drafts, all 27 of which reach that receipt. The remaining nine after refusals are subject-detection failures on the gradient fixture, not size refusals.

No `tests/fixtures/photos/` directory or real photograph was available. Every appearance observation here is procedural. It establishes rendering and workflow behavior, not photographic judgement or natural-hair quality.

## Subject/background with a detectable procedural subject

The supplementary timings below are from the first probe and end at the History increment, rather than the final receipt. A separate 48 MP colour-pop probe reached its actual kept receipt in **16.408 seconds**. Its final document was 8064×6048 with one raster and one editable masked adjustment layer; [the final screenshot](48mp-colour-pop-kept.png) was visually inspected.

The matrix gradient does not produce a detectable subject. The solid blue background and larger central ellipse used by the 12 MP browser journey does. This separate check retains that fixture and measures the larger sizes:

| Size | Request | Result | Send → draft (s) | Keep → History (s) | JS heap (MiB) |
|---|---|---|---:|---:|---:|
| 6000×4000 | blur the background | D | 4.449 | 0.264 | 922.1 |
| 6000×4000 | darken the background | D | 4.352 | 0.273 | 919.4 |
| 6000×4000 | colour pop | D | 4.397 | 0.283 | 931.7 |
| 8064×6048 | blur the background | D | 7.801 | 0.393 | 882.4 |
| 8064×6048 | darken the background | D | 7.479 | 0.390 | 881.7 |
| 8064×6048 | colour pop | D | 7.531 | 0.382 | 882.6 |

## Scale comparison

A 1500×1000 and a 6000×4000 copy of the same gradient and rectangle were rendered at 375×250. Native grain size, Gaussian sigma and glow radius scale with document width. Full native results were then downsampled to that fit size. These are actual full-resolution outputs, not only two previews.

| Effect | Full-resolution fit: mean channel difference / 255 | Maximum / 255 | Preview fit mean | Preview vs full-size fit mean (1500 / 6000) |
|---|---:|---:|---:|---:|
| film-grain | 0.0866 | 1 | 0.0863 | 2.7738 / 2.7741 |
| gaussian-blur | 0.0077 | 1 | 0.0184 | 0.0595 / 0.0701 |
| glow | 0.0621 | 1 | 0.0647 | 0.0471 / 0.0470 |

The regression tolerance is mean RGBA channel error below 3/255, allowing 8-bit input rounding and GPU resampling. The measured size-to-size maximum is 1/255. Preview-to-full-size grain has about 2.77/255 mean error and 14/255 maximum because noise is sampled at different grids; Gaussian edge pixels reach 23/255 maximum with mean below 0.071/255. These are accepted resampling differences, not byte-equality claims. Source residency witnesses remain unchanged. Normalized vignette values do not scale; blur, grain, glow, local contrast and shadows/highlights radii do.

## Change and verification

Implementation commits: `43e04302d` (preview/native/mask path), `ebca6e66d` (native operation/scale assertions and async settlement), `98a321358` (large-selection exact publication), `13a460954` (large already-edited source admission). No push was performed. The complete path list is retained in [changed-files.txt](changed-files.txt).

- `src/engine/Compositor.ts:934` renders local drafts through a private GPU-resampled graph at physical viewport density. `src/engine/askDraftPreview.ts:32` scales document geometry, masks, selections and spatial shader parameters; original sources remain resident and unchanged.
- `src/lib/automation/agent/creativePartner/capabilityRelease.ts:215` removes the local native policy envelope without changing model-origin release rows. `src/lib/automation/agent/creativePartner/documentUnits.ts:4` maps local spatial values from a 1500 px reference edge to full native pixels. Candidate-held operation provenance prevents changed model proposals from inheriting local relative units.
- `src/lib/automation/agent/creativePartner/regions/subjectBackgroundPreparation.ts:106` refines the inferred seed against full source pixels before typed subject/background Keep. The worker keeps that refinement off the UI thread. Refined native mask bytes are independently bound and retained for later Keeps and Undo.
- `src/ui/canvas/agent/creativePartnerCandidateAdapter.ts:541` verifies actual kept alpha and native source identity. `src/ui/canvas/agent/creativePartnerKeptProof.ts:8` checks every zero-coverage regional or ordinary selection pixel against its native baseline. Keep recompiles and matches native operations/values, installs checked resources, and publishes one ordinary reversible command. The local draft no longer reads full pixels merely to prove equality with its kept result.
- `src/lib/automation/agent/execution/agentExactStoreCommand.ts:246` captures a validated per-call fingerprint budget. Only verified local Keep can add its unchanged selection plane to the existing allowance. Exact byte hashes before and at publication remain in place; model/default callers keep 64 MiB.
- `src/ui/canvas/agent/creativePartnerSourceOpacity.ts:5` checks raw layer opacity in bounded 1024 px tiles for large already-edited sources. It keeps the strict finite-pixel and opacity rules without a full-frame CPU carrier; changed residency and malformed reads refuse. The 12 MP S2 journey retains its existing exposure node through Ask Keep and Undo. S3/S4 still rely on their existing topology evidence.
- Model and protected-reference exact-frame proof code is still reachable, so it was retained. Local byte-equality assertions were replaced with node/value correspondence; actual kept complement, alpha, source identity and Undo assertions remain.

Checks passed:

- `npm run typecheck`; `npm run lint`.
- Scoped non-browser Vitest: 76 files / 1615 tests, followed by the changed publication/executor delta: 5 files / 152 tests. The final raw-source delta adds a 2-file / 58-test pass, including 11 new bounded opacity tests. These runs overlap and are not added together as a unique total.
- Scoped native browser Vitest: 6 files / 37 active tests passed, assembled after correcting four obsolete tiny-blur assertions. The 32 allocation-census cases stayed skipped as requested. Both RGBA16F and RGBA8 native publication, mask, source-identity and Undo paths passed. Grain, Gaussian blur and glow compare both preview and full-resolution outputs at fit.
- `cp-tiers.agent-run.browser.spec.ts`: all 8 tests passed in one final run, including 12 MP mood, finishing, colour range and background, existing 12/24 MP streamed journeys, a 12 MP already-edited source, and a 24 MP selected-area receipt plus exact Undo.
- `cp-ask-experience.agent-run.browser.spec.ts`: 28 tests passed, including 1440×900 and 1280×720 appearances, Stop, Discard, selected areas, background blur and Undo/Redo. This run preceded only the large-selection budget fix; the final 8-tier file and exact executor/native tests cover that delta.
- Deliberate guard failures: removing the kept complement comparison made two tests fail; allowing model-origin operation-only receipts made one fail; skipping the final selection byte comparison made the in-place mutation test fail. Removing the raw-source opacity/finite check made three additional tests fail. Each guard was restored and its tests passed. `guard-checks.json` records those results; detailed logs remain in the scratch directory.
- `npm run pins` refreshed the working-set source catalog; command identifiers, manifest/recipe surfaces, provider schema snapshots and menu tree did not change. `npm run docs:check` and `npm run comments:check` passed for the final delivery.

No scoped spec remains failing. An earlier colour-range browser refusal revealed the missing local-origin forwarding flag and was repaired. A mood run was interrupted by a Vite reload caused by an edit to a watched test file; its clean retry passed, and the final full eight-test run passed. A later guard-break check also interrupted a running Vite journey; it was stopped, and the clean eight-test rerun passed. The original count-only matrix overstated large selected-area Keep success; the receipt-based rerun and the 64 MiB executor fix supersede that claim.

The final 48 MP colour-pop screenshot was visually inspected: the background is gray, the subject remains colored, the layer panel shows the raster plus an editable adjustment mask, and Ask shows Kept with Undo. The fixture is procedural. It is not evidence about a real portrait, hair, skin or landscape.

## What the code contradicted and what remains

- The previous system did not refuse every large edit: warmer and Enhance already kept at 12 and 24 MP, and a selected-area warmer kept at 12 MP. The 24 MP selected draft was offered but its Keep failed the exact-executor binary budget. Noir was partial because vignette was rejected. At 48 MP source admission refused the whole local path before compiling the request.
- Four independent boundaries mattered: release policy, source/digest allocation, region/mask admission, and the raw-layer opacity probe for already-edited sources. Removing only `maximumPolicyPixels` would leave the other refusals.
- A single colour-range intent branch did not forward local origin. It continued to consult the model envelope until repaired.
- Full source identity still streams every native pixel during admission. This explains the fresh-session Send latency at larger sizes. The work does not meet a literal instantaneous-draft promise. Selected-area receipt settlement remains slow: **6.684 s at 12 MP, 11.484 s at 24 MP and 25.717 s at 48 MP**. The working state remains visible while the full-size checks finish. [The final 48 MP selected screenshot](48mp-selected-kept.png) shows the kept receipt and one editable effect.
- The final 48 MP selected-area run showed **“A document or shared recovery limit prevented checkpoint updates in 1 tab — in each affected tab, save the project to keep your work.”** Live Keep completed and the screenshot shows Undo, but automatic crash-recovery persistence was not protected for that case. Existing recovery-record and aggregate storage limits (`src/lib/platform/sessionRecovery.ts:235`) and the per-tab retained-memory limit (`src/lib/document/documentTabs.ts:26`) remain. The specific rejecting budget was not isolated. Changing those stored-data budgets and qualifying 48 MP save/reopen/recovery remains undone; the live edit result does not establish persistence.
- At high zoom the private renderer can grow its whole-document grid up to source/device texture size; it does not yet crop its working graph to visible tiles.
- Existing opaque-source admission and S4 subject/background exclusions remain. Manual detached mask brush refinement retains its existing 32 MiB history budget and legacy grid; ordinary selected-area local edits and typed subject/background use the large path.
- Protected-reference drafts retain their separate existing proof/resource contract. Model-origin proposal ranges, 3 MP/resource qualifications, the pointwise streamed 24 MP envelope, provider sharing, recipients, budgets and credentials were not broadened. No network provider was used. Series templates still accept only exposure and zero-tint temperature, so they do not lose spatial-unit provenance; generic batch native commands retain their existing pixel-unit semantics. Fractional grain sizes now remain fractional instead of silently clamping to one pixel, which scaled previews require.
- No shared-branch push, release gate, full unit corpus, full Playwright suite, census, real-photo quality review, GPU peak-memory measurement, alternate device qualification or 48 MP save/reopen qualification was performed. No dependency was added.
