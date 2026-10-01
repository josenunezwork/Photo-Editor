# UX116 — Cancellation Feedback Visibility

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md and
ux111-cancellation-notice-ownership.md. UX115 is committed first; baseline
product HEAD is clean edd2e4c5. Date: 2026-10-01.
Qualified main remains b2ddd3c1. One builder owns one product file, then returns
ownership to root. Independent GPT-6.1 Sol architecture, adversarial,
product/accessibility and reader lanes inspect source. All executable
acceptance remains deferred under “also dont test until end”.

## Evidence and bounded goal

AutomationJobsDialog.JobRow renders feedback ?? cancelNotice. Pinning a running
job leaves feedback after its pending state clears. Cancel then remains
available, and confirmCancel publishes the exact-attempt requested notice in
the parent. The old pin sentence masks that acknowledgement and its settled
result. A held Target Results CSV read can likewise settle after confirmation,
set row feedback and hide an already visible cancellation notice. UX101 permits
Cancel while that read is pending; UX111 correctly owns the parent notice.

Show both independent operation facts. Preserve cancellation ownership and
durable exact-job control behavior; do not substitute one priority that merely
hides the other fact.

## Suggested implementation and ownership

Falsify the seam before editing; record deviations here. Own only
jobs/AutomationJobsDialog.tsx and necessary existing-reader migrations.

Replace the combined conditional paragraph with two conditional paragraphs:
cancelNotice first, feedback second. Each retains its existing mt-2,
text-[11px], text-secondary presentation and role="status". Keep original copy,
truthy conditions and the surrounding durable-control paragraph unchanged.
No new state, callback, token, label, focus behavior or assertive announcement.

Preserve exact-attempt latest confirmation, committed-close retirement,
operational/History exact-job notice routing, confirmation semantics, Cancel
availability, local pending state, download request semantics, background
narration and durable late-cancel evidence. No store, ledger, persistence,
provider, data/Undo, Stop/consent, accounting or fixed-limit change.

Independent design reviews support the two factual paragraphs with cancellation
first for reading priority. DOM order does not establish native announcement
order. Reader inventory finds exact cancellation text/status assertions,
dedicated narration locators and a broad browser status lookup before either
feedback exists. No required migration is currently identified; no new cases
or fixtures during deferral.

## Deferred acceptance

```sh
npm test -- src/ui/automation/jobs/AutomationJobsDialog.cancel.test.tsx
npm run verify:quick
npm run gate
```

Meaningful extensions remain unwritten/unrun until authorized end acceptance:

1. Pin a running job, confirm Cancel with the write held, and observe both
   pin feedback and exactly one current requested acknowledgement.
2. Settle current cancellation with success or refusal/rejection; its factual
   replacement stays visible beside unrelated row feedback.
3. Hold Target Results CSV, confirm Cancel, then settle CSV with success,
   empty results or rejection. Neither message masks the other.
4. Preserve row reclassification, old-attempt silence, close/reopen retirement
   and durable terminal late-cancel copy.
5. Inspect native polite announcements, nested confirmation focus return and
   narrow wrapping. Qualify combined typing/source policy and fixed bundles.

No tests, quick/type/lint/docs/source checks, builds, browser/server work,
installs or gates run now. Main stays unchanged until one authorized shared
gate passes on the frozen combined tree.

## Outcome

Independent architecture, adversarial and product design is GO. Reader
inventory indicates no required migration. The one-product implementation is
written, with seven insertions and two deletions. Final independent
architecture, discovery, adversarial, product/accessibility and reader
actual-source reviews are CLEAR. No required correction, reader migration or
new cases/fixtures. UX43–116 remain local/unqualified; no executable
qualification is implied.

## Queued Context recovery design

Independent architecture, adversarial and product discovery identify an
automatic-context-retirement recovery gap. Controller invalidation after
Delete/Forget or authoritative storage failure clears includedManifest before
notifying the host. Runtime context-invalidated retains stale context with
contextCurrent=false, refusing Submit/Steer. Mounted AskContextPanel currently
requires a non-null included manifest for Fresh; healthy inventory refresh
does not acknowledge canonical null. Empty inventory can leave no mounted
route to the existing checked reset.

The next bounded candidate owns projectContextController.ts,
contextPresentationTypes.ts, AskContextPanel.tsx,
ProjectContextWorkspaceAdapter.tsx and contextCopy.ts. It requires:

- Initialize a private snapshot needsContextReset fact false. In invalidate,
  retain the prior flag OR existing hadContext before clearing inclusion.
  Never infer it from a generic stale failure. Only current accepted literal
  true positive installation or Fresh clears it; repeated invalidation, healthy
  refresh, failed/refused/reset and stale completions retain it.
- Preserve ordinary onStartFresh(exactManifest). Add a separate optional
  no-manifest reset callback, inert by default and supplied only with the
  explicit flag, no current included manifest and selected mounted project.
  Use selected mount identity, because refused refresh can set state.project
  null. Existing Fresh availability uses busy-only admission for canonical
  null; inclusion/saving/inspection retain their storage gates.
- Keep guidance visible beside Fresh independently of operationStatus/form
  routing. Product suggests: “Choose Start Fresh to leave saved project context
  out of this ask, or review and include current context again.” Consider an
  unconditional useId with conditional description association; no new live
  region. Retain typed refusal/acknowledgement, inclusion/input and busy-owner
  behavior from UX109/114.

No Host/runtime/Return API change is proposed. hadContext conservatively
includes hostInstalled before positive acknowledgement, so the flag requires
explicit reset after local retirement; it does not prove successful inclusion
or definite runtime refusal. Forget preserves the selected project. Ask body
switches retain this owner; project replacement/removal/full unmount lose its
private flag, so cross-owner recovery remains separate.

This is a design GO within the same selected mounted owner, not implemented.
Reader inventory finds no handwritten controller snapshot literals; existing
controller/Workspace/Return readers use the real initialized controller and
partial assertions. Optional panel additions preserve default exact-manifest
callback/disabled behavior. The selected mount identity currently reaches the
hook, not the Adapter. A required Adapter identity prop would additionally
own its production caller and migrate four direct existing Adapter renderers;
architecture must resolve that seam before fixing the implementation file set.
Do not fall back only to state.project, which can be null on unreadable storage.
Real Delete/Forget/
empty inventory → accepted Fresh → context-free request, unreadable storage,
refusal retention, repeated invalidation, accepted reinstall/reset and stale
refresh ordering require future authorized acceptance. Preserve saved data,
Undo, source/Stop/provider boundaries, resources and fixed limits. A separate
architecture lane is narrowing existing late browser-grant retention after
Clear; no grant correction or broader foreground epoch is implemented here.

## Local commit receipt

Staged product/changelog binary-diff SHA-256:
0abb85a4fb1f1230722220dfa62aba80de6ce826be5a260751de26f1a5ba4f4d
(one product file and CHANGELOG only). This is bookkeeping, not qualification.
Hooks are bypassed under the owner's testing deferral; no main integration,
publication or executable acceptance is implied.

## Continuation

UX117 implements the exact local browser-grant admission cleanup. UX118 refines
the queued Context reset into a construction-captured controller accessor and
an optional reset-specific panel identity; ordinary loaded-project presentation
stays intact. Context invalidation reentry order is being source-reviewed before
implementation. All existing acceptance remains deferred.
