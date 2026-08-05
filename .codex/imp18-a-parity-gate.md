# IMP18 Lane A — Agent-parity gate (track T1, size S, **merges first**)

## Read first

1. `AGENTS.md` — **Automation boundaries** (~:108–139: manifest single-source, declared
   `sideEffect`, "command ids are pinned in `editorCommandCatalogPin.ts` — an id change breaks saved
   recipes") and **Conventions** (~:204–216).
2. `PLAN.md` — the IMP18 section. **Note:** at round-open the last heading is `## IMP17 …` (~:5989);
   there is no `## IMP18` heading yet — the orchestrator appends it at merge. If your branch point
   has none, `.codex/imp18-common.md` **is** the round record.
3. `.codex/imp18-common.md` — the binding round contract. Its §"Round-shared contract: the parity
   decisions module (Lane A owns it)" is this lane's charter; nothing below may contradict it.
4. `docs/agents/spec-authoring.md` — spec-then-falsify. This lane also *edits* that file.
5. `docs/agents/automation-contracts.md` — the change-recipe playbook for `src/lib/automation` and
   the command surface. Read before touching anything under `recipe/`.

**Merge order.** Lane A is first into `imp18-integration` (`A → B → E → D → T3(F+C) → G`). You
depend on **no sibling lane** and must rebase onto nothing. Every other lane inherits your files, so
treat the module's shape as a public contract from your first commit. Lane E will hand the
orchestrator a list of tier flips at *its* merge; your job is to make each flip a **one-line data
change** in your decisions table and nothing else.

## Why this lane exists

IMP16 shipped eleven new pinned editor commands. **Ten of them are unreachable by the Agent Run
harness, and no one decided that** — it fell out of nobody looking. Re-verified 2026-08-05 against
`src/lib/automation/recipe/editorCommandCatalogPin.ts` (447 lines, **407 pinned rows**), with pin
line and declared `sideEffect`: `editor.layer.focus-stack` :257, `.merge-exposure-fusion` :272,
`.rasterize-vector-layer` :282, `.vector-path-to-selection` :319, `editor.select.alpha-to-selection`
:362, `.load-selection` :369, `.save-selection` :371 — all `reversible-edit`;
`editor.select.delete-saved-selection` :365 — **`destructive`**; `editor.tool.pen` :395 and
`editor.tool.shape` :398 — `view`.

The eleventh, `editor.filter.lens-correction` (pin :121), **is** agent-reachable — but only
*incidentally*. `AGENT_EFFECT_OPS_V1` (`src/lib/automation/agent/agentEffect.ts:26–30`) is derived
from `OP_DEFINITIONS` by filtering out seeded ops and non-scalar params; `lens-correction`
(`src/engine/ops/registry.ts:521–534`) has eight `slider` params and no seed, so it slid into the
provider's `gimpshop.manage_effect` vocabulary the moment it was registered. Nobody wrote that down
either. Exposure-by-omission and reachability-by-accident are the same bug wearing two hats.

Nothing in the tree catches either:

- `src/lib/automation/agent/agentOperationAllowlist.ts:21–43` pins **21** operation class ids
  (`AGENT_OPERATION_CLASS_IDS_V1`), and its only cross-check
  (`agentOperationAllowlist.test.ts:33–34`) compares that list to `AGENT_CAPABILITY_CATALOG_V1`
  (`src/lib/automation/agent/agentCapabilityCatalog.ts:109`, 21 `freezeItem` rows) — **never** to
  the command catalog. Class-level parity is proven; command-level parity is not measured anywhere.
- `scripts/check-automation-artifacts.ts` checks only that `docs/generated/*` and
  `automation-agent-kit/*` are not stale against `agentKit.ts`. It says nothing about coverage.
- `src/ui/layout/MenuBar.commandCatalogPin.test.tsx` proves the pin matches the live catalog. It
  proves nothing about whether an agent can reach a row.

So: **407 pinned commands, 0 recorded exposure decisions.** That is the measurement.

The mechanical-gate pattern to copy already exists — IMP17-G's `scripts/check-ui-contract.ts`
(92 lines, four exact-match rules, walks `src/`, prints `file:line` + rule + excerpt, `exit(1)` on
any violation), wired as `"ui:contract:check": "vite-node scripts/check-ui-contract.ts"`
(`package.json:71`) and CI step "Validate UI copy/token contract" (`.github/workflows/ci.yml:45–46`).

## Goal

Every id in `editorCommandCatalogPin.ts` carries a **deliberate, recorded exposure decision**, and a
script fails CI when that stops being true — including when a command becomes agent-reachable by
accident. Ship the decisions table at **100% of the pinned rows**, or as close as the code honestly
allows; if a subset resists honest classification, ship it under an explicitly-named tier with a
rationale that says "unclassified pending owner call" and **report the exact count and ids**. Do not
invent confidence to reach 407.

## Constraints

1. **The tier is a decision record, not an authority grant.** Writing `tier: 'agent-run'` must not
   make anything reachable. No parity file may be imported by an execution path, a tool parser, a
   proposal validator, or `agentExecutionPolicy.ts`. The gate reads the tree; the tree never reads
   the gate. (`.codex/imp18-common.md` §"Zero authority creep".)
2. **Never weaken a fail-closed invariant to make the gate pass.** If a decision and the code
   disagree, the *decision* is wrong until an owner says otherwise. Specifically: do not touch
   `agentOperationAllowlist.ts`, its persistence-prohibition test, `AGENT_TOOL_NAMES`
   (`agentRunProtocol.ts:91`), or any parser. If the gate can only be made green by widening a
   surface, **stop that item and report it**.
3. **Command ids are load-bearing.** Do not add, rename, re-key, or re-order a pinned row, and do
   not regenerate the pin. `editorCommandCatalogPin.ts` is read-only to this lane.
4. **`run-editor-command` is not an Agent Run surface.** The Automation-panel bridge exposes a
   generic `run-editor-command` (`src/lib/automation/recipe/commands.ts:85`,
   `commandManifest.ts:127`, dispatched at `src/ui/automation/automationMutationExecutor.ts:196`).
   It is a *human-visible Automation panel inbox*, not a provider tool. `AGENT_TOOL_NAMES`
   (`agentRunProtocol.ts:91`) holds **16** tools and `run-editor-command` is not among them. If you
   define reachability to include the bridge, all 407 ids are "reachable" and the gate is worthless.
   **Reachability means: the Agent Run typed tool surface can cause this command's effect.** Say so
   in a header comment so the next reader cannot re-derive it wrong.
5. **String-suffix derivation produces false negatives, and a false negative is the exact bug this
   lane exists to catch.** Verified counterexamples: op `noise-rgb` ↔ id `editor.filter.rgb-noise`;
   op `noise-hsv` ↔ `editor.filter.hsv-noise`; op `polar-coords` ↔ `editor.filter.polar-coordinates`;
   op `pinch` ↔ `editor.filter.pinch-bulge`; op `scanlines` ↔ `editor.filter.scanlines-crt`; op
   `invert-perceptual` ↔ `editor.image.invert`; op `invert-linear` ↔ `editor.image.linear-invert`.
   Selection is worse: `AGENT_SELECTION_OPERATIONS_V1` (`agentSelection.ts:2–4`) is
   `['select-all','clear','invert','feather','grow','shrink','border']` against ids
   `editor.select.all` / `editor.select.none` / … — two of seven do not match by name at all. Any
   design that leans on `id.endsWith(op)` must justify itself against this list.
6. **No new npm dependencies (production *or* dev), and no new outbound content.** The gate runs
   under the existing `vite-node`, like every other `scripts/check-*.ts`. A parity table is
   local-only data and enters no provider request, fetch, or network call.
7. **Receipt redaction is untouched.** `AgentRunReceiptV1` gains nothing — not a tier, not a digest,
   not a coverage count. This lane has no receipt surface at all.
8. **Fail closed, closed unions, frozen data.** `tier` is a closed union; unknown values are a
   parse failure, never a default. Exported tables are `Object.freeze`d. TypeScript strict, no `any`.
9. **Purity split.** `agentCommandParityDecisions.ts` is pure data + pure predicates: no DOM, no
   React, no I/O, no `process`, no `node:fs`. All filesystem and reporting work lives in
   `scripts/check-agent-parity.ts`.
10. **`package.json` and `.github/workflows/ci.yml` are predicted conflicts with Lane B.** Add
    exactly one script line and exactly one CI step. Append the script **after**
    `"ui:contract:check"` (currently the last entry, `package.json:71`) and place the CI step
    **immediately after** the "Validate UI copy/token contract" step (`ci.yml:45–46`). Do not
    reformat, re-sort, or re-indent neighbouring lines — the orchestrator hand-merges these two
    files and every stray whitespace change costs a manual resolution.
11. **Copy conventions bind any user-facing string you emit** (AGENTS.md ~:187–202): Unicode `…`,
    curly quotes, sentence-case tooltips. A check script's stdout is developer-facing and exempt; a
    generated Markdown table is not.
12. **`docs/**/*.md` is link-checked automatically.** `scripts/check-docs.ts:22–30` walks every
    Markdown file under `docs/` — a generated `docs/generated/agent-parity.md` is covered the moment
    it lands, and a broken relative link in it fails `npm run docs:check`. See design §6.

## Suggested design

*Suggested, not mandated. Deviate with justification, recorded as a dated `> **DEVIATION
(implementation, YYYY-MM-DD): …**` blockquote in the DEVIATIONS section of this spec file.*

### 1. `src/lib/automation/agent/agentCommandParityDecisions.ts`

```ts
export const AGENT_COMMAND_PARITY_TIERS_V1 = Object.freeze([
  'agent-run', 'reviewed-local', 'manual-only',
] as const);
export type AgentCommandParityTierV1 = typeof AGENT_COMMAND_PARITY_TIERS_V1[number];

export interface AgentCommandParityDecisionV1 {
  readonly tier: AgentCommandParityTierV1;
  readonly rationale: string;           // one line, terse is fine, empty is not
}
export const AGENT_COMMAND_PARITY_DECISIONS_V1:
  Readonly<Record<string, AgentCommandParityDecisionV1>> = Object.freeze({ … });
```

The three tier strings are the capability catalog's `availability` vocabulary verbatim, so a reader
never holds two ladders in their head; add a `satisfies` line proving the tuple is assignable to the
catalog's availability union, so a future catalog change breaks the build here instead of drifting.
Order the entries **by id**, exactly as the pin is ordered, so a diff against the pin reads
line-for-line; one entry per line (the pin's own style) — 407 table lines beat 1,600 pretty-printed.

### 2. Reachability: an explicit, typed claim table — not string matching

Per constraint 5, derive nothing from id spelling. Instead:

```ts
export const AGENT_REACHABILITY_SURFACES_V1 = Object.freeze([
  'manage-effect', 'add-adjustment', 'manage-selection', 'manage-layer-stack',
  'transform-layer', 'transform-raster-layer', 'resize-canvas', 'apply-portable-look',
  'add-text-layer', 'apply-recipe-photo-action', 'set-layer-properties', 'inspect',
] as const);
```

and a hand-audited `AGENT_COMMAND_REACHABILITY_V1: Readonly<Record<string, {
surface: AgentReachabilitySurfaceV1; op: string }>>` naming, for each reachable pinned id, the
surface **and** the exact registry member it lands on — typed against the live registries
(`AgentEffectOpV1`, `AgentSelectionOperationV1`, `AgentLayerStackActionIdV1`, …) so a removed op is a
compile error, not a stale row.

Then close the loop mechanically in the gate: **every member of every agent registry must be claimed
by at least one reachability row, or appear in a frozen `AGENT_OPS_WITHOUT_MENU_COMMANDS_V1` set with
a rationale.** The seven registries to sweep, all re-verified: `AGENT_EFFECT_OPS_V1`
(`agentEffect.ts:26–30`), `AGENT_SELECTION_OPERATIONS_V1` (`agentSelection.ts:2–4`, 7 ops),
`AGENT_LAYER_STACK_ACTIONS_V1` (`agentLayerStack.ts:12–15`, 11 actions),
`AGENT_LAYER_TRANSFORM_OPERATIONS_V1` (`agentLayerTransform.ts:28`),
`AGENT_RASTER_TRANSFORM_OPERATIONS_V1` (`agentRasterTransform.ts:15`),
`AGENT_PROVIDER_SAFE_PHOTO_ACTION_IDS_V1` (`agentCapabilityCatalog.ts:93–95`), and
`AI_TREATMENT_PORTABLE_LOOK_IDS` (`src/lib/automation/project/aiTreatmentPlan.ts:22` —
`['vivid','matte-fade','sepia']`, exactly 3 of the 24 `Look Presets` rows; the pinned ids are
`editor.preset.look.vivid` / `.matte-fade` / `.sepia`, and `editor.preset.look.vintage-sepia` is
**not** one of them).

That is the part that survives the next round: a new agent op cannot land without someone claiming
or excusing it. Be honest in the header comment that the id→op direction is a **hand audit**, not a
proof, and that its failure mode is a missed reachable command.

### 3. `scripts/check-agent-parity.ts`

Model it on `scripts/check-ui-contract.ts`: collect violations, print `id` + rule + evidence, exit 1.
Three rules:

- **R1 — no undecided id.** Every id in `PINNED_EDITOR_COMMANDS` has a decision; every decision id
  exists in the pin (both directions, so a deleted command leaves no orphan). Empty/whitespace
  rationale is a violation.
- **R2 — no unreachable `agent-run`.** A decision of `agent-run` with no reachability row is a
  violation: the table claims exposure the harness cannot deliver.
- **R3 — no undeclared reachability.** A reachability row whose decision is not `agent-run` is a
  violation. This is the rule that would have caught `editor.filter.lens-correction`; landing this
  lane *forces* that id to become an explicit `agent-run` decision.

Plus the registry-closure sweep from §2. Print a one-line summary on success in the house style:
`check-agent-parity: clean (407 decisions · N agent-run · N reviewed-local · N manual-only)`.

Wire it exactly as `ui:contract:check` is wired — one `package.json` line appended after that entry
(`"agent:parity:check": "vite-node scripts/check-agent-parity.ts"`) and one CI step named
"Validate agent-command parity" running `npm run agent:parity:check`, placed immediately after the
"Validate UI copy/token contract" step.

### 4. Suggested tiers for the eleven IMP16/IMP17 ids

Conservative by construction. **Lane E may flip several of these**; each flip must remain a
one-line edit to `AGENT_COMMAND_PARITY_DECISIONS_V1` plus (if it becomes reachable) one line in
`AGENT_COMMAND_REACHABILITY_V1`. Design for that and say so in the file's header comment.

- `agent-run` — `editor.filter.lens-correction` (reachable *today* via `manage_effect`; a
  registry-derived scalar op — declaring it is the point of R3).
- `reviewed-local` — `editor.select.save-selection`, `.load-selection`, `.alpha-to-selection`
  (each needs a named artifact or a chosen layer; **Lane E may promote all three**);
  `editor.layer.vector-path-to-selection` (requires a human-authored path); `editor.tool.pen` and
  `editor.tool.shape` (tool activation — `AGENT_TOOL_NAMES` has no tool-selection verb).
- `manual-only` — `editor.select.delete-saved-selection` (`destructive`; discards a named user
  artifact); `editor.layer.rasterize-vector-layer`, `editor.layer.focus-stack`,
  `editor.layer.merge-exposure-fusion` (all discard editability — the catalog's `masks-and-merge`
  capability is `manual-only` for exactly this reason, `agentCapabilityCatalog.ts:127`).

### 5. Mechanical defaults for the ~396 pre-existing ids

Derive first, hand-audit the remainder. Suggested derivation, in order:

1. id has a reachability row → `agent-run`.
2. `sideEffect: 'destructive'` (**19 rows**) → `manual-only` unless a reachability row exists.
3. `sideEffect: 'external'` (**58 rows**: clipboard, downloads, files) → `manual-only`. Note
   `requiresConfirmation: true` holds on exactly **77** rows = 19 + 58, so the confirmation ladder
   (`editorCommands.ts:28–41`) and the side-effect class carry identical information — use the
   class, it is the declared one.
4. `sideEffect: 'view'` (**71** rows: panels, zoom, tool activation) → `reviewed-local`; local
   instrument choices the harness has no verb for.
5. Everything remaining (`reversible-edit`, **259** rows) → hand-audit into `reviewed-local` or
   `manual-only`. Group sizes for planning: Layer 116, Image 60, Edit 45, Filter 36, Tools 25,
   Look Presets 24, Window 22, File 21, View 20, Select 12, Layer Effects Presets 11, Tool Options 7,
   Type Style Presets 6, Help 2 (= 407).

Rationales may be terse and may repeat across a group ("clipboard export; human gesture required"),
but **every entry must have one** — a blank rationale is the omission this lane exists to end.

### 6. Optional — `docs/generated/agent-parity.md`

If it lands cleanly: emit a coverage table from the check script behind an explicit flag (`--emit`),
and add the freshness assertion to `scripts/check-automation-artifacts.ts` **only if** it costs one
self-contained block. Constraint 12 applies — the file is link-checked by `docs:check` the moment it
exists, so emit **no relative links** from it. If `check-docs.ts` fights it in any way, **do not
force it**: drop the item, say so in your report, and leave the coverage numbers in the check
script's stdout summary. This is explicitly the droppable deliverable.

## File ownership

**OWNED SURFACE — this lane may edit exactly these:**

- `src/lib/automation/agent/agentCommandParityDecisions.ts` *(new)*
- `src/lib/automation/agent/agentCommandParityDecisions.test.ts` *(new, ships unrun)*
- `scripts/check-agent-parity.ts` *(new)*
- `scripts/check-agent-parity.test.ts` *(new, ships unrun)*
- `package.json` — **one** added line in `"scripts"`, after `"ui:contract:check"`
- `.github/workflows/ci.yml` — **one** added step, after "Validate UI copy/token contract"
- `docs/agents/spec-authoring.md` — a new **"Agent parity"** section (see below). This is this
  lane's single exception to the round's no-docs-outside-owned-surface rule; **this lane owns that
  file for IMP18** and no sibling may edit it.
- `docs/generated/agent-parity.md` *(optional, generated only — never hand-edited)*
- This spec file's DEVIATIONS section.

**The "Agent parity" section** (required deliverable — append as a new §4 after the existing
§3 "Closing a lane"): every spec that adds or changes an editor command must name the parity tier
for each affected id and cite `agentCommandParityDecisions.ts`; "the harness cannot reach it" is a
decision that gets written down, never a default; `npm run agent:parity:check` is the gate.
~12–20 lines, in that file's existing voice, links must resolve (`docs:check` link-checks it).

**Explicitly NOT yours** — read-only: `editorCommandCatalogPin.ts`, `MenuBar.tsx`,
`MenuBar.commandCatalogPin.test.tsx`, `agentOperationAllowlist.ts` + its test,
`agentCapabilityCatalog.ts`, `agentRunProtocol.ts`, `agentExecutionPolicy.ts` (Lane F owns the
execution-policy seam), `AgentRunWorkspace.tsx` (Lanes C/D), `docs/AUTOMATION.md` (you add nothing
there), `PLAN.md` and `CHANGELOG.md` (orchestrator), and
`docs/generated/gimpshop-automation-tools.json` / `automation-agent-kit/*` (regenerate only, and
only if the command surface changed — it should not; this lane adds no manifest input).

Selection-command tiers are **not yours as a moving target**: Lane E (track T5) owns making
selection commands agent-reachable and reports its tier deltas to the orchestrator. You seed
conservative values; you do not coordinate with Lane E directly.

**Predicted-conflict files you touch:** `package.json` and `.github/workflows/ci.yml` (shared with
Lane B). Keep both edits to a single appended line/step, as above.

## Acceptance

**This round's posture: suite verification is waived.** Do **not** run vitest, Playwright,
`npm run build`, `npm run dev`, or any dev server. Do not run `npm install`; your `node_modules` is
a shared read-only junction.

Run, from your worktree:

```
npm run typecheck                                        # must be clean — the only gate
npm run automation:manifest && npm run automation:agent-kit   # ONLY if the command surface changed
```

The regen pair is almost certainly a no-op here: both scripts derive from `agentKit.ts` →
`recipe/commandManifest.ts`, and a parity decisions table is not a manifest input. If you conclude
it is a provable no-op, **say so in your report with the reasoning** rather than running it
(IMP17-F set this precedent). You may run `vite-node scripts/check-agent-parity.ts` once to confirm
your own gate is green — a pure read of the tree, no side effects, no network. If it is red, fix the
*data*, not the rules.

**Unit tests to WRITE (they ship unrun; your report labels them as such):**

1. `src/lib/automation/agent/agentCommandParityDecisions.test.ts` — every `PINNED_EDITOR_COMMANDS`
   id has a decision and every decision id exists in the pin (no orphans, both directions); every
   `tier` parses to the closed union and every `rationale` is non-empty after trim; the decisions and
   reachability records are frozen; the parser rejects `'agent_run'`, `'AGENT-RUN'`, `''`, `null`,
   `undefined`, a number, and a prototype-polluted object; **the regression case, named after the
   bug** — `editor.filter.lens-correction` is reachable via `manage_effect` *and* declared
   `agent-run`, the two must move together; the three portable-look ids
   (`editor.preset.look.vivid` / `.matte-fade` / `.sepia`) are reachable and
   `editor.preset.look.vintage-sepia` is not.
2. `scripts/check-agent-parity.test.ts` — R1/R2/R3 each fire on a hand-built fixture (missing
   decision · `agent-run` with no reachability row · reachable id tiered `manual-only`); the
   registry-closure sweep fires when a fixture registry member is neither claimed nor excused; a
   clean fixture produces zero violations.

Do **not** assert a specific total (e.g. "407 decisions") — the pin grows every round and a
hardcoded count is a merge-conflict generator. Assert the *relationship*, not the size.

## Report

Follow `.codex/imp18-common.md` §"Final report format": (1) status per work item; (2) DEVIATIONS
summary, each also recorded as a dated blockquote in this file's DEVIATIONS section; (3)
parity-decision deltas; (4) proposed CHANGELOG `[Unreleased]` text; (5) files touched; (6) typecheck
result.

Lane-specific numbers your report must carry:

- **decisions written** and the tier split (`agent-run` / `reviewed-local` / `manual-only`), plus
  any "unclassified pending owner call" ids listed individually;
- **reachability rows written**, split into *derived mechanically* vs. *hand-audited* — an honest
  split, not a flattering one — and the per-registry closure result (claimed vs. excused) for each
  of the seven registries;
- the **`lens-correction` resolution**, stated explicitly (declared `agent-run`, or the alternative
  you chose and why);
- **the seam for Lane E**: the exact line numbers in `agentCommandParityDecisions.ts` holding the
  four `editor.select.*` decisions, so the orchestrator can flip them without reading the file;
- whether `docs/generated/agent-parity.md` shipped or was dropped (and if dropped, what
  `check-docs.ts` would have done);
- unit-test files written, **explicitly labeled unrun**;
- the `package.json` and `ci.yml` diffs quoted verbatim (they are hand-merged against Lane B).

If the gate cannot be made green without weakening an invariant or widening a surface — stop that
item, leave it red, and say so. A reported red gate is a finding; a green gate bought with a
loosened rule is the failure this lane was built to prevent.

## DEVIATIONS

*(Implementer: record every falsified spec claim here as a dated blockquote, per
`docs/agents/spec-authoring.md` §2. Anchors below were verified 2026-08-05 by the spec author
against the round-open tree; verify them again before building on them.)*

### Anchor notes carried from spec authoring (2026-08-05)

- The pin lives at **`src/lib/automation/recipe/editorCommandCatalogPin.ts`** (not directly under
  `src/lib/automation/`); **407** rows, 447 file lines. All eleven IMP16/IMP17 ids are present, at
  the lines listed under "Why this lane exists".
- `AGENT_OPERATION_CLASS_IDS_V1` at `agentOperationAllowlist.ts:21–43` (21 ids) and
  `AGENT_CAPABILITY_CATALOG_V1` at `agentCapabilityCatalog.ts:109` (21 `freezeItem` rows) both match
  the planning anchors exactly.
- `AGENT_EFFECT_OPS_V1` is at `agentEffect.ts:26–30` as planned, registry-derived from
  `src/engine/ops/registry.ts:754` + `opUsesSeed` (`:789`), which excludes the four seed-injected
  ops `film-grain`, `clouds`, `glitch`, `spread` (`registry.ts:786`).
- **New finding, not in the planning anchors:** a generic `run-editor-command` exists on the
  Automation-panel bridge (`recipe/commands.ts:85`). It is not an Agent Run tool
  (`AGENT_TOOL_NAMES`, `agentRunProtocol.ts:91`, 16 entries). Constraint 4 exists because of it.
- **New finding:** op-type ↔ command-id suffix mismatches are common enough
  (`noise-rgb`/`rgb-noise`, `polar-coords`/`polar-coordinates`, `pinch`/`pinch-bulge`,
  `scanlines`/`scanlines-crt`, `invert-perceptual`/`invert`, …) that suffix-derived reachability
  would systematically under-report. Constraint 5 and the §2 design follow from this.

### Implementation deviations (2026-08-05)

> **DEVIATION (implementation, 2026-08-05): `AGENT_EFFECT_OPS_V1` holds 49 ops, not 51 — and the
> gate caught the error, not the audit.** The registry defines 60 ops. Excluding the four
> seed-injected ops (`film-grain`, `clouds`, `glitch`, `spread`), the two with explicit `seed`
> params (`noise-rgb`, `noise-hsv`), and the two non-scalar param kinds (`levels`, `curves`)
> leaves 52. Two more are excluded that neither the spec nor the first implementation pass
> noticed: `hue-saturation` (`registry.ts:222–231`) and `selective-color` (`registry.ts:242–260`)
> default their params with `numberArray(7, 0)` / `numberArray(9, 0)`, so they fail
> `!Array.isArray(spec.defaultValue)` in `agentEffect.ts:26–30` exactly as `color-balance`'s
> literal `[0, 0, 0]` does. A grep for `defaultValue: [` finds `color-balance` and misses both
> helper-call forms. Both ids were first written `agent-run` and are now `reviewed-local`. This is
> the lane's own thesis demonstrated: a hand audit under-reports, and only a mechanical claim check
> notices.

> **DEVIATION (implementation, 2026-08-05): the gate ships five rule families, not three.** §3
> specifies R1/R2/R3 plus the §2 closure sweep. Implemented as R1 (undecided id · orphan decision ·
> unparseable tier · blank rationale), R2, R3 (plus orphan reachability row), and R4 — where R4
> closes the registry in **both** directions: every member claimed or excused, *and* every claim on
> a swept surface must name a member that surface actually exposes, *and* no excuse may be stale
> (naming a non-member, or a member that is in fact claimed). The reverse direction is not in the
> spec; it is what found the deviation above. Without it a row could tier an id `agent-run` against
> an op the surface does not expose, and closure alone would never notice.

> **DEVIATION (implementation, 2026-08-05): two of the twelve reachability surfaces carry no
> rows, by design.** `add-adjustment` exposes `AGENT_ADJUSTMENT_OPS_V1`
> (`agentAdjustment.ts:9–15`: `brightness-contrast`, `exposure`, `vibrance`, `color-temperature`,
> `sharpen`), a strict subset of `AGENT_EFFECT_OPS_V1`, so every id it could claim is already
> claimed on the broader `manage-effect` surface; `inspect` reads state and matches no pinned menu
> command. Both stay in the union (the spec lists twelve) with the reason recorded in
> `AGENT_UNUSED_REACHABILITY_SURFACES_V1`, rather than being silently dropped.

> **DEVIATION (implementation, 2026-08-05): the Select group has twelve rows, not eleven, and the
> spec's eleven-id IMP16 list predates one of them.** `editor.select.color-range` (pin :364,
> `requiresInput: true`) landed after the spec's anchor list was written. It needs a human-picked
> sample color and tolerance, so it is tiered `reviewed-local`. The four non-reachable,
> non-destructive `editor.select.*` rows Lane E may flip are therefore
> `alpha-to-selection`, `color-range`, `load-selection`, and `save-selection`;
> `delete-saved-selection` stays `manual-only` on its `destructive` class.

> **DEVIATION (implementation, 2026-08-05): three photo-action ↔ command mappings are
> counter-intuitive and are NOT the same-named Filter command.** Verified through
> `AUTOMATION_PHOTO_ACTIONS` (`recipes.ts:62–88`, whose third field is `method`, not `opType`) and
> the Image menu group (`MenuBar.tsx:2483–2526`): photo action `oil-paint` is
> `editor.image.painterly-anisotropic-kuwahara`, `halftone` is `editor.image.cmyk-halftone`, and
> `dither` is `editor.image.dither-floyd-steinberg`. The identically-named `editor.filter.oil-paint`,
> `editor.filter.halftone`, and `editor.filter.dither` are separate registry ops reached through
> `manage_effect`. Two of the 25 photo actions have no `editor.image.*` row at all:
> `content-aware-fill` is in the **Edit** group and `extract-palette` has no menu command (it lives
> in `ColorPanel.tsx`); both are provider-unsafe, so neither needs a claim.

> **DEVIATION (implementation, 2026-08-05): two reachability claims are judgment calls, made in
> the over-claiming direction on purpose.** `editor.layer.rotate-layer-90-cw` / `-ccw` are claimed
> on `transform-layer` `rotate`, although the tool sets **absolute** rotation
> (`agentLayerTransform.ts:198–199`) where the menu adds a **relative** delta
> (`editorStore.ts:4726–4727`) — the tool can produce the same result, and the rationale says so.
> `editor.layer.snap-layer-to-canvas-center` / `-selection-center` are claimed on `center` because
> `anchoredLayerOffset(..., 'center')` and `centeredLayerOffset` are arithmetically identical
> (`layerAlign.ts:103–127`); the other sixteen anchor snaps are not claimed. Rationale for the
> direction: tiering a reachable command below `agent-run` is the exact bug this lane exists to
> catch, while over-claiming produces a visible, arguable row.

> **DEVIATION (implementation, 2026-08-05): §6 `docs/generated/agent-parity.md` DROPPED.** The
> item is explicitly droppable and the round waives verification, so `npm run docs:check` cannot be
> run from this lane to prove the generated file passes. `check-docs.ts:22–30` walks every
> Markdown file under `docs/` the moment it lands, and shipping an unverifiable generated doc into
> a link-checked tree risks turning the orchestrator's `docs:check` red for no measurement gain.
> The coverage numbers live in the check script's stdout summary instead. Nothing was added to
> `check-automation-artifacts.ts`.

> **DEVIATION (implementation, 2026-08-05): `scripts/*.ts` is outside the typecheck gate.**
> `tsconfig.json:24` is `"include": ["src", "vite.config.ts"]` and there is no second tsconfig, so
> `npm run typecheck` never sees `scripts/check-agent-parity.ts` — the same blind spot every
> existing `check-*` script sits in. Widening the include is out of this lane's owned surface, so
> the script was type-checked out of band against a scratch tsconfig carrying the repo's real
> `@/*` path mapping (zero errors in both new script files). Flagged as a standing gap, not fixed.

> **DEVIATION (implementation, 2026-08-05): `node_modules/.bin` is empty in this checkout.** The
> packages are present (`vite-node`, `typescript`, `vite`) but the shim directory has zero entries,
> so `npx vite-node` and `npm run typecheck` cannot resolve their binaries. The gate and the
> typecheck were run through the package entry points directly
> (`node node_modules/vite-node/vite-node.mjs scripts/check-agent-parity.ts`,
> `node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json`). No install was attempted, per
> the round's read-only `node_modules` rule. The orchestrator should expect `npm run
> agent:parity:check` to work normally in an environment with intact shims.

> **CONFIRMED (implementation, 2026-08-05):** the spec's §5 side-effect census is exact against the
> tree — 19 `destructive`, 58 `external`, 71 `view`, 259 `reversible-edit` = 407, and
> `requiresConfirmation: true` holds on exactly the 19 + 58. All eleven suggested tiers in §4 held
> unchanged after audit, including `editor.filter.lens-correction` as the one `agent-run`. The pin
> file is 448 lines rather than the noted 447 (407 rows at :40–:446); no row drift.
