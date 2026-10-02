# UX212 — Filtered Project Return Focus

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md and UX14.
Date: 2026-10-02. Baseline engine 53a26b887c7eea282a48365f1c39ad7838b1b849,
clean codex/agent-engine-ux; intake is clean and root-owned. Qualified main
b2ddd3c1 stays fixed. The owner defers all executable acceptance and new test
material until the end. Work remains local; publication is deferred.

## Evidence and goal

ProjectHub search scans the whole project corpus (ProjectHub:200–206), and
activation selects the result without changing the retained color filter
(:276–277). ProjectsSection's return effect (:466–486) searches only the exact
card. A project hidden by that filter has no card, leaving both return refs
pending. visibleProjects is recomputed each render, so later renders can retry.
Changing a selected project's color can produce the same absent return card.
This is source evidence; native focus behavior has not been exercised.

Goal: consume that missing-card return once and offer a currently visible local
destination when native focus is unclaimed. Preserve the user's filter and any
connected control's focus, including disabled controls. Preserve the existing
exact-card return and explicit deletion-empty Create routes.

## Ownership and suggested contract

The isolated intake writer owns only src/ui/hub/ProjectsSection.tsx after root
creates a branch from the indexed approval receipt and explicitly grants it.
Root alone owns engine source and all records. Other discovery lanes are
read-only. Independent final architecture, adversarial/readers and matching UX
GOs on the indexed spec precede source. Actual frozen three-role CLEAR precedes
source commit, followed by serial import and combined source/records review.

1. Keep the existing passive effect, one cancellable animation frame and its
   enqueue eligibility read of both refs, followed by the late project-ID read
   at frame execution. Add one DOM ref to the
   existing section wrapper. Do not capture the claim at frame enqueue or add
   a layout-effect drain, retry, timer, poll or deferred focus debt.
2. Preserve the existing exact-card route and explicit deletion-empty Create
   preference. Only a non-null project ID whose exact card lookup misses enters
   the new fallback. Capture that ID locally and clear both pending refs before
   any fallback guard or focus. Success, refusal and unavailable destination
   consume the attempt; no post-focus cleanup may erase a synchronous new claim.
3. Require the same connected local section root, a committed grid/filtered-empty/
   empty branch, current hubProjectId null, active Projects section, and fresh
   fresh useEditorStore.getState().hubOpen and canonical projects/remoteProjects array identity equal to this render's
   arrays. Reject intervening Library publication. The captured project must
   still exist canonically; removed-project routing remains the explicit
   deletion producer's responsibility.
4. Require a foreground owner document and visible root/destination; reject
   hidden/inert/inactive roots or targets. Preserve every connected native
   focus owner. Only null, disconnected, body or documentElement focus permits
   fallback. Query only the local section: first current project-card button,
   then filtered-empty Show All, then existing first-project or toolbar Create.
   Try one eligible destination once; catch focus refusal. Do not change filters,
   reveal hidden projects, broaden old routes, retry or retain the attempt.
5. Deletion ordering is binding: libraryStore.deleteProject:709–718 removes the
   project and clears selection in one publication; ProjectDetail:640–641 calls
   onDeleted/onBack later. Keep late-read ordering so that replacement claim
   survives. Existing ProjectsSection.test.tsx:270 requires header Create after
   the final Red project is deleted even when Blue becomes visible. Keep
   projectDeletionFocusTarget's next/previous selection and exact-card reader
   projects-browser.home-library.spec.ts:138 unchanged. No mandatory reader
   migration was found during discovery; final independent review confirms.
6. Cost: one existing editorStore import, one DOM ref/binding, bounded local DOM queries and currentness/focus
   guards, retirement of two existing primitive refs. No new module boundary, state,
   effects, listeners, copy, storage, authority or resources. Hub residency and
   fixed bundle limits stay unchanged; emitted cost is unknown. Preserve exact
   pixels/algorithms, data, History/Undo, consent, Stop, provider boundaries and
   resource accounting. Rollback only the new ref/binding and missing-card branch.
7. Falsified premises require a dated DEVIATION in this spec and renewed GOs
   before reliance. No reader/test/assertion/fixture/config/package/generated
   changes or new acceptance material. Tests/checks/type/lint/docs/whitespace/
   builds/browser/server/install/gates are deferred; all Git mutations bypass hooks.

> **DEVIATION (implementation, 2026-10-02):** Independent indexed architecture
> falsifies two suggested premises before source. ProjectsSection has no
> editorStore import, while CanvasView's Hub mount follows hubOpen; a close
> publication can precede its committed unmount. Connected/visible local DOM
> cannot prove fresh Hub-open ownership. Add the existing useEditorStore import
> and a fallback-only fresh hubOpen check; the already-present editor graph
> remains resident and emitted cost remains unknown. The existing return effect
> late-reads only project ID, with both refs serving enqueue eligibility.
> Retain that exact timing and the null-ID Create route rather than adding a
> late empty-action refusal. Only the new missing-card branch clears both refs
> before its guards/focus. Renewed final three-role GOs precede reliance.

## Deferred acceptance and report

Unwritten/unrun: native Search → hidden project → Back/Escape, selected-project
color changes, grid/filtered-empty destinations, connected competing and disabled
focus, hidden/inert/inactive document, intervening publication, synchronous
replacement claim, explicit deletion focus/filter reconciliation, native speech,
responsive fit, typing and emitted cost. At the owner-authorized frozen end,
AGENTS's shared gate includes typecheck/build/vitest/both Playwright suites,
automation:check, automation:artifacts:check and docs:check. Report exact indexed,
actual and combined receipts, ownership return, diff/cost/readers/deviations,
local commits and deferred limits. Source review never implies native/runtime/
typing/emitted/landing or publication qualification.

## Final corrected indexed receipts (2026-10-02)

Independent architecture, adversarial/readers and matching UX return final GO
for corrected f2f9c8c3; spec/product stay identical in records-only 27f03034.
No further correction or mandatory reader migration. Fresh Hub-open check and
native late project-ID timing address the dated deviation. Root records approval
before granting isolated sole ownership. Actual frozen three-role review precedes
source commit/import; every native/type/emitted/end acceptance remains deferred.

## Actual source and serial import receipts (2026-10-02)

Isolated sole writer returns ownership at approval 7c3eba9d with one product
+44/−1. Independent actual architecture, adversarial/readers and matching UX
return CLEAR. No correction or mandatory migration. Existing timing/exact/null-ID/
delete routes stay exact; only missing non-null card retires refs before fresh
Hub/Library/root/branch/existence/foreground/visibility/native-focus guards.
Local eligible card/Show All/Create receives one caught attempt with no later
cleanup. Cost one existing-store import/ref/binding, transient candidate refs,
queries and style/layout reads; no new scheduling/state/resource/authority,
emitted unknown. Root commits isolated deb840d6 and serially imports 317742e47;
exact ProjectsSection comparison is empty. Both checkouts are clean/root-owned.
Every native/type/emitted/end-gate acceptance remains deferred.

Combined source freeze is 317742e47d5facfc64cb4d6f1e2762b98e0047a0. This round
changes two products +52/−2 versus 53a26b88. Total pending scope is twenty-five
products +513/−173 versus 9de9f76d; broader scope is twenty-one +487/−168 versus
9250a7e1. Earlier twenty-three products remain unchanged; ProjectsSection and
ColorPanel carry the intended additive changes. Combined independent review
follows. Main remains clean at b2ddd3c1; all qualification/publication deferred.

## Combined review receipt (2026-10-02)

Independent combined architecture returns SOURCE CLEAR at immutable 317742e47:
complete two-product update +52/−2, earlier twenty-three products unchanged,
exact isolated Hub comparison empty, aggregate counts as recorded. The Hub
fallback composes with UX200 import-owner/Stop/lazy-detail behavior and the
existing deletion producer; Color remains the approved scoped cancellation.
No correction or behavioral migration. Independent closeout records review is
CLEAR at 27f46ea5. Root appends these receipts with source frozen; final appended
records review precedes records-only local checkpoint. Every native/type/emitted/
end qualification and publication remains deferred; main fixed, loop ACTIVE.
