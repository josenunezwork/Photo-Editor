# IMP21 Lane C — Look-preset breadth

**Read `.codex/imp21-common.md` first**, then `AGENTS.md` and the IMP20 section of `PLAN.md`.
Branch: `imp21-c`.

## 1. Why this lane exists

The `preset` command group is **14 agent-run / 27 reviewed-local**. Every one of those 27
carries the same recorded rationale:

> "Look preset outside the three portable looks the harness carries."

The three are `AI_TREATMENT_PORTABLE_LOOK_IDS = ['vivid', 'matte-fade', 'sepia']`
(`src/lib/automation/project/aiTreatmentPlan.ts:22`). The editor ships **24 one-click look
presets** (`npm run stats`). So roughly seven-eighths of the product's looks are invisible to the
agent, for a reason that is about the portable-plan format rather than about safety.

This is the cheapest large capability gain in the round: look presets are closed, named,
parameterised, non-spatial, and fully reversible. Nothing here invents a new authority *shape* —
`apply_portable_look` already exists and is already `agent-run`.

## 2. What you are building

Widen the set of looks the agent may apply, from 3 to as many of the 24 as can be carried
honestly.

Before writing code, establish **why** the set is three. Read `aiTreatmentPlan.ts` and everything
that consumes `AI_TREATMENT_PORTABLE_LOOK_IDS`. The name says *portable* — the constraint is
probably that a look must survive being written into a portable plan and replayed elsewhere, not
that the other 21 are dangerous. Find out which it is, because it decides the shape of the fix:

- **If the constraint is portability of the plan format**, widen the carried set — ideally
  deriving it from the preset registry so a new preset is carried automatically rather than
  needing a hand edit. Derivation is strongly preferred: a hand-maintained parallel list is
  precisely the pattern that produced both IMP20 defects.
- **If some presets genuinely cannot be carried** (they reference a resource, a gradient map, a
  texture, or anything not expressible as closed op parameters), carry the ones that can and
  **exclude the rest by a derived predicate with a stated reason**, not by an ad-hoc allowlist.

Either way the outcome must be: adding a 25th look preset to the editor either carries it
automatically or fails a test that tells someone to decide. No silent omission.

## 3. Constraints

- **Do not change what a preset does.** This lane changes who may apply an existing preset, not
  any preset's parameters. Pin that with a test if the preset definitions are reachable from
  your tests.
- **Preset ids are pinned.** `editorCommandCatalogPin.ts` pins `editor.preset.look.*` ids and an
  id change breaks saved recipes. Do not rename anything.
- **The provider names a preset by id from a closed enum**, exactly as today. It must not be able
  to supply preset *parameters*, a custom look, or a blend of looks. If widening tempts you
  toward "let the agent tune the preset," stop — that is a different lane and a different ADR.
- The capability catalog's `portable-looks` entry is user-visible prose. If it states the number
  three, fix it, and prefer deriving the count over hardcoding a new one.

## 4. Parity outcome

Each look you carry moves `editor.preset.look.<id>` from `reviewed-local` to `agent-run`, with a
rationale that is true of the new mechanism — not a copy of the old sentence with the number
changed. If you carry all 21 remaining, that is **`agent-run` 143 → 164** and
**`reviewed-local` 186 → 165**, total 408. Report whatever you actually get; if it differs,
report the discrepancy rather than adjusting the table.

Add reachability rows for each newly reachable command, and remember the registry-closure rule:
**tier and reachability move together, in the same commit.** IMP18 proved that landing one and
chasing the gate with the other fires the closure rule in reverse.

Because this lane may add ~21 rows to a registry, re-read the common brief §3: keep every edit
**one entry per line, in existing id order**, so the merge stays keep-both.

## 5. Files

**Edit:** `aiTreatmentPlan.ts` (the carried-look set / predicate), `agentCommandParityDecisions.ts`,
`agentCapabilityCatalog.ts` (`portable-looks` prose), `agentProviderTurn.ts` (the
`apply_portable_look` schema's enum — **verify you are editing that constant**), plus their
tests, `docs/AUTOMATION.md`, `docs/CAPABILITY_MATRIX.md`, `CHANGELOG.md` (one bullet).

**Do not touch:** the preset definitions themselves, `agentEffect.ts` (lane B), `agentLayerStack.ts`
(lane A), budget constants, `AgentRunWorkspace.tsx`.

No new ADR — `portable-looks` is already `agent-run` / `agent-with-review`. If your investigation
finds that widening genuinely changes the portable-plan contract, that **is** ADR-worthy: say so
in your final message and let the orchestrator decide rather than writing one unilaterally.

## 6. Verification

Six gates, your scoped tests, RULE 1's two files. Also run the AI-treatment plan tests, since
`AI_TREATMENT_PORTABLE_LOOK_IDS` is a planning contract:
`npx vitest run src/lib/automation/project`.

Tests must include:
- the closed enum rejecting an unknown preset id, a preset id with a control/invisible character,
  and any attempt to pass preset parameters;
- proof that a look the predicate excludes is genuinely refused end to end, not merely absent
  from a list;
- a test that fails if a new preset is added to the editor without being carried or explicitly
  excluded — this is the "no silent omission" requirement from §2 and it is the point of the lane.
