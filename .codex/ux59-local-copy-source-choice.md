# UX59 — Local Copy Source Choice

Read AGENTS.md, PLAN.md and UX48 first. Start after local UX58 82168e4e in
the attached agent-engine-ux worktree. Root is the sole writer; independent
GPT-6.1 Sol architecture, product and adversarial reviewers are read-only.
The owner says not to test until the end. Defer all tests, quick/type/lint/docs
checks, builds, browsers, servers, smoke, installs and gates. Keep qualified
published main b2ddd3c1 unchanged. This candidate stays local and unqualified.

## Source evidence and suggested correction

Output Assembly includes the current target in its Local source tab choices,
enables Prepare for every nonempty source id, then createLocalCopyReview
refuses the same document. prepareCopy presents that null result as a changed
source or target even when neither changed. useParameterCandidates supplies
all tabs through a stable runtime; Output Assembly caches them by that runtime.
The runtime's currentTarget and openTabs methods read live stores. A native
target switch publishes tabs and restores the editor; Workspace's currentDocument
subscription then renders the ordinary Intake and Output components.

Suggested design: read tabs and current target at render time. Keep the target
option visible with its full existing label, but disabled by document id.
Disable Prepare unless the source is still in that inventory and differs from
an available target. Reread both runtime methods at the gesture before busy
state or capture; a newly invalid choice gets honest source-choice guidance.
Use a sibling copy module for new feedback and the existing source/Prepare
labels that its fixtures address. Preserve input value and explicit fresh
choice. Record any necessary deviation here.

Preserve coordinator admission and after-capture checks, exact approval,
publication, release, transaction fences, data, History, Undo, Stop, providers,
resource accounting and fixed bundle limits. Add no authority, runtime API,
store subscription, state, ref or effect. The component is outside ADR 0068's
large-file set. Inactive tab closing/renaming alone may not trigger a render;
the fresh gesture prevents capture of a closed source. Broader inventory
subscriptions and the separate delayed encoding-focus finding are out of scope.

## Ownership and deferred acceptance

Root owns AgentOutputWorkspace, its sibling source-copy module, meaningful
unrun assertions in its existing fixture, the Workspace starter copy reader,
changelog, this spec/index and PLAN.
Leave useParameterCandidates and agentOutputCoordinator unchanged. Review
source readers and preserve existing routing, encoding, final transactions,
release and explicit placement assertions.

Prepare same-runtime target/inventory assertions: disabled same-id target even
with an unequal mirror object; retained source becoming target, preserving its
value; fresh distinct target/source choice; rendered inventory replacement;
live target/inventory changes between render and gesture without coordinator
admission or pixel capture; and normal reviewed placement. Existing fixtures
retain actual coordinator paths and publication witnesses. No fixture runs now.

At the authorized end, observe native option/keyboard behavior, switching,
focus and announcements; run these and existing Output Workspace/coordinator,
starter and transaction acceptance, npm run verify:quick, and one npm run gate
on the combined frozen tree under the qualified runtime and unchanged budgets.
All typing, acceptance and bundle fit remain unverified. Report independent
source reviews, exact scope, prepared fixtures and staged source fingerprint.

## Local candidate and source review

The candidate reads the inventory and target during render and again where
needed at the gesture, disables the same-id target option and derives Prepare
eligibility from target availability, source membership and distinct ids.
Invalid gestures clear an existing review and show source-choice guidance
before coordinator admission or capture. Existing labels move unchanged to
the sibling copy module; the Output and Workspace starter readers import them.
No runtime/coordinator, state, ref, effect, transaction or resource change occurs.

Six prepared scenarios use the actual coordinator with typed target readers:
same-id unequal mirror and positive preview; same-runtime target/null/inventory
changes with retained selection and a fresh valid review; existing preview
retirement with unchanged baseline calls; and three post-render invalidations.
They witness coordinator admission as well as snapshot, placement and History
activity, so the coordinator's preexisting refusal cannot satisfy the negative
admission assertions. Existing explicit reviewed-placement acceptance remains.

Independent architecture, product and adversarial source reviews are CLEAR.
Product review identified the Workspace starter copy reader, which now uses
the same module-owned label. The route-effect marker and dependency reader,
existing names, routing, release and final transactions remain intact.

No tests, checks, builds, browsers, servers, smoke, installs or gates ran. The
local commit bypasses hooks under the owner's testing deferral. Native option
behavior, focus/announcements, typing, fixture acceptance and combined bundle
fit remain unverified. This candidate is unqualified. The inactive-inventory
render limitation and separate delayed encoding-focus follow-up remain open.

Product, fixtures, copy readers and changelog staged diff SHA-256:
b1005a4cd89c6c506079c03baadd98d0dbe12b0ef073c7f1187e9fcbdfa0f340.

## Follow-up status (2026-09-30)

UX60 implements the separate delayed encoding-verdict focus correction as
a local candidate with independent source review and eight unrun scenarios.
It remains unqualified; native acceptance and emitted fit are deferred. The
inactive-inventory render limitation remains open.
