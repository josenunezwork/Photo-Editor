# IMP21 Lane E — Tool-surface integrity (one table, compile-locked)

**Read `.codex/imp21-common.md` first**, then `AGENTS.md` (§"Automation boundaries" especially),
and the IMP20 section of `PLAN.md`. Branch: `imp21-e`.

## 1. Why this lane exists

IMP20 shipped six lanes. Every lane passed its own scoped tests and all six gates. Two real
defects still shipped, and **both were the same shape** — a lane wired N of N+1 spots in a
hand-maintained parallel list:

1. **Lane C** put Color Range's `combine` / `criterion` / `feather` into
   `AGENT_PROVIDER_PHOTO_ACTION_SCHEMA` instead of `AGENT_MANAGE_SELECTION_SCHEMA`.
   `apply_photo_action` advertised three parameters its own parser rejects, **and Color Range's
   combine mode, criterion, and feather were unreachable through the provider surface.** Found
   only by the end-of-round full suite.
2. **Lane A** wired `gimpshop.manage_layer_mask` through the parser, execution policy, provider
   catalog, capability catalog, and parity table, and missed `proposalSideEffectV1`. Mask
   proposals classified as `'none'`, so they **consumed no mutation budget and never triggered
   the post-mutation visual-review requirement.** Found only by reading the code afterwards;
   fixed on main in `495c966`, which also added a closed-surface guard test.

`AGENTS.md` already states the principle for the *command* surface:

> `commandManifest.ts` is the single source of truth … Transport lists, runtime dispatch, and
> payload-parser binding are derived from it — add a command there, never by editing a parallel
> list. Where a copy cannot be derived … it is compile-locked against the manifest rather than
> kept in sync by hand.

The **tool** surface never received that treatment. Adding a tool today means editing ~10 files
by hand, and nothing but a human's memory connects them.

## 2. What you are building

A single declarative table — one entry per `AGENT_TOOL_NAMES` member — carrying the per-tool
facts that are currently scattered, with a type that makes an omission a **compile error**.

The facts to unify, at minimum:

- the tool name;
- its **side effect** (`proposalSideEffectV1`);
- its **args parser** (the ternary chain in `parseAgentProposalV1`);
- its **provider schema** (`agentProviderTurn.ts`) and goal family;
- its **step explanation** string and its **capability class** (`agentStepExplanation.ts`);
- its **execution-policy branch** identity in `agentExecutionPolicy.ts`.

Use `Record<AgentToolNameV1, …>` (or an equivalent exhaustive mapped type) so TypeScript rejects
a missing key. That single change would have made **both** IMP20 defects impossible: the missing
side effect becomes a compile error, and the schema is bound to its tool by construction rather
than by which constant a human happened to edit.

### This is a restructure, and it merges LAST

Lanes A, B, C, D, and F are running concurrently and all write against **today's** structure.
You merge after them. Expect to fold their new entries into your table at merge time — the
orchestrator will hand you or apply their deltas. Do not try to anticipate their content.

## 3. Method — behaviour-preserving, and prove it

**Nothing about the running behaviour may change.** Same tools, same schemas, same side effects,
same parser results, same policy outcomes. This is a move plus a type, not a redesign.

1. **Survey first.** Enumerate every per-tool fact and where it currently lives. Write the list
   down before editing.
2. **One fact per commit.** Migrate side effects, then step explanations, then schemas, and so
   on — gates green after each. A commit that changes behaviour is a failed commit; revert it.
3. **Keep the public API stable.** `proposalSideEffectV1`, `parseAgentProposalV1`, and the
   exported schema constants are imported across the tree and pinned by tests. Prefer keeping
   them as thin readers over the new table to changing call sites.
4. **Do not weaken any existing test to fit the new shape.** The closed-surface guard in
   `agentRunProtocol.test.ts` and the provider-schema assertions in `agentProviderTurn.test.ts`
   are the two tests that caught IMP20's defects. If your restructure makes one of them
   redundant because the compiler now enforces it, **keep the test anyway** and say so — belt and
   braces is correct here, and a type can be widened by a later edit while a test cannot be
   silently satisfied.
5. **Declination rule.** If unifying a particular fact would force a behaviour change, an API
   break across many call sites, or a type so loose it stops proving anything, **decline that
   fact and record why.** IMP19-E2 and IMP20-E both declined by a stated condition and both were
   right. Unifying four of six facts with a hard compile guard beats unifying six loosely.

## 4. The acceptance test

Add a test — or better, a compile-time construct — that demonstrates the property this lane
exists to create:

- **Removing a tool's side-effect declaration must fail the build or a test.** Verify this the
  honest way: delete the entry locally, confirm the failure, restore it, and report that you did.
- **A tool's provider schema must be reachable only through its own table entry**, so a parameter
  cannot land on another tool's schema. If you cannot make that structurally impossible, make it
  test-detectable and say which you achieved.

Do not claim a guarantee you did not implement. "This makes omission a compile error for side
effects, and a test failure for schemas" is a good, honest result; "the tool surface is now
fully derived" had better be literally true if you write it.

## 5. Files

**Own (create):** the new table module (suggested
`src/lib/automation/agent/agentToolSurface.ts`) and its tests.

**Edit:** `agentRunProtocol.ts`, `agentProviderTurn.ts`, `agentStepExplanation.ts`,
`agentExecutionPolicy.ts` — these are the shared registries; you are the only lane permitted to
**restructure** them, and you merge last precisely so that is safe.

**Do not touch:** `agentCommandParityDecisions.ts` (its "the gate reads the code and the code
never reads the gate" property must survive untouched — nothing under an execution path may
import it, and your table is under an execution path), `agentCapabilityCatalog.ts` availability
or authority fields, `editorStore.ts`, `AgentRunWorkspace.tsx`, any budget constant (lane D).

**Read `agentCommandParityDecisions.ts`'s header before you start** and make sure your table does
not create an import that violates its one-way rule. If your design needs the parity module, the
design is wrong.

No new ADR — this changes no authority. If you conclude it does, stop and say so.

## 6. Verification

Six gates after **every** commit, not just at the end — a restructure that only checks at the end
cannot tell you which step broke things.

Then the authorized wider run (this lane's one exception to the scoped-tests rule):

```
npx vitest run src/lib/automation/agent src/lib/automation/procedure
```

Do not run Playwright, `npm run build`, or the unscoped full suite.

Final message: the survey (every fact, where it lived, unified or declined with the reason), the
before/after of what is now compile-enforced versus test-enforced, the honest statement of which
of IMP20's two defects your change would now prevent **and by which mechanism**, and explicit
confirmation that you deleted-and-restored an entry to prove the guard fires.
