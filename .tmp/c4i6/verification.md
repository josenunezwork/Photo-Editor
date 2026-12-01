# Native grounding for tiny coloured marks

## Pre-mortem and checks

| Failure | Control |
| --- | --- |
| Existing drafts change | Native read requires an eligible removal, a downsampled source, small scope and a missing working chromatic seed. The identity comparison uses identical input banks. |
| Replay bypasses native grounding | The 52-case census attaches a counted read port. Three high-resolution controls execute the admitted native read, detector, matte projection, patch renderer and native Keep. |
| A safety limit suppresses working removals | Working detections and the existing fallback stay available. The new controls check admission separately from no-scope, oversized, blank, touching and stalled reads. |
| A neighbour changes | Scope, exact selection, known-part protection and the native ink footprint limit writes. The tests cover a same-colour neighbour, a protected label, a touching mark at the boundary, and an adjacent pixel sharing a preview sample. |
| Two mechanisms hide attribution | The red case measures the missing chromatic seed. The Keep mutation independently removes the exact native write limit. |
| A prediction becomes a pass bar | The evidence is pixel counts and paired identity against main. |
| A model introduces noise | The new detector runs locally and adds no model turn. The browser fixture supplies a fixed plan. |
| Measurements are too noisy | Planted glyphs have exact target pixels. Preview and Keep compare deterministic RGBA bytes. |
| Latency or packing fails | A crop is at most 192 × 192 with a read deadline. The worker program is unchanged. The packed measured-removal program leaves 1,547–1,549 characters free across the four variants. |
| Results lack provenance | The code and tests are committed separately from this receipt. |
| Fresh data enters development | The replay opens named cases and the browser uses one explicitly named development fixture. Both drivers validate the resolved paths. |
| A passing guard skips the change | The targeted tests assert native read counts and native-grounded part metadata. Packing and saved output identity establish different claims. |
| Scope exceeds the item | The additional route is for chromatic local removal of a small scoped mark. |

## Reproduction and control outcomes

The pre-fix Node assertion on the working downsampler and query resolver measured 126 native seed pixels, zero working chromatic seed pixels and zero native reads. The generic contrast fallback still resolved a part. Replaying the projected repair with the normal edge fit left pigment, even with a known clean solver patch.

The fixed controls used 4,003 × 3,201 sources. Query box, mirrored person selection and a protected same-colour label each read one native crop. The crops were 105 × 68, 105 × 68 and 143 × 68 respectively. Each preview changed 30 pixels within the projected footprint. Each native Keep restored all 126 ink pixels, with zero exterior or alpha changes. Widening the native Keep scope in an isolated atlas caused the exterior-write assertion to fail on a neighbouring pixel. The unmodified controls passed.

Source commit `cd066e1ca` introduced the route. Test commit `609a4932a` adds the protected and shared-sample neighbours. The landing comparison uses main `7f3ac676f` and the candidate `609a4932a`.

## Real browser and timing

Chromium at 1,440 × 900 opened a 4,000 × 4,000 product photograph from the named `native-49` development case with three planted red glyphs and a fourth same-colour neighbour. Mouse and keyboard opened the photo and submitted the request. The regular Engine panel used an offline fixed planner and the device repair source. The first Keep control appeared in 2.645 s from Start. The one 98 × 62 crop took 22 ms and returned 24,304 RGBA bytes.

The draft created zero History entries. Keep created one entry, changed exactly the 126 target pixels and preserved every exterior and alpha byte in the inspected native crop. One Undo restored that crop byte-for-byte. The browser made no off-origin requests. An earlier run using forced software rendering hit the crop deadline and continued through the existing fallback. The normal GPU run reached the native detector. See `browser.json` for the machine-readable receipt.

## Integration state

The lane does not contain `895870c4d`. The integrator's conflict-marker scan found zero matches in `src` and `scripts`. The lane remains pinned to its reviewed comparison base.

## Verification commands

- `npm run typecheck` exited 0 under Node 24.20.0 after the protected-neighbour test commit.
- The targeted three-case command reported `Test Files 1 passed (1)` and `Tests 3 passed | 33 skipped (36)` in 9.08 s.
- `git diff --check 7f3ac676f..HEAD` exited 0.
- A counted grounding replay resolved 52/52 saved v1 cases. It supplied the native port to 32 scoped find queries. Thirty were already at native size. The two downsampled find cases had 750-pixel-wide seeded regions, beyond the crop cap. The other 20 cases use the separate mark-stroke query. Recorded native reads and native detections were both zero. This replay tests existing-route reach, while the planted and browser controls prove the new path.
- Fast landing identity finished in 513.21 s with `94 removal cases. 0 unexpected differences.` Both arms returned 94 pixel outputs and the same native Keep result for `v2-native-3`. The allow-list was empty. The candidate reused the 25 matching offline sandbox replies. See `landing.json`.
- The packing guard reported `Test Files 1 failed | 1 passed (2)` and `Tests 1 failed | 10 passed | 10 skipped (21)`. The failing `remove-mark` worker entrypoint had 1,479 characters remaining against a 1,500-character assertion. A direct probe of the same wrapped entrypoint in both the lane and an isolated archive of `7f3ac676f` returned identical remaining lengths across the four flag combinations, 1,479, 1,480, 1,480 and 1,481. The standalone measured-removal program's 1,547–1,549 character range omits the entrypoint wrapper.
- Direct negative controls confirmed zero reads for missing and oversized scope. Blank and touching-stroke crops both reached the native detector and returned no matte. An unresponsive crop port returned through the deadline after 251 ms.
- The two E15 digest tests passed with zero provider requests. Saved-look matched 30/30 golden digests and role-program matched 30/30. Vitest reported `Test Files 1 passed (1)` and `Tests 2 passed | 2 skipped (4)` in 396.70 s. The scratch Vitest configuration allowed 600 s per digest test under shared load. Test code and golden digests were unchanged.
- The focused direct Vitest command passed all 180 tests in four files. Layer program flow passed 93, the program runner passed 47, scene mark scope passed 36, and canvas area capture passed four. Vitest reported `Test Files 4 passed (4)` and `Tests 180 passed (180)` in 91.29 s.
- The isolated failing packing test also reproduced under Vitest on both the candidate and the pinned `main` archive. Each reported `1 failed | 3 skipped (4)` with the same 1,479-character result.
- The complete runtime and worker folders ran together under Vitest. Runtime passed 559/559 tests across 41 files. Worker passed 1,876 tests with one packing failure across 146 files. The overall summary was `Test Files 1 failed | 186 passed (187)` and `Tests 1 failed | 2435 passed (2436)` in 282.79 s. The single failure was the same packing assertion reproduced on the base.
- The broader library and canvas command reported 191 of 192 files before it reached the lane's time limit. Canvas completed 17 files with 176 tests passing. The reported library files contained 1,603 passes, four failures and one skip across 174 files. The running `methodLocalMarginText.catalogue.test.ts` had no final result.
- Two library assertions reproduced under isolated Vitest on both the candidate and pinned base. The local-method digest computed `4fb25a81fb1b38441898dde3f60de904d06562e5aaccbbbc79abdcb3ec1f1dca` against the `9677061f…` pin. No pinned source files changed in this item. The types-only contract found the same existing `FRAME_EXTENSION_PART` value and `isFrameExtensionMatte` function in both revisions.
- The other library failures were a 60 s logo-repeat timeout and a 180 s capability-parity timeout. The capability-parity test passed in isolation on the candidate at 179.93 s, with all 99 lockers and 43 mailboxes processed and no sandbox opens. The isolated logo test was still waiting for a slot, and the base capability-parity rerun was in progress at the lane cutoff. Both were stopped with the remaining folder run.
- All runs used development fixtures and local or mocked execution at zero spend. Fresh qualification remains outstanding.
