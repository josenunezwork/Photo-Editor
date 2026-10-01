# UX154 — Instruction Append and Acknowledgement

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md,
ux142-duplicate-instruction-guidance.md, ux152-context-pending-feedback.md and
ux157-instruction-save-confirmation-copy.md. Date: 2026-10-01.
Engine baseline 47a1d79d; qualified primary main b2ddd3c1 stays unchanged.
Owner says “also dont test until end”; this resumed round remains local.

## Evidence and goal

saveProjectInstruction builds all brief fields from snapshot.inventory.brief
(projectContextController.ts:452), then calls the full replacement setter.
setProjectBrief (libraryStore.ts:866) reads the latest durable project but replaces
those fields with the captured values. Busy clears before awaited refresh (:462).
A second distinct instruction can therefore omit an earlier committed line.
Refresh's catch (:193) retains the previous ready inventory, extending this risk
to a later retry. Hook cleanup leaves an accepted durable write running, so a
replacement controller can read before that write commits. These are reachable
source sequences; no runtime reproduction or owner-data loss is claimed.

The Adapter's save continuation (:253) sets status and clears the current draft
without an exact foreground owner. During the post-write refresh window, a list
change, Cancel/reopen or newer Save can create a newer draft that the old reply
then clears. Preserve both saved brief content and the operator's newer form.

> **DEVIATION (design, 2026-10-01):** Initial discovery proposed an Adapter-only
> acknowledgement owner or a promise-length latch. Neither protects a retry from
> the ready inventory retained by refresh's catch, or a new controller reading
> before an older durable write commits. Use an atomic append from the durable
> preimage as the data boundary; the form owner governs presentation only.

## Ownership and suggested design

One data-engineer is the sole product writer in the engine checkout, owning only:

1. src/state/libraryStore.ts
2. src/ui/automation/agentRun/creative/partner/context/projectContextController.ts
3. src/ui/automation/agentRun/creative/partner/context/ProjectContextWorkspaceAdapter.tsx

Root owns this spec/index/PLAN, outcomes, commits and serial integration after
writer return. Other lanes are read-only or in a distinct checkout. Architecture
and data, adversarial and matching UX designs are GO. Commit pre-edit records
before assigning product work.
Falsify assumptions and record dated deviations here before relying on them.

Add a closed appendProjectBriefInstruction(projectId, list: 'keep' | 'avoid',
text) Store action returning saved | unchanged | too-long | full | failed. Keep
setProjectBrief unchanged for the full brief editor. Trim only the new line,
reject empty or over-240-character input without clipping/splitting, and use a
synchronous pure mutateProject transform on the latest durable preimage.
Duplicate membership precedes the fixed six-line capacity check. Append only to
the chosen list, preserving objective, other lists, success checks, all project
metadata, decisions, documents and tile references. Empty defaults are used only
when no brief exists. Advance brief.updatedAt monotonically only for a real
append; preserve the project Cloud-content clock.

Mirror the completed transaction through applyProjectMutation(..., false).
Classify changed as saved; classify no-op from the returned project as unchanged
when the exact trimmed line is present, otherwise full. Missing/storage exception
is failed. Do not mutate a captured classification variable in the transform.
Transaction completion is required before success. A cache-publication exception
must not trigger compensating deletion or automatic retry.

The controller retains initial disposed/busy/ready eligibility and its existing
result union. Remove inventory-based full-field replacement and stale duplicate/
capacity decisions. Use the durable append result as saved/unchanged authority;
refresh updates presentation and context validity, but cannot negate a proven
append. Retain any separate refresh/currentness failure rather than clearing it
into a healthy Context projection. Preserve global busy timing and unrelated Context operations; no new
general lease or pending latch. Keep explicit admission and all existing recovery
controls. UX157's neutral failure wording already covers unconfirmed failures.

The Adapter claims a fresh private request identity before calling the controller,
outside state updaters. Capture the exact draft object, controller, inspected
record ID and committed foreground lifetime. Both status and successful clearing
must match that same owner through pure functional completion. Retire ownership
synchronously on opening/reopening, list replacement, Cancel, newer Save,
inspection change/close/missing-record cleanup, and on committed controller
replacement/unmount/Strict cleanup. A reconnect never revives a retired request.
Healthy refresh replaces record objects, so use record ID rather than inventory
record object identity. Preserve the public retained-draft and child status shapes.
An accepted canonical write may complete after foreground retirement; do not
repeat, revert or cancel it merely because its old form disappeared.

## Preservation, readers and rollback

> **DEVIATION (implementation, 2026-10-01):** The first Adapter implementation
> reads live refs inside a useState completion updater and retires only refs in
> layout cleanup. Installed React 18 can eagerly compute/cache that updater, then
> reuse eagerState during later rebasing without running the guard again. A
> controller replacement on assignmentId keeps the same project-keyed Adapter,
> making cached clear/status after retirement source-reachable. Actual clearance
> is withheld. Use a private typed useReducer and dispatch completion as data.
> Each current-render reducer checks incoming controller/effective inspection/
> present-record IDs plus committed foreground/current request refs and exact
> state draft/request. React 18 reducer dispatch has no eager-state path, so
> rebased completion uses that latest render scope. Preserve synchronous layout/
> handler retirement, with no reducer side effects or ownership allocation.
> Architecture, adversarial and matching UX correction designs are GO before
> another writer handoff. Store/controller append and
> refresh semantics pass the current source review; no runtime witness ran.

The Store's closed failed outcome deliberately includes cache-publication
exception after a possible completed transaction. It claims no rollback or
unchanged bytes, performs no compensation/retry, and uses UX157's unconfirmed
guidance. A completed saved/unchanged result returned by the Store remains
authoritative through the controller's later presentation refresh.

No schema/backfill, new file/dependency, general editor/agent command, provider
transport, consent/grant, inclusion, selected-project, Stop, pixel/Undo, resource
or fixed-limit change. Generic note/choice/rename writes hold busy through refresh
and are outside this evidence-backed slice. No mandatory reader migration is
identified at design; inspect existing Store/controller/Adapter readers and
report any actual necessity before changing them. No new cases/assertions/fixtures.

Rollback reverts the three source edits. Appended lines remain ordinary canonical
brief data; no data rewrite or recovery of previously omitted prose is implied.
Atomic append does not prevent a later intentional full-brief replacement or
promise continuous cross-tab presentation freshness.

## Deferred acceptance and report

`npm test -- src/state/libraryStore.test.ts src/state/libraryStore.libraryLazy.test.ts src/ui/automation/agentRun/creative/partner/context/projectContextController.test.ts src/ui/automation/agentRun/creative/partner/context/ProjectContextWorkspaceAdapter.test.tsx src/ui/automation/agentRun/creative/partner/context/ProjectInstructionDiffPanel.test.tsx`
and one shared frozen combined `npm run gate` remain deferred until authorization.
Witness overlapping controllers, failed refresh then distinct-line retry, a
pending older write during unmount/reopen, duplicate at capacity, intervening
append filling six lines, empty/overlong text, missing project, transaction abort,
cache-publication exception, and all metadata/tile/Cloud-clock preservation.
Witness late success/failure after each foreground retirement and ordinary owned
success/duplicate, plus native focus/status, Strict cleanup, typing/closure and
fixed emitted fit. Source review cannot establish those executable outcomes.

No tests/quick checks/scanners/type/lint/docs/whitespace checks/build/browser/
server/smoke/installs/gates. Report actual delta, exact source evidence, deviations,
reader necessities, independent reviews and all unrun acceptance. Keep main fixed.

## Corrected source outcome (2026-10-01)

The sole writer returns exactly the three assigned products at +118/−29 against
61fb701a: Store +38/−0, controller +7/−12 and Adapter +73/−17. The append derives
from the latest durable preimage with duplicate-before-capacity and unchanged
full setter/metadata/clocks. Returned saved/unchanged survives later refresh;
separate failure remains visible and the documented cache exception stays
unconfirmed without compensation or automatic retry.

The corrected private typed reducer receives reset/claim/complete data. Its
current-render incoming controller/effective/present inspection checks, committed
foreground/latest-request refs and exact state draft/request guards supersede
the initial eager useState implementation. Identities and persistence stay in
handlers; reducer evaluation has no side effects. Explicit/layout retirement
preserves healthy same-ID refresh and rejects replaced, absent or reconnected
owners. Owned saved alone closes its submitted preview; refusals retain it.

Architecture, adversarial and matching UX corrected actual-source reviews are
CLEAR. The dated deviations preserve the initial design and implementation
failures; that historical withheld clearance is superseded by this correction.
No mandatory reader migration, new test material, public shape, pending/control,
copy, authority or limit change. Source rollback leaves appended canonical data.
Only source/spec and ordinary Git reads ran. Every listed persistence, scheduling,
Strict/native/speech, typing/closure and emitted-fit acceptance remains unrun.
This checkpoint stays local and unqualified; primary main remains b2ddd3c1.

## Local checkpoint receipt (2026-10-01)

Pre-edit 61fb701a and correction record ed5edda7 precede source 9d9468b0.
Combined product freeze is 26e3a18c against 575cfa15. This three-product slice
remains +118/−29 with corrected architecture/adversarial/UX source CLEAR.
No import, reader migration, schema/backfill or executable qualification;
all listed acceptance stays unrun and primary main b2ddd3c1 unchanged.
