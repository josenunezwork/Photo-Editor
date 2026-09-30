# UX78 — Strength Escape Focus

Read AGENTS.md, PLAN.md, UX76 and the spec-authoring playbook first.
Start at clean 3db704f2 in the attached agent-engine-ux worktree. Root is
the sole writer; GPT-6.1 Sol specialists review source only. The owner says
not to test until the end. Defer tests, quick/type/lint/docs/source checks,
builds, browsers, servers, smoke, installs and gates. Keep qualified main
b2ddd3c1 unchanged; this resumed candidate remains local/unqualified.

## Source evidence and goal

AgentProposalStrengthRail's focused slider handles Escape by calling
cancelSession. Idle removes the portaled slider while its review remains
open. The two production DecisionRegion mounts supply no focus return.
Existing grab/Escape fixtures prove focus ownership, removal and no release
or approval, but do not observe where keyboard focus goes after removal.
This is source-supported evidence, not a native reproduction.

Return an owned keyboard cancellation to its original usable review heading
after the rail disappears, preserving a newer connected focus choice and
declining stale review or destination requests.

## Suggested design and ownership

Add an optional presentation callback onKeyboardCancel(origin, isCurrent)
to the rail. Capture its actual focused thumb and established review identity
before cancelling; keep cancelSession exact, then invoke the callback only
for thumb-origin Escape while that thumb owns focus, with an identity. The
eligibility closure uses the existing mounted latch and identityIsLive
comparator, plus the captured slot
owner. It must not read identityRef after cancellation clears it.

A bounded run helper uses the existing focus registry and scheduler. Capture
the first connected HTMLElement and its registered name synchronously. The
queued thunk rechecks eligibility, original target connection/registration,
usable presentation and fresh active focus. Permit origin/null/body/disconnected
focus; preserve every newer connected button, radio, field or portal control.
Return only the captured name with preventScroll and nearest reveal. Retain
the registry's typing and nested-layer guard. Do not resolve a new fallback
at execution time.

DecisionRegion wires planReviewHeading for the plan seat and
proposalDetailsHeading then decisionHeading for a proposal. No new global
focus API, effect, ref, timer, Workspace edit or execution callback is needed.
Root owns the rail, bounded helper, DecisionRegion bindings, covering unrun
fixtures, CHANGELOG and this spec/index, UX76 disposition and appended PLAN.
Record justified design deviations here.

1. Keep pointer cancellation, capture guards and all three release routes
   exact. Keep staged discard/revocation and original approval paths intact.
2. Use the rail's identity, not pendingPlanReview object equality. Plan
   sharing preferences re-freeze the pending review; the rail intentionally
   binds to its stable staging record and exact plan/step members instead.
3. Decline target/review replacement, rail unmount and unowned synthetic
   Escape focus requests. Retain current synthetic cancellation behavior.
4. Decline targets still inside hidden, inert or aria-hidden presentation. Narrow
   sheet peek retains an inert review until the existing frame/presentation
   exit path runs; this focus-only slice changes no peek, frame-release or
   cancellation semantics and claims no universal peek-to-review recovery.
5. Preserve names, DOM handler vocabulary, lazy residency, data/Undo,
   consent/Stop, provider/resource boundaries and fixed limits. Navigation
   grants no release, approval or execution authority.

## Readers and deferred acceptance

Preserve touchConsentInvariant clause 12: exactly three releaseStrength()
sites, three captured-pointer guards and capture consumption before release.
Keep the rail's existing names/selectors, lazy mounts and handler vocabulary.
No source-name, class, command-parity or SHA migration is selected.

Prepare meaningful actual rail/registry/helper acceptance after the real
initial preview settles, holding only the cancellation focus frame. Witness
focused thumb, removal and a queued request, then assert original heading
focus with no new approval/release. Include both seats, the proposal fallback,
newer button/radio/portal focus, unowned Escape, target replacement, review
replacement/unmount, unchanged pointer cancellation and hidden/inert targets.
Use the existing identity and staged-release accounting. Test fixtures stay
unrun; source inspection of production mounts does not qualify full Workspace.

At the authorized end, run affected rail/helper/DecisionRegion/registry and
touch acceptance, verify:quick, then one shared frozen-tree gate under the
qualified runtime and fixed limits. Inspect native desktop/peek Escape,
immediate Tab/new-control choice, replacement/removal, touch capture, speech,
narrow layout and zoom. All runtime timing, StrictMode/interleavings, native
focus visibility, typing/source/docs and emitted-fit evidence is deferred.
UX42 had 0.29 kB Agent Run headroom; current combined fit remains unknown.

Deferred command sequence (do not run during this round):

```sh
npm test -- src/ui/automation/agentRun/proposal/AgentProposalStrengthRail.test.tsx src/ui/automation/agentRun/run/AgentRunDecisionRegion.membership.test.ts src/ui/automation/agentRun/run/AgentRunDecisionRegion.visibility.test.ts src/ui/automation/agentRun/workspace/focusHandoff.test.tsx src/ui/automation/agentRun/workspace/touchConsentInvariant.test.ts
npm run verify:quick
npm run gate
```

The shared gate owns the complete verify/build, unit, default and Agent Run
browser, census and unchanged budget checks. Use UX42's pinned runtime and
frozen-tree procedure; preserve failures and rerun only after owned fixes.

Record actual source reviews, prepared unrun cases, changed paths and staged
product/changelog fingerprint. Commit locally with hooks bypassed under the
owner's deferral. UX43–78 remain unqualified until the authorized end gate.

## Local implementation and source review

The rail captures its focused event-origin thumb and established identity
before the unchanged cancellation. The optional presentation callback checks
mounted lifetime, existing review/document/plan identity and captured slot
owner. DecisionRegion's two mounts schedule through the bounded helper using
the established plan/proposal headings and proposal fallback. The helper
captures the exact original name/node, then declines stale or unusable
destinations and newer connected focus. It retains the registry's nearest
reveal and typing/nested-layer guard. No Workspace, global primitive,
cancellation, release, approval, provider or resource implementation changes.

Twenty-two actual rail/registry/helper cases are prepared and unrun. They
cover plan/proposal/fallback return, newer button/radio/field/marked-layer
claimants, reused-heading review/owner replacement, stable plan wrappers,
destination replacement/removal, rail/host unmount, captured fallback with
later details, hidden/inert/aria-hidden presentation, unowned thumb/lane
Escape, captured pointer cancellation and staged-plan discard without a
second release or approval. The fixture registers host-equivalent headings;
it does not mount actual DecisionRegion or full Workspace. The marked-layer
claimant is representative DOM, not a native modal-trap proof.

Source review corrects two fixture witnesses: hidden uses boolean true
because React removes an empty-string boolean attribute; initial settlement
also waits for the nonempty exact-value paragraph, which is populated only
by the active displayed variant. Frame-port entry and the initial slider
value alone do not prove settlement. Owned thumb/removal, held callback,
positive return/nearest reveal and negative destination-focus spies remain.

Independent GPT-6.1 Sol architecture, product/accessibility and adversarial
actual-diff source reviews are CLEAR. No required reader migration or product
correction is found. Three release routes, three pointer guards and capture
consumption ordering remain exact. New admissions use fresh review/staging
records; no monotonic same-object ABA or frame-cancellation guarantee is
introduced. UX76's follow-up disposition now identifies this selected slice.

Root owns the rail, helper, DecisionRegion and CHANGELOG; the covering rail
fixture and records are this spec/index, UX76 disposition and appended PLAN.
No test, quick/type/lint/docs/source check, build, browser, server, smoke,
install or gate ran. Actual DecisionRegion/Workspace behavior, StrictMode and
frame interleavings, native focus/scroll/speech/touch/zoom, phone-peek return,
typing/source/docs qualification and fixed combined emitted fit remain
unverified. Phone-peek review retains its existing separate exit path.
Commit locally with hooks bypassed under the owner's deferral; qualified
main b2ddd3c1 remains unchanged and UX43–78 remain local/unqualified.

Staged product/changelog binary-diff SHA-256:
`17c85a22ca4da1c24b931022ed72a2ef4ec7861b7014e72919f67c9a337b229f`

The fingerprint covers the rail, DecisionRegion, bounded focus helper and
CHANGELOG only; the fixture and records are excluded. It identifies this
reviewed local slice, not qualification evidence.
