# Reference tone landing verification

**LAND for the reference tone change on the tested base.** Removal identity and planner admission passed. The shared worker packing guard remains red at the same margin on main and candidate.

## Pre-mortem

| Failure | Check or constraint |
| --- | --- |
| Working removal photos change | `checkMainIdentity.ts --landing` compares the same inputs and output digests on pinned `main` and the merged branch with an empty allow-list. |
| A replay misses the changed stage | Fourteen retained captures exercise removal with the original source digests. The separate planner contract test builds metadata and admits a reply that names the attachment operation. The controller test binds the attachment supplied in a clarification. |
| Evidence checks overfire | The 52-case structured bank must retain the same outcomes and digests, alongside the retained and physics banks. Reference matching has a positive route and an evidence-refusal case in `referenceLookMatch.test.ts`. This merge introduces no evidence threshold. |
| A same-colour neighbour receives writes | `referenceLookMatch.test.ts` counts zero excluded, protected and alpha byte changes on preview and native publication, including a native-only protected pixel beside changed pixels. |
| Multiple interventions hide the cause | One existing operation is the branch delta. The only integration changes combine main's marked-area, upscale and catalogue behavior with the existing reference path. |
| A prediction becomes a gate | The identity acceptance criterion is equality to current `main` on identical saved inputs. |
| Planner refusal or judge bias skews evidence | The wire and controller tests supply fixed offline proposals. No judge or model is used for the identity result. |
| Noise makes the verdict unreadable | The comparison uses digest equality, and each red worker file gets the same isolated command on both arms. No rubric or confidence interval is inferred. |
| Latency or size exceeds a limit | The reference operation adds no Python program or planner turn. The existing packing test measures emitted Python against the 32,768-character cap and requires 1,500 characters of headroom. A separate test executes the new planner menu entry. |
| The evidence is lost | The receipt records the exact base and candidate, worker image, mode, input and output digests, and differences. The report records the test summaries and every isolated result. |
| Held-out photos are reached | Only the named prepared development banks and the harness's explicit retained filenames are used. The harness checks supplied and canonical paths and has no recursive photo-root scan. |
| A guard passes without executing the path | The replay logs each removal and requires 94 observations and a changed native Keep. The reference preview test instruments the reference read and worker stub, and calls native publication on the retained curves. The planner metadata assertion verifies that the new menu entry is present before admitting its proposal. |
| The lane expands beyond one deliverable | Use the landing identity comparison, existing contract tests, required worker and runtime folders, and isolated red-file triage. Earlier development-photo, browser and catalogue receipts remain separate evidence. |

## Revisions and commands

- `main` was `2dc86930bc8b0fdbc10feb5fa50bc8be48d7caa3` at merge. The integrator's corrected `eacd3cdfb` has the same Git tree, `72a12e87c0470e1f6712b8244b2decdc7976495f`. The conflict-marker scan returned no matches.
- The candidate `d423f64543d70143d264d0ab7229a04403834bd7` merges `main` with `cx/r3tonematch` at `68196b125`. Conflict resolution preserves detached clarification attachments with the marked-area handoff, and preserves main's upscale and catalogue-specific adjustment inputs alongside the reference reader and curve sampler.
- `npm run typecheck` exited 0 under Node 24.20.0. The offline tests ran under the shared test slot with local dependencies.

```bash
npx vitest run scripts/generalImageWorker/workerPacking.test.ts \
  scripts/generalImageWorker/service.deliveryGate.process.test.ts \
  -t 'engine wire parity|worker entrypoint packing' --maxWorkers=1
npx vitest run src/lib/automation/generalImage/layerProgramAdjustments.test.ts \
  src/lib/automation/generalImage/layerProgramContract.test.ts \
  src/lib/automation/generalImage/referenceLookMatch.test.ts \
  src/lib/automation/generalImage/roleProgram.test.ts \
  src/ui/canvas/agent/generalImage/generalImageCanvasHost.layerProgram.test.ts --maxWorkers=2
npx --no-install vite-node --script scripts/engine-eval/checkMainIdentity.ts --landing \
  --base 2dc86930bc8b0fdbc10feb5fa50bc8be48d7caa3 --candidate d423f64543d70143d264d0ab7229a04403834bd7 \
  --prepared "$bank/rehearsal-inputs" --prepared-v2 "$bank/physics-inputs" \
  --prepared-retained "$bank/registered-inputs" --photo-root "$photos" \
  --docker-image gimpshop/general-image-worker:cx-p23merge-main-40bf5141d \
  --out .tmp/r3toneid/landing-identity.json
npx vitest run src/automationRuntime/generalImage scripts/generalImageWorker \
  --maxWorkers=2 --reporter=default --reporter=json --outputFile.json=.tmp/r3toneid/worker-and-runtime.json
```

`bank` is the prepared development bank in `cx-idcheck/.tmp/idcheck`. `photos` is the main checkout's `tests/fixtures/photos` path, used for the fixed retained files named by the replay arm. The comparator exports both revisions to disposable folders inside this worktree and runs its Docker worker with `--pull never` and `--network none`.

## Removal identity and reference coverage

`94 removal cases. 0 unexpected differences. 522.46 s.` Both arms reported 94 pixel outputs from `rehearseCase` and `runLayerCompetition`, with the same input RGBA, scene, matte, route, and result digests. There were 14 retained captures, 52 structured cases and 28 physics cases. `fill:match-ring` won 87 and `op:remove-mark` won seven in both arms. For `v2-native-3`, the harness produced and compared a changed 16 MP native Keep raster and its native write-alpha digest. The allow-list was empty.

The base executed 97 sandbox requests. The candidate matched those 97 exact requests to saved replies, while independently running grounding, route selection and the removal/Keep comparison. Base and candidate replay times were 228.77 s and 237.92 s. These are harness durations under concurrent lane load.

The focused tests reported `Test Files 5 passed (5)` and `Tests 46 passed (46)` in 13.38 s. The protected-neighbour test asserts one reference read and zero worker-source calls in its first `executeLayerProgram` invocation, then calls `renderLayerProgramPublication` at the native grid. It checks zero protected, excluded or alpha byte changes on both grids. The planner contract test exercises one `prepareGeneralImageModelContract` call with the menu entry and zero preview attachments, then validates that operation in the reply. The controller tests exercise two entries into the route, one starting with the photo and one supplied in a clarification.

## Worker failures and setup correction

The prescribed packing and delivery wire run reported `Test Files 1 failed | 1 passed (2)` and `Tests 1 failed | 10 passed | 10 skipped (21)`. `executeWorkerLayerSource` emitted a 31,289-character `remove-mark` program in the headroom test, with 1,479 characters remaining against the 1,500-character minimum. The isolated main and branch runs each reported `Tests 1 failed | 3 passed (4)` with the same measured margin. `workerPacking.test.ts` checks Python program packing. The attachment-aware model contract test separately exercises the changed planner menu. The reference operation emits no Python and adds no planner turn.

The first complete worker and runtime run reported `Test Files 3 failed | 184 passed (187)` and `Tests 12 failed | 2427 passed (2439)` in 263.01 s. Each red file was rerun alone with `npx vitest run <file> --maxWorkers=1` on the candidate and an archive of pinned main with an independent dependency directory.

| File | Candidate alone | Main alone | Classification |
| --- | --- | --- | --- |
| `workerPacking.test.ts` | 3 passed, 1 failed in 3.32 s | 3 passed, 1 failed in 2.89 s | Existing `remove-mark` packing margin shortfall. |
| `pythonPreludes.test.ts` | 13 passed, 1 failed in 0.77 s | 13 passed, 1 failed in 0.44 s | Both inherited the default Python 3.14 without NumPy. |
| `service.layerSource.process.test.ts` | 3 passed, 10 failed in 13.86 s | 3 passed, 10 failed in 15.20 s | The real worker test bootstrap imports NumPy and both arms inherited the same Python 3.14 setup. |

The retry put the installed Homebrew Python 3.11.12 ahead of Python 3.14 on `PATH` and verified imports of NumPy, Pillow, SciPy and Numba. It also pinned `GIMPSHOP_DEV_PHOTOS` to the existing SMB development directory for the two explicitly named locker fixtures. The retry passed all 14 prelude tests and all 13 real layer-source tests.

The completed rerun reported `Test Files 1 failed | 186 passed (187)` and `Tests 1 failed | 2438 passed (2439)` in 238.23 s, with zero unhandled errors. Runtime passed 41/41 files and 561/561 tests. Worker passed 145/146 files and 1,877/1,878 tests, including 63/63 planner contract tests. The controller LayerProgram file passed 21/21. The one remaining red file was `workerPacking.test.ts`. Rerun alone on Python 3.11, it reproduced 1,479 characters on both revisions, with 3 passes and 1 failure in 2.33 s on the branch and 1.83 s on main. No branch-caused worker failure remained.

## Scope and open evidence

The reference operation reuses measured backdrop and compatible neutral hardware anchors to build editable curves for studio product photos. This verification lane made no tuning changes. The earlier implementation receipt covers the development-photo and 1440 × 900 browser runs and the 60 catalogue comparisons. It also records a visible transition at the contact edge of a transparent bottle. This lane did not repeat those visual or catalogue runs, the nightly removal comparison, or fresh qualification.

The existing R3-L4 fourth deliverable wording is an integrator follow-up. Describe clean backdrop paper and compatible neutral hardware or glints as the measured anchors, and describe contrast as a consequence of the curves. The prior implementation report records the proposed wording at `.tmp/r3tonematch/REPORT.md:55`.

The landing check used only development photos and saved local worker inputs. No held-out paths were opened and no paid calls were made.

Local `main` advanced to `6be737359` while the test slot was in use. This comparison is bound to `2dc86930b` and the matching `eacd3cdfb` tree. The later merged engine changes need their own combined-tree landing check.
