# IMP17 — common contract for every lane agent (read this + AGENTS.md before your lane spec)

Round context: IMP17 is the sweep-remediation round planned from `imp17-sweep-brief.md` (in this
directory). PLAN.md's IMP17 section is the authoritative round record. IMP16 (brushes, smart
selection, photo merges, perspective quad, vector paths) landed immediately before this round —
the brief's line anchors predate it. **Your first task is re-verification**: open every cited
file, confirm the finding still holds on the current tree, and record drift in your spec file's
DEVIATIONS section before writing code (spec-then-falsify, docs/agents/spec-authoring.md).

Binding rules for this round (owner directives, 2026-08-05):
- **Verification is waived.** Do NOT run vitest, Playwright, builds, or dev servers — the owner
  runs the suite afterward. `npm run typecheck` from your worktree is allowed and encouraged
  (run it before your final commit). Still WRITE the unit tests your spec calls for — they ship
  unrun and are labeled as such in your report.
- **Never weaken a fail-closed test** (provider-unavailable, consent, budget, witness,
  quarantine, pinned-list). If one blocks you, stop that item and flag it in your report.
- Your worktree shares `node_modules` with the main checkout via an NTFS junction: never run
  `npm install`, never run anything that writes into `node_modules` (no vite dev server, no
  vitest — consistent with the waiver).
- Do NOT edit `PLAN.md` or `CHANGELOG.md` (the orchestrator applies both at merge). Do NOT edit
  files outside the OWNED SURFACE list in your lane spec — if an edit outside it is truly
  unavoidable, make the minimal change and flag it prominently in your report.
- Do NOT push. Commit on your branch in coherent chunks with conventional messages
  (`fix(...)`/`feat(...)/`perf(...)`), ending with:
  Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>
- Copy conventions (AGENTS.md) bind every new user-facing string: Unicode `…`, Title Case
  menus/dialogs, sentence-case tooltips (no trailing period), curly quotes, toasts end with a
  period, bare `rounded` never `rounded-md`, product name "GIMPshop Web".
- Regenerate, never hand-edit, `docs/generated/*` and `automation-agent-kit/*`
  (`npm run automation:manifest && npm run automation:agent-kit`) if your lane touches the
  command surface.

Final report format (your last message): (1) status per work item (shipped / deviated / dropped
+ why); (2) DEVIATIONS summary (also recorded in your spec file); (3) proposed CHANGELOG
`[Unreleased]` entry text; (4) files touched; (5) typecheck result.
