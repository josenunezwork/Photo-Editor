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
(record here)
