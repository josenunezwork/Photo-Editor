# FIX2 — Stored History and UI Census Integrity

Date: 2026-09-27
Status: complete; full landing gate green, committed locally without publication
Baseline: `4069873156e5d71ee43775b6b06c3f576e720914` on `main`

## Outcome

Both confirmed audit defects are repaired: stored History handles unsupported
scalar journal fields safely, and census qualification requires actual complete
viewport coverage. Combined qualification also exposed and repaired bounded
focus defects in Hub/project restoration, delayed Ask opening and rapid narrow
Inspector Select closure, plus three browser-readiness/fixture omissions.

The final unchanged-source gate passed on
`709f046c63052da6f3b19a092f9bc24d26eb84fa` under Node 24.20.0:
1,546 unit files / 19,579 passing tests / 32 existing skips, 200 default browser
cases, 266 Agent Run browser cases, all five census contexts and unchanged bundle
limits. The final built standalone artifact passed privacy inspection. Evidence
is retained in `/private/tmp/fix2-qualification-709f046c/`; detailed results and
prior failed attempts are recorded below. No push or deployment is part of FIX2.

## Request and confirmed defects

The owner requested fixes for the two actionable findings from the code-quality
and architecture audit. The audit report is retained locally at
`/private/tmp/photo-editor-quality-40698731/REPORT.md`.

1. Stored run journal summaries assume a string tool name although persisted
   journals are opaque plain objects. Missing, null and numeric tool values
   survive storage decoding and then throw during summary rendering.
2. UI census tour failures and missing contexts/surfaces are warnings. A green
   census omits Hub Ask at phone and short-window sizes because editor Ask blocks
   the navigation click.

The earlier document-open navigation suggestion was rejected as a confirmed
regression. Shared open transactions deliberately enter the editor and make
chrome inert while admitted. It is outside this repair.

## Ownership

- History lane: existing `ux-agent-outcomes` worktree, branch
  `codex/fix-history-journal`. Own the stored journal summary and its targeted
  persistence/render regressions. Do not change persisted receipt contents,
  execution, consent, replay, rollback or provider authority.
- Census lane: existing `ux-navigation` worktree, branch
  `codex/fix-census-coverage`. Own census tour/comparison and regression tests,
  `docs/agents/ui-census.md`, and related `scripts/README.md` entries. Root owns
  measured baseline additions after the repaired tour succeeds.
- Root: specification/index, PLAN, changelog, serial integration, combined
  qualification and final local commits. Read-only GPT-6 review follows edits.

Only GPT-6 agents are used. One writer owns each checkout. No deployment or
new UX slices are part of this repair. The UX heartbeat remains paused.

## Required behavior

### Stored History

- Valid rows keep their current summaries and technical evidence.
- Unsupported persisted scalar fields cannot throw during summary rendering.
- Unknown status/error codes use safe generic copy, including names inherited
  from Object.prototype.
- Preserve opaque stored bytes and all execution/data boundaries.

### Census

- Choose Show Editor Panels and wait for the Ask modal backdrop to close before
  Project Hub navigation; Ask may remain mounted beside the editor.
- Define expected measurement coverage for each supported viewport. Preserve
  deliberate phone exclusions; do not silently excuse failed measurements.
- A required missing context/surface or non-success measurement fails even when
  no counter baseline exists. A previously baselined surface cannot disappear
  and still produce a green verdict.
- Explicit subset tours remain useful diagnostics and cannot masquerade as full
  five-context qualification. Offline baseline imports must not accept broken
  coverage.
- Add newly reached Hub Ask measurements from real successful tours. Preserve
  existing baseline limits; do not raise counters or weaken assertions.

## Verification plan

Each lane adds meaningful regressions and records red-before/green-after
behavior. Run focused unit tests and per-commit quick checks on Node 24.20.0.
Root runs the repaired census, reviews new surfaces, and adds only measured
missing baseline coverage. After serial integration and review, run the full
repository gate once on the combined frozen source. Long browser commands use
a process-scoped wake assertion. Preserve failure evidence before further runs.

No paid providers, live Cloud operations or deployment checks are implied.

## Evidence

Implementation, review, commands, results and qualification limits will be
recorded here as work completes.

### Implementation and focused evidence

- History lane commit `8a541c55` integrated as `4890a142`. The summary helper
  checks tool fields before string operations and avoids inherited status/error
  map values. Receipt storage and raw scalar evidence remain unchanged.
- Red-before: eight focused failures, including a real IndexedDB append/list
  followed by History detail rendering. Initial assertions used literal copy
  before exported copy constants existed, so failures prove behavior rather than
  missing exports. Green-after: 40 focused tests; per-commit quick verification
  passed typechecks, lint and 356 affected tests. Independent Astra review clear.
- Root reran the original audit fixture on integrated source: all three malformed
  tool cases now produce the generic edit summary; the valid string control
  retains its specific summary. Object-valued raw technical fields remain an
  older limitation outside this scalar repair.
- Census lane commit `bb94ed29` integrated as `869e3ce0`. Raw measurement coverage
  now gates normal runs, baseline updates and offline imports, with explicit
  subset diagnostics. Failed and empty probes, missing required or previously
  measured surfaces, page errors, and missing desktop menu/dialog measurements
  fail. Eleven focused tests and quick/docs checks passed; independent Sol
  review clear. No baseline limits were changed.

### First integrated census: correctly red

The run on `869e3ce0` rejected 34 missing measurements in the first two desktop
contexts. Their sample data was ready in 278 ms, but the Hub was still displayed:
no tool rail or dock panels existed, and only the Hub File/Help menus were
available. The three later contexts completed their measurements. Hub Ask was
reached at all five sizes, including the newly covered phone and short window.

This exposed an existing race in the tour: its sample wait checked seven model
layers before the new-tab transaction closed the Hub and mounted editor chrome.
A bounded tour-readiness correction is being added; no product or dialog change
is required. The rejected report and diagnostic screenshots are preserved under
`/private/tmp/fix2-census-first/`. No measurements from this rejected report have
been admitted to the baseline.

### Tour readiness repair

Census follow-up `d40d85f1` integrated as `cf027590`. The shared sample opener
waits for seven model layers, Hub removal, the visible tool rail and the
appropriate desktop or phone controls before measuring. Its duration now covers
visible editor readiness. A controlled asynchronous regression holds Hub exit
pending after data readiness and proves the wait; a second covers phone chrome.
Thirteen focused census tests, quick verification and docs checks passed in the
lane. Independent Sol review caught and corrected an ambiguous toolbar selector
before integration; the final selector uses the unique tool-rail ID.

### Second integrated census: rejected network errors

All required surfaces were reached on `cf027590`, including four panels in
every context and Hub Ask at every size. Coverage still correctly failed for
page errors in the first two desktop contexts: Chromium recorded
`ERR_NETWORK_IO_SUSPENDED` and `ERR_SOCKET_NOT_CONNECTED` during Hub landing.
The power log records FullWake at 12:12:45 PDT followed by Clamshell Sleep into
DarkWake at 12:12:55. Evidence is retained in
`/private/tmp/fix2-census-second/`; no baseline values were admitted.

The command-scoped `caffeinate -dimsu <command>` has a five-second UserIsActive
assertion even though its other assertions last with the command. The next run
uses a separately owned, bounded `caffeinate -dimsu -t 3600` process and
terminates it in `finally` when the test exits. This preserves the user-active
assertion for the run without changing persistent power settings or touching
other projects' assertions.

The third run on the same source retained the UserIsActive assertion for
3,600 seconds, but the closed-lid system still transitioned FullWake → DarkWake
ten seconds after launch (12:16:04 → 12:16:14 PDT). It again reached all
surfaces and rejected the same first-context network errors. Evidence is in
`/private/tmp/fix2-census-third/`. A long user-active assertion does not prevent
this clamshell transition. The fourth attempt uses `caffeinate -ims` to prevent
idle/system sleep without requesting a display/user wake.

### Complete census and baseline additions

The fourth unchanged-source census passed at `cf027590` with
`caffeinate -ims npm run ui:census`: all five contexts, all required surfaces,
zero page errors. The report, log and reviewed phone/short-window Hub Ask
captures are preserved in `/private/tmp/fix2-census-green/`. Avoiding the
explicit wake request supports the environmental diagnosis; prior failed runs
remain recorded as failures. No error was filtered and no assertion was relaxed.

The successful report was reduced with the coverage-checked offline importer
to `/private/tmp/fix2-measured-baseline.json`. Only previously absent `hub.ask`
rows for `phone375` and `short1280x560` were added to the Darwin baseline:
respectively one and two truncated labels, with every other numeric defect
counter zero, no collisions, no horizontal overflow and a valid view bar.
Root reviewed both actual captures. All existing surface limits and the
original baseline header provenance remain byte-equivalent as parsed values;
the two additions derive specifically from `cf027590` and the report above.

The fourth tour's power log has no new sleep/wake transition during the run.
Independent Sol review confirmed the two additions exactly match the successful
report, with no other baseline changes. Root `verify:quick`, `docs:check` and
`git diff --check` passed for the baseline/docs freeze; the changed-test selector
had no test files for these data/documentation-only edits. The complete test
corpus follows in the combined gate.

## Combined gate 1 and bounded qualification repairs

The full Node 24.20.0 gate on frozen `f2251f35` finished
`GATE_RESULT=RED:e2e-agent-run` in 44m50s. Static verification/build passed
(2m36s); 1,544 unit files passed with 19,559 passing tests and 32 existing skips
(10m06s); all 200 default browser cases passed (9m43s). Agent Run passed 261
cases and failed five (22m26s). Census and bundle budget did not run in that
attempt. The complete log and all five failure traces/screenshots are retained
in `/private/tmp/fix2-gate-1-failures/`.

The failures expand this repair only where source and captured evidence support
a bounded correction:

- CP12 Forget: all data-isolation and cross-tab assertions passed, then a valid
  dirty-tab recovery dialog covered Hub Ask after reload. Test commit `d149f7d5`
  integrated as `4e20be74` waits for that asynchronous offer and closes it through
  its public Close button, retaining the checkpoint. Existing Forget assertions
  and Ask hit-target checks remain. Independent review clear.
- Whole-document geometry: the revision readiness poll repeatedly read and
  serialized the raster and three masks, taking roughly 10 and 9 seconds for
  two samples inside a 15-second timeout. The final UI reported the edit applied.
  Test commit `262d9c20` integrated as `b71a14b8` polls the live revision only;
  every full byte, mask, storage, history, undo/redo and isolation assertion
  remains unchanged. Independent source-ordering and diff review clear. The
  trace alone does not prove final pixels; focused browser qualification follows.
- Jobs Close: the inbox closed successfully, but a background transient document
  restored Hub and its unconditional entry focus stole focus from the launcher.
  The isolated `ux-projects` lane owns both Hub and ProjectDetail entry-focus
  callbacks and their tests. Four controlled unit failures demonstrate stealing
  focus from a connected launcher/dialog. Keep the active-job browser case.
- Initial Ask focus: asynchronous composer creation took 3.2 seconds, beyond the
  opening helper's 30-animation-frame retry budget. The composer became visible
  without focus. The isolated `ux-agent-intake` lane owns a readiness-driven
  opening-focus repair with deliberate-focus and teardown regressions. Keep the
  original browser focus assertion.
- Measured clipping: the revision incremented, but the edit was then deliberately
  rolled back and history returned to zero. Source/trace diagnosis is ongoing;
  do not replace the undo assertion with a wait that hides a rolled-back result.

The two committed browser-readiness changes passed lane `verify:quick` under
Node 24 (no Vitest files selected for Playwright-only changes). Root owns all
focused browser reruns, serial integration and the final frozen gate.

### Focused qualification after gate 1

The corrected CP12 Forget case and all four whole-document flip/rotate cases
passed together (5/5) in the real Agent Run browser environment on `b71a14b8`;
log: `/private/tmp/fix2-readiness-focused.log`. Geometry retained the complete
source/mask byte and repeated undo/redo comparisons. The gate power log contains
no sleep/wake transition during gate 1, so its five failures are not attributed
to the earlier census startup transition.

Hub/project focus lane `10901fbe` integrated as `57ac1391`. Hub's mount focus
preserves connected external and dialog controls while retaining same-chrome
editor entry. ProjectDetail's delayed title focus rechecks project, connection,
inertness and current focus ownership when it executes. Four controlled tests
failed on the original source; final focused suites passed 25/25. Quick checks
passed types, lint and 202 affected tests before a final test-only addition,
followed by another 25/25 focused run. Independent architecture review clear.
Reopening Hub with a retained detail may leave focus on its active rail rather
than taking a second automatic jump to the title; explicit card/search paths
retain their title focus. The unchanged Jobs browser file is the next check.

The unchanged Jobs inbox browser file passed 4/4 on integrated `57ac1391`,
including Close during an active batch and launcher focus restoration; log:
`/private/tmp/fix2-jobs-focus-browser.log`. Separate existing Hub/card/search
focus scenarios are being checked for positive navigation behavior.

The clipping failure is a fixture-contract mismatch: uniform `#f0f0f0` cannot
satisfy the approved preset's required contrast increase. Its revision assertion
could pass before the legitimate automatic rollback returned history to zero.
The browser-readiness lane owns a three-band tonal fixture that retains more
than the critic's 1% newly clipped highlight threshold while permitting the
preset's median/contrast checks, plus a wait for the actual passing outcome
verdict before unchanged exact revision/history assertions. Production outcome
policy and automatic rollback remain untouched.

Ordinary Hub/card/search focus also passed 4/4 in the existing default browser
cases on `57ac1391`; log: `/private/tmp/fix2-project-navigation-focused.log`.

Ask opening-focus lane `1bc4cebc` integrated as `3e60c962`. A scoped mutation
observer waits for actual target insertion/visibility instead of expiring after
30 animation frames. It releases ownership on deliberate interaction, focus
change, blur, presentation/inactive cleanup or unmount. The existing modal frame
retains sheet fallback ownership. A controlled delayed composer beyond 35 frames
failed on original source; final shell tests passed 35/35 and quick verification
passed 94 affected tests across four files plus types/lint. Independent read-only
review checked refs, observer scope, cleanup and modal precedence.

Clipping fixture lane `1799dfa1` integrated as `66f1465b`. The 96×96 opaque image
uses 24 rows of `#808080`, 70 of `#b0b0b0`, and two of `#f0f0f0`. All 9,216 pixels
are sampled; the ~2.08% highlight tail exceeds the 1% critic threshold while the
linear-light p01/p99 spread and median can increase. The helper has one caller.
The test waits for `[data-agent-outcome-verdict="pass"]` before the exact commit
checks. It retains the 100% → 0% → 200% critic remeasurement and no-precommit-edit
assertions; Escape restores the preset before approval. Types/lint/quick and
independent source review passed. Focused browser checks follow for both fixes.

Both remaining focused browser cases passed on `3e60c962` (2/2): the unchanged
first-Ask composer focus scenario and the clipping/strength scenario with a
settled passing outcome and one exact undoable edit. Log:
`/private/tmp/fix2-ask-critic-focused.log`. All five first-gate failures now have
bounded reviewed repairs and successful focused runtime evidence; the final
combined gate follows after the documentation freeze.


## Combined gate 2: narrow Inspector focus failure

The full Node 24.20.0 gate on frozen `af400e29` finished
`GATE_RESULT=RED:e2e-default` in 34m30s. Static verification/build passed
(10m30s); 1,544 unit files passed with 19,573 passing tests and 32 existing
skips (19m32s). Default browser tests passed 199/200 (4m28s). Agent Run,
census and bundle budget did not run. The full log and failure trace,
screenshot and error context are preserved in
`/private/tmp/fix2-gate-2-failures/`.

The narrow Inspector case kept focus inside the portaled blend listbox, but
focus did not return to the blend trigger after ArrowDown and Enter. The
unchanged assertion exhausted its 60-second ceiling. Independent source and
trace reviews are diagnosing this failure before any repair or repeat gate.

The power log records clamshell and thermal sleep during the static and unit
stages, ending with FullWake at 13:49:29 PDT. Their elapsed times include those
interruptions. No sleep/wake transition occurred during the default browser
stage, 13:52:59–13:57:27, so the focus failure is not attributed to sleep.


### Narrow Inspector focus diagnosis

The unchanged case passed alone (1/1, 10.5 seconds including setup; log
`/private/tmp/fix2-inspector-baseline.log`). The failed trace nevertheless shows
Normal still highlighted when Enter follows ArrowDown by about 13 ms. Radix
moves arrow-key focus in a deferred timer; the test's listbox-containment poll
was already true before that move. About 50 ms after Enter, the closing menu
starts previewing Dissolve, proving the delayed focus arrives during exit.

A controlled real-Radix regression on `af400e29` holds that callback across
Enter and the closing animation. It reproduces focus remaining on the drawer
instead of the Select trigger. Drawer containment admits only open portals;
the delayed focus in the closed portal is reclaimed. Select then respects that
new connected focus and declines its default trigger restoration.

The isolated intake lane owns a narrow drawer containment helper and a
regression that calls that production helper. Only a connected, explicitly
marked Select listbox may retain focus while exiting. Closed dialogs and
ordinary outside controls remain excluded; Select's deliberate-focus rule
stays intact. The existing browser case will await the actual Dissolve option
before Enter and retain its trigger-focus assertion, with an exact applied
value check. Independent architecture and asynchronous-UI reviews cover this
repair before root integration and runtime qualification.


The production-helper regression confirmed both consequences separately. With
unchanged containment, trigger focus failed. Admitting only the exiting marked
listbox restored focus, but the preview callback still ended at `dissolve`
after close instead of `null`. Select clears its preview at close, then the
late option focus reapplies it while the Select remains mounted. A synchronous
open-state guard is therefore included in Select's preview admission; its
existing close-autofocus policy remains unchanged.


Inspector lane `1f21ae2b` integrated as `f943b52c`. Six focused unit tests passed,
and lane quick verification passed both typechecks, cached lint and 1,382 tests
across 130 affected files. Independent architecture and asynchronous-UI reviews
found no blocker. On the integrated source, all eight cases in the complete
responsive browser file passed in 30.3 seconds, including exact Dissolve
selection, trigger focus, the nested font/menu controls and final drawer focus
restoration. Log: `/private/tmp/fix2-responsive-focused.log`.

All observed combined-gate failures now have bounded fixes and focused passing
evidence. The next full gate runs after this documentation freeze on the
combined source, with the prior failed attempts retained.


## Combined gate 3: reloads and thermal suspension

The next frozen run on `709f046c` passed verification/build in 1m08s and the
complete unit corpus in 4m13s (1,546 files, 19,579 passes, 32 existing skips).
Default browser qualification finished 192/200 in 13m32s, and the gate stopped
red before Agent Run, census and budgets. Evidence is retained in
`/private/tmp/fix2-gate-3-failures/`.

The power log records clamshell sleep at 19:51:15 PDT, repeated thermal-emergency
sleeps, and a 514-second suspension from 19:52:36 to 20:01:10. Independent trace
review confirmed Vite disconnects and top-level reloads in mask History, the
clipping corpus and transform-warp cases on separate worker ports. The first
reloads precede the logged clamshell sleep by several seconds; the underlying
server-disconnect trigger remains unproven. The corpus score failure follows its
failed fixture. Culling startup and masked-warp capture span the long suspension;
local-region startup and the project-analysis dialog failure coincide with the
shorter thermal cycles. No independent source defect was established. All eight
cases later passed unchanged in gate 5; this rejected attempt remains recorded.

## Combined gate 4: native Node crash

The unchanged run on AC power passed verification/build in 53 seconds, then
stopped with `GATE_RESULT=RED:test-parallel` after 33 seconds and 266 completed
unit files. No test assertion failure was recorded. macOS reports show a worker
thread receiving SIGSEGV at address `0x1` inside Node's native package JSON cache
lookup (`BindingData::GetPackageJSON`); npm then propagates the signal. This is
not evidence of a particular product-test failure, and its root cause remains
unknown. No sleep/wake occurred during this attempt. Logs, both crash reports
and the power log are retained in `/private/tmp/fix2-gate-4-failures/`.

Independent review supported one unchanged retry on the same pinned runtime.
Neither the runner, worker pool, timeout policy nor bundle limits were changed.
The native crash did not recur in that retry.

## Final combined qualification

Gate 5 on the identical frozen `709f046c` source completed
`GATE_RESULT=GREEN` in 16m51s, from 20:29:57 to 20:46:48 PDT on 2026-09-27.

| Stage | Result | Logged duration |
| --- | --- | --- |
| Verification and production build | Passed all required static, architecture, documentation, UI, automation, hosted and comment checks | 0m53s |
| Complete unit corpus | 1,546 files; 19,579 passed; 32 existing skips | 3m14s |
| Default Chromium browsers | 200/200 passed | 3m31s |
| Agent Run Chromium browsers | 266/266 passed | 7m31s |
| UI census | All five required contexts and surfaces passed | 1m42s |
| Bundle budget and shape guards | Passed without limit changes | 0m01s |

The report identifies the exact frozen commit and `darwin` platform. The final
power log records no sleep/wake transition during the run. A subsequent
`npm run privacy:inspect:dist` passed against the built standalone artifact.
Gate log, census report/screenshots, power log and privacy result are preserved
in `/private/tmp/fix2-qualification-709f046c/`.

Install-precache gzip is 1,123.57 kB against 1,126.00 kB; on-demand Agent Run is
638.68 kB against 642.00 kB. These remain tight existing budgets; no ceiling was
raised. Existing skips were not changed. Local Chromium qualification does not
claim live-provider, production Cloud, native-device accessibility or deployed
release qualification. Opaque object-valued raw journal fields remain outside
the scalar History repair.

The final closeout changes only this specification and PLAN; per-commit quick,
documentation and diff checks cover that documentation commit. The full gate
is not repeated for prose-only closeout. FIX2 remains local, and the UX heartbeat
remains paused.
