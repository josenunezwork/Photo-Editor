# Item 7 · directional grain in uniform-surface removal

**Verdict.** Item 7 is implemented. The 94-case landing identity check passed, and a separate sandbox witness exercised the new grain transfer with exact exterior and alpha preservation. Fresh qualification remains open.

## Pre-mortem

| Failure | Prevention or evidence |
| --- | --- |
| 1. Existing edits change silently | The new fill requires a visible mirror repeat in the old geometry and agreement between independent surround strips. Flat and conflicting-surround tests assert exact fallback bytes. The fast landing replay compares the two revisions. |
| 2. Replays bypass the changed stage | Trace calls to `_removal_surface_faithful_fill` and `_removal_directional_grain` in the retained and planted replays. A development photo with a protected detail in the near ring independently dispatches through `executeWorkerLayerSource` and applies the change. |
| 3. A conservative check becomes a refusal | Every rejection still uses the previous grain fill. The conflicting-direction, contrast and seam cases exercise the guard and still return method 1 byte for byte. |
| 4. Texture crosses any permission boundary | A same-colour one-pixel exclusion remains exact in the Python regression. The packed worker and native retained-patch replays check exterior and alpha bytes on the original 16 MP photo and after projection to an odd grid with a native-only one-pixel exclusion. |
| 5. Two mechanisms hide each other's effects | The ablation changes only the grain contribution. The real worker output retains the same route, shading fit and mask. |
| 6. A prediction becomes the gate | The regression compares fixed clean inputs, main and the candidate. Measured values are reported separately from the direction and preservation assertions. |
| 7. Model behaviour drives the result | The checks use saved inputs and local computation. No live planner, reviewer, judge or image service runs. |
| 8. Rubric noise hides the result | Use exact pixel counts, lag correlations, local contrast and seam-gradient measurements on identical inputs. No rubric score was used. |
| 9. Latency or packed size blocks the first draft | The guard caps the synthesis crop. The packed program reuses the existing compressor. All four flag combinations were measured and checked against the 32,768-character limit and 1,500-character floor. |
| 10. The result loses provenance | The receipt names the main and candidate revisions, test summaries and exact source and output hashes. |
| 11. Qualification images enter the run | Inputs came from named development folders or pre-existing development banks. The path checks reject raw and resolved held-out paths. The fixture root was never walked. |
| 12. A green check reaches no new code | The worker-side trace records fills, transfers reached and transfers applied. The packed positive witness reaches and applies the new function once. The browser's local shortcut reached it zero times and is appearance evidence only. |
| 13. The lane expands across items | The changes are confined to uniform fill texture, host packing for that entrypoint and its tests. The other plan items remain separate. |

## Revision and output

Main for comparison was `ade0947a41dc7bca02c8ac03b8d9921b3bd7bcb9`. The candidate's product revision was `fdff3b9f0266c6c98310a8b2aea877c984777748`. The standalone test harness was corrected in `74d04b863`. The branch predates the main merge-marker incident and a targeted `git grep` over `src scripts` found zero conflict markers.

### Deterministic grain measurements

| Fixed input | Clean lag-28 correlation | Main | Candidate |
| --- | ---: | ---: | ---: |
| Aperiodic directional field | 0.0035 | 0.9894 | −0.0377 |
| Oblique periodic field | 0.7189 | 0.9997 | 0.8181 |
| 16 MP `adapter-d1-3.jpg` development backdrop | 0.0409 | 0.6526 | −0.0455 |

The oblique field's transverse lag-7 correlation was 0.7127 in the clean input, 0.7079 on main and 0.6521 in the candidate. The first implementation erased much of the real wavelength. Calibrating the spectrum to both the short lags and the longer measured correlation corrected that regression.

The native photo's mean boundary discontinuity moved from 0.073 to 0.127 RGB levels, and error to the clean pixels rose from 0.338 to 0.517. The directional result looks equivalent to the main result at native scale in Chromium at 1440 × 900 on this subtle backdrop. The host worker comparison took 41.3 ms on main and 46.4 ms on the candidate at the medians of seven paired native crop runs. Draft latency through an ordinary connected Ask run is unmeasured.

The packed positive test used the same development photo with an additional adjacent protected detail. It reached and applied `_removal_directional_grain` once. It changed 2,988 native pixels at 4000 × 4000, with zero exterior or alpha changes at the worker and replay stages. Native projection to 379 × 355 changed 12,167 pixels and kept the separate one-pixel exclusion, exterior and alpha exact. The browser's Ask probe on the plain backdrop bypassed Python through the existing `ringColorSpan` shortcut. Its composited readback reported 3,000,394 outside differences while its worker count was zero. That discrepancy was outside the changed path and its cause remains unresolved. The evidence for native publication of this change is the retained-patch replay, and browser Keep and Undo on the changed path remain unverified.

The exploratory native-crop search ran outside the shared test slot. The Vitest suites, Python test suite, browser and landing checks used the slot limiter. No qualification images were opened and spend was zero.

## Checks

- Typecheck and script typecheck completed on Node 24.20.0.
- Focused Vitest reported `Test Files 5 passed (5)` and `Tests 44 passed (44)`, including packing, loopback removal and the replay harness.
- Python 3.11 reported `Ran 16 tests in 6.851s` and `OK`. The first standalone run exposed missing imports in the test namespace. The worker already loaded those helpers. The corrected fixture now uses both injected names.
- `npm run engine:guards -- packing` reported `Test Files 2 passed (2)` and `Tests 11 passed | 10 skipped (21)`. The largest measured removal entrypoint is 19,972 characters and has 12,796 characters free.
- The selected catalogue test file reported `✓ scripts/catalogue/roleProgramParity.test.ts (4 tests | 2 skipped) 336925ms`. Both selected tests matched 30/30 digests. The session restart interrupted the runner's closing summary. The temporary config increased only the two test deadlines.
- The direct two-folder Vitest run reported `Test Files 1 failed | 186 passed (187)` and `Tests 1 failed | 2435 passed (2436)`. The runtime folder passed 559/559. The worker folder passed 1,876/1,877. `service.layerProgram.process.test.ts` timed out in the user-masked native reframe case at 30 seconds.

The fast landing check completed in 485.35 seconds with an empty allow-list and `94 removal cases. 0 unexpected differences.` It checked 14 retained requests, all 52 v1 cases and all 28 physics v2 cases, with a 16 MP native Keep replay on `v2-native-3`. Each arm executed 97 sandbox requests. Across those three groups, `_removal_surface_faithful_fill` and `_removal_directional_grain` were reached 0/14, 0/52 and 0/28 times. The three recorded candidate worker outcomes were overlay unmixes on `R12-see-through-inventory-caption`, `v2-native-3` and `v2-r12-see-through-inventory-caption`.

A separately added fixture from the named 16 MP development photo used the same Docker image and driver as the guard. It logged `Grain reach ["development-photo-grain-witness", 1, 1, 1]` for one uniform fill, one transfer attempt and one applied transfer. The packed worker returned method 1, with zero exterior writes and zero alpha writes. See [landing identity](identity.json) and [sandbox witness](identity-positive.log).

The timed-out masked reframe uses a solid-colour post-frame patch. The isolated test passed on both revisions at the original 30-second deadline. The test took 9.713 seconds on the candidate and 12.033 seconds on main. Both commands returned 0 and reported `Test Files 1 passed (1)` and `Tests 1 passed | 35 skipped (36)`. The combined run's timeout did not reproduce in isolation.
