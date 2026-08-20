# IMP56 — Convention becomes enforcement

**Opened 2026-08-20.** Structural debt, not a feature. Three stages, run serially.

The IMP55 audit closed the *contract* gaps. This milestone closes the *idiom* gap: the qualities
this codebase actually has — 14 `any` across 1,669 files, zero `@ts-ignore`, zero empty catches,
ten `console.*` calls in all of `src` — are held by convention alone. There is no ESLint, no
Prettier, and `strict: true` without `noUncheckedIndexedAccess` or `noUnusedLocals`. Nothing in the
repo would notice the day that stops being true. The 94 gate scripts guard **contracts** (bundle,
menus, automation manifests, docs, parity); none guards **idiom**.

Three findings drive the three stages, and all three were measured on `main` at `a0d4b56` before
this file was written.

---

## Baseline, measured at `a0d4b56` (2026-08-20)

Bundle gate green, and the headroom is the binding constraint on Stage B and C:

| class | measured | budget | free |
|---|---:|---:|---:|
| entry | 298.87 | 340.00 | 41.13 |
| boot | 521.22 | 522.00 | **0.78** |
| install-precached | 1117.06 | 1118.00 | **0.94** |
| on-demand Agent Run | 272.17 | 300.00 | 27.83 |
| non-Agent on-demand | 214.33 | 220.00 | 5.67 |

**Boot has 0.78 kB and precached 0.94 kB.** `src/lib/guards.ts` is in the **entry chunk**
(`dist/assets/index-*.js.map` lists it). That single fact decides Stage B's shape: repointing
existing callers *at* `guards.ts` is free, but **moving new code into `guards.ts` spends boot
bytes there is no room for**. Hostile-input guards therefore land in an automation-side module
that resolves into the lazy automation chunks, not in `guards.ts`.

Every stage measures with `npx vite-node scripts/check-bundle-budget.ts` against its own build.
No stage may edit a budget constant.

---

## Stage A — the lint tier

**What it fixes.** Idiom has no enforcement, and it has already drifted: **245 of 1,669 files use
double-quoted imports** against 1,297 single-quoted, and the drift is almost entirely one subtree
(`src/ui/automation` 156, `src/lib/automation` 58). Left alone this diverges further with every
automation milestone.

**Shape.** ESLint 9 flat config + `typescript-eslint`, **devDependencies only** — zero bundle
impact by construction. A small rule set chosen to mechanize conventions the codebase *already
holds*, so the tier is green on day one and every future violation is new:

- `@typescript-eslint/no-explicit-any` — 14 existing sites
- `no-console` — 10 existing sites
- `no-empty` (incl. `allowEmptyCatch: false`) — 0 existing
- `@typescript-eslint/ban-ts-comment` — 0 `@ts-ignore` existing
- `@typescript-eslint/no-unused-vars`
- `quotes: ['error', 'single', { avoidEscape: true }]` — the 245-file drift
- `no-restricted-imports` — forbids `@/ui/**` from `src/lib`, `src/engine`, `src/model`,
  `src/state`, `src/tools`. Exactly **one** violation exists
  (`src/lib/automation/recipe/editorCommands.ts:5`) and it is *deliberate* — the file carries a
  comment explaining the imported module holds descriptors only. It gets an inline disable that
  keeps that justification, which is the point: a documented exception becomes a *declared* one.

**A full Prettier reflow is deliberately not adopted, and this is the reason.** Reformatting
~311k production lines would destroy `git blame` across the entire codebase, produce a diff no
human can review, and put the byte-exact surface pins (`recipes.surfacePin`,
`MenuBar.menuTreePin`, `MenuBar.commandCatalogPin`) at risk for zero behavioural gain. The
*drift that actually happened* is quote style, and one autofixable ESLint rule closes it. If a
formatter is wanted later it is its own milestone with its own pin evidence.

**Rule that the quote autofix is safe:** `avoidEscape: true` means a string containing a single
quote keeps its double quotes, so no string *value* changes. Proven by typecheck + the full suite
+ all three surface pins going through byte-identical.

**Exit:** `npm run lint` exits 0; typecheck, build, full suite green; three surface pins unchanged.

---

## Stage B — one guard vocabulary, and a layer lookup

### B1 — the guards have already drifted into a hardening gap

The audit reported `isRecord` copied 13× beside the exported one in `src/lib/guards.ts:11`. The
copies are **not** redundant — reading all 23 relevant definitions (13 `isRecord` + 10
`isPlainRecord`) shows they have drifted into **at least six distinct semantics**:

| tier | predicate | sites |
|---|---|---|
| object-like | `!== null && typeof === 'object'` — **arrays pass** | `hostedProviderTransport.ts:64` |
| record | `+ !Array.isArray` | `guards.ts:11` and 7 copies |
| plain (loose) | `+ prototype === Object.prototype \|\| null` | 4 sites |
| plain (strict) | `+ prototype === Object.prototype` only | 3 sites |
| plain + symbols | `+ no own symbols` | 2 sites |
| hostile-input | `+ no symbols + every descriptor is an enumerable data property` | 5 sites |

Two consequences make this a correctness milestone, not a tidiness one:

1. **`src/lib/automation/provider/structuredOutcome.ts:113` defines `isPlainRecord` with no
   prototype check at all** — it is byte-for-byte the *weak* `isRecord`. A reader trusting the
   name gets a guard that admits `Object.create({polluted: 1})`. That is the predicted failure
   mode ("a hardening fix applied in 12 files and missed in the 13th") already realised.
2. Modules **disagree on whether a null-prototype object is a plain record**. `Object.create(null)`
   passes 4 sites and fails 3. Both are defensible; having both undeclared is not.

**And the tie-breaker is not a matter of taste — it was measured.** `Object.create(null)` appears
**214 times** in `src`: it is this codebase's standing idiom for an opaque, prototype-free DTO
(`creativeStudioCanvasPublication.ts:91`, `CanvasView.tsx:502`, `boundedCompositeSnapshot.ts:49`,
`CanvasActionsContext.tsx:112`, and the `opaque<T>()`/`resultDto<T>()` helpers). More pointedly,
`src/test/agentWireFixture.ts:29` *deliberately* hands wire parsers null-prototype objects, and
documents that it does.

So the shared `isPlainRecord` **must accept a null prototype**. Any other choice would reject
values the app constructs on purpose, and would be a behaviour change dressed up as a hardening.
That makes the 3 sites demanding `prototype === Object.prototype` exactly the **outliers**, and
repointing them at the shared guard would *weaken* them — forbidden by the rule above. They keep
their local guard and gain a comment saying why they are stricter than the house tier. Two exported
tiers are enough; a fourth guard nobody needs is not vocabulary, it is clutter.

**Therefore Stage B is a semantic reconciliation, not a mechanical dedup.** Rules:

- Name the tiers once and export them: `isRecord` stays in `src/lib/guards.ts` (entry chunk,
  already paid for). The hardened tiers go in a **new automation-side module** so their bytes land
  in the lazy chunks — `guards.ts` must not grow.
- **A repoint may never weaken a call site.** Each of the 23 sites is classified against the table
  above and repointed only at a tier whose predicate is **equal or stricter**. Where equal, the
  behaviour is identical by construction. Where stricter, it is a deliberate hardening and must be
  called out with a test.
- `hostedProviderTransport.ts` genuinely wants arrays to pass. It is **not** merged into `isRecord`;
  it is renamed to say what it does (`isObjectLike`), because the bug here is the misleading name.
- `structuredOutcome.ts`'s mis-named guard is **strengthened** to match its name, with a test that
  fails against the old body.
- Every tier gets a table-driven test over the adversarial corpus: `null`, `undefined`, `[]`,
  `Object.create(null)`, `Object.create({a:1})`, a class instance, `{get x(){}}` (accessor),
  a symbol-keyed object, a non-enumerable-property object, `new Proxy({},{})`.

### The classification, done once, here

Two guards are exported from a new `src/lib/automation/guards.ts` (automation-side so their bytes
land in the lazy chunks, never in the entry-resident `src/lib/guards.ts`):

- `isPlainRecord` = `isRecord` + `prototype is Object.prototype or null`
- `isExactDataRecord` = `isPlainRecord` + no own symbols + every own property is an **enumerable
  data** property

| # | site | current semantics | action |
|---|---|---|---|
| 1–7 | `aiTreatmentWorkspaceModel:666`, `VectorContent:176`, `labBaseline:53`, `labBlindReview:374`, `providerCassette:252`, `openaiEditPlan:30`, `aiTreatmentCompanion:149` | plain record | repoint → `@/lib/guards`'s `isRecord` (identical) |
| 8 | `provider/structuredOutcome.ts:113` | **named `isPlainRecord`, body is plain `isRecord`** | **strengthen** → `isPlainRecord`, with a test that fails against the old body |
| 9–11 | `projectVisualAnalysisPlanning:45`, `agentOperationPolicy:313`, `agentRunRollback:252` | proto-or-null | repoint → `isPlainRecord` (identical) |
| 12 | `agent/agentRunPlan.ts:247` | proto-or-null **+ no symbols**, no descriptor check | its own tier; repointing to `isExactDataRecord` is *stricter*, so it is allowed but must be verified per-site and tested, not assumed |
| 13–16 | `agentCompanion:120`, `hostedAgentTransport:99`, `mcpInboxClient:50`, `mcpInboxProtocol:118` | proto + symbols + descriptors | repoint → `isExactDataRecord` (identical) |
| 17–22 | `lookPresetSnapshots:94`, `projectIntentPlanningSchema:129`, `aiTreatmentRunApproval:66`, `projectIntentPlanningContract:81`, `projectIntentPlan:166`, `projectIntentPlan:171` | **strict** `=== Object.prototype`, rejecting null-proto | **keep local**, add a comment saying why they are stricter than the house tier. Repointing would weaken them |
| 23 | `runWorkspace/hostedProviderTransport.ts:64` | `!== null && typeof === 'object'` — **arrays pass** | **rename** to `isObjectLike`. The defect is the misleading name, not the predicate |

### B2 — `findLayerById`

`document.layers.find((candidate) => candidate.id === someId)` is inlined **141 times** in
production code (the audit undercounted at 19). The dominant special case is *"find the active
layer"* — `layer.id === document.activeLayerId` — which is worth its own helper.

Helpers land in **`src/model/Layer.ts`**, an existing module, so **no new module boundary is
created**. This matters: IMP55 measured that module boundaries alone cost **+2.06 kB gzip** on a
13-way split, and boot has 0.78 kB. Extraction into an existing file cannot incur that cost.

`Layer.ts` was chosen over `lib/layerMeta.ts` on measured grounds, not taste. It already carries 44
runtime exports beside its 26 types, imports **only types** (`AdjustmentNode`, `BlendMode`,
`VectorContent`) so it drags no runtime dependency anywhere, and is already value-imported by 122
files — so repointing call sites adds almost no new import edges. `layerMeta.ts` fails both tests:
it resolves into the **entry chunk** and it imports `@/engine/blendModes` and
`@/engine/groupCompositing`, so making `editorStore.ts` (which lives in a *different* chunk) depend
on it would add a cross-chunk edge onto the boot path that has 0.78 kB to spare.

Repoints are behaviour-preserving only: `?? null` vs `undefined` at each site must be preserved
exactly, because callers differ and several feed `?? null` into typed props.

**Exit:** bundle measured and within budget on every class; full suite green; new guard tests
prove each tier fails closed against the adversarial corpus.

---

## Stage C — the dead surface the marker count hides

3 TODOs and 0 FIXMEs in the entire repo look pristine. Independent measurement (token-index scan
of every `export function|const|class` in `src/**` against every tracked `.ts/.tsx/.md/.json/.html/
.mjs/.js` file in the repo, skipping ambiguous duplicate names) finds **446 exported symbols
referenced nowhere outside their defining file**:

```
281  src/lib/automation      40  src/ui/automation      19  src/lib/generatedReferences
  9  src/lib/library          8  src/lib/project         8  src/ui/canvas
```

**72% of the dead surface is the automation subtree** — consistent with the audit's finding that
it is held to a lower standard than `engine`/`model`/`state` (it also carries 287 of 852 non-null
assertions and 214 of the 245 quote-drifted files).

Also: **`immer@^10.2.0` is a declared runtime dependency with zero imports** anywhere in the repo.

### The split that changes the stage: 31 deletions, 290 un-exports

Narrowing to the automation subtree gives **321 candidates across 135 files**. Counting each
symbol's uses *inside its own defining file* splits them into two very different populations:

| population | count | correct fix |
|---|---:|---|
| referenced nowhere at all, not even internally | **31** | delete the code |
| used internally, but exported for no consumer | **290** | drop the `export` keyword, keep the code |

**This is not a 321-symbol purge, and calling it one was wrong.** Only 31 symbols are dead code.
The other 290 are *live* code with an over-broad public surface — removing `export` deletes nothing,
cannot change behaviour, shrinks the module's declared API to what is actually consumed, and gives
Rollup strictly more freedom to treeshake. It is both the lower-risk and the more valuable half.

**The namespace-import hazard, and why it is bounded.** Dropping `export` is only invisible if
nothing reaches the module through `import * as ns`. The repo has **29** namespace imports, of
which only **8 are of local modules** and all 8 are in test files — including
`recipes.surfacePin.test.ts`, which does `import * as recipes from './recipes'` and is the 831 kB
byte-exact pin. **12 of the 321 candidates live in modules reached that way** and are therefore
handled individually, never in a batch. `vi.spyOn(module, 'name')` needs a real export too, but the
scan already covers it: the symbol name appears as a string literal in the spying test, and the
token index reads string contents.

### Then the candidates were read, and most of them are not debt at all

Splitting the 321 by **what kind of thing they are** changes the stage a second time, and this is the
finding that matters most:

| kind | count | share |
|---|---:|---:|
| **CONSTANT** (`*_V1`, `*_MAX_*_BYTES`, `*_RETENTION_MS`, reason/outcome tables) | **255** | **79%** |
| function | 61 | 19% |
| class / other value | 4 | 1% |

**Four fifths of the "dead export" finding is a declared-surface convention, not debt.** Every
Creative Studio module opens by declaring its own version tag —
`export const DELIVERY_CATALOGUE_V1 = 'delivery-catalogue-v1' as const;`,
`export const DESIGN_LAB_SEED_V1 = 'design-lab-seed-v1' as const;` — and the same style runs through
`automation/project` and `automation/spatial` for tunable limits and enum tables
(`PROJECT_VISUAL_ANALYSIS_MAX_ENCODED_BYTES`, `SPATIAL_MASK_UNREFERENCED_RETENTION_MS`,
`PLANNING_GOAL_SAFETY_REASONS`). `BRAND_KIT_LEGEND_V1` is documented in place as the legend that
*"must accompany any model-facing rendering of a kit"* — a contract that is currently unrendered
because the Studio is pre-release, which is not the same as unused.

Un-exporting or deleting these would hide a documented limit from the next reader and from any test
that wants to assert against it. **It would be vandalism dressed as cleanup**, and the fact that a
reference-counting scan cannot tell the difference is precisely why the scan is a candidate
generator and not a work list.

**29 of the 31 "referenced nowhere at all" symbols are Creative Studio version tags**, and the other
two (`AGENT_LOCAL_PLANNER_LEXICON_BREADTH_V1`, `AUTOMATION_JOB_NARRATION_VERSION`) are the same
pattern. So the population of genuinely deletable dead *code* is close to zero, and the honest
scope of Stage C is:

- **52 unreferenced functions outside Creative Studio** — the real target, each verified individually.
- **The dead code Stage A found and deferred here with evidence**: `restoreRuntimeFrames` (78 lines,
  superseded by `replayCheckpoint`), `thumbnailFragmentShader` in `Compositor.ts` (a dead duplicate
  of the shader `CompositorReadback.ts` actually compiles — confirmed dead *and* confirmed not a
  defect), `detachedKeyCopy`, `exactQuotedContentInGoal`, and the evidence-ladder scaffolding.
- **`immer`**, a declared runtime dependency with zero imports. Verified three ways: the only five
  `immer` matches in `src` are the word *immersive*; nothing imports `zustand/middleware/immer`; and
  zustand declares `immer` as an **optional** peer, so removing our direct declaration changes no
  installed tree.
- **Creative Studio (`src/lib/automation/studio/**`) is out of scope**, with the reason recorded —
  the same reasoning that excludes generated code. A pre-release declared grammar's surface is not
  measured by who imports it today.

**Deletion protocol — nothing is deleted on the scan alone.** The scan is a *candidate* generator;
a candidate is only removed after a per-symbol proof:

1. No reference in any tracked file outside the definer (the scan), **and**
2. no dynamic reach — not reachable by string name through `import()`, a registry table, a
   `Record<string, …>` keyed by the symbol name, or a generated artifact, **and**
3. not part of a declared external contract — not named in `docs/adr/**`, the automation manifest,
   the agent kit, `scripts/**` output, or any surface pin, **and**
4. after removal the module still typechecks and its own tests still pass.

A symbol failing any check is **kept and recorded**, not deleted. Removing an export that a
generated artifact reaches by name would be a silent break the type system cannot see, which is
exactly why check 2 exists.

`src/lib/generatedReferences` is **out of scope**: it is generated, and the fix for dead generated
code is the generator, not the output. `automation-agent-kit/` is out of scope for the same reason —
but note it is **git-tracked**, so it is *in* the reference corpus: a symbol the generated kit names
counts as referenced and is not a candidate.

**The Creative Studio caveat.** A large share of the 31 true deletions are versioned constants
(`BRAND_COLOR_SLOT_IDS_V1`, `DELIVERY_CATALOGUE_V1`, `DESIGN_CANDIDATE_PREPARER_V2`, …) belonging to
the Creative Studio grammar, which `docs/ARCHITECTURE.md` describes as **pre-release**. An unused
export in a pre-release grammar may be a deliberately-placed contract rather than debt. Each one is
checked against its ADR (`docs/adr/0035`, `0037`, `0040`, `0042`, `0043`) before removal, and any
symbol an ADR names is **kept**, with that fact recorded.

**Exit:** build clean; full suite green; `automation:check`, `automation:artifacts:check`,
`agent:parity:check`, `ui:contract:check`, `docs:check` all pass; bundle measured (expected neutral
or better — unreferenced exports are largely tree-shaken already, so a *large* drop would itself be
a finding worth explaining).

---

## Verification, every stage

```
npm run lint          # new in Stage A
npm run typecheck
npm run build
npx vitest run --no-file-parallelism
npx vite-node scripts/check-bundle-budget.ts
npm run docs:check && npm run automation:check && npm run ui:contract:check && npm run agent:parity:check
```

Commit per green stage. Update `PLAN.md` (and `AGENTS.md`/`docs/ARCHITECTURE.md` where the lint
tier or the guard vocabulary changes the contract) at the end.
