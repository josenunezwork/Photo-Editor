# UX54 — Stored Review Handoff

Read AGENTS.md, PLAN.md and UX52–UX53. Reuse the attached agent-engine-ux
worktree at clean local 7ec3b962. Root is the sole writer; independent GPT-6.1
Sol specialists own read-only architecture, product and adversarial reviews.
The owner continues tasteful UI/UX until Stop and says not to test until the
end. Defer all tests, quick/type/lint/docs checks, builds, browsers, servers,
smoke, installs and gates. Keep qualified main b2ddd3c1 unchanged; this slice
remains local.

## Source evidence and accepted scope

History mounts comparison whenever compareOpen and the current compareResult
are both truthy. Its lazy fallback leaves native controls available. A pending
A/B comparison can become B/C after a checkbox change, revive after Refresh
removes A and a later choice fills the pair, or interrupt detail navigation.
The Compare toolbar also remains available in detail: either held viewer can
be followed by the other viewer or Delete/Clear. Late loading can then mount
the older viewer over the newer review, including confirmation's safe Cancel.
These are supported source scenarios; runtime reproduction is deferred.

Retire the existing comparison flag synchronously in load, openDetail,
closeDetail, toggleCompareSelection, openReplay and openConfirm. Existing
mode toggling already retires it. Clear the replay id in the explicit Compare
gesture and openConfirm. This is an exact handoff between the two existing
viewer states; add no state, ref, hook, timer, cancellation mechanism or generic
modal manager. Keep setters outside the functional selection updater. A lazy
module may finish loading, but cannot revive a retired request itself.

Preserve choices, UX53 pruning and selection age, chronological comparison,
fresh explicit opening, loaded-dialog dismissal, loading status and native
focus scheduling. Move the unchanged comparison loading sentence into the
existing comparison copy module so fixtures share it. Keep receipts, Copy's
pending lock, Downloads, goal handoff, confirmation/delete semantics, storage,
History, Undo, consent, Stop, providers, resources and fixed budgets intact.
The panel is outside ADR 0068's large-file set. Pending removal across store
replacement remains the separate concern recorded in UX53.

## Ownership and deferred acceptance

Root owns the existing viewer-state/gesture seams, comparison copy binding,
existing compare/replay fixtures, changelog, this spec/index and PLAN. All
three independent source designs support these exact retirement sites.

Prepare held comparison assertions for third-choice substitution, untick and
retick of the same choice, detail navigation in both directions, and Refresh
that removes then refills the pair. Include same-id reconstruction and store
replacement with visible returned-entry witnesses. After release there must
be no stale loading notice or dialog; a fresh Compare must use the current
pair. Prepare held Compare → Replay and held Replay → Compare independently,
plus each viewer → confirmation with cancellation. The newer modal remains
the only requested viewer, and fresh reopening still works. No storage action
occurs merely from opening or canceling review.

At the authorized end, run prepared fixtures and existing History seams;
inspect native focus after choice/navigation changes, safe Cancel, fresh
Compare/Replay, Escape and loading announcements; then run the shared frozen
gate with unchanged budgets. Preserve lazy-import/source-copy readers. All
acceptance is unrun. Last qualified Agent Run headroom was only 0.29 kB;
current runtime behavior and bundle fit are unknown.

## Local candidate and source reviews

The existing Compare flag now retires at the six reviewed admission sites.
Explicit Compare clears Replay, and confirmation clears both requests. No
new state or execution surface is added. The comparison loading sentence is
unchanged in the existing comparison copy module.

Prepared fixtures establish pending loading before changing choices, both
navigation directions, missing-target refill, same-id Refresh and store
replacement. Fresh comparison checks distinct chronological turn-axis values.
Reciprocal viewer fixtures retain the newer real dialog after old loading
settles. Confirmation fixtures hold safe Cancel focus through release, cancel
without storage calls, preserve choices and require fresh reopening. All
assertions are unrun.

Independent architecture, product and adversarial source reviews are CLEAR.
They traced request admission, pure selection updates, late lazy completion,
preserved load/action/clipboard/focus boundaries, unchanged source readers and
meaningful fixture witnesses. The qualified runner's file isolation supports
the independent gate ownership; no dynamic cache or behavior claim is made.
Store replacement still retires at the existing load-effect boundary. The
prepared rerender case does not prove that old content can never render before
that effect runs.

No tests, checks, builds, browsers, servers, installs or gates ran. Native focus,
effect timing, modal behavior, fixture execution and emitted bundle fit remain
deferred; this local candidate is unqualified.

Product, fixtures, copy binding and changelog staged diff SHA-256:
9bc05b53a7db49028422da01f708bb8030df98e7480811a46b2dd2e8b37f98de.
