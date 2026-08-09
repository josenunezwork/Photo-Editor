# GIMPshop Web — Claude session guide

Browser-based, 100% client-side GIMP/Photoshop-class photo editor (Vite + React 18 + TS strict,
Tailwind + Radix, Zustand, WebGL2). Read the binding docs below before doing any work.

## Read first (binding contract)
- **`AGENTS.md`** — the contract: stack, architecture, directory layout, design tokens, and guardrails.
- **`PLAN.md`** — milestone history, improvement-phase status, acceptance criteria, and deferred work.
- **`GIMP_ALGORITHMS.md`** — authoritative math reference for blend modes / tone / color / filters.
  Match its formulas exactly.
- **`README.md`** — project onboarding, repository map, run commands, and doc index.
- **`docs/ARCHITECTURE.md`** — contributor map of the model, state, rendering, UI, and file IO.
- **`docs/USER_GUIDE.md`** — current user-facing workflow and shortcut guide.

## Working agreement: Claude plans, Codex implements
- **Claude** (this session) does planning, research, and review. Use the **`/codex`** command to hand
  a self-contained spec to **Codex (gpt-5.6-terra)** for the actual implementation.
- Milestone specs live as committed files in **`.codex/<id>-<slug>.md`** (e.g. `m0-scaffold.md`,
  `m1-engine.md`); each opens by telling Codex to read `AGENTS.md` + `PLAN.md` first.
- One milestone (or sub-chunk) per Codex handoff. Keep handoffs **serial** — verify milestone N
  before handing off N+1. Codex runs in `danger-full-access` and mutates the tree/git, so never run
  concurrent handoffs against this checkout (use separate git worktrees if you ever need parallelism).

## Verify after each handoff
```
npm install      # if deps changed
npm run build    # tsc -b && vite build — must be zero errors
npm run dev      # must boot at the printed localhost URL
npm run typecheck
```
Then update the relevant milestone or improvement-phase entry in `PLAN.md` (⬜ todo · 🔵 in progress · ✅ done · ⚠️ needs rework).

## Guardrails
No backend/server/Electron/native deps. No canvas2d compositing. Keep adjustments non-destructive
(GEGL-style nodes). Keep `AGENTS.md` / `PLAN.md` / `GIMP_ALGORITHMS.md` authoritative — update them
if you must deviate.
