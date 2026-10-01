# UX112 — Retained Series Review Availability

Read first: AGENTS.md, PLAN.md and ux111-cancellation-notice-ownership.md.
Baseline: clean codex/agent-engine-ux at aee85165; main remains b2ddd3c1.
Date: 2026-10-01. One builder owns three product files, then returns ownership
to root. Independent GPT-6.1 Sol architecture, adversarial, product/accessibility
and reader lanes inspect the actual source. All executable acceptance remains
deferred under “also dont test until end”.

## Evidence and written boundary

Review Remaining Photos retains the earlier runtime and its choices, then
prepares a child as the selected runtime. Activity includes both. The earlier
Open Review remains enabled although seriesReviewController.showReview refuses
switching retained runtimes while the selected snapshot is busy. Current and
saved metadata reviews take separate branches before that guard.

Child preparation publishes busy before awaiting preparation work and before
publishing its own preparation record. Include that early missing-ID interval.
Own only these product files, plus root records:

- SeriesWorkspace.tsx: name the existing assembled cards without changing
  contents/order/live-ID saved exclusion. Build a plain reason map keyed by
  card.key. Assign existing ASK_REFUSAL_COPY.busy only when the current snapshot
  is busy, origin is live, review.kind is series, its ID differs from the current
  optional preparation ID, and its exact preparation occurs in view.otherSeries.
  Do not require a nonempty current ID. Supply the map only to this panel.
- activity/ActivityPanel.tsx: accept an optional read-only string reason map
  and forward each key's value. Grouping, ordering, keys and handlers remain.
- activity/ActivityCard.tsx: accept an optional reason. A truthy reason controls
  the visible paragraph, native Open Review disabled state and aria-describedby
  together. Derive its ID from the existing unconditional useId. Absent/empty
  reasons preserve enabled default and omit paragraph/description. Keep action-
  first aria-labelledby, title, exact review handler and independent Stop.

Architecture chooses plain metadata rather than a per-card callback API. No
projection fields, controller, schema, subscription, focus policy or live-region
change. The map is derived from every current Activity render; runtime settlement
updates the existing subscription, so there is no availability latch to clear.
The existing controller guard remains authoritative across render/click races.
Current/saved reviews, Return, filters, storage and execution retain their rules.
Preserve UX108's saved destination, UX105 action names, data/Undo, consent/Stop,
provider boundaries, resource accounting and fixed budgets. One existing copy
import adds no new heavy module. No reader migration or new case/fixture.
Product diff is three files, 29 insertions and eight deletions.

## Deferred acceptance

```sh
npm test -- src/ui/automation/agentRun/creative/partner/activity/ActivityPanel.test.tsx src/ui/automation/agentRun/creative/partner/series/SeriesWorkspace.test.tsx src/ui/automation/agentRun/creative/partner/series/seriesReviewController.test.ts
npm run verify:quick
npm run gate
```

Meaningful extensions remain unwritten/unrun. At the authorized end:

1. Use real Review Remaining Photos, group confirmation and Prepare. Hold the
   child's preparation operation before its preparation record exists, open
   Activity, and witness exact earlier live review disabled with visible and
   computed associated busy reason even while current preparation ID is absent.
2. Also hold the later interval with a current card. Current and saved metadata
   reviews retain availability; Stop and Return retain existing rules. A saved
   record with a similar title cannot receive the live-only restriction.
3. Settle or stop the current operation. Remove the reason and re-enable the
   exact earlier review; opening it restores retained choices with no new
   preparation/publication and unchanged Library heads/authority.
4. Other Activity callers omit the map; absent/empty reasons preserve original
   enabled behavior and no dangling description. Keep action names and Stop.
5. Inspect native disabled-control discovery, focus when availability changes,
   description speech, narrow wrapping, keyboard/touch and zoom.

This correction preserves existing Stop availability. It does not establish a
new Stop entry before a child preparation card exists. Existing serial fixtures
prove their current contracts only. No tests, checks, builds, browser/server
work, installs or gates ran. Native/runtime scheduling, typing/source/docs and
combined fixed-budget fit remain unverified. Keep main unchanged until one
authorized shared gate passes on the combined frozen tree.

## Outcome and continuation

The three-file presentation correction is written. Final independent
architecture, adversarial, product/accessibility and reader actual-source
reviews are CLEAR. No migration or correction is identified.
UX43–112 remain local/unqualified.

## Recovery design refinement — not implemented

Expanded independent architecture, adversarial and product lanes refine the
Jobs recovery candidate retained in UX111. Its earlier bridge-unchanged
hypothesis is false: A can already be queued during lazy loading, B can fail
before enqueue, and the later host drains A with no evidence of that newer
choice. The equivalent delivered-A/held-hydration case also needs retirement.

Before implementation:

- Add a bridge-owned private in-memory request token. Begin each valid recovery
  gesture before validation/await/focus; retire the previous token and its
  unconsumed queue. Conditional enqueue/drain accept only current ownership.
  Keep the token alongside the locator and expose currentness to the mounted
  host predicate for hydration/goal/focus. Preserve the one-argument listener
  and locator/DOM payload: jobId, checkpointDigest, authorityGranted:false.
- Dialog lifetime governs unfinished reads/feedback/close separately. The
  bridge token must survive a successful handoff closing Jobs, so a valid A
  can still reach its lazy host. A stored open/mounted predicate would incorrectly
  reject that intended handoff. Obsolete cleanup cannot retire a newer owner.
- Standalone helpers begin ownership before focusing, preventing a lazy mount
  from draining old A during synchronous navigation. Preserve checks between
  focus, enqueue, compatibility event and close from UX111. Direct tokenless
  enqueue can begin a new explicit request for compatibility.
- Host combines bridge currentness with foreground/document/mailbox/effect
  ownership, accepted pre-controller run admission and other occupied owners.
  A failed B must retire delivered A too. Reset test cleanup's private token
  state. This token grants no execution/storage/provider/document authority.
- Preserve deliberate recovery over a settled exact preview and its clearing
  of a pre-gesture idle draft, as established by existing park readers. Retire
  on newer work/wording, and block pending preparation/admission; do not add a
  blanket settled-preview/nonempty-goal blocker.
- Current host read/verification failure needs truthful feedback rather than
  silent return. Existing run-still-going wording describes live execution;
  admission/preparation-only blockers need accurate copy. Retired failures stay
  quiet. Parked-goal success copy requires that its own exact mailbox entry
  landed/remains deliverable, with the brief-pump reentry guards from UX111.

Candidate ownership now includes JobsDialog, AgentRunWorkspace and
automationRuntime/interactiveAgentRunRecoveryBridge.ts, plus workspace/copy.ts
if new feedback statuses are needed. No mailbox/locator/persistence schema,
focus-helper, provider or native execution change is implied. The actual
implementation must falsify the proposed seams rather than copying assumptions.

Meaningful witnesses remain unwritten/unrun: queued A → failed B → late host
mount; drained A → failed B during hydration/goal lookup; successful lazy A
after Jobs closes; positive recovery during Strict cleanup/replay; newer B
success/failure/blocking; source/goal/mailbox ABA; synchronous navigation and
brief-pump publication; settled-preview/idle-draft positive recovery; accurate
current failure/admission feedback and retired deferred focus. Keep exact
independent digest reads, redaction, empty mutation ledger and conservative
resource accounting. Precise Fresh refusal and invalidated-context recovery
remain separate follow-ups.

## Local commit receipt

Staged product/changelog binary-diff SHA-256:
bedf204a507c4bfe12ed9f399597828c8bdfba77089d9e6169109957c9863320
(three product files and CHANGELOG only). This is bookkeeping, not
qualification. Commit hooks are bypassed under the testing deferral;
no main integration, publication or executable acceptance is implied.

## Continuation note (2026-10-01)

UX113 writes the first recovery correction: latest explicit gesture ownership
through the bridge, dialog, hydration, parked-goal feedback and focus, plus
current read failure feedback. Source review corrects the production unmount
visit and rejection-to-row-feedback boundaries. The broader foreground/source/
admission/mailbox/effect-lifetime findings remain queued rather than covered
by that narrower correction. Precise Fresh refusal design proceeds separately.
