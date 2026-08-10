# IMP21 Lane B — The four core photo ops (array-valued and map-valued params)

**Read `.codex/imp21-common.md` first**, then `AGENTS.md`, `GIMP_ALGORITHMS.md`, and the IMP20
section of `PLAN.md`. Branch: `imp21-b`. This is the round's flagship lane.

## 1. Why this lane exists

The agent has **49 effect ops**, including a long tail of stylize filters. It cannot do
**levels, curves, color balance, or hue/saturation** — the four most fundamental tonal and
colour tools in a photo editor.

They are not excluded by a safety judgment. They fall out of a filter. `agentEffect.ts`:

```ts
const SCALAR_KINDS = new Set<ParamSpec['kind']>(['slider', 'angle', 'choice', 'checkbox', 'color']);
export const AGENT_EFFECT_OPS_V1 = Object.freeze(OP_DEFINITIONS
  .filter((definition) => !opUsesSeed(definition)
    && definition.params.every((spec) => SCALAR_KINDS.has(spec.kind) && spec.name !== 'seed'
      && !Array.isArray(spec.defaultValue)))
  .map((definition) => definition.type));
```

Measured against `src/engine/ops/registry.ts`, the four ops fail for **two different reasons**:

| op | params | fails on |
|---|---|---|
| `color-balance` | `cyanRed` / `magentaGreen` / `yellowBlue`, `kind: 'slider'`, `defaultValue: [0,0,0]`; plus a `checkbox` | `!Array.isArray(defaultValue)` |
| `hue-saturation` | `hue` (`angle`), `saturation` / `lightness` (`slider`), each `defaultValue: numberArray(7, 0)`; plus scalar `overlap` | `!Array.isArray(defaultValue)` |
| `levels` | one param `kind: 'levels'`, `defaultValue: defaultLevelsMap()` | `SCALAR_KINDS.has(kind)` |
| `curves` | one param `kind: 'curve'`, `defaultValue: defaultCurveMap()` | `SCALAR_KINDS.has(kind)` |

That split is the shape of this lane.

## 2. Stage B1 — fixed-length numeric arrays (required)

`color-balance` and `hue-saturation` use ordinary `slider`/`angle` params that happen to be
**fixed-length numeric vectors**. Every element already carries the spec's `min`, `max`, and
`step`; the only thing missing is a bounded array encoding.

Build one. Requirements:

- **Fixed length, derived from the registry's own `defaultValue.length`.** Never accept a
  variable-length array. A 3-tuple stays 3; a 7-band vector stays 7. Reject any other length.
- **Every element validated against the param spec's `min`/`max`** and finite. Reject, do not
  clamp, at the parser boundary — clamping is an internal second defence, not a substitute for
  refusing a malformed proposal (the rule IMP20-C followed).
- **Dense data arrays only** — reuse the existing `denseDataArray` discipline in
  `agentRunProtocol.ts`. No holes, no prototype pollution, no nested objects.
- Extend the `AGENT_EFFECT_OPS_V1` filter to admit scalar-kind params whose `defaultValue` is a
  fixed-length numeric array, keeping every other exclusion intact — **`opUsesSeed` and the
  `seed` param name exclusions must survive untouched.** Procedural seeds stay local; that is a
  deliberate boundary, not an oversight.
- The provider schema in `agentProviderTurn.ts` must express the array with its exact length and
  element bounds. **Edit the correct schema constant** (`AGENT_MANAGE_EFFECT_SCHEMA` or whatever
  the effect tool actually uses — verify by reading, do not assume). IMP20 lane C put parameters
  on the wrong tool's schema and the feature shipped unreachable.

B1 alone brings `color-balance` and `hue-saturation` into the vocabulary. That is the required
deliverable of this lane.

## 3. Stage B2 — levels and curves (assess, then decide)

`levels` and `curves` need a bounded encoding for a *map*, not a vector.

- **`levels`** is the tractable one. A levels map is a small, fixed set of stops (input black /
  gamma / input white / output black / output white, per channel or composite). Read
  `defaultLevelsMap()` and the `kind: 'levels'` ParamSpec before designing anything. If it is a
  fixed-shape record of bounded numbers, encode it exactly like B1's vectors and admit it.
- **`curves`** is a spline. `defaultCurveMap()` is a control-point set. An unbounded control-point
  list is not something to hand a provider casually: it is effectively an arbitrary transfer
  function, it is hard to review visually, and it has no natural fixed length.

**Declination rule.** If admitting `curves` requires a variable-length structure, an
interpolation contract the provider could abuse, or more than a bounded fixed-count control-point
form, **decline it** and record why — with the specific structure you found. IMP19-E2 and IMP20-E
both declined by a stated condition and both were right to. An honest declination with evidence
is a better outcome than a rushed encoding of the one op in this list a human should probably
keep.

State clearly in your final message: B1 done, B2-levels done or declined, B2-curves done or
declined, each with the reason.

## 4. Fidelity is binding

`GIMP_ALGORITHMS.md` is the authoritative math reference and this lane touches four ops that it
covers. **You are not changing any op's math.** If you find yourself editing a shader or an op's
implementation, stop — this lane widens a *parameter-encoding boundary*, nothing else. The
rendered result of `color-balance` with a given vector must be byte-identical before and after
your change. Add a test that pins that.

Watch the alpha and linear-light conventions if you touch anything near the ops themselves:
composite and filter in linear-light, non-premultiplied alpha in the layer model.

## 5. Parity outcome

Each op you admit makes its pinned command reachable through `manage_effect`. Find the exact ids
in `editorCommandCatalogPin.ts` — do not derive them from spelling; the parity header lists four
ids a suffix rule would mis-map.

Note that `editor.layer.new-levels-adjustment-layer` and `new-curves-adjustment-layer` are
`reviewed-local` **because** these ops are outside the vocabulary. If you admit `levels`, that
rationale becomes false. **Lane A owns the adjustment-layer verb and is running concurrently and
has been told to leave those two rows alone.** So: fix the *rationale text* if it is now wrong,
but only promote the tier if your own lane genuinely makes the command reachable. If the two
lanes together would make it reachable but neither does alone, say so — the orchestrator
promotes it at merge. Getting this wrong in either direction is exactly what the parity gate
exists to prevent.

## 6. Files

**Own:** `agentEffect.ts` (the filter and any new array/map encoding), its tests, and any new
`agentEffectParams*.ts` helper you need.

**Edit (line-additive):** `agentRunProtocol.ts` (args parsing for the widened params),
`agentProviderTurn.ts` (the effect schema — verify the constant), `agentExecutionPolicy.ts`,
`agentCapabilityCatalog.ts` (`non-destructive-effects` description; its op count is
registry-derived, so check whether any prose states a number),
`agentCommandParityDecisions.ts`, `docs/AUTOMATION.md`, `docs/CAPABILITY_MATRIX.md`,
`CHANGELOG.md` (one bullet).

**Do not touch:** `src/engine/ops/registry.ts` op math or param specs, any shader,
`agentLayerStack.ts` (lane A owns it), budget constants, `AgentRunWorkspace.tsx`.

Changing the `ParamSpec` *type* is permitted only if unavoidable; if you must, say so loudly —
it is a shared engine type and every op reads it.

No new ADR unless you conclude the array encoding widens the authority boundary rather than the
expression boundary. If you think it does, write **ADR 0019** and argue it.

## 7. Verification

Six gates, your scoped tests, RULE 1's two files. Also run the op-registry and effect tests:
`npx vitest run src/engine/ops src/lib/automation/agent/agentEffect.test.ts`.

Report the parity counts and the **new `AGENT_EFFECT_OPS_V1` length** (49 today) verbatim.

Tests must include:
- the array parser rejecting: wrong length, a non-finite element, an out-of-range element, a
  sparse array, a nested object, and prototype pollution;
- proof that `opUsesSeed` ops and any `seed` param are **still excluded** after your filter
  change — this is the guard most at risk from a careless edit;
- a fidelity test pinning that a given `color-balance` vector produces the same op params as the
  human path produces;
- the provider schema advertising exactly the parameters the local parser accepts, for each op
  you admit — assert on the schema for the effect tool specifically.
