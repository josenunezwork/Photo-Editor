# UX34 — Local Refusal Explanations

## Read first and baseline

Read AGENTS.md, PLAN.md, docs/agents/spec-authoring.md,
docs/agents/e2e-discipline.md and docs/agents/bundle-audit.md. The agent-engine
program starts at ux16-agent-engine-and-intake.md; UX32 and UX33 record the
current local-planner refusal behavior and its recent status-copy repair.

Primary main and the attached integration checkout begin clean at
26bf2837f597d1b9879d290883f4610ea8253a48. Reuse
/Users/josenunez/.codex/worktrees/agent-engine-ux/Photo Editor on
codex/agent-engine-ux. No active owned test or server process is present.
The qualified standalone Agent family is 641.22/642.00 kB gzip. Optional agentic
remains separately unqualified. Keep publication local.

## Evidence and goal

AgentRunWorkspace preserves each local refusal's exact reason as
local-planner-${reason}. Only no-safe-action has an exact presentation mapping;
other closed reasons become de-hyphenated machine words in statusMessage.
The live detailed planned.copy notice is already complete. Stored Agent Run
History persists the reason code but humanizes that code in its row and opened
detail. The ordinary Make it pop somehow. mounted fixture proves an unmatched
refusal with the complete notice, without asserting either secondary surface.

Present every known local refusal clearly while preserving the exact record.
Keep a compact live summary beside the existing detailed notice. Use a compact
Local planner label in History rows and the existing explanation in opened
History. This panel is stored Agent Run history, not editor Undo/Redo History.
Treat the design as a hypothesis and preserve original-source failing evidence
before implementing it. If the bounded repair cannot fit the current bundle,
retain the evidence and candidate; do not widen the limit.

## Suggested design and constraints

1. Add one resolver in workspace/copy.ts for the exact local-planner- prefix and
   an own key of AGENT_LOCAL_PLANNER_REFUSAL_COPY. Extend its existing runtime
   import from agentLocalPlanner.ts; create no module or loading boundary.
2. The resolver returns the existing detail or null. Reject empty, partial,
   prototype, constructor, unknown and non-refusal suffixes. Do not independently
   maintain another list of reason codes.
3. In statusMessage, preserve exact STATUS_COPY precedence, including UX33's
   no-safe-action wording. Other recognized refusals use:
   “The local planner stopped here. Nothing left the browser.” Unknown and
   non-refusal statuses retain their existing presentation.
4. History rows keep their heading, time, edit count, goal and accessible button
   name. Replace only the machine phrase with “Local planner”. Opened History
   resolves the existing full explanation, preserving the same fallback otherwise.
5. For a recognized stored refusal with earlier proven edits, scope the detail
   with a separate context line before it: “The run stopped before its next action.
   Earlier edits are recorded below.” Do not imply those edits remain applied or were
   undone. Zero-edit entries need no extra line. Keep all sentences in copy.ts.
6. Preserve terminal codes, stages, tones, receipt bytes, storage, telemetry,
   Insights, comparison, replay, consent, Stop, provider boundaries, resource
   accounting and undo. No execution, focus, authority, dependency or budget change.
7. Keep live detailed notices unchanged, avoid repeating them in the status
   banner, and keep existing history navigation and focus restoration.

## Ownership and acceptance

Root owns this spec, index, PLAN, serial integration and qualification. Architect
and UX reviewer inspect independently. One builder owns copy.ts,
AgentRunHistoryPanel.tsx, their existing focused tests, the mounted local-planner
test, existing native-browser acceptance and CHANGELOG. No overlapping writer.
Review before the final quick gate so last-minute assertions do not cause repeated
verification. No broad formatting or source moves.

Before production edits, preserve a genuine original-source failure for the raw
status and History explanation. Avoid tests that merely fail because a new helper
or constant does not exist yet. Use the existing copy table to assert exact
reason text and observed machine-code fallback. Then require:

- All 12 closed codes resolve exactly; known explicit statuses keep precedence.
- Prototype, empty, partial and unknown suffixes are not classified.
- Mounted unmatched refusal retains its exact status code and detailed notice,
  shows the compact summary, and makes no mutation or provider request.
- Stored zero-edit and earlier-edit examples retain reason, receipt and counts;
  rows have readable labels and opened detail has the exact reason. The earlier
  edit fixture must carry consistent receipt/journal/telemetry evidence.
- Existing History navigation, deletion, replay and comparison remain covered.
- A native browser path covers a non-no-safe refusal, stored row and opened
  explanation, goal retention and unchanged document/history state. Extend the
  existing collected Agent Run spec; no separate suite or server config.

Use pinned Node 24.20.0 / npm 11.16.0 / zlib 1.3.2.1-motley-42c2f19. Run focused
checks then verify:quick; root runs docs:check for records. If no material issue
remains, freeze the combined tree, npm install and run one shared standalone gate.
Bind cwd and expected clean SHA in the SAME gate launch command; separate
preflight is insufficient, as UX33 demonstrated. Unset VITE_AGENTIC_BUILD and
VITE_HOSTED_ACCESS_ENABLED. Keep all default ports, workers and limits.

Follow a green gate with privacy inspection and owned dev HTTP smoke. Stop owned
processes, retain hashes and exact refs, and verify documentation-only parity
before fast-forwarding clean local main and running its quick gate. Preserve
first failures and distinguish invalid checkout/runtime evidence from product
failures. Stage evidence under /private/tmp/ux34-local-refusal-explanations/,
then copy the bounded record to primary .artifacts/test-results/. No remote
publication or live-provider qualification is included. The heartbeat stays active.

## Reviewed candidate

Implementation is committed at b7a3fca4. Product changes are confined to
workspace/copy.ts and AgentRunHistoryPanel.tsx. The resolver uses Object.hasOwn
on the existing closed refusal table, after explicit STATUS_COPY precedence.
History keeps its tone, goal, edit count and focus behavior; recognized reasons
receive the compact label and exact opened explanation. Earlier-edit context
precedes the reason only when the stored receipt proves an edit.

Original-source behavioral evidence is baseline-behavior-red-v2.log: two failures
and 54 passes show raw live status and stored row text. The first baseline log
contains an unsupported matcher diagnostic, and focused-wip.log contains an
incorrect test expectation for a row label in opened detail. Neither is product
qualification. Review also corrected a transient misplaced browser locator; no
existing native scenario is changed in the accepted diff.

Independent architecture, UX, adversarial and verification reviews are clear.
The reviewed seven-file diff has SHA-256
5907e9c8594ade235647c075ef7d040b628cdaace95226c125dbe4a51d172ba9.
Focused tests pass 3 files / 118 cases; final verify:quick passes 79 files /
1,228 cases. The existing browser file collects 47 cases, including the two new
1280 × 720 and 390 × 720 History paths. They require exact refusal detail,
retained goal, zero proven edits and provider-turn POSTs, and unchanged document
revision/history before and after opening History. Their screenshots are saved
through Playwright's output path. Browser and full-gate qualification remain
pending; main is still the qualified 26bf2837 baseline.
