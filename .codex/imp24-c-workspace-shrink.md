# IMP24 Lane C — shrink the workspace

**Read `.codex/imp24-common.md` first**, then ADR 0024 §Options (the shrink rationale). Lane B
concurrently creates the `agent-lazy/` segment and a 300 kB on-demand budget; you make what goes
in it smaller. Do not touch flags, chunk config, precache, or budget constants.

## Goal

`AgentRunWorkspace-*.js` is **183 kB gzip** in one chunk — the largest non-entry chunk in the app.
Reduce the on-demand segment measurably without changing behaviour.

## Method

**Measure first, then cut.** Attribute the 183 kB to source directories before touching anything,
and report the attribution table in your final message. Then cut in this order of preference:

1. **Genuinely lazy sub-surfaces.** The workspace mounts a lot that a run does not need
   immediately: run history/comparison/insights panels, the checkpoint list, visual-diff
   comparators, the shortcuts dialog, the capability catalogue browser, the operation-policy
   editor. Anything a person reaches by a second gesture is a `lazy()` boundary candidate. This is
   the highest-yield, lowest-risk category — prefer it.
2. **Barrel imports** pulling whole modules for one symbol (IMP13's lesson: splitting relocates
   bytes, it does not shrink totals — so prefer *not importing* over *re-chunking*).
3. **Duplicated vendor reach** — anything the workspace drags in that the editor already has.

Do **not**: delete features, change copy, alter behaviour, weaken a parser, or move bytes into the
precached set to make the on-demand number look better. Moving a byte from `agent-lazy/` into the
boot set is a regression, not a win, and lane B's gate will catch it.

## Constraints

- Zero behaviour change. Every existing test must pass untouched; if a test needs editing, that is
  evidence you changed behaviour — stop and explain instead.
- Suspense boundaries you add must have honest fallbacks (the surrounding code has a house style
  for this — match it).
- Report the before/after in gzip kB per chunk, and the total on-demand delta.

## Realistic target

There is no numeric quota. A well-argued 30–60 kB with zero behaviour change is a good lane; a
100 kB cut that makes the first open feel worse is not. If attribution shows the 183 kB is
irreducible without behaviour change, **say so with the table as evidence** — that is a valid and
useful outcome, and lane B's 300 kB budget already accommodates it.

## Verification

Six gates, the full agent test subtree
(`npx vitest run src/lib/automation/agent src/ui/automation`), plus `npm run build` and
`npx vite-node scripts/check-bundle-budget.ts`.

## Predicted parity delta

Zero (408 · 198 · 131 · 79).
