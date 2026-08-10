# IMP24 Lane A — the flag split

**Read `.codex/imp24-common.md` first**, then ADR 0024 §Decision 1. You own contract **C1**. Every
other lane depends on your constants; you merge first.

## Goal

`__AGENT_RUNS__` (build-time, default true) gates the Agent Run UI; `__LOCAL_AI_COMPANION__`
(serve-only) gates every provider/companion transport. A production build ships the workspace and
ships **no** provider path.

## Scope

1. **Define the constants** (`vite.config.ts`, `src/vite-env.d.ts`): per C1. `__AGENT_RUNS__` is
   `process.env.GIMPSHOP_AGENT_RUNS !== '0'` — default **on**, opt-out only, and NOT conditioned on
   `command`. `__LOCAL_AI_COMPANION__` keeps today's `command === 'serve' && GIMPSHOP_LOCAL_AI === '1'`
   semantics. Retire `__LOCAL_AGENT_RUNS__` entirely (no alias, no shim).
2. **Re-gate the five consumers**: `AppShell.tsx:113`, `MenuBar.tsx:122` and `:3279`,
   `AutomationPanel.tsx:114`, and the `AgentRunHistoryPanel.tsx` surfaces. UI presence → `__AGENT_RUNS__`.
   Walk every one in your final message.
3. **Audit the companion boundary — this is the lane's real work.** Trace what
   `AgentRunWorkspace` pulls in and prove that with `__AGENT_RUNS__=true` and
   `__LOCAL_AI_COMPANION__=false` no provider transport, endpoint string, model id, or credential
   path is reachable. Anything provider-side that is currently reachable from the workspace without
   a flag check must gain one. `src/lib/automation/provider/**` is the obvious root; find the rest
   rather than assuming that is all of it.
4. **Serve-mode behaviour is unchanged**: with `GIMPSHOP_LOCAL_AI=1 GIMPSHOP_AGENT_RUNS=1`, the dev
   server behaves exactly as today, companion included. The existing e2e agent config depends on it.
5. **Prove absence in build output**, and make it a permanent gate: a script/test that greps the
   built artifact for the companion route prefix, the Gemini endpoint host, and the model literal,
   and fails if any appears. Wire it into an existing check rather than inventing a new npm script
   if there is a natural home (`docs:check`/`automation:check` are not it — prefer the bundle gate
   or a dedicated vitest that reads `dist/`). State where you put it and why.
6. **Tests**: constants resolve as specified for serve vs build and for the opt-out; the five
   consumers render/omit accordingly; the absence gate fails on a seeded violation (prove it fails,
   do not just assert it passes).

## Out of scope

Chunk naming, precache, budgets (lane B). Shrinking (C). Lexicon (E). UI copy (D).

## Verification

Six gates, your scoped tests, plus `npm run build` and
`npx vite-node scripts/check-bundle-budget.ts`. **The build's total WILL exceed its budget after
your change** — that is expected and is lane B's job to resolve. Report the measured number; do not
touch a budget constant and do not disable the gate to make it green.

## Predicted parity delta

Zero (408 · 198 · 131 · 79).
