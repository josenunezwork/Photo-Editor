# The UX and agent improvement sweep menu

> Historical plan archive, editorially revised 2026-09-12 from the original at `ecf9920c`.
> Archived from `PLAN.md` on 2026-09-02. Status markers describe the archive date; dated
> *Status notes* correct later-discovered drift. For active work and the archive index, see
> [`PLAN.md`](../../PLAN.md).

The 2026-08-24 whole-product survey menu: 33 lanes, 75 agents, 129 proposals, 128 survivors, and 1 drop.

---

## The UX and agent improvement sweep (2026-08-24) ⬜

*Status note (2026-09-02): Archived 2026-09-02. Follow the Open-work bullet in the live plan; select work from the IMP62 re-screen.*

Spec: `.codex/north-star-ux-agent-improvements.md`. This was a parallel survey of the whole product
for the strongest UX/UI and agent improvements: **33 lanes**, an independent skeptic for each lane,
two synthesis passes, a completeness critic, and verification of the critic's output. It produced 75
agents, 129 proposals, 128 survivors, and 1 drop. Nothing in this archive is scheduled; later
improvement phases select from this menu.

**Why the survey used this process.** After IMP1–IMP59, the main risk in a “what next” exercise was
proposing work already shipped. Each lane first recorded the relevant existing behavior and paths. A
skeptic then reviewed every proposal with a default-to-drop posture and independent searches. The 81
`revise` verdicts changed the framing, scope, or size of about three quarters of the proposals.

**Findings.** Most top-ranked items were not feature requests. The lanes identified **shipped code
that contradicted a shipped promise**, a class of defect that `tsc`, `eslint`, and `vitest` did not
detect:

- the crash-recovery dialog's `onOpenChange` deletes every checkpoint on Escape, outside click, or X
  (`CanvasView.tsx:7447`; `Dialog.tsx:51` defaults `dismissable = true`), even though those
  checkpoints have no second copy;
- `event.pressure || 1` does not supply the expected mouse fallback, so mouse painting uses half the
  brush size and flow indicated by the cursor (11 sites in `useCanvasInteraction.ts`,
  `brush.ts:255-259`);
- the agent system instruction calls effect parameters “intentionally absent”
  (`agentProviderTurn.ts:125`), although `effectParams` has been on the wire since ADR 0031
  (`agentDocumentGraph.ts:65`); and
- `decodeRun` omits the `optional` key list used by its two sibling readers, so Compare Runs rejects
  runs whose mutations remain at the top of the undo stack (`agentRunComparison.ts:658-670` versus
  `agentRunHistoryStore.ts:373`, `agentRunInsights.ts:547`).

**Cross-cutting finding.** `Layer.ts:984-990` stores live type and shapes in a sidecar on a layer
whose `type` remains `'raster'`. Every target resolver except the Layers panel misses it:
`useDrawableTarget.ts:9-12` (human paint), `agentRecipeActionExecution.ts:79`
(`apply_portable_look`), and `agentDocumentGraph.ts:47` (the wire). Paint applied to live type is
discarded by `renderTextLayerPixels` during clear and re-upload (`editorStore.ts:1209-1224`),
including during undo, so Ctrl+Z cannot restore it. The repository already refuses this condition in
Replace Contents (`useDocumentIO.ts:2902-2906`) and the Smart Object gesture guard
(`useCanvasInteraction.ts:215-224`). A fix should extend that existing seam.

**Corrections made during the sweep.** These corrections show why the review layers mattered. The
completeness critic said a ranked item depended on an Agent Run browser suite that was “red on
`main`” at `PLAN.md:7621`. A verifier found the suite green since 2026-08-20
(`agent-run.browser.spec.ts:285`, `:5479`), as recorded at `PLAN.md:9475`, `:9548`, and `:9604`.
The critic's main cross-cutting proposal was also partly refuted: its destructive-detach warning
would describe an event the agent could not cause, because both rasterize commands are `manual-only`
(`agentCommandParityDecisions.ts:619`, `:624`) and undo restores the sidecar.

**Verification.** The load-bearing `file:line` claims were checked against the then-working tree,
rather than accepted from agent reports. The spec records those checks under *Evidence spot-checks*.
This entry changed no source, test, or configuration; `lint`, `build`, and `typecheck` were not run
for it.

**Next.** The spec's *What to ship first* names three priority items and the sole ordering dependency.
The three export proposals all modify `ExportDialog.tsx` queue state, so they require one combined
spec under the one-worktree-per-lane rule.

**Dating note (2026-08-31, at landing):** This entry and its spec were authored on 2026-08-24 in a
cloud-session branch and found unpushed during remote-branch review. The AX program (2026-08-27..30,
33 lanes) opened independently and did not draw from this menu. Re-screen Track B against the AX
outcome before scheduling it; Track A (UX/UI), the gap round, and the sidecar finding were likely
still unmined at that date.

---
