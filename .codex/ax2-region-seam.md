# AX2 — The region seam: one run core, three regions, five membership files

**Written 2026-08-27 by the planning session (Claude), for implementation by Codex.**

This is the Agent Experience program's load-bearing lane. The north star says so in its own words
(`.codex/north-star-agent-experience.md:331-333`): *"AX2 is the load-bearing bet. If the region seam
cannot be built safely, Rounds 2-6 collapse from parallel to serial and the program's calendar
roughly triples."* Twenty-nine of the thirty-four AX lanes want to put something on the Agent Run
column. Today every one of them is a five-file transaction against the same five files, so they
cannot run at the same time as each other, and the program is a queue.

The friction is not that `AgentRunWorkspace.tsx` is big. It is that the three regions receive
**56 / 49 / 65 props** by hand, none of the three props interfaces is exported, and the one test that
guards region ownership pins a **central** matrix of literal JSX markers — so a lane adding a mount
to Intake and a lane adding a mount to Decision, which share no production file, still meet in
`AgentRunWorkspace.regions.test.ts`. Two lanes that have nothing to do with each other collide twice:
in the parent's JSX call sites and in one test's data.

This lane buys exactly two things. **First**, the ten props that all three regions already receive
*byte-identically* stop being drilled and become one published run core, so a region can read live
run state without a line changing in the parent. **Second**, region membership stops being one
central matrix and becomes five co-located declarations, so two lanes touching different regions
touch different files. Neither is glamorous. Together they are the difference between Rounds 2-6
being five parallel lanes per round and being one.

## Binding lane rules (these override anything below them)

1. **READ FIRST**, in this order: `AGENTS.md`; then
   `.codex/imp61d-workspace-decomposition-scanner-first.md` **in full** (it is AX0, it lands before
   you, and it rewrites the scanner this lane then restructures); then `docs/ARCHITECTURE.md`
   §"Render hygiene and component size" (`:1002-1041`); then `docs/agents/e2e-discipline.md`
   §3 "The synthetic-input blind-spot catalog" (`:94-120`), **especially entry 6 at `:115`**; then
   `docs/agents/spec-authoring.md`. Where this spec and `AGENTS.md` disagree, `AGENTS.md` wins and
   you stop and say so in your report.
2. **Do NOT edit `PLAN.md`.** The orchestrator writes every `PLAN.md` entry after verifying. Put the
   paragraph you would have written into your final report.
3. **Do not touch any file outside §4 File ownership.** In particular you do not own
   `vite.config.ts`, `vitest.config.ts`, `AGENTS.md`, `scripts/check-bundle-budget.ts`, or anything
   under `tests/e2e/`.
4. **Spec-then-falsify.** Every `file:line` below was read against the working tree at `main`
   @ `102fb644` on 2026-08-27 and is still a hypothesis — and **AX0 lands between that reading and
   your first edit**, so most line numbers in `AgentRunWorkspace.tsx` will have moved. Re-derive by
   `grep`, never by line number. When a claim dies on contact, record it in *this file* as a dated
   blockquote — `> **DEVIATION (implementation, 2026-08-27): …**` — with the true `file:line` and
   what you built instead. Do not silently build the specced design anyway, and do not silently
   substitute your own.
5. **Never weaken a fail-closed test to make it pass.** This lane restructures a guard test. Every
   restructured assertion must be **at least as strong** as what it replaces and must be proven so by
   the mutations in §7. The one deliberate semantic change (§3.4, ownership is asserted over code and
   not over prose) is argued in writing, carries its own mutation pair, and is the only relaxation
   permitted anywhere in this lane.
6. **Never delete an `eslint-disable` comment.** `AgentRunWorkspace.tsx` carries exactly two, at
   `:5303` and `:6001` on today's tree (IMP61D `:23-25` cites `:5049`/`:5745`; both had already
   drifted before AX0 ran — re-locate them with `grep -n "eslint-disable"`). Neither is near this
   lane's edits; if one moves, it moves with its hook and its justification.
7. **No new provider tool declaration, for any reason.** `MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1 = 20`
   at `agentProviderTurn.ts:502`; the fixed set is 17 plus one conditional `propose_plan` = 18;
   headroom is 2 and **Frontier M6 owns the raise**. This lane is pure UI plumbing and has no reason
   to go near it. If you believe otherwise, stop and escalate.
8. **Do not re-spec shipped work.** Read `.codex/north-star-agent-experience.md` §2 before claiming
   anything is missing. This lane adds no feature at all, so §2 should never bind — if you find
   yourself adding a *surface*, you have left the lane.

---

## 1. Evidence

### 1.1 The file, and where its state actually lives

- `src/ui/automation/AgentRunWorkspace.tsx` — **8,060 lines** (`wc -l`), `export function
  AgentRunWorkspace(` at `:571`, `return (` at `:7756`, closing `}` at `:8060`.
- **61** `useState` call sites and **97** `useRef` call sites (`grep -c "useState<\|useState("` /
  `"useRef<\|useRef("`).
- The north star describes the state block as `:608-1124`. That is **the main block, not all of it**:
  the first `useState` is at `:608` (`companionState`) and the last of that run is at `:1116`
  (`repairShortfall`), but `rollbackContext` is a `useState` at `:7398` and
  `rewindRehydrationRefusal` at `:7407`, with `rollbackTrackerRef` `:7390`, `rollbackContextRef`
  `:7393`, `rollbackWitnessedRef` `:7396` above them. State is declared in **two** places, and the
  second one is what AX0's E5 (`useRunRewind.ts`) is extracting. Expect it to be gone or moved by the
  time you start.
- The three closures that dominate the file: `prepareExactPreview` `:1987`, `executeProposal`
  `:2139`, `run = useCallback(async () => {` `:2885` closing at `:5304` (**2,420 lines**). This lane
  does not touch any of them, and does not need to.
- `AgentRunWorkspace.tsx:661` already reads a React context:
  `const hostedAccess = useContext(HostedAccessContext);`

### 1.2 The three regions, and the ten props they already share

Measured by parsing each props interface between its declaration line and its closing `}`, counting
lines matching `^  readonly \w`:

| region module | props interface | line | props | exported? |
| --- | --- | --- | --- | --- |
| `runWorkspace/AgentRunIntakeRegion.tsx` (420 lines) | `AgentRunIntakeRegionProps` | `:57-118` | **56** | **no** |
| `runWorkspace/AgentRunStreamRegion.tsx` (494 lines) | `AgentRunStreamRegionProps` | `:45-100` | **49** | **no** |
| `runWorkspace/AgentRunDecisionRegion.tsx` (504 lines) | `AgentRunDecisionRegionProps` | `:88-177` | **65** | **no** |

> The lane brief said Decision has "~66 props". The measured count is **65**. Nothing turns on the
> difference; it is recorded because §1 claims are counted, not estimated.

`grep -rn "AgentRunDecisionRegionProps"` over `src tests scripts docs` returns exactly two hits, both
inside `AgentRunDecisionRegion.tsx` (`:88` declaration, `:245` annotation). Same shape for the other
two. **Nothing outside each region file can name that region's props today.**

**Ten props appear in all three interfaces**, and their declarations are *byte-identical* in all
three files:

| prop | type | intake / stream / decision |
| --- | --- | --- |
| `activeRunSource` | `AgentRunSourceV1` | `:59` / `:47` / `:91` |
| `controllerRef` | `MutableRefObject<AbortController \| null>` | `:68` / `:59` / `:97` |
| `focus` | `FocusHandoffs<AgentRunFocusTarget>` | `:70` / `:61` / `:102` |
| `pendingPlanReview` | `PendingPlanReview \| null` | `:79` / `:67` / `:122` |
| `pendingProposalReview` | `PendingProposalReview \| null` | `:80` / `:68` / `:124` |
| `rendererRecoveryRequired` | `boolean` | `:91` / `:84` / `:141` |
| `runIdRef` | `MutableRefObject<string \| null>` | `:94` / `:87` / `:156` |
| `spatialGoal` | `boolean` | `:111` / `:89` / `:167` |
| `stage` | `AgentRunStage` | `:112` / `:90` / `:168` |
| `statusCode` | `string` | `:115` / `:92` / `:169` |

And at the call sites — `AgentRunWorkspace.tsx:7836` (Intake), `:7894` (Stream), `:7945` (Decision) —
**all thirty passes are shorthand `x={x}` of the same identifier**: e.g. `stage={stage}` at `:7887`,
`:7936`, `:8004`; `runIdRef={runIdRef}` at `:7873`, `:7933`, `:7996`; `focus={focus}` at `:7849`,
`:7910`, `:7957`. There is no renaming, no adapter, no per-region variant. This is a de-facto shared
interface that was triplicated by hand, and it is the single strongest piece of evidence in this
spec: the migration below is mechanical, and the compiler can check all of it.

Eleven further props appear in exactly two of the three (`activeRunBudget`, `canPrepare`, `canRun`,
`mutations`, `prepareFromButton`, `renderedPreview`, `renderedResultConversation`,
`revokePlanPreviewConsent`, `run`, `stopOrClear`, `stopRequestedRef`). They are **deliberately left
alone** — see §3.2.

### 1.3 Nothing below the workspace is memoised — which is what makes context safe here

`grep -rn "memo(" src/ui/automation/runWorkspace/*.tsx src/ui/automation/AgentRunWorkspace.tsx`
returns **zero matches**. None of the three regions is `React.memo`-wrapped; neither is
`AgentRunWorkspaceOverlays`, which receives them as `children` (`:7818-8029`) — and `children`
elements are recreated by the parent on every parent render regardless.

This is load-bearing for §3. `docs/ARCHITECTURE.md:1016-1023` states the house position: *"`React.memo`
is not a default"*, and the two existing uses qualify because they take zero props. So today, every
parent render re-renders all three regions. A context whose value object is **freshly created on each
render** therefore produces render-for-render identical behaviour to the prop drilling it replaces.
The context cannot be a performance regression, because there is no memoisation for it to defeat.

### 1.4 Context is not a new pattern in this repo — but the catalogued failure is real

`grep -rn "createContext" src/ui/` returns exactly three:

- `src/ui/hosted/HostedAccessContext.ts:33` — `createContext<HostedAccessContextValue | null>(null)`,
  with `useHostedAccess()` at `:35-38` throwing `'useHostedAccess must be used inside
  HostedAccessGate.'` when the value is null. **This is the template for §3.1.** It is a plain `.ts`
  file: the provider is used as `<HostedAccessContext.Provider>` at the call site, so the module
  itself contains no JSX.
- `src/ui/canvas/CanvasActionsContext.tsx:348`
- `src/ui/automation/EditorCommandRegistry.tsx:75`

The lane brief is **correct** that `EditorCommandRegistry.tsx:75` is the only `createContext` in
`src/ui/automation` — but it is not correct that context "would be a new pattern here":
`AgentRunWorkspace.tsx:661` already *consumes* one, and `HostedAccessContext.ts` is a three-line
precedent for exactly the shape §3.1 proposes. **No lint rule discourages it**: `eslint.config.js`
(159 lines) has no `react-refresh` plugin and no `only-export-components` rule; the only
React-specific rules are `react-hooks/rules-of-hooks` and `react-hooks/exhaustive-deps` at `:82-84`.

The warning is real and must be engaged with rather than waved at. `docs/ARCHITECTURE.md:1028-1030`:

> Extracting from a component *body* is a different risk class: commit `8e03623` did it to CanvasView
> and shipped a regression where a lifetime-scoped Proxy froze `DocumentTabStrip`, because React
> context propagates by identity.

and `docs/agents/e2e-discipline.md:115-117`, catalog entry 6, whose preamble (`:96-98`) states every
entry *"was a shipped bug that synthetic verification missed"*:

> **Live-reading proxies + React context** — context propagates by *identity*; a mutable proxy
> registered once keeps reads fresh but freezes consumers. Publish fresh identities via `useMemo` on
> derived state.

Read precisely, that entry does not condemn context. It condemns **a mutable object registered once**
— the optimisation you reach for when you want context without re-renders. `EditorCommandRegistry.tsx:87-95`
is exactly that shape (a `useMemo`'d value over `entriesRef.current`), and it is safe there only
because its consumers pull through functions rather than reading fields during render. §3.1 forbids
that shape outright, for a reason §1.3 makes free: there is nothing to optimise.

### 1.5 The membership matrix — the second collision, and the sharper one

`src/ui/automation/AgentRunWorkspace.regions.test.ts` (196 lines):

- `productionTsxFiles()` at `:21-30` walks `runWorkspace/` recursively, `.tsx` only, excluding
  `.test.tsx`. **AX0/IMP61D stage 1 rewrites this walker to admit `.ts`** (its AC-1, `:402-404`).
- `:32-41` builds `productionSources`, a `Map` keyed by path relative to `src/ui/automation/`, and
  injects the parent under `'AgentRunWorkspace.tsx'`.
- `REGION_MEMBERSHIP` at `:43-68` — **18 marker strings across five region modules**, as one central
  `const … as const`.
- `PRIMARY_ACTION_OWNERS` at `:70-74` — the one marker with three legitimate owners
  (`AgentRunIntakeRegion.tsx`, `AgentRunStreamRegion.tsx`, `AgentWorkspaceShell.tsx`). Verified:
  `grep -c "data-agent-run-primary-action"` returns 1 in each of those three and **0** in
  `AgentRunWorkspace.tsx`.
- `expectOwnedMounts` at `:82-104`, whose teeth are `:100-102`:
  ```ts
  expect(containing, `${needle} has unexpected production owners`).toEqual(
    expectedOwners,
  );
  ```
  `containing` is every scanned source whose text `.includes(needle)`. The owner list is **exact**, so
  **a new module that merely quotes a marker in a comment turns the suite red** — the trap IMP61D
  names twice (`:117-118`, `:555-557`) and encodes as its AC-14.
- Five `it(...)` blocks at `:106-195`: the three-region mount count + order (`:107-135`), the three
  per-region membership tests (`:137-147`), the intake ordering test with six "not between" negatives
  (`:149-164`), the ledger portal pair (`:166-179`), and the two class-C parent-root pins
  (`:181-195`).

The class-C pins are **indentation-sensitive** (`:189-191`):
```ts
expect(workspace).toMatch(
  /presentation === ["']workspace["']\n {10}\? ["']min-w-0 w-full overflow-hidden bg-panel["']/u,
);
```
`AgentRunWorkspace.tsx:7762` is indented **exactly ten spaces** (`:7761`, `presentation === 'workspace'`, is at eight — verified 2026-08-27; an earlier draft of this spec named the wrong line). Any change that re-indents the
`<section>`'s `className` ternary breaks this assertion. §3.3 is built around that fact.

### 1.6 The hard dependency: AX0 lands first

`.codex/imp61d-workspace-decomposition-scanner-first.md` is **fully specced and unstarted**, and the
north star makes it AX0 (`:177`). Its rule 7 (`:26-28`) is that scanners land and are mutation-audited
before one line of component code moves. Its §4 (`:301-310`) claims `AgentRunWorkspace.regions.test.ts`
for the **walker only** — *"do not touch the membership matrix, the mount counts, or `:184`/`:187-197`"*
— and its stage 2 claims `AgentRunWorkspace.tsx` plus five **new** `runWorkspace/*.ts` modules. It does
**not** claim any of the three region `.tsx` files.

So the division is clean and must be stated as the rebase contract:

- **AX0 owns the walker; AX2 owns the matrix.** They are different hunks of the same file.
- **AX0's stage 2 deletes hooks from `AgentRunWorkspace.tsx`.** Every line number this spec cites for
  that file is stale after AX0. Re-derive.
- **AX2 depends on a specific property of AX0's walker rewrite**: that it excludes `.test.ts` as well
  as `.test.tsx` (IMP61D AC-1, `:402-404`). §3.4 places marker strings inside new `*.membership.test.ts`
  files under `runWorkspace/`; if the post-AX0 walker admits `.test.ts` into the scanned universe,
  those files become "production owners" of every marker and the suite is red on arrival. **Check this
  first, before writing any membership file. If the walker does not exclude `.test.ts`, stop and
  report.**

### 1.7 Constraints this lane inherits

- **Bundle.** Agent Run on-demand is **280.40 / 300 kB gzip** — 19.6 kB of headroom for the *whole*
  program (`PLAN.md:10059-10062`; constants `scripts/check-bundle-budget.ts:186-197`,
  `ON_DEMAND_JS_GZIP_BUDGET_BYTES = 300 * KB` at `:188`). install-precache is **1117.30 / 1118**
  (0.34 kB, the tightest in the repo) and boot **521.09 / 522** (0.92 kB). This lane's net production
  delta is one ~70-line module minus ~30 JSX lines; it should be within noise. **If a budget trips,
  the fix is to keep the module off the graph, never to raise a fence** — raising a fence is the named
  anti-pattern.
- **Chunk pinning (IMP61D P1, `vite.config.ts:290-291`).** `{ chunk: 'agent-run', match: 'prefix',
  path: 'src/ui/automation/Agent' }` and `{ … path: 'src/ui/automation/runWorkspace/' }`. A new
  production module **must** live at `src/ui/automation/runWorkspace/<name>.ts`, flat, or it falls out
  of the on-demand chunk with no test failure at all.
- **No new subdirectory (IMP61D P2, `scripts/check-docs.ts:478-483`).** `npm run docs:check` asserts
  AGENTS.md's documented source-directory list matches the tree, and this lane does not own AGENTS.md.
  `src/test/` already exists (`src/test/setup.ts`, referenced at `vitest.config.ts:35`), so placing a
  test-only helper there creates no new directory.
- **Coverage.** `vitest.config.ts:43-49` includes `src/ui/**` (gated at statements 61 / branches 78 /
  functions 71 / lines 61, `:130-135`) and does **not** include `src/test/**`. The context module is
  tiny and directly tested by §3.5, so it is a coverage non-event either way.
- **Vitest include** is `src/**/*.test.ts` / `.test.tsx` (`vitest.config.ts:27-32`), so every
  `*.membership.test.ts` file runs as a real test file and is excluded from every production
  source-text scanner that filters tests out (`check-ui-contract.ts:82-92`,
  `toolRegistry.contract.test.ts:213-234`, both of which skip `/\.test\.tsx?$/`).

---

## 2. Authority

**No ADR. This lane is in charter, and no ADR number is available to it.**

`AGENTS.md:352-354` states the trigger: *"New agent authority requires an ADR first (export, network,
filesystem, spatial, cross-document, or any consent-model change)."* This lane:

- adds no capability, no tool, no port, no provider surface (rule 7);
- changes no consent copy, no consent timing, and no gate — the `pendingPlanReview` /
  `pendingProposalReview` values that carry consent move from three props to one context field and are
  read at the same points by the same components in the same render;
- moves no bytes across any boundary; nothing new is persisted, exported, or sent;
- changes React plumbing and the *file layout of one test's data*.

The north star's ADR table (`:148-160`) assigns **0058-0065** to AX4/AX8/AX9/AX10/AX14/AX17/AX23/AX24
/AX25. **AX2 appears nowhere in it, and there is no free number for this lane to take.** `0047-0053`
are reserved for Frontier M2-M7 and must not be taken here; `0054` is released; `0055` is
conditionally IMP61D's; `0056`/`0057` are Accepted. (Note for the report: `PLAN.md:10068` says
IMP61C Half B *"still owes provisional ADR 0047"*, which contradicts the north star's reservation of
0047-0053 for Frontier. That conflict is the orchestrator's to resolve; do not act on either side of
it, and do not mint 0047.)

**The one condition that would flip this**, mirroring IMP61D `:291-297`: if any restructured
assertion in §3.4 ends up **weaker** than what it replaces — a scanned universe that shrinks, an exact
owner list relaxed to a `toContain`, a class-C locality pin dropped rather than kept, a mount count
softened — that is a safety guard retired, which *is* authority movement. **In that case, stop and
tell the orchestrator.** Do not mint a number: every free one belongs to a sibling AX lane, and a
double-booked ADR is worse than a delayed one. The correct answer is almost always "do not weaken the
guard".

The one deliberate semantic change (§3.4: ownership asserted over code rather than prose) is argued
in §3.4, proven by the M6/M7 mutation pair, and has an in-repo written precedent with its own
rationale (`scripts/check-ui-contract.ts:63-80`). It is not a weakening: it *removes* a false positive
and adds a true one. If you disagree after reading it, that is a stop-and-report, not a judgement
call.

---

## 3. The decision

### 3.0 The three options, weighed

**(a) Export the three props interfaces and split each into named sub-bundles.** Exporting is
correct and costs nothing — do it (§3.1 last paragraph). But *as a seam it does not work*: adding a
prop still means editing the interface, the destructure, the JSX, and the parent's call site. Naming
sub-bundles (`{...intakeGoalProps} {...intakeSourceProps}`) relocates the enumeration without
reducing the number of files a change touches, and it introduces object identities where there were
none. **Rejected as the primary mechanism, adopted as a companion.**

**(c) A props-bundle object per region built by a dedicated hook module.** `useDecisionRegionProps()`
returning the full 65-field object looks like it moves the drilling out of the parent. It does not:
the hook's inputs still come from the parent's closure, so either it takes a 65-field input object
(the same enumeration, one file over) or it reaches into a store the parent does not use (a much
bigger change than this lane). It also creates a memoised object per region whose identity is a new
failure surface of exactly the catalogued kind, for no benefit. **Rejected.**

**(b) A React context carrying run state, consumed by the regions. RECOMMENDED — narrowly.** Not "run
state": the **ten props all three regions already receive byte-identically** (§1.2), and nothing else.
Reasons, in order of weight:

1. It is the only option that reduces the number of *files* a region change touches, which is the
   thing the program actually needs.
2. The migration is provably mechanical: thirty shorthand `x={x}` passes of ten identically-typed
   values, and `tsc` finds every site.
3. The identity hazard is neutralised by §1.3, not by an argument. Nothing below the parent is
   memoised, so a fresh value object per render is *render-identical* to today. The catalogue's actual
   subject — a mutable object registered once — is forbidden outright below.
4. The pattern already exists in this repo with a three-line template (`HostedAccessContext.ts:33-38`)
   and this very component already consumes a context (`AgentRunWorkspace.tsx:661`).
5. It is cheap enough to be honest about the bundle: one ~70-line `.ts` module in an already-pinned
   directory, against ~30 deleted JSX lines.

### 3.1 `runWorkspace/agentRunCoreContext.ts` (NEW)

A plain `.ts` module — no JSX, following `HostedAccessContext.ts` exactly:

```ts
/**
 * AX2 — the run core: the facts every Agent Run region already reads.
 *
 * The invariant this module owns: a region reads live run state without the
 * workspace naming that region. Membership of this interface is not taste —
 * a field belongs here only if all three of intake/stream/decision already
 * receive it, identically typed, from the same identifier at the call site.
 * An eleventh field is a workspace-lane change and needs that same evidence.
 */
export interface AgentRunCoreV1 {
  readonly activeRunSource: AgentRunSourceV1;
  readonly controllerRef: MutableRefObject<AbortController | null>;
  readonly focus: FocusHandoffs<AgentRunFocusTarget>;
  readonly pendingPlanReview: PendingPlanReview | null;
  readonly pendingProposalReview: PendingProposalReview | null;
  readonly rendererRecoveryRequired: boolean;
  readonly runIdRef: MutableRefObject<string | null>;
  readonly spatialGoal: boolean;
  readonly stage: AgentRunStage;
  readonly statusCode: string;
}

export const AgentRunCoreContext = createContext<AgentRunCoreV1 | null>(null);

export function useAgentRunCore(): AgentRunCoreV1 {
  const value = useContext(AgentRunCoreContext);
  if (!value)
    throw new Error(
      'useAgentRunCore must be used inside the Agent Run workspace.',
    );
  return value;
}
```

Types are imported **type-only** from where they already live — `AgentRunSourceV1` from
`@/lib/automation/agent/agentLocalPlanner`, `AgentRunFocusTarget` / `PendingPlanReview` from
`'../AgentRunWorkspace'`, `FocusHandoffs` from `'./focusHandoff'`, `AgentRunStage` /
`PendingProposalReview` from `'./types'`. The `../AgentRunWorkspace` type import is the established
pattern (`AgentRunDecisionRegion.tsx:26-31`) and erases at build, so there is no runtime cycle.

**Three binding constraints on this module, each of which is the failure it prevents:**

- **The context value is created fresh on every render of `AgentRunWorkspace` and is NOT memoised.**
  Do not wrap it in `useMemo`. Do not stabilise it. Do not put a mutable holder in it and read through
  a function. §1.3 is why this costs nothing, and `docs/agents/e2e-discipline.md:115-117` is why the
  alternative is dangerous.
- **The two `MutableRefObject` fields keep their existing semantics**: stable identities, read at
  event time through `.current`, never read during render to decide what to draw. They are already
  drilled to all three regions; carrying them in the context changes nothing about them. Anything a
  region must read *during render* is a value field, never a ref.
- **The hook fails closed.** A region rendered outside the provider throws a named error rather than
  silently rendering a default. Copy `useHostedAccess`'s shape (`HostedAccessContext.ts:35-38`).

**Companion (option (a)):** export `AgentRunIntakeRegionProps`, `AgentRunStreamRegionProps`,
`AgentRunDecisionRegionProps` from their own modules. No other change to them; the export is so a
later lane can type a wrapper without editing the region.

### 3.2 What is deliberately NOT migrated

- **The eleven two-of-three props** (§1.2). They are not universal, four of them are handlers whose
  identity churns, and promoting one is a one-line change a later lane can make *with the same
  evidence standard* (present in all three, identically typed, shorthand-passed). Keeping v1 to the
  proven intersection is what stops the context becoming a god object by the third round.
- **The remaining 46 / 39 / 55 region-specific props.** They are genuinely per-region. Drilling them
  is correct.
- **`AgentRunReceiptRegion`, `AgentRunHistoryRegion`, `AgentRunSettingsRegion`,
  `AgentRunAuxiliaryRegions`** (`AgentRunWorkspace.tsx:8017`, `:8035`, `:8031`, `:8043`). Their props
  are untouched. Only their *membership declarations* move in §3.4.
- **A slot/card registry.** Evaluated and rejected as premature: after §3.1 and §3.4, a lane adding a
  surface to Decision edits `AgentRunDecisionRegion.tsx` and `AgentRunDecisionRegion.membership.test.ts`
  — both Decision-owned, neither shared with an Intake lane. A registry would add indirection to save
  nothing. **Build it only when a real round needs two independent surfaces in one region**, and say
  so in the report if you see that coming.
- **Any move of `AgentRunWorkspace.tsx`'s own state into a store.** That is the state-machine redesign
  IMP61D `:367-369` explicitly defers, and it is not buyable inside one lane's 30-minute job cap.

### 3.3 Where the provider mounts — and the ten-space trap

Mount the provider **inside** the existing conditional at `AgentRunWorkspace.tsx:7817`, wrapping
`<AgentRunWorkspaceOverlays>`:

```tsx
{workspaceMode === 'gemini' && authorityProfile === 'interactive-s' ? (
  <AgentRunCoreContext.Provider value={runCore}>
    <AgentRunWorkspaceOverlays …>
      …
    </AgentRunWorkspaceOverlays>
  </AgentRunCoreContext.Provider>
) : null}
```

with the value assembled immediately above `return (` (`:7756`) — after every hook, so the
hook-call sequence is untouched:

```ts
// AX2 — published once, deliberately not memoised: no region below is
// `memo`-wrapped, so a fresh object per render is render-identical to the
// prop drilling it replaces.
const runCore: AgentRunCoreV1 = {
  activeRunSource, controllerRef, focus, pendingPlanReview,
  pendingProposalReview, rendererRecoveryRequired, runIdRef,
  spatialGoal, stage, statusCode,
};
```

**Do NOT wrap the `<section>` root at `:7757`.** Its `className` ternary branch at `:7762` is indented
exactly ten spaces and `AgentRunWorkspace.regions.test.ts:189-191` matches on `\n {10}\?`. Wrapping
the root re-indents it to twelve and turns a class-C pin red for a whitespace reason — which is
exactly the kind of red that gets "fixed" by editing the guard. Wrapping inside the conditional
re-indents ~212 lines of region JSX and touches no assertion.

*Suggested, not required:* the provider covers the three regions and the receipt region, but not
History / Settings / Auxiliary, which sit outside the overlays subtree. That is fine for v1 — none of
them migrates a prop. A later lane that needs the core in History must hoist the provider and will
have to solve the ten-space problem; say so in your report so it is not rediscovered.

Note React portals inherit context, so `AgentRunRegion.tsx`'s `createPortal` ledger drawer
(`AgentRunRegion.tsx:25`) is covered without special handling.

### 3.4 REGION_MEMBERSHIP becomes five co-located declarations

This is a deliverable, not an afterthought. Today two lanes adding mounts to different regions edit
the same `REGION_MEMBERSHIP` object literal in the same file. After this lane they edit different
files.

**Split the suite into a shared scanner + five per-region membership test files.**

1. **`src/test/agentRunRegionMembership.ts` (NEW).** The walker (`:21-30`, post-AX0), the
   `productionSources` map build with the parent injected under `'AgentRunWorkspace.tsx'` (`:32-41`),
   `PRIMARY_ACTION_OWNERS` (`:70-74`), `sourceFor`, and `expectOwnedMounts(path, markers)` — moved
   **verbatim in behaviour**, with the exact-owner `toEqual` at `:100-102` preserved character for
   character in its assertion semantics and its message string. **This module contains no marker
   strings.** It lives in `src/test/` beside `setup.ts` because that directory is outside
   `runWorkspace/`'s walked universe, outside the coverage globs, and creates no new source directory
   (`docs:check`). It must never be imported by production code.
2. **Five `runWorkspace/<Region>.membership.test.ts` files (NEW)** — Intake, Stream, Decision,
   Receipt, History. Each declares **its own** marker array, one marker per line, and owns the `it(…)`
   that was previously in the parent suite. Intake additionally takes the ordering test at `:149-164`
   (it reads only the intake module). The Receipt and History files additionally keep the per-file
   `<AgentRunLedgerRegion>` count of 1 (`:177`).
3. **`AgentRunWorkspace.regions.test.ts` keeps exactly the assertions that span files or pin the
   parent**: the `<AgentRunRegion\b` total of 3 and the intake→stream→decision index order
   (`:107-135`), the two-mount `<AgentRunLedgerRegion>` total (`:167-170`), and the two class-C
   parent-root pins (`:181-195`) — **byte-identical**, still reading the **raw** workspace source.

**The prose/code semantic change.** `expectOwnedMounts` currently scans raw source text, so a marker
quoted in a comment counts as ownership and turns the suite red in a module that renders nothing. Fix
it by blanking comments before the ownership scan: block comments blanked in place (preserving line
structure) and whole-line `//` comments blanked. The in-repo precedent is
`scripts/check-ui-contract.ts:63-80`, whose exported `blankBlockComments` carries this written
rationale:

> the place a banned pattern is most likely to appear in prose is a comment explaining why it is
> banned. A guard that fires on its own documentation teaches people to delete the explanation, which
> is the opposite of what it is for

Reimplement the two-line strip locally (do not import from `scripts/` into `src/test/`) and cite that
file in the docblock. **Apply it only to the membership/ordering scans, never to the two class-C
parent pins**, which must keep reading the raw source. This retires IMP61D's AC-14 landmine for every
future AX lane; say so in the report so the orchestrator can note it.

**Residual, and stated honestly:** two lanes adding markers to the *same* region still conflict, in
that region's own membership file. That is correct — they are contending for one region, which is the
north star's "one lane per region" model working as designed.

### 3.5 New tests this lane owes

`runWorkspace/agentRunCoreContext.test.tsx` (NEW):

1. `useAgentRunCore()` returns the provided value.
2. A component calling `useAgentRunCore()` outside the provider **throws** the named error.
3. Two renders with different field values deliver both — i.e. the value is not captured once.

Plus, in `AgentRunWorkspace.regions.test.ts` (it is a cross-file structural claim and belongs with the
other cross-file claims), a **fail-closed anti-redrill guard**: for each of the ten core names, assert
that `readonly <name>:` does **not** appear in any of the three region props interfaces, and that
`<name>={<name>}` does not appear in any of the three call sites in the parent. This is what stops
round 3 quietly re-adding `stage` as a prop and re-splitting the seam.

---

## 4. Scope — file ownership

An implementer lane may create or edit **only** these. Everything else in the repository is out of
bounds — including `PLAN.md`, `AGENTS.md`, `vite.config.ts`, `vitest.config.ts`, `CHANGELOG.md`,
`docs/**`, `scripts/**`, `tests/e2e/**`, and every other file under `src/ui/automation/runWorkspace/`.
If you believe one of those must change, stop and say so in the report.

- `src/ui/automation/AgentRunWorkspace.tsx`
- `src/ui/automation/runWorkspace/agentRunCoreContext.ts` *(new)*
- `src/ui/automation/runWorkspace/agentRunCoreContext.test.tsx` *(new)*
- `src/ui/automation/runWorkspace/AgentRunIntakeRegion.tsx`
- `src/ui/automation/runWorkspace/AgentRunStreamRegion.tsx`
- `src/ui/automation/runWorkspace/AgentRunDecisionRegion.tsx`
- `src/ui/automation/AgentRunWorkspace.regions.test.ts`
- `src/test/agentRunRegionMembership.ts` *(new)*
- `src/ui/automation/runWorkspace/AgentRunIntakeRegion.membership.test.ts` *(new)*
- `src/ui/automation/runWorkspace/AgentRunStreamRegion.membership.test.ts` *(new)*
- `src/ui/automation/runWorkspace/AgentRunDecisionRegion.membership.test.ts` *(new)*
- `src/ui/automation/runWorkspace/AgentRunReceiptRegion.membership.test.ts` *(new)*
- `src/ui/automation/runWorkspace/AgentRunHistoryRegion.membership.test.ts` *(new)*
- `.codex/ax2-region-seam.md` *(this file — dated `> **DEVIATION …**` blockquotes only)*

No `CHANGELOG.md` entry: nothing an operator can observe changes. Say so explicitly in the report
rather than adding one.

## 5. Out of scope — with reasons

1. **The three big closures** (`run` `:2885-5304`, `executeProposal` `:2139`, `prepareExactPreview`
   `:1987`). 3,200+ lines reading dozens of refs. IMP61D `:367-369` defers them to their own milestone
   and this lane has no reason to disagree.
2. **Any state moved out of `AgentRunWorkspace.tsx`.** That is AX0's stage 2, already specced, and
   interleaving it with this lane produces a diff nobody can review.
3. **The eleven two-of-three props** (§3.2). Not universal; promoting one needs its own evidence.
4. **Receipt / History / Settings / Auxiliary region props.** Out of the seam's scope; only their
   membership declarations move.
5. **A slot or card registry** (§3.2). Premature until one region needs two independent lanes.
6. **`React.memo` on any region.** `docs/ARCHITECTURE.md:1016-1023` says memo is not a default, and
   memoising a region *after* introducing a fresh-identity context would be the exact catalogued bug.
   Whoever wants it later must stabilise the value first and prove it.
7. **Any new provider tool declaration** (rule 7). Frontier M6 owns the cap raise.
8. **Widening or narrowing any scanner's walked universe.** AX0 owns walkers; this lane owns the
   matrix. If AX0's walker looks wrong to you, report it — do not fix it here.
9. **Repairing `npm run test:e2e:agent-run` if it is red.** IMP61D `:236-249` records a pre-existing
   21-failure red attributed to `d7e02ca`, with a repair sitting on `codex/cs1-browser-suite-repair`,
   and makes a green base its AC-8 gate. If it is red on your base, **report and stop before the JSX
   move** — you cannot show behaviour-neutrality against a red canary.
10. **Correcting `PLAN.md`.** Rule 2. Two corrections belong in your report: the `ADR 0047`
    contradiction (§2) and IMP61D's stale `:5049`/`:5745` eslint-disable line numbers (now `:5303`,
    `:6001`).

## 6. Acceptance criteria

Each is independently checkable, and names how.

1. **The core interface is exactly the ten fields of §1.2, no more.**
   *Check:* `grep -c "^  readonly " src/ui/automation/runWorkspace/agentRunCoreContext.ts` returns
   `10`, and each name appears in the §1.2 table.
2. **No core prop remains on any region's props interface.**
   *Check:* for each of the ten names,
   `grep -n "readonly <name>:" src/ui/automation/runWorkspace/AgentRun{Intake,Stream,Decision}Region.tsx`
   returns nothing; and the counts drop to **46 / 39 / 55**.
3. **No core prop is passed at any of the three call sites.**
   *Check:* `grep -n "stage={stage}\|focus={focus}\|statusCode={statusCode}" src/ui/automation/AgentRunWorkspace.tsx`
   returns no line between the Intake mount and the close of the Decision mount. Both 2 and 3 are also
   pinned by the new anti-redrill guard (§3.5).
4. **The three props interfaces are exported.**
   *Check:* `grep -n "^export interface AgentRun\(Intake\|Stream\|Decision\)RegionProps"` returns three
   hits, one per file.
5. **The context value is not memoised and holds no mutable holder.**
   *Check:* `grep -n "useMemo" src/ui/automation/runWorkspace/agentRunCoreContext.ts` returns nothing,
   and the `runCore` assembly in `AgentRunWorkspace.tsx` is a bare object literal.
6. **The hook fails closed outside a provider**, with a named error.
   *Check:* the assertion in `agentRunCoreContext.test.tsx`, plus mutation **M2**.
7. **The `<section>` root and its ternary are byte-identical.**
   *Check:* `git diff` on `AgentRunWorkspace.tsx:7756-7769` (pre-AX0 numbering) shows no change, and
   `AgentRunWorkspace.regions.test.ts`'s two class-C pins are byte-identical.
8. **Membership lives in five per-region files; the parent suite keeps only cross-file and parent
   pins.**
   *Check:* `grep -l "<RunCheckpointList" src/ui/automation/**/*.ts` names exactly
   `AgentRunDecisionRegion.membership.test.ts` (plus the production owner `.tsx`), and
   `grep -c "REGION_MEMBERSHIP" src/ui/automation/AgentRunWorkspace.regions.test.ts` returns `0`.
9. **The shared scanner is test-only.**
   *Check:* `grep -rn "agentRunRegionMembership" src/ --include=*.ts --include=*.tsx` returns hits
   only in `*.test.ts` files and the module itself.
10. **The post-AX0 walker excludes `.test.ts`** (§1.6), verified *before* the membership files are
    written.
    *Check:* read the walker; quote the filter line in the report.
11. **Hook-call sequence is unchanged** — IMP61D's AC-13 rule.
    *Check:* `grep -n 'use[A-Z]' ` over the component body on both revisions, sorted by line, diffed;
    report the diff (it must be empty except for AX0's own moves). Also: no `aria-*`, `role`, or
    `data-testid` value is added, removed, or changed — same grep-and-diff method.
12. **The gate battery is green**, run in this order from the lane worktree:
    ```
    npm run lint                                  # 0 errors; 33 warnings is the ceiling, must not grow
    npm run typecheck
    npm run build                                 # tsc -b && vite build — does NOT run the bundle gate
    npx vitest run --no-file-parallelism
    npx vite-node scripts/check-bundle-budget.ts  # no npm alias exists; must follow build
    npm run docs:check
    npm run automation:check
    npm run automation:artifacts:check
    npm run agent:parity:check
    npm run ui:contract:check
    npm run test:e2e:agent-run
    ```
    Baseline to beat: **871 test files / ~11,158 tests / 1 skip**, plus AX0's additions and this
    lane's six new files. Never run `test:e2e:agent-run:live` — it is billed.
13. **The bundle did not move.** Report the four figures before and after: Agent on-demand
    (`280.40/300` at IMP61C), install-precache (`1117.30/1118`), boot (`521.09/522`), entry. **If a
    budget trips, the fix is not to raise a budget constant.**
14. **Every mutation in §7 was performed and produced the named red (or the named green), and every
    restore was byte-identical** (`git diff` empty).
    *Check:* the report quotes the failing assertion text for each.

## 7. Verification — the mutation script

A new assertion that has never been red is not trusted here. Perform each of these, record the
**verbatim** failure message, then **restore byte-identically** and confirm `git diff` is empty.

- **M1 — the context actually feeds the regions.** In `AgentRunWorkspace.tsx`, change the `runCore`
  assembly's `pendingProposalReview` to the literal `null`. **Expected red:**
  `src/ui/automation/AgentRunWorkspace.test.tsx` fails at
  `await screen.findByRole('button', { name: 'Approve' })` — the helper `prepareAndApprove` at `:504`
  is used from `:291`, `:558`, `:664`, `:725`, `:775`, `:812`, `:1058`, `:1106`, `:1145` and every one
  of those paths dies. If nothing goes red, the regions are still reading a prop and the migration is
  incomplete.
- **M2 — the hook fails closed.** Delete the `if (!value) throw` guard from `useAgentRunCore`.
  **Expected red:** the outside-the-provider case in `agentRunCoreContext.test.tsx`.
- **M3 — the value is not captured once.** Wrap the `runCore` assembly in
  `useMemo(() => ({ … }), [])`. **Expected red:** the workspace suites — a stage that never advances
  in the region UI. **If this does NOT go red, say so in the report and do not paper over it**: it
  means no unit test observes a core field changing through a region, and criterion 5 is then held by
  reading and by the §3.5 test alone. That is an honest, reportable gap.
- **M4 — the anti-redrill guard binds.** Re-add `readonly stage: AgentRunStage;` to
  `AgentRunDecisionRegionProps` and `stage={stage}` at its call site. **Expected red:** the §3.5
  anti-redrill assertion, naming `stage`. (`tsc` will not catch this — an unused-but-supplied prop is
  legal — which is precisely why the guard exists.)
- **M5 — per-region isolation.** Delete `<AgentRunStatusPanel` from `AgentRunStreamRegion.tsx`.
  **Expected red:** `AgentRunStreamRegion.membership.test.ts` **only**. The Intake and Decision
  membership files must stay green. This is the mutation that proves the split is real and not
  cosmetic.
- **M6 — ownership over code still binds.** Add a *code* occurrence of `<RunCheckpointList` to
  `AgentRunIntakeRegion.tsx` (e.g. inside a `{false ? … : null}` branch). **Expected red:**
  `AgentRunDecisionRegion.membership.test.ts` with `"<RunCheckpointList has unexpected production
  owners"`.
- **M7 — ownership over prose no longer fires (the deliberate change).** Put `<RunCheckpointList`
  inside a `/* … */` comment in `AgentRunIntakeRegion.tsx`. **Expected GREEN.** M6 and M7 are a pair:
  alone, M7 could be satisfied by a scanner that has stopped scanning. Run them in that order and
  report both.
- **M7b — the comment-blanker does not over-blank.** M6/M7 prove the scanner still sees code and no
  longer sees comments; neither proves it stops at the *comment's* boundary. Put a marker inside a
  **string literal** in a region file — e.g. `const label = '<RunCheckpointList';` in
  `AgentRunIntakeRegion.tsx` — where the existing matrix does not grant that file ownership.
  **Expected red:** the exact-owner assertion at `:98-101`, because a string literal is code and must
  still count as ownership. **If this goes GREEN the blanker is eating more than comments** — that is
  a defect in your stage-1 rewrite, not an acceptable result: fix the blanker and re-run M6, M7 and
  M7b as a set. Restore byte-identically afterwards.
- **M8 — the parent's cross-file pins survive.** Swap the `<AgentRunStreamRegion` and
  `<AgentRunDecisionRegion` mounts in `AgentRunWorkspace.tsx`. **Expected red:**
  `AgentRunWorkspace.regions.test.ts`'s index-order assertion (`:119-124`).
- **M9 — the class-C parent pin survives.** Delete `data-automation-workspace-host="true"` from the
  `<section>`. **Expected red:** `'keeps the workspace root as an automation keymap boundary'`
  (`:181-185`).
- **M10 — the ten-space pin is still live.** Re-indent the `<section>`'s `className` ternary by two
  spaces. **Expected red:** the `presentation === 'workspace'\n {10}` regex (`:189-191`). This is the
  mutation that proves §3.3's mounting choice was necessary rather than superstitious.

**Beware the equivalent mutant.** If M5 or M6 survives because another assertion in the same file
already covers it, neutralise the covering assertion too and re-run, or the guard is not proven
independently.

**What this proof does NOT establish — state these as non-claims in the report:**

- It does not prove the context is behaviour-neutral in the browser beyond what
  `npm run test:e2e:agent-run` and the workspace Vitest suites drive. Anything those do not exercise
  was **reviewed, not tested**; say which category each region falls into.
- It does not prove the fresh-per-render value costs nothing at runtime. The argument in §1.3 is
  structural (no consumer is memoised), not measured. Nobody profiled it, and this lane does not.
- It does not prove that ten fields is the right membership. It proves those ten were already
  triplicated. The eleventh-field question is open by design.
- A green suite after the comment-strip proves nothing about the strip. **Only the M6/M7 pair does.**
  Do not present the green run as the proof.
- It says nothing about whether the seam actually makes a future lane cheaper. That is a claim only
  Round 2 can settle, and the report should say so rather than asserting it.
- Green `test:e2e:agent-run` says nothing about the `shipped` / `live` / `agentic` Playwright configs.
  They are separate configs and were not run.

## 8. Risks / known failure modes

1. **The ten-space class-C pin.** Wrapping the `<section>` root instead of the conditional turns
   `:189-191` red for a whitespace reason, and the tempting fix is to edit the regex. §3.3 exists for
   this; M10 is its proof.
2. **The membership files poison their own scanner.** If AX0's rewritten walker admits `.test.ts`,
   every `*.membership.test.ts` becomes a production owner of every marker it declares and the suite
   is red before you write a line of the seam. Criterion 10 is a **precondition**, not a checkbox.
3. **`tsc` will not catch a half-migration.** Removing a prop from the interface but leaving
   `stage={stage}` at the call site is a type error; leaving the prop *on* the interface while also
   reading the context is not. The §3.5 anti-redrill guard and M4 are the only detectors.
4. **Unused type imports after the migration.** Each region loses up to six type imports
   (`AgentRunSourceV1`, `PendingPlanReview`, `FocusHandoffs`, `AgentRunStage`, …). Some remain in use
   by other props; some do not. Let `npm run lint` tell you, and do not delete an import that another
   prop still needs.
5. **The identity temptation.** The first person to see a fresh object in a context value will want to
   `useMemo` it. §3.1 forbids it, `docs/agents/e2e-discipline.md:115-117` says why, and M3 is the
   experiment. If M3 does not go red, that temptation is *unguarded* — report it as a gap.
6. **AX0 rebase drift.** Every `AgentRunWorkspace.tsx` line number here is pre-AX0. AX0 deletes hooks
   from the body and moves `rollbackContext` (`:7398`) into `useRunRewind.ts`. Re-derive every anchor
   by `grep`; a line-number-driven edit will land in the wrong place silently.
7. **Marker-string contamination in the new test files.** The five membership files *are* full of
   marker strings, by design — which is safe only because they are `.test.ts`. Do not let a marker
   leak into `src/test/agentRunRegionMembership.ts` or into `agentRunCoreContext.ts`; both must be
   marker-free (criterion 8's grep is the check).
8. **A 212-line whitespace re-indent hides a real edit.** The provider wrap re-indents the whole
   region block. Review that hunk with `git diff -w` to confirm it contains *only* whitespace plus the
   two provider lines; anything else is an unintended change.
9. **The pre-existing e2e red.** If `test:e2e:agent-run` is red on your base, a decomposition landed on
   it is unattributable. §5 item 9 is a stop condition, not a judgement call.
10. **Scope creep into a slot registry.** Once the context exists, a registry looks like the natural
    next step. It is §3.2's rejected option and belongs to whichever later round can cite a real
    two-lanes-one-region need.

## 9. Report

Your closing summary must contain, concretely:

1. What you built, file by file, with the actual exported symbol names, and the measured props counts
   for the three regions before and after (expected 56/49/65 → 46/39/55; report what you actually get).
2. The verbatim walker filter line proving criterion 10, quoted from the post-AX0 tree.
3. The mutation log: M1-M10, each with the exact edit, the **verbatim** failure message (or, for M3
   and M7, the explicit statement of the green and what that does and does not prove), and confirmation
   that each restore left `git diff` empty.
4. The criterion-11 evidence: the two ordered hook-call lists and their diff, and the sorted
   `aria-*` / `role` / `data-testid` diff.
5. Gate numbers, not adjectives: Vitest file and test counts; lint error **and warning** counts before
   and after (33 is the ceiling and must not grow); the four bundle figures with headroom, before and
   after; the `test:e2e:agent-run` pass count at the base and at the tip.
6. Every deviation you recorded as a dated blockquote in this file (rule 4).
7. Every non-claim from §7, restated in your own words.
8. The `PLAN.md` paragraph the orchestrator should apply, under the heading form
   `## Agent-experience AX2 — The region seam (2026-08-27) ✅`, including: the note that IMP61D's
   AC-14 marker-in-a-comment landmine is retired for future lanes by §3.4; the ADR-0047 contradiction
   between `PLAN.md:10068` and the north star's Frontier reservation; and IMP61D's stale
   `:5049`/`:5745` eslint-disable citations (now `:5303`, `:6001`).
9. Anything you deliberately did not do, and why. **A lane that lands §3.1 + §3.3 cleanly and stops
   before §3.4 with the membership split unstarted is a success**; a half-split membership suite is
   not. Say which you did.

---

> **DEVIATION (implementation, 2026-08-27): post-AX0 line drift, re-derived before editing.**
> `AgentRunWorkspace.tsx` is **7,831 lines** at this lane's branch point (e76b46df), not 8,060; AX0's
> extractions moved every anchor below the state block. As found by grep before the first edit:
> `return (` at `:7527`; the `<section>` root at `:7528`; the ten-space class-C ternary pair at
> `:7532`/`:7533` (spec said `:7761`/`:7762`); the interactive-s conditional at `:7588` (spec `:7817`);
> the region mounts at `:7607` (Intake), `:7665` (Stream), `:7716` (Decision) (spec `:7836`/`:7894`/
> `:7945`); and the two `eslint-disable` comments at `:5281` and `:5887` — they drifted a third time,
> past both IMP61D's `:5049`/`:5745` and this spec's corrected `:5303`/`:6001`. Neither was touched.
> The ten-prop table and the 56/49/65 counts survived contact exactly; after migration the interfaces
> hold 46/39/55 fields as predicted.

> **DEVIATION (implementation, 2026-08-27): `expectOwnedMounts` grew a `markers` parameter, and the
> primary-action owner override moved to the Intake membership file.** §3.4 orders the shared scanner
> (`src/test/agentRunRegionMembership.ts`) to be marker-free, but the original `expectOwnedMounts`
> special-cases the literal `'data-agent-run-primary-action'` to swap in `PRIMARY_ACTION_OWNERS`.
> Keeping that special case in the shared module would have quoted a marker there. The helper is now
> `expectOwnedMounts(expectedPath, markers)` where a marker is either a string (owner = the declaring
> region) or `{ needle, owners }`; `AgentRunIntakeRegion.membership.test.ts` declares the
> primary-action marker with the explicit three-owner list imported from the shared module. Assertion
> semantics and both message strings (`… belongs in …`, `… has unexpected production owners`) are
> preserved character-for-character.

> **DEVIATION (implementation, 2026-08-27): §4 gained `src/lib/automation/agent/agentRunRollback.test.ts`,
> append-only, by orchestrator authorization.** S4's human-gesture-isolation walker takes every
> `.ts`/`.tsx` under `src/` with **no test exclusion** (`agentRunRollback.test.ts:664-671`), and its
> matcher includes `RunRollbackControl|RunCheckpointList` — so the new
> `AgentRunDecisionRegion.membership.test.ts`, which must quote both markers, trips the allowlist as an
> "unexpected rollback reference". The spec missed this reader. The orchestrator verified the trap and
> authorized a single append-only entry with an IMP61D-AC-5-style justification (the exact precedent is
> the regions suite's own entry in that allowlist). Nothing else in the file changed; both directions
> are mutation-proven (entry removed → red naming the file; a stranger file quoting a marker → red).

> **DEVIATION (implementation, 2026-08-27): the §3.5 anti-redrill call-site check is scoped to the
> region-mount slice, not the whole parent.** `stage={stage}`, `statusCode={statusCode}`,
> `activeRunSource={activeRunSource}` and `focus={focus}` legitimately remain at non-region call sites
> (`AgentRunPreRunChrome`, `AgentRunWorkspaceOverlays`, `AgentRunReceiptRegion`,
> `AgentRunHistoryRegion`, `AgentRunAuxiliaryRegions`) — those surfaces are outside the seam by §3.2.
> The guard therefore slices the workspace source from `<AgentRunIntakeRegion` to
> `<AgentRunReceiptRegion` (both anchors asserted present) and forbids `field={field}` inside that
> slice only, alongside the interface half over the three region files.
