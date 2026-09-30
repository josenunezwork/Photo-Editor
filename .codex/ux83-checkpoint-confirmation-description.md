# UX83 — Checkpoint Confirmation Description

Read AGENTS.md, PLAN.md, UX79/80 and docs/agents/spec-authoring.md first.
Start at clean f04f0cfd in the attached agent-engine-ux worktree. Root is
the sole writer; GPT-6.1 Sol specialists independently review source.
The owner says not to test until the end. Defer tests, quick/type/lint/docs/
source checks, builds, browser/server/smoke, installs and gates. Keep qualified
main b2ddd3c1 unchanged and this resumed candidate local/unqualified.

## Source evidence and goal

RunCheckpointRow's confirming paragraph explains native Undo, the removed
suffix, retained prefix, revision transition and native Redo. Neither Confirm
nor Cancel references it. The owning reveal gesture focuses Cancel, whose
UX80 name identifies the checkpoint but omits those consequences. Multiple
rows may stay open. This is source evidence, not native reproduction.

Expose the existing visible consequences as the accessible description of
both actions, matching UX79's whole-run control without changing layout.
Independent GPT-6.1 Sol architecture, product and adversarial designs are GO.

## Suggested design, constraints and ownership

Add one unconditional useId inside private RunCheckpointRow before its early
returns. Set that ID on its existing confirming paragraph and reference it
from both existing buttons. Each row owns its ID; never derive it from the
checkpoint index or put a shared description on the list. Record justified
design deviations.

1. Preserve names, copy, classes, element order, roles, row keys, public props,
   refs, phases and gesture-owned focus. Add no wrapper, control or live region.
2. Preserve exact reviewed plan/index dispatch, two explicit presses, no timer,
   withdrawal, conservative failure handling and native Undo/Redo semantics.
3. Preserve data, consent/Stop, providers, resource accounting, lazy residency
   and fixed budgets. Add no module/dependency or execution authority.
4. Root owns RunCheckpointList.tsx, its existing fixture, CHANGELOG and this
   spec/index/appended PLAN. Specialists remain read-only. Existing workspace
   and whole-run control are inspected seams, not implementation targets.

## Readers and deferred acceptance

Current names and structural readers need no migration. Both selected source
files are already in the rollback inventory. Add no scanner exemption or SHA/
source-routing change. The list's index keys preserve row instances, and the
parent run-context key remounts them when ownership changes. Description and
buttons share the confirming branch, so cancellation, execution, withdrawal
or outcome removes them together. Same-row rerenders retain the ID while the
paragraph follows current visible plan text.

Extend the existing two-press and simultaneous 3/1 cancellation cases with
the actual nonempty paragraph, exact referenced DOM node and name plus
computed description for both controls. Pass explicit accessible names to
the fixture helper: checkpoint Cancel's contextual name differs from its
visible label. Require distinct per-row IDs and concrete Undo/count/prefix/
revision/Redo text. Preserve exact dispatch, zero Cancel calls and focus;
cancel one row and retain the other row's exact paragraph/button nodes.
All prepared acceptance stays unrun. Existing pointer fixtures do not prove
native Enter/Space or speech behavior. Add no fixture file.

At the authorized end, run:

```sh
npm test -- src/ui/automation/agentRun/run/RunCheckpointList.test.tsx src/ui/automation/agentRun/run/RunRollbackControl.test.tsx src/lib/automation/agent/run/agentRunRollback.test.ts
npm run verify:quick
npm run gate
```

Use UX42's qualified runtime and one shared gate on the frozen combined tree.
The gate owns full verify/build/unit/default and Agent Run browser/census/
budget acceptance. Inspect Enter/Space reveal, safe Cancel and subsequent
Confirm speech, simultaneous rows, withdrawal, focus visibility and touch/
narrow/zoom behavior. Native timing/repetition, typing/source/docs and combined
emitted fit remain unknown; prior Agent Run headroom was 0.29 kB. Increase no
budget. Record actual-diff source reviews, unrun acceptance and staged
product/changelog fingerprint. Commit locally with hooks bypassed under the
owner's deferral; UX43–83 remain unqualified.

## Local implementation and source review

RunCheckpointRow now owns one unconditional useId. Its existing consequence
paragraph has that ID, and both confirming actions reference it. The diff
preserves current names, visible copy, classes, DOM order, row/run ownership,
refs, phases, focus guards and exact reviewed-plan/index dispatch. No new
module, dependency, wrapper, live region, public API or authority is added.

Independent GPT-6.1 Sol architecture, product/accessibility and adversarial
actual-diff source reviews are CLEAR. No reader exemption, source/SHA migration
or design deviation is needed. Root alone changes the owned files.

Two existing fixture cases are extended; no case or fixture file is added.
They require actual nonempty row paragraphs, exact description references and
name plus computed-description queries for both actions. Simultaneous 3/1
confirmations require distinct IDs and concrete Undo/count/prefix/revision/
Redo text. Cancellation removes its own paragraph and retains the sibling's
exact connected paragraph/buttons. Current focus and zero Cancel calls remain;
explicit confirmation retains the exact-one/exact-plan/index port assertion.
These prepared pointer/component assertions remain unrun.

No test, quick/type/lint/docs/source check, build, browser/server/smoke,
install or gate ran. Native Enter/Space, description timing/repetition,
withdrawal announcements, focus visibility, touch/narrow/zoom, actual Workspace
execution, typing/source/docs acceptance and fixed combined emitted fit remain
unverified. Commit locally with hooks bypassed under the owner's deferral;
qualified main b2ddd3c1 stays unchanged. UX43–83 remain local/unqualified until
one authorized shared gate passes on the frozen combined tree.

Staged product/changelog binary-diff SHA-256:
`215675b22bf8f3780d45b8116c8de4991f47afd0106a618b8846f722b3a411d5`

The fingerprint covers RunCheckpointList.tsx and CHANGELOG only; the fixture
and records are excluded. It identifies this reviewed local slice, not
qualification evidence.
