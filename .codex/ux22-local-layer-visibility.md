# UX22 — Ordinary Layer Visibility Requests

Date: 2026-09-28
Status: complete; frozen qualification passed; local landing recorded in evidence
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

Scratch evidence: `/private/tmp/ux22-qualification/`. The engine and browser slices
are committed as `9fd9e7dd`, `90afc1a2` and `64250b9c`. Frozen `a5012e5a` passes the
combined landing gate. Durable evidence is on the primary checkout under
`.artifacts/test-results/ux22-qualification-a5012e5a/`; `landing.txt` records the
qualified tree, documentation-only closeout and local-main refs.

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

The added mounted unit fixture failed after local consent with
`Cannot read properties of undefined (reading 'name')`. Its failing attempts are
retained below; this failure has no baseline attribution. The added fixture was
removed, and the real browser case owns native approval/history/Undo acceptance
instead. All existing mounted tests remain. Fast tests cover preflight and exact
local planner proposals without provider traffic.

### Evidence

- Baseline red: `original-product-red.log` — seven new alias expectations failed
  while 83 existing tests passed.
- Intermediate focused failures are preserved as `focused-all-attempt-3.log`,
  `focused-all-attempt-4.log`, `focused-all-attempt-5.log`,
  `workspace-off-debug.log`, `planner-safety.log`, and `safety-attempt-2.log`.
- Final engine/preflight: `final-focused-core.log` — 3 files, 238 tests passed.
- Final engine quick: `verify-quick-final.log` — 101 files, 1,609 tests passed.

These paths are under `/private/tmp/ux22-qualification/engine-lane/`.

The browser and presentation evidence is under
`/private/tmp/ux22-qualification/browser-lane/`:

- `list.log` discovers the one normal Agent Run browser case.
- `humanization-focused.log`: 2 files, 15 tests passed.
- `focused-result-review-final.log`: 1 phone browser case passed in 11.5 seconds.
- `verify-quick-final.log`: 42 files, 737 tests passed.
- `verify-quick-result-review-final.log`: final browser-only quick check passed;
  no changed Vitest files matched.
- `docs-check-final.log`: documentation checks passed.

The browser selects a visible, unlocked sample layer before resizing to 390 ×
720, then uses the local source and “Turn the active layer off.” It checks
positive preflight, exact preview consent, focused proposal review and unchanged
document, active layer, revision and history before approval. Approval hides the
same layer with one revision and one History entry. The applied canvas-marks
preview is explicitly checked; Keep returns to the visible result review without
changing native state. Stop settles the run without another edit. Native store
Undo restores the same document and layer, visibility, revision and history.
The companion turn counter stays at zero.
This covers the off direction in the browser; both directions have unit coverage.

The initial browser attempts are preserved as logs: `focused-first.log` timed
out selecting the Layers row behind the phone sheet; `focused-second.log`
expected the wrong label while the existing UI showed `visible: false`;
`focused-polish.log` failed a result-heading visibility assertion while the
phone was in the applied canvas peek, which hides the ordinary review sheet.
Their trace
and screenshot paths appear in the logs, but those artifacts were overwritten by
later Playwright runs. Only the final review/result screenshots remain. No
baseline or intermittent-failure claim is made for these added-test attempts.

The strengthened result-review oracle reproduces that hidden-sheet failure and
preserves full traces, screenshots and error contexts under
`/private/tmp/ux22-qualification/browser-result-review-red/`. Subsequent attempts
establish that the applied peek uses Keep rather than the proposal's Back control,
and that Stop remains available after returning. The final regression follows
that real lifecycle instead of relying on the vacuous absence of controls within
an aria-hidden sheet. This required test changes only.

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

### Follow-up found during visual review

The exact phone review shows an inaccurate “The document changed” notice from
the existing strength rail. Source tracing finds family-level eligibility admits
all layer-property requests; the scaler then refuses a visibility-only request as
`not-magnitude-pure`. The rail maps that result to `frame-lost`, producing the
notice without document drift. The browser's pre-approval snapshot is unchanged.
These strength modules are unchanged by UX22. A separate bounded eligibility
repair should share the coordinator's scalar classification across proposal and
plan bindings while retaining opacity/effect controls. No baseline browser
reproduction or qualification of that future repair is claimed here.

## Frozen qualification and local landing

Qualified SHA: `a5012e5a8511cb8f445b5f9e237b8f9580ae3d04`.
Runtime: Node 24.20.0, npm 11.16.0. Install exits zero with no tracked changes.

One serial `npm run gate` passes in 17m05s:

| Stage | Result | Time |
| --- | --- | --- |
| Static verification and build | Pass | 52s |
| Full unit corpus | 1,549 files; 19,668 passed, 32 existing skips | 3m18s |
| Editor browsers | 200 passed | 3m33s |
| Agent Run browsers | 269 passed, including the new phone case | 7m37s |
| Viewport census | Five viewports pass | 1m43s |
| Bundle budgets and shape guards | Pass | 1s |

Gzip sizes and unchanged limits: entry 214.65/340 kB, boot 551.51/700 kB,
install-precache 1123.74/1126 kB, Agent Run 639.76/642 kB, other on-demand
349.76/356 kB. WASM and install-precache routing guards pass.

Standalone privacy inspection passes. The local dev server returns HTTP 200
with a 2,601-byte page; its owned process is stopped and port 5499 has no listener.
No separate agentic-artifact or live external-provider suite was run for this
local matcher and presentation slice. The existing npm audit/install-script
notices and Vite chunk warnings remain non-blocking; no budget was raised.

Independent source review binds the engine to `9fd9e7dd` and the final browser
and presentation slice to `64250b9c`. Root and UX review inspect the saved phone
images. The final closeout changes only this specification and PLAN. Recheck
local main, fast-forward it to the closeout, prove executable-tree parity with
the qualified SHA and run its quick check. Publish nothing remotely.
