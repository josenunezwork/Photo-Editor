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

## Working agreement: Claude plans AND implements (as of 2026-08-11)
- **Claude does the implementation directly.** Do not hand work to Codex / gpt-5.6-terra, and do not
  use the `/codex` command. This supersedes the previous "Claude plans, Codex implements" agreement.
- Milestone specs still live as committed files in **`.codex/<id>-<slug>.md`** (e.g. `m0-scaffold.md`,
  `imp29-outcome-repair-loop.md`). Keep writing the spec before implementing — the plan-first habit is
  what the agreement was really buying, and it survives the change of implementer.
- Still **one milestone at a time, serial**: finish and verify milestone N before starting N+1.

## Verify after each milestone
```
npm install      # if deps changed
npm run lint     # eslint . — must be zero errors (warnings are the exhaustive-deps backlog)
npm run build    # tsc -b && vite build — must be zero errors
npm run dev      # must boot at the printed localhost URL
npm run typecheck
```
`npm run lint` is the idiom gate added in IMP56; `typecheck` proves the code is well-typed, lint
proves it is written the way the rest of the repo is. Never delete an `eslint-disable` comment to
make a run clean — several carry hand-written justifications. See `AGENTS.md` for the binding rules.
Then update the relevant milestone or improvement-phase entry in `PLAN.md` (⬜ todo · 🔵 in progress · ✅ done · ⚠️ needs rework).

## Guardrails
No backend/server/Electron/native deps. No canvas2d compositing. Keep adjustments non-destructive
(GEGL-style nodes). Keep `AGENTS.md` / `PLAN.md` / `GIMP_ALGORITHMS.md` authoritative — update them
if you must deviate.
