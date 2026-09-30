# UX60 — Encoding Verdict Focus

Read AGENTS.md, PLAN.md, UX46 and UX59 first. Start from clean local 90b2e702
in the attached agent-engine-ux worktree. Root is the sole writer; independent
GPT-6.1 Sol architecture, product and adversarial reviewers are read-only.
The owner says not to test until the end. Defer tests, quick/type/lint/docs
checks, builds, browsers, servers, smoke, installs and gates. Keep qualified
published main b2ddd3c1 unchanged. This remains a local, unqualified candidate.

## Source evidence and suggested correction

approveEncoding removes its approval controls before awaiting the coordinator.
Declaration fields and the Advanced limits disclosure remain usable. Its
uncertain and stale/invalid verdict paths then unconditionally queue status
focus, interrupting a newer connected control chosen during encoding.
useCompositeExport awaits encoding/digest/preview work; the coordinator returns
export-uncertain after preparation fails and stale when the target changes.
The working activity keeps the existing status paragraph mounted throughout
that wait. This is a supported source path, not a reproduced browser finding.

Suggested design: retain both verdict sentences and combine their nonprepared
focus scheduling into one queued callback. Inside that callback recheck mounted
state and the captured operation against the existing operation ref, then read
the active element and status node. Apply UX46's policy: recover focus only
when it is absent, on body, disconnected or already on that status. Read focus
when the callback runs so a newer microtask choice is preserved too.

Keep the existing queue, normal focus visibility, polite status role and text
update. Preserve prepared-result Download focus, catch behavior, coordinator,
review consent, transactions, release, History, Undo, Stop, provider boundaries,
resource accounting and fixed budgets. Add no state, ref, effect, copy, module
or execution port. Existing route/runtime effects retain their current timing;
the callback recheck does not establish earlier retirement. Record deviations.

## Ownership and deferred acceptance

Root owns only AgentOutputWorkspace's two nonprepared verdict focus paths,
meaningful unrun assertions in its existing fixture, changelog, this spec/index
and PLAN. The component remains outside ADR 0068's large-file set. Source
readers, route markers/dependencies and control names must remain compatible.

Hold the existing prepareReviewedExport action and pass its actual coordinator
result through a separately held delivery promise. Produce real uncertainty by
rejecting preparation and real stale by changing the live target after action
admission; require release of its prepared artifact. For both verdicts prepare
field-focus preservation, body-focus recovery, already-focused status identity
and a newer queued focus choice. Resolve delivery and enqueue field focus in
one synchronous block: the workspace continuation precedes the field microtask,
which precedes its verdict callback. This distinguishes checking focus inside
the callback from checking it at settlement. No fixture runs now.

Assert one coordinator/action admission, settled status distinct from working
activity, polite live semantics, recovered controls, no download and preserved
resource behavior. Retain existing success, route/runtime replacement, unmount
and release assertions. At the authorized end observe native focus, keyboard,
announcements and viewport behavior, run relevant Output Workspace/coordinator
acceptance and npm run verify:quick, then one npm run gate on the combined frozen
tree under the qualified runtime and unchanged budgets. All acceptance, typing
and emitted fit remain unverified. Report scope, reviews and staged source hash.

## Local candidate and source review

The candidate combines the two nonprepared verdict branches and preserves
their existing sentences. Its queued callback rechecks mounted state and the
captured operation, then reads the current active element and status node.
Another connected focus owner remains in place; body, absent, disconnected
or current-status focus resolves to the existing status. Prepared success,
catch behavior, live semantics and coordinator/resource boundaries retain
their existing behavior. No state, ref, effect, copy, module or port is added.

Eight scenarios are prepared and remain unrun. Their helper admits the
existing approval through native preparation focus, witnesses one coordinator
and one preparation call, and holds actual encoding and result delivery
separately. Real preparation rejection yields uncertainty; an immutable live
target successor yields stale and exactly one artifact discard. Field, body,
current-status and newer queued-focus cases cover both verdict families.
They also witness recovered controls, stable polite status and no download.

Independent GPT-6.1 Sol architecture, product and adversarial reviews of the
actual diff are CLEAR. Each confirmed actual coordinator admission, held
delivery ordering and source-reader compatibility. No tests, checks, builds,
browsers, servers, smoke, installs or gates ran. The local commit bypasses hooks
under the owner's testing deferral. Native focus and announcements, React scheduling,
typing, fixture acceptance and combined emitted fit remain unverified. The
candidate is unqualified.

Product, fixtures and changelog staged diff SHA-256:
ed9fbaba4303babf02bd17ebd771d19aee3a59db2e3945dc52516e3d37967c7b.
