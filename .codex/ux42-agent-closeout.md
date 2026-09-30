# UX42 — Agent Run Closeout

## Owner direction and scope

The owner now asks: “okay we're close to done; get to a stopping point and do
testing / fixing.” Testing is authorized again. New feature work stops and the
improvement heartbeat is PAUSED. Read AGENTS.md, PLAN.md, UX37–UX41 and the
repository's verification, bundle and browser playbooks. Use the existing
agent-engine-ux worktree; main stays at qualified 5a941a46 until landing.

Product baseline d9e629c4 contains UX37 mixed-goal refusal, UX38 fresh-goal
presentation recovery, UX39 continuation context/plan labels, UX40 continuation
focus and UX41 preview-cancellation recovery. UX37's earlier gate was interrupted
by Stop; UX38–UX41 had source review only. None is yet fully qualified together.
Finish the already-started UX15/FIX2 plan archive, then freeze the combined tree.
An archive patch initially landed in primary by mistake; root copied only its
owned docs changes into this worktree and restored primary to clean 5a941a46.

## Verification and ownership

Use pinned Node 24.20.0 / npm 11.16.0, with the hosted/agentic build flags unset.
Root owns integration, this record, PLAN and commands that mutate dependencies or
commit state. One verifier runs selected regressions with full logs; reviewers
stay read-only. No product edits while tests run. If a failure needs a fix, stop
the relevant test process, assign one writer, review and rerun the affected check.
Keep exact commands, runtime, source SHA and failures in local evidence.

Run the accumulated planner, Workspace local-planner/continuation/goal-composer,
status and plan-review focused suites. Then complete verify:quick and dependency
preparation, commit the reviewed candidate and run one shared npm run gate on the
frozen combined tree. The shared gate owns complete units, editor and Agent Run
browsers, viewport census and unchanged bundle limits. Follow with built privacy
inspection, owned dev smoke and process cleanup. Separate native/manual and live
provider checks from automated evidence. Preserve any interrupted or failed logs.

Fix actual qualification failures without weakening assertions, widening authority
or raising bundle limits. No new feature work or live paid provider calls. After
qualification, land locally with exact source parity, document the results and
leave both checkouts clean. The owner's subsequent “push to main when done”
authorizes a normal main push after qualification. Verify remote ancestry before
publication and the remote SHA afterward. The heartbeat remains paused.

## Deferred discovery, outside this frozen scope

Read-only UX42 discovery stopped when the owner requested closeout. Two source
findings remain future work unless qualification establishes a related blocker:
manual Prepare's null continuation can restore focus despite a newer connected
control, and result settlement controls remain enabled while an opted-in local
planning example is saving, so repeated activation can show an ineligible status.
No runtime reproduction or implementation is claimed for either finding here.

## Preflight evidence

Pinned npm install succeeds with package-lock unchanged at
4af503f626e6225eca35fdf164400000e424ec103d8024fee272fd3fe75b10f4.
The eight selected suites pass 417 tests in 13.37 seconds on Node 24.20.0 /
npm 11.16.0 / zlib 1.3.2.1-motley-42c2f19. Logs, command and runtime are under
/private/tmp/ux42-closeout/. The existing native continuation case now activates
Continue with Space and checks the retained goal is focused and in view. This
assertion will run in the shared Agent Run browser gate; no new case is added.
The archived UX15/FIX2 body has exact transformed parity at SHA-256
f9f6e501860b441de4a260ce76d15c27c9b5dc0e224dc9a3b4fd92689f8ace06.

## Closeout repair

Independent combined review found that UX41's quiet stale-capture catch could
leave a fresh workspace preparing after a document replacement or goal edit.
Two delayed-capture regression tests fail against the original behavior; the
red log is retained as preview-cancel-red.log under the evidence directory.
The catch now settles only a mounted workspace's remaining preparing stage and
preparing status, preserving newer statuses and the existing finally cleanup.
It adds no timeline, recovery, accounting or authority changes. Both regressions
assert no stale preview, consent, execution or provider request, preserved
document/goal state, and a usable fresh Prepare path.

The repair passes three focused files / 154 tests on the pinned runtime; see
preview-cancel-focused.log. The owned review diff SHA-256 is
63ec68af4efc7d91831803ecbd4c81c75943180ee2c41ee5cfb34175406bd2ce.
Independent final source review clears the repair and combined UX37–UX41 seams.
The production preflight build and unchanged bundle limits pass: entry 214.70,
boot 551.54, install-precached 1123.64, Agent Run 641.70 and non-Agent on demand
349.73 kB gzip; Agent Run retains 0.30 kB under its 642.00 kB cap.
The complete frozen-tree gate and browser assertion remain pending.
