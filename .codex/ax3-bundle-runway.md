# AX3 — Bundle runway: reserve the roots before the program emits a byte

**Written 2026-08-27 by the planning session (Claude), for implementation by Codex.**

The Agent Experience program is thirty-four lanes wide and has, by measurement,
**19.6 kB gzip of Agent-chunk headroom** and **0.34 kB of install-precache headroom**
(`.codex/north-star-agent-experience.md` §3.1, from `PLAN.md:10059-10062`). Thirty features do not
fit in nineteen kilobytes. The program's answer, stated in its own north star, is *sub-segmentation,
not budget raises* — and the precedent is written into the gate itself: the Designer Team program
reserved five `*-lazy/` roots before its lanes emitted anything, "so a lane's first heavy module
cannot reach install precache by default" (`scripts/check-bundle-budget.ts:485-486`).

**This lane is that reservation, and nothing else.** It emits no feature bytes, ships no UI, and —
this is the point — **raises no fence**. What it buys is *attribution*: when the Agent on-demand
gate goes red in Round 3, the failure message must name which AX family spent the kilobyte, not just
that Agent Run got bigger. Today it cannot: every AX byte would land either in `agent-lazy/` (one
undifferentiated 300 kB pool) or, worse, in `assets/` — install-precached, where 0.34 kB of headroom
means the *second* module to land there turns the gate red for a reason that has nothing to do with
the lane that landed it.

The second thing this lane buys is a **per-lane byte contract**: a short, citable paragraph that
tells every later AX spec how to measure its own cost and which root it belongs in. That contract is
the deliverable other AX specs will quote verbatim; the roots are just the machinery that makes it
enforceable.

There is a third thing, and it is the finding that most changes the program's shape. The non-Agent
on-demand aggregate — the budget a naively-added `*-lazy/` root would charge to — measures
**214.26 / 220 kB, i.e. 5.74 kB of headroom**, *less than a third* of the Agent budget's. It is also
shared with the Designer Team program, whose five reserved roots are still empty. Putting AX bytes
there would hand two independent programs one fence neither orchestrator can see the other spending.
§3 charges the AX roots to the Agent budget for exactly that reason.

## Binding lane rules (these override anything below them)

1. **READ FIRST**, in this order: `AGENTS.md` (especially the bundle guardrails at `:426-443`), then
   `.codex/north-star-agent-experience.md` §3.1 / §7, then `docs/agents/bundle-audit.md`, then
   `docs/agents/spec-authoring.md`. Where this spec and `AGENTS.md` disagree, `AGENTS.md` wins, you
   stop, and you say so in your report.
2. **Do NOT edit `PLAN.md`.** The orchestrator writes every `PLAN.md` entry. Put the paragraph you
   would have written into your final report, in the
   `## Agent-experience AX3 — <title> (<date>) <emoji>` heading form the north star §7 names.
3. **Do not touch any file outside §4 File ownership.** Four Round-0 lanes run in parallel; the
   ownership list is how their branches merge without conflicts.
4. **Spec-then-falsify.** Every `file:line` below was read against the working tree at `main` @
   `102fb644` on 2026-08-27 and **is still a hypothesis**. When one dies on contact, record it *in
   this file* as a dated blockquote —
   `> **DEVIATION (implementation, 2026-08-27): …**` — with the true `file:line` and what you built
   instead. Do not silently build the specced design anyway; do not silently substitute your own.
5. **Never weaken a fail-closed test to make it pass.** This lane's entire subject matter is
   fail-closed registries (`findUnmeasuredJavaScriptOutputs`, the precache membership guard, the
   static-import boundary). Every one of them must end this lane *stricter or identical*, never
   looser.
6. **Never delete an `eslint-disable` comment.** Several in this tree carry hand-written
   justifications.
7. **RAISE NO BUDGET NUMBER.** Not `ENTRY`, not `BOOT`, not `PRECACHED`, not `ON_DEMAND`, not
   `NON_AGENT_ON_DEMAND`, not the WASM fences. If you believe one must move, **stop and report it**
   with the measurement — raising a fence because a feature grew is the named anti-pattern
   (`AGENTS.md:435-443`, `check-bundle-budget.ts:72-96`), and this lane in particular has no feature
   to blame.
8. **Add no provider tool declaration** (north star §3.2). Nothing in this lane should come near
   `agentProviderTurn.ts`; if you think it does, you have misread the scope.

---

## 1. Evidence

### 1A — The five constants, and what each one fences

`const KB = 1000;` at `scripts/check-bundle-budget.ts:109`. kB = 1000 bytes everywhere, matching
vite's own report (`docs/agents/bundle-audit.md:7-9` warns that a silent `/1024` has published wrong
numbers into `PLAN.md` before).

```ts
export const ENTRY_GZIP_BUDGET_BYTES = 340 * KB;          // :110
export const BOOT_GZIP_BUDGET_BYTES = 522 * KB;           // :186
export const PRECACHED_JS_GZIP_BUDGET_BYTES = 1118 * KB;  // :187
export const ON_DEMAND_JS_GZIP_BUDGET_BYTES = 300 * KB;   // :188
export const NON_AGENT_ON_DEMAND_JS_GZIP_BUDGET_BYTES = 220 * KB; // :197
```

The comment block at `:30-52` states what each answers; `:68-70` states that `ON_DEMAND` "fences the
separately emitted Agent Run segment", and `:189-196` states that `NON_AGENT_ON_DEMAND` is
"an aggregate (rather than a feature-size exemption): a new first-use root has to be explicitly named
below and pays against the same fence", set against a **2026-08-17 baseline of 201.13 kB**.

### 1B — Measured today (by the planning session, against a stale `dist/`)

`dist/index.html` on this machine is dated **2026-08-21 17:03**, i.e. it predates `102fb644`,
`3ae66254`, and the IMP61C/E/F landings. Run verbatim, `npx vite-node scripts/check-bundle-budget.ts`
against that tree printed:

```
Bundle-size budget OK: entry index-ButJxxQ0.js 298.10 kB, boot 521.10 kB, install-precached 1117.32 kB,
on-demand Agent Run 276.90 kB, non-Agent on-demand 214.26 kB gzip
(budgets 340.00 kB / 522.00 kB / 1118.00 kB / 300.00 kB / 220.00 kB); shape guard clean.
```

**Treat those as indicative, not as your baseline.** The Agent figure in particular is stale:
`PLAN.md:10059-10062` records `280.40`/300 after IMP61C Half A, and `PLAN.md:10103` records
install-precache `1117.30`/1118 after IMP61E, while `PLAN.md:10059` records `1117.66`/1118 — i.e.
even `PLAN.md`'s two most recent entries disagree by 0.36 kB about the tightest budget in the repo.
**Measuring is the lane's first deliverable** (§3.1).

> Brief-level correction, recorded here because the lane will hit it: the orchestrator brief said the
> current non-Agent on-demand figure "is not recorded anywhere in `PLAN.md`". That is **false as
> stated** — `PLAN.md:9831` records `non-Agent on-demand 214.27/220`, `:9622` records `214.28/220`,
> and `:9236` records `214.30/220`. What is true is narrower and still worth fixing: **neither of the
> two most recent entries (IMP61C Half A at `:10059-10062`, IMP61E at `:10102-10103`) records it**,
> so the number has silently gone unquoted for the whole IMP61 round.

### 1C — Only ONE root is charged to the 300 kB Agent budget

`readBundleReport` reads exactly one directory for the Agent figure, `scripts/check-bundle-budget.ts:1093`:

```ts
const onDemandChunkGzipBytes = readChunkGzipBytes(resolve(dist, 'agent-lazy'));
const nonAgentOnDemandChunkGzipBytes = Object.fromEntries(
  NON_AGENT_ON_DEMAND_JS_ROOTS.map((root) => [root, readChunkGzipBytes(resolve(dist, root))]),
);
```

and `evaluateBundleBudget` fences them separately at `:925-943`. So **every `*-lazy/` root that is
not literally `agent-lazy` is charged to the shared 220 kB non-Agent aggregate**, whatever it is
named and whoever owns it. This is the single most consequential fact in the lane.

### 1D — The two reviewed registries a new root must join, and the DT0 precedent

`PRECACHE_ON_DEMAND_PATH_SEGMENTS`, `scripts/check-bundle-budget.ts:471-492`, sixteen entries. The
last five carry the precedent this lane copies, verbatim at `:485-486`:

```ts
  // Designer Team (DT0). Reserved before the lanes emit anything, so a
  // lane's first heavy module cannot reach install precache by default.
  'design-grammar-lazy/',
  'design-council-lazy/',
  'design-evaluators-lazy/',
  'design-substrate-lazy/',
  'design-delivery-lazy/',
```

`NON_AGENT_ON_DEMAND_JS_ROOTS`, `:494-515`, fifteen entries, with the doc comment: "Keep this exact
and reviewable: `readBundleReport` rejects an unknown `*-lazy/` directory so a manual-chunk typo
cannot quietly create an unmeasured exemption."

That rejection is `findUnmeasuredJavaScriptOutputs` at `:1046-1062`, and its allow-set is at `:1056`:

```ts
const measuredRoots = new Set(['assets', 'agent-lazy', ...(NON_AGENT_ON_DEMAND_JS_ROOTS as readonly string[])]);
```

An emitted root not in that set produces the fail-closed error at `:944-948` ("Unreviewed on-demand
output root(s): …"). **A reserved root that is registered in only one of the two lists is a latent
red gate**, not a partial reservation.

`scripts/chunk-policy.ts:93-99` holds DT0's reserved names, and `:143-145` maps name → root:

```ts
export function designerTeamOnDemandChunkRoot(name: string): string | null {
  return isDesignerTeamOnDemandChunkName(name) ? `${name}-lazy` : null;
}
```

The header at `:78-92` states the reasoning this lane inherits: "Eight lanes land in parallel, and
the default failure mode for a new heavy module is not a blown fence — it is landing in `assets/`,
where it joins the install precache silently and nobody notices until the next audit."

`vite.config.ts:358-390` is the routing ladder. DT0's root wins first, at `:369-370`:

```ts
const designerTeamRoot = designerTeamOnDemandChunkRoot(chunk.name);
if (designerTeamRoot) return `${designerTeamRoot}/[name]-[hash].js`;
```

The pin tests are exact-list equality, `scripts/check-bundle-budget.test.ts:748-749` (both lists
spelled out in full on one line each) and `:501-506` for `BOOT_FORBIDDEN_CHUNK_NAME_PREFIXES`.
`scripts/chunk-policy.test.ts:214-245` pins the DT names, the name→root mapping, the fail-closed
near-miss cases (`'design-grammar-extra'` → `null`), and a **cross-feature collision test** that
unions every other reserved-name registry. Any addition edits all of these.

### 1E — `scripts/sw-build.ts` does NOT know about the DT roots, and they are excluded by *omission*

This is a real finding and it changes the design. `buildPrecacheManifest` (`sw-build.ts:64-97`)
filters ten explicit predicates — `raw-wasm/`, LiteRT, `segmentation-lazy/`, `agent-lazy/`,
`lut-lazy/`, `provenance-lazy/`, `performance-lazy/`, `cull-lazy/`, `history-recorder-lazy/`,
`creative-studio-lazy/`, `project-mission-lazy/` (`:75-92`, predicates at `:99-181`). **There is no
`design-*` predicate anywhere in the file**, and `scripts/sw-build.test.ts` has no `design-` case
(grep returns hits only for `creative-studio-lazy`, at `:146`, `:160`, `:216-218`).

They stay out of the manifest anyway, because `vite.config.ts:150-159` enumerates only eight named
optional roots into `standalonePrecachePaths`:

```ts
const optionalRoots = {
  lut: emittedFiles(resolve(dist, 'lut-lazy')),
  provenance: emittedFiles(resolve(dist, 'provenance-lazy')),
  performance: emittedFiles(resolve(dist, 'performance-lazy')),
  cull: emittedFiles(resolve(dist, 'cull-lazy')),
  historyRecorder: emittedFiles(resolve(dist, 'history-recorder-lazy')),
  creativeStudio: emittedFiles(resolve(dist, 'creative-studio-lazy')),
  segmentation: emittedFiles(resolve(dist, 'segmentation-lazy')),
  projectMission: emittedFiles(resolve(dist, 'project-mission-lazy')),
};
```

A file under `design-delivery-lazy/` is never enumerated, so it never reaches the filter and never
reaches the manifest. The *outcome* is correct; the *proof* is accidental. And `vite.config.ts:146-149`
already states the standard this lane should meet, about `agent-lazy/`:

> Pass that root through the same pure manifest builder as every other emitted path so its
> deliberate on-demand exclusion is testable.

So AX3 enumerates **and** filters its four roots, and mutation-proves the filter (§7 M4). It does
**not** retrofit DT's roots — see §5.4.

### 1F — Two backstops that make a mis-registration loud, and one that is weaker than it looks

- **Precache membership**, `evaluatePrecacheManifest` at `:756-800`: any manifest URL starting with a
  reviewed segment produces "Install precache lists …, but … is fetched on first use … Filter it in
  scripts/sw-build.ts." This is what catches an enumeration added without a filter.
- **Static-import dependency**, `evaluatePrecacheStaticImportBoundary` at `:842-876`: an
  install-precached chunk may not *statically* `import` from an on-demand root. Its header at
  `:818-841` explains why the byte fences and the boot shape guard are both blind to that shape, and
  that the guard was written after turning `commandPaletteAgentOffer.ts`'s `await import()` into a
  static import produced "a fully green gate" over a broken first offline use. `parseStaticImportSpecifiers`
  at `:807-816` deliberately does not match `import("x")` — dynamic is the intended mechanism.
- **`BOOT_FORBIDDEN_CHUNK_NAME_PREFIXES`** (`:424-443`) is weaker than it reads. `readBundleReport`
  stores boot chunks as `basename(...)` (`:1070`, `:1075`), and the check at `:1030-1037` is
  `name.startsWith(prefix)`. A chunk emitted at `agent-lazy/agent-run-abc.js` has basename
  `agent-run-abc.js`, which no root prefix can match. The list is a real guard for `assets/`-resident
  chunk *names* (`icons-lazy`, `radix-lazy`) and is registry hygiene for the rooted entries. Add the
  AX roots for consistency, and **do not claim it as a proof** (§7 non-claims).

### 1G — Dead source pins fail the gate, so "reserve" cannot include a manualChunks pin

`SOURCE_PATH_PINS` (`:358-377`) unions `ENTRY_FORBIDDEN_SOURCE_PREFIXES`,
`BOOT_FORBIDDEN_SOURCE_PREFIXES`, and `MANUAL_CHUNK_SOURCE_PINS` from `vite.config.ts:204-297`;
`evaluateSourcePathPinExistence` (`:398-417`) errors on any pin matching no non-test source file, and
`check-bundle-budget.test.ts:92-94` runs it against the real repo. `sourceFilesUnder` (`:379-396`)
excludes `.test.`/`.spec.` files.

**Consequence, binding:** AX3 may reserve chunk *names* and output *roots*, but it may **not** add a
`MANUAL_CHUNK_SOURCE_PINS` entry, because the source files those pins would name do not exist yet.
DT0 did exactly this — `chunk-policy.ts` got five names at DT0; `vite.config.ts:253-262`'s
`design-delivery` pins only arrived with DT7's real files. Copy that.

### 1H — The precache cliff is where AX will actually die, not the Agent chunk

`PRECACHED_JS_GZIP_BUDGET_BYTES = 1118 * KB` against `1117.30`–`1117.66` measured: **0.34 kB**. The
comment at `:41-67` records that this number has been repriced four times, each with a measured
argument, and ends "Do not raise this again without the same measured justification."

Several AX features are hub-visible by design — AX18's cross-run review inbox, AX5's queued-brief
count, AX6's assignment list. Anything the Project Hub renders *before* Agent Run opens is
precache-charged, and a static edge from a precached chunk into an AX root is the exact regression
`:818-841` describes. The precedent for getting this wrong is in the file: `:55-67` records that
Rollup named a **boot-reachable** Jobs/checkpoint chunk `agentRunLimits`, the `agentRun*` prefix rule
hid it under `agent-lazy/`, and "an ordinary offline reload could fail before Project Hub mounted".
`docs/agents/bundle-audit.md:61-64` states the rule that came out of it: "A path name is a product
contract, not a substring heuristic."

*Unverified hypothesis, flagged as such:* that the durable Jobs/checkpoint database graph
(`src/lib/automation/project/jobs/database.ts`, `interactiveRunDatabase.ts`) is the right precached
host for hub-visible AX state. It is boot/precache-resident per `:55-67`, which is suggestive, but
this lane did not trace its importers and must not assert it. §3.5 phrases the contract so it does
not depend on the answer.

---

## 2. Authority

**No ADR. This is charter work, and the charter is unusually explicit.**

The north star's ADR schedule (§4) assigns **0058–0065** to AX, each to a named authority question:
the Assignment, cost disclosure, per-document review, segment consent, pre-authorized repair, region
briefs, goal composition, trust graduation. **None of them is a bundle decision, and AX3 must not
take one.** `0047-0053` are reserved for Frontier M2-M7; `0054` is released; `0055` is conditionally
IMP61D's; `0056`/`0057` are Accepted. AX3 mints nothing.

The positive charter:

1. `AGENTS.md:435-443` already *commands* the behaviour: "A new heavy or optional surface ships
   on-demand, not eager. Anything Pro-only, rarely opened, or large goes behind an on-demand segment
   (`PRECACHE_ON_DEMAND_PATH_SEGMENTS`) rather than into an eager import with a raised fence." AX3
   creates the segments that make obeying it possible; it does not decide anything new.
2. `AGENTS.md:431-433` sets the price of a constant change: "change its constants only with written
   justification". AX3 changes no constant, so it does not even owe that.
3. DT0 is the exact precedent, executed with no ADR: five reserved roots, no fence moved, "No fence
   number changes in DT0 (nothing is emitted into these chunks yet); the classes exist so the lanes
   cannot accidentally land in `assets/`" (`.codex/dt0-foundation.md:107-116`).

**One thing in this file's neighbourhood does want an ADR, and AX3 must not touch it.**
`check-bundle-budget.ts:98-103` records an open, deliberately-untaken decision: the Automation
panel's lazy chunk graph is still precached and is "worth roughly 27% of the precache budget", and
moving it on-demand "decides whether that surface works offline before a user has ever opened it,
which is a product promise for an app whose premise is running with no backend. That wants an ADR,
not a config edit." It is the single largest recoverable precache win in the repo and it is **out of
scope** (§5.1). Resist it.

---

## 3. The decision

> **DEVIATION (implementation, 2026-08-27):** §1B's indicative numbers were stale in a direction
> that matters. The lane's own baseline build at `main` @ `102fb644` measured **install-precached
> 1117.74 kB** (headroom **0.26 kB**, not the 0.34 kB the north star §3.1 and this spec's §1H
> carry, and not `PLAN.md:10103`'s 1117.30) and non-Agent on-demand **214.28 kB**. The Agent
> figure matched `PLAN.md` exactly at 280.40. The byte contract landed in
> `docs/agents/bundle-audit.md` §5 quotes the measured 0.26 kB with its measurement date rather
> than repeating the north star's 0.34.

### 3.1 Measure first — this is deliverable #1, not preamble

Before editing anything:

```bash
npm run build
npx vite-node scripts/check-bundle-budget.ts
```

Record **all five numbers verbatim from the gate's own output** (entry / boot / install-precached /
on-demand Agent Run / non-Agent on-demand), plus the WASM line and the precache line. Quote the line,
do not recompute (`docs/agents/bundle-audit.md:10-16`). Note that `npm run build` is exactly
`tsc -b && vite build` (`package.json:11`) and **does not run the budget gate**; there is no npm
alias for the gate, so the `npx vite-node` invocation must follow the build every time.

Repeat both commands at the end and report the before→after delta per budget. **The expected delta
is zero on every axis**, because nothing new is emitted. A non-zero delta on any axis is a finding to
report, not to absorb.

### 3.2 Reserve four roots — charged to the **Agent** budget

Reserved chunk names and their emitted roots, following the DT0 `name` → `${name}-lazy` shape:

| chunk name | root | holds (from the north star lane map) |
| --- | --- | --- |
| `agent-brief` | `agent-brief-lazy/` | intake: AX5 brief+queue, AX10 composition, AX13 attachments, AX14 region briefs, AX15 standing brief, AX16 scope pill |
| `agent-review` | `agent-review-lazy/` | decision: AX11 surfaces, AX18 review inbox, AX25 informed repair, AX33 touch review |
| `agent-project` | `agent-project-lazy/` | scale: AX17 fan-out, AX19 segment train, AX20 overnight shift, AX21 restore point |
| `agent-learn` | `agent-learn-lazy/` | learning: AX27 taste ledger, AX28 demonstration compiler, AX29 ghost run, AX30 critic bench, AX32 provenance |

**They are charged to `ON_DEMAND_JS_GZIP_BUDGET_BYTES` (300 kB), together with `agent-lazy`, as one
"Agent on-demand family".** The number does not move; the *set of directories summed against it*
grows from one to five.

Why, with the alternatives and their measurements:

- **Rejected — charge them to the 220 kB non-Agent aggregate** (the zero-code-change option, since
  adding a root to `NON_AGENT_ON_DEMAND_JS_ROOTS` does it automatically). Measured headroom there is
  **5.74 kB** (214.26/220, §1B), under a third of the Agent budget's, and the aggregate has grown
  13.13 kB from its 201.13 kB 2026-08-17 baseline (`:193-195`). Worse, it is shared with the Designer
  Team program's five *still-empty* reserved roots: two independent orchestrators would be spending
  one fence neither can see the other spend. Cross-program contention on a shared aggregate is
  strictly worse than intra-program contention on a fence one orchestrator owns.
- **Rejected — mint a new `AX_ON_DEMAND_JS_GZIP_BUDGET_BYTES` fence.** This is a budget raise wearing
  a new constant's clothes: total permitted bytes grow by declaration rather than by measurement. It
  is the "budget exemption by feature category" hole named at `:82-85` ("Pro does not count … a hole
  that widens, because every feature eventually finds a reason to be optional"), and it would make
  the program's honest 19.6 kB constraint disappear on paper without a single byte being saved.
- **Accepted — one family, one fence, four attributable roots.** The 300 kB fence keeps meaning
  "everything a visitor downloads because they opened Agent Run", which is what it has always meant
  (`:68-70`). AX gains no room and loses no honesty; what it gains is the gate naming the family that
  spent the kilobyte.

**Accept the consequence and say it in the report:** an AX root's growth can red-gate a lane that
only touched `agent-lazy`. That is contention by design — it is the mechanism that forces the
program to spend its 19.6 kB deliberately instead of first-come-first-served.

### 3.3 The nine registration points (all *suggested*; deviate with a recorded blockquote)

1. **`scripts/chunk-policy.ts`** — add, mirroring `:78-99` and `:143-145`:
   ```ts
   export const AGENT_EXPERIENCE_ON_DEMAND_CHUNK_NAMES = Object.freeze([
     'agent-brief', 'agent-review', 'agent-project', 'agent-learn',
   ] as const);
   export function isAgentExperienceOnDemandChunkName(name: string): boolean { … }
   export function agentExperienceOnDemandChunkRoot(name: string): string | null {
     return isAgentExperienceOnDemandChunkName(name) ? `${name}-lazy` : null;
   }
   ```
   Carry a header comment stating the DT0 sentence in AX's terms: reserved before the lanes emit
   anything, so a lane's first heavy module cannot reach install precache by default, and one root
   per family so the auditor can attribute a move to a *family* rather than to "the agent work".
2. **`vite.config.ts` chunkFileNames** (`:358-390`) — add the AX root check beside DT0's at `:369-370`,
   **before** the `isAgentRunChunk` ternary, and keep it fail-closed by returning `null` for unknown
   names so they fall through to the existing guards.
3. **`vite.config.ts` optional-root enumeration** (`:150-159`) — enumerate all four roots so their
   exclusion is *proven* rather than accidental (`:146-149`'s own stated standard, §1E).
4. **`scripts/sw-build.ts`** — one predicate per root (`isOnDemandAgentBriefAssetPath`, etc.,
   matching the `:143-181` shape exactly, including the `\\`→`/` and leading-`./` normalisation), four
   `continue` lines in `buildPrecacheManifest` (`:75-92`), and four optional keys on
   `standalonePrecachePaths` (`:196-215`). *Suggested simplification, take it only if it stays
   fail-closed and every existing predicate keeps its own exported identity:* one shared
   `isOnDemandAgentExperienceAssetPath` over an exact root list. Four separate predicates match the
   file's grain; either is acceptable if §7 M4 goes red.
5. **`check-bundle-budget.ts` — `AGENT_ON_DEMAND_JS_ROOTS`** — a new exported list
   `['agent-lazy', 'agent-brief-lazy', 'agent-review-lazy', 'agent-project-lazy', 'agent-learn-lazy']`,
   with the reservation comment.
6. **`check-bundle-budget.ts` — `readBundleReport`** (`:1093`, `:1144`) — read every family root.
   *Suggested shape, mirroring the non-Agent field exactly:* change
   `BundleReport.onDemandChunkGzipBytes` to `Record<string, Record<string, number>>` keyed by root,
   loop `readSources(root, …)` per root, and flatten in `evaluateBundleBudget` (`:925-933`) and in
   `run()` (`:1301`). This changes exactly one existing test literal
   (`check-bundle-budget.test.ts:254`, `{ 'agent-run-abc.js': 301 * KB }` →
   `{ 'agent-lazy': { 'agent-run-abc.js': 301 * KB } }`); `cleanReport`'s `{}` default at `:164`
   type-checks unchanged. The over-budget message must name the per-root breakdown, so the failure
   text answers "which family?" without a second command.
7. **`check-bundle-budget.ts` — `findUnmeasuredJavaScriptOutputs`** (`:1056`) — the allow-set becomes
   `new Set(['assets', ...AGENT_ON_DEMAND_JS_ROOTS, ...NON_AGENT_ON_DEMAND_JS_ROOTS])`. Missing this
   is a latent red gate the day a lane first emits (§1D).
8. **`check-bundle-budget.ts` — `PRECACHE_ON_DEMAND_PATH_SEGMENTS`** (`:471-492`) — four entries with
   trailing slashes, under an `// Agent Experience (AX3). Reserved before the lanes emit anything…`
   comment. **`BOOT_FORBIDDEN_CHUNK_NAME_PREFIXES`** (`:424-443`) — four entries, registry hygiene
   only (§1F).
9. **`check-bundle-budget.ts` — the CLI report** (`:1349-1355`) — keep printing one Agent figure (now
   the family sum) and append the non-empty per-root breakdown, so `PLAN.md` entries can quote one
   line and still attribute. **Do not** change the five budget numbers printed alongside it.

> **DEVIATION (implementation, 2026-08-27):** item 9 as specced ("append the non-empty per-root
> breakdown" to the OK line) would have changed the gate's green line on every run from day one —
> today exactly one family root (`agent-lazy`) is non-empty, so the appended breakdown would
> restate the family sum while breaking the long-quoted single-figure line shape that `PLAN.md`
> entries diff against each other. Implemented instead: the OK line appends
> `[root A kB, root B kB, …]` **only when more than one family root is non-empty** — i.e. exactly
> when attribution adds information — and the *over-budget error* always names the per-root
> breakdown (criterion 5). The closing gate line is therefore byte-identical in shape to the
> baseline's, which is also what makes criterion 1's zero-delta check readable.

**Deliberately NOT done, and why:**

- **No `MANUAL_CHUNK_SOURCE_PINS` entry.** Dead pins fail `evaluateSourcePathPinExistence` (§1G).
  The first lane to emit into a root adds its own pins — that is part of the byte contract below.
- **No `ENTRY_FORBIDDEN_SOURCE_PREFIXES` / `BOOT_FORBIDDEN_SOURCE_PREFIXES` entry.** Same reason:
  those are also `SOURCE_PATH_PINS`, and `src/…/agentBrief/` does not exist.
- **No fifth root "just in case".** Four families cover all thirty-four lanes in the north star §5
  map. A lane that genuinely needs a fifth must escalate — which is the *point* of a closed registry.
- **No manual chunk grouping rules** (the `manualChunks` body at `:396-...`). Grouping is a
  per-lane decision made against a measurement; guessing it now would pin bytes into shapes no one
  has measured.

### 3.4 Prove the routing end-to-end with a probe that is reverted

Reserved roots share one weakness: **nothing emits into them, so `npm run build` cannot prove the
routing works.** DT0 shipped with that gap. Close it, without shipping a byte:

1. Create a temporary throwaway module and a dynamic import that reaches it.
2. Add a temporary `manualChunks` line returning `'agent-brief'` for it.
3. `npm run build && npx vite-node scripts/check-bundle-budget.ts`.
4. Confirm: `dist/agent-brief-lazy/` exists and contains the chunk; the gate is green; the chunk is
   **absent** from `dist/precache-manifest.json`; the Agent on-demand figure grew by the probe's size
   and the non-Agent figure did **not**.
5. **Revert both temporary edits byte-identically**, rebuild, re-run the gate, and confirm the five
   numbers return to the §3.1 baseline. Record the `sha256` of each reverted file.
6. Report the probe's measured output path and size. That number is also the program's first real
   data point on per-chunk overhead for an AX root.

Repeat for at least one more root if the first reveals anything surprising; one root proves the
ladder, and the registry tests prove the other three are registered identically.

### 3.5 The per-lane byte contract — the deliverable other AX specs cite

Land this as a new section of `docs/agents/bundle-audit.md` (suggested: `## 6. The AX per-lane byte
contract`, before the existing Reporting section, renumbering it). Every later AX spec quotes it by
reference. Wording is the implementer's; these seven points are binding.

1. **Measure, twice, and quote the gate.** `npm run build` then
   `npx vite-node scripts/check-bundle-budget.ts`, before your first edit and after your last. Report
   all five numbers and the delta on each. "I did not add much" is not a measurement.
2. **The program's arithmetic, stated once so nobody has to rediscover it.** ~19.6 kB gzip of Agent
   on-demand headroom across ~30 remaining lanes is **~0.65 kB per lane**. Most AX lanes must be
   byte-neutral or negative. A lane measuring **> 2 kB** stops and escalates to the orchestrator
   before landing; it does not raise a fence, and it does not quietly spend a neighbour's share.
3. **Choose your root by who fetches the module, never by which lane you are.**
   - Reached only after the Agent Run workspace is open, and internal to it → `agent-lazy/`.
   - Reached only after the workspace is open, but belonging to a family → the family root:
     intake `agent-brief-lazy/`, decision `agent-review-lazy/`, project-scale `agent-project-lazy/`,
     learning `agent-learn-lazy/`.
   - **Rendered by the Project Hub before Agent Run opens** (a queued-brief badge, a review-inbox
     count, an assignment row) → this is **install-precache-charged**, where headroom is **0.34 kB**.
     The default answer is *do not add a module there*. Read hub-visible state through storage that
     the precached graph already carries, or fetch the surface behind `await import()` from the
     gesture that opens it. If neither is possible, that is an escalation, not a fence raise.
   - `assets/` for a new heavy or optional surface → never (`AGENTS.md:435-443`).
4. **The static-import boundary is one-directional and it is load-bearing.** A precached chunk may
   never `import` from an on-demand root; it must `await import()`. On-demand → precached is fine.
   Enforced at `check-bundle-budget.ts:842-876`; the byte fences and the boot shape guard are both
   blind to this shape, which is why the guard exists.
5. **A chunk name is a product contract, not a substring heuristic** (`bundle-audit.md:61-64`).
   Rollup names a shared chunk after any module inside it. Add your modules to the reserved family by
   **exact** `MANUAL_CHUNK_SOURCE_PINS` path (`vite.config.ts:204-297`) at the moment those files
   exist — never by prefix guesswork, and never before the file exists (dead pins fail the gate).
6. **The five registration points are AX3's files, not yours.** A lane needing a **new** root — not
   one of the four — must stop and escalate: reserving one touches `chunk-policy.ts`,
   `vite.config.ts`, `sw-build.ts`, `check-bundle-budget.ts` and four test files, all of which are
   another lane's ownership and all of which are exact-list pins that two lanes cannot edit in
   parallel without conflicting.
7. **When a fence goes red, the fix order is fixed.** (i) Move the module behind a real first-use
   gesture. (ii) Delete duplication — the tool metadata and `recipes.ts` precedents at `:111-185`
   both found bytes that were shipping twice. (iii) Escalate with the measurement. **Never (iv)
   raise the number.** Splitting relocates bytes and never shrinks the sum
   (`bundle-audit.md:49-52`); if a total must grow, that is an owner-level decision with a written
   measured argument in `check-bundle-budget.ts` itself, not a lane's convenience.

> **DEVIATION (implementation, 2026-08-27):** §3.5's suggested heading was
> "`## 6. The AX per-lane byte contract`, before the existing Reporting section, renumbering it" —
> but `docs/agents/bundle-audit.md`'s sections run **0–5** and Reporting is `## 5`, so a section
> inserted before Reporting takes the number 5. Landed as `## 5. The AX per-lane byte contract`
> with Reporting renumbered to `## 6`. Later AX briefs should cite **bundle-audit.md §5**.

### 3.6 One optional tightening, *suggested* and easy to decline

`evaluateAgentCompanionArtifactAbsence` (`:541-559`) fences the Gemini model literal only where the
artifact path matches `/AgentRun/i` (`:550`). A chunk emitted at `agent-brief-lazy/agent-brief-*.js`
does not match, so the four new roots sit outside that fence. Widening the predicate to also match
the reserved AX roots is a *tightening* of a fail-closed guard and cannot go red today (nothing is
emitted there). Take it only if you can add a synthetic-artifact test that goes red without it; if
you cannot, leave it and **report the hole** so a later lane owns it deliberately.

---

## 4. Scope — file ownership

An implementer lane may create or edit **only** these:

- `scripts/chunk-policy.ts`
- `scripts/chunk-policy.test.ts`
- `scripts/check-bundle-budget.ts`
- `scripts/check-bundle-budget.test.ts`
- `scripts/sw-build.ts`
- `scripts/sw-build.test.ts`
- `vite.config.ts`
- `docs/agents/bundle-audit.md`
- `.codex/ax3-bundle-runway.md` *(deviation blockquotes only)*

Everything else in the repository is out of bounds — including `PLAN.md`, `AGENTS.md`, `CHANGELOG.md`,
`docs/adr/**`, `public/sw.js`, and every file under `src/`. If you believe one must change, **stop and
say so in the report** rather than editing it.

Note that `docs/agents/bundle-audit.md` is an addition to the north star §5 "owns" column for AX3
(which lists only the three scripts). It is the only sensible home for §3.5's contract, no sibling
Round-0 lane claims it, and `docs:check` is in the verification battery. Say in the report that you
took it, so the orchestrator can confirm.

## 5. Out of scope — with reasons

1. **Moving the Automation panel's lazy chunk graph out of install precache.** It is ~27% of the
   precache budget and the single largest recoverable win in the repo — and `check-bundle-budget.ts:98-103`
   records that it "decides whether that surface works offline before a user has ever opened it …
   That wants an ADR, not a config edit." AX3 mints no ADR (§2).
2. **Raising, lowering, or reshaping any budget constant.** Lane rule 7. A lowering is equally out of
   scope: tightening a fence this lane did not measure a cause for would red-gate a sibling for
   nothing.
3. **Emitting any feature byte, module, or UI.** AX3 must be a build-time no-op at runtime, exactly
   as DT0 was (`.codex/dt0-foundation.md:120-127`, "DT0 must be a no-op at runtime"). The §3.4 probe
   is created and reverted byte-identically.
4. **Retrofitting `sw-build.ts` for the five DT roots.** Real gap (§1E), identical outcome today
   (they are excluded by omission), and closing it means editing the enumeration for a program whose
   lanes AX cannot build or verify. **Report it to the orchestrator** as a finding for the DT
   orchestrator to own.
5. **Adding `MANUAL_CHUNK_SOURCE_PINS`, `ENTRY_FORBIDDEN_SOURCE_PREFIXES`, or
   `BOOT_FORBIDDEN_SOURCE_PREFIXES` entries.** Dead pins fail `evaluateSourcePathPinExistence`
   (§1G); the sources do not exist yet.
6. **Any change under `src/`.** AX0, AX1 and AX2 own the source-side seams this round and are running
   concurrently. A single shared file edited by two Round-0 lanes is the reliable merge conflict.
7. **`public/sw.js` itself.** The runtime fetch handler's stale-while-revalidate behaviour is what
   makes first-use roots offline-safe after first use (`check-bundle-budget.ts:468-469`); this lane
   changes only which paths are *listed at install*, never the worker's logic.
8. **The WASM fences, the LiteRT allowlist, and `raw-wasm/`.** Untouched by anything here; ADR 0011
   governs the last of them.
9. **`CHANGELOG.md`.** Nothing a visitor can observe changes, and `CHANGELOG.md` is a conflict magnet
   across four concurrent Round-0 lanes.
10. **Deciding which AX feature lands in which root.** The table in §3.2 is a *map for the byte
    contract*, not an assignment. Each lane picks its root by §3.5 rule 3, against its own
    measurement.

## 6. Acceptance criteria

Each is independently checkable, and each names how.

1. The five baseline numbers are recorded verbatim from the gate's own output before any edit, and
   again after the last edit, with a per-axis delta. *Check:* the report contains both gate lines
   quoted in full; every delta is `0.00 kB` or is explained.
2. Four chunk names and four roots are reserved, and `agentExperienceOnDemandChunkRoot` maps
   `name` → `${name}-lazy` for each and returns `null` for every near-miss.
   *Check:* `npx vitest run scripts/chunk-policy.test.ts`; new cases mirror `:214-245`, including the
   near-miss (`'agent-brief-extra'` → `null`) and the cross-feature collision union.
3. All four roots appear in **both** `PRECACHE_ON_DEMAND_PATH_SEGMENTS` and the new
   `AGENT_ON_DEMAND_JS_ROOTS`, and in `BOOT_FORBIDDEN_CHUNK_NAME_PREFIXES`.
   *Check:* `grep -n "agent-brief-lazy" scripts/check-bundle-budget.ts` returns at least three hits;
   the exact-list pins at `check-bundle-budget.test.ts:748-749` and `:501-506` are updated and green.
4. `findUnmeasuredJavaScriptOutputs` admits all four roots. *Check:* a new fixture case creating
   `dist/agent-brief-lazy/x.js` returns `[]`; the existing `unreviewed.js` case still returns
   `['unreviewed.js']`.
5. Bytes under an AX root are charged to the **300 kB Agent** budget, not the 220 kB non-Agent
   aggregate. *Check:* a new evaluator case placing `301 * KB` under `agent-brief-lazy` produces the
   "On-demand Agent Run JavaScript" error and **not** the "Non-Agent on-demand JavaScript" one; the
   error text names `agent-brief-lazy`.
6. `standalonePrecachePaths` enumerates all four roots and `buildPrecacheManifest` filters them.
   *Check:* a new `sw-build.test.ts` case feeds a synthetic `agent-brief-lazy/brief-abc123.js` and
   asserts `list` does not contain `./agent-brief-lazy/brief-abc123.js`; predicate cases mirror
   `:216-218`, including that `assets/agent-brief-lazy/x.js` and `assets/agent-brief-lazy-shim.js`
   are **not** matched.
7. No source pin was added. *Check:* `git diff vite.config.ts` shows no change inside
   `MANUAL_CHUNK_SOURCE_PINS`; `check-bundle-budget.test.ts:92-94`'s real-repo pin test is green.
8. The §3.4 routing probe was run, its output path and size recorded, and both temporary edits
   reverted byte-identically. *Check:* the report names `dist/agent-brief-lazy/<file>` and its gzip
   size, quotes the probe-time gate line, and gives the post-revert `sha256` of each touched file;
   `git status` is clean of probe artifacts.
9. `docs/agents/bundle-audit.md` carries the seven-point byte contract of §3.5, and `npm run docs:check`
   is green. *Check:* `npm run docs:check`; the section is quotable by a one-line reference from
   another spec.
10. No budget constant changed. *Check:*
    `git diff scripts/check-bundle-budget.ts | grep -E '^[+-].*GZIP_BUDGET_BYTES'` is **empty**.
11. The full battery is green and the ceilings held: `npm run lint` (0 errors, **≤ 33** warnings) ·
    `npm run typecheck` · `npm run build` · `npx vitest run --no-file-parallelism` (baseline 871 files
    / ~11,158 tests / 1 skip; report the actual counts) · `npx vite-node scripts/check-bundle-budget.ts`
    · `npm run docs:check` · `npm run automation:check` · `npm run automation:artifacts:check` ·
    `npm run agent:parity:check` · `npm run ui:contract:check`. Do **not** run
    `test:e2e:agent-run:live` (billed); `npm run test:e2e:agent-run` is not expected to be affected by
    this lane — say so rather than skipping it silently.
12. Every mutation in §7 was performed, produced the named red, and was restored byte-identically
    with a recorded `sha256`. *Check:* the report quotes the failing assertion text for each.

## 7. Verification

**The mutation script. A registry entry that has never been red is not a reservation; it is a
comment.** For each: make the exact edit, run the named command, confirm the named red, then
**restore byte-identically** and record the file's `sha256`.

- **M1 — root dropped from the Agent family list.** Delete `'agent-brief-lazy'` from
  `AGENT_ON_DEMAND_JS_ROOTS`. **Expected red:** the new exact-list pin in
  `check-bundle-budget.test.ts` fails on list inequality, *and* criterion 5's evaluator case stops
  producing the Agent-Run error. If only one of the two goes red, say which — it tells you which of
  the two guards is actually load-bearing.
- **M2 — root dropped from the precache policy.** Delete `'agent-brief-lazy/'` from
  `PRECACHE_ON_DEMAND_PATH_SEGMENTS`. **Expected red:** `check-bundle-budget.test.ts:748` fails on
  exact-list equality.
- **M3 — the name→root mapper stops owning a name.** In `agentExperienceOnDemandChunkRoot`, return
  `null` for `'agent-brief'`. **Expected red:** the `chunk-policy.test.ts` mapping case
  (`expect(agentExperienceOnDemandChunkRoot(name)).toBe(\`${name}-lazy\`)`).
- **M4 — the precache filter removed.** Delete the `agent-brief-lazy` `continue` from
  `buildPrecacheManifest` (`sw-build.ts:75-92`). **Expected red:** criterion 6's new `sw-build.test.ts`
  case — the manifest now contains `./agent-brief-lazy/brief-abc123.js`. **This is the mutation that
  distinguishes a proven filter from DT0's exclusion-by-omission; if it does not go red, the
  enumeration in `vite.config.ts:150-159` was not added and the reservation is accidental.**
- **M5 — charged to the wrong fence.** Move `'agent-brief-lazy'` from `AGENT_ON_DEMAND_JS_ROOTS` into
  `NON_AGENT_ON_DEMAND_JS_ROOTS`. **Expected red:** criterion 5's case now emits "Non-Agent on-demand
  JavaScript" instead of "On-demand Agent Run JavaScript", *and* the `:749` exact-list pin fails.
  This is the mutation that proves the §3.2 decision is implemented rather than merely written down.
- **M6 — the measured-root allow-set narrowed.** Delete the AX roots from `measuredRoots`
  (`check-bundle-budget.ts:1056`). **Expected red:** criterion 4's fixture case now returns
  `['agent-brief-lazy']` instead of `[]`. This proves the fail-closed unknown-root guard was actually
  taught about the reservation, which is the failure that would otherwise surface months later in the
  first lane that emits.
- **M7 — the routing ladder bypassed.** In `vite.config.ts:358-390`, remove the AX branch. **Expected
  red:** re-run the §3.4 probe — the chunk now lands in `dist/assets/`, appears in
  `dist/precache-manifest.json`, and the install-precache figure grows by the probe's size against
  0.34 kB of headroom (it may or may not exceed the fence; **report the measured number either way**).
  Restore, rebuild, and confirm the baseline returns. This is the only mutation that exercises the
  real Rollup path rather than a pure function.

**Beware the equivalent mutant.** M1/M2/M5 sit over layered guards — an exact-list pin *and* an
evaluator behaviour. If deleting one entry leaves the suite green, do **not** conclude the entry is
unnecessary: neutralise the other guard as well and report which single guard was carrying the
proof. A registry entry whose removal survives both is genuinely unprotected and must be said so in
the report.

**What this proof does NOT establish — state each as a non-claim, in your own words:**

- **It does not prove any AX feature fits.** Four empty rooms with a shared 300 kB ceiling and ~19.6
  kB of headroom is still ~19.6 kB of headroom. This lane creates attribution, not room, and the
  report must not imply otherwise.
- **It does not prove the routing works for the three roots the §3.4 probe did not exercise.** They
  are proven registered, by exact-list tests, and proven routable only by symmetry with the one that
  was built. The first lane to emit into each must confirm its root appears in `dist/` and quote the
  gate line.
- **It says nothing about `BOOT_FORBIDDEN_CHUNK_NAME_PREFIXES` protecting these roots.** Per §1F the
  prefix cannot match a rooted chunk's basename; the entries are registry hygiene. What actually
  keeps these chunks out of the boot set is Vite not emitting a `modulepreload` for a dynamic-only
  chunk, which this lane neither changes nor proves.
- **It does not prove the hub-visible-state guidance in §3.5 rule 3 is achievable.** Whether the
  precached Jobs/checkpoint database graph can host an AX brief queue is an unverified hypothesis
  (§1H); the contract is phrased not to depend on the answer, and the first lane that needs it must
  measure.
- **It does not revalidate any measurement that predates this lane's own build.** The §1B numbers
  came from a `dist/` dated 2026-08-21 and are indicative only; only the lane's own §3.1 numbers are
  evidence.
- **A green `npx vitest run` does not mean the Playwright agent-run, shipped, live, or agentic configs
  are green.** They are separate configs; the billed live config must not be run at all.

## 8. Risks / known failure modes

1. **Half a reservation.** A root registered in `PRECACHE_ON_DEMAND_PATH_SEGMENTS` but not in the
   measured-root allow-set (`:1056`) is invisible today and a hard red the day a lane first emits —
   the worst possible timing, because the failure will look like that lane's fault. M6 exists for
   exactly this; do not skip it because "nothing is emitted yet".
2. **The `BundleReport` type change ripples further than expected.** Reshaping
   `onDemandChunkGzipBytes` to a per-root record touches `readBundleReport`, `evaluateBundleBudget`,
   `run()`, `readSources`, and at least one test literal. If it fights you, the honest fallback is a
   *separate* `agentFamilyOnDemandChunkGzipBytes` field summed alongside — take it, and record the
   deviation. Do not leave a half-migrated shape where one root is measured twice or not at all.
3. **The probe leaks.** §3.4 requires a temporary module and a temporary `manualChunks` line. A
   forgotten revert ships a dead module into a reserved root and makes every later measurement lie.
   Record `sha256` before and after; run `git status` and `git diff --stat` at the end and quote them.
4. **Root naming drift.** `agent-brief` (chunk name) vs `agent-brief-lazy/` (root) vs
   `isOnDemandAgentBriefAssetPath` (predicate) is three spellings of one thing across four files. One
   typo yields a root that is reserved in one registry and unknown in another — exactly risk 1.
   Derive the root from the name in code (`${name}-lazy`), never by re-typing it, wherever the
   surrounding file allows it.
5. **`agent-lazy` prefix collision.** `'agent-lazy'` is a prefix of nothing here, but
   `isAgentRunOnDemandChunkName` uses **exact** names (`chunk-policy.ts:38-54`, whose header records
   that an `agentRun*` prefix rule previously mislabelled a boot-reachable Jobs graph and could break
   offline reload). Keep every new predicate exact-match. Do not introduce a `startsWith('agent-')`
   anywhere.
6. **Scope gravity toward the Automation panel.** Once the precache arithmetic is in front of you,
   the 27% Automation-panel win at `:98-103` is very tempting and is explicitly ADR work. §5.1.
7. **A concurrent Round-0 lane touches `vite.config.ts`.** AX0/AX1/AX2 are source-side, but AX0's
   extractions could plausibly want a manual-chunk pin. If you see an unexpected `vite.config.ts`
   change on merge, the pins section is the likely overlap; flag it rather than resolving it silently.
8. **The gate is slow and easy to skip.** `npm run build` plus the gate is minutes, and the
   temptation after a "config-only" edit is to trust that nothing moved. This lane's entire value is
   the measurement; skipping the closing run makes criterion 1 unverifiable and the report worthless.

## 9. Report

Return, in this order:

1. **The two gate outputs, quoted verbatim** — baseline (§3.1) and closing — plus a five-row
   before→after delta table, and the WASM and install-precache lines.
2. **The measured non-Agent on-demand figure**, called out separately with its headroom against 220
   kB, and a one-line note that the two most recent `PLAN.md` entries omit it (§1B) so the
   orchestrator can start recording it again.
3. **The §3.4 probe result**: the emitted path, its gzip size, whether it was absent from
   `dist/precache-manifest.json`, and the post-revert `sha256` of every file the probe touched.
4. **The seven mutation results (M1–M7)**, each with the quoted failing assertion text — or, where
   one did not go red, an explicit statement of that and what it implies about which guard is
   load-bearing. Do not paper over a survivor.
5. **The full battery result**, with actual lint warning count, actual Vitest file/test/skip counts,
   and an explicit statement about `test:e2e:agent-run` (run, or reasoned as unaffected — never
   silently skipped). State plainly that `test:e2e:agent-run:live` was not run.
6. **The exact `PLAN.md` paragraph** the orchestrator should apply, in the
   `## Agent-experience AX3 — <title> (2026-08-27) ✅` heading form, including the five measured
   numbers.
7. **Every deviation** you recorded as a dated blockquote in this file, restated.
8. **Every non-claim from §7**, restated in your own words — particularly that this lane bought
   attribution, not headroom.
9. **Findings handed off, not fixed**: the DT `sw-build.ts` omission gap (§1E/§5.4), the
   `BOOT_FORBIDDEN_CHUNK_NAME_PREFIXES` weakness (§1F), the `/AgentRun/i` companion-literal fence gap
   (§3.6) if you declined it, and anything else you saw and deliberately left.
10. **The byte contract as landed** (§3.5), quoted in full, so the orchestrator can paste it into the
    remaining AX lane briefs without re-reading the doc.
