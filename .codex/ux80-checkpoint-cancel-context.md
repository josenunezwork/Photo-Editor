# UX80 — Checkpoint Cancel Context

Read AGENTS.md, PLAN.md, UX79 and the spec-authoring playbook first.
Start at clean 3c15d354 in the attached agent-engine-ux worktree. Root is
the sole writer; GPT-6.1 Sol specialists inspect source independently.
The owner says not to test until the end. Defer tests, quick/type/lint/docs/
source checks, builds, browsers, servers, smoke, installs and gates. Keep
qualified main b2ddd3c1 unchanged and this resumed candidate local/unqualified.

## Source evidence and goal

RunCheckpointRow owns independent confirming state. Opening checkpoints 3
and 1 therefore leaves two enabled buttons with the entire accessible name
Cancel. Workspace's rewindOffers supplies strictly partial checkpoints
newest first, and DecisionRegion mounts them beside whole-run rollback.
The list's region name identifies the topic but gives no per-button target.
This is source-supported naming evidence, not native reproduction.

Identify each pending checkpoint cancellation in its accessible name while
retaining the compact visible Cancel label and current local focus behavior.

## Suggested design and ownership

Add tiny UI sibling run/runCheckpointCopy.ts exporting
runCheckpointCancelAccessibleName(index), returning
“Cancel Rewind to Checkpoint {index}”. Import it sibling-locally in
RunCheckpointList.tsx and assign only the confirming Cancel aria-label.
The action-first name contains the exact visible word and existing target
vocabulary. Use offer.index, the original target/key/execution coordinate;
do not derive a list position, count or new sanitized index.

Root owns renderer, copy module, its existing fixture, CHANGELOG, this
spec/index, UX79 follow-up disposition and appended PLAN. Workspace,
DecisionRegion, offer construction, rollback contracts, port and focus
effects remain inspected seams only. Record justified design deviations.

1. Preserve visible text, classes, order, glyphs, touch targets, refs,
   onClick, local reveal/Cancel focus and independent row phases.
2. Preserve exact-plan/index execution, two explicit presses, no timer/
   auto-confirm/retry, busy exclusion, withdrawal/refusal and verdict guards.
3. Add no wrapper, ID, hook, state, global focus or authority contract.
   The pure copy helper stays in the existing lazy checkpoint graph.
4. Preserve data/Undo/Redo, consent/Stop, providers, resource accounting
   and fixed limits. Names grant no cancellation or rewind authority.

## Readers and deferred acceptance

Only two direct checkpoint Cancel-name readers need migration in
RunCheckpointList.test.tsx: the cancellation query for checkpoint 1 and
withdrawal table's checkpoint-2 Cancel arm. Import the new template;
preserve other reveal/Confirm and whole-run Cancel queries. Jobs/browser
Cancel readers found by bounded inventory belong to different surfaces.

agentRunRollback.test scans raw source, including comments, for its
allowlisted rollback/component symbols. The new pure copy file need not
name those symbols; its names/comment describe the target without importing
or referring to the execution cluster. No reader exemption is selected.
Any matching reference requires deliberate exact-file inventory assessment.
Membership, parent/row keys and existing source/SHA routing stay intact.

Extend the current cancellation fixture without adding a new case/file.
Open checkpoints 3 then 1, witness both distinct names, visible Cancel,
actual safe focus and both confirmation nodes. Cancel 1 by exact contextual
name, require its own reveal focus, zero port calls, removed own controls,
and the exact checkpoint-3 Confirm/Cancel DOM nodes still connected. Cancel
3 afterward, require its own reveal focus and still zero calls. Retain
exact-plan execution, withdrawal, busy and outcome acceptance. All additions
and migrated readers remain unrun; this is component-level prepared proof.

At the authorized end, run:

```sh
npm test -- src/ui/automation/agentRun/run/RunCheckpointList.test.tsx src/lib/automation/agent/run/agentRunRollback.test.ts src/ui/automation/agentRun/AgentRunWorkspace.rewind.test.tsx src/ui/automation/agentRun/run/AgentRunDecisionRegion.membership.test.ts
npm run verify:quick
npm run gate
```

Use UX42's qualified runtime and shared frozen-tree procedure for all
accumulated changes. The shared gate owns full verify/build/unit/default and
Agent Run browser/census/budget acceptance. Inspect native screen-reader
action lists, voice-command name matching, multiple confirmation keyboard
navigation, local Cancel/withdrawal focus, touch/narrow layout and zoom.
No native speech/focus, typing/source/docs or emitted-fit claim follows from
source review. UX42 had 0.29 kB Agent Run headroom; current fit is unknown.

Record actual-diff source reviews, prepared unrun changes, exact paths and
staged product/changelog fingerprint. Commit locally with hooks bypassed
under the owner's deferral. UX43–80 remain unqualified until the end gate.

## Local implementation and source review

The product adds only a typed, import-free UI copy function and the
confirming Cancel aria-label supplied by the original checkpoint index.
Visible Cancel, classes, order, glyphs, touch target, handlers, refs,
local phases/focus, exact-plan/index execution, withdrawal and outcome
guards are unchanged. No ID, hook, state, wrapper, new mount or authority
is introduced. No Workspace or large closure file changes.

Independent GPT-6.1 Sol architecture, product/accessibility and adversarial
actual-diff source reviews are CLEAR. The new helper has no references
matching the inspected raw rollback-cluster inventory, so no exemption or
scanner migration is added. Existing reveal/Confirm, membership and reversal
readers remain unchanged. Two direct checkpoint Cancel readers migrate.

The existing cancellation case is extended and unrun. Actual list rows
open checkpoints 3 and 1, query contextual names, retain visible Cancel,
and witness local focus. Cancelling 1 removes only its own controls while
the exact checkpoint-3 Confirm/Cancel nodes stay connected and enabled;
both cancellations require focus on their current reveal and zero port
calls. Source review corrects stale reveal-node expectations: the idle
branch replaces the reveal on opening, so return assertions query the newly
mounted current reveal. The original captured nodes serve opening gestures
only. Withdrawal retains its refusal-focus and zero-port assertions.
No new case or fixture file is added. Prepared component semantics do not
prove native speech, voice matching or full Workspace execution.

Root alone changes the renderer/copy, existing fixture, CHANGELOG and records.
There is no product design deviation. UX79's checkpoint finding is selected;
its repair-unit finding remains retained and unselected. No test, quick/type/
lint/docs/source check, build, browser/server/smoke, install or gate ran.
Native speech/voice matching, keyboard/focus visibility, touch/narrow/zoom,
actual Workspace, typing/source/docs acceptance and fixed combined emitted
fit remain unverified. Commit locally with hooks bypassed under the owner's
deferral; qualified main b2ddd3c1 stays unchanged. UX43–80 remain local and
unqualified until one authorized shared gate passes on the frozen tree.

Staged product/changelog binary-diff SHA-256:
`8e613d0fabf40f1dff7031f90cbf4b4c951286bcbdae5192d5f0cb3dc9737612`

The fingerprint covers RunCheckpointList.tsx, runCheckpointCopy.ts and
CHANGELOG only; the fixture and records are excluded. It identifies this
reviewed local slice, not qualification evidence.
