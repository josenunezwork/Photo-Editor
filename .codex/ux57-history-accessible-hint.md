# UX57 — History Accessible Hint

Read AGENTS.md, PLAN.md and UX56 before editing. Reuse the attached
agent-engine-ux worktree at clean local bb88d6d1. Root is the sole writer;
independent GPT-6.1 Sol product and adversarial reviewers are read-only. The
owner continues tasteful UI/UX until Stop and says not to test until the end.
Defer all tests, quick/type/lint/docs checks, builds, browsers, servers, smoke,
installs and gates. Keep qualified published main b2ddd3c1 unchanged. This
candidate remains local and unqualified.

## Source evidence and scope

RunHistoryDisclosure's summary renders the title and the visible subtitle
“Recent run receipts · stored on this device only”, but supplies the shorter
aria-label “Run History”. That override drops the subtitle from the composed
accessible name. UX56 retains this source-supported follow-up. The neighboring
AgentRunInsightsDisclosure already derives its summary name from both visible
spans without that override. No native accessibility inspection runs now.

Suggested correction: remove only the History summary's aria-label. Retain the
visible title/subtitle, native details/summary, classes, open state, lazy panel,
controlled handoff owner, callback, consent, focus and existing execution
boundaries. Add no string, import, state, ref, handler or description registry.
Record any required deviation here. Data, Undo, Stop, providers, accounting and
fixed bundle limits remain intact. This is not a copy or storage-policy change.

## Ownership and deferred acceptance

Root owns the single summary attribute removal in RunHistoryDisclosure,
changelog, this spec/index and PLAN. Review exact-name role/label selectors,
native History entry points, census/source readers and existing Disclosure
fixtures. Record necessary reader changes; do not weaken an assertion.

No new automated fixture is needed for this reversible single-attribute change.
At the authorized end, inspect the native accessible name containing both
visible spans, expanded/collapsed state, Enter/Space, focus, subtitle wrapping
and lazy opening. Existing real Disclosure, Workspace stored-History, History
and native stored-history acceptance remain available. Then run npm run
verify:quick and one npm run gate on the combined frozen tree under the
qualified runtime, with unchanged budgets and required manual smoke evidence.
All acceptance, typing and emitted bundle measurement are unrun. Report exact
source scope, selector compatibility, independent review findings and staged
source hash. Do not claim observed screen-reader announcements or qualification.

## Local candidate and source reviews

The product diff removes exactly the summary's short aria-label. Both visible
spans supply the intended composed name. No text, class, state, handler,
callback, focus scheduling, lazy import or handoff binding changes. No fixture
is added or altered.

Independent product and adversarial source reviews are CLEAR. Current real
Disclosure fixtures select its summary by DOM position and separately target
the unchanged Agent Run History panel label. Workspace clicks the visible
title; native stored-History and colocation cases use the disclosure test id
and summary locator. Membership readers pin mounts, and copy/lazy readers do
not require this attribute. The UI census accepts visible text as a naming
signal and does not pin this summary's short name. No reader migration is needed.

No tests, quick/type/lint/docs checks, builds, browsers, servers, smoke, installs
or gates ran. The coherent local commit bypasses hooks under the owner's
explicit testing deferral. Native accessible names/announcements, toggle and
focus behavior, existing acceptance and combined bundle fit remain unverified.
The candidate is unqualified.

Product and changelog staged diff SHA-256:
ecc26a072a3e9fc493dad181f6b5d62751ce19926f481afa8aee79c083fa1c98.
