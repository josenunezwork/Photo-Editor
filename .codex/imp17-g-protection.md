# IMP17 Lane G — protection & feedback surfacing (sweep DO-NOW 3, 4 + B7 core)

Read `.codex/imp17-common.md` + `AGENTS.md` first. Brief: `imp17-sweep-brief.md` §A3, §A4, §B7.

## Owned surface
`src/theme/tokens.css`, `src/lib/appearance.ts` (+test), `AGENTS.md` token-mirror block ONLY,
`src/lib/security/localPrivacy.ts` (+pinned test), `src/lib/library/libraryDb.ts`
(`clearRecentAssets` wiring), the erase/Clear-Recent call sites, HostedAccessGateImpl copy,
autosave surfacing (`sessionRecovery.ts` consumers + one indicator component + notifications),
`AppShell.tsx` (LazyBoundary + comment fix), `errorLog.ts`, the marching-ants overlay region of
`CanvasView.tsx` ONLY (Lanes B/C/D own other regions), a promoted `usePrefersReducedMotion`
hook (extract from the two automation usages into a shared location; leave call sites).
NOT yours: the ~47-site text-accent sweep, rounded-md cleanup, check-ui-contract.ts
(integration-phase G-sweep), and the checkpoint riders (moved to Lane C).

## Work items (re-verify anchors first)
1. **Contrast floors**: theme-aware `--danger` (today #ef4444 fixed: 4.00:1 dark / 3.39:1
   light on role="alert" copy); clamp derived light accent/ring values in `appearance.ts` to
   4.5:1 (text) / 3:1 (ring) — the Amber preset ring measures 2.71:1 against its own 3:1
   comment — custom-picker path included. Normalize alert-card body copy to `text-primary`
   (three files already model the pattern). `appearance.contrast.test.ts` over 8 presets × 2
   themes (written, unrun). AGENTS.md token mirror synced in the SAME commit — only the base
   `:root` value of `--danger` participates in the byte-equal mirror; the light-theme override
   block stays out, matching existing mirror scope.
2. **Local erase gaps**: add `gimpshop-agent-run-history`, `gimpshop-spatial-masks`,
   `gimpshop-generated-references` to `localPrivacy.ts`; wire the dead `clearRecentAssets()`
   into BOTH the erase path and the Clear Recent Files command (thumbnails + re-grantable
   FileSystemFileHandles currently survive both). Extend the pinned DB-list test —
   strengthen-only. **Owner default (overridable later): erase does NOT destroy
   `gimpshop-library`/`-tiles` (durable saved projects)** — reconcile the contradictory
   HostedAccessGateImpl copy to state plainly that saved projects are kept.
3. **Autosave failure surfacing**: `'failed' | 'limit' | 'unavailable'` are produced and
   consumed nowhere; the call-site catch is empty. Surface once-per-transition per tab + a
   persistent "not protected" indicator; narrow quota errors (the helper exists twice
   in-repo); keep the catch non-blocking (load-bearing).
4. **LazyBoundary**: one root boundary over the ~20 lazy chunks + `vite:preloadError` →
   errorLog (a chunk 404 currently blanks the editor with a misframed error). Fix the false
   AppShell "SW precaches every chunk" comment for hosted builds.
5. **Reduced motion**: frozen-phase marching ants via the promoted `usePrefersReducedMotion`
   (preference framing). Touch only the marching-ants region of CanvasView.

## DEVIATIONS

### Anchor re-verification (against `4bf55bf`, the branch base)

Confirmed exactly as cited:
- `tokens.css:17` — `--danger: #ef4444;`, no light override. Measured 4.002:1 on
  `--bg-panel` (dark) and 3.389:1 on `--bg-panel` (light); both match the brief.
- `ExportDialog.tsx:1057` and `HostedAccountButton.tsx:57` — `role="alert"` copy in
  `text-danger` at `text-[10px]` / `text-[11px]`.
- Amber preset light focus ring measured **2.71:1** against `--bg-panel`, versus the 3:1
  the `.focus-ring` comment claims. The brief's `index.css:126-129` is now `:128`.
- `libraryDb.ts:1132` `clearRecentAssets()` — written, only consumer is its own test.
- Nine `gimpshop-*` IndexedDB databases exist; `localPrivacy.ts` deletes four. The three
  named omissions are all real IndexedDB databases (`agentRunHistoryStore.ts:49`,
  `spatialMaskStore.ts:11`, `generatedReferences/database.ts:34`).
- `HostedAccessGateImpl.tsx:586` vs `:784` — contradictory about saved projects.
- `'failed' | 'limit' | 'unavailable'` produced and consumed nowhere; the per-tab catch
  at `CanvasView.tsx:3722` is empty.
- `AppShell.tsx:76-78` SW-precache comment is false for hosted: `main.tsx:35-46`
  unregisters every worker and deletes the `gimpshop-*` caches, and `main.tsx:60` only
  registers when `!hostedAccessEnabled`.
- Marching ants animate off `performance.now()` at `CanvasView.tsx:3036/3040/3044`, with
  no reduced-motion consultation anywhere in `src/ui/canvas`.

Drift:
- **Path.** The spec says `src/lib/security/localPrivacy.ts`; the file is
  `src/lib/hosted/localPrivacy.ts`. No `src/lib/security/` directory exists.
- **Line numbers.** `appearance.ts:99-107` → `:99-108`; `sessionRecovery.ts:265` (the
  "never surface storage errors" comment) → `:269`.
- **`usePrefersReducedMotion` is duplicated more than twice.** Beyond the private hook in
  `AgentRunBudgetHud.tsx:62`, `AgentRunReplayDialog.tsx` has an inline equivalent and
  `AiTreatmentWorkspace.tsx:517` / `FullProjectRequestWorkspace.tsx:2264` read
  `matchMedia` directly. Promoted the hook and left all four call sites as instructed.

### Deviations from the work order

1. **The base `:root --danger` is deliberately unchanged, so the AGENTS.md mirror needed
   no edit.** No single dark-theme value can clear 4.5:1 both as text on `--bg-panel` and
   under the white labels of the ~9 solid `bg-danger` destructive buttons: solving
   `(L+0.05)/0.0698 = 1.05/(L+0.05)` puts the joint optimum at **3.88:1**, and `#ef4444`
   already sits at 4.00 / 3.76 — essentially on it. Lightening it to reach text AA (e.g.
   `#f87171`, 5.44:1 as text) would drop those buttons to **2.77:1**, trading one AA
   failure for a worse one. So: the light theme gets its own darker `--danger`
   (`#b91c1c`), where the two constraints align and both land ≥4.5:1; the dark theme's
   alert-copy failure is closed by the `text-primary` normalisation the same work item
   mandates. Mirror parity re-verified programmatically: 22/22 tokens byte-equal.
   *Follow-up for the integration-phase G-sweep:* splitting `--danger` (fill) from a
   `--danger-text` (foreground), which would close the residual dark-theme
   short-label case across the ~63 `text-danger` sites.
2. **Alert copy was normalised *into* the card pattern, not merely recoloured.** Ten of
   the fourteen `role="alert"` sites were bare one-line `text-danger` strings with no
   other danger cue, so swapping them to `text-primary` alone would have removed the
   error's only visual signal. Each got the border + tint the three modelling files
   already use (`border-danger/40 bg-danger/10`), keeping the semantics while putting the
   prose at 11.6:1 (dark) / far higher (light). One className per site; no JSX structure
   changed.
3. **Files edited outside the OWNED SURFACE list, all one-className alert-copy edits**
   required by work item 1: `AdaptiveBatchWorkspace.tsx`, `ProjectTargetCriteriaPlanner.tsx`,
   `ExportDialog.tsx` (2), `HostedAccountButton.tsx` (2), `ProjectsSection.tsx`,
   `ConfirmDialog.tsx`, `CullMode.tsx`, `ProjectDetail.tsx`. Only `ExportDialog.tsx`
   overlaps another lane (E's DPI plumbing), on unrelated lines.
4. **The autosave outcome is published from `sessionRecovery.ts`, not from the CanvasView
   call site.** This satisfies both constraints at once — the call-site catch stays
   untouched and non-blocking, and CanvasView is touched *only* in the marching-ants
   region. It is also the better seam: every future caller is covered by construction.
   `TiledRecoverySaveStatus` gains a `'quota'` member (nothing switched exhaustively on
   it; typecheck clean).
5. **`StatusBar.tsx` hosts the indicator** (+3 lines). It is not enumerated in the owned
   surface, but it is where the app already answers "is my work safe?", it ships in the
   lazy editor-chrome chunk rather than entry, and Lane B is explicitly told not to touch
   it — so there is no contention.
6. **`isQuotaExceededError` was promoted into `errorLog.ts`** rather than adding a third
   private copy. The two existing copies (`spatialMaskStore.ts:128`,
   `generatedReferences/database.ts:134`) are outside this lane's surface and were left
   alone; folding them in is a trivial follow-up.
7. **Wrapping AppShell's tree in `LazyBoundary` re-indented its JSX body** (~130 lines of
   pure whitespace change). Unavoidable for a root boundary; no other lane owns the file.

### Not done (out of scope by instruction)
The ~47-site `text-accent` sweep, the `rounded-md` cleanup, `check-ui-contract.ts`, and
the B7 checkpoint riders (`tileFingerprint`, `sourceRevisionFor`,
`captureResourceSnapshot` gating — moved to Lane C).
