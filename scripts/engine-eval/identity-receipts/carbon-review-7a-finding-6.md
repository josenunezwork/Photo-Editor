# Carbon review 7a finding 6

## Pre-mortem

1. The fix could discard good geometry requests or silently narrow a mixed edit. The parser controls cover standalone requests, descriptive reasons, supported compounds and unsupported clauses. The landing replay checks unchanged removal bytes against main.
2. Offline evidence could bypass the live call sites. Use Carbon's request and scene reproductions in fixtures that reach Ask submission, the task controller's planner diff and measured verification.
3. A scope check could stop routine work. Assert that three original compounds still deliver and Keep, then replay retained perspective, removed perspective and new explicit crop dimensions. Assert the existing selection and regional-layer refusals.
4. An off-frame or neighboring mark could produce a misleading critic box. Exercise fully visible, clipped, cropped-out and post-frame evidence. The change uses the existing transform for evidence only and leaves renderer write masks intact.
5. One fix could mask another. Require independent failing assertions for setup, parsing, steering and projection.
6. A predicted score could become the pass bar. Gate on exact request and output values and paired identity against main.
7. Model variance could hide the change. Replay fixed planner diffs. No external model decides whether the regression tests pass.
8. Noisy scoring could overwhelm a narrow repair. Use deterministic checks for routing, scope, coordinates and native Keep.
9. Packing or latency could regress. The lane adds zero packed worker characters and zero calls for previously admitted requests. The packing guard asserts the existing minimum headroom.
10. Evidence could be detached from source. Record compared commits, hashes and test totals in this receipt.
11. Qualification inputs could be exposed. Use explicit development inputs without walking fixture or baseline roots. The browser probe rejects held-out paths.
12. A passing guard could bypass the repair. Count the parser inputs, diff requests, projected mark evidence and cold setup submissions in the focused tests. Use the landing run as an unchanged-output control.
13. The work could expand beyond the finding. Fix only the reported compound route and grounded-mark evidence, plus the flagged test fixture.
14. A port collision could invalidate the browser result. Use one headless browser and Vite on a free loopback port with strict port binding. Close both before reporting.

## Source

| Commit | Change |
| --- | --- |
| `2a86f824d` | Open ordinary engine setup for cold compound perspective, preserve unsupported clauses and honor later steering |
| `00eec6979` | Project grounded missed-mark boxes through the output frame |
| `bbe68d1eb` | Use a reachable marked-area refusal in the Ask copy test |
| `14fd54263` | Merge `origin/main` at `39646eb7f` |
| `a371c6593` | Merge `origin/main` at `38ce9b25a` and rerun the checks after its removal changes |
| `d9e819835` | Merge `origin/main` at `33a23172e` and retain its on-device full-view perspective route |
| `ecbd0ee6c` | Merge `origin/main` at `828a1b45d` with the updated removal grounding and competition dispatch |
| `c94500ae0` | Merge `origin/main` at `4d9147559` with Ask subject confirmation |

The baseline regression run at `ea5004bdc` failed all six targeted cases across four files. The cases reached the Ask submission, the controller's model diff, three parser inputs and the measured verifier. During implementation, the wording tests caught a regression that treated a reason about leaning walls and lockers as a second action. The current parser preserves that reason. The first browser attempt also read the photo state before import completed. The second attempt waited for the document to load.

The full-view merge had one conflict in local geometry admission. The resolution preserves the incoming full-view and framing-choice routes, and applies the model-allowance message to typed compounds. Two tests went red before correcting merge interactions. The full-view parser discarded an unsupported additional edit, and a full-view steer could admit the old crop. Both passed on `d9e819835` with the existing cropped and full-view controls.

## Verification

| Check | Result |
| --- | --- |
| `npx vitest run` on both required engine folders and the other focused files | Runtime passed 43 files and 637 tests. The 151 worker files yielded 1,936 passes and six failures in four files. Other focused files passed 265 tests. Vitest reported one worker RPC timeout. |
| `npx vitest run --no-file-parallelism` on the four failed worker files | 4 files and all 92 tests passed. The initial failures were two identity timeouts, two native Keep timeouts, one CLI inactivity assertion and one Stop settlement admission conflict. |
| Focused rerun on `14fd54263` | 7 files and all 281 tests passed. |
| Four-worker run on `a371c6593` | Runtime 43 files and 637 tests passed. The 151 worker files yielded 1,940 passes and two native Keep timeouts in one file. Other focused files passed 265 tests. |
| Serial rerun of `service.layerProgram.process.test.ts` on `a371c6593` | All 36 tests passed at their existing deadlines, including the two that timed out in the parallel run. |
| `npm run typecheck` and conflict-marker scan on `a371c6593` | Both passed. |
| Focused perspective, controller, wording and measured tests after the full-view merge | 4 files and all 132 tests passed. |
| `npm run typecheck` and conflict-marker scan on `d9e819835` | Both passed. |
| Complete serial run on `d9e819835` | 200 files and all 2,871 tests passed. Runtime passed 646 tests in 43 files. Worker passed 1,942 tests in 151 files. The six other affected files passed 283 tests. |
| Focused tests on `ecbd0ee6c` | 12 files and all 499 tests passed. These include the overlapping grounding and worker dispatch paths and the native Keep process tests. |
| `npm run typecheck`, conflict-marker scan and catalogue path comparison on `ecbd0ee6c` | All passed. The catalogue implementation diff against its merged main is empty. |
| Ask host, truth, experience and fast-path tests on `c94500ae0` | 4 files and all 281 tests passed. Typecheck and the conflict-marker scan passed. |
| `npm run engine:guards -- packing` on `ecbd0ee6c` | 2 files, 11 passed and 14 deselected by the guard's filter. The packing cases assert at least 1,500 characters of headroom. |
| `checkMainIdentity.ts --landing` on `ecbd0ee6c` | 94 removal outputs and one 16 MP native Keep matched exactly. Zero unexpected differences and an empty allow-list. Wall time 181.33 s. |
| Chromium at 1440 × 900 on `d9e819835` | Opened development photo S31 at 4032 × 6048 and typed the compound request in Ask. Engine setup appeared. Document identity, revision and History were unchanged. One discovery request was blocked and zero off-origin requests were sent. |

The first landing identity compared `ea5004bdc3cecf5b9e5d9b9cfe8780b9e865df6d` with `bbe68d1eb0fc5e3cf8225cf273161936c76f5138` using local worker image `sha256:9d5f8eabefba50c807e1130086ee60ca7a0c6a131ffe1126a8aa8894f40041d3`. The merge at `14fd54263` changed no engine runtime, verifier, worker or replay driver files. The `v2-native-3` Keep digest was `d4d899d08851d2b18ec66bfe76d5f2260a201b0dcce3e765096a5a8b54718788` in each arm.

- The raw identity receipt is `.tmp/rfix6/landing.json`. Its SHA-256 is `de5379bd7177d3ac8a70dbb193f870278f47552b254dbfd5cca40adc745f28d1`.
- The second identity receipt is `.tmp/rfix6/landing-merged.json`. It compared `38ce9b25a` with `a371c6593` in 477.44 s with 94 matching cases and zero differences. Its SHA-256 is `f0381e6a0d54d24cd34b901f7146cefdc24b334609ba7c994de74797e7597254`.
- The full-view merge identity receipt is `.tmp/rfix6/landing-full-view.json`. It compared `33a23172e` with `d9e819835` in 222.36 s with 94 matching cases and zero differences. Its SHA-256 is `1d623b62416a5257dde470c00d638a90932c30fa7dff6dd133cb7bd63ead3adc`.
- The final engine identity receipt is `.tmp/rfix6/landing-final.json`. It compares `828a1b45df91a44221bd67e243666f5c59f1e5ea` with `ecbd0ee6ceff486eced180ee7b7a32d5288fb671`. Its SHA-256 is `0f3b468ef3e902b159c87faaeea027e6a2f47e9116c3ee83a31a739cfedb309b`. The Ask merge at `c94500ae0` changed zero files in the engine runtime, verifier, worker and replay driver directories.
- The final browser image is `.tmp/rfix6/perspective-setup-final.png`. Its SHA-256 is `a3d66d9dcb863d80435c6bff64cfdc0500df5752797cbcbec70597f0dbbb3bac`.
- The focused tests cover six planner diffs across four controller tests, four missed-mark observations across two verifier calls, both perspective parser modes, and the cold Ask route through explicit connection setup. The 52 v1 replay cases and 42 other landing cases each run one removal layer with zero reframed grouped-mark findings. The identity comparison controls removal bytes, and the focused tests exercise the modified routing and projection.

No paid calls or fresh qualification runs were made.
