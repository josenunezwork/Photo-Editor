# IMP21 Lane A — Agent layer authoring (`add-layer`, adjustment layers)

**Read `.codex/imp21-common.md` first**, then `AGENTS.md`, `CLAUDE.md`, and the IMP20 section at
the end of `PLAN.md`. Branch: `imp21-a`.

## 1. Why this lane exists

IMP20 gave the agent layer masks. It did not give it anything to mask. The parity table says so
in its own recorded rationales:

```
editor.layer.new-layer                     reviewed-local
  "Stack authoring with no typed verb; manage_layer_stack creates groups only."
editor.layer.new-curves-adjustment-layer   reviewed-local
  "Curve-map adjustment layer; the curve op is outside the agent effect vocabulary."
editor.layer.new-levels-adjustment-layer   reviewed-local
  "Levels-map adjustment layer; the levels op is outside the agent effect vocabulary."
```

`AGENT_LAYER_STACK_ACTIONS_V1` currently holds eleven actions and creates **groups only**
(`add-group`). The professional non-destructive workflow is *new adjustment layer → mask it →
adjust*. After IMP20 the agent has the middle step and neither end.

## 2. What you are building

Two new members of `AGENT_LAYER_STACK_ACTIONS_V1`:

| op | store action | notes |
|---|---|---|
| `add-layer` | `editorStore.addLayer(options?: NewLayerOptions)` (`src/state/editorStore.ts:3864`) | empty raster layer |
| `add-adjustment-layer` | `editorStore.addAdjustmentLayer(type: AdjustmentOpType)` (`:5377`) | takes an op id |

**Do not add mutation logic to `editorStore.ts`.** Both actions exist, handle history, and
handle admission. Reach them; do not reimplement them.

### `add-layer`

Read `NewLayerOptions` and expose only its **bounded, non-spatial** fields. A layer name is
provider-authored text on a user-visible surface: bound its length, reject control and invisible
characters using the existing `INVISIBLE` grammar in `agentRunProtocol.ts`, and reject anything
that is not a plain single-line string. If `NewLayerOptions` carries any field that is a
coordinate, a size, a pixel source, or a file reference, **do not expose it** — say so in your
final message instead.

### `add-adjustment-layer`

The `type` argument must be constrained to **`AGENT_EFFECT_OPS_V1`**, the registry-derived
vocabulary the agent already uses for `manage_effect` — not to `AdjustmentOpType` at large.
Import the frozen list and validate against it. An op the agent may not apply as an effect must
not become applicable by wrapping it in a layer; that would be a widening through the back door
and the parity table would not see it.

**Note for parity:** `levels` and `curves` are *not* in `AGENT_EFFECT_OPS_V1` today (they use
`kind: 'levels'` / `kind: 'curve'` params, which the scalar-only filter excludes). **Lane B is
running concurrently to fix exactly that.** So in this lane:

- `editor.layer.new-layer` **does** move to `agent-run`.
- `editor.layer.new-curves-adjustment-layer` and `new-levels-adjustment-layer` **stay
  `reviewed-local`**, because their ops are still outside the vocabulary at your merge point.
  Leave their rationales accurate. Do not promote them in anticipation of lane B — if B lands,
  the orchestrator promotes them at merge. Say in your final message that you left them.

Add a reachability row for any *other* pinned adjustment-layer command your new op genuinely
makes reachable, and check `editorCommandCatalogPin.ts` for what exists rather than guessing
from id spelling — the parity file's header warns that reachability is deliberately never
derived from spelling.

## 3. Fail-closed preconditions

`agentExecutionPolicy.ts` must reject **before any side effect** when:

- there is no active document;
- the document is at its layer ceiling, if one exists — find it, do not assume there is none;
- `add-adjustment-layer` names an op outside `AGENT_EFFECT_OPS_V1`;
- adding the layer would fail byte admission. IMP19-C extended the documentTabs byte policy to
  the creation entry points; check whether `addLayer` already admits and, if it does, make sure a
  declined admission surfaces as a **rejection the agent can see**, not a silent no-op. A silent
  no-op that the agent reads as success is the exact defect class IMP20-A had to guard against
  with `addLayerMask`.

Both ops are mutations. They consume mutation budget and require a fresh visual review like
every other `agent-with-review` op. **`proposalSideEffectV1` already classifies
`gimpshop.manage_layer_stack` as `'mutation'`, so you inherit that correctly — but re-read
RULE 1 and RULE 2 in the common brief anyway and confirm it in your final message.**

## 4. Budget note — do not act on this, just report it

With this lane landed, the workflow IMP20 was built for costs, at minimum:
select (1) → add-adjustment-layer (1) → add-mask-from-selection (1) → manage_effect (1) = **4
mutations**, which is the entire `MAX_AGENT_MUTATIONS` budget with nothing left to correct with.

**Lane D owns that question and is running concurrently. Do not change any budget constant.**
If your testing confirms or refutes the count above, state the measured number in your final
message — that is useful evidence for D and costs you nothing.

## 5. Files

**Own (create):** `agentLayerAuthoring.test.ts` alongside whatever you add; prefer extending
`agentLayerStack.ts` and its execution path over inventing a parallel module, since these are
layer-stack actions and the tool already exists.

**Edit (line-additive):** `agentLayerStack.ts` (registry + union), its execution path,
`agentExecutionPolicy.ts`, `agentProviderTurn.ts` (**`AGENT_MANAGE_LAYER_STACK_SCHEMA` — verify
you are editing that constant and not another one; IMP20 lane C got this exactly wrong**),
`agentStepExplanation.ts`, `agentCapabilityCatalog.ts` (the `layer-stack` entry's description
and operations list), `agentCommandParityDecisions.ts`, `procedure/agentProcedure.ts`,
`docs/AUTOMATION.md`, `docs/CAPABILITY_MATRIX.md`, `CHANGELOG.md` (one bullet).

**Do not touch:** `editorStore.ts` beyond reading, `AgentRunWorkspace.tsx`, `agentEffect.ts`
(lane B owns it), any budget constant, `agentLayerMask.ts`.

No new ADR. `layer-stack` is already `agent-run` / `agent-with-review`; you are adding verbs to
an existing class, not creating authority. If you conclude an ADR is needed, say so rather than
writing one.

## 6. Verification

Six gates, your scoped tests, plus RULE 1's two files. Report parity counts verbatim; expected
movement is small — `agent-run` **143 → 144** (`editor.layer.new-layer`), `reviewed-local`
**186 → 185**, total **408**. If your numbers differ, that is a finding: report it, do not adjust
the table to match. IMP20 lane A did exactly this correctly and it was the right call.

Tests must include:
- the parser rejecting extra keys, prototype pollution, an out-of-vocabulary op id for
  `add-adjustment-layer`, and a name containing a control or invisible character;
- each fail-closed precondition rejecting **before** dispatch — assert the store was not called,
  or that `useEditorStore.getState().history` is identity-unchanged, which is the stronger form
  IMP20-A used;
- a round trip proving both new layers are undoable through the real history path.
