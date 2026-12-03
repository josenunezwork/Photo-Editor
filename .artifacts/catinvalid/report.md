READY b9956a09c

## Pre-mortem

Written before code changes or runs. Baseline: clean cx/catinvalid at bdaa4cb977f34e02ba90eeae20141ea9869e4f7e.

1. Valid plans change: caught by saved-input parsing equality and packing guards. Diagnostics run only after rejection; any repair must target a demonstrated structural mismatch.
2. Offline misses the live step: use the census raw planning reply if retained; otherwise capture the two explicitly authorized live replies and identify the exercised function. No live-success claim from synthetic inputs.
3. A new guard blocks ordinary plans: no new admission guard is planned. Count changed diagnostic-path calls in invalid tests and unchanged valid saved cases.
4. Pixel damage near a boundary: diagnostics and terminal classification cannot write pixels; no executor, mask, preview or Keep math changes are planned. If the root fix needs such changes, stop this slice and specify separate neighbour coverage.
5. Bundled ideas hide a loss: separate observability, terminal classification and root-cause commits/tests; measure delivery separately from appearance.
6. Predicted pass bar: compare admission on identical saved input with the baseline; do not use predicted visual scores.
7. Model judge failure: this check uses deterministic admission and human 1:1 review, not a model quality ranking.
8. Noisy quality measurement: two requests are a routing/delivery smoke check only; no quality gain, confidence interval or detectable effect is claimed.
9. Latency/packing: diagnostics add no model call or worker program bytes. Run packing before live work; report any root-fix retry and latency separately.
10. Lost report: verdict first, commit numeric receipts and report, permanent raw/crop archive.
11. Held-out exposure: only named census artifacts and exact development photo paths; scripts reject holdout/heldout/engine-baselines paths. No fixture tree walk or forbidden folder tests.
12. Unreached changed code: synthetic invalid proposal tests must call actual validator and transport/evaluator path; record invocation counts. Packing alone is not diagnostic coverage.
13. Oversized lane: finish a bounded end-to-end diagnostic slice within about 90 minutes if the root cause cannot be safely completed; report remaining work explicitly.
14. Port collision: choose a free ephemeral port and strictPort if browser work is needed; stop own processes.
15. Lost paid artifacts: archive every produced provider reply, crop and receipt using cp -cR to the lane's permanent archive.
16. Wrong route/memory: use default planner path and production 512 MiB worker; no opt-in/oracle quality claim.
17. Type drift: run typecheck and typecheck:scripts before READY.
18. Photo disclosure in git: commit only source/tests and numeric/text receipts; images live in ignored .tmp or permanent archive.
19. Saved Look drift: check touched paths against methodLocalCatalog pins; run its test and resolve digest if applicable.
20. Fixture-enumerating tests: do not run projectMethodShare.test.ts or methodLocalCapabilityParity.test.ts.
21. Spending: keys launcher only; shared settled-plus-reserved ledger with $1.00 cap; scheduler bench-submit owns the slot. No live run until $0 checks pass.
22. Repository-wide walkers: no lint:imports, gate, build or pins in this lane.

## What changed

- `32d547c2f`: field-specific, bounded proposal diagnostics across the worker, client, evaluator receipt and CLI. `src/lib/automation/generalImage/layerProgramContract.ts:1336` now names invalid frame fields and the incompatible expansion controls. Admission rules are unchanged.
- `4b266b72a`: `src/automationRuntime/generalImage/generalImageProgramTask.ts:2354` reports `invalid-proposal` instead of `provider-unavailable`, including retained-draft outcomes. `src/ui/automation/agentRun/generalImage/generalImageRecoveryCopy.ts:84` supplies the accurate recovery sentence.
- `b9956a09c`: recovered validation failures survive in successful receipts, and also survive a later repair-process failure. `scripts/generalImageWorker/codexCliProvider.ts:260` and the corresponding Antigravity adapter retain at most two diagnostics; `src/lib/automation/generalImage/modelRouting.ts:154` validates them; `scripts/engine-eval/run.ts:1978` prints and records them. Accounting readers accept the same bounded metadata while preserving identity, reservation and observed-cost checks.
- `src/lib/automation/generalImage/proposalDiagnostic.ts:15` permits only named contract fields, bounded array indices, at most 192 path characters, and four closed reason codes. Unrecognized detail falls back to the proposal root; no raw values, arbitrary field names, images or provider text are copied into normal diagnostics.

## Root cause and fix

Both requests reproduced the same first-turn failure during the new default-route live check. K01 combined `reframe.expand` with fixed dimensions, `square: true` and a subject; K02 combined expansion with `square: true`. The structural schema can express these fields together, but the semantic validator correctly requires explicit expansion to use zero dimensions, no subject or margins, and `square: false`.

The first-turn retry already existed. Its old feedback only said `reframe invalid`, which did not identify the conflicting controls. The new feedback says `reframe.expand incompatible with subject, dimensions, square or margins`; the existing bounded retry then produced an admissible plan for both requests. This is a general repair-feedback fix for conflicting framing/expansion controls, with no new retry, broadened permission, relaxed validator or global prompt/schema change. Valid first proposals use the same prompt, schema, parser and executor as before.

The four raw live planner replies were replayed at $0: both initial replies still fail validation, and both corrected replies are admitted identically by the baseline and candidate parsers. Two provider regression cases reproduce the captured frame shapes, execute the actual admission/retry code, check the corrective feedback, and retain the diagnostic. See [live-replay.json](live-replay.json).

The historical census raw replies were not retained, so their exact original field values cannot be proved. Its `eval.log:35` and `eval.log:38` did retain `reframe invalid`, contrary to the report's claim that no failing field was recorded; the structured evaluator records had discarded even that coarse detail.

## Live default-route result

Scheduler job `803f01f8de574ecf957731871d0dd3e7` exited **0** at revision `9d5653f43`, which contains the final repair-feedback behavior. Planner and critic: **codex-cli / gpt-6.2-sol**, fast tier. Image service offered: **openai / gpt-image-2.6-sunburst**. The worker used the census image at its production 512 MiB memory limit. The keys launcher supplied credentials; the lane did not read them.

| Task | First draft | Final state | Native output | 1:1 verdict |
| --- | ---: | --- | --- | --- |
| K01 | 11.007 s | ready / accepted | 1000 × 1000 | **Fixed.** Cabinet centered with roughly 12% white margin above and below. Full cabinet and logo remain visible; seams, vents and hardware remain intact after expected uniform downscaling. |
| K02 | 9.229 s | ready / accepted | 1174 × 1174 | **Fixed.** Cabinet centered; measured top and bottom subject margins are each 12.01%. All source RGBA bytes, including the logo and hardware, are preserved exactly inside the expanded canvas. |

Each task used one existing validation retry before its first draft, then one critic call. The archive has four raw planner replies and two critic replies. **Image calls: 0; settled spend: $0.00; held spend: $0.00; hard lane cap: $1.00.** No additional paid run was needed. This is a two-request delivery smoke check, not a comparative quality or latency estimate; no rubric gain, confidence interval or detectable effect is claimed.

The named source photos are 1000 × 1000, not 12 MP. Full outputs plus native 1:1 top/edge and feet/logo crops were inspected. See [visual-review.json](visual-review.json) for permanent crop paths. All raw replies, images, worker receipts, crops and scheduler receipt are archived under `/Users/josenunez/.gimpshop-tools/paid-receipts/catinvalid/catinvalid-live1/`.

The later `b9956a09c` change only preserves diagnostics in receipts; it leaves the live-tested prompt, corrective feedback, admission and rendering unchanged. Its recovered-diagnostic path was verified with the captured response shapes and a $0 real worker/client/evaluator roundtrip: two worker events, two evaluator CLI events and two structured evaluator receipts. This fixture is explicitly offline, not another live planner result. See [evaluator-diagnostics.json](evaluator-diagnostics.json).

## Verification and exercised paths

- Both `npm run typecheck` and `npm run typecheck:scripts`: **exit 0** on final source.
- Required complete `src/automationRuntime/generalImage` and `scripts/generalImageWorker` folders: **206 files, 2845 passed, 5 skipped**. With four additional touched contract/evaluator test files, the final run reports **210 files, 2924 passed, 5 skipped**.
- `npm run engine:guards -- packing`: **11 passed, 14 skipped** across two files. Added packed worker bytes: **0**; existing packing headroom is unchanged. Added model calls: **0**; diagnostic formatting overhead was not separately timed.
- Saved census replay: **10 other tasks, 17 saved programs, 34 candidate parser calls**, all accepted and byte-identical to `bdaa4cb97`. The baseline loader was checked against its old frame error before comparing outputs. See [replay.json](replay.json).
- Root-cause replay: **4 actual saved live replies**, two initial conflicts rejected and two corrected plans accepted identically to baseline. Provider tests exercise both captured conflicts and the existing first-turn retry.
- Targeted final retry/privacy/accounting run: **5 files, 80 passed**.
- The initial synthetic malformed-frame test failed without the diagnostic; the client test failed without transport support; the controller test called the planner once and failed with the old `provider-unavailable` label. Recovered-receipt tests failed before history retention, including the case where the retry process fails before admission.
- Removing the field-name allowlist made both diagnostic and recovered-receipt privacy checks fail. Restoring it returned them to green. Accounting regression tests preserve zero settled cost, observed cost above the reservation, and rejection of malformed diagnostics.
- Real Chromium at **1440 × 900**: mouse-driven Connect, correct recovery sentence, keyboard activation of Change the Request, zero page errors and one actual controller planner call. Synthetic pixels were used for this failure-state UI check. The browser and private Vite server were stopped.
- No touched path appears in the saved-Look implementation pins; no re-pin or digest change is needed. No dependency was added.

## Pre-mortem outcomes and limits

Classes 2 and 12 were caught at $0: the initial controller fixture accidentally used local framing and never called the planner, and the first raw-capture helper referenced a shadowed `process` variable. Both were corrected before live dispatch. The live run exposed another observability gap: a successful retry hid the initial rejection. The final receipt extension and explicit worker/evaluator event counts close it. A new accounting regression test also caught the strict cost reader rejecting that new metadata; both cost readers now accept only the same validated extension, without changing cost checks.

No held-out folder was listed or opened. No 52-case rendering replay, held-out qualification, 12 MP visual check, live browser Keep/Undo check, production build, lint, pins or full gate was run. These remain unclaimed; the integrator owns the landing checks. The prohibited fixture-enumerating tests were not run. No spec file needed repair, and no ADR, CHANGELOG, PLAN or docs index was edited. There is no remaining implementation work for the bounded diagnostic/first-turn recovery fix. Broad schema redesign and broader visual qualification are outside this proof.

## Decisions

Keep the existing strict frame admission and its single repair retry, but explain the actual conflicting controls to that retry. This confines changed behavior to measured invalid proposals and preserves successful saved inputs.

Use the distinct `invalid-proposal` terminal label and retain closed diagnostics even when repair succeeds. Raw reply capture stays in the authorized ignored harness and permanent archive; normal receipts never copy raw response text.
