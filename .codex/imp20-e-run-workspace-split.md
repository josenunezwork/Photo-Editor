# IMP20 Lane E — Split `AgentRunWorkspace.tsx` (serial tail)

**Read `.codex/imp20-common.md` first, then `AGENTS.md`, `CLAUDE.md`, and the IMP18 + IMP19
sections at the end of `PLAN.md` — in particular IMP19's E1/E2 hygiene lane, which is the
precedent this lane follows exactly.**

## 1. When this lane runs

**This lane is a serial tail.** It runs on the integration branch *after* lanes A, B, C, D,
and F have merged — not in parallel with them. Lanes B, D, and F each insert a mount point
into `AgentRunWorkspace.tsx`; splitting the file underneath them would turn five clean merges
into five manual reconstructions. IMP19 hit this exactly and moved the `editorStore` split
(E2) behind its merge train for the same reason.

If you are reading this and the other lanes have not merged, stop and say so.

## 2. Why this lane exists

`src/ui/automation/AgentRunWorkspace.tsx` is **6,590 lines** — larger than `editorStore.ts`
was (6,121) when IMP19-E2 split it to 5,811. It is the single file every agent-harness lane
must touch, and every round pays a merge tax on it. There is no correctness defect here; this
is purely the cost of the next round.

## 3. Method — this is a behavior-preserving move, not a rewrite

IMP19-E's falsification pass is binding precedent: it **dropped three of five planned items as
"rewrites-not-moves"** (the `useAgentCanvasCommands` factory, the IndexedDB envelope, the
uniform-table dispatch). Apply the same standard to yourself.

1. **Survey first, cut second.** Read the whole file and write down its natural clusters —
   coherent groups of state, effects, and JSX that talk to each other far more than they talk
   to the rest. Do not start extracting until the cluster list exists.
2. **Extract one cluster per commit.** Each commit must be a pure move: the same code, in a
   new file under `src/ui/automation/runWorkspace/`, imported back. Gates green after every
   commit. A commit that changes behavior is a failed commit — revert it and reconsider.
3. **The declination rule.** IMP19-E2 declined its sixth cluster by its own stated condition —
   "seven injected ports > ~6 — DECLINED" — and recorded it as the next round's candidate
   rather than forcing it. Adopt the same rule: **if a cluster needs more than ~6 injected
   props/callbacks to come out, do not extract it.** Past that point the extraction stops
   being a move and starts being an interface invention, and the coupling you would be hiding
   is real information about the design. Record every declined cluster and its port count in
   your final message.
4. **No API redesign, no renames, no "while I'm here" cleanups.** Not prop-shape changes, not
   hook consolidation, not converting a `useEffect` to something better. Those are separate
   work with separate risk.
5. **Tests move with their code** where they are already cluster-scoped; do not rewrite
   assertions to fit a new shape. If a test must change to compile, that is a signal the move
   was not pure — look again.

## 4. Target and honesty about it

A meaningful reduction is the goal, not a specific number. IMP19-E2 moved 310 lines across
five clusters and declined the sixth; a comparable outcome here is a success.

**Do not chase a line count.** Two things that would look like progress and are not:

- Extracting a cluster that needed nine injected ports, because the file got shorter.
- Moving code into a file no one would think to look in. `PLAN.md` records the related lesson
  from IMP13: "splitting relocates bytes, never shrinks totals." The same is true of
  complexity — a bad split moves confusion rather than removing it.

If after the survey you conclude that fewer than three clusters clear the ≤6-port bar, extract
those and stop. Report the honest result. An under-delivered lane with a clear finding is
worth more than a forced one.

## 5. Constraints

- `src/ui` may import from `src/lib/automation`, never the reverse. `AGENTS.md`: automation is
  UI-neutral and its `canvasPort` is injected by the canvas host.
- The `ui:contract:check` gate exists to catch UI-contract drift. If it fires, you moved
  something that was load-bearing — read the failure rather than working around it.
- Watch for the guard IMP19 tripped at CP2: an agent-run rollback isolation guard performs a
  **raw-text scan**, and Lane C set it off merely by *mentioning a filename in prose* in a
  test header. If a gate fails with something that looks absurd, read the guard's
  implementation before assuming the gate is wrong.
- Do not touch the parity table, `AGENT_TOOL_NAMES`, the capability catalog, or `editorStore.ts`.

## 6. Verification

The six gates from the common brief after **every** commit, not just at the end — a pure-move
lane that only checks at the end cannot tell you which move broke things.

Then, because this lane is a tail and touches the most-depended-on file in the subsystem, also
run the **full agent-surface test set** before you finish:

```
npx vitest run src/ui/automation src/lib/automation/agent
```

This is the one authorized exception to the common brief's "scoped tests only" rule. Do not
run Playwright and do not run `npm run build`.

## 7. Final message

Beyond the common brief's requirements:

- the cluster survey: every cluster you identified, its approximate size, its injected-port
  count, and extracted / declined with the reason;
- before and after line counts for `AgentRunWorkspace.tsx`;
- a plain statement that every commit was behavior-preserving, or an exact list of the places
  it was not.
