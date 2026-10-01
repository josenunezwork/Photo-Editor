# UX118 — Retired Context Reset

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md and
ux114-start-fresh-refusal-clarity.md. Integrate after UX117's local slice.
UX117 is locally committed first. Product baseline: 043680c0,
codex/agent-engine-ux; qualified main stays
b2ddd3c1. Date: 2026-10-01. One builder owns five product files, then returns
ownership to root. Independent GPT-6.1 Sol architecture, adversarial,
product/accessibility and reader lanes inspect source. All executable
acceptance remains deferred under “also dont test until end”.

## Evidence and bounded goal

projectContextController.invalidate clears includedManifest before notifying
the host. Delete/Forget and authoritative storage retirement reach this path.
Host context-invalidated leaves runtime contextCurrent=false, refusing
Submit/Steer. Mounted AskContextPanel requires a non-null includedManifest for
Fresh; healthy inventory refresh does not acknowledge canonical null. Empty
inventory can leave no mounted route to the existing checked reset.

Expose an explicit acknowledged Start Fresh choice after this mounted owner
withdraws context. The flag is conservative retirement evidence: hadContext
includes hostInstalled before acknowledgement. Do not claim prior successful
use, definite runtime refusal or general request readiness. Preserve saved
records, kept edits and checked reset acceptance.

## Suggested implementation and ownership

Falsify each seam before editing; record deviations here. Own exactly:

1. creative/partner/context/projectContextController.ts: add needsContextReset
   to the UI snapshot, initially false. In invalidate retain prior flag OR
   existing hadContext before clearing inclusion. Only current accepted
   literal-true positive installation after completed checked storage, or
   accepted Fresh, clears it. Healthy refresh, repeated invalidation, refusal,
   failed operations and stale completions retain it. Capture options.projectId
   at construction; expose read-only getProjectId on the existing frozen
   controller. It identifies this owner, not current project availability.
2. contextPresentationTypes.ts: add optional needsContextReset,
   startFreshProjectId and a distinct no-argument Fresh callback. Keep ordinary
   onStartFresh(exactManifest) unchanged and default new options inert.
3. ProjectContextWorkspaceAdapter.tsx: supply reset flag, fixed controller
   identity and dedicated callback only for pending reset. Existing canonical
   null startFresh uses busy-only availability; saved inclusion/saving/inspection
   retain storage currentness gates. Keep existing loaded projectId presentation
   so Edit Brief is not accidentally enabled on unreadable storage. No caller
   prop, Host/hook or Return API change is needed.
4. AskContextPanel.tsx: define explicit reset choice from flag===true,
   includedManifest===null, nonempty alternate reset owner ID and dedicated
   callback. Its guidance is independent of busy; button enabled additionally
   requires startFreshAvailability.enabled. Preserve the exact-manifest
   matching branch and callback. Use unconditional useId and a conditional
   aria-describedby pointing only to visible guidance. Keep this paragraph
   beside Fresh independently of operationStatus/form routing. When loaded
   projectId is null and this explicit reset choice exists, replace only the
   ordinary noProject body with existing COPY.unavailable; default no-project,
   records and Edit Brief behavior stay.
5. contextCopy.ts: add the complete instruction:
   “Choose Start Fresh to leave saved project context out of this ask, or review
   and include current context again.”

Preserve UX109/114 canonical-null acknowledgement, literal true acceptance,
Fresh epoch/current-owner/busy-owner finalization, exact ticket/manifest Refresh,
positive unchanged ticket, saved data/Undo, consent/Stop/source/provider
boundaries, resource accounting and fixed bundle limits. Do not derive reset
from generic failure==='stale', callback or alternate identity alone.
No new cases/fixtures during deferral; only necessary existing-reader
migrations. Reader inventory finds real controller factories/partial snapshot
assertions and default exact-manifest panel tests; no migration is identified.

## Invalidation ordering

Existing invalidate notifies UI listeners before options.invalidateContext.
Publishing the reset flag can let a synchronous listener begin Fresh before
the older invalidation reaches runtime. Adversarial source review and root's
actual host inspection resolve the stated production sequence without a
reorder: acknowledged canonical null clears the host's selected context before
returning true; the older host invalidate then returns for null selection.
Refused Fresh retains selection, so unconditional outer invalidation must still
retire it. Keep current controller order, including local clear before an
external callback throws. Merely skipping by a changed epoch loses required
stale retirement on refusal. Arbitrary replacement callbacks/custom subscriber
serialization remain outside this production proof; no blanket redesign.

## Deferred acceptance

```sh
npm test -- src/ui/automation/agentRun/creative/partner/context/projectContextController.test.ts src/ui/automation/agentRun/creative/partner/context/AskContextPanel.test.tsx src/ui/automation/agentRun/creative/partner/context/ProjectContextWorkspaceAdapter.test.tsx
npm run verify:quick
npm run gate
```

Meaningful extensions remain unwritten/unrun until authorized end acceptance:

- Real Include → Delete/Forget → empty inventory → accepted Fresh → request
  without saved context; retain saved data and kept edits.
- Unreadable inventory/loaded project null still offers explicit checked reset
  for the selected owner, with truthful unavailable copy and Edit Brief disabled.
- Refused/reset failure, busy and repeated invalidation retain provenance and
  guidance; accepted current positive/Fresh clears it. Generic stale input
  without prior retirement does not enable default no-manifest Fresh.
- Held old Refresh/write/install vs accepted newer inclusion/Fresh cannot erase
  a newer owner's state. Cover synchronous invalidation/listener/host reentry.
- Guidance remains discoverable while retained forms are open; native keyboard,
  description speech, status/refusal, focus and wrapping require acceptance.

Body switches retain the controller. Project replacement/removal/full unmount
lose the private flag; cross-owner recovery remains separate. No tests,
quick/type/lint/docs/source checks, builds, browser/server work, installs or gates
run now. Main stays unchanged until one authorized shared gate passes on the
frozen combined tree.

## Outcome

Architecture resolves the selected identity seam through a construction-captured
controller accessor, keeping five products and no required caller migration.
Independent product/adversarial design supports the provenance-based optional
route and current production invalidation order. The five-product implementation
adds 30 lines and removes eight. Final independent architecture, adversarial,
product/accessibility and reader actual-source reviews are CLEAR; no required
correction or existing-reader migration is identified. Product follow-up retains
both recovery instruction and existing saved-record/kept-edit assurance; native
wrapping and description speech remain unrun. No new cases/fixtures or executable
qualification. UX43–118 remain local/unqualified and main stays unchanged.

## Continuation

Independent source discovery identifies stale region presentation after Clear
during the common run prelude's held Library target preparation. A bounded
Workspace-only optional currentness callback must fence both opener publication
and caller settlement; previously issued Library writes remain intact. Product
and adversarial design reviews are pending. Separate Jobs discovery identifies
an old exact target's unowned refresh status prematurely resolving a newer
target while mounted; architecture design review is pending. Neither next
slice is implemented here. Broader foreground/early admission/effect lifetime,
terminal grant lifecycle and cross-owner Context recovery remain separate.

## Local commit receipt

Staged product/changelog binary-diff SHA-256:
ddb93c56ffc45cadaa12f805c10a4d4a4a9a3c412968b25c0ec3c2122f418614
(five product files and CHANGELOG only). This is bookkeeping, not qualification.
Hooks are bypassed under the owner's testing deferral; no main integration,
publication or executable acceptance is implied.

UX119 implements the prepared common-prelude region presentation correction
with final independent actual-source clearance. Exact-target Jobs discovery,
architecture, adversarial and product design are GO for an owned verification
record; implementation remains pending. A separate data-boundary lane examines
the existing refresh wrapper's promise-settlement versus snapshot-admission
contract without changing it in either slice.
