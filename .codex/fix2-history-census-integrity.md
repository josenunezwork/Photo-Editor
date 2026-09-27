# FIX2 — Stored History and UI Census Integrity

Date: 2026-09-27
Status: in progress; testing authorized by the owner
Baseline: `4069873156e5d71ee43775b6b06c3f576e720914` on `main`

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
