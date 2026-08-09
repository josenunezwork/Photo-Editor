# IMP20 Lane F — Carried-debt closeout from IMP18/IMP19

**Read `.codex/imp20-common.md` first, then `AGENTS.md`, `CLAUDE.md`, and the IMP18 + IMP19
sections at the end of `PLAN.md`.** Branch: `imp20-f`.

Four independent items, each recorded in `PLAN.md` as open. They share no files, so do them in
any order and commit each separately. Every one of them is a place where the product currently
tells the user something slightly untrue, or where a guard exists but nothing proves it fires.

---

## F1 — MCP enqueue validates the envelope but not the command id

**Recorded in the IMP19 closeout, workstream H:**

> "MCP enqueue validates the envelope but not the editor-command id — never-runnable ids park
> as pending-human-review (companion holds the manifest; enqueue-time validation is cheap)."

An external MCP client can enqueue a request naming an editor command that does not exist. The
envelope parses, the item lands in the inbox, and it sits there awaiting an operator gesture
that can never succeed. The operator sees a pending item indistinguishable from a real one.

**Fix:** validate the editor-command id at enqueue time, in the companion, against the command
manifest the companion already holds. Reject unknown ids with the endpoint's existing
fail-closed shape — a fixed public status, no echo of the submitted id back to the caller
beyond what the existing error contract already returns, and no new information leak about
which ids exist. `AGENTS.md` names
`src/lib/automation/recipe/commandManifest.ts` as "the single source of truth for the
automation command surface"; derive the check from it, never from a parallel list.

Primary file: `scripts/local-ai-companion-plugin.ts` (the MCP route; see the `GIMPSHOP_MCP`
handling and ADR `docs/adr/0015-mcp-companion-endpoint.md`). Tests go in
`scripts/local-ai-companion-plugin.test.ts` alongside the existing enqueue coverage.

Keep every ADR 0015 boundary intact — these were verified from outside in IMP19 and must stay
verified: handshake, fail-closed unknown tool name, 403 on any `Origin`, 405 on GET,
nonce-gated inbox unreadable externally. Do not widen the endpoint. Add a test that an unknown
command id is rejected **at enqueue**, and that a valid one still enqueues unchanged.

---

## F2 — The capability gallery's badge overclaims

`src/ui/automation/AgentCapabilityBrowser.tsx:367` renders the label **"Blocked by Your
Policy"** unqualified. Recorded in the IMP18 closeout:

> "Lane F's capability gallery still shows an unqualified 'Blocked by Your Policy' badge for
> the ten classes no agent tool can propose; only the editor carries the qualifier."

For those classes the badge is false in a way that matters: the user reads it as "I could
enable this," when in fact **no agent tool can propose the class at all** and changing their
policy would change nothing. It misattributes a product boundary to the user's own setting.

**Fix:** distinguish the two states in the gallery. A class the policy blocks *and* which a
tool could otherwise propose keeps the existing badge. A class no tool can propose gets a
distinct, honest badge — something on the order of **"Not Available to Agents"** — with body
copy explaining that this is a product boundary, not a policy setting.

Derive "no tool can propose this class" from the catalog and tool surface, **not** from a
hand-maintained list of ten ids. A hardcoded count is guaranteed to be wrong the moment lane A
adds `layer-mask-authoring`, which is happening in this same round.

`agentOperationPolicyBadgeV1` is shared with `AgentOperationPolicyEditor` and its test asserts
the existing label at `AgentOperationPolicyEditor.test.tsx:141`. **Do not change the existing
badge's label or that assertion** — add the new state alongside it. Copy conventions in
`AGENTS.md` are binding: Title Case for the badge, sentence case for the explanation.

---

## F3 — Plan Mode is inert on a local-planner run and nothing fences the wire

Two defects from the IMP18 closeout, both real:

> "Lane C's Plan Mode is inert on a local-planner run (the toggle is not disabled there), and
> no workspace-level test fences the `planArmed` wire itself — if a future edit drops it, Plan
> Mode goes silently dead again with every suite still green."

**F3a — disable the toggle where it does nothing.** On a local-planner run, Plan Mode has no
effect. A control that appears live and does nothing is worse than an absent one. Disable it
and give it a disabled reason. `AGENTS.md` standardizes precondition phrasing on "Open or
create a document before …"; this is a different precondition, so write it in the same voice
and keep it one sentence with no trailing period.

**F3b — fence the wire.** Add a **workspace-level** test that proves the armed state actually
reaches the turn builder. The wire is `AgentRunWorkspace.tsx:2575` (`planArmed:
planModeArmedRef.current === true`) → `agentCompanion.ts` (`LOCAL_AGENT_PLAN_ARMED_HEADER`,
`x-gimpshop-agent-plan-armed`) → `agentProviderTurn.ts` (compared with `=== true`).

The test must fail if that assignment is deleted. Assert through the path a real run takes —
arm plan mode in the workspace, take a turn, and assert the header/option observed at the
boundary. A unit test of `agentProviderTurn`'s `planArmed` handling does **not** satisfy this;
IMP18's standing lesson is that "this function is unreachable from the live path" is never
proven by a unit test of that function, and the same logic applies in reverse to reachability.

Do not change the header contract itself. It is recorded as an owner-visible widening in ADR
0013 and the lane spec, and an un-armed POST is byte-identical today — keep it that way.

---

## F4 — The byte-admission disclosure toast (IMP19 owner call C-3)

IMP19 Lane C extended the documentTabs byte policy to eight previously unguarded
creation/geometry entry points. Owner call **C-3** — a disclosure toast when admission
declines or degrades an operation — was left open with a spec default.

**Fix:** implement the spec default from `.codex/imp19-c-human-byte-admission.md`. **Read that
file's C-3 section and follow what it says** rather than inventing a design here; if its
default is ambiguous, implement the most conservative reading and say in your final message
exactly which reading you took and why.

Route it through the existing toast affordance (`showToast` on the canvas port, tone `'info'`
or `'error'` as appropriate) — do not add a new notification surface. A standalone toast is a
complete sentence and **ends with a period** per `AGENTS.md`. It must state what was declined
and why in the product's voice, without exposing internal byte figures unless the existing C-3
default says to.

---

## Files and scope

**You own:** `scripts/local-ai-companion-plugin.ts` (+ its test),
`src/ui/automation/AgentCapabilityBrowser.tsx` (+ its test), and whatever F4's spec section
names.

**You share (minimal, distinct regions):** `AgentRunWorkspace.tsx` — F3a's disabled state and
F3b's test hook only. Lanes B and D are inserting mount points into that file concurrently and
lane E splits it afterwards; keep your footprint to the smallest possible edit.

**Do not touch:** the parity table, `AGENT_TOOL_NAMES`, the capability catalog's availability
or authority fields, `agentExportAuthority.ts`, `editorStore.ts`, ADR files.

**Explicitly out of scope for this lane:** the positional saved-selection slots. IMP18 recorded
that "a delete renumbers later entries and an ordinal remembered across sessions can be
stale," and the dialog states this next to the number today. Making slots stable is a
persistence and data-model change, not a copy fix, and it is being carried rather than
smuggled into a closeout lane. Do not attempt it.

## Verification

The six gates plus scoped tests for each item you touched. The parity gate must report
**unchanged** counts — 408 / 139 / 185 / 84. If it moves, you have edited something outside
this lane.

In your final message, list the four items with an explicit status each: done, or not done and
why. F4 in particular — say which reading of the C-3 default you implemented.
