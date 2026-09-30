# UX53 — History Compare Selection

Read AGENTS.md, PLAN.md and UX50–UX52. Reuse the attached agent-engine-ux
worktree at clean local af269484. Root is the sole writer; independent GPT-6.1
Sol specialists are read-only. The owner continues tasteful UI/UX until Stop
and says not to test until the end. Defer all tests, quick/type/lint/docs checks,
builds, browsers, servers, smoke, installs and gates. Keep qualified main
b2ddd3c1 unchanged; this candidate remains local.

## Source evidence and accepted scope

History's compareEntries admits only selected ids present in the loaded list,
while its count uses the raw compareSelection length. Selecting A and B, then
confirming Delete of A leaves one checked row but says two selected and disables
Compare Selected Runs. An admitted Refresh result missing A has the same
mismatch. This is a supported source scenario; rendered reproduction is deferred.

Prune the existing selection with functional setters after a successful,
current listed result, and after the existing confirmed Delete/Clear result.
Keep surviving ids in their current selection order. Same-id reconstructed
entries retain selection. Failed, rejected or superseded list reads must not
change it; loading alone is not evidence that an entry disappeared. Confirmed
Delete removes only that id; Clear removes every selection. Keep state writes
outside the setView updater. Reuse the existing list-generation/store/mounted
fence, confirmation path and maximum-two selection policy.

Move the unchanged count template into the existing comparison copy module,
so the renderer and prepared fixtures share it. Add no state, ref, hook,
selection helper, storage operation or command. Preserve checkboxes, selection
order, chronological comparison order, lazy loading, modal behavior, native
focus, receipts, Copy lock, History, Undo, consent, Stop, provider and resource
boundaries. The panel is outside ADR 0068's large-file set.

## Ownership and deferred acceptance

Root owns the two selection-pruning sites, the unchanged count copy binding,
existing compare fixture, changelog, this spec/index and PLAN. Independent
architecture design supports this minimal approach; product and adversarial
source review follow the actual diff.

Prepare behavior assertions for selected Delete with held confirmation outcome,
Clear, Refresh removing a selected id, and same-id reconstructed Refresh.
Count, checked rows and action availability must agree; selecting a replacement
after pruning must work. Preserve selection until confirmation settles. Prepare
out-of-order list results to prove the existing read fence also protects
selection, and retain failed/unavailable read acceptance at the authorized end.
Existing cancellation, deletion, compare order and read-only fixtures remain.

At the authorized end, run these fixtures and History integrations, inspect
native checkbox/count announcements and confirmation/focus recovery, then run
the shared frozen-tree gate. All acceptance is unrun. Last qualified Agent Run
headroom was only 0.29 kB; current bundle fit is unknown.

## Separate follow-up

Architecture discovery identifies a separate pending comparison request that
can revive after Refresh removes one target and a later choice supplies a new
pair. compareOpen remains true while compareResult is null. Request retirement
across comparison input/navigation changes needs its own bounded slice and
held-dialog acceptance; this selection-count repair does not change that flag.

> **Follow-up (2026-09-30):** the local UX54 candidate supplies the bounded
> viewer-request retirement and prepared held acceptance. It remains unqualified.

Confirmed removal currently guards settlement with mounted status only.
Store replacement during a pending removal is a separate History ownership
concern. A repair must address view, selection and feedback together; this
slice retains that existing settlement boundary.

> **Discovery follow-up (2026-09-30):** UX55's independent architecture and
> adversarial source reads find no production store replacement. Workspace
> marks injection as a test seam and its native caller uses the default
> singleton. Older same-store reads already fail the generation fence after a
> newer view settles. Retain replacement ownership as conditional hardening,
> including ConfirmDialog's completion callbacks if switching becomes supported.
> This discovery is source evidence; native acceptance remains unrun.

## Local candidate and source reviews

Both functional selection filters sit outside setView's updater, after the
existing admission guards. The unchanged count template lives in the existing
comparison copy module. Prepared assertions cover held Delete, Clear, missing
Refresh ids, same-id reconstruction, rejected/unavailable Retry and a late
older read. The reconstruction fixture selects in reverse list order and
then chooses a third run, distinguishing gesture age from displayed order.
All assertions remain unrun.

Independent architecture, product and adversarial source reviews are CLEAR.
They traced current-load admission, confirmed removal, pure updates, selection
identity/order, unchanged controls/copy/authority and the meaningful fixture
witnesses. The architecture-requested order witness is applied and independently
reviewed. No tests, checks, builds, browsers, servers, installs or gates ran.
Native behavior and emitted bundle fit remain deferred; the candidate is
unqualified.

Product, fixture, copy binding and changelog staged diff SHA-256:
9ba5b90cb86b5804839417e0de1219bdecc034fee2f50ddc17f49474e1d5532e.
