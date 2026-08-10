# IMP22 — common brief (read this before your lane spec)

**Read `AGENTS.md` and the IMP20 + IMP21 sections of `PLAN.md` first.** You are one of six
concurrent lanes running in parallel git worktrees off the same `main` commit. Five other lanes
are editing the same subsystem at the same time. The rules below exist because IMP20 shipped two
real defects and IMP21's merge needed cross-lane judgment twice; every rule traces to a specific
prior failure.

## 1. The three binding rules

**RULE 1 — tool-surface changes run the guard tests.** If you touch anything a tool proposal
flows through (`agentToolSurface.ts`, `agentRunProtocol.ts`, `agentProviderTurn.ts`,
`agentExecutionPolicy.ts`, or any per-tool parser/executor), you MUST run, scoped:

```
npx vitest run src/lib/automation/agent/agentRunProtocol.test.ts src/lib/automation/agent/agentProviderTurn.test.ts src/lib/automation/agent/agentToolSurface.test.ts
```

These carry the closed-surface guard and the schema assertions that caught both IMP20 defects.
Green gates alone are not sufficient — both IMP20 defects shipped under green gates.

**RULE 2 — the surface walk.** Your final message must enumerate every wiring spot your change
touches, spot by spot, and state for each either "wired" or "deliberately not, because…".
The tool surface is now one compile-locked table (`AGENT_TOOL_SURFACE_V1`), which does most of
this for you — but parity rows, capability-catalog prose, docs, and per-tool executors are still
outside it. Walk them.

**RULE 3 — shared-registry edits are line-additive, in existing order.** Parity rows, enum
members, table entries: one entry per line, inserted in the file's existing id order, never
reformatting neighbours. IMP21's capability catalog hit the stale-copy pattern (two lanes each
carrying the other's unmodified line); line-additive edits are what keep the merge keep-both.
Never carry a line you did not author. Never copy another lane's anticipated content.

## 2. Registry-closure rule

Tier row and reachability row move together, **in the same commit**. Promoting a command means:
its parity `tier:` line, its reachability row, and the code that makes it true — one commit.
The gate reads the code; the code never reads the gate.

## 3. Parity baseline and your prediction

Baseline at your branch point: **408 decisions · 170 agent-run · 159 reviewed-local · 79
manual-only.** Your lane spec states its predicted delta. Report the counts you actually get; if
they differ from prediction, report the discrepancy and why — do not adjust the table to match
the prediction. IMP20-A's duplicate reachability claim and IMP21's A+B cross-lane promotion were
both found this way.

## 4. Verification per lane

Six gates, all green before you finish:

```
npm run typecheck
npm run docs:check
npm run automation:check
npm run automation:artifacts:check
npm run ui:contract:check
npm run agent:parity:check
```

Plus your scoped tests, plus RULE 1's files if applicable. Do **not** run the unscoped full
suite, `npm run build`, or Playwright (lane F excepted — running Playwright is its purpose).
Do not run `npm install`.

## 5. Non-negotiable boundaries

- The provider gains no authority any existing ADR forbids. Budgets are lane-D-of-IMP21 settled:
  ADR 0020 keeps `MAX_AGENT_MUTATIONS` at 4 — no lane touches a budget constant.
- Every new proposal path goes through the same parser, execution policy, review gates, budget,
  and consent as existing ones. A path that skips one is a defect, not a feature.
- `agentCommandParityDecisions.ts` stays outside every execution path — nothing under
  `src/` that ships may import it.
- Fail closed everywhere: unknown enum member, malformed args, control characters → refusal.
- Commit at every green milestone. Your final message follows RULE 2 and states
  `produced_work` honestly — an exit-0 with no commits is a failed lane, name the blocker.

## 6. Merge order

**D → F → B → C → A → E.** Lane E restructures shared registries and merges last, folding the
other lanes' entries in at merge time. If you are not lane E, write against today's structure
and do not anticipate E's.
