# UX123 — Exact Job Refresh Recovery

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md and
ux120-exact-job-verification-ownership.md / ux121-jobs-refresh-admission.md.
Baseline: locally committed UX122 at 9061a3f0 in codex/agent-engine-ux.
Qualified main stays b2ddd3c1. Date: 2026-10-01.
One builder owns two products and one necessary existing copy-reader migration,
then returns ownership to root. Root owns the source-discovered focus correction
and its existing dependency-reader migration. Independent GPT-6.1 Sol
product/accessibility, architecture and adversarial designs are GO.
All executable acceptance stays deferred under “also dont test until end”.

## Evidence and bounded goal

A healthy refresh can return false when a newer read or local job mutation
supersedes it. UX121 correctly retains the exact request as unverified, but
healthActionLabel is null and the existing button lives inside conditional
health presentation. Only a temporary screen-reader announcement explains the
unresolved request; closing and issuing Review again is the available recovery.

Keep one explicit Refresh Jobs control and a persistent plain description for
that unresolved exact request. Reuse the existing refresh handler and admission,
focus, Retry and one-use rules; do not add automatic reads or new authority.

## Suggested implementation and ownership

Falsify each seam before editing; report deviations here. Own only
jobs/AutomationJobsDialog.tsx, jobs/automationJobsCopy.ts and the necessary
existing copy-import migration in jobs/AutomationJobsDialog.test.ts. Final
product review also requires the existing shared/qr1abExhaustiveDeps behavior
reader's exact condition string to follow the correction below.

1. Private reactive exactRequestRetryToken starts null. Arm it only in the
   existing handoff === unverified path, before fallback scroll/focus and
   outside the one-shot announcement condition. Focus can synchronously reenter
   app state; no late unconditional write may overwrite a newer latch. Keep the existing announcement ref
   and once-per-request speech behavior independent. A ref-only visibility
   change is insufficient when the identical announcement string bails out.
   Visibility requires the current exact request token. Keep the latch through
   pending Retry; clear committed close and clear the matching token before
   existing exact/missing onExactTargetResolved with a token-matching functional
   setter. Do not clear in effect cleanup/Strict replay. A standalone caller may keep
   the resolved prop, so prop disappearance alone cannot clear recovery.
2. Move the one existing Refresh button to a fixed sibling slot after health
   and visible feedback, before privacy. Show it for healthActionLabel or the
   current retry latch; health label has precedence. Keep the same native
   element while either reason persists, without key/swap. Preserve existing
   refreshHealth(event.currentTarget), pending disabled/aria-busy and 44px
   focus-ring theme. Do not duplicate the button.
3. Display the existing unverified sentence as a plain persistent paragraph
   only for the current latch and an absent exact row in reactive jobs/sections.
   No DOM query during render; a cached visible exact row is positive evidence.
   Use an unconditional useId and aria-describedby only when that paragraph is
   present. No new live role; existing announcements remain.
4. Extract the existing Refresh Jobs label and unverified sentence into
   automationJobsCopy. Reuse them at the health helper, live announcement and
   new description/button. Keep Retry Loading Jobs and other copy unchanged.
   Migrate the three existing Refresh Jobs health-label expectations to the
   exported copy constant. No new test cases, fixtures or other assertions.
5. Product actual-source review discovers newly reachable generic focus theft:
   a healthy exact Retry can correctly focus its row or protect input/modal
   focus, then the existing generic health-recovery RAF overwrites it. Queue
   focusAfterHealthRecovery only for status feedback when the captured
   targetToken is null. Exact-request Retry uses its existing exact handoff
   exclusively. Ordinary no-target health recovery retains existing behavior.
   Migrate only the existing qr1ab source string for this conjunction; no new
   fixture/case/assertion and no dependency/effect change. Final delta review
   is required before recording clearance.

Retain exact-row-first resolution, protected/nested focus, Retry allowance,
health heading/focus priority, search disabling, visible feedback filters and
one-use consumption. No Host/store/public API, durable state, execution,
data/Undo, consent/Stop/provider, resource accounting or fixed-limit change.
SECTION MAP and callback dependencies remain meaningful. This is a correction
of an existing recovery control, not a new subsystem in the large dialog.

## Limits

The existing dialog-wide healthRefreshPending may span request replacement
until the older refresh settles; this slice does not change that ownership.
Previously queued ordinary health-recovery focus remains separate; the new
condition routes focus queued by exact-request Retry settlement only.
Element continuity is required while a health/current-retry reason keeps the
button mounted, not after both reasons end. True refresh admission is still
publication-time evidence rather than continuing or atomic snapshot freshness.
Do not add a success message for healthy false or automatically consume it.

## Deferred acceptance

```sh
npm test -- src/ui/automation/jobs/AutomationJobsDialog.test.ts src/ui/automation/jobs/AutomationJobsDialog.focus.test.tsx src/ui/automation/jobs/AutomationJobsDialog.cancel.test.tsx src/ui/automation/jobs/AutomationJobsDialog.series.test.tsx
npm run verify:quick
npm run gate
```

Meaningful extensions remain unwritten/unrun until authorized end acceptance:

- Healthy false with absent target exposes Refresh and persistent explanation;
  Retry true resolves exact/missing once. Repeated false and rejection retain
  recovery without automatic retry or a refreshed claim.
- Health appears/disappears while held Retry keeps the same connected button;
  existing focused-button allowance works, moved/nested focus stays protected.
- Replacement token, clear, close/reopen and Strict replay retire old recovery.
  A caller retaining resolved exactTarget does not retain an obsolete action.
- Reactive exact row removes the unverified description without taking focus
  from a protected child. Current health recovery still works independently.
- Native focus/speech, touch, zoom/wrapping, typing/source/docs and the combined
  fixed bundle fit remain unqualified.

No tests, quick/type/lint/docs/source checks, builds, browser/server work,
installs or gates now. Main stays unchanged until one authorized shared gate
passes on the frozen combined tree.

## Outcome

Product/accessibility, architecture and adversarial designs are GO. The
implementation changes two products and two existing readers, adding
sixty-three lines and removing twenty. The three existing Refresh Jobs health
assertions import the extracted label; no new cases/fixtures. Root removes the
builder's close-intent reset and restores original close callbacks/dependencies:
the existing committed !open effect clears even a parent-cleared target, while
refused close intent retains recovery. Exact/missing still clears only the
matching latch before callbacks. Product review identifies the newly reachable
generic health-focus conflict. Root adds the captured-null-token conjunction and
migrates its existing dependency-reader string; exact-request Retry now uses
only its guarded exact handoff for focus. Final independent GPT-6.1 Sol
architecture, adversarial, product/accessibility and reader actual-source
reviews of the revised frozen tree are CLEAR; no remaining required correction
or migration. No new cases/fixtures and no executable checks.
No executable qualification implied. UX43–123 remain local/unqualified.

## Continuation

Separate engine discovery, architecture and adversarial source designs are GO
for bounded pre-run Mark retirement in Workspace. Keep an exact pending
{ document, retired } record installed until its owning finally, after existing
synchronous refusals. Repeat busy presses stay ignored. Compose mounted/live
document/record currentness before advisory/Library work and after target await.
Clear/Stop retires before its controller early return; committed document
changes retire after transient-branch exclusions and before preview/recovery
returns, with direct clearRunForDocumentChange and dedicated teardown covered.
Retirement keeps the slot and shared busy state until settlement; finally clears
only its own record. One-argument Mark, four guarded run calls, valid opening,
settlement callbacks and issued Library records stay unchanged. No existing
reader migration is identified. UX124 now implements this bounded correction
with final independent source clearance. Held-create/add, A→B→A, repeated Mark,
fresh-after-settlement and native acceptance remain deferred.

That record does not cover newer same-document Prepare/Run or goal changes;
canMakeIt currently ignores handoffBusy. Do not claim all foreground gesture
retirement or place it in generic invalidatePreviewAuthority. Already-open
pause behavior and the complete cross-project Ask Context reset lifecycle
remain separate. The examined Activity navigation paths need no patch.

## Local commit receipt

Staged product/readers/changelog binary-diff SHA-256:
c7d73a50cfb15b598f51ad2dc4b20d8358a1147efdb9174112b0178a175990c9
(two products, two existing readers and CHANGELOG only). This is bookkeeping,
not qualification. Hooks are bypassed under the owner's testing deferral; no
main integration, publication or executable acceptance is implied.
