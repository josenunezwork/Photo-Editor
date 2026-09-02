# Branch capability ledger — every unmerged ref, where its capability lives, how to retire cleanly

Compiled 2026-08-31 from the full-fleet triage of `git branch --no-merged main`: 13 classifier
agents + adversarial verification of every non-trivial verdict + a deterministic blob-level
audit (`git rev-parse <branch>:<path>` vs main tip, merged anchors, and
`git log --find-object` over main history). Method note: graph reachability lies here — most of
these landed by rebase/reconciliation, so `--no-merged` is noise; **content is the only test**.

## 1. Capabilities and where they live on main (nothing below is lost)

| Branch | Capability | On main at | Landing |
|---|---|---|---|
| `codex/integrate-recorder`, `codex/bundle-recorder` | exact recipe recorder | `src/ui/panels/HistoryRecipeRecorderDialog.tsx`, `src/lib/automation/recipe/` | patch-twins on main |
| `codex/integrate-save`, `codex/studio-save` | exact in-place saving (ADR 0036) | `src/lib/fsAccess.ts` + useDocumentIO path | via `codex/studio-finish` (empty diff vs anchor) |
| `codex/integrate-spatial`, `codex/bundle-segmentation` | checked local segmentation | `src/ui/canvas/segmentation-lazy/LocalSegmentationSelectionDialog.tsx` | `963b80b5`, lazy-split `f083caff` |
| `codex/integrate-retouch`, `codex/studio-retouch` | bounded heal / red-eye / region transactions | `src/tools/paint/spotHeal.ts`, `src/tools/paint/redEye.ts`, `src/ui/canvas/boundedRegionPixelOpTransaction.ts` | `8789ecc8` (radius deliberately tightened 32→16 at landing) |
| `codex/studio-lut`, `codex/studio-tonecolor` | local 3D LUT assets (ADR 0038) | `src/lib/lut3d.ts`, `src/engine/gl/texture3d.ts`, `src/model/LutAsset.ts` | rebased twins `1e1bd4b3`..`145eb2a2` |
| `codex/studio-substrate` | layout frames, bounded text, inline editor | `src/model/LayoutFrame.ts`, `src/ui/canvas/InlineTextEditor.tsx` | rebased twin `3e5da187`, byte-identical |
| `codex/studio-brief/-council/-contracts*/-p0/-eval/-workspace-ui/-agent-handoff/-storage-rebase/-evidence-rebase/-publication-contracts/-recorder/-spatial` | creative-studio pipeline (contracts, council, candidates, workspace) | `src/lib/automation/studio/**`, `src/ui/creativeStudio/CreativeStudioRoot.tsx` | studio-finish reconciliation + cs0-reconcile + DT1–DT8 waves |
| `codex/bundle-command-palette`, `codex/creative-studio-bundle`, `codex/segmentation-policy-closeout`, `codex/studio-transition-quarantine` | bundle/lazy-load layering | `scripts/chunk-policy.ts` regime, lazy roots | patch-twins on main |
| `codex/phase-a-v3-interpreter` | reviewed-procedure v3 | `src/lib/automation/procedure/agentProcedureInterpreterV3.ts`, `ReviewedProcedureWorkspaceV3.tsx` | patch-twin `b9aeddfd` |
| `ax0-scanners` | spec-doc note | landed as `63a31665`; still byte-identical at current tip | patch-twin |
| `ax13-attachments` | local reference descriptions + its docs | `src/ui/automation/agentBrief/**` (recovery `a97d5a25`) + docs cherry-pick `4f6c5ec0` | fully content-landed 2026-08-31 |

## 2. Deliberately dropped variants (capability covered by a shipped winner)

Six branches hold **rejected alternates** of capabilities that shipped in another form. Each drop
is a written decision; re-merging a variant would duplicate or regress the winner. What each ref
still uniquely holds, should anyone ever want it back:

| Branch | Dropped variant | Winner on main | Decision recorded |
|---|---|---|---|
| `codex/studio-ui` | alternate CreativeStudioWorkspace + its 5 hardening fixes | `ui/creativeStudio/CreativeStudioRoot.tsx` | PLAN.md ~7579–7589 (names this branch + tip) |
| `codex/studio-candidates` | app-level `creativeStudioCoordinator` | direct workspace wiring | PLAN.md ~7595 |
| `codex/studio-contracts` | earlier contracts/publicationActivation shape | contracts.ts is canonical on main; the 114-line publicationActivation won only the studio-finish round and was then deleted with its zero-caller chain by `31ce9d29` — the surviving design is the local-publication chain (`src/ui/canvas/creativeStudioCanvasPublication.ts`, ADR 0037) | PLAN.md studio-finish entry + `31ce9d29` |
| `codex/studio-evidence` | evidence package split + ladder script | flat `evidence.ts` + `evidenceLadder.ts` + DT3/DT8 evaluators | PLAN.md ~7599 + DT3/DT8 entries |
| `codex/studio-publication-authority` | earlier authority doc shape | evolved ARCHITECTURE.md | reconciliation |
| `codex/studio-materializer-final` | looser `preparePublication` + non-bilinear coverCrop | `prepareCandidate.ts` (5 limit fields vs 3), `coverCropStudioRgba8V1` (bilinear, budget-validated) | commit `31ce9d29` + `58241527` messages |

## 3. IMP31 — was the one genuinely unlanded lane; re-landed 2026-08-31 ✅

`codex/live-gemini-manual` ⊃ `codex/manual-screenshots` (strict ancestor) held the only copy of the
IMP31 work. It was **re-landed via IMP31R (`788c005e`) and IMP31RC (`935bccee`)** and
merge-verified, after which both source branches were retired per §4 and preserved as
`archive/codex/live-gemini-manual` and `archive/codex/manual-screenshots` — pushed to origin, so the
byte-identity provenance the audit relied on is still recoverable.

> The preservation rule this section originally carried ("neither source branch may be deleted
> before IMP31R is merge-verified") was **satisfied, then spent**. It is kept here because the
> reasoning — a branch holding the only copy of an evidence archive is not retirable on graph
> reachability alone — is the general rule, not a one-time note.

## 4. Clean retirement, when the owner wants it (not before)

**Executed 2026-08-31 on the owner's "do all" instruction.** 195 branch refs retired: 157 whose
tips were fully reachable from main were deleted outright (zero loss by definition), and all 38
with unique commits were first preserved as `archive/<branch>` tags — every historical tip
remains permanently reachable (`git tag -l 'archive/*'`), including the six dropped variants of
§2 and the IMP31 source pair (whose content had been re-landed and merge-verified). The three
remaining lane worktrees were removed. `git branch` now lists main alone. The recipe below is
retained for future rounds:

```
git tag archive/<branch> <branch>     # every commit stays permanently reachable
git branch -D <branch>                # ref gone from `git branch`; nothing unreachable
```

Order of safety: §1 rows first (content proven on main), §2 rows second (tag preserves the
variant forever), IMP31 pair last (only after IMP31R merge-verified per §3). Worktrees
(`live-gemini-manual`, `manual-screenshots`, `Photo Editor-lanes/v3-interpreter`) can be removed
independently of refs at any time — a worktree is a checkout, not the history.

Re-verification before any batch delete: re-run the blob audit for that batch. It is
deterministic and immune to the shell-quoting artifact that produced round 1's one false LANDED
verdict (empty `git diff` from an unsplit path list — see PLAN.md AX13-recovery lesson class).
