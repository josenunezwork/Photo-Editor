# IMP18 Lane E — structured parameters for dialog commands + selection agent ops (track T5, size M)

## Read first

1. `AGENTS.md` — especially **Automation boundaries** (§ at `AGENTS.md:108`): `src/lib/automation` is
   UI-neutral, `canvasPort` is injected, `commandManifest.ts` is the single source of truth for the
   command surface, and editor-command ids are pinned because **an id change breaks saved recipes**.
2. `PLAN.md` — the IMP18 round section. At round-open the last section in the file is
   `## IMP17 …` (`PLAN.md:5989`); the IMP18 record is appended by the orchestrator. If it is absent
   at your branch point, that is expected — do not add it, and do not edit `PLAN.md` at all.
3. `.codex/imp18-common.md` — the binding round contract. Nothing below may contradict it; where
   this spec looks like it does, the common contract wins and you flag it.
4. Merge order: the train is **A → B → E → D → T3(F+C) → G**. Lane **A** (`.codex/imp18-a-*`) merges
   before you and owns `agentCommandParityDecisions.ts` — rebase onto post-A `main` and **report**
   your parity deltas instead of editing it. Lane **B** merges before you (cassette literals only, no
   expected interaction). Lane **G** regenerates the same `docs/generated/*` /
   `automation-agent-kit/*` artifacts you do; the orchestrator regenerates once per merge.

## Why this lane exists — the measured dead end

Every anchor below was re-opened and re-verified on 2026-08-05 against the round-open tree.

**1. `run-editor-command` can open a dialog and can never finish one.**
`AUTOMATION_EDITOR_COMMAND_RUN_SCHEMA` (`src/lib/automation/recipe/editorCommands.ts:122-131`)
declares exactly three properties — `id`, `allowUi`, `confirmed` — under
`additionalProperties: false`. `prepareEditorCommandExecution` (`:325-352`) checks `enabled`, then
`requiresInput && allowUi !== true`, then `requiresConfirmation && confirmed !== true`, and hands
`found.source` to `executePreparedEditorCommand` (`:230-253`), whose entire invocation is
`prepared.command.run()` at **`:235` — with zero arguments**. No channel exists for what the dialog
would have collected. The result is honest but useless: `automationMutationExecutor.ts:132`
hard-codes `outcome: prepared.descriptor.requiresInput ? 'opened-ui' : …`, and
`responsesProtocol.ts:417,422` counts `opened-ui` as **zero executed steps** — a dialog command is a
guaranteed no-progress call.

**2. Color Range is the sharpest instance, and its math is already parameter-shaped.**
`editor.select.color-range` is pinned `requiresInput: true`
(`src/lib/automation/recipe/editorCommandCatalogPin.ts:364`). The menu item lives at
`src/ui/layout/MenuBar.tsx:2958-2964` with `opensDialog: true` and **no declared `commandId`** — its
id is inference-slugged through `editorCommandAutomationMeta` (`editorCommands.ts:214-228`).
Meanwhile the selection math already takes an **explicit reference colour**:
`computeColorRangeSelection` (`MenuBar.tsx:1121-1140`) calls
`selectByColor(pixels, colorRangeReference(settings.color), { antialias, criterion, threshold })`
and feathers the result; `submitColorRange` (`:1167-1177`) is the only commit path, one
`applySelection(selection, mode, 'Color range select')`. IMP16-C generalized `selectByColor`
(`src/tools/select/fuzzy.ts:314-336`) to accept a colour instead of a pixel index for exactly this
caller. The dialog collects six scalars — `antialias`, `color`, `criterion`, `feather`, `mode`,
`threshold` (`src/lib/colorRange.ts:10-17`), each with a clamp or a closed option list at
`colorRange.ts:19-61`. Nothing here needs a human hand; only a parameter channel is missing.

**3. IMP17-F's saved selections are agent-invisible.**
`src/state/slices/selectionSlices.ts:48-58` exposes `saveActiveSelection(name?)`,
`loadSavedSelection(id, { invert?, mode? })`, `deleteSavedSelection(id)`, and
`savedSelectionsForDocument(documentId?)`, each returning a closed string result union (`:37-40`),
over `src/model/SavedSelection.ts:33-50` — bounds-cropped 8-bit `raw8`/`rle8` coverage, capped at 8
per document / 32 MiB per entry / 64 MiB per document (`:56-63`). No agent surface reaches any of it.

**4. The agent's selection vocabulary is seven operations wide.**
`AGENT_SELECTION_OPERATIONS_V1` (`src/lib/automation/agent/agentSelection.ts:2-4`) is exactly
`['select-all','clear','invert','feather','grow','shrink','border']`. Everything downstream derives
from that one array: the provider tool schema's `operation` enum
(`agentProviderTurn.ts:312-320`), the capability catalog's display labels
(`agentCapabilityCatalog.ts:85`), the goal-proof verb table (`agentExecutionPolicy.ts:1129-1131`),
and the executor's budget switches (`agentSelectionExecution.ts:59-67, 81-90`).

## Goal

Close the dead end and widen the selection vocabulary, **or as close as the code honestly allows —
report exactly what you reached and what you did not**:

- an optional, closed, scalar-only `parameters` descriptor on editor commands, with
  `run-editor-command` able to **complete** a declared command without opening UI;
- `editor.select.color-range` as the first participant, id declared explicitly;
- typed `manage_selection` additions covering Color Range and IMP17-F's saved selections, with a
  grammar that is fail-closed and leaks nothing about the document;
- catalog / operation-class / manifest coherence, and a parity-decision delta list for Lane A.

If any one of these cannot be built without breaking a boundary in §Constraints, **stop that item
and report it**. A half-landed authority widening is worse than a gap.

## Constraints (numbered — each is a thing you could break without noticing)

1. **Commands without a declared `parameters` schema behave byte-for-byte as they do today.** No
   parameters declared ⇒ `run()` is still called with zero arguments, `requiresInput` still forces
   `allowUi`, and the outcome is still `'opened-ui'`. This lane widens nothing by default; only the
   ids you explicitly opt in change behaviour.
2. **`editor.select.color-range` must keep its id.** `slug('Color Range…')` is `color-range`
   (`editorCommands.ts:133-138` strips non-alphanumerics then trailing dashes), so declaring
   `commandId: 'editor.select.color-range'` on the menu item is **byte-identical** to today's
   inferred id and the pin row at `editorCommandCatalogPin.ts:364` must not move. Do not hand-edit
   pin rows; if `MenuBar.commandCatalogPin.test.tsx` would fail, you changed something you did not
   intend.
3. **Respect IMP17-B's MenuBar memoization contract.** `src/ui/layout/MenuBar.memoDeps.test.ts`
   re-derives, from the source text, every component-scope binding the `menus` memo body can capture
   and requires each to appear in the dependency array (`MenuBar.tsx:3180-3220`). Adding a literal
   `commandId` string captures no new binding. If you introduce any new callback or state that the
   memo body reads, it **must** be added to that array — and the memo must stay reference-stable.
4. **`confirmed` and `allowUi` remain human-only.** `hasProviderAuthority`
   (`agentExecutionPolicy.ts:216-223`) rejects any argument key normalizing to `confirmed`,
   `allowui`, `authority`, `credential`, `token`, … A `parameters` object must never carry, imply,
   or substitute for either. Parameters answer *what*, never *may I*.
5. **The provider path for editor commands stays a `capability_gap`.** `classifyAgentExecutionCall`
   falls through to `result('capability-gap', 'capability_gap', call)` at
   `agentExecutionPolicy.ts:1423`, and `agentExecutionPolicy.test.ts:943,947` pins that. Parameters
   widen the **local automation surface** (window API, DOM-event transport, visible Agent Command
   inbox) — not the Agent Run provider loop. Do not "fix" that test.
6. **No new outbound content — and one chain makes that easy to violate by accident.** Adding an
   entry to `AGENT_SELECTION_OPERATIONS_V1` automatically widens two provider-visible strings: the
   `operation` enum in `AGENT_MANAGE_SELECTION_SCHEMA` (`agentProviderTurn.ts:312-320`) and the
   labels in `AGENT_SELECTION_LABELS_V1` (`agentCapabilityCatalog.ts:85`) that
   `agentProviderCapabilitySummaryV1` renders. Widening a **closed enum that already ships** with a
   vocabulary term is acceptable; placing any **document-derived value** in an outbound payload is
   not. Without exception: no sampled pixel colour, no saved-selection name, no saved-selection id,
   no bounds, no count derived from the user's stored selections may travel provider-ward. The
   reference colour is *model-authored input*; it flows inbound only.
7. **Three shipped safety sentences become false the moment `manage_selection` accepts a colour** —
   `agentProviderTurn.ts:93`, `:101`, and the tool description at `:439`, which all promise it
   "never accepts … colors". Rewrite them **honest and narrower**, not vaguer: a model-supplied
   reference colour applied to the whole document is still non-spatial, and no coordinate, region,
   mask, or pixel is read back to the provider. Say exactly that; `imp18-common.md`'s copy
   conventions bind the new strings.
8. **Four exhaustive switches will refuse to compile until you decide** — `allocationMultiplier`
   (`agentSelectionExecution.ts:59-67`), `estimatedSampleOperations` (`:81-90`), the verb table in
   `goalExplicitlyAllowsSelection` (`agentExecutionPolicy.ts:1129-1131`), and `radiusOperations` /
   `parseAgentManageSelectionV1` (`agentSelection.ts:19,42-62`). That is the design working: every
   new operation needs a memory budget, a work budget, and an explicit goal-proof clause. Do not
   widen a budget to make an op fit — pick a cap you can defend and fail closed with `over-budget`.
9. **`containsRegionalTerm` (`agentExecutionPolicy.ts:1176-1190`) tests keys as well as values**
   against `/mask|region|canvas|spatial|content-aware|redact|remove/i` and routes any hit to
   `local-region-review-required`. Name your new fields so this stays true where it should
   (`reference`, `threshold`, `slot`) and do not weaken the matcher to accommodate a name you chose.
10. **The pure/impure split holds, and there is no pixel path today.**
    `agentSelectionExecution.ts` imports only the model and the store; no module under
    `src/lib/automation/agent/**` reads composite pixels. `sampleMergedPixels` exists only on
    `CanvasActionsContext` (`src/ui/canvas/CanvasActionsContext.tsx:268`, implemented at
    `CanvasView.tsx:5935-5940`), **not** on the injected `AutomationCanvasActions`
    (`canvasPort.ts:215-243`). A composite read must arrive through an injected port and fail closed
    when the renderer is absent — the `raster-transform-canvas-unavailable` precedent in
    `agentLocalToolExecution.ts`.
11. **Receipts stay redacted.** `AgentSelectionExecutionReceiptV1`
    (`agentSelectionExecution.ts:20-27`) carries operation + revisions + two booleans, and
    `agentSelectionExecution.test.ts:27` asserts the serialized outcome matches no `name`, `x`, `y`,
    `mask`, or `documentId`. New operations obey the same shape: no colour, no slot, no bounds.
12. **Fail closed, from a closed set.** Every new refusal is a coded member of an exported union —
    `params-not-declared`, `params-invalid`, `params-out-of-bounds`, plus whatever the selection ops
    need. No free-text `Error`, no repair, and **no clamping an out-of-range caller value into
    range**: clamping is the dialog's job, and at an automation boundary it is a silent lie.
13. **No new npm dependencies of any kind**, production or dev. No new outbound network call. No
    change to allowlist durability or any fail-closed test.

## Suggested design — deviate with justification

Everything in this section is **suggested**. You have read the code; this spec has read some of it.
Where you deviate, record it in **this file** as a dated blockquote
(`> **DEVIATION (implementation, 2026-08-05): …**`) naming what was assumed, what is actually true
with `file:line`, and what you built instead.

**(a) A closed parameter descriptor on `EditorCommandSource`.** Mirror the shape
`AGENT_EFFECT_OPS_V1` already derives from the op registry (`agentEffect.ts:23-31, 57-73`): admit
only scalar kinds — bounded `number` (explicit `min`/`max`), `enum` over a frozen string list,
`boolean`, and hex `color` (`/^#[0-9a-f]{6}$/`). **No arrays, no free text, no seeds, no paths, no
identifiers.** Suggested placement: an optional `parameters?: readonly EditorCommandParamSpec[]` on
`EditorCommandAutomationMeta`/`EditorCommandSource`, plus a pure
`parseEditorCommandParameters(specs, source)` next to it in `editorCommands.ts`, written with the
same accessor-safe discipline as `agentEffect.ts:40-52` (own enumerable data properties only —
never a getter, never inherited input). Surface the specs on `AutomationEditorCommand` so
`list-editor-commands` and `preview-editor-command` describe what a caller may send; that is how a
caller discovers the schema without guessing.

**(b) `run-editor-command` completes rather than opens.** Extend
`AUTOMATION_EDITOR_COMMAND_RUN_SCHEMA` with a `parameters` object and thread a validated record
through `prepareEditorCommandExecution` into the invocation — suggested shape: `run(context?)` with
a frozen record, so every existing zero-arg registration keeps working unchanged (constraint 1). The
ladder stays ordered: `enabled` → (`requiresInput` **and no valid declared parameters supplied**) ⇒
`allowUi` → `requiresConfirmation` ⇒ `confirmed`. Parameters satisfy the *input* gate only.
`automationMutationExecutor.ts:132` then reports `'completed'` instead of `'opened-ui'` for a
parameter-completed run, which makes `ranStepCount` 1 at `responsesProtocol.ts:422` — intended, and
worth a test.

**(c) Color Range as the first participant.** Declare `commandId: 'editor.select.color-range'` on the
menu item (`MenuBar.tsx:2958-2964`) plus a `parameters` schema drawn from what the dialog actually
exposes — `color` (hex), `threshold` (0…255), `feather` (0…256), `criterion` (the eight values at
`colorRange.ts:19-28`), `mode` (the four at `:30-35`), `antialias` (boolean); confirm each bound
against `clampColorRangeThreshold`/`clampColorRangeFeather` (`:55-61`) before pinning it. The natural
implementation is a headless sibling of `submitColorRange` computing through the same
`computeColorRangeSelection` and committing through the same `applySelection`, so the dialog and the
parameterized run cannot drift. Leave the live-preview effect (`:1144-1157`) and the pixel-cache
reset (`:1159-1161`) alone — the parameterized path must not leave `colorRangePixelsRef` populated
across documents.

**(d) The `manage_selection` additions, and the part to be careful about.** Add `'color-range'`
taking an explicit reference RGBA plus the numeric knobs, parsed by `parseAgentManageSelectionV1`
and budgeted in both switches (constraint 8): a whole-document `selectByColor` allocates one Float32
mask plus the feather pass, so it lands near `feather`'s multiplier at roughly one sample per pixel
plus the feather kernel. It needs a composite read, hence the injected port of constraint 10 and a
coded `canvas-unavailable`-class refusal when there is none.

For saved selections the grammar is the risk. **Suggested: ordinal slot addressing, never names or
ids.** `saved-selection-save` takes no name (the slice mints one via `nextSavedSelectionName`);
`saved-selection-load` takes `slot: integer 1…8` (`MAX_SAVED_SELECTIONS_PER_DOCUMENT = 8`,
`SavedSelection.ts:56`) indexing `savedSelectionsForDocument`, plus the existing `invert`/`mode`
options, and refuses `saved-selection-empty-slot` when nothing is parked there. This keeps every
user-authored string on the device (constraint 6). The name-keyed alternative asks the provider to
know a name it cannot know; the "bounded list surface via `get_status`" alternative would send
user-authored names outbound and is therefore **rejected**. If a count proves necessary for the model
to aim, `AutomationEditorStatus` carries the precedent (`guides: { count … }`, `status.ts:90-94`) —
but verify it does **not** widen the provider-visible observation built in `agentObservation.ts`, and
if it does, drop the count and keep the slot refusal. **Suggested: leave `deleteSavedSelection` out
entirely** — destructive, invisible to the provider, and costless to omit.

**(e) Catalog and operation class.** Prefer extending the existing `selection-algebra` row
(`agentCapabilityCatalog.ts:117`): its `operations` list derives from
`AGENT_SELECTION_OPERATIONS_V1`, so new ops appear for free, and its description — which currently
promises the model "does not ask a provider to draw a target" — needs one honest edit. Mint a **new**
row only if the boundary genuinely differs, and then add the matching id to
`AGENT_OPERATION_CLASS_IDS_V1` (`agentOperationAllowlist.ts:21-43`) in the same commit; a test holds
that list byte-equal to the catalog ids. **Do not** add any class to
`ADR_0010_NON_DESTRUCTIVE_CLASSES` (`:60-63`) — ADR-governed, not code-governed.

**(f) Regeneration.** `AUTOMATION_EDITOR_COMMAND_RUN_SCHEMA` reaches `docs/generated/*` and
`automation-agent-kit/*` through `recipes.ts:1417` and `:2566`, so a schema change **does** require
`npm run automation:manifest && npm run automation:agent-kit`. Update the human-facing prose that
lives beside it in `recipes.ts` (the playbook and `llmPrompt` lines describing `allowUi`) so the
generated kit stops telling callers a dialog always needs a human. If the regen scripts cannot run
in your worktree — `vite-node` writing into the junction-shared `node_modules` is forbidden by
`imp18-common.md` — **stop, leave the generated artifacts untouched, and say so in your report**;
the orchestrator regenerates once per merge. Never hand-edit a generated file.

## File ownership

**OWNED SURFACE (you may edit):**

- `src/lib/automation/recipe/editorCommands.ts` — the parameter descriptor, parser, and run schema.
- `src/lib/automation/recipe/commands.ts` — `editorCommandRunRequestFromUnknown` (`:258-280`).
- `src/lib/automation/recipe/recipes.ts` — the tool/visible-command schema references and the
  adjacent playbook / `llmPrompt` prose.
- `src/lib/automation/agent/agentSelection.ts`, `agentSelectionExecution.ts`.
- `src/lib/automation/agent/agentCapabilityCatalog.ts`; `agentOperationAllowlist.ts` (class-id list
  only, and only alongside a new catalog row); `agentExecutionPolicy.ts` (the `manage_selection`
  branch and its goal-proof verbs only); `agentProviderTurn.ts` (that schema and the three safety
  sentences only); `agentLocalToolExecution.ts` (that dispatch only); `canvasPort.ts` (an additive
  optional port method, if constraint 10 forces one).
- `src/ui/layout/MenuBar.tsx` — **the Select-menu region and the Color Range callbacks only**
  (`:1095-1177`, `:2952-2969`). Additive; no restructuring.
- `src/ui/automation/automationMutationExecutor.ts` — the `runEditorCommandInSession` outcome only.
- `src/ui/canvas/CanvasView.tsx` / `CanvasActionsContext.tsx` — minimally, and only for a port.
- New `*.test.ts` files beside the modules you touch; one appended subsection in `docs/AUTOMATION.md`.

**Belongs to siblings — do not touch:** `agentCommandParityDecisions.ts` and
`scripts/check-agent-parity.ts` (**Lane A** — report deltas, the orchestrator applies them);
`agentRunProtocol.ts`, the wire protocol (your additions ride the existing
`parseAgentManageSelectionV1` dispatch at `:491` — if you find you must edit it, stop and flag it);
`AgentRunWorkspace.tsx` (**Lanes C and D**, function-level ownership); the MCP companion and its
`scripts/` protocol subset (**Lane G**); `PLAN.md` and `CHANGELOG.md` (the orchestrator).

**Predicted-conflict files you touch:** `docs/generated/*` and `automation-agent-kit/*` (shared with
Lane G — orchestrator regenerates once per merge, so keep your source change self-contained), and
`docs/AUTOMATION.md` (append **one** new subsection at the end of the section your feature extends;
never rewrite neighbouring prose).

## Acceptance — this round's posture

**Verification is waived. Run exactly:**

```
npm run typecheck
npm run automation:manifest && npm run automation:agent-kit   # only if the command surface changed
```

**Do not** run vitest, Playwright, `npm run build`, `npm run dev`, or `npm install`. Do not start a
server. Do not connect to any database.

**Tests to WRITE (they ship unrun; your report labels them as such):**

- `src/lib/automation/recipe/editorCommands.parameters.test.ts` — a command with no declared schema
  is unchanged (zero-arg `run`, `opened-ui`, `allowUi` still required); a declared command accepts
  valid params and completes without `allowUi`; each closed refusal fires; out-of-range is refused,
  never clamped; `confirmed` is still required for a `destructive`/`external` command even with
  valid params; a getter-bearing or prototype-polluted params object is refused.
- `src/lib/automation/agent/agentSelection.colorRange.test.ts` — the parser accepts the exact
  reference + knob grammar and refuses a missing reference, an out-of-range threshold, an extra key,
  and an array; `AGENT_SELECTION_OPERATIONS_V1` stays frozen.
- `src/lib/automation/agent/agentSelection.savedSelections.test.ts` — slot bounds 1…8, empty-slot
  refusal, and no name or id anywhere in the parsed value or the receipt.
- `src/lib/automation/agent/agentSelectionExecution.colorRange.test.ts` — the receipt keeps its five
  redacted fields; `canvas-unavailable` with no port injected; `over-budget` at the cap.
- Goal-proof coverage in the style of `agentExecutionPolicy.test.ts:92-101`: a matching goal admits
  the new operation, a near-miss returns `selection_goal_unproven`.
- If you added a catalog row: assert `AGENT_OPERATION_CLASS_IDS_V1` still equals the catalog ids.

Existing pinned tests that must remain untouched and unweakened:
`MenuBar.commandCatalogPin.test.tsx`, `MenuBar.memoDeps.test.ts`,
`agentOperationAllowlist.test.ts`, `agentSelectionExecution.test.ts:27`,
`agentExecutionPolicy.test.ts:943,947`.

## Report (your last message)

Per `imp18-common.md`'s final report format: (1) status per work item — shipped / deviated /
dropped, with why; (2) DEVIATIONS summary, each also recorded as a dated blockquote in this file;
(3) **parity-decision deltas** — the exact list of `id → tier + rationale` entries Lane A's
`agentCommandParityDecisions.ts` should carry as a result of this lane (at minimum
`editor.select.color-range`), stated as one line each so the orchestrator can paste them;
(4) proposed CHANGELOG `[Unreleased]` entry text; (5) files touched; (6) `typecheck` result.

Plus these lane-specific numbers:

- how many editor commands declare a `parameters` schema when you are done (expected: **1**), and
  how many remain `requiresInput` without one;
- the final length of `AGENT_SELECTION_OPERATIONS_V1` (was **7**);
- the exact closed refusal codes you added, listed;
- whether `automation:manifest` / `automation:agent-kit` actually ran, or were deferred to the
  orchestrator and why;
- whether any provider-visible string changed, quoted before-and-after — this is the sentence the
  owner will read first.

## DEVIATIONS

### Spec-author anchor re-verification (2026-08-05, before this spec was written)

- **Exact, no drift:** `editorCommands.ts` run schema `:122-131`, `executePreparedEditorCommand`
  `:230-253` (zero-arg `run()` at `:235`), `prepareEditorCommandExecution` `:325-352`;
  `editorCommandCatalogPin.ts:364`; `agentSelection.ts:2-4`; `SavedSelection.ts:33-50`.
- **MenuBar path corrected.** The brief wrote `MenuBar.tsx`; the file is `src/ui/layout/MenuBar.tsx`
  (4508 lines). Its cited regions are exact: menu item `:2958-2964`,
  `computeColorRangeSelection` `:1121-1140`, `submitColorRange` `:1167-1177`.
- **`selectionSlices.ts` is not entirely UI-free.** The brief called the slice "clean and UI-free".
  The four *actions* are (`:52-57`), but the same slice also owns `savedSelectionDialog` state and
  `openSavedSelectionDialog` (`:34, :50-51, :131-133`) — a deliberate IMP17-F deviation to keep the
  `MenuBar` footprint small. Read it as UI-free actions inside a slice that also parks dialog state;
  do not assume it imports as a pure module.
- **New finding: there is no pixel path into agent execution.** See constraint 10. A `color-range`
  agent op therefore costs a new injected port — the single largest risk in this lane. If it proves
  larger than size M allows, ship the parameterized editor-command half (which needs no port,
  because the MenuBar callback already holds the canvas actions) and report the agent-op half as
  deferred rather than half-landing it.
- **New finding: adding an operation auto-widens two provider-visible strings**
  (`agentProviderTurn.ts:312-320`, `agentCapabilityCatalog.ts:85`) and contradicts three shipped
  safety sentences (`agentProviderTurn.ts:93, :101, :439`). Constraints 6 and 7 exist for this; do
  not discover it late.
- **PLAN.md has no IMP18 section at round-open** — the last heading is `## IMP17 …` at `:5989`.
  Expected; the orchestrator appends it.

### Implementation deviations

> **DEVIATION (implementation, 2026-08-05): PLAN.md already carries the IMP18 record.**
> ASSUMED (`Read first` §2, DEVIATIONS §6): the last section at round-open is `## IMP17 …` at
> `PLAN.md:5989` and the orchestrator appends IMP18 later. ACTUALLY: PLAN.md is 6307 lines;
> `## IMP17 …` is at `PLAN.md:6042` and `## IMP18 — Agent-harness parity round …` already exists at
> `PLAN.md:6185-6307`, with Lane E's paragraph at `:6238-6247` and Lane A marked ✅ landed (merge
> `7646e9e`) at `:6199`. BUILT: read it, edited nothing. The record restates the ordinal-slot rule,
> the `delete` omission, and the params-never-satisfy-confirmation rule, and it names two owner-level
> open calls for this lane (provider-visible enum widening; saved-selection count in the status
> observation). Both are answered in the report.

> **DEVIATION (implementation, 2026-08-05): Lane A's parity gate adds a third automatic consequence
> to widening `AGENT_SELECTION_OPERATIONS_V1`.**
> ASSUMED (constraint 6): widening the array widens exactly two provider-visible strings
> (`agentProviderTurn.ts:312-320`, `agentCapabilityCatalog.ts:85`) and breaks four exhaustive
> switches. ACTUALLY: `agentCommandParityDecisions.ts:150` now registers
> `AGENT_SELECTION_OPERATIONS_V1` in `AGENT_PARITY_REGISTRY_CLOSURE_V1` under surface
> `manage-selection`, and rule R4 in `scripts/check-agent-parity.ts:117-131` requires every registry
> member to be claimed by an `AGENT_COMMAND_REACHABILITY_V1` row
> (`agentCommandParityDecisions.ts:294-300`) or excused in `AGENT_OPS_WITHOUT_MENU_COMMANDS_V1`
> (`:135-138`); `agent:parity:check` runs in CI at `.github/workflows/ci.yml:49`. Rule R3 fires in
> reverse too, so a reachability row and a tier flip must land together. BUILT: implemented the new
> op anyway, touched neither Lane A file, and made the report's delta block machine-pasteable (tier
> flip **and** reachability row, one line each). `npm run agent:parity:check` is expected RED between
> the Lane E merge and the orchestrator applying those deltas; the orchestrator's post-merge sweep
> does not include that gate.

> **DEVIATION (implementation, 2026-08-05): the parameters schema is declared in an id-keyed table in
> `editorCommands.ts`, not on the menu item.**
> ASSUMED (suggested design (c)): "declare `commandId` on the menu item plus a `parameters` schema",
> implying both live inside the owned MenuBar sub-region. ACTUALLY: `DropdownItem`
> (`src/ui/primitives/Dropdown.tsx:11-30`) has no `parameters` field, and the only place a menu item's
> automation metadata is built is the `paletteCommands` memo at `MenuBar.tsx:3244-3340` — both outside
> this lane's owned surface, and the second is separately audited by `MenuBar.memoDeps.test.ts:145-149`.
> BUILT: `EDITOR_COMMAND_PARAMETERS_V1`, a frozen id-keyed table in `editorCommands.ts` (fully owned),
> read by `editorCommandDescriptor` after the id is resolved. Zero edits to `Dropdown.tsx` and zero
> edits to the palette memo or its dependency array. This is also stronger than a definition-site
> field: it is keyed by the **pinned** id, so it survives any menu-label rename, and it is a single
> closed list an auditor reads in one place. `commandId: 'editor.select.color-range'` is still declared
> at the menu item (`MenuBar.tsx:2958-2965`), which is byte-identical to today's inferred slug.

> **DEVIATION (implementation, 2026-08-05): the parameter channel is a second argument passed ONLY to
> a parameter-completed run.**
> ASSUMED (suggested design (b)): `run(context?)` with a frozen record, "so every existing zero-arg
> registration keeps working unchanged". ACTUALLY: widening the signature is type-safe, but *calling*
> `run(context)` unconditionally is not behaviour-safe — `run` is populated from
> `run: onSelect` (`MenuBar.tsx:3277`) where `onSelect` is a concrete component callback, and a
> callback that happens to accept a first argument would silently start receiving one. BUILT:
> `executePreparedEditorCommand` calls `prepared.command.run()` with zero arguments exactly as today
> unless `prepared.parameters !== null`, which can only happen for an id in
> `EDITOR_COMMAND_PARAMETERS_V1` whose caller supplied a fully valid record. Constraint 1 is therefore
> enforced by control flow, not just by types.

> **DEVIATION (implementation, 2026-08-05): every declared parameter is REQUIRED; there are no
> defaults.**
> ASSUMED: nothing explicit; the dialog's clamps suggested optional knobs. BUILT: a declared command
> must receive every declared parameter. Supplying a default at an automation boundary is the same
> silent lie as clamping — it substitutes a value the caller did not choose. A missing key refuses with
> `params-missing`.

> **DEVIATION (implementation, 2026-08-05): the new operation is named `load-saved-selection`, not
> `saved-selection-load`.**
> ASSUMED (suggested design (d)): operation ids `saved-selection-save` / `saved-selection-load`.
> ACTUALLY: `AGENT_SELECTION_LABELS_V1` (`agentCapabilityCatalog.ts:85`) is derived by
> `titleCaseOperation`, so `saved-selection-load` renders provider-ward and in Browse Capabilities as
> "Saved Selection Load", which is not English. BUILT: `load-saved-selection` → "Load Saved Selection",
> which also matches the existing menu command `editor.select.load-selection` ("Load Selection…") and
> puts the goal-proof verb first.

> **DEVIATION (implementation, 2026-08-05): `saved-selection-save` is DROPPED, not deferred — it has
> no place in the harness's mutation model.**
> ASSUMED (suggested design (d)): add `saved-selection-save` taking no name. ACTUALLY: writing a saved
> selection changes `savedSelections` in the store (`selectionSlices.ts:183-186`) and never touches
> `document`, so it bumps no revision and creates no History entry. `receiptProvesCommit`
> (`agentLocalToolExecution.ts:128-159`) proves a commit only via
> `validateAgentExecutionReceipt({ mutation: true, revisionBefore, revisionAfter })`, so a successful
> save would be reported as a failure; and Lane D's checkpoint rewind, the run rollback path, and the
> user's own Undo can none of them reverse it. A durable, non-undoable local write is an authority
> shape this round has no rollback model for. BUILT: nothing. `load-saved-selection` — a genuine
> document mutation with a revision bump, a History entry, and working rollback — ships alone, and the
> save half is reported as refused-with-reason rather than half-landed. `deleteSavedSelection` stays
> omitted as the spec directs.

> **DEVIATION (implementation, 2026-08-05): the agent-side `color-range` operation is DEFERRED via the
> spec's own escape hatch.**
> ASSUMED (suggested design (d)): add a `color-range` operation to `manage_selection`. ACTUALLY:
> confirmed constraint 10 — `AutomationCanvasActions` (`src/lib/automation/agent/canvasPort.ts:215-243`)
> has no composite read, and `sampleMergedPixels` exists only on `CanvasActionsContext.tsx:268` /
> `CanvasView.tsx:5935-5940`. BUILT: nothing agent-side. The local parameter path needs no port
> (the MenuBar callback already holds the canvas actions), so Color Range lands in full on the
> automation surface while `manage_selection` still "never accepts a coordinate, region, color pick, or
> mask" — the three shipped safety sentences at `agentProviderTurn.ts:93, :101, :439` keep that clause
> verbatim and only their **operation enumeration** is amended.

> **DEVIATION (implementation, 2026-08-05): the saved-selection COUNT in `AutomationEditorStatus` is
> declined, not merely verified.**
> ASSUMED (suggested design (d)): add `savedSelections: { count }` if the model needs it to aim, after
> proving it does not widen `providerSummary`. ACTUALLY: it provably would not widen it —
> `providerSummary` (`agentObservation.ts:155-189`) is an explicit named pick-list, not a spread. BUILT:
> nothing, because the count is not needed. `goalExplicitlyAllowsLoadSavedSelection` requires the human's
> goal text to name the slot literally, so the model never discovers a slot; it only repeats one the
> user already wrote. Adding an unread field would widen the local status surface for no caller. This
> answers PLAN.md:6304's open owner call for Lane E.

> **DEVIATION (implementation, 2026-08-05): refusal codes cover the whole prepare-time ladder, not only
> the parameter branches.**
> ASSUMED (constraint 12): "`params-not-declared`, `params-invalid`, `params-out-of-bounds`, plus
> whatever the selection ops need". ACTUALLY: `PreparedEditorCommandExecution` carried only free-text
> `errors: string[]`, so a caller reading a new `refusals: []` next to a non-empty `errors` would be
> misled. BUILT: one exported closed union `EDITOR_COMMAND_REFUSAL_CODES_V1` covering every prepare-time
> refusal (`command-not-found`, `command-disabled`, `input-required`, `confirmation-required`, plus six
> parameter codes). `errors` stays byte-identical so `automationMutationExecutor.ts:129`'s
> `errors.join('\n')` and every existing message assertion are unchanged.

> **DEVIATION (implementation, 2026-08-05): path corrections.**
> `canvasPort.ts` is `src/lib/automation/agent/canvasPort.ts` (not `src/lib/automation/canvasPort.ts`);
> `responsesProtocol.ts` is `src/lib/automation/provider/responsesProtocol.ts`. Cited ranges are exact.
> Also: `agentExecutionPolicy.test.ts:947` is a *different* test from `:943` — `:943` pins
> `gimpshop.run_editor_command` → `capability_gap` (the fall-through at `agentExecutionPolicy.ts:1423`,
> reached because `run_editor_command` is not in `AGENT_TOOL_NAMES` at all), while `:947` pins
> `{ allowUi: true, … }` → `provider_authority_forbidden` via `hasProviderAuthority`
> (`:216-223`). Note that `hasProviderAuthority` does NOT match a key named `parameters`; what keeps a
> provider-sent `parameters` harmless is the fall-through, not the authority matcher. Neither test was
> touched.

### Review-round fixes (adversarial review of the lane diff)

> **REVIEW FIX (2026-08-06, finding 1 — MAJOR): the option proof for `load-saved-selection` is now
> scoped to the load clause.**
> WAS: `agentExecutionPolicy.ts:1142-1144` proved `invert` with `/\binvert(?:ed)?\b/` and a non-replace
> `mode` with `/\b<mode>\b/` — a bare word match **anywhere** in the goal. "Load saved selection 2, then
> add a drop shadow to the active layer." therefore granted `mode: "add"`, and `combineSelections`
> unioned the parked coverage with whatever was live, silently widening every later edit in the run.
> NOW: a new `SELECTION_CLAUSE_WINDOW` bounds the span an option word may occupy — it stops at clause
> punctuation (`, ; : . ! ? … – —`) and at a sequencing conjunction (`then`, `next`, `after`,
> `afterwards`, `also`) — and the option word must itself be followed by wording that names the
> selection (`it`, `that selection`, `to/from/with/into … selection`) or by `mode`. This is the standard
> the radius operations already held themselves to one screen below: a value must be syntactically
> attached to its own key. PROVED BY `agentExecutionPolicy.savedSelection.test.ts` →
> "refuses an option word that belongs to a different clause of the goal" (8 goals, including the
> reviewer's verbatim scenario in comma, `then`, and `and` forms) and "still admits an option the goal
> attaches to the loaded selection" (7 goals). Both fail on the pre-fix code.

> **REVIEW FIX (2026-08-06, finding 2 — MAJOR): the slot ordinal is now shown where the user picks a
> stored selection.**
> WAS: nothing in the product ever displayed an ordinal, so "Load saved selection 2" was a number the
> person had to guess and the goal proof then treated as authoritative.
> NOW: `SavedSelectionDialog` labels every entry `Slot N · <name> — <summary>`, repeats the slot in the
> stored-selection readout, and — in Load mode — states that the number is what automation and Agent Run
> goals address and that deleting an earlier entry renumbers the ones after it. The number is derived
> from the same array (`savedSelectionsForDocument`) that the executor indexes, so it is always current.
> **This is an edit OUTSIDE the lane's owned surface** (`src/ui/dialogs/SavedSelectionDialog.tsx`,
> which the review filed the finding against); it is additive, ~10 lines, and touches no store action.
> PROVED BY `src/ui/dialogs/SavedSelectionDialog.slots.test.tsx` (3 cases; all three fail on the pre-fix
> dialog). **RESIDUAL KNOWN LIMITATION, now documented in `docs/AUTOMATION.md`:** slots are positional,
> so an ordinal remembered across sessions can still be stale, and `saved-selection-empty-slot` cannot
> catch that case — it fires only for an *unoccupied* slot, which is the safe one. Making slots stable
> would mean stable ids the model addresses by, which the round contract forbids (user-authored text /
> document-derived identifiers travelling provider-ward).

> **REVIEW FIX (2026-08-06, finding 3 — MINOR): run-time refusals are coded too.**
> WAS: the three run-time no-op paths in `runColorRangeWithParameters` returned `{ status: 'no-op',
> reason }`, which `executePreparedEditorCommand` turned into a bare `throw new Error(reason)` —
> indistinguishable from an internal crash, contradicting the sentence this lane added to
> `docs/AUTOMATION.md`. NOW: `EDITOR_COMMAND_REFUSAL_CODES_V1` gains `run-document-missing`,
> `run-canvas-unavailable`, `run-empty-result`, and `run-no-op`; a participant names its code next to
> its reason; `executePreparedEditorCommand` throws `EditorCommandRefusalError` (still an `Error`, so
> every existing `catch` and message surface is unchanged) carrying that code, and an unrecognized
> self-reported code collapses to `run-no-op` rather than being repaired into the nearest match. The
> prepare-time throw now carries `refusals[0]` for the same reason. PROVED BY
> `editorCommands.parameters.test.ts` → the four cases under "run-time refusals carry a code from the
> closed union".

> **REVIEW FIX (2026-08-06, finding 4 — MINOR): the Color Range enums are derived, not hand-copied.**
> `EDITOR_COMMAND_PARAMETERS_V1` now reads `COLOR_RANGE_CRITERION_OPTIONS` / `COLOR_RANGE_MODE_OPTIONS`
> from `src/lib/colorRange.ts` (a pure module — it imports only model types), so the automation enum and
> the dialog cannot drift in either direction. Values and order are byte-identical, so no generated
> artifact moved. GUARDED BY `editorCommands.parameters.test.ts` → "derives the Color Range enums from
> the dialog option lists". Honest note: this test cannot fail on the pre-fix code, because the copied
> literals happened to be correct; it is a drift guard, not a bug reproduction.

> **REVIEW FIX (2026-08-06, finding 5 — MINOR): the operator-note guidance line no longer contradicts
> the new capability.** `recipes.ts` (`automationLlmPrompt`) previously told the model to hand masking
> and visual judgement to a human via `operator-note` while the same lane made a colour-keyed selection
> directly executable. Rewritten narrower, not vaguer: operator-note is for what still needs a person
> (file choice, logo replacement, visual judgement about the image, masking decided by eye), and
> explicitly not for a command whose preview publishes a parameters schema. Regenerated with
> `automation:manifest` + `automation:agent-kit`; `promptBytes` 3151 → 3314.

> **TEST FIX (2026-08-06): `agentSelectionExecution.savedSelections.test.ts` was wrong, not the code.**
> The empty-slot case failed (35/36) because the store's `savedSelections` record is keyed by document
> id and survives `setDocument(null)`, and every case in the file reuses one id — so by the third case
> three entries were parked and slot 2 was *genuinely occupied*. `committed` was the correct behaviour;
> the assertion's precondition had been destroyed by the earlier cases. FIXED THE TEST: `beforeEach` now
> resets `savedSelections` to `{}`, and `parkOneSelection` asserts the parking lot holds exactly one
> entry so the leak cannot silently return. No assertion was weakened — the `saved-selection-empty-slot`
> expectation is byte-identical and now actually runs against an empty slot. Confirmed by running the
> case in isolation (`-t "refuses an empty slot"`), where it passed on the unmodified code.
