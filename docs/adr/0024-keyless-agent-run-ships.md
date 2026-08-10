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
existing two exclusions in form and rationale. A visitor who never opens Agent
Run downloads **zero** additional bytes. A visitor who opens it once has it
runtime-cached by the service worker's existing same-origin GET path and keeps
it offline thereafter. Offline-before-first-open degrades to the ordinary
"not cached" path — an honest, visible failure, never a silent one.

### 4. The bundle budget splits to match

`TOTAL_JS_GZIP_BUDGET_BYTES` currently fences one undifferentiated total. It
becomes two budgets answering two different questions:

- **`PRECACHED_JS_GZIP_BUDGET_BYTES = 1050 kB`** — unchanged in value and
  meaning: what every visitor downloads at install. Agent Run must not enter
  it, and the install-precache guard fails if an `agent-lazy/` asset appears
  in the manifest.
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

## Consequences

- Agent Run becomes reachable by every user of a production build, keylessly,
  with no backend — the project guardrail is untouched because the shipped
  path makes no network request at all.
- The provider path's exposure is *unchanged*: still dev-server-only, still
  credential-gated, still absent from build output. This ADR ships capability,
  not reach.
- Install weight is unchanged for visitors who do not open Agent Run.
- Two budgets must be kept honest instead of one; `check-bundle-budget.ts`
  reports both, and an `agent-lazy/` asset in the precache manifest is a hard
  failure with a named remedy.
- The keyless experience becomes the *shipped* experience, which raises the
  bar on the local planner's two-recipe lexicon: it is now the product, not a
  test harness. Widening it is in scope for this round.
