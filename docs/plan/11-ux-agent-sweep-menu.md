# The UX and agent improvement sweep menu

> Archived from `PLAN.md` on 2026-09-02. The entry is verbatim; its status marker is as of the
> archive date and it carries a dated *Status note*. The live plan is [`PLAN.md`](../../PLAN.md);
> the archive index is there too.

The 2026-08-24 whole-product survey menu: 33 lanes, 75 agents, 129 proposals, 128 survivors, and 1 drop.

---

## The UX and agent improvement sweep (2026-08-24) ⬜

*Status note (2026-09-02): Archived 2026-09-02; the live pointer is the Open-work bullet; draw from the IMP62 re-screen.*

Spec: `.codex/north-star-ux-agent-improvements.md`. A parallel survey of the whole product for the
best available UX/UI and agent improvements — **33 lanes**, an independent skeptic per lane, two
synthesists, a completeness critic, and a verification round on what the critic produced. 75 agents,
129 proposals, 128 survivors, 1 drop. Nothing here is scheduled; this is the menu the next
improvement phases get drawn from.

**Why it is shaped this way.** With IMP1–IMP59 behind us the dominant risk in any "what next" pass is
re-proposing shipped work, so every lane had to write down *what already exists here, with paths*
before proposing anything, and every proposal was then handed to a skeptic told to default to drop and
run its own greps. That is what the 81 `revise` verdicts bought: the framing, scope or size of three
quarters of the proposals changed under scrutiny.

**What the sweep actually found.** Almost nothing at the top of either ranking is a feature request.
The lanes converged on one class — **shipped code that contradicts a shipped promise** — which
survives improvement phases precisely because `tsc`, `eslint` and `vitest` cannot see it:

- the crash-recovery dialog's `onOpenChange` deletes every checkpoint on Escape/outside-click/X
  (`CanvasView.tsx:7447`, `Dialog.tsx:51` defaults `dismissable = true`) — the only data in the app
  with no second copy
- `event.pressure || 1` never fires for a mouse, so every mouse user paints at half the brush size and
  half the flow the cursor draws (11 sites in `useCanvasInteraction.ts`, `brush.ts:255-259`)
- the agent's system instruction calls effect parameters "intentionally absent"
  (`agentProviderTurn.ts:125`) while `effectParams` has ridden the wire since ADR 0031
  (`agentDocumentGraph.ts:65`)
- `decodeRun` omits the `optional` key list its two sibling readers carry, so Compare Runs refuses
  every run whose mutations were still the top of the undo stack (`agentRunComparison.ts:658-670` vs
  `agentRunHistoryStore.ts:373`, `agentRunInsights.ts:547`)

**The cross-cutting finding** is that `Layer.ts:984-990`'s sidecar — live type and shapes riding on a
layer that stays `type: 'raster'` — is invisible to every target resolver except the Layers panel:
`useDrawableTarget.ts:9-12` (human paint), `agentRecipeActionExecution.ts:79` (`apply_portable_look`),
and `agentDocumentGraph.ts:47` (the wire). Paint applied to live type is silently discarded by
`renderTextLayerPixels`' clear-and-re-upload (`editorStore.ts:1209-1224`), including in the undo phase,
so Ctrl+Z does not recover it. The repo already refuses this hazard twice for the same stated reason —
Replace Contents (`useDocumentIO.ts:2902-2906`) and the Smart Object gesture guard
(`useCanvasInteraction.ts:215-224`) — so the fix widens an existing seam rather than adding machinery.

**Two things the sweep corrected about itself,** recorded because they are the evidence the
verification layers were load-bearing. The completeness critic argued one ranked item was gated on the
Agent Run browser suite "red on `main`" at `PLAN.md:7621`; a verifier established that suite has been
green since 2026-08-20 (`agent-run.browser.spec.ts:285`, `:5479`), as `PLAN.md:9475`, `:9548` and
`:9604` already record. And the critic's headline cross-cutting proposal was half refuted: the
destructive-detach warning it wanted would describe an event the agent cannot cause, since both
rasterize commands are `manual-only` (`agentCommandParityDecisions.ts:619`, `:624`) and undo genuinely
restores the sidecar.

**Verification.** The load-bearing `file:line` claims were re-checked by hand against the working tree
rather than taken from the agents' reports; the checks are tabulated in the spec under *Evidence
spot-checks*. No source, test or config changed in this entry — `lint`, `build` and `typecheck` are
untouched.

**Next.** Three items are worth doing first and only one ordering dependency exists across the whole
document; both are named in the spec's *What to ship first*. One collision warning carries forward:
the three export proposals all rewrite `ExportDialog.tsx` queue state and must be a single spec under
the one-worktree-per-lane rule.

**Dating note (2026-08-31, at landing):** this entry and its spec were authored 2026-08-24 on a
cloud-session branch and found unpushed during the remote-branch review. The AX program
(2026-08-27..30, 33 lanes) opened independently afterward and was not drawn from this menu —
re-screen Track B against the AX outcome before scheduling anything from it; Track A (UX/UI), the
gap round, and the sidecar cross-cutting finding are likely still unmined.

---
