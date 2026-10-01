# UX103 — Ask Decision and Direction Context

Read first: AGENTS.md, PLAN.md and ux102-instant-admission-ownership.md.
Baseline: clean codex/agent-engine-ux at 1ff55a9b; main remains b2ddd3c1.
Date: 2026-10-01. A sole builder owns two product files and four existing
reader migrations, then returns writer ownership to root for records and
serial integration. Independent GPT-6.1 Sol discovery and cross-review lanes
support both designs. The owner's “also dont test until end” remains binding.

## Evidence and implementation

1. projectAssignmentActivity falls through to Work stopped for an initial
   awaiting-choice assignment with no draft. assignmentCoordinator creates
   this real state when it needs sharing permission or encounters a project
   context constraint, before proposal/render/provider dispatch. The actual
   Ask host presents the projection when Activity opens. Use the existing
   Needs a decision copy for exactly awaiting-choice with a nonnull decision,
   after uncertain/busy/committed/current-draft precedence and before the
   existing paused/stopped fallback. Retained decisions after Pause/Stop do
   not satisfy that execution predicate. Grouping already places the initial
   decision in Needs Attention; review ID, Stop and snapshot fields stay intact.
2. ContextRecordCard names every saved direction's Inspect, Include/Remove
   and Delete Saved Direction controls generically. Associate each action
   with its existing visible direction name, in action-then-title order.
   One unconditional useId supplies instance IDs for the existing title and
   visible action spans. Apply aria-labelledby only to named directions;
   compared/written/unresolved/veto records retain their existing names.
3. The same card already states whether deleting the direction deletes its
   owned preview or retains a shared reference. Identify that exact paragraph
   and reference it from direction Delete through aria-describedby. Preserve
   the ownsPreview selection supplied by storage; preview URL presence does
   not select the consequence. Keep all visible copy, article names, classes,
   disabled states and guarded callbacks. Add no confirmation or authority.

Ownership: activity/activityProjection.ts; context/ContextRecordCard.tsx;
context/AskContextPanel.test.tsx; context/ProjectContextWorkspaceAdapter.test.tsx;
tests/e2e/cp-context.agent-run.browser.spec.ts and
tests/e2e/cp-context-forget.agent-run.browser.spec.ts, plus root records.
Migrate exactly 15 existing named-direction queries to full anchored regular
expressions using existing action copy and their existing fixture names:
Soft amber, Restrained warmth, Evening amber and Quiet daylight. Preserve
query scopes, pre-rename timing, storage/inclusion/preview/callback assertions
and all generic record queries. No new fixture, copy/helper or test is added.

Preserve data/Undo, consent/Stop, provider boundaries, accounting and fixed
limits. No execution, storage, coordinator, transport or schema changes.

## Deferred acceptance

```sh
npm test -- src/ui/automation/agentRun/creative/partner/activity/activityProjection.test.ts src/ui/automation/agentRun/creative/partner/context/AskContextPanel.test.tsx src/ui/automation/agentRun/creative/partner/context/ProjectContextWorkspaceAdapter.test.tsx
npm run verify:quick
npm run gate
```

At the authorized end, inspect both real initial decisions with no draft in
Activity: Needs a decision in Needs Attention, and Open Review targets that
same assignment. Require no proposal/render/provider dispatch before the
decision resolves. Preserve null-decision, paused/stopped retained-decision,
current draft, committed, busy and uncertain precedence. Existing coordinator
cases establish transitions but do not yet demonstrate their Activity label.

Inspect complete names for multiple named directions and multiple mounted
instances, both inclusion states, rename updates, disabled controls, keyboard
flow and speech. Inspect both preview-ownership deletion descriptions and
generic compared/written/unresolved/veto names. Reuse the migrated existing
Context browser readers with all storage/consumption/cross-tab assertions.
Identical visible direction names may still yield identical accessible names;
do not invent hidden identifiers to distinguish them.

No tests, checks, builds, browser/server work, installs or gates ran in UX103.
The single accidental whitespace check belongs to UX102 and remains disclosed
there. All native naming/description/speech/focus, runtime status behavior,
typing/source/docs and combined emitted fit remain unverified. Qualify the
combined frozen tree once testing is authorized, under fixed limits/runtime.

## Outcome and continuation

Implementation and the 15 existing reader migrations are written. Actual
GPT-6.1 Sol architecture, adversarial and product/accessibility source reviews
are CLEAR, with no correction required.
Expanded independent lanes continue inspecting series selection/recovery,
delayed provider-key actions and repeated Activity control names. A no-change
finding remains an acceptable discovery outcome. One writer and serial
integration remain mandatory. UX43–103 remain local/unqualified; qualified
main stays unchanged.

## Remaining discovered work

- creativePartnerSeriesRuntime retains stopRequested after stopped preparation,
  although retained checked drafts permit a fresh exact review/publication.
  New publication therefore exposes disabled Stopping in Series and Activity.
  Independent design review of request-local reset and Stop revocation is
  pending; prioritize this bounded engine correction next.
- Series ready-target selection and inspection appear enabled while exact
  review is busy, but the existing controller silently refuses both gestures.
  The UX lane supports a presentation-only busy lock through the four existing
  card components. Preserve publication-specific wording and checked values.
- Intake's successful delayed Forget unconditionally clears shared browser
  arming. A newer different provider acknowledgement can be overwritten; a
  source-only fix also needs review of same-source change-and-return. Independent
  review supports a mount-local source/acknowledgement generation, with actual
  gesture, source change and unmount retirement. Keep failed Forget unchanged.
- Agent Run and the older planner present failed or pending key lookup as no
  key stored. Ask already carries checking/listed/unreadable metadata. A future
  correction must preserve fail-closed eligibility and exact recipient binding.
- Repeated Activity Open Review/Stop actions need their supplied visible title.
  Design/reader inventory is GO: seven positive readers plus one negative Stop
  absence reader across five files. Repeated Series Review titles remain a
  visible-title limitation; instance IDs alone do not distinguish their names.

These are source findings and queued designs, with no runtime reproduction.
No extra product changes are included in UX103. Partial/subset Series guidance
needs no additional copy change by the completed UX discovery.

## Local commit receipt

Staged product/reader/changelog binary-diff SHA-256:
5c363329d0b768c2e3ce74ea2f48605cd10678d4a2f996d65ca549f99e76e932
(two product files, four migrated readers and CHANGELOG only). This is local
bookkeeping, not qualification. Commit hooks are bypassed under the owner's
testing deferral; main integration and publication remain unperformed.

## Continuation

UX104 continues from b9d90832 with the prioritized Series Stop request-ownership
correction after independent architecture/adversarial design. The other queued
findings and all UX103 acceptance retain their recorded unqualified state.
