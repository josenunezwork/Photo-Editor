# ADR 0024: Keyless Agent Run Ships

## Status

Accepted. This ADR amends **ADR 0004 (Agent Runs)**, whose dev-server-only
posture was written when Agent Run could do nothing without a Gemini
credential. That premise expired: after IMP20–23 the provider-free local
planner proposes operation-named plans and executes them click-free, entirely
on-device. This ADR ships that keyless capability in the production build and
keeps every provider path dev-only, unchanged.

## Context

Measured on `84522de` before any code was written:

- **The feature is unreachable in production.** `vite.config.ts:172` defines
  `__LOCAL_AGENT_RUNS__` as `command === 'serve' && localAgentRunsEnabled`. A
  build always resolves it to `false`, so the five consuming sites
  (`AppShell.tsx:113`, `MenuBar.tsx:122` and `:3279`,
  `AutomationPanel.tsx:114`, and the history panel's gated surfaces) tree-shake
  the whole workspace away. No user of a hosted or PWA build can open Agent
  Run. Four improvement rounds of work sit behind a switch only a developer
  running `npm run dev` with two environment variables can flip.
- **It is not free.** Forcing the define true in a standalone build measured
  **1267.94 kB gzip total, against a 1050 kB budget** — `+235.18 kB`, an
  overrun of 217.94 kB. `AgentRunWorkspace-*.js` alone is 183 kB gzip. Entry
  (295.41/340) and boot (493.86/520) are unaffected: the workspace is already
  correctly lazy behind `React.lazy`.
- **Lazy is not the same as free.** `buildPrecacheManifest`
  (`scripts/sw-build.ts:64`) appends *every* emitted asset, so all 43 JS chunks
  — lazy ones included — are warmed into Cache Storage by the service worker's
  install handler. Shipping Agent Run naively would charge every visitor the
  full 235 kB at install, whether or not they ever open it.
- **The repo already solved this exact problem twice.** The same function
  excludes `raw-wasm/` (ADR 0011's RAW decoder) and `litert-wasm/` (the LiteRT
  segmentation runtime) from precache, noting that "the service worker's
  existing same-origin GET path runtime-caches it after first use" and that
  "the dedicated segment keeps the policy stable across hashes."

## Decision

### 1. Split the flag

`__LOCAL_AGENT_RUNS__` conflates two unrelated questions. Replace it with:

- **`__AGENT_RUNS__`** — does the Agent Run *UI* exist in this artifact? A
  normal build-time constant, **default true**, independent of `command`.
- **`__LOCAL_AI_COMPANION__`** — may this artifact reach the local companion
  route? Unchanged semantics: `command === 'serve' && GIMPSHOP_LOCAL_AI=1`,
  always false in a build.

Every provider/companion transport stays behind the second flag and must
remain absent from production output. A build ships the local planner path
only: no network request, no credential, no companion, no backend.

### 2. A stable on-demand segment

Agent Run's lazy chunks are emitted into a dedicated **`agent-lazy/`** output
segment, exactly as `raw-wasm/` and `litert-wasm/` are. Hashed filenames still
change per build; the segment does not, so the precache policy is stable.

### 3. Excluded from install precache, runtime-cached on first use

`buildPrecacheManifest` gains `isOnDemandAgentRunAssetPath`, matching the
existing two exclusions in form and rationale. The feature *body* — 195.65 kB
gzip — leaves the install path entirely (see §Measured outcome for the part
that does not). A visitor who opens it once has it
runtime-cached by the service worker's existing same-origin GET path and keeps
it offline thereafter. Offline-before-first-open degrades to the ordinary
"not cached" path — an honest, visible failure, never a silent one.

### 4. The bundle budget splits to match

`TOTAL_JS_GZIP_BUDGET_BYTES` currently fences one undifferentiated total. It
becomes two budgets answering two different questions:

- **`PRECACHED_JS_GZIP_BUDGET_BYTES`** — what every visitor downloads at
  install. The install-precache guard fails if an `agent-lazy/` asset appears
  in the manifest. Set to 1050 kB when this ADR was written and **repriced to
  1080 kB at integration**; see §Measured outcome.
- **`ON_DEMAND_JS_GZIP_BUDGET_BYTES = 300 kB`** — a real ceiling on the
  on-demand segment, so "it's lazy" cannot become a licence for unbounded
  growth. Today's measured 235 kB leaves deliberate headroom, not slack for
  a second feature to hide in.

The shape guard's entry/boot fences are unchanged and still apply.

## Options considered

**Raise the total budget to ~1300 kB and precache Agent Run.** Fastest, one
constant, ships this week. Rejected: it taxes every visitor — including the
majority who open the editor to crop a photo — with 235 kB for a feature they
never touch, and it inverts the precedent the repo set for RAW and LiteRT.

**Ship only behind a build-time opt-in flag (off by default).** Rejected as
the primary answer: it reproduces the exact defect this ADR exists to fix, one
level out. A feature nobody can reach by default is not shipped.

**Shrink `AgentRunWorkspace` below the existing headroom first.** 17 kB of
headroom against a 235 kB feature is not a gap shrinking can close. A
shrink pass is worthwhile on its own merits and runs in this round, but it is
not a shipping strategy.

## Measured outcome (recorded at integration, amends §Decision 3–4)

The decision above predicted that excluding `agent-lazy/` from the install
precache would cost non-users **zero** additional bytes. Measured on the
integrated branch, that is **not true**, and this section records the real
number rather than leaving the claim standing.

| | gzip |
| --- | ---: |
| Baseline, Agent Run absent from the build | 1032.76 kB |
| Shipped, after integration | **1065.21 kB** |
| Install cost of shipping Agent Run | **+32.45 kB** |
| Feature body moved to `agent-lazy/` (not installed) | 195.65 kB |

The +32.45 kB decomposes into two parts, both traced to live import chains
with no dead code remaining:

- **~7 kB genuinely shared code.** Agent protocol and procedure-policy modules
  that a *precached, non-agent* consumer also imports — chiefly
  `agentRunProtocol.ts` (reached from `project/jobs/interactiveRunCheckpoint.ts`
  and the `procedure/` family). Shared code cannot be excluded from precache
  without breaking offline for the consumer that shares it.
- **~25 kB chunk-fragmentation cost.** Carving a 190 kB feature out of
  Rollup's automatic chunking pool repartitions the ~9 MB of unrelated library
  code left behind into more, smaller chunks, which gzip less efficiently
  together. This is the same physics the repo's bundle playbook already
  records: splitting relocates bytes and adds per-chunk overhead; it never
  shrinks their sum.

Two alternatives were measured and rejected. **Content-based routing** (ask
"is every module in this chunk agent-owned?" and leave `manualChunks`
untouched) gives **1246 kB precached** — far worse, because without the force
Rollup merges agent modules into chunks shared with precached consumers.
**Further splitting** costs ~0.34 kB gzip per additional chunk, so it adds more
than it recovers. **5.8 kB was recovered** by deferring
`procedureSkillInstantiation` behind a dynamic import at its call site: its
admission-policy graph was statically reachable from an eager panel but only
*runs* when a person redeems a saved skill.

`PRECACHED_JS_GZIP_BUDGET_BYTES` is therefore repriced 1050 → **1080 kB**
against the measured 1065.21, with the derivation recorded at the constant.
This is a deliberate, owner-approved install-weight regression of ~3%, accepted
because it is what makes four improvement rounds of Agent Run reachable by any
user at all. It is not a licence for further growth: the constant carries a
"do not raise again without the same measured justification" note, and the
on-demand fence is unchanged.

## Consequences

- Agent Run becomes reachable by every user of a production build, keylessly,
  with no backend — the project guardrail is untouched because the shipped
  path makes no network request at all.
- The provider path's exposure is *unchanged*: still dev-server-only, still
  credential-gated, still absent from build output. This ADR ships capability,
  not reach.
- Install weight rises **+32.45 kB gzip (~3%)** for every visitor, including
  those who never open Agent Run — see §Measured outcome. The 195.65 kB
  feature body is genuinely on-demand; the tail is shared code and
  fragmentation that cannot be excluded without breaking offline for the
  non-agent consumers that share it.
- Two budgets must be kept honest instead of one; `check-bundle-budget.ts`
  reports both, and an `agent-lazy/` asset in the precache manifest is a hard
  failure with a named remedy.
- The keyless experience becomes the *shipped* experience, which raises the
  bar on the local planner's two-recipe lexicon: it is now the product, not a
  test harness. Widening it is in scope for this round.

## Amendment (2026-08-13): the honest ceiling is a partition, not a veto

Before this amendment, one unsafe term anywhere vetoed the whole goal: the
unsafe-shape check ran over the entire goal before any matching, so "warm it
up and crop it square" refused *everything*, including the warm clause the
planner serves. That veto was written when the planner had no clause
machinery. ADR 0027 built exactly that machinery (the closed segmentation
grammar and per-clause single-intent matching) and explicitly deferred
partition to this amendment.

### Decision

On a goal that is not fully served by an existing path (single intent,
composite recipe, or ADR 0027 synthesis), the planner segments the goal under
ADR 0027's **unchanged** closed grammar and classifies every clause
independently with the **unchanged** single-intent matcher:

- **supported** — the clause matches exactly one intent at a unique top score;
- **unsupported** — the clause is `unmatched` or `ambiguous`;
- **unsafe** — the clause contains a term from the closed
  `AGENT_LOCAL_PLANNER_UNSAFE_TERMS_V1` table.

If at least one clause is supported AND at least one is not, the planner emits
the ordinary plan-proposal for the supported clauses — the same observe-step
prefix, expectation templates, plan-card decision, drift matching, and
byte-unchanged execution policy as an ADR 0027 synthesized plan — **plus a
machine-readable remainder** listing every unserved clause.

### The remainder's shape (the UI lane's contract)

The remainder travels on the plan-proposal turn as a sibling of the envelope,
exactly as `localIntent` already does — never inside the wire envelope, so the
closed protocol grammar is byte-unchanged and needs no version bump:

```ts
// on AgentLocalPlannerTurnV1, kind 'turn', plan-proposal turn only
unservedClauses?: readonly {
  text: string;   // trimmed OPERATOR-AUTHORED clause substring, as typed
  reason: 'unmatched' | 'ambiguous' | `unsafe-term:${term}`;
}[];
```

`text` is always a substring the operator typed — the planner has no model
text anywhere. `reason` is a closed vocabulary: the `unsafe-term:` suffix is
always a member of the closed unsafe-terms table (pinned by test), so the
whole reason space is finite and enumerable.

### What this amendment does NOT change

- **Nothing new executes.** The remainder is display-only operator text: an
  unsafe clause can never become a step (only `matched` clauses enter the
  supported list, and the per-clause matcher puts `unsafe-shape` ahead of
  `matched`), and the supported clauses run through the identical human plan
  decision and execution-policy gates as before. Partition grants no
  operation, argument, class, or authority.
- **Zero supported clauses → today's refusals, unchanged.** The whole-goal
  veto, `goal-unmatched`, `goal-ambiguous`, and ADR 0027's synthesis refusals
  all stand byte-identical when partition does not apply.
- **Fully-supported goals → ADR 0027 synthesis, untouched.** Partition is
  tried only after synthesis fails, so an all-supported multi-clause goal
  produces the identical turn it did before, with no remainder field.
- **Single-clause goals keep all existing behavior byte-identical** — one
  clause can never be both supported and unserved.
- **No new refusal or summary codes.** The one cap interaction (more than
  seven *supported* clauses in a mixed goal) reuses the existing honest
  `goal-too-many-steps` code; unserved clauses are text, not steps, and never
  count against the cap.
- **No wire change.** The plan-proposal grammar, envelope fields, budgets,
  and every consent surface are untouched.

### Follow-up owed (UI lane)

The receipt must eventually carry the remainder so "partially done" can never
read as "done" in the run's durable record — the plan card and receipt
rendering of `unservedClauses` is the UI/workspace lane's follow-up, not this
amendment's code.
