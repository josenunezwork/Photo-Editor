# IMP20 checkpoint — update the pinned closed-set assertions

**Read `AGENTS.md` and `CLAUDE.md` first.** This is a checkpoint task on the round's
integration branch, not a lane. It has no worktree of its own.

## 1. What happened

IMP20 merged five lanes that deliberately widened three closed sets. The full Vitest suite was
run once at the end of the round (the owner chose gates-per-lane, suite-at-the-end), and it
reported **17 failures across 8 files / 7,932 passing**. Every one of those failures is a
**pinned closed-set or derived-count assertion**, and every one is failing *because the
widening was intended and landed correctly*.

There are **no behavioral regressions in this set.** Do not "fix" any production code to make
a test pass. If you find yourself editing anything outside a test file, stop — you have
misdiagnosed the failure and should say so in your final message instead.

These assertions exist to force a human to acknowledge a widening rather than let one land
silently. Treat updating them as recording a decision, not as clearing an obstacle.

## 2. What changed, and to what

| Closed set | Before | After | Cause |
|---|---:|---:|---|
| `AGENT_TOOL_NAMES` | 16 | **18** | `gimpshop.manage_layer_mask` (lane A), `gimpshop.request_export` (lane B) |
| `AGENT_OPERATION_CLASS_IDS_V1` / capability catalog | 21 | **22** | `layer-mask-authoring` (lane A) |
| Capability catalog summary | total 21, agentRun 12 | total **22**, agentRun **13** | same |
| `AGENT_SELECTION_OPERATIONS_V1` | 8 | **9** | `color-range` (lane C) |

Derived, user-visible copy moves with them: "Explore 21 Capabilities" → 22, "21 capability
families" → 22, "tightens 0 of 21 classes" → 22.

## 3. The failing files

1. `src/lib/automation/agent/agentRunProtocol.test.ts` — tool-name list/length
2. `src/lib/automation/agent/agentKit.test.ts` — tool-name length
3. `src/lib/automation/agent/agentProviderTurn.test.ts` — provider function-catalog shape
4. `src/lib/automation/agent/agentOperationPolicy.test.ts` — operation-class count
5. `src/lib/automation/agent/agentSelection.savedSelections.test.ts` — the frozen
   `AGENT_SELECTION_OPERATIONS_V1` literal
6. `src/ui/automation/AgentCapabilityBrowser.test.ts` — breadth summary + rendered copy
7. `src/ui/automation/AgentOperationPolicyEditor.test.tsx` — row count + counts copy
8. `src/ui/automation/AgentRunWorkspace.test.tsx` — the capability-browser trigger label

## 4. How to update them

- **Update the literal to the new closed set. Never relax the assertion.** If a test pins an
  exact array, keep pinning an exact array with the new member in it — do not convert it to a
  `toContain`, a length-only check, a `expect.arrayContaining`, or a computed comparison
  against the registry itself. A test that compares a registry to itself asserts nothing, and
  that is precisely the failure mode this suite is built to prevent.
- **Keep each new member in the same position** the registry itself uses, so the diff reads
  line-for-line against the source.
- Where a count appears in **user-visible copy**, the copy is generated from the catalog —
  update the *expected string in the test*, not the component, and confirm the component
  derives its number rather than hardcoding it. If you find a hardcoded number in a component,
  that **is** a real defect: fix it to derive, and call it out in your final message.
- `agentSelection.savedSelections.test.ts`'s case is named "keeps the operation vocabulary
  frozen and additive" — additive is exactly what happened, so the literal gains `'color-range'`
  and nothing else changes.

## 5. Verification

```
npm run typecheck
npm run docs:check
npm run automation:check
npm run automation:artifacts:check
npm run ui:contract:check
npm run agent:parity:check
npx vitest run --no-file-parallelism
```

The suite must reach **0 failures**. Report the final counts verbatim. The parity gate must
report **408 decisions · 143 agent-run · 186 reviewed-local · 79 manual-only**; if it reports
anything else, stop and say so rather than adjusting the parity table.

Do not run `npm run build` or Playwright. Do not run `npm install`.

In your final message: list each file, the exact assertion you changed, and confirm explicitly
that you changed no production code — or, if you did, exactly what and why.
