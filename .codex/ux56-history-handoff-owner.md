# UX56 — History Handoff Owner

Read AGENTS.md, PLAN.md and UX55 before editing. Reuse the attached
agent-engine-ux worktree at clean local 3da34bae. Root is the sole writer;
independent GPT-6.1 Sol architecture, product and adversarial specialists are
read-only. The owner continues tasteful UI/UX until Stop and says not to test
until the end. Defer all tests, quick/type/lint/docs checks, builds, browsers,
servers, smoke, installs and gates. Keep qualified main b2ddd3c1 unchanged.
This slice is local and remains unqualified until authorized acceptance passes.

## Source evidence and goal

RunHistoryDisclosure follows the native details open state and conditionally
mounts AgentRunHistoryPanel. Closing destroys UX55's pending entry id while an
admitted live-run callback still awaits the brief imports in HistoryRegion.
Reopening creates an enabled idle action; a second gesture can enqueue another
brief with a new id. UX55 explicitly records this source-supported boundary;
native reproduction is unrun.

Retain only the goal handoff's pending identity in the nearest stable owner,
RunHistoryDisclosure, across native collapse/reopen. Preserve the exact
one-text callback, immediate drafting/focus, original goal argument, feedback
ownership, fresh intentional gestures and current remount/read semantics.

## Suggested design and constraints

Add one optional controlled goal-handoff state object to HistoryPanel's props:
entryId and its setter. The disclosure supplies this object from useState.
Retain the panel's existing local state as the standalone fallback. Choose
the identity by object presence: controlled null is authoritative. Admission
uses the chosen setter. Settlement clears the captured controlled owner even
after child unmount; local fallback retains its mounted-only clear. A setter
from an unmounted disclosure targets only that retired instance. Add no ref,
effect, hook module, callback wrapper, extra callback argument or global state.
Record any deviation and its justification here.

Keep the control object supplied for the owner's entire panel lifetime; dynamic
controlled/standalone switching is outside this contract. The lock belongs to
one disclosure. Entire disclosure/workspace remount and separate workspaces do
not share it. Closing remains allowed and does not cancel admitted work.

Preserve the conditional panel mount, fresh list reads, discarded panel feedback,
viewer/confirmation retirement and existing native focus. Keeping the whole
panel mounted would preserve pending lazy portal requests and remove reopen's
fresh read, so that is outside scope. Keep existing pending copy and outcome
copy unchanged. Data, Undo, consent, Stop, provider recipients/transports,
resource accounting and fixed bundle limits remain intact. Add no new command,
storage, execution or authority. Both edited components are outside ADR 0068's
large-file set.

## Ownership and deferred acceptance

Root owns the existing HistoryPanel pending state/props and settlement,
RunHistoryDisclosure's one-state binding, meaningful unrun fixtures, changelog,
this spec/index and PLAN. Region and workspace callback contracts stay intact.
Source-reader discovery must name any copy, membership, lazy or native selector
reader affected. Children do not write or execute qualification.

Prepare actual Disclosure plus actual Panel acceptance: hold A's callback,
collapse/reopen and require a fresh list read, revisit A and B, and verify exact
pending names plus one callback admission. Cover resolve/reject while open and
while collapsed. Discarded panel feedback stays quiet; fresh B admission uses
its exact goal after release. Preserve standalone UX55 assertions and direct
draft/focus fixtures. Do not replace the panel with a stub that bypasses the
unmounted settlement behavior being qualified.

At the authorized end, run the focused HistoryPanel, disclosure, HistoryRegion
and Workspace tests and the existing stored-history browser case. Inspect
native Enter/Space/touch, summary and detail focus, pending names, collapse,
fresh reads, delayed viewer retirement and settled feedback. Then run the
repository's npm run verify:quick and one npm run gate on the combined frozen
tree under the qualified runtime, with unchanged budgets; retain required
manual smoke evidence. None runs now. Report exact changed files, source review
results, source hash and all unrun acceptance. Current typing, native behavior
and emitted bundle fit are unknown; the last qualified Agent Run headroom was
0.29 kB.

## Discovery disposition

All three independent source designs support a disclosure-owned admission
identity. The product review also retains a lower-priority accessibility repair:
the History summary's aria-label overrides its visible local-storage subtitle.
That separate change remains outside this handoff slice.

## Local candidate and source reviews

The disclosure adds one pending-entry state and supplies the optional object.
HistoryPanel chooses controlled identity by object presence, captures its setter
on admission, and releases it in finally after panel unmount. Standalone panels
retain mounted-only local release. No callback wrapper, new argument, ref,
effect or dependency is added. Existing feedback guards, conditional mounting,
copy, focus scheduling and lazy viewer declarations are unchanged.

The new fixture uses the actual disclosure and actual lazy panel. Native summary
clicks are followed by DOM absence through queryByLabelText, which distinguishes
unmount from a hidden retained subtree. A second list call witnesses reopening.
Held resolve/reject cases establish own/another pending labels, one exact initial
argument, newer Download feedback, and fresh exact B admission. Separate cases
settle while collapsed and then reopen, catching mounted-only controlled release.
Keyed full-owner replacement uses the same id and an independently held new
callback: settling the retired owner must leave the new owner's action locked.
Records use the typed receipt corpus and telemetry factory; no Panel stub or
restore-point/provider mock bypasses the ownership path. All assertions are unrun.

Independent architecture, product and adversarial source reviews are CLEAR.
They trace control presence, captured setter lifetime, immediate callback,
discarded panel feedback, fixture witnesses and compatible readers. The exact
Region callback, membership mounts, copy constants, lazy imports and existing
Workspace/browser bindings are untouched. No test, type/lint/docs check, build,
browser, server, smoke, install or gate ran. The coherent local commit bypasses
hooks under the owner's explicit deferral. Typing, native toggle/focus/touch,
announcements, lazy-viewer timing and emitted bundle fit remain unverified;
this candidate is unqualified.

The guarantee covers one disclosure instance. Full disclosure/workspace
replacement and separate workspaces can admit independent handoffs; an older
setter cannot clear a newer owner's state. Dynamic control-mode switching is
outside the prop lifetime contract. The accessible local-storage hint remains
a separate product follow-up. Neither admission scope nor budgets are widened.

> **Follow-up (2026-09-30):** the local UX57 candidate removes the History
> summary's short accessible-label override so its visible local-storage hint
> contributes to the intended name. Independent source reviews are CLEAR;
> native accessibility acceptance and combined qualification remain unrun.

Product, prepared fixture and changelog staged diff SHA-256:
c67e4b33719add352d116c6325babc92f219058da7dd8313326cd26404bebc4e.
