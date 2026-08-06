# IMP19 — common contract for every lane agent (read this + AGENTS.md before your lane spec)

Round context: IMP19 is the **engine/product round** after IMP18's agent-harness parity round:
A — incremental compositing (flagship, ADR 0016), B — color-managed 16-bit TIFF (ADR 0017),
C — human-path byte admission, D — quick mask, E — structure/hygiene (E1 parallel + E2 serial
tail), F — boot-set tuning, G — cassette evidence tier. Work orders: `.codex/imp19-{a..g}-*.md`.
Every spec was falsified against the live tree at authoring time (2026-08-06, HEAD `2df78bf`
era), and several premises were redesigned around the truth — **your first task is nonetheless
re-verification against your branch point** (spec-then-falsify, `docs/agents/spec-authoring.md`):
open every cited file, confirm the finding still holds, record drift in your spec file's
DEVIATIONS section before writing code. IMP16/17/18 all landed with suite verification waived;
the owner's first full-suite run has still not happened — treat every "tests green" memory as
unverified.

## Binding rules for this round

- **Verification posture (changed from IMP18):** you MAY run scoped vitest on the test files
  your own lane adds or directly guards (single-file `npx vitest run <file>` invocations only).
  You MUST run `npm run typecheck` clean before your final commit. You MUST NOT run the full
  vitest suite, Playwright, `npm run build`, or any dev server. The orchestrator runs full
  vitest + build at the three train checkpoints (below); the owner runs everything else after
  close.
- **Never weaken a fail-closed test or invariant** (provider-unavailable, consent, budget,
  witness, quarantine, pinned-list, persistence-prohibition, parity, memo-deps). If one blocks
  you, stop that item and flag it in your report.
- Do NOT edit `PLAN.md` or `CHANGELOG.md` (the orchestrator applies both at merge). Do NOT edit
  `src/lib/automation/agent/agentCommandParityDecisions.ts` (parity deltas are REPORTED — see
  below). Do NOT edit files outside the OWNED SURFACE list in your lane spec; if an edit outside
  it is truly unavoidable, make the minimal change and flag it prominently in your report.
- Do NOT push. Commit on your branch in coherent chunks with conventional messages
  (`feat(...)`/`fix(...)`/`perf(...)`/`docs(...)`), ending with your model's standard
  `Co-Authored-By: … <noreply@anthropic.com>` trailer. Never commit changes to PLAN.md,
  CHANGELOG.md, or the parity-decisions module (you should not have edited them at all).
- **No new npm dependencies of any kind** — production or dev. No new outbound content in any
  provider request or network call. Zero authority creep (ADR 0004–0010, 0013–0015 envelopes
  bind unchanged).
- Copy conventions (AGENTS.md) bind every new user-facing string: Unicode `…`, Title Case
  menus/dialogs, sentence-case tooltips (no trailing period), curly quotes, toasts end with a
  period, bare `rounded` never `rounded-md`, product name "GIMPshop Web".
- Regenerate, never hand-edit, `docs/generated/*` and `automation-agent-kit/*`
  (`npm run automation:manifest && npm run automation:agent-kit`) if your lane touches the
  command surface (this round: only Lane D is expected to, and its editor command is
  MenuBar-derived — Lane D's spec directs it to PROVE non-contact via `npm run
  automation:check` and regenerate only if that flags).

## Worktree posture (macOS this round)

One agent per git worktree under `~/.gimpshop-worktrees/imp19-<lane>`, branched from the
round-open commit on `main` (Lane C branches from Lane A's tip — see tracks). `node_modules`
is **symlink-shared read-only** from the main checkout. That is safe ONLY because dev servers
are banned this round (AGENTS.md's worktree rule: concurrent vite servers sharing
`node_modules/.vite/deps` kill each other — no servers, no hazard). Never run `npm install`,
never run anything that writes into `node_modules`. Scoped vitest and `tsc` are read-only
consumers and are fine.

## Round-shared contract 1: parity deltas (orchestrator applies; gate proves)

`src/lib/automation/agent/agentCommandParityDecisions.ts` (IMP18-A, 407 decisions) is
orchestrator-owned. **No lane edits it.** If your lane adds a pinned editor command or changes
a command's reachability, your final report lists the exact rows to add/flip
(`id → tier + rationale`, plus an `AGENT_COMMAND_REACHABILITY_V1` row if and only if the
command is reachable from the 16-tool Agent Run surface). The orchestrator applies the delta
**in the same merge commit** as your lane, so `npm run agent:parity:check` is green at every
train stop — this deliberately supersedes the IMP18 red-window precedent (a known-red gate
between merges hides real breakage; we do not repeat it).

Known delta this round (Lane D): `"editor.select.toggle-quick-mask"` → tier `reviewed-local`
("A human canvas paint-routing mode; the harness performs no paint gestures, so the toggle only
changes what a person's brush does."), no reachability row. No other lane reports parity deltas.

**Catalog pin:** `src/lib/automation/recipe/editorCommandCatalogPin.ts` is regeneration-only
(`UPDATE_EDITOR_COMMAND_PIN=1 npx vitest run src/ui/layout/MenuBar.commandCatalogPin.test.tsx`,
per the pin header at `editorCommandCatalogPin.ts:36`). Lane D runs that once in-lane
(407 → 408 rows). No hand edits by anyone. If another lane's deviation adds a command, the
orchestrator regenerates ONCE at that lane's merge instead of hand-merging pin hunks.

## Round-shared contract 2: ADR number registry

`docs/adr/` holds 0001–0015 on the live tree (verified 2026-08-06). Assignments this round —
no collisions, nobody renumbers:

| ADR | Lane | Title | Note |
|-----|------|-------|------|
| 0016 | A | `0016-incremental-compositing.md` | authored FIRST, before lane code |
| 0017 | B | `0017-color-managed-output.md` | authored FIRST, before lane code |

0018+ is unassigned. If a deviation forces a new ADR mid-round, request the number from the
orchestrator in your report; do not self-assign. Both ADRs follow the ADR 0012 house structure
(Status/Context/Decision/Consequences/Compatibility/Rollback/Evidence/Evidence Limitations).

## Round-shared contract 3: shared-file ownership map + graft rules

General graft rules, binding for every file below: anchor edits by **function/JSX-block name,
never by line number** (earlier merges shift lines); keep every addition block-local and
additive (no reformatting, no import re-sorting); new imports append contiguously at the end of
the existing import group as ONE hunk (IMP17's only textual conflict was an import block —
`useCanvasInteraction.ts`); docs edits are append-shaped (one self-contained subsection inside
the section your feature extends, never rewrite neighbouring prose).

### MenuBar rule (three-way: F, then B, then D — memoDeps discipline)

`src/ui/layout/MenuBar.tsx` is touched by F (twelve dialog static imports `:115–126` → lazy
consts from the new `src/ui/dialogs/menuBarDialogs.ts` barrel + one mount flag + gated Suspense
region + idle-prefetch effect), B (`submitExport` body + the ExportDialog prop block ONLY), and
D (one Select-menu item + its keymap/commandId wiring). Merge order F → B → D. The discipline
that keeps this mergeable, enforced mechanically by `MenuBar.memoDeps.test.ts` (a source-level
completeness audit: every component-scope binding the memoized `menusWithDisabledReasons` /
`paletteCommands` bodies capture MUST appear in the dependency array — it is NOT a frozen
list, so an un-declared capture fails loudly):

- **Click-time behavior reads `useEditorStore.getState()` inside the handler — never a new
  component-scope subscription.** This is the IMP17 F-graft precedent and it is why the dep
  array does not grow for behavioral changes. B and F add ZERO captured bindings and ZERO dep
  entries; `MenuBar.memoDeps.test.ts` must pass for them with no expectation drift.
- **Render-time state (checkmark/disabled) is the one sanctioned capture class**, following the
  file's existing checkable items (`checked: activeLayer.adjustmentScope === …` `:2717`,
  `checked: experienceMode === …` `:3167`). Round budget: exactly ONE new captured binding —
  Lane D's `quickMaskActive` for its item's `checked`/`disabled` — with its single sorted-position
  line in the dependency array. That one-line dep addition is D's graft; nobody else touches the
  array, and the memoDeps test file itself is edited by no one.
- F never touches the `menus` memo literal or its dep array (its own constraint 6). If D's
  deviation adds a NEW dialog file, it lands statically in D's lane and the orchestrator folds
  it into F's barrel at merge — D does not edit the barrel.

### editorStore rule (C + D additive; E1 banned; E2 owns the restructure)

`src/state/editorStore.ts` (6,039 lines): D wires `quickMaskSlice` (slice module under
`src/state/slices/`, composition at the `Object.assign` tail `:5981`, interface entry,
`quickMaskActive: false` in the two `setDocument` reset literals); C adds four guarded actions
(`resizeCanvas`/`addLayer`/`duplicateActiveLayer`/`addLayerMask`) + the
`documentByteAdmissionWarning` field/dismiss action on the `HistoryMemoryWarning` pattern.
Merge order D → C; both keep edits additive-and-minimal, no reformatting. **E1 does not touch
this file at all.** E2 — the leaf-slice extraction (clusters 1–5, optionally 6, per Lane E's
spec §E2) — is a SERIAL TAIL the orchestrator executes on the integrated post-train tree as a
single writer, re-auditing C's and D's additions before extracting. No lane pre-empts E2.

### CanvasView rule (B + C + D regions; A conditional)

`src/ui/canvas/CanvasView.tsx`: B owns `scopedExportPixels16` (beside the existing scoped-export
helpers) + one branch inside `runCompositeExport` + one actions member; C owns the admission
hoists at the top of `scaleImage`/`contentAwareScale` + the warning-toast effect beside the
`HistoryMemoryWarning` render; D owns the quick-mask overlay effect region + tint ref + overlay
dep array + a data-testid on the overlay canvas. Regions are disjoint by construction — stay
inside yours. Lane A declares NO CanvasView edits (its perf bridge `getPerfStats()` is already
typed through); if A's DEVIATIONS pull it into this file, the edit must be additive near the
compositor-bridge/rAF region and flagged prominently for the merge.

### Engine core rule (A owns; B appends; readback invariant)

`src/engine/Compositor.ts` (capital C): A owns `compositeVariant`/`invalidate`/the two
region-carrying drawable methods/the scissored replay. B appends exactly two methods beside
`readCompositePixelsSrgb` (`readCompositePixelsSrgb16`, `deepColorReadbackSupported`) and one
type + one method in `src/engine/CompositorReadback.ts` (`ReadbackPixels16`,
`readTextureSrgb16`). B merges BEFORE A; A's diff must graft cleanly over B's appended methods
(disjoint regions — additive only, no reformatting of each other's blocks). **Cross-lane
invariant (binding on A):** every readback/export consumer — including B's 16-bit path — must
observe a fully-valid whole-frame composite; A's incremental admission treats readback/export
as full-composite consumers (bail-to-full), and no scissored write may persist into
`OpExecutor.layerCache`. A allocates zero new persistent GPU memory; any deviation from that is
flagged to C (byte accounting) at merge.

### Full ownership table

| File | Owner(s) | Graft rule |
|------|----------|-----------|
| `src/engine/Compositor.ts` | A core; B two appended methods | Engine core rule above; C stays out (its admission lives at lib/UI seams) |
| `src/engine/CompositorReadback.ts` | A; B one type + one method | Same |
| `src/engine/blend*.ts`, `blend.parity.test.ts` | frozen | Zero-edit files (Lane A constraint 1) |
| `src/lib/perfStats.ts` | A | Additive fields only (`fullComposites`/`incrementalComposites`) |
| `src/ui/canvas/PerfHud.tsx` | A | One additive counters line; D stays out |
| `src/ui/canvas/CanvasView.tsx` | B + C + D regions (A conditional) | CanvasView rule above |
| `src/ui/canvas/hooks/useCanvasInteraction.ts` | D | Paint-dispatch branch + stroke session + refusals; imports one contiguous hunk; A flags any deviation here |
| `src/ui/canvas/hooks/useDocumentIO.ts` | C | `createNewDocument` + place-path guards; B verified NOT to route export here |
| `src/ui/canvas/CanvasActionsContext.tsx` | B | `bitDepth?: 8\|16` on `InteractiveExportRequest` + one `CanvasActions` member; D grafts additively if its deviation lands here |
| `src/ui/dialogs/ExportDialog.tsx` | B | Bit-depth control, dialog-local state |
| `src/ui/layout/MenuBar.tsx` | F + B + D regions | MenuBar rule above |
| `src/ui/layout/MenuBar.test.tsx` | F (sync→async queries), then D (additive quick-mask cases) | D rebases over F's query changes; no assertion weakening |
| `src/ui/layout/MenuBar.colorRange.test.tsx` | F | Async-query adjustments only |
| `src/ui/layout/MenuBar.lazyDialogs.test.tsx` (new) | F | — |
| `src/ui/layout/MenuBar.memoDeps.test.ts` | nobody | Must pass unmodified for F/B/D |
| `src/ui/dialogs/menuBarDialogs.ts` (new) | F | Orchestrator folds any new D dialog in at merge |
| `src/lib/keymap.ts` + `keymap.test.ts` | D | `SHORTCUTS.quickMask = 'Shift+Q'`, non-command handler block, help row; additive tests |
| `src/state/editorStore.ts` | D + C additive; E2 tail | editorStore rule above |
| `src/state/slices/*` (new quickMaskSlice) | D | E2 re-audits on the merged tree |
| `src/lib/documentTabs.ts` | C | `estimateDocumentRetainedBytes` extraction + `formatBytes` export, byte-identical by test; E1 must not relocate this module this round |
| `src/lib/dimensions.ts` | B | One additive checked-guard export beside `checkedRgba8BufferByteLength`; E1 must not relocate |
| `src/lib/export/encode.ts` | F first (static codec imports → `await import()` at the existing async call sites), then B (16-bit dispatch) | B rebases over F and MUST keep the codec imports dynamic — that is the round's boot-insulation |
| `src/lib/export/tiff.ts` | B | Shared-IFD refactor under a byte-identical-8-bit-output guard test |
| `src/lib/export/tiff16.ts` (new, lazy) | B | Reached only via `await import()`; fenced by the gate prefix below |
| `scripts/check-bundle-budget.ts` | F | Additive tighten-only rules (boot-union source-prefix guard, no-preload rule for the new lazy chunks); budget/WASM/precache constants read-only. B adds exactly ONE prefix entry (`'src/lib/export/tiff16.'`) into the strongest list available after F5 (the boot-union list; entry list as fallback if F5 dropped) |
| `scripts/check-bundle-budget.test.ts` | F | B adds at most one additive fixture for its prefix |
| `vite.config.ts` | F | `manualChunks` reachability-aware rework of the radix/icons rules only; E1 verified not claiming this file |
| `scripts/chunk-policy.ts` + test (new) | F | — |
| `src/ui/automation/AiTreatmentWorkspace.tsx`, `FullProjectRequestWorkspace.tsx`, `ProjectAutomationWorkspace.tsx`, their 3 test files, new `aiTreatmentWorkspaceModel.ts` + `fullProjectRequestModel.ts` | E1 (exclusive) | Verbatim prelude moves + import-line updates; export-name pin tests; new modules stay inside the lazy AutomationRoot graph (no Lane F contact) |
| E1-B deletion set: `src/lib/automation/{agent/agentRunProtocol.ts, provider/aiTreatmentCompanion.ts, provider/visionTask.ts, recipe/runtime.ts, project/lookPresetSnapshots.ts, spatial/approvedMaskAuthority.ts, spatial/spatialMaskStore.ts, spatial/spatialRegions.ts}` + `src/lib/security/cspPolicy.ts` | E1 | Single-declaration deletions of audited-dead exports only. E1 merges LAST: if a deletion collides with a symbol any earlier lane (esp. G's scripts) began importing, the deletion is individually DROPPED, not fought |
| `scripts/agent-run-evidence-ladder.ts` + `.test.ts` | G | Additive option/block/builder edits + additive it-blocks; default CLI output stays byte-identical; E1 makes no pre-emptive moves under `scripts/` |
| `scripts/run-agent-ladder-cassette-evidence.ts` (new) | G | — |
| `tests/cassettes/README.md` | G | Optional single appended sentence; ZERO cassettes committed by anyone |
| `package.json` | orchestrator arbitrates | Additive stanzas only. This round only G adds a script (`automation:agent-eval-ladder:cassettes` beside `:55-56`); B/C/D/E/F verified zero script/dep additions. Any deviation-added stanza is reported, and the orchestrator places it |
| `.github/workflows/ci.yml` | orchestrator arbitrates | Additive single-block steps only. This round only G adds a step (immediately after "Replay provider cassettes", `:74-75`) |
| `docs/ARCHITECTURE.md` | A + B (append-shaped) | A: one subsection in the rendering/compositor section; B: 1–2 sentences in the color-pipeline paragraph linking ADR 0017; orchestrator concatenates on textual overlap |
| `docs/USER_GUIDE.md` | B + D (append-shaped) | B: 1–3 sentences in the Export for Web sections; D: one appended quick-mask subsection |
| `docs/AUTOMATION.md` | G | One inserted `####` subsection after "Recorded Provider Cassettes" |
| `docs/adr/0016…`, `docs/adr/0017…` (new) | A, B respectively | ADR registry above |
| `src/lib/automation/recipe/editorCommandCatalogPin.ts` | regeneration-only | Contract 1 above (D's sanctioned run; orchestrator on deviation) |
| `src/lib/automation/agent/agentCommandParityDecisions.ts` | orchestrator ONLY | Contract 1 above |
| `PLAN.md`, `CHANGELOG.md` | orchestrator ONLY | Lanes propose entry text in their reports |
| `scripts/stats.ts` | nobody | Feature-count generator, not perf — zero-edit (Lane A verified) |

## Execution model (orchestrator runs this; lanes just need to know their track)

Six concurrent tracks (E2 is not a track — it is the orchestrator's serial tail):

| Track | Lane(s) | Size | Notes |
|-------|---------|------|-------|
| T1 | A — incremental compositing, **then** C — byte admission (serial, C branches from A's tip) | L+M | The falsified specs no longer share files (C's admission moved out of the engine), so this coupling is now SOFT — kept because C is late in the train regardless (zero wall-clock cost), it writes C's guards against A's final engine surface, and it contains the risk of A deviating into `CanvasView.tsx` which C edits. Orchestrator MAY split into A∥C-from-main if T1 wall-clock becomes the bottleneck; C then rebases at merge |
| T2 | B — color-managed 16-bit TIFF | M | ADR 0017 first; engine appends + export/dialog surface |
| T3 | D — quick mask | M | Tools/UI/keymap/store; the round's one parity delta + pin regeneration |
| T4 | E1 — hygiene moves & deletions | M | `src/ui/automation` prelude extraction + audited-dead deletions; NO `src/state`/`src/engine` contact |
| T5 | F — boot-set tuning | M | Fresh-baseline re-measure first (F1); MenuBar lazy-dialogs + encode dynamic imports + chunk policy + gate rules |
| T6 | G — cassette evidence tier | S/M | Scripts/CI/docs only; zero `src` contact |

**Merge train** into the integration branch, in this order (adjusted from lane overlap reports:
G and F are the lowest-risk, highest-leverage bases — G touches no `src`, F rewrites the MenuBar
import surface that B and D then graft onto; engine lanes land after the UI checkpoint proves
the tree; E1's deletions merge last so any import-collision resolves by dropping a deletion):

**G → F → B → D → [CHECKPOINT 1] → A → C → [CHECKPOINT 2] → E1 → E2 (serial tail) → [CHECKPOINT 3 / close]**

- **Per-merge gate set (every merge, no exceptions):** `npm run typecheck`, `npm run
  docs:check`, `npm run automation:check`, `npm run ui:contract:check`, `npm run
  agent:parity:check`. Parity deltas and pin regeneration are applied atomically with the
  owning lane's merge so all five gates are green at every stop.
- **Checkpoints (full verification):** full `npx vitest run --no-file-parallelism` + `npm run
  build` + the bundle gate (`npx vite-node scripts/check-bundle-budget.ts` — no npm alias, CI
  runs it bare) against the fresh dist.
  - **Checkpoint 1 (after D):** proves the whole UI/command surface (F's lazy dialogs, B's
    export path, D's 408-row pin + keymap). **F6 headroom accounting happens here:** B's and
    D's additive bytes are measured against F's post-F baseline minus reserves (15 kB boot /
    10 kB total); a breaching lane carves its addition behind a lazy boundary — budget
    constants are never raised mid-round (owner call F-2 below governs who yields first).
  - **Checkpoint 2 (after C):** proves the engine lanes (A's zero-visual-change construction +
    blend parity canaries + C's admission tests).
  - **Checkpoint 3 (after E2):** final tree — full suite + build + bundle gate, then
    CHANGELOG/PLAN closeout and the owner handoff report.

## Owner calls consolidated (flagged, not decided — resolve at merge or after close)

- **A-1** PerfStats counters + PerfHud line are a user-visible dev-HUD change → CHANGELOG entry
  at merge, or keep the counters internal-only?
- **A-2** Zero-visual-change proof depth: queue a Playwright screenshot canary (incremental vs
  forced-full pixel compare) for the post-round suite, or accept the bail-to-full construction
  argument?
- **A-3** Promote undo-path regional invalidation (restoreDrawableTiles already carries exact
  tile rects) from stretch to core if the paint path lands early?
- **B-1** Stage-2 sRGB tagging of browser-encoded formats (PNG iCCP / JPEG APP2 ICC) — pull
  into a follow-up lane, or leave as ADR 0017 future work?
- **B-2** Should Export workspace presets persist `bitDepth` (additive schema change), or stay
  dialog-local (resets to 8 on open)?
- **C-1** Admission ceiling calibration: the existing 1 GiB session constant by alias (spec
  default; admits ~11,585² single-layer, refuses 16,384² = 2 GiB/layer), the 512 MiB per-tab
  constant (would refuse ~10k² photo work that functions today), or a NEW owner-blessed
  per-document constant?
- **C-2** Opening existing over-ceiling content stays unguarded (opens, then traps at the
  tab-switch gate): add open-time refusal or downscale-on-open in a future round?
- **C-3** (standing since IMP17-D) The reduced-working-resolution disclosure toast: bounded
  filter paths (CARVE_CAP, stipple, RegionFillConfig.cap, workingEdge) remain silent about
  degradation — decide the disclosure UX; this round ships none in either direction.
- **D-1** Quick-mask appearance: v1 ships GIMP's fixed default (red, 50%, tints unselected).
  Later Appearance-settings preference (color/opacity/invert), or fixed-red permanent?
- **D-2** Persistent visible affordance (GIMP's canvas-corner button): schedule a
  Toolbar/StatusBar indicator-toggle, and where? v1 ships menu checkmark + palette + Shift+Q.
- **D-3** GIMP runs Filter-menu ops on the mask while quick mask is active; v1 keeps filters
  targeting the layer. Permanent divergence, or follow-up filter-on-mask routing?
- **E-1** Dead exports minted by IMP18-G 48h ago (`mcpInboxProtocol.ts` trio): spec HOLDS them
  until the owner's first suite run — override to delete-now?
- **E-2** Lib-side IndexedDB envelope duplication (sessionRecovery/tileStore/libraryDb copies +
  2 class variants): schedule a behavior-allowed consolidation lane, or accept as deliberate?
- **E-3** 269 export-only-dead symbols: accept the vestigial export surface indefinitely, or
  schedule a future quiet-round sweep with the audit script Lane E's spec records?
- **F-1** F2b CommandPalette laziness: is mount-on-first-open latency acceptable for Ctrl+K on
  a cold hub boot? Spec default if unanswered: skip F2b, ship the 12-dialog move only.
- **F-2** If B + D additions exceed F6 reserves at Checkpoint 1, which additive lane yields
  first (carves behind a lazy boundary)? Mechanism is fixed; the B-vs-D priority is the call.
- **G-1** Once the corpus is seeded, CI replays recorded canaries twice (standalone step + the
  ladder tier) — accept the few seconds of duplication (default), or consolidate later via an
  artifact-file handoff?
- **G-2** Extend `REPLAY_CANARIES_V1` (3-of-5 coverage) to `gemini-workflow-canary` +
  `agent-run-gemini-eval` after the first real recording retires IMP18-B's recorded exclusion
  reasons?

## Final report format (your last message)

(1) status per work item (shipped / deviated / dropped + why); (2) DEVIATIONS summary (also
recorded as dated blockquotes in your spec file); (3) parity-delta and pin-regeneration report
(Lane D especially — exact rows); (4) proposed CHANGELOG `[Unreleased]` entry text; (5) files
touched (flag anything outside your OWNED SURFACE loudly); (6) typecheck result + which scoped
vitest files you ran and their results.

## ORCHESTRATOR DEVIATIONS (recorded at merge time — empty at round open)

_(none yet)_
