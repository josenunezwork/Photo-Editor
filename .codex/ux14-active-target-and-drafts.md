# UX14 — Active editing targets and unfinished input

Read `AGENTS.md`, `PLAN.md`, `docs/agents/e2e-discipline.md`, and
`docs/agents/spec-authoring.md` first.

## Baseline and ownership

The main checkout is clean at `9d5c817c`. This round uses GPT-6 Sol and
GPT-6 Luna at the owner's request, with one writer per isolated worktree and
serial integration into `codex/ux14-20260922`.

## Observations to falsify

- `Toolbar` updates its roving target when the active tool changes, but does
  not reveal an offscreen tool selected by a canvas shortcut.
- `LayersPanel` focuses rows for panel navigation, but does not reveal an
  offscreen active row selected from the canvas.
- `AgentRunWorkspace` stores its unsent goal in component state. The shell's
  idle close path unmounts it without preserving or reviewing that draft.
- `GoalComposer` handles modified Enter without the IME composition guard
  present in `AskComposer`.
- `ToolOptionsBar` animates overflow scrolling despite reduced-motion settings.
- Hub search reports additional matches but exposes only 20 rows per kind, with
  no control to reach later matches; its kind filters have small touch targets.

## Implementation lanes

1. **Tools / Luna:** `Toolbar.tsx`, `ToolOptionsBar.tsx`, their focused tests,
   and a dedicated editor canary. Reveal externally selected tools while
   retaining canvas focus and deliberate scrolling; respect reduced motion.
2. **Layers / Sol:** `LayersPanel.tsx`, a bounded satellite if necessary,
   focused tests and a dedicated editor canary. Reveal externally selected
   active rows without stealing focus or disturbing search/filter state.
3. **Draft / Sol:** `AgentWorkspaceShell.tsx`, a narrow goal-draft seam in
   `AgentRunWorkspace.tsx`, `GoalComposer.tsx`, related copy and focused tests,
   plus a dedicated Agent Run browser spec. Preserve unfinished goals or
   explicitly review their discard; guard IME submit shortcuts.
4. **Hub / Luna:** `hubSearch.ts`, `ProjectHub.tsx`, `ProjectsSection.tsx`,
   related copy/search tests and a dedicated editor canary. Make later search
   matches reachable by keyboard and pointer; size affected touch controls
   consistently. Image ingest format policy is outside this slice.

The orchestrator owns this spec, its index, `PLAN.md`, `CHANGELOG.md`, final
integration, review decisions, and all combined browser/gate execution.

## Constraints and acceptance

- Preserve the existing dark design tokens, copy conventions and lazy chunks.
- No new authority, storage policy, execution grant, provider call or dependency.
- Existing live-run parking, Stop and consent behavior remains binding.
- Reveal only on relevant target changes; manual scrolling and typing retain
  control. Filtered or collapsed layer targets are not implicitly exposed.
- Cover actual user behavior and focus in a browser. Composition tests exercise
  dispatched composition signals; they do not claim native operating-system IME proof.
- Each lane runs focused tests and `npm run verify:quick` before committing.
- Review independently, integrate serially, run the full `npm run gate` once
  on the frozen combined tree under Node 24, and inspect the live result.
- Keep bundle limits and census baselines unchanged unless a measured UI
  improvement warrants lowering a census counter.

## Evidence and deviations

Implementation and verification are pending.
