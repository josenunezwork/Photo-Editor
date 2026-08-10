# IMP24 — common brief (read this before your lane spec)

**Read `AGENTS.md`, the IMP23 section of `PLAN.md`, and `docs/adr/0024-keyless-agent-run-ships.md`
first.** ADR 0024 is the authority for this round. You are one of six concurrent lanes in parallel
git worktrees off the same `main` commit.

## 0. What this round is

Agent Run currently **cannot be reached by any user**: `__LOCAL_AGENT_RUNS__` is
`command === 'serve' && …`, so every production build tree-shakes it away. IMP24 ships the
**keyless local-planner path** in the production build — lazy, excluded from install precache,
runtime-cached on first use — while every provider/companion path stays dev-server-only. Measured
cost of the feature: **+235.18 kB gzip** (1032.76 → 1267.94 against a 1050 kB budget);
`AgentRunWorkspace-*.js` alone is 183 kB gzip.

The guardrail is unchanged and absolute: **no backend, no server, no native deps.** The shipped
path makes no network request and needs no credential.

## 1. The three binding rules (carried from IMP22/IMP23)

**RULE 1 — surface changes run the guard tests, scoped.** If you touch anything a proposal flows
through (`agentToolSurface.ts`, `agentRunProtocol.ts`, `agentProviderTurn.ts`,
`agentExecutionPolicy.ts`, `agentRunPlan.ts`, or any parser/executor):

```
npx vitest run src/lib/automation/agent/agentRunProtocol.test.ts src/lib/automation/agent/agentProviderTurn.test.ts src/lib/automation/agent/agentToolSurface.test.ts src/lib/automation/agent/agentRunPlan.test.ts src/lib/automation/agent/agentExecutionPolicy.test.ts
```

Any new/changed wire shape must satisfy `parse(canonical(x))` round-trip — extend the
representative set in `agentRunProtocol.test.ts`.

**RULE 2 — the surface walk.** Final message enumerates every wiring spot touched: "wired" or
"deliberately not, because…".

**RULE 3 — shared-registry edits are line-additive, one entry per line, existing id order.** Never
carry a line you did not author; never anticipate another lane's content.

## 2. Frozen cross-lane contracts (code against these verbatim)

**C1 — the flag split** (lane A authors; everyone else consumes):
- `__AGENT_RUNS__: boolean` — build-time, **default true**, independent of `command`. Gates the
  Agent Run UI. Opt out with `GIMPSHOP_AGENT_RUNS=0`.
- `__LOCAL_AI_COMPANION__: boolean` — `command === 'serve' && GIMPSHOP_LOCAL_AI === '1'`. Gates
  every companion/provider transport. **Always false in a build.**
- `__LOCAL_AGENT_RUNS__` is retired. Both constants are declared in `src/vite-env.d.ts`.

**C2 — the on-demand segment** (lane B authors): Agent Run's lazy chunks are emitted under a
stable **`agent-lazy/`** output segment (manualChunks + chunkFileNames), the same stable-segment
device `raw-wasm/` and `litert-wasm/` use.

**C3 — precache exclusion** (lane B authors): `isOnDemandAgentRunAssetPath(path)` in
`scripts/sw-build.ts`, matching the two existing exclusions in form; `buildPrecacheManifest`
skips it. Exported for the budget gate's guard.

**C4 — budget split** (lane B authors, `scripts/check-bundle-budget.ts`):
`PRECACHED_JS_GZIP_BUDGET_BYTES = 1050 * KB` (what every visitor installs — Agent Run must not
enter it) and `ON_DEMAND_JS_GZIP_BUDGET_BYTES = 300 * KB`. An `agent-lazy/` asset appearing in
`dist/precache-manifest.json` is a hard failure with a named remedy. Entry/boot fences and the
shape guard are unchanged.

## 3. Verification per lane

Six gates green before you finish:

```
npm run typecheck
npm run docs:check
npm run automation:check
npm run automation:artifacts:check
npm run ui:contract:check
npm run agent:parity:check
```

Plus your scoped tests. **Lanes A, B, C, and F may additionally run `npm run build` and
`npx vite-node scripts/check-bundle-budget.ts`** — this round is about build output, so they need
it. Do not run the unscoped full suite. Do not run Playwright (lane F excepted). Do not run
`npm install`.

## 4. Parity baseline and prediction

Baseline: **408 decisions · 198 agent-run · 131 reviewed-local · 79 manual-only.** This round
ships existing capability rather than adding tools: **lanes A–D and F predict delta zero.** Lane E
widens the local-planner lexicon, which is provider-free recipe content, not new tool surface — it
also predicts **delta zero** and must stop and explain if the gate disagrees.

## 5. Non-negotiable boundaries

- **No backend, no server, no native dependency.** The shipped path makes no network request.
- **The provider path's exposure does not change.** Companion transports stay behind
  `__LOCAL_AI_COMPANION__` and must be absent from build output. If your change would put a
  provider string, endpoint, or credential path into `dist/`, stop and say so.
- Every proposal keeps the same parser, execution policy, review gates, budget, and consent.
- Receipts: no shape change anywhere this round.
- Fail closed everywhere: unknown enum member, malformed args, control characters → refusal.
- Commit at every green milestone. Final message follows RULE 2 and states `produced_work`
  honestly — exit-0 with no commits is a failed lane; name the blocker.

## 6. Merge order

**A → B → C → E → D → F.** A lands the flag split every other lane depends on; B owns the build
plumbing and both budgets; C shrinks inside the segment B created; E is content-only; D is UI; F
verifies the merged production artifact in a real browser. If you are not lane A, code against C1
as given and do not re-plumb the flags.
