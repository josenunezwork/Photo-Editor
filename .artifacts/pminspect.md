READY 932746aa3

## Pre-mortem and observed outcomes

1. **Changes to photos that already worked:** prevented by keeping inspection read-only. The real-cache tests compare inspected, serial, and published SHA-256 values; browser source, draft, native, saved-head and History comparisons are unchanged.
2. **Offline tests miss the changed path:** caught by the real `ProjectMethodReviewRasters.inspect` tests and a real Review/browser job with two named photographs. The materializer and serial Keep both execute. No planner, ranking or provider step changes, so a paid live check would not exercise a changed step.
3. **A guard disables ordinary work:** no Keep eligibility or engine guard changes. Prepared, unprepared, non-deferred, failed, disposed and capacity-saturated paths are tested. The original photo fixture did expose existing subject/mark refusals; the final display fixture uses an explicit selection, described below, without changing production guards.
4. **Outside writes or product-detail damage:** caught by whole-raster hash comparisons, zero publication assertions before explicit Keep, and browser storage/History/head counters. Inspection publishes nothing. The browser's original pixels, native result and product details remain unchanged.
5. **Two ideas obscure each other:** Detail mapping has its own regression cases and mutation; cache borrowing has independent preparation-count, race and publication-parity cases.
6. **Predicted numbers become pass bars:** no time-saving or engine-quality claim is made. Gates are exact pixel/counter/coordinate checks against the same stored input and native output.
7. **A model cannot judge the difference:** cannot happen in this proof; it invokes no model. Native input bytes and output-coordinate registration are measured directly, with a human-visible photo review.
8. **Noisy measurement masks the result:** deterministic checks, not rubric scores, decide this card. There is no statistical quality-win claim.
9. **Latency, packing or memory limit:** no worker program or model call is added. The existing pool and byte limit remain; a saturated queue settles unavailable, and duplicate requests share one waiter. No latency or 12 MP memory qualification is claimed.
10. **The report is lost:** verdict first; source commit plus this report and a numeric receipt are committed. Raw logs and photo-derived evidence remain private.
11. **Held-out exposure:** prevented by opening only the two exact development filenames in the plan. No photo-directory listing, glob or traversal was used. No held-out names or contents were opened.
12. **Green guards miss the changed code:** 14 Inspector tests exercise UI display and the real cache; two reuse cases measure prepared/unprepared materialization and real Keep; the queue-bypass mutation fails both. Two Detail mapping cases fail on the original implementation and on the mapping-removal mutation. Four geometry cases include both landscape and portrait corner reachability.
13. **The lane grows beyond one item:** only the Ready inspector and its required Detail alignment repair are delivered. No engine, export, Keep, NeedCheckGroups, filmstrip or other-card feature is added.

The failures actually encountered were fixture issues: jsdom's typed-array realm differed from Node structuredClone/fake IndexedDB; an old Review mock omitted output dimensions; the nested-dialog fixture lacked Tooltip context; and automatic subject finding rejected a named photograph. All were corrected in tests or the private fixture. An immediate focus measurement ran before Radix's close-autofocus; waiting for that actual focus event proved both returns. No production guard was weakened.

## Implementation

Base: clean `cx/pminspect` at `9fb0ebd5c`, after pmhold1 and pmpause. Source commit: `932746aa3`.

- `src/ui/projects/project-methods-lazy/ProjectMethodComparison.tsx:44`: one output-space Detail window, inverse-mapped through scale/translation and independent preview-axis ratios. Before is a bounded display copy; After remains the original crop. The Inspect opener stays inside the card body at line 92.
- `src/ui/projects/project-methods-lazy/projectMethodInspectorPixels.ts:8`: inverse mapping, area-weighted Detail sampling, pan clamping and visible-window geometry. Tests cover identity, fractional/translated registration, transparent padding and all four corners.
- `src/lib/automation/project/jobs/projectMethodReviewRasters.ts:116`: `inspect` promotes pending work, shares its existing promise, checks the stored digest again after preparation, and never releases or transfers the result. Non-deferred records use the same validation. `take` retains timeout retry behavior. Disposal notifies subscribers.
- `src/ui/projects/project-methods-lazy/ProjectMethodInspector.tsx:26`: nested modal, native After, transformed Before, Fit/100%, pointer/arrow panning, Ready navigation, stale-load invalidation and focus return. Failure/unavailable states expose no native-success label.
- `src/ui/projects/project-methods-lazy/ProjectMethodReview.tsx:159,1152,1422`: one active-ordinal slot; Ready-only opener/navigation including Held rows; J/K suppression; existing cache ownership and refresh identity feed the inspector.
- New copy is in `projectMethodInspectorCopy.ts`. Regression coverage is in Comparison, Inspector, InspectorPixels and Review tests.

## Decisions and plan corrections

**Source pin:** rule 19 requires settling the saved-Look pin, overriding the plan's narrower file list for `src/lib/automation/generalImage/methodLocalCatalog.test.ts`. Its equivalent-source entry keeps the runtime catalog digest unchanged: serial Keep bytes, Undo, timeout retries and existing eligibility are unchanged, and non-deferred Keep never reads this cache.

**Photo fixture:** both named files exist and decode to 1000 × 1000, but the first contains a separate brand mark that automatic subject finding rejects. The final isolated job uses a user-style admitted rectangular selection `(150, 5, 845, 990)` covering the product and branding, with all production checks retained; this proves the shipping Review inspector, not automatic segmentation quality.

**Live check:** skipped because this card cannot change a provider-generated result, planner decision or ranking. Spend and provider invocations are zero; no keys were read and no paid job was submitted.

**Other plan corrections:** the brief's available $1 authorization supersedes the planning document's blanket $0 restriction, though no paid call is relevant here. A dynamically selected free port supersedes the earlier fixed-port instruction; no ADR, changelog, PLAN or index was edited.

## Verification

Node 24.20.0 for final checks. The initial 141-test count baseline used the shell's Node 26.12.1; it establishes retained cases, not a timing comparison.

- `npm run typecheck`: exit 0.
- `npm run typecheck:scripts`: exit 0.
- Final targeted Vitest run: **178 passed, 0 failed, 0 skipped**, seven files. Comparison 4; Inspector 14; InspectorPixels 4; Review 115; Proof 8; batch-pool parity 18; methodLocalCatalog 15.
- Review baseline: 113 cases; final: 115. No original case names were lost across the whole targeted baseline.
- Original Detail: 2 regressions red, then green. Removing mapping: both red. Direct materialization in `inspect`: both cache-reuse cases red (prepared path measured two extra calls instead of zero). Mutations were restored and are not committed.
- Both complete runtime/worker runs passed. The final run on the committed source has **2,911 passed, 0 failed, 6 skipped across 213 files**: runtime 828 passed / 5 skipped in 55 files; worker 2,083 passed / 1 skipped in 158 files. These folders' skips are pre-existing; no tests there were edited.

The final headless Chromium sequence uses real mouse and keyboard input, the real Review UI, IndexedDB job/candidate storage, the existing pool and two real photographs. At 1440 × 900 and 1280 × 720 it measures 16/16 accessible corners, maximum registration error 0.0000114056 output px, zero native-byte mismatches, zero network calls during the warmed interaction phase, zero storage writes, no saved-head or History changes, no extra prepared materializations, two inspector-only Escape closes and two returns to the original card. Whole-photo and detail screenshots were viewed; neither inspection rendition was accepted with a new defect.

These two inputs are the exact plan filenames under `smb/lockers/92-vented-single-tier-3wide-71368gy-u_f.jpg` and `smb/lockers-1000/65-18-43361RO_f.jpg`. Private manifest, raw JSON/logs, source/draft/native captures and screenshots: `.tmp/pminspect/`. Browser driver: the brief's scratchpad `cx-pminspect/inspect.cjs`. No photo-derived image is committed.

## Remaining integrator work and limits

The external planning file was not edited because it belongs to another worktree. Its file list needs the rule-19 catalog-test pin exception, its photo setup needs the explicit selection described above, and its blanket no-paid wording needs the current brief's exception. No product specification remains unresolved.

Integrator owns lint, pins, docs, build, bundle/entry/boot measurements, full landing gate, and changelog/PLAN/decision recording. Entry and boot byte deltas have not been measured. Fixture-enumerating `projectMethodShare.test.ts` and `methodLocalCapabilityParity.test.ts`, and tree-walking lint/gate commands, were not run.

No 12 MP source was supplied by the named manifest, so this lane does not claim 12 MP appearance/memory qualification. No paid/default-generator quality, export or timing gain was tested or claimed. The browser/dev server are stopped; the worktree was not pushed and sibling/main checkouts were not edited.

Commands were run from the assigned worktree. Vitest used the shared test slot, explicit targeted filenames with `--maxWorkers=2`, and the final policy repeat used `src/automationRuntime/generalImage scripts/generalImageWorker --maxWorkers=4`. Final JSON reports are `.tmp/pminspect/final.json` and `.tmp/pminspect/policy-final.json`; typecheck logs are `typecheck-final.log` and `typecheck-scripts-final.log`. Browser runs used the shared browser slot and the one scratchpad driver, against the private Vite server on dynamically selected port 63271.
