# UX25 — Failed Plan Step Recovery

Date: 2026-09-28
Status: complete — frozen gate green; publication remains local
Baseline: `1200b431ef7d5eedc19a6d91f62b029a2aa783fa`
Checkout: attached `agent-engine-ux`, branch `codex/agent-engine-ux`.

## Evidence and intended behavior

Source review identifies a reachable hypothesis: an approved provider plan can
select all, then propose a document exposure adjustment. Plan matching advances
the second step before execution. The adjustment executor refuses a live
selection without changing the document; the run may continue, while the plan
still appears complete. A following completed response could therefore receive
completed-plan review relief using the preceding selection's visual evidence.

Prove the mounted sequence before changing production code. A refused edit must
not consume a completed plan step. Preserve the failed attempt and its cost;
only a proven successful action can support completion. The exact recovery
semantics will be recorded after independent architecture and safety review.

## Scope and invariants

- Bounded ordinary run plan-cursor recovery after a proven uncommitted refusal.
- Preserve actual mutation accounting, failed journal entries, provider turns,
  fixed budgets, persisted policy, Stop revocation, exact document identity,
  History/Undo and provider boundaries.
- Use the existing exact checkpoint and cursor-restore contract if its safety
  requirements hold. A stale or changed document/cursor must fail closed.
- No stop-list expansion, protocol change, new execution authority, generic
  retries, dependency change or bundle-budget increase.
- Do not fold in the independent terminal continuation layout finding: eligible
  runs currently show Continue plus a disabled Ask control. That remains a
  separate presentation follow-up with no claimed functional blockage.

## Ownership and verification

One writer per checkout, serial integration. Root owns scope/index/PLAN and
landing records. Architect and reviewer validate the trigger and bounded
repair read-only. One builder owns implementation and focused regressions after
root releases the checkout. Verifier owns the final frozen gate.

- Capture a behavioral baseline red at the settled plan outcome. Fixture/type
  failures are separate diagnostics, never proof of the product defect.
- Prove a first committed step remains one mutation/history entry, the refused
  final step does not complete the plan, and a subsequent finish requires review.
- Check exact-state recovery, unchanged consent/Stop and successful-plan behavior.
  Select browser acceptance from the actual affected path after reproduction.
- Pinned Node 24.20.0/npm 11.16.0 for checks; quick before each commit and docs
  check for documentation changes. Never edit during browser or gate execution.
- Final combined frozen tree: npm install, one shared npm run gate, standalone
  privacy inspection and own local dev/HTTP smoke. Preserve failed evidence.
- Docs-only closeout, executable parity, local main fast-forward and main quick.
  Keep publication local.

Scratch evidence: `/private/tmp/ux25-qualification/`.


## Cursor recovery refinement

The real admit → approve → evaluate transition clones its nested step array and
budget while preserving the plan's outer transition. The former repair helper
therefore refused every genuine captured advance by comparing those nested
object identities. Recovery keeps the exact captured outer post-advance object
and now verifies the closed one-step transition field by field: plan markers,
document/run bindings, metadata, optional step-key presence, every step value,
and all three budget fields. A forged or stale checkpoint still stops the run;
no cursor, grant, budget, mutation, receipt, or provider turn is rebuilt.

Evidence: the original helper returns `null` for the real transition at
`/private/tmp/ux25-qualification/builder/repair-cursor-real-fixture-baseline-red.log`.
The refined helper accepts it and rejects forged current-state variants at
`/private/tmp/ux25-qualification/builder/repair-cursor-forged-current.log`.


## Final evidence

The mounted provider-plan regressions reproduce both final-step routes on the
original workspace: a rejected selection-bound exposure and consented feedback
on that same final step each accepted the next `finish` response as completed.
The repaired workspace keeps each next response behind ordinary review while
retaining the successful selection and its single History entry. The former
feedback fixture that appeared green never reached the final step and is kept
only as a diagnostic, not product evidence.

The browser repeats the native selection → refused exposure → finish route and
shows the final `Approve` card after one selection mutation. It preserves the
same document identity, active layer, one revision and one Undo entry.

Final logs: `/private/tmp/ux25-qualification/root-two-routes-baseline-red.log`,
`/private/tmp/ux25-qualification/root-mounted-final.log`, and
`/private/tmp/ux25-qualification/browser/failed-final-plan-step-browser-v2.log`.
The review screenshot is
`/private/tmp/ux25-qualification/browser/failed-final-plan-step-review.png`.


## Final review refinements and freeze

Implementation `35caabe9` has clear independent source review. Root then closed
the remaining execution-policy producer coverage using a locked active layer:
the approved final exposure matches the plan but is refused by the real policy
classifier before its executor runs. The preceding selection remains the only
mutation. `policy-route-baseline-red.log` proves the old workspace finishes
instead of pausing; the final fixture asserts the rejected no-side-effect journal
row and exactly one executor call. This closes the review's coverage gap.

The earlier executor and feedback cases both fail on the original workspace
with expected `paused`, received `finished`, in `root-two-routes-baseline-red.log`.
Feedback must tighten Ask after plan admission while the final response is
pending: an initially Ask-governed step cannot enter that approved plan. Earlier
non-discriminating and blocked fixtures are retained as diagnostics. Root took
the writer slot to correct this setup, then serially returned it for browser
implementation. No overlapping writer or server edits occurred.

The real browser screenshot exposed a current-state copy mismatch: a pending
proposal review inherited the previous failed step's red Failed frame. A narrow
presentation rule now gives paused `proposal-review-ready` or `plan-review-ready`
its current Waiting for you frame and polite live region. Other failures retain
their alert treatment. The previous failed step remains in the journal and
receipt timeline. Both new status cases fail before the refinement in
`status-review-baseline-red.log`. The safe-stop message names the actual
Prepare Exact Preview action; a mounted check proves the retained goal is
editable and preparing changes no document, History or provider-call count.

Final focused suites pass 118 tests across three files in 15.06 seconds
(`focused-final.log`). The native browser case passes in 11.2 seconds
(`browser-final.log`), now checking current waiting status and the retained
failed journal row as well as exact native state. Its runner-owned screenshot
is copied to `browser/failed-final-plan-step-review-final.png`; the committed
test uses `testInfo.outputPath`, with no machine-specific artifact destination.
This browser check ends at pending approval; it does not claim a new explicit
Stop/Undo sequence or a live external provider run.

## First gate and recovery-test correction

The first frozen gate on `01716a17` stopped at Agent Run browser coverage:
verify/build passed, 1,549 unit files passed (19,717 tests and 32 existing
skips), and 200 editor browser cases passed. Agent Run had 269 passes and one
failure in the existing injected geometry apply-failure case. The gate took
15m28s; census and bundle checks were not reached. This is a failed gate, not
qualification. Its full log, trace, screenshot and error context are retained
under `first-gate-01716a17/` in the scratch evidence directory.

The unchanged geometry case passes on baseline `1200b431` in 15.3 seconds and
fails on candidate `01716a17` at its historical Failed-frame assertion (27.4
seconds for the test). Both isolated commands use Node 24.20.0, the Agent Run
Playwright config and `E2E_PORT_BASE=5400`. The candidate is already paused at a
fresh proposal review, so its current Waiting for you frame intentionally
outranks the preceding execution failure. This is a test-oracle mismatch caused
by the reviewed status change, not a pre-existing failure.

The corrected case observes both states separately. The second provider request
must retain the failed `resize_canvas` execution, `sideEffect: none`, exact error
codes and unchanged revision; the current review must be waiting, use a polite
status region and show Approve. The original exact GPU source/mask bytes,
dimensions, revision, Undo count and clean isolation assertions remain intact.
This proves the failure occurred and recovery completed, instead of depending
on a transient failure frame. The corrected case passes in 15.2 seconds.

Logs: `geometry-baseline-original.log`, `geometry-candidate-original.log`, and
`geometry-candidate-journal.log`. The isolated candidate failure artifacts are
also retained in `geometry-candidate-original-artifacts/`. A new frozen shared
gate passes as recorded below.

## Frozen qualification and local landing

Frozen `d5307eacffe222e03aca35fcb2ecb6de39dc9e71` passes the complete shared
gate under Node 24.20.0 / npm 11.16.0 in 17m10s. No tracked file changed during
qualification. The gate was rerun only after the first failure was preserved,
reproduced on baseline and candidate, and corrected with independent review.

- Verify and production build: 54 seconds.
- Complete unit corpus: 1,549 files, 19,717 passed and 32 existing skips; 3m19s.
- Editor browser suite: 200 passed; 3m35s.
- Agent Run browser suite: 270 passed; 7m37s. This includes refused final-step
  review, exact GPU restoration after a failed apply, and quarantine when both
  apply and rollback fault.
- Five-viewport census: PASS; 1m44s. Existing color-panel improvement notices
  remain outside this slice and are not attributed to it.
- Bundle limits and shape guards: PASS; one second. No limit changed.

Gzip sizes are entry 214.64/340 kB, boot 551.50/700 kB, install-precached
1123.65/1126 kB, Agent Run 640.95/642 kB and other on-demand 349.75/356 kB.
Standalone privacy inspection passes. The owned dev server returns HTTP 200 and
2,601 bytes, then stops; port 5499 has no listener. An initial smoke wrapper's
reserved-shell-variable error occurred before its HTTP request; the corrected
request succeeds against the same server. This diagnostic is not a product failure.

Independent source, geometry-oracle and visual reviews are clear. ADR 0068 §2
records the measured 22-port Workspace seam, retaining exact identity/Stop
wiring in the coordinator while the closed transition proof stays in
`agentRepairPlanCursor.ts`. The measurement uses the same pinned runtime and is
retained in `closure-ports.txt`. No live external provider, hosted qualification
or separate agentic artifact suite is claimed.

Durable evidence is on the primary checkout under
`.artifacts/test-results/ux25-qualification-d5307eac/`: both full gate attempts,
baseline failures and fixture diagnostics, focused logs, failure traces, review
screenshots, closure measurement, review summary and census report. This final
closeout changes only documentation. Local main receives the same executable
tree by fast-forward and runs its quick check; `landing.txt` records the actual
refs, executable parity and clean status. Nothing is pushed or deployed.

The heartbeat continues. The next scoped candidate remains the terminal
continuation presentation: when `availableContinuationSeed` exists, show its
enabled Continue action without the redundant disabled generic Ask action and
detail. Keep Clear, receipts, History, status, the retained goal and fresh
preview/consent behavior. This is read-only planning, not an implemented change.
