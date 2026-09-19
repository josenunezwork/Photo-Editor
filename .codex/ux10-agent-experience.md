# UX10 — Agent experience clarity

Read `AGENTS.md`, `PLAN.md`, `docs/agents/automation-contracts.md`, and
`docs/agents/e2e-discipline.md` before implementation. This round starts from
`548b885c` on 2026-09-19. Root integrates in
`/private/tmp/pe-agent-experience-20260919`; each writer has a separate worktree.

## Evidence and goal

The owner asked to improve the agentic UI/UX with root retaining design judgment
and bounded Terra, Sol and Luna assistance. A browser review at 1280 × 720 found:

- Ask is the default entry, while Agent Run is hidden in Advanced Details.
- Agent Run repeats its introductory description above the prompt. Pace's raw
  radio labels wrap into uneven rows; the action begins around y=527.
- With no document, the on-device blocker asks to add "this document" to Library.
- A protected focus handoff can leave a waiting decision without a visible route
  back to it (`focusHandoff.ts`, `kept-typing`).
- The output disclosure repeats its sentence inside its details; terminal
  outcomes and their actions lack a single visual grouping.

The goal is a clearer route, a calmer first screen, and an obvious next action
when a result arrives, preserving the existing execution and consent contracts.

## Ownership

1. Intake: `GoalComposer.tsx`, `run/AgentRunIntakeRegion.tsx`,
   `run/AgentRunWorkspaceHeader.tsx`, `run/AgentRunRegion.tsx` where needed,
   dedicated presentation copy and their tests. Keep the prompt, same three pace
   values, one primary action and visible pre-submit consequences. Make Pace
   choices equal, keyboard accessible targets of at least 44 px. Indicate an
   admitted step list and show Look's missing-document explanation.
2. Focus: `workspace/focusHandoff.ts`, a small waiting-decision notice/hook,
   its tests, and minimal `AgentRunWorkspace.tsx` wiring. Preserve stable focus
   handles, text caret and nested modal ownership. Clear stale notices; clicking
   the notice only navigates to the current decision and never accepts it.
3. Outcomes: `autopilot/AutopilotPanel.tsx`, `autopilotCopy.ts` and their tests.
   Group factual terminal messages with existing actions, preserve all outcome
   distinctions and Stop, and remove repeated idle disclosure text.
4. Ask navigation: the Creative Partner host/frame and dedicated copy/tests.
   Expose the existing guarded Agent Run handoff visibly; preserve its session
   ending explanation and every commit/uncertainty guard. No default-route change.
5. Steps: the pre-run Steps surface's presentation and tests. Add an explicit
   return to the request that preserves its checked draft and restores focus;
   root wires the close callback in the workspace after the focus lane.
6. Root: correct the no-document blocker after integrating the focus lane;
   new browser regressions, this record, indexes, PLAN, changelog and manual.

Writers must not edit a sibling's files or the integration checkout. New code
in a deliberately large file uses a satellite with at most 12 closure ports,
or documents its measured seam price under ADR 0068. No source moves planned.

## Constraints

- No new agent authority, provider transport, persistent setting or permission.
- No automatic pace change or run submission. Mark, Steps, Keep/Undo, Stop,
  checkpoints, recipient sharing, budgets and checked execution stay intact.
- Preserve exact pixels, original/output distinction and undo history.
- Use existing theme tokens, copy modules, accessible names and keyboard rules.
- Do not raise bundle limits, weaken assertions or run billed provider calls.

## Verification

Each lane runs `npm run verify:quick` and meaningful focused component tests;
test new behavior against its unfixed variant when a regression is claimed.
Root reviews and integrates serially, then checks the local UI at desktop and
phone sizes, keyboard flow, no-document state and a provider-free run. Run the
focused browser regression and `npm run gate` once on the combined frozen tree
using Node 24.20.0, recording actual completion and any failures. The gate owns
static checks/build, the full unit corpus, both browser suites, census and bundle.

## Outcome

Implemented through five exclusive Terra worktrees, Luna source discovery, Sol
architecture and two independent Sol reviews. Root retained visual judgment and
serial integration. The baseline main checkout was clean and matched origin at
`548b885c`; no old local branch contained an unfinished product feature to recover.

Lane commits: Steps `bef43d20`, intake `0cfa8a00`, outcomes `1689a50f`/`1c69f90c`,
focus `1868bb02`, navigation `7c946bca`/`a5e893b6`. Root wired the canonical focus
and description IDs, corrected no-document copy, moved the Steps return above its
form, made the native radio targets at least 44 px, and repaired opening Steps to
focus and reveal its host. The existing checked procedure remains mounted when
hidden, so returning does not discard admission or grant new authority.

Review corrections: preserve waiting reviews that arrive under a nested dialog;
announce the notice politely; keep StrictMode effect replay from disabling later
scheduled focus; show an adjacent truthful committing/uncertain navigation reason;
keep future request wording out of factual outcome cards. The navigation switch
is quiet and precedes the capability primer within the existing scroll body.
The proposed new confirmation dialog was deliberately excluded; session disposal
and default Ask routing keep their existing semantics. Satellite notice has two
hook inputs; no large-file extraction or authority change was needed.

Scoped evidence on Node 24.20.0: combined quick checks passed (26 files / 491 tests
before the final Steps focus change). Provider-free Playwright passed all five
cases in `intake-clarity` and `autopilot-pauses`: 1280 × 720, 390 × 720 and
390 × 420, native-radio keyboard selection and hit targets, accurate no-document
blocker, request/step preservation and zero model requests during reviewed pauses.
The new host-focus assertion first failed on the unfixed Steps callback at
390 × 420 (inactive host), then passed through the real opener. The focus lane's
protected-typing mutation made all three original notice regressions fail.

Root browser review confirmed the Ask route is initially reachable at desktop
and 390 × 720. The 390 × 420 layout uses the existing scroll body; it does not
claim every control fits on one screen. Manual checks preserve existing recovery
checkpoints. Native VoiceOver, physical touch and live model quality are not
newly qualified. The first frozen gate passed verify/build, then root stopped it
during the unit corpus after manual inspection caught an outer-editor scroll
shift on Steps opening. The final focus target is the small Steps heading with
nearest scrolling; browser checks also pin the unchanged outer scroll and header
geometry across open/return.

The next gate passed verify/build, all 1518 unit files (19144 passed, 32 skipped),
and 175 default browser cases, then failed five of 258 Agent Run cases. Three
assertions retained old introduction/blocker/focus expectations; their behavior
checks remain intact and pass against the current intake. Two region failures
exposed a request-lifetime defect: derived canvas status republished a gateway
wrapper, aborting the ring request and restoring the phone modal over its review.
The hook now owns its request by the stable command and exact document object.
Staged regions also bind their exact document at synchronous publication, so a
same-size replacement cannot receive an old ring. Goal/source/selection changes,
provider loss, dismissal and unmount still revoke the request.

Evidence: the new wrapper-identity unit fails against the unfixed hook; 151
focused unit tests pass after correction. Four provider-free browser cases pass
for desktop acceptance, phone acceptance, phone dismissal and same-size document
replacement. Removing only the exact document publication guard makes the new
browser regression fail with an incorrectly published selection; the guard was
restored automatically. The phone case now checks that peek and an operable
canvas persist after pointer-up, before accepting exactly one History entry.
## Final landing receipt

Frozen source `6d1264f9`, Node 24.20.0, `npm run gate`:

- Verify/static checks/production build: green, 57 seconds.
- Complete unit corpus: 1518 files, 19148 passed, 32 skipped; 3 minutes 24 seconds.
- Default editor browser suite: 175 passed; 3 minutes 22 seconds.
- Agent Run browser suite: 259 passed; 8 minutes 7 seconds.
- Five-viewport UI census: PASS, no differences from the committed macOS baseline;
  2 minutes 34 seconds.
- Bundle/shape/WASM/precache checks: green with unchanged caps. Entry 207.48 kB,
  boot 542.79 kB, install-precache 1111.12 kB, on-demand Agent Run 631.11 kB,
  other on-demand 346.54 kB gzip.
- Final line `GATE_RESULT=GREEN`; total 18 minutes 26 seconds.

Receipt log: `/private/tmp/ux10-gate-qualified.log`. Final precommit quick checks
also passed (27 files, 451 tests). The remaining commit only records these
results in documentation; product source remains the qualified source. Delivery
is a local main fast-forward. No remote push is part of this task.

Follow-up investigation from review, not a newly reproduced failure: the semantic
candidate acceptance path reads its latest callback after asynchronous token
consumption. A redraw during that await deserves its own bounded race regression;
the verified raw-ring lifetime and exact-document fixes do not alter that path.
