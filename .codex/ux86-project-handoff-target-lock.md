# UX86 — Project Handoff Target Lock

Read AGENTS.md, PLAN.md, UX85 and docs/agents/spec-authoring.md first.
Start at clean 87b59a6f in the attached agent-engine-ux worktree. Root is
the sole writer; GPT-6.1 Sol specialists review source independently.
The owner defers tests until the end: run no tests, quick/type/lint/docs/
source checks, builds, browsers/servers/smoke, installs or gates. Keep qualified
main b2ddd3c1 unchanged and this resumed candidate local/unqualified.

## Source evidence and goal

ApplyRunToProject.apply saves the minted recipe and awaits
onOpenAutomateProject(selectedProjectId) under its existing applying flag.
The native project picker stays enabled. The production Workspace callback
captures project A, awaits addCurrentDocument's thumbnail/snapshot/Library
writes, then opens A. Choosing B while that work is pending displays B even
though the admitted operation still targets A. This is inspected source
evidence, not native reproduction.

Keep the mounted native picker on its admitted target until the existing
handoff settles, then permit a fresh choice. Preserve the original operation.

## Suggested design, constraints and ownership

Add only disabled={applying} to the existing bridge project select. The
existing finally releases applying on fulfillment and rejection. Record
justified deviations here.

1. Preserve parent busy semantics, selected-ID/scope/default derivation,
   callbacks, recipe save/open order, feedback and all ADR0028 exact copy.
2. Preserve rollout eligibility/grants/rehearsal, queue review, target/test-photo
   consent, data/Undo, Stop, provider/recipient boundaries and resource limits.
3. Preserve other markup/classes, labels/IDs, focus logic and lazy residency.
   Add no state, ref, cancellation, dependency, authority or budget change.
4. The lock covers native changes in one mounted pending handoff. It adds no
   fence for externally replaced project props, remounts or stale ownership.
5. Root owns workspace/ApplyRunToProject.tsx, its existing fixture, CHANGELOG,
   this spec/index and appended PLAN. Workspace's production callback, Library
   helper, rollout contracts and copy remain inspected seams.

## Prepared acceptance and report

No affected label/ID, six-string, scope-choice, source/SHA or rollout reader
is identified. Extend the existing chosen-project/provenance case into a
resolve/reject table with a held typed Promise<void>. Witness enabled A and
available B, then one saved recipe/provenance and one exact A callback while
picker/offer are disabled. Attempt native B selection and a second press;
the shown target and calls must stay A/one. Settle and require existing truthful
feedback plus unlock. Select B, explicitly submit and require a second exact
B callback/save. Retain existing scope/default, missing-project and no-project
failure cases. No fixture file is added; all prepared cases remain unrun.

```sh
npm test -- src/ui/automation/agentRun/workspace/ApplyRunToProject.test.tsx
npm run verify:quick
npm run gate
```

At the authorized end, inspect actual snapshot/Library delay, native disabled
appearance and keyboard/focus, fulfillment/rejection unlocking and subsequent
choice. Check the empty-project create path and explicit batch review. Use
UX42's qualified runtime and one shared gate on the frozen combined tree;
the gate owns full verify/build/unit/default and Agent Run browser/census/
budget acceptance. Typing/source/docs and combined emitted fit remain unknown;
prior Agent Run headroom was 0.29 kB. Increase no budget. Record actual-diff
reviews, unrun acceptance and staged product/changelog fingerprint. Commit
locally with hooks bypassed under the owner's deferral; UX43–86 stay unqualified.

## Retained discovery

1. Opacity comparison permits a current-value candidate. Its coordinator
   consumes the one-use session and returns no-op, but ContactSheet reports
   generic failure and subsequent selection-stale implies a document change.
   Generate remains disabled until explicit Discard. Retain result-specific,
   copy-owned truthful feedback and discard/generate recovery for fresh review;
   preserve session consumption and UX47 busy/selection behavior.
2. AgentRepairOfferCard's existing authority paragraph is not associated with
   Undo & Try Again or Keep Reviewing. Source review supports a per-instance
   description association with unchanged names/copy/handlers and a meaningful
   existing explanatory-case extension. Retain for fresh caller/reader review;
   native repetition/verbosity remains unknown.

Both findings are outside UX86 ownership and remain unchanged.

Status note (2026-09-30): UX87 selects the opacity comparison finding for a
separate local copy repair and prepared acceptance. UX86's project handoff
product stays unchanged; repair-action descriptions remain for fresh review.

## Implemented outcome and source review

The only product change is disabled={applying} on the existing bridge select.
The existing finally still releases it; all copy, other markup/classes, target
derivation, handlers, save/open order and rollout boundaries remain intact.
No design deviation, reader migration, new dependency or budget change is needed.

The existing chosen-project/provenance case is replaced by two held settlement
rows, for one net additional case and no new fixture file. Both retain the
recipe tag/step assertions and prepare pending A/one-save/one-callback evidence,
inert native B/repeated-press attempts, fulfillment/rejection feedback and
unlock with A still selected, then a positive explicit B save/callback. Existing
scope/default, missing-project and no-project failure cases stay unchanged.
The persistence port is mocked; this does not witness actual Library writes.

Independent GPT-6.1 Sol architecture, adversarial and product/accessibility
actual-diff reviews are CLEAR, with no necessary correction. Each reads source
only and changes no files. These reviews support the bounded mounted native
lock and prepared asynchronous fixture; they do not qualify either one.

All acceptance remains unrun. Actual thumbnail/snapshot/Library timing,
native disabled appearance/speech, keyboard/tab/focus and modal continuity,
fulfillment/rejection unlocking, fresh choices, empty-project creation,
narrow/zoom layout, typing/source/docs checks and the fixed combined emitted
fit remain unverified. Qualified primary main stays b2ddd3c1; UX43–86 remain
local/unqualified. No test, check, build, browser, install or gate ran.

## Local commit receipt

Staged product/changelog binary-diff SHA-256:
e954049ef483fa283cff6ce6a0788a9aae07195390b6be08151c8d45dc139276
(workspace/ApplyRunToProject.tsx and CHANGELOG.md only; prepared fixture and
planning records excluded). This is bookkeeping, not qualification.
Commit with hooks bypassed for this invocation under the owner's deferral.
