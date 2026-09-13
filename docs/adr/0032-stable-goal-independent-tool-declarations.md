# ADR 0032: Stable, Goal-Independent Tool Declarations

## Status

Accepted. This ADR governs the provider-facing tool *declaration* surface in
`agentProviderTurn.ts` (implementation lands in the Phase B provider-surface
lane). It changes which tools are declared and when; it changes nothing about
which calls are *admitted* — every wire parser, execution-policy branch, and
budget is untouched.

## Context

Measured current behavior (defect D1, confirmed by the model's-seat audit):
`agentProviderTurn.ts:459–568` gates most mutation-tool declarations on
keyword families matched against the goal text, under a declaration cap of
`MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1 = 14`. The consequences are the worst
kind of quiet:

- "fix the white balance", "make the subject pop", "brighten just the sky" —
  all match no family and dispatch with **zero mutation tools declared**,
  while the system instruction teaches ~18 tools every turn regardless. The
  model is taught a surface it cannot call (the taught-but-undeclared
  contradiction), and `revert_last_agent_change` — taught as *the* recovery
  move — is almost never declared.
- Per-goal declaration sets defeat provider prompt caching (research
  principle 8: stable declarations, mask/ignore rather than add-and-remove)
  and make grounding failures goal-dependent and irreproducible.
- `inspect_rect` is declared only when the goal literally contains "rect"
  (defect D11), which no natural goal does.

## Decision

1. **One fixed, goal-independent declaration set.** Every turn of every run
   declares the same set, computed from the tool surface, independent of goal
   text. The keyword families die. The set equals the taught set: **every
   declared tool is taught; every taught tool is declared** — pinned by test
   against the system-instruction text.
2. **Consolidation — three tools leave the declaration set; their parsers
   remain.**
   - `gimpshop.select_rect` was already a declaration-time alias that the wire
     parser collapses into a `local-region-review` proposal; it stops being
     declared or taught. The `request_agent_review` surface (with its ADR 0033
     `rect` extension) is the one spatial-review door.
   - `gimpshop.get_status` returns nothing the observation does not already
     carry (G-list audit); it stops being declared. The empty-args parser
     remains for wire compatibility with recorded runs.
   - `gimpshop.transform_raster_layer` folds into the `transform_layer`
     declaration the same way — one transform door taught once — while
     `parseAgentRasterTransformV1` and its execution-policy branch remain so
     recorded procedures and stored runs replay unchanged.
   Removing a declaration can strand no capability: parsers and policy
   branches are the admission surface, and they are unchanged.
3. **Cap raise 14 → 20, with the rationale in the constant's comment.** The
   fixed set (mutation tools + inspections + review/export/revert + the plan
   declaration on eligible turns) lands at 17–18 after consolidation. 14 was
   sized for keyword-filtered subsets and now forces silent truncation of a
   fixed set; 20 covers the fixed set with slack for the ADR 0021 plan
   declaration without inviting sprawl. The cap stays a hard guard: a future
   tool addition that would exceed 20 must revisit this ADR rather than trim
   the set ad hoc.

## What this does not change

- **Declaring is not admitting.** A declared tool's call still walks
  `parseAgentProposalV1`, the execution policy (ADR 0014/0021), budgets
  (ADR 0020/0022/0025), and consent exactly as before. Declaration breadth is
  provider-legibility, not authority — the same distinction ADR 0025 draws
  between cost and authority budgets.
- **System-instruction bytes remain stable within a run** (existing
  invariant); a fixed declaration set makes them stable across runs too,
  which is the cache-friendly direction.
- The vendored hosted turn core is regenerated, never hand-edited, when the
  declaration builder changes.

## Options considered

**Keep keyword gating but widen the keyword lists**: rejected — the failure
mode is structural, not lexical; any finite phrase list mis-covers natural
goals, and the declaration set stays cache-hostile and irreproducible.

**Declare everything with no cap**: rejected — the cap is the guard that
forces a deliberate decision when the surface grows; declaration sprawl
measurably degrades tool selection (SOTA-harness survey: smaller, stable
surfaces ground better).

**Runtime masking (declare all, mark ineligible per turn)**: deferred — the
provider API in use has no mask primitive; the fixed set plus policy-side
refusal achieves the same contract with today's API.

## Consequences

- Qualitative goals stop dispatching tool-less; the recovery tool is always
  present; grounding failures become reproducible across goals.
- Provider prompt caches hit across turns and runs, reducing per-turn cost —
  a cost-budget effect, no authority effect (ADR 0025 classification).
- `agentProviderTurn.test.ts` pins: fixed set equals taught set, cap
  respected, the three consolidated tools absent from declarations while
  their parsers still accept recorded-run wire shapes.

## Amendments

> **Amendment — ADR 0087 Autopilot system variant (2026-09-12).**
>
> ADR 0087 may select a fixed, goal-independent Autopilot system-instruction
> variant. Ordinary reviewed instruction bytes remain unchanged when the mode is
> absent. Neither variant grants tools or authority; admission remains local.
