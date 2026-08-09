# IMP20 Lane B — Agent-proposed export (`gimpshop.request_export`)

**Read `.codex/imp20-common.md` first, then `AGENTS.md`, `CLAUDE.md`, and the IMP18 + IMP19
sections at the end of `PLAN.md`.** Branch: `imp20-b`.

## 1. Why this lane exists

An Agent Run ends with changed pixels on screen and **no artifact**. All 21 `editor.file.*`
commands are `manual-only`; nothing in `AGENT_TOOL_NAMES` can produce output. The agent can do
the work and then cannot hand it over.

The safety machinery for this already exists and is complete:

- `src/lib/automation/agent/agentExportAuthority.ts` — grant descriptors, review-token
  minting, pre-reservation before browser I/O, replay refusal, path-traversal refusal, a
  total encoded-byte ceiling, and privacy-safe terminal receipts with
  `retry: 'never-automatic-after-browser-io'`.
- `src/app/agentOutputCoordinator.ts` — `prepareAgentExportReview` builds the descriptor and a
  preview; `approvePendingAgentExportReview` is documented as *"the only point that mints and
  immediately reserves export authority."*
- `canvasPort` — `prepareReviewedExport`, `downloadPreparedExport`, `discardPreparedExport`.
- `agentCapabilityCatalog.ts` already carries `reviewed-bounded-export` at
  `availability: 'reviewed-local'`, `authority: 'human-gesture-required'`, and its description
  already promises *"one to eight exact local exports with a human-approved format, filename
  pattern, and count."*

What is missing is one thing: today the `LocalExportDeclaration` is authored **only** by a
human, in `AgentOutputWorkspace.tsx:79`, from form fields. The agent has no way to say "I am
done; here is the output I would produce."

## 2. What you are building — and what you must not

Build `gimpshop.request_export`: a tool whose entire effect is to **propose a bounded
`LocalExportDeclaration`** which then enters the *existing, unmodified* human approval path.

**The agent must not be able to cause a download.** Concretely:

- The tool's proposal carries `sideEffect: 'none'` in the execution policy — it mutates
  nothing and consumes no mutation budget. It is a request, not an action.
- It must **not** call `mintAgentExportReviewTokenV1`, `mintAgentExportGrantV1`,
  `consumeAgentExportGrantV1`, `prepareReviewedExport`, or `downloadPreparedExport`. Those
  stay reachable only from `approvePendingAgentExportReview`, behind the human gesture.
- The human approval gesture stays **exactly as it is today**. Do not add an
  "auto-approve", "remember this choice", "always allow", or timeout-approves path. There is
  no such thing as a pre-authorized agent export in this codebase and this lane does not
  invent one.
- `reviewed-bounded-export` stays `availability: 'reviewed-local'`,
  `authority: 'human-gesture-required'`. **Do not promote it to `agent-run`.** The parity
  table's definition of reachable is "the typed tool surface can cause this command's
  effect" — with a mandatory human grant, it cannot. Recording `agent-run` here would be a
  false statement in the exact table that exists to prevent false statements.

This is the whole point of the lane: it removes a workflow dead-end without moving a single
authority boundary.

## 3. Parity outcome

The file commands move from `manual-only` to **`reviewed-local`** — not `agent-run`:

- `editor.file.quick-export-png`
- `editor.file.export-as`

Rationale text for both, roughly: *"The agent may request a bounded export declaration; the
grant is minted only by a human gesture on the review card."* Leave the other 19
`editor.file.*` commands alone — `open`, `save-project`, `close-document`, the `try-sample`
family, and the PSD/ORA interchange exports are out of scope and stay `manual-only`.

Add **no** reachability row: reachability rows describe commands the typed tool surface can
cause, and this one cannot. If `check-agent-parity.ts` demands a row for the new tool because
the tool exists in `AGENT_TOOL_NAMES`, read the gate before satisfying it — the honest
resolution may be an excusal in `AGENT_OPS_WITHOUT_MENU_COMMANDS_V1` rather than a
reachability claim. Explain whichever you chose in your final message.

## 4. Bounds on what the agent may propose

The declaration the agent proposes must be parsed by a **new strict parser** with the same
discipline as `agentSelection.ts` — plain/null-prototype object, exact enumerable key set, no
prototype pollution — and bounded to at most what `validDeclaration` in
`agentOutputCoordinator.ts:101` already accepts. On top of that, the agent-proposed variant
is deliberately narrower than the human one:

- `count`: **1** only. A human may declare up to 8; an agent proposing a batch is not a
  capability this round grants. Reject anything else.
- `format`: restrict to the safe raster formats already in `AgentExportFormatV1`. If that
  union includes a lossy format, the agent may propose it, but `quality` must be inside the
  declaration's own min/max bounds.
- `filenamePrefix`: must be a plain filename stem. Reject anything containing `/`, `\`, `..`,
  a leading `.`, a NUL or control character, or a non-ASCII invisible (reuse the existing
  `INVISIBLE` grammar in `agentRunProtocol.ts`). `consumeAgentExportGrantV1` already refuses
  traversal, but a proposal that *looks* approvable and then fails at consume time is a bad
  review experience and a bad audit trail — reject it at parse time.
- `filenamePattern`: must contain exactly one `{index}` and one `{format}`, matching the
  existing contract.
- `scale`, `quality`, `maxPixels`, `maxBytes`, `background`, `scope`: bounded ints/enums,
  clamped to the existing ceilings. Never let the agent widen `maxPixels` or `maxBytes` past
  what a human declaration could.

**The filename stem is provider-authored text that reaches a user-visible surface.** Treat it
as untrusted: it is displayed on the review card and becomes a filename. Bound its length,
strip nothing silently — reject instead — and never let it influence anything but the
filename.

## 5. UI — the review card

The agent's request must surface as a **review card in the run workspace** showing: the
proposed filename, format, scope, dimensions, and the existing composite preview, with the
same Approve / Reject affordances the current path uses. Approving calls the existing
`prepareAgentExportReview` → `approvePendingAgentExportReview` pair with a runtime-built
declaration; rejecting returns a `rejected` outcome to the run.

Per the common brief: **put the card in a new file**,
`src/ui/automation/runWorkspace/AgentExportRequestCard.tsx`, and insert the smallest possible
mount point into `AgentRunWorkspace.tsx`. Lane D is inserting into that file concurrently and
lane E is splitting it afterwards; every line you add there is a line someone must move.

Copy conventions from `AGENTS.md` are binding on this card: Title Case for the title, sentence
case for body, `…` not `...`, curly quotes around the echoed filename, no trailing period on a
one-line tooltip. **Delete vs Remove**: rejecting a request *removes* it, it does not delete
anything.

The card must state honestly what a download does and does not prove. The existing receipt
vocabulary already draws this line (`download-requested`, `uncertain`,
`never-automatic-after-browser-io`) — a browser download request is not proof of disk
persistence, and the card's copy must not imply it is.

## 6. Files

**You own (create):**
- `src/lib/automation/agent/agentExportRequest.ts` — proposal type + strict parser + bounds.
- `src/lib/automation/agent/agentExportRequest.test.ts`
- `src/ui/automation/runWorkspace/AgentExportRequestCard.tsx`
- `src/ui/automation/runWorkspace/AgentExportRequestCard.test.tsx`

**You edit (line-additive only):**
- `agentRunProtocol.ts` (`AGENT_TOOL_NAMES` + proposal args parsing)
- `agentExecutionPolicy.ts` (`sideEffect: 'none'`, preconditions), `agentProviderTurn.ts`,
  `agentStepExplanation.ts`
- `agentCapabilityCatalog.ts` — only if the `reviewed-bounded-export` description needs to
  mention that an agent may now *request* one. Availability and authority do not change.
- `agentCommandParityDecisions.ts` — the two rows in §3.
- `AgentRunWorkspace.tsx` — mount point only, smallest possible.
- `docs/AUTOMATION.md`, `docs/CAPABILITY_MATRIX.md` — both currently state that exports are
  not an autonomous capability. That statement stays **true** after this lane; check whether
  either needs a clarifying sentence about the request path and say so either way.
- `CHANGELOG.md` — exactly one `[Unreleased]` bullet.

**Do not touch:** `agentExportAuthority.ts`, `agentOutputCoordinator.ts` beyond adding an
entry point that builds a `LocalExportDeclaration` from a parsed agent request,
`AgentOutputWorkspace.tsx`, `editorStore.ts`, `canvasPort.ts`.

**No ADR is required for this lane.** The authority boundary does not move; the capability is
already declared in the catalog. If you conclude an ADR *is* needed, do not write one — say so
in your final message with your reasoning and let the orchestrator decide.

## 7. Verification

The six gates from the common brief plus your two scoped test files. Report the parity gate's
decision counts verbatim; expected: total stays **408**, `manual-only` **84 → 82**,
`reviewed-local` **185 → 187**, `agent-run` unchanged at **139**.

Tests must include:
- the parser rejecting: extra keys, prototype pollution, `count` > 1, a traversal filename
  (`../out`), a control/invisible character in the stem, a pattern missing `{index}` or
  `{format}`, and out-of-range `scale`/`quality`/`maxBytes`/`maxPixels`;
- a test proving the tool's execution path **never reaches** the mint/consume functions —
  assert on spies over `mintAgentExportGrantV1` and `consumeAgentExportGrantV1`, not merely on
  the returned outcome. IMP18's standing lesson is that "this function is unreachable from the
  live path" is never proven by a unit test of that function;
- a card test proving Reject produces no prepared artifact and no grant.
