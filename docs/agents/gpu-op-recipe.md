# Playbook: adding a GPU adjustment/filter op

For any agent adding (or materially altering) a non-destructive op. This is the most-repeated
implementation task in the project's history. The trail was verified by tracing `radial-blur`
end-to-end on 2026-08-04. Re-check the named registry, executor, and catalog pin before editing;
if they no longer match this procedure, update the playbook with the implementation change.

## Step 0: prove the op is truly absent

The registry already contains many operations, and a requested feature may already ship under a
GIMP, GEGL, or Photoshop synonym. Before writing anything:

```
grep -n "<name-ish>" src/engine/ops/registry.ts src/lib/shell/opSearch.ts GIMP_ALGORITHMS.md
```

Check synonyms (Photoshop name vs GIMP name vs GEGL operation name). Only proceed once absence is
demonstrated, and say in your report how you demonstrated it.

## Step 1: the math comes first

[`GIMP_ALGORITHMS.md`](../../GIMP_ALGORITHMS.md) is authoritative — match its formulas exactly; if
the op isn't in it yet, add the section (from GIMP/GEGL sources) *before* implementing, so the
shader has a reference to be checked against. Pipeline rules from `AGENTS.md` that shape every op:
composite/filter in **linear-light RGB**; the layer model is **non-premultiplied** alpha
(premultiply inside the math only where the GIMP formula requires it, then un-premultiply);
intermediates are RGBA16F.

## Step 2: the wiring trail (six spots)

| # | File | What | Guard that catches omission |
|---|---|---|---|
| 1 | `src/model/AdjustmentNode.ts` | add the literal to the `AdjustmentOpType` union | everything below is keyed on it |
| 2 | `src/engine/shaders/ops/<category>.ts` | the `#version 300 es` fragment shader (template string); reuse helpers from `shared.ts` (`srgb_to_linear` / `linear_to_srgb` etc.) | none — **runtime-only** (see pitfalls) |
| 3 | `src/engine/ops/registry.ts` | entry in `OP_DEFINITIONS_BY_TYPE` (label, category, `ParamSpec[]`) | it's a `Record<AdjustmentOpType, …>` — **compile error** until added |
| 4 | `src/engine/ops/executor.ts` | import the shader; `case` in the dispatch switch → a pass method (`this.program(name, src)` for caching, `setUniform`, ping-pong FBOs) | `const unhandled: never = node.type` — **compile error** until handled |
| 5 | `src/lib/shell/opSearch.ts` | `OP_SEARCH_METADATA` entry (description + search keywords) | `satisfies Record<OpDefinition['type'], …>` — **compile error** until added |
| 6 | `src/lib/automation/recipe/editorCommandCatalogPin.ts` | pinned row for the auto-derived menu command (`editor.filter.<type>` / `editor.colors.<type>`), normally `sideEffect: "reversible-edit"` | `MenuBar.commandCatalogPin.test.tsx` — **loud test failure** until pinned |

Name shaders and ops after their GIMP/GEGL counterparts.

Two registry details worth knowing before they surprise you: the op's **category decides which
menu it lands in** (Tone/Color vs. the Filter categories), and an op that declares a `seed` param
auto-randomizes per instance via `opUsesSeed()` — ops that consume a seed uniform *without*
declaring the param must be added to the explicit `SEED_INJECTED_OPS` set in `registry.ts`.

## Step 3: what you do NOT wire (it's derived — don't add parallel lists)

- **Menus**: `MenuBar` builds the Filter/Color menus from `opDefinitionsByCategory()`. Adding the
  registry entry *is* the menu item; hand-adding one is a bug.
- **Panel controls**: `PropertiesPanel` renders `ParamSpec` kinds (`slider`, `angle`, `choice`,
  `checkbox`, `color`, `curve`, `levels`) generically. Custom panel UI is needed only for a *new*
  `ParamKind` — which is a design conversation, not a default.
- **Presets**: the preset system validates stored nodes against the registry; nothing per-op.

## Step 4: pitfalls (each of these has shipped a bug or nearly so)

- **GLSL is invisible to tsc and vite build.** A shader with a syntax error, a reserved word
  (`sample`, `filter`, …), or a bad uniform passes every compile gate and fails only when the
  program first links in a real browser. There is **no** substitute for in-browser verification.
- **Alpha-blindness in neighborhood ops.** Any op that samples neighbors (blur, surround,
  bilateral, retinex) must weight samples by alpha or transparent pixels bleed dark fringes —
  the recurring whole-layer-op bug. Test on a layer with transparency, not just the backdrop.
- **Weak visual signals lie.** A subtle effect at default params, viewed below 100% zoom,
  minifies into plausible-looking noise — crank the params to an unmistakable extreme before
  concluding the shader works (or doesn't).
- **Stale presents lie.** A headless screenshot can lag one present behind document state; force
  a fresh present (e.g. a zoom nudge) before judging pixels, and read effect names from the DOM,
  not the frame.
- **Hot paths**: no per-pixel JS allocation; FBOs come from the pool; live param edits re-render
  at rAF cadence — follow the existing pass methods' structure rather than inventing one.

## Step 5: verification (what "done" means)

1. `npm run typecheck` + `npm run build` — proves the five typed spots, proves nothing about GLSL.
2. Targeted vitest: registry / opSearch / MenuBar catalog-pin suites.
3. **In-browser**: boot the dev server, open the layered sample, add the op, crank each param
   across its range, confirm the visual matches the `GIMP_ALGORITHMS.md` formula's prediction —
   on a transparent layer and under a selection mask, not only the flat case.
4. If you cannot run a browser, the op is **unverified** — say exactly that in your report rather
   than reporting the compile gates as success.
