# UX22 — Ordinary Layer Visibility Requests

Date: 2026-09-28
Status: approved scope; implementation pending
Baseline: `189550fbe12872d6d00ded443fafa2bdd39613d5`

## Evidence and intended behavior

The local planner's intent terms recognize “Hide the active layer” and “Show
the active layer” but miss ordinary equivalents such as “Make the active layer
hidden”, “Make the active layer visible” and “Turn the active layer off/on”.
`buildLayerVisibility` already builds the corresponding exact property change;
`goalExplicitlyAllowsLayerProperties` already admits the same target-bound forms.
The missing route prevents preflight and `planLocalTurn` from reaching them.
Confirm this with failing tests before changing production code.

Reuse the existing exact visibility phrase grammar in one private helper shared
by matching and proposal construction. Give a phrase-qualified visibility intent
`Math.max(existingTermScore, 1)` rather than an additive bonus. Keep unsafe-term
checking first. Do not put bare “on”, “off”, “hidden” or “visible” in keyword
arrays; unrelated requests such as “make the face visible” must not match.
Keep the current independent execution policy unchanged. Preserve ambiguity for mixed and contradictory requests, and preserve negative
and conditional refusals at the existing execution-policy boundary; a newly
routed form cannot bypass it.
The added phrase signal alone uses existing negation markers and a question-mark
veto, leaving old keyword scores unchanged. Match exact normalized command
clauses from the existing segmenter, allowing an optional “please”; reject
residual prose such as “explain how to make…”. This lets a mixed visibility and
exposure request reach the existing clause synthesis instead of dropping the
new visibility phrase. Share the regex source, while preserving the builder's
existing unanchored pattern test; applying new full-clause anchors to that old
builder would narrow language outside this repair. The new qualifier owns those
anchors. Do not duplicate the execution policy's complete grammar.

The user follows the existing local flow: type request, see accurate guidance,
prepare the exact preview, consent, inspect the proposal, approve and review the
result. Retain Stop, document identity, opaque active-layer targeting, locked
layer and no-op refusal, exact history and Undo/Redo. No new controls, provider
calls, authority, tools, command IDs, dependencies or bundle-limit changes.

## Ownership and implementation sequence

One writer at a time in the attached `agent-engine-ux` checkout:

1. Root owns this specification, index and PLAN entry before implementation.
2. Engine builder owns `agentLocalPlannerLexicon.ts` and its co-located tests,
   `agentGoalPreflight.test.ts`, `agentLocalPlanner.test.ts`, and
   `AgentRunWorkspace.localPlanner.test.tsx`. No execution-policy source edits.
3. Root or a serial browser builder owns a bounded responsive browser regression
   in `layer-visibility.agent-run.browser.spec.ts`, plus final docs and changelog.
4. Reviewer and UX reviewer remain read-only. Verifier owns logs and normal
   artifacts, then the one frozen combined-tree landing gate. Integrate to local
   main only after qualification. No push or deployment.

## Verification

- Red proof on baseline: exact target-bound adjective and on/off forms fail
  matching/preflight even though proposal construction and policy accept them.
- Pure matching: both directions, case/normalization, valid target variants,
  unsupported bare nouns, negation, conflicting goals, unsafe-term precedence,
  and non-additive score preserving mixed-intent ambiguity.
- Planner-policy integration: exact `set_layer_properties` proposal, no pixel
  inspection or network, unchanged policy admission, no-op and locked targets.
- Mounted local workspace: accurate guidance, fresh preview and consent, no
  mutation before approval, exact visible flag and reviewed result after approval.
- Browser: real local hide/show with approval, native History/Undo, explicit local
  source and zero provider turns. Inspect relevant screenshot before freezing.
- Each coherent commit: Node 24.20.0 `npm run verify:quick`.
- Frozen tree: `npm install`, `npm run gate`, standalone privacy inspection and
  local dev/HTTP boot. Preserve failing evidence and fix regressions without
  weakening or skipping assertions. One serial browser/build stream.

## Evidence and remaining work

Scratch evidence: `/private/tmp/ux22-qualification/`. Architecture review confirms the non-additive clause-qualified route. Runtime
tests and changes are pending. The previous UX21 tree remains qualified on local main.

### Implementation correction — compound alias safety

The initial phrase-qualified matcher could classify a compound goal from one
new visibility clause and take the direct path, dropping a neighboring clause.
The implementation therefore identifies only clauses that need the new
supplement: an exact normalized visibility command whose corresponding legacy
term score is zero (`hidden`/`off` or `visible`/`on`). A compound goal containing
such a clause returns the existing ambiguous result when another intent is
recognized, so preflight preserves the reviewed synthesis route; a sole
visibility signal remains unmatched and reaches the existing refusal path. Legacy `hide`, `show`,
`conceal`, `reveal`, `unhide`, and `invisible` matching keeps its prior route.

Opposing visibility directions are refused during synthesis and fenced again in
partitioning, including when a third clause is unserved. An alias plus an
unknown clause currently refuses rather than proposing a partial one-step
visibility plan: the reviewed plan grammar cannot honestly add an inspection
step for a property edit that has no inspection group. This retains the
no-silent-drop invariant without widening authority.

The proposed mounted unit fixture failed after local consent with its own
`Cannot read properties of undefined (reading 'name')` error, independent of
this matcher path. Its failing attempts are retained below; the serial browser
case owns the native approval/history/Undo acceptance instead. Fast tests cover
preflight and exact local planner proposals without provider traffic.

### Evidence

- Baseline red: `original-product-red.log` — seven new alias expectations failed
  while 83 existing tests passed.
- Intermediate focused failures are preserved as `focused-all-attempt-3.log`,
  `focused-all-attempt-4.log`, `focused-all-attempt-5.log`,
  `workspace-off-debug.log`, `planner-safety.log`, and `safety-attempt-2.log`.
- Latest safety candidate: `safety-attempt-5.log` — 2 files, 186 tests passed.

All paths are under `/private/tmp/ux22-qualification/engine-lane/`. Final
focused and quick qualification remain pending.

### Presentation follow-up — review-visible layer state

The first phone acceptance run reached the exact local proposal with raw
`visible: false` text. The proposal uses the shared parameter humanizer, so
make that closed property readable there instead of translating it in one
review card: label `visible` as `Visibility`, render boolean values as
`Visible` and `Hidden`, and leave other boolean keys and mistyped string values
unchanged. This is presentation only; proposal arguments remain booleans. The
same formatter feeds proposal detail, diff captions and retained refine values,
so its focused tests cover both directions and their existing consumers update
together.
