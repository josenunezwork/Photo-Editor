# IMP61D — AgentRunWorkspace decomposition, scanners first

**Written 2026-08-26 by the planning session (Claude), for implementation by Codex.**
Every `file:line` below was read by the author of this spec in the working tree at the time of
writing. Where a claim came from a recon report and could not be re-confirmed by reading, it was
dropped and the drop is recorded in §2.

## Binding lane rules (these override anything below them)

1. **READ FIRST**: `AGENTS.md`, then `docs/ARCHITECTURE.md` §"Render hygiene and component size"
   (`:1002-1041`), then the sections of `PLAN.md` this spec cites. Where this spec and `AGENTS.md`
   disagree, `AGENTS.md` wins and you stop and say so.
2. **Do NOT edit `PLAN.md`.** Hand the paragraph you would have written to the orchestrator.
3. **Do not touch any file outside the File ownership list** (§4).
4. **Spec-then-falsify.** Every factual claim below is a hypothesis. If one dies on contact, record
   the deviation in *this* file as a dated blockquote —
   `> **DEVIATION (implementation, 2026-08-26): …**` — saying what was assumed, what is actually
   true with `file:line`, and what you built instead.
5. **Never weaken a fail-closed test to make it pass.** This lane's entire subject is source-text
   guards; the temptation to "simplify" one while retargeting it is the failure mode this spec
   exists to prevent. Every scanner rewrite in stage 1 must be *at least as strong* as what it
   replaces, and must be proven so by mutation (§6, §7).
6. **Never delete an `eslint-disable` comment.** `AgentRunWorkspace.tsx` carries exactly two
   (`:5049`, `:5745`), both with hand-written justifications. They move with their hook or they
   stay; they never disappear.
7. **The two stages are strictly ordered and must not be interleaved.** Stage 1 lands and is
   mutation-audited before one line of component code moves. A commit that both rewrites a scanner
   and moves the code it guards is unreviewable and must be rejected.

## 1. The defect, in the owner's terms

`src/ui/automation/AgentRunWorkspace.tsx` is **7,741 lines** and has stalled three separate attempts
at decomposition. The reason is not that the file is hard to split. It is that **eight source-text
scanners read this file as text**, and extracting a region out of it silently weakens those guards:
the scanner keeps passing, its subject has left its universe, and nothing announces it. That is the
worst possible outcome — a green build that no longer proves what its test name says it proves.

The established empirical fact (PLAN.md:9666-9684, IMP60B's correction) is that the reader set was
determined by `chmod 000` on the file and running every candidate suite individually, **not** by
grep — and the real number is eight, not the four IMP59 R3 assumed. One of the eight
(`agentRunRollback.test.ts`) is **fail-open for this file by design**: it lists
`AgentRunWorkspace.tsx` in its own allowlist. What actually binds the file there is a *sibling*
assertion pinning exact occurrence counts. Anyone who checks "is this file guarded?" by reading the
obvious assertion gets the wrong answer.

Three of the eight are worse still. `AgentRunWorkspace.regions.test.ts`,
`runWorkspace/providerRecipientCopy.test.ts`, and `runWorkspace/copy.checkpoint.policy.test.ts` walk
their directories filtering on **`.tsx` only**. They were written in IMP59 R3, when the extractions
being guarded were presentational `.tsx` region modules. IMP30 R1's extractions are **logic** —
`.ts` hooks and pure modules — so all three go blind the moment a region lands in a `.ts` file,
with no red build anywhere.

Therefore: **scanners first, UI code second.** This spec authorises exactly that order and nothing
else.

**What this round does NOT claim.** It does not claim `AgentRunWorkspace.tsx` becomes a reasonable
size. The five extractions in §5 total roughly 790 lines against 7,741; the three closures that are
42% of the file (`run` `:2707`, `executeProposal` `:1994`, `prepareExactPreview` `:1842`) are
explicitly out of scope and stay. IMP59 §5's recorded negative stands: getting this file to a
reasonable size without redesigning the state machine is impossible as framed. This round buys a
*safe* decomposition path, a lint dividend, and testable seams — not a line count.

## 2. Evidence

### 2.1 The file

- `src/ui/automation/AgentRunWorkspace.tsx` — **7,741 lines** (`wc -l`).
- `:7437` — `  return (`. The JSX is already extracted; what remains below `:7437` is region mounts.
  **IMP59 R3 already spent the "nine JSX blocks worth 1,180 lines" plan.** IMP30 R1 is a
  state-machine extraction, not a JSX extraction.
- Two `eslint-disable-next-line react-hooks/exhaustive-deps` comments only, at `:5049` and `:5745`.
- The three out-of-scope closures: `const prepareExactPreview = useCallback(` `:1842`;
  `const executeProposal = useCallback(` `:1994`; `const run = useCallback(async () => {` `:2707`.

### 2.2 The scanner table (each entry verified by reading the cited file)

| # | Scanner | What it reads | Class | Work required in stage 1 |
|---|---|---|---|---|
| S1 | `src/ui/automation/AgentRunWorkspace.regions.test.ts` | parent whole-file (`:32`) + recursive `.tsx`-only walk of `runWorkspace/` (`:21-30`) | **B** (walker) + **C** (`:184`, `:187-195`) | admit `.ts`; leave the parent-root JSX assertions alone |
| S2 | `src/ui/automation/runWorkspace/providerRecipientCopy.test.ts` | recursive `.tsx`-only walk of all of `src/` (`:47-61`) | **B** | admit `.ts` |
| S3 | `src/ui/automation/runWorkspace/copy.checkpoint.policy.test.ts` | parent explicitly (`:24-27`) + `.tsx`-only walk of `runWorkspace/` (`:29-38`) | **B** ×2 | admit `.ts`; re-scope the inline-literal ban to the union |
| S4 | `src/lib/automation/agent/agentRunRollback.test.ts` | all `.ts`/`.tsx` under `src/` (`:663-671`) + parent whole-file (`:731-735`) | **B** (counts) + **A** (allowlist) | counts → cross-file sum; append new path with justification |
| S5 | `src/app/creativeStudioReviewFence.test.ts` | `src/lib` + **all of `src/ui/automation` recursively**, `/\.tsx?$/u` (`:69-80`) | **A** | none |
| S6 | `src/lib/automation/spatial/localSegmentationAcceptedStore.test.ts` | `readdirSync(src, {recursive:true})`, `.ts`+`.tsx` (`:9-16`) | **A** | none |
| S7 | `scripts/check-ui-contract.ts:82-92` via `scripts/check-ui-contract.test.ts:148-152` | `walk(SRC)` over `/\.(ts|tsx|css)$/` minus tests | **A** | none |
| S8 | `src/model/toolRegistry.contract.test.ts:213-234` | all of `src/`, `/\.tsx?$/u` minus tests | **A** | none |

Class **A** = already extension-agnostic and directory-scoped; survives any extraction inside its
walked tree. Class **B** = must be rewritten before code moves. Class **C** = a genuine
single-file-locality assertion that cannot be made file-agnostic and must stay pointed at the parent.

**S1 — `AgentRunWorkspace.regions.test.ts`, verbatim at `:25-27`:**
```
    if (entry.isDirectory()) files.push(...productionTsxFiles(path));
    else if (entry.name.endsWith('.tsx') && !entry.name.endsWith('.test.tsx'))
      files.push(path);
```
It builds a `Map` keyed by path relative to `src/ui/automation/`, then injects the parent under the
key `'AgentRunWorkspace.tsx'` (`:41`). It asserts:
- (a) a **file-membership matrix** `REGION_MEMBERSHIP` (`:43-68`) over 19 marker strings across five
  region modules, enforced by `expect(containing, …).toEqual(expectedOwners)` (`:98-101`) — the
  owner list is **exact**;
- (b) exactly three `<AgentRunRegion\b` mounts across the whole union, and each of
  `<AgentRunIntakeRegion` / `<AgentRunStreamRegion` / `<AgentRunDecisionRegion` exactly once in the
  parent, in that order (`:110-124`);
- (c) intake ordering goal → primary action → plan toggle with six negative "not between" markers;
- (d) exactly two `<AgentRunLedgerRegion>` mounts, one in each ledger region module;
- (e) `expect(workspace).toContain('data-automation-workspace-host="true"')` (`:184`);
- (f) `presentation = ["']boxed["']` and the 10-space-indented `presentation === 'workspace'`
  ternary and `data-agent-run-presentation={presentation}` (`:187-197`).

(e) and (f) are the class-C pair: they assert something about the **parent's JSX root**, which this
round does not move. Leave them exactly as they are.

**The S1 trap the implementer will hit.** Because `:98-101` pins an **exact** owner list, a new
module that merely *quotes* one of the 19 markers — `<RunCheckpointList`, `<GoalComposer`,
`data-agent-run-primary-action`, `<AgentConversationThread`, … — **in a comment** turns the suite
red. Extraction commits must not paste marker strings into prose.

**S2 — `providerRecipientCopy.test.ts`, verbatim at `:52-54`:**
```
      if (entry.isDirectory()) files.push(...productionTsxFiles(path));
      else if (entry.name.endsWith('.tsx') && !entry.name.endsWith('.test.tsx'))
        files.push(path);
```
Root is `resolve(import.meta.dirname, '..', '..', '..')` (`:47`) = `src/`. It applies five ADR 0046
offender regexes as `not.toMatch` over every production `.tsx` (`:63-79`), then asserts the joined
union contains `agentRunProviderRecipientLabelV1(` and `providerRecipientLabel` (`:81-85`). Both
halves are fail-open for `.ts`: an offender sentence written into a `.ts` module is invisible, and
the positive assertion at `:83-84` also passes vacuously off other files.

**S3 — `copy.checkpoint.policy.test.ts`.** `WORKSPACE_SOURCE` is the parent alone (`:24-27`).
`AGENT_RUN_PRESENTATION_SOURCE` (`:43-46`) is `[WORKSPACE_SOURCE, ...productionTsxSources(import.meta.dirname)].join('\n')`,
whose walker at `:33-35` is the same `.tsx`-only filter. Two assertions with two scopes:
- *Dead-copy reachability* (`:67-73`) — every key of `CHECKPOINT_STATUS_COPY` must be read as
  `TABLE['code']` somewhere in the **union**. Fail-closed, but **in the dangerous direction**: move
  a call site into a `.ts` hook and a live sentence is reported as dead copy, which its own docblock
  at `:51-58` warns invites someone to delete rendered copy.
- *Inline-literal ban* (`:75-86`) — deliberately scoped to `WORKSPACE_SOURCE` alone, per the comment
  at `:40-42`: *"The single-file inline-literal policy below intentionally remains scoped to the
  workspace state machine, where those setters are owned."* Verbatim:
```
    const inlineLiteral =
      /set(?:CheckpointStatus|ReceiptFeedback)\(\s*["'`]/.exec(
        WORKSPACE_SOURCE,
      );
```
  That comment states a premise which **stage 2 falsifies**: the setters stop being owned solely by
  the parent. The ban becomes fail-open for every extracted call site.

**S4 — `agentRunRollback.test.ts`.** Two assertions, opposite strengths, in one `describe`:
- *Allowlist* (`:673-720`): walks all `.ts`/`.tsx` under `src/` (`:663-671`), collects every file
  matching `/agentRunRollback|agentRunRewindLedger|RunRollbackControl|RunCheckpointList|runWorkspace\/runRollback|planAgentRunRewindV1|executeRunRewind/`,
  and requires each to be in a 17-entry `allowed` set that includes
  `'src/ui/automation/AgentRunWorkspace.tsx'` (`:681`). **Fail-open for the parent by design**;
  **fail-closed for any new file** — an unlisted extraction module fails with
  `unexpected rollback reference in <path>`. That is the good direction and the guard doing the real
  work.
- *Occurrence count* (`:730-749`), verbatim:
```
    const rollbackOccurrences = workspace.match(/executeRunRollback/g) ?? [];
    expect(rollbackOccurrences).toHaveLength(2);
    expect(workspace).toContain('onRollback={executeRunRollback}');
    const rewindOccurrences = workspace.match(/executeRunRewind/g) ?? [];
    expect(rewindOccurrences).toHaveLength(4);
    expect(workspace).toContain('onRewind={executeRunRewind}');
    expect(workspace).toContain('executeRunRewind(plan, 0)');
```
  The in-source comments (`:736-738`, `:743-745`) state the meaning: *one definition, one
  checkpoint-0 adapter body plus its dependency entry, one wiring site — no second entry path into
  the port exists.* Under extraction the counts drop to 0 and the test goes loudly red, but simply
  **retargeting** it at the new module destroys the meaning: it would then prove only that the name
  appears somewhere. It must become a **cross-file sum**.

### 2.3 The three non-reader pins that constrain where modules may live

- **P1 — `vite.config.ts:290-291`:**
  `{ chunk: 'agent-run', match: 'prefix', path: 'src/ui/automation/Agent' }` and
  `{ chunk: 'agent-run', match: 'prefix', path: 'src/ui/automation/runWorkspace/' }`.
  A module placed directly in `src/ui/automation/` with a non-`Agent` name (e.g. `useRunRewind.ts`)
  **falls out of the on-demand `agent-run` chunk** and Rollup re-homes it. `vite.config.ts:482-492`
  documents this exact failure mode by name: a wrongly-chunked sibling made *opening any document*
  download the whole on-demand segment, "the exact cost ADR 0024 exists to avoid". This is not a
  test failure; it is a silent budget regression. **Rule: every module this round creates lives at
  `src/ui/automation/runWorkspace/<name>.ts`, flat.**
- **P2 — `scripts/check-docs.ts:478-483`:** `npm run docs:check` asserts AGENTS.md's documented
  source-directory list matches the tree. Creating a **new subdirectory** (e.g. `runWorkspace/hooks/`)
  fails that gate until AGENTS.md is edited. Flat files under the existing `runWorkspace/` avoid it.
- **P3 — `src/ui/panels/AutomationPanel.test.ts:39-40`:**
  `expect(source).not.toContain("await import('@/ui/automation/AgentRunWorkspace')")` and
  `not.toContain('<AgentRunWorkspace')`. A name/path pin on the *panel*. Internal extraction does
  not touch it; renaming or relocating the component would. **Do not rename or relocate
  `AgentRunWorkspace.tsx` itself.**

### 2.4 The established extraction pattern (`src/ui/automation/runWorkspace/`)

The directory already holds **113 files, of which 69 are non-test production modules**. Three shapes
exist; this round uses the second and third.

1. **Presentational region** — `AgentRunHistoryRegion.tsx` (48 lines): an explicit `readonly` prop
   interface, shared types imported back from `'../AgentRunWorkspace'`, **no hooks and no state**.
   IMP59 R3 produced ten of these. *Not what this round builds.*
2. **Pure plumbing module** — `runRollback.ts`: store-free, deterministic over its arguments, opens
   with a long docblock stating the invariant it protects (*"A context has one of two origins, and
   the discriminator is load-bearing"*, `:18`). The workspace passes snapshots, never the store.
3. **Custom hook** — `useAgentRunKeyboard.ts`: exports `AgentRunKeyboardHandlersV1` (`:20`),
   `AgentRunKeyboardStateV1` (`:29`), and `AgentRunKeyboardV1` (`:45`); one hook takes the
   workspace's handlers and live state as **explicit object parameters** and returns a narrow
   surface. Each interface field that is non-obvious carries a one-sentence docblock explaining why
   it exists. **This is the only precedent in the repo for moving hooks out of this component, and
   it is the template every stage-2 module must follow.**

Codified rules a stage-2 module must satisfy:
- `readonly` on every interface field; interfaces suffixed `…V1`.
- Inputs arrive as one explicit object; nothing is reached through a store the module imports itself
  unless the parent already did so at exactly that call site.
- A docblock naming the invariant the module owns — not a restatement of its type.
- Shared types are imported from `'../AgentRunWorkspace'` (the pattern `AgentRunHistoryRegion.tsx:5-8`
  already uses); the parent does **not** import types from the new module in the other direction
  unless the type genuinely originates there.

### 2.5 The known-failure-mode rule (`docs/ARCHITECTURE.md:1002-1041`)

Verbatim from `docs/ARCHITECTURE.md`: module-scope, zero-closure code "is the only category where a
mistake surfaces as a compile error rather than a silent behaviour change"; extracting from a
component **body** is "a different risk class"; commit `8e03623` (verified: *"refactor(canvas):
extract interaction, IO, agent gateway, and pixel-op registry"*) "did it to CanvasView and shipped a
regression where a lifetime-scoped Proxy froze `DocumentTabStrip`, because React context propagates
by identity"; and further body extraction is to be treated as "a program with a known failure mode,
not a cleanup".

Everything in §5 is body extraction. The rule that prevents a repeat is stated as acceptance
criterion AC-13.

### 2.6 The pre-existing red

`PLAN.md:7621-7640` records: **`npm run test:e2e:agent-run` is ⚠️ RED on `main`, 21 failures
reproduced and attributed to `d7e02ca`** ("wip(agent-ux): IMP30 lane A container + region slots
(checkpoint)", 2026-08-12) and its ledger-drawer portal. The entry states plainly that the drawer is
**intentional and documented**, not a regression — the suite's specs are what is out of date. A
repair is sitting unmerged on branch **`codex/cs1-browser-suite-repair`** (verified to exist; head
`8a37edfe` "test(agent): phrase the mask goal the hardened policy demands", preceded by
`f2b092db` "test(agent): reach the ledger drawer the specs' assertions moved into" and `c83481a4`
"test(agent): prove one-use Approve by identity, not by count").

While that suite is red, it cannot distinguish a decomposition regression from the pre-existing
failure — and the browser canary is precisely the evidence IMP59 §5 relied on ("the ordering
guarantee is already carried by a browser canary that follows the code wherever it lives"). See
AC-8: the red must be gone before stage 2 moves anything.

### 2.7 The coverage figure

`vitest.config.ts:130-135` gates `'src/ui/automation/**'` at **statements 61 / branches 78 /
functions 71 / lines 61** — the lowest statements floor in the agentic stack, and the measurement
comment at `:119` records `60.81 stmts / 78.32 br / 70.92 fn` over 115 files. `AgentRunWorkspace.tsx`
at 7,741 lines is over half that glob by line count. Every module this round creates lands **inside
the same glob** (`src/ui/automation/runWorkspace/`), so no threshold moves between globs — but a
newly-extracted hook that no test ever calls adds its closures to the **function denominator**
without adding covered functions, which is the IMP59 §1 hazard. This round notes the dividend and
**promises no number**.

### 2.8 Facts from the recon that were DROPPED

- *"`runWorkspace/` already holds 40 extracted modules."* **Dropped and corrected**: the directory
  holds 113 entries, 69 of them non-test production modules.
- *"`src/ui/automation/AgentRunWorkspace.tsx` is at `agentRunRollback.test.ts:681`"* — confirmed by
  reading; kept.
- *"This file holds 10 of the repo's 33 exhaustive-deps warnings."* The **33 repo-wide** figure is
  confirmed (`PLAN.md:9063`, `PLAN.md:9827`). The **10-in-this-file** attribution is **not verified**
  — this spec's author is under a hard no-compute constraint and did not run `npm run lint`. It is
  carried in §8 as a claim the implementer must measure, not as a fact.
- Several recon line numbers were off by one to three lines against the working tree
  (`terminalStage` at `:5390` not `:5391`; `providerRecipientLabel` at `:5408`). All line citations
  in §5 below are the ones this author read; re-verify before editing, per rule 4.

> **DEVIATION (implementation, 2026-08-27): line-number and count drift, measured before stage 1.**
> `AgentRunWorkspace.tsx` is **8,060 lines**, not 7,741 (`wc -l`). The two `eslint-disable` comments
> are at `:5303` and `:6001`, not `:5049`/`:5745`. The port occurrences sit at `:7556` (definition),
> `:7707-7708` (adapter + dependency entry), `:7966-7967` (wiring). `REGION_MEMBERSHIP` holds **18**
> marker strings (5 intake + 3 stream + 8 decision + 1 receipt + 1 history), not 19 — §2.2's table
> already said "19"; the corrected count is confirmed by `.codex/north-star-agent-experience.md`
> §3.3. S4's `allowed` set holds **16** entries at `agentRunRollback.test.ts:674-709`, not 17 at
> `:673-720`, and the occurrence-count assertion is at `:731-749`. None of these changes what was
> built; they are recorded so the next reader stops trusting the stale numbers.

> **DEVIATION (implementation, 2026-08-27): S4's cross-file sum was written in stage 1 against a
> module that does not exist yet.** AC-4 says the sum runs over "the parent plus every named
> extraction module"; at stage-1 time `runWorkspace/useRunRewind.ts` is not yet created, so the
> rewritten assertion names it explicitly and reads a missing file as the empty string (zero
> occurrences — losing the port anywhere still fails the sum). The allowlist gained
> `useRunRewind.ts` and its sibling `useRunRewind.test.ts` in the same stage-1 commit, append-only
> with written justifications, so stage 2's E5 needs no scanner edit at all — preserving rule 7's
> "never interleaved" with a diff a reviewer can check. Of AC-4's three `toContain` pins, the two
> JSX mounts stay pinned to the parent alone (the mount never moves); the checkpoint-0 adapter body
> `executeRunRewind(plan, 0)` is pinned to the union, because E5 moves that body into the hook.

> **DEVIATION (implementation, 2026-08-27): AC-4's "keeping the totals 2 and 4" is arithmetically
> impossible for E5, and E5 was deliberately not attempted.** S4's landed rewrite sums
> `executeRunRollback`/`executeRunRewind` occurrences over the parent plus
> `runWorkspace/useRunRewind.ts` and keeps the totals 2 and 4, exactly as AC-4 orders. But S4 also
> pins the literal `onRewind={executeRunRewind}` **in the parent**, so after extraction the parent
> must keep a binding named `executeRunRewind` (destructure + JSX wiring = 2 occurrences), while the
> hook must contain the definition, the checkpoint-0 adapter body, the adapter's dependency entry,
> and — per AC-11's mandatory `…V1` interface pattern — an interface field and a return-object
> mention. Minimum achievable totals are therefore 6 `executeRunRewind` / 5 `executeRunRollback`,
> against the pinned 4 / 2. Changing the pinned totals in the E5 commit would interleave a scanner
> rewrite with the code move it guards (rule 7), and stopping cleanly is the outcome §10.6 names a
> success, so E1–E4 landed and E5 did not. The landed S4 is *not* wasted: with `useRunRewind.ts`
> absent it degenerates to exactly the original single-file counts (a missing file contributes zero
> occurrences), and it fails closed against any future E5 — an extraction turns the sum red until a
> successor round re-specs the counts scanner-first, which is the right direction for this guard to
> fail. That successor spec should either raise the cross-file totals to the audited
> post-extraction numbers or pin exact per-file counts; either way, mutation-prove per AC-9(e).

> **DEVIATION (implementation, 2026-08-27): mechanical dep-array additions under parameterisation,
> per §9.10.** `react-hooks/exhaustive-deps` cannot recognise a hook *parameter* as a ref or a
> `useState` setter, so the extracted hooks list those stable identities explicitly; every added
> name is identity-stable, so no memo or callback recomputes differently. E1
> `handleAllowlistChange`: `[]` → `[allowlistStateRef]`. E2 `runReceipt`: + `activeRunBudgetRef`;
> `telemetryLive`: + `telemetryRef`. E3 `generateCandidates`:
> + `candidateGenerationRef, mountedRef, setCandidateGenerating, setCandidateSession,
> setCheckpointStatus`. E4 moved no hooks. Each addition carries an in-source comment naming this
> reason. Three smaller notes: (1) `agentRunReceiptModelFor` moved to `useAgentRunReceipt.ts` with
> its docblock and is exported back to the parent, whose history-persist path also builds the
> receipt shape — the spec's E2 sketch missed that second caller; (2) the parent does not
> destructure `browserProviderSourceReady` from E4's result (the original binding was consumed only
> inside the extracted block, by `runSourceReady`); the module still computes and returns it, and
> its test asserts it; (3) the base parent's warning count is now measured: exactly **10**
> (§2.8's carried claim was true), of which 9 remain in the parent and 1 — the `telemetryLive`
> "unnecessary dependencies" warning — relocated verbatim into `useAgentRunReceipt.ts:164`.
> Repo-wide lint is unchanged at 0 errors / 33 warnings.

## 3. Authority

**No new ADR is required, provided stage 1 is done as specified.** Reasons, checked rather than
assumed:

- `AGENTS.md`'s ADR trigger is *new agent authority* — export, network, filesystem, spatial,
  cross-document, or a consent-model change. This round moves React state and derivations between
  files inside one component's own module graph. It adds no capability, no tool, no port, no
  provider surface, and changes no consent copy's meaning.
- The rollback/rewind **port** is the one place a reader might suspect authority movement. It does
  not move: `executeRunRewind` keeps exactly one definition and one wiring site; the change is
  *which file* holds them, and S4's allowlist plus the new cross-file sum keep proving there is no
  second entry path. Moving a port's home is not granting it new reach.

**The one condition that would flip this.** If any scanner rewrite ends up **weaker** than what it
replaces — a walker that stops covering a tree, an occurrence count relaxed to a `toContain`, a
class-C locality assertion dropped rather than kept — that is an authority change (a safety guard
retired), and it requires an ADR. **Use ADR 0055 in that case.** `docs/adr/` is numbered through
0046; `0047-0053` are reserved for Frontier M2-M7 and must not be taken here; `0054` is assigned to
a sibling IMP61 spec. **0055 is provisional**: confirm no sibling spec in this round claims it
before minting. If you reach for it, stop first and tell the orchestrator — the correct answer is
almost always "do not weaken the guard", not "write the ADR".

## 4. Scope — file ownership

**Stage 1 (scanners only):**
- `src/ui/automation/AgentRunWorkspace.regions.test.ts` — walker only (`:21-30`); do not touch the
  membership matrix, the mount counts, or `:184`/`:187-197`.
- `src/ui/automation/runWorkspace/providerRecipientCopy.test.ts` — walker only (`:49-61`).
- `src/ui/automation/runWorkspace/copy.checkpoint.policy.test.ts` — walker (`:29-38`) and the
  inline-literal ban's scope (`:75-86`) plus the comment at `:40-42` that states the now-false
  premise.
- `src/lib/automation/agent/agentRunRollback.test.ts` — the occurrence-count assertion
  (`:730-749`) and the `allowed` set (`:673-720`), append-only with a written justification.

**Stage 2 (code movement):**
- `src/ui/automation/AgentRunWorkspace.tsx` — deletions and the corresponding hook/function call, at
  the original position in the hook sequence.
- `src/ui/automation/runWorkspace/useAgentOperationPolicy.ts` (NEW)
- `src/ui/automation/runWorkspace/useAgentRunReceipt.ts` (NEW)
- `src/ui/automation/runWorkspace/useParameterCandidates.ts` (NEW)
- `src/ui/automation/runWorkspace/runDerivedState.ts` (NEW)
- `src/ui/automation/runWorkspace/useRunRewind.ts` (NEW)
- Per-module unit tests, same directory, `<name>.test.ts` (NEW) — see AC-12.

**Also owned:** this spec file, for dated `> **DEVIATION …**` blockquotes only.

**Explicitly NOT owned:** `PLAN.md` (rule 2), `AGENTS.md`, `vite.config.ts`, `vitest.config.ts`,
`docs/ARCHITECTURE.md`, `CHANGELOG.md`, and every file under `tests/e2e/`.

## 5. The extraction shortlist and order

All five land at `src/ui/automation/runWorkspace/<name>.ts`, flat (P1, P2). One module per commit.
Ordered lowest-risk first.

**E1 — `useAgentOperationPolicy.ts` (~120 lines).** `operationPolicy` state `:801-802`,
`operationPolicyRef` `:803`, `operationPolicySummary` `:5474`, `operationPolicyStates` `:5479`,
`handleAllowlistChange` `:5834`, `handleOperationPolicyChange` `:5854`, `handleOperationPolicyReset`
`:5877`. Touches only its own state and ref. Scanner exposure: **class A only**. No occurrence-count
pin, no S1 marker string. The cleanest cut in the file, and the one that proves the pattern.
**Do NOT include `handleTrustPolicyChange`** — it reaches `resolvePendingProposalReview` and
`invalidatePreviewAuthority` and is a different cluster.

**E2 — `useAgentRunReceipt.ts` (~70 lines).** `fullRawJournal` `:5555`, `runReceipt` `:5559`,
`hasRunReceipt`, `telemetryLive` `:5598`, `budgetMeterVisible` `:5609`, plus the raw-journal and
read-results ref snapshots immediately above them. Inputs are already enumerated in the existing dep
arrays; outputs feed `AgentRunReceiptRegion` and the budget HUD. Scanner exposure: **class A only**.
Carries three hooks, so it has real lint value.

**E3 — `useParameterCandidates.ts` (~90 lines).** `outputRuntime` `:6582` and `generateCandidates`
`:6630`. Small, closed dep sets; feeds `AgentRunIntakeRegion` only. Scanner exposure: **class A
only**.

**E4 — `runDerivedState.ts`, pure functions (~150 lines).** The derivation block from `terminalStage`
`:5390` through `operationPolicyStates` `:5479` — `receiptStage`, `companionReady`,
`activeRunSource`, `providerRecipientLabel` `:5408`, `providerShortLabel`,
`browserProviderNeedsArming`, `activeProviderVariant`, `browserProviderSourceReady`,
`runSourceReady`, `goalLocked`, `draftRunSource`, `activeCapabilityLayer` `:5466`. **No hooks at
all** — scalar derivations over an explicit snapshot object, matching `runRollback.ts`'s shape.
Scanner exposure: **S2 only**, because `agentRunProviderRecipientLabelV1(` and
`providerRecipientLabel` must remain inside S2's universe. **Gated on the S2 rewrite (AC-2).**
If E1 lands first, the `operationPolicy*` derivations move with E1 and are not repeated here.

**E5 — `useRunRewind.ts` (~360 lines), `:7070-7436`.** Two `useState` (`rollbackContext` `:7079`),
the tracker/witness/rehydration refs `:7071-7077`, three effects, `rollbackPlanInput`, `rollbackPlan`
`:7217`, `rewindOffers` `:7224`, and the two ports `executeRunRewind` `:7237` and
`executeRunRollback` `:7386`. Genuinely cohesive; already has a pure companion (`runRollback.ts`) and
a control component. **Blocked on the S4 rewrite (AC-4).** Largest lint payload, largest line count,
and the only region where "silently weaken a safety guard" is a literal description of getting it
wrong. It goes last.

**Explicitly not candidates:** `run` `:2707-5071`, `executeProposal` `:1994-2706`,
`prepareExactPreview` `:1842-1993`. 3,230 lines reading dozens of refs each. They need a designed
context object and their own milestone.

## 6. Out of scope — with reasons

- **The three big closures** (§5, last paragraph). Extracting them by lifting ambient refs into a
  parameter object is exactly the `8e03623` failure mode at ten times the size. Separate milestone.
- **Fixing any `exhaustive-deps` warning.** This round *relocates* warnings into files where they
  become reviewable; it does not change one dep array. Changing a dep array is a behaviour change
  and would make the decomposition's "behaviour-neutral" claim unverifiable, since a regression
  could not be attributed to the move or the fix. A dep array that must be edited *only* because a
  binding's name changed under extraction is a deviation to record, not a licence to fix others.
- **Deleting or relocating the two `eslint-disable` comments** (rule 6).
- **Moving the parent's `<section>` root**, its `data-automation-workspace-host="true"` attribute, or
  the `presentation` ternary. S1 `:184`/`:187-197` depend on their locality in the parent, and this
  round has no reason to touch them.
- **Renaming or relocating `AgentRunWorkspace.tsx`.** P3 pins the name from `AutomationPanel.test.ts`
  and `src/app/creativeStudioAgentRunHandoff.test.ts`.
- **Any new subdirectory** under `runWorkspace/` (P2), and any module outside
  `src/ui/automation/runWorkspace/` (P1).
- **Repairing the Agent Run browser suite.** That repair exists on `codex/cs1-browser-suite-repair`.
  This lane requires it merged (AC-8); it does not re-do it, and it does not edit `tests/e2e/`.
- **Raising or lowering any coverage threshold**, and any test written to harvest a coverage number
  rather than to assert a behaviour.
- **Correcting `PLAN.md`'s spent "nine JSX blocks worth 1,180 lines" framing.** It is wrong (§2.1)
  and the orchestrator should fix it, but rule 2 forbids this lane editing `PLAN.md`. Put the
  correction paragraph in your report.

## 7. Acceptance criteria

Each is independently checkable, and names how.

**Stage 1 — scanners. No line of `AgentRunWorkspace.tsx` changes in any of these commits.**

1. **AC-1 (S1 walker).** `AgentRunWorkspace.regions.test.ts`'s directory walk admits `.ts` as well as
   `.tsx`, excluding `.test.ts`/`.test.tsx`. *Checked by:* reading the diff at `:25-27`, plus the
   mutation in AC-9(a).
2. **AC-2 (S2 walker).** `providerRecipientCopy.test.ts`'s walk over `src/` admits `.ts`, excluding
   tests. *Checked by:* the diff at `:52-54`, plus mutation AC-9(b).
3. **AC-3 (S3, both halves).** `copy.checkpoint.policy.test.ts`'s walk admits `.ts`; the
   inline-literal ban at `:75-86` executes against `AGENT_RUN_PRESENTATION_SOURCE`, not
   `WORKSPACE_SOURCE`; and the comment at `:40-42` is rewritten to state the new, true premise
   (the setters are owned by the workspace *and its extracted modules*). *Checked by:* the diff,
   plus mutations AC-9(c) and AC-9(d).
4. **AC-4 (S4 counts).** `agentRunRollback.test.ts:730-749` sums `executeRunRollback` and
   `executeRunRewind` occurrences over the parent **plus every named extraction module**, keeping
   the totals 2 and 4, and keeps the three `toContain` wiring pins pointed at whichever file holds
   the mount. The in-source comments explaining the meaning of 2 and 4 are preserved and updated to
   say the count is now a sum. *Checked by:* the diff, plus mutation AC-9(e).
5. **AC-5 (S4 allowlist).** Any new path is appended to the `allowed` set at `:673-720` **with a
   written justification** in the style of the existing IMP18/IMP59 entries at `:686-703`, stating
   that the module holds no second port. Nothing is removed from the set. *Checked by:* reading the
   diff — an append with a comment, no deletions.
6. **AC-6 (class-A scanners untouched).** `creativeStudioReviewFence.test.ts`,
   `localSegmentationAcceptedStore.test.ts`, `scripts/check-ui-contract.ts`, and
   `toolRegistry.contract.test.ts` are **not modified**. *Checked by:* `git diff --name-only` is
   empty for all four.
7. **AC-7 (class-C preserved).** `AgentRunWorkspace.regions.test.ts:184` and `:187-197` are
   byte-identical after stage 1. *Checked by:* `git diff` on that hunk shows no change.

**Stage 2 gate.**

8. **AC-8 (the red is resolved first).** `npm run test:e2e:agent-run` is **green on the lane's base**
   before the first code-moving commit — i.e. `codex/cs1-browser-suite-repair` (or an equivalent
   fix) is merged and the 21 `d7e02ca`-attributed failures are gone. *Checked by:* running
   `npm run test:e2e:agent-run` on the base commit and reporting the pass count, **before** any
   extraction. If it is still red, **stop and report**; do not proceed to stage 2, and do not "fix"
   it inside this lane. A decomposition landed on a red suite cannot be shown to be behaviour-neutral.

**Stage 1 proof.**

9. **AC-9 (each rewritten scanner proven still-binding, by the repo's empirical method).** For each,
   introduce the violation, confirm **red**, restore **byte-identically**, confirm **green**. Record
   the failure message you actually saw.
   - (a) **S1** — create a throwaway `src/ui/automation/runWorkspace/__probe.ts` containing the
     string `<RunCheckpointList` in a comment. The membership matrix must report unexpected
     production owners. Delete the probe.
     *Also* prove the pre-existing half still binds: move a marker between two region `.tsx` files
     and confirm red.
   - (b) **S2** — write `not sent to Google.` into a `.ts` module under `runWorkspace/`. The offender
     regex must fire naming that path. Restore.
   - (c) **S3 dead-copy** — delete a `CHECKPOINT_STATUS_COPY['…']` read from a `.tsx` region module
     and confirm the dead-copy assertion goes red. Restore.
   - (d) **S3 inline ban** — write `setCheckpointStatus('hardcoded')` into a `.ts` module under
     `runWorkspace/`. The ban must fire. **This is the mutation that proves the re-scoping; a green
     run after the edit proves nothing.** Restore.
   - (e) **S4 sum** — delete one `executeRunRewind` occurrence from *the module that holds it* and
     confirm the sum assertion fails with 3 ≠ 4; then **add a duplicate** occurrence in the *other*
     file and confirm it fails with 5 ≠ 4. Both directions, because a sum that only catches
     subtraction is not the guard the comment describes. Restore.
   **Beware the equivalent mutant:** if a single mutation survives because another assertion in the
   same file already covers it, neutralise the covering assertion too and re-run, or the guard is
   not proven independently.

**Stage 2 — code movement.**

10. **AC-10 (one region per commit).** Each of E1…E5 is a single commit whose diff touches exactly
    two production files plus its test. *Checked by:* `git log --stat` over the lane's commits.
11. **AC-11 (the pattern is followed).** Each new module: lives flat under
    `src/ui/automation/runWorkspace/`; exports `…V1`-suffixed interfaces with `readonly` fields;
    takes its inputs as one explicit object; opens with a docblock naming the invariant it owns.
    *Checked by:* reading each new file against `useAgentRunKeyboard.ts:14-60` and
    `runRollback.ts:10-30`.
12. **AC-12 (each module is exercised).** Every new module has a sibling test that calls it — a
    `renderHook`-style test for the hooks, a plain call for `runDerivedState.ts`. This is what turns
    the extraction into a coverage dividend rather than a coverage *cost* (§2.7). *Checked by:* the
    test file exists and names the module's exported symbols; and by `npm run test:coverage` staying
    green against the `src/ui/automation/**` floors at `vitest.config.ts:130-135`.
13. **AC-13 (hook-call sequence preserved — the `8e03623` rule).** For every extraction, the
    **order and count of React hook calls executed by `AgentRunWorkspace` on a render is identical
    before and after**. The extracted cluster's hooks execute inside the new hook, and the call to
    that hook sits at **exactly the position in the parent's body that the first extracted hook
    occupied** — never hoisted, never sunk, never made conditional. No `useMemo`/`useCallback` is
    merged, split, or reordered during the move; a value that was memoised stays memoised with the
    same dep array. *Checked by:* an explicit before/after enumeration of the parent's hook calls in
    source order (`grep -n 'use[A-Z]'` on the component body, both revisions, diffed), reported as
    evidence. Additionally: no `aria-*`, `role`, or `data-testid` value is added, removed, or
    changed by any stage-2 commit — *checked by* grepping those tokens in both revisions and
    diffing the sorted lists.
14. **AC-14 (no marker-string contamination).** No new module contains any of the 19 marker strings
    in `AgentRunWorkspace.regions.test.ts:43-68`, in code **or in a comment**. *Checked by:*
    `grep -F` for each marker across the new modules, plus the suite itself going green.
15. **AC-15 (gates).** From the lane worktree root, all green:
    ```
    npm run lint            # eslint . — zero errors (warnings are the exhaustive-deps backlog)
    npm run typecheck       # tsc --noEmit
    npm run build           # tsc -b && vite build  — this does NOT run the bundle-budget gate
    npm run test            # vitest run
    npm run test:coverage   # vitest run --coverage --no-file-parallelism
    npm run docs:check
    npm run ui:contract:check
    npm run agent:parity:check
    npm run automation:check
    npm run test:e2e:agent-run
    npx vite-node scripts/check-bundle-budget.ts
    ```
    `npm run build` is exactly `tsc -b && vite build` (`package.json:11`) and reports no budget
    figures; the bundle gate is the separate `check-bundle-budget.ts` invocation above. Report its
    figures explicitly (AC-16).
16. **AC-16 (the chunk did not move).** The bundle-budget run's **on-demand `agent-run`** figure is
    reported before and after the lane, and the boot/entry/install-precache figures are unchanged
    beyond noise. This is the only check that catches P1 — a module that fell out of the `agent-run`
    chunk. *Checked by:* the two sets of figures, side by side, in the report. **If a budget trips,
    the fix is not to raise a budget constant.**

## 8. Verification — what the implementer must produce, and what it does not establish

**Must produce:**

1. The stage-1 mutation log: for each of AC-9(a)…(e), the exact mutation applied, the **verbatim
   failure message** observed, and confirmation that the restore was byte-identical
   (`git diff` empty).
2. The AC-13 hook-sequence evidence: two ordered lists of the parent's hook calls, before and after
   each stage-2 commit, and their diff. A count alone is not enough — the *order* is the claim.
3. The AC-13 accessibility-token diff (sorted `aria-*` / `role` / `data-testid` lists, before and
   after).
4. Gate numbers, not adjectives: vitest file and test counts; `lint` error and warning counts
   (before and after the lane — this is where the §2.8 "10 warnings in this file" claim is finally
   measured, and the report must say the actual number, including if it is not 10, and which
   warnings landed in which new module); the four bundle-budget figures with headroom; and the
   `test:e2e:agent-run` pass count at the base (AC-8) and at the tip.
5. The final line count of `AgentRunWorkspace.tsx`, stated as a number without a claim attached.
6. The `PLAN.md` paragraph you would have written (rule 2), including the correction that the
   "nine JSX blocks worth 1,180 lines" framing is spent.

**What this proof does NOT establish — state these plainly in the report:**

- **It does not establish that `AgentRunWorkspace.tsx` is now a reasonable size.** It will still be
  roughly 7,000 lines, and the three closures that dominate it are untouched by design.
- **It does not establish that the extracted regions are behaviour-neutral in the browser beyond
  what `test:e2e:agent-run` covers.** A green agent-run suite is evidence about the paths that suite
  drives, not a proof of equivalence. Anything the suite does not exercise was reviewed, not tested,
  and the report must say which category each extraction falls into.
- **It does not establish that the rewritten scanners are as strong as the originals in every
  respect** — only in the respects the AC-9 mutations probe. Name any property of an original
  scanner you believe the rewrite does not preserve, even if you think it does not matter.
- **A green `npm run test` after a walker widening proves nothing about the widening.** Only the
  mutation does. Do not present the green run as the proof.
- **It does not establish a coverage improvement.** Coverage is gated at a floor; the floor holding
  is not the same as the number rising, and this round promises no number.

## 9. Risks / known failure modes

1. **The interleaving temptation.** An implementer who rewrites S3's walker and moves a
   `setCheckpointStatus` call site in the same commit produces a diff nobody can review: it is
   impossible to tell whether the scanner was strengthened or bent around the move. Rule 7 is
   absolute.
2. **The S1 exact-owner trap.** A comment in a new module quoting `<RunCheckpointList` or
   `data-agent-run-primary-action` turns the regions suite red with a message about "unexpected
   production owners" that points at the *marker*, not the comment. AC-14 exists for this.
3. **S3's dangerous fail-closed direction.** Moving a `CHECKPOINT_STATUS_COPY` read into a `.ts`
   module **before** AC-3 lands makes a live sentence look like dead copy. The file's own docblock
   (`:51-58`) warns that this false alarm invites deleting rendered copy. Nobody deletes a copy-table
   entry in this lane, for any reason.
4. **S4 retargeted instead of summed.** Pointing the occurrence counts at `useRunRewind.ts` alone
   would pass, would look like a fix, and would silently permit a second `executeRunRewind` entry
   path to reappear in the parent. AC-9(e)'s *both directions* mutation is what catches this.
5. **P1 — the silent chunk regression.** A module named `useRunRewind.ts` placed one directory up,
   in `src/ui/automation/`, matches neither `agent-run` prefix and leaves the on-demand chunk with
   no test failure at all. `vite.config.ts:482-492` documents the identical mistake costing every
   document-open the whole agent segment. AC-16 is the only detector.
6. **P2 — the tidy-subdirectory reflex.** `runWorkspace/hooks/` looks like better organisation and
   fails `npm run docs:check` against AGENTS.md's directory list, in a lane that does not own
   AGENTS.md. Flat files only.
7. **The `8e03623` failure class.** Extracting from a component body can move a value's *identity*
   without moving its value — a fresh object or a re-created context per render — and React
   propagates context by identity. The observed symptom last time was a frozen `DocumentTabStrip`,
   nowhere near the edit. AC-13 (hook order, count, and memoisation preserved) is the mitigation;
   review each new module specifically for a value that used to be stable across renders and now is
   not.
8. **Coverage denominator movement.** A new hook module whose closures nobody calls adds functions
   to the `src/ui/automation/**` denominator (floor 71) without adding covered ones. AC-12's sibling
   tests exist for this reason, and E5 — eight hooks — is where it bites hardest.
9. **The e2e red masking a real regression.** If AC-8 is skipped and stage 2 lands on a red suite,
   the 21 pre-existing failures and any new one are indistinguishable, and the lane's central
   behaviour-neutrality claim evaporates. This is a stop condition, not a judgement call.
10. **Dep-array drift under rename.** If extraction forces a binding's name to change, its dep array
    changes with it. That is a real edit inside a "behaviour-neutral" commit. Record every such case
    as a deviation with the before/after array, so a reviewer can see it was mechanical.

## 10. Report

Your closing summary must contain, concretely:

1. What you built, file by file, with the actual exported symbol names.
2. Every deviation, each also recorded in this file as a dated blockquote (rule 4).
3. The stage-1 mutation log (§8.1) and the AC-13 hook-sequence evidence (§8.2).
4. Gate numbers (§8.4), including both `test:e2e:agent-run` runs and both bundle-budget runs.
5. The `PLAN.md` paragraph you would have written, plus the "nine JSX blocks" correction.
6. Anything you deliberately did not do, and why — including any of E1…E5 you stopped short of. A
   partial lane that stops cleanly after E3 with the scanners fully rewritten is a **success**;
   half-landing E5 is not.
