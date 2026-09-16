# North star — the Agent Experience program (AX)

**Opened 2026-08-27.** Owner-directed program: make *giving the agent a project* work. The owner's
words: "agentic experience has a lot of friction currently; I want giving agent projects to work
well." This is a product-experience program, not a capability program — it sits beside
`.codex/north-star-frontier-agency.md` (which raises what the agent *can do*) and
`.codex/north-star-agent-perception.md` (which raises what the agent *can see*). AX raises what it
is like to **hand work over and get it back**.

Every claim in this document was verified against the working tree at `main` @ `102fb644` on
2026-08-27 by a seven-reader ground-truth pass. Where a claim is a hypothesis it is marked as one.

---

## 1. The diagnosis

**The run is the wrong unit for delegation.** Everything in today's experience is shaped around one
supervised, ephemeral run against one document:

| fact | site |
| --- | --- |
| A goal is one text string, capped, no attachments | `agentWorkspaceGoalDraft.ts:1-96` (one pending string, one-shot consume) |
| Run state is component state; closing the panel discards it | `AgentRunWorkspace.tsx:608-1124` (~90 `useState`, ~80 `useRef`) |
| Resume deliberately **clears** the run rather than continuing it | `AgentRunWorkspace.tsx:7308-7317` — `runIdRef=null; runGoalRef=null; setGoal(''); setStatusCode('run-cleared')` |
| The checkpoint stores a plan **digest**, not the goal text | `AgentRunWorkspace.tsx:7033`, `:7270` |
| Nothing warns on tab close mid-run | the app's only `beforeunload` is `CanvasView.tsx:1787-1799`, gated on `dirty` alone |
| Budget cliffs end the run; continuing restarts the whole ritual | `GoalComposer.tsx:275-282` continuation seed |
| Cross-document work never runs a provider turn per document | `agentAuthorityProfile.ts:7,47` — `project-l` is `surface: 'project-batch'`, `proofRule: 'canary-target-milestones'` |
| The only shipped batch policy is one operation wide | `project/jobs/adaptiveCanary.ts:86-99` — `createAdaptiveOpacityEnvelope`, `set-layer-opacity`, `maxMutationsPerTarget: 1` |

So there is no object in the app that represents *a project I handed to the agent*. That absence is
the friction. Everything below either creates that object or removes a tax that only exists because
it is missing.

## 2. What is already true — do NOT rebuild these

A skeptic pass found that eleven "missing" features are wholly or partly shipped. **Re-specifying
these is the single most likely way to waste a lane.** Each row states the delta that actually
remains.

| assumed missing | reality | the real delta |
| --- | --- | --- |
| Commit-time self-grading + repair offer on failure | **Ships in full.** Grading `AgentRunWorkspace.tsx:4749-4779`; offer `:5145-5161`; shortfall threaded to the next turn `:4818-4820` | Grading fires only when `expectationForEvaluation && committedDocument`. **Unasserted steps are never graded.** The delta is expectation *authoring*, not repair driving. |
| Durable run checkpoints | **Ship.** Auto-save at every safe boundary `AgentRunWorkspace.tsx:7111-7131`; schema `interactiveRunCheckpoint.ts:59-95`; manual button `AgentRunSettingsDisclosure.tsx:280-287` | (a) no close guard, (b) resume clears instead of continuing, (c) goal text is not stored |
| `review-at-milestones` needs a Procedure M schedule | **Stale.** `agentTrustPolicy.ts:200-205` already accepts an active session allowlist grant as an alternative | Persisted track record + durable graduation grants only |
| Outcome assertions can't grade zone/WB/ΔE | **They can.** `agentOutcomeAssertion.ts:94-100` | Histogram bins and chroma percentiles are **deliberately excluded** with a written rationale at `:90-93` ("diagnosis surfaces, not outcome targets"). Widening needs an ADR amendment, not a lane. |
| The agent has no patch colour probe | **It does.** `channel-means` over an arbitrary rect, `agentToolSurface.ts:102-105` (12-metric enum) | multi-rect batching only |
| Saved selections can be addressed by name | **No — ordinal only, and naming is architecturally blocked.** `docs/AUTOMATION.md:1468`: "Addressing is an **ordinal slot**, 1 through 8 … Never a name"; no user-authored text travels provider-ward | Region briefs must ride **ordinals**, or clear that rule first |
| Procedure import/export with a review door | **Ships.** Import `ReviewedProcedureWorkspace.tsx:1199-1211`; export `ProcedureSkillLibraryPanel.tsx:127-131`; door `docs/AUTOMATION.md:845-850` | signing/provenance only |
| Pre-authorized auto-revert-and-retry | **Ships in the milestone-deferred posture.** `AgentRunWorkspace.tsx:4850-4977` | Extending it to Review-Every-Change is **new authority by written position** (`:5135-5144`) → ADR |
| Starter chips rewrite a weak goal | **They overwrite it.** `GoalComposer.tsx:642-647` replaces the textarea wholesale — and the composer already overwrites operator text on four paths (`:584`, `:610`, `:646`, `:676`) | Actual goal-text *transformation* is the delta. **CORRECTED 2026-08-27:** this row originally cited `:52-53` as a "never rewrites" contract. AX10 falsified that — `:52-53` is the **character-counter** bullet and forbids only truncation at the cap; the starter bullet at `:45-48` makes no non-rewriting promise. The blocker is therefore weaker than stated, and AX10 **declined ADR 0064** on the grounds that append-only composition is strictly narrower than the overwrite that already ships. |
| Cost/spend accounting for BYO-key runs | **None, and its absence is test-enforced.** `agentRunBurndown.test.ts:507,516` assert no `price\|token\|quota\|usd\|\$` ever appears; `AgentRunCompareDialog.test.tsx:349` likewise | Greenfield **and** an ADR 0025 fight — two guard tests must be inverted under authority |
| Interactive agent across documents | **Never.** No provider turn executes per-document inside a batch | Crossing `proofRule: 'canary-target-milestones'` → per-target review is an **authority-model change** → ADR |

### 2b. What the lane specs themselves falsified (added 2026-08-27)

The thirty-three lane specs were each written against source, and they killed more assumptions. These
are recorded here because they change scope, not just wording.

| lane | the assumption | what is actually true |
| --- | --- | --- |
| **AX9** | "Nothing warns on close mid-run" | **Half false.** A panel-close guard already ships — `AgentWorkspaceShell.tsx:405,431-438` raises a cost-stating confirm ("Close & Discard Run" / "Keep Working"), driven by `agentRunStageNeedsCloseGuard` and pinned in three suites. Only the **tab-close/reload** door is genuinely missing. |
| **AX10** | Capability legibility must be built | **Already shipped and already contextual.** `AgentCapabilityBrowser.tsx` plus `agentCapabilityUnavailableReason:236-287` reasons over nine live document flags, with two intake entry points including a "Show What It Can Do" control. No new surface is specced. Also: `agentGoalPreflight.ts` has **no slot concept at all** and cannot say which slots are unbound — the interview keys on `reason` instead. |
| **AX11** | Partial acceptance is blocked by a GEGL-vs-raster distinction | **Wrong axis.** Every deferred card is already a non-destructive ADR 0010/0021 class; the fence is **positional** (`latest !== card.command`), not class-based. Separately, `RunCheckpointList.tsx:28-33`'s "at most three rows" comment is **stale** — written when `MAX_AGENT_MUTATIONS` was 4; it is 8 now, so the real bound is seven partial rows. |
| **AX27** | The "remember kept result" checkbox feeds nothing | **It has a consumer** — `AgentRunWorkspace.tsx:6297` writes it and `:1124-1143` reads it back into a shipped "Kept before on this device" note. Also: "Revise" actually renders as **Start Over** and carries no parameter delta; Compare Options is a closed monotone triple {50,100,150}; neither is meaningfully re-rankable. Run history caps at **50** entries. |
| **AX28** | The demonstration compiler must be built | **Two-thirds shipped.** A History→recipe recorder with per-command blockers and all-or-nothing refusal already exists (`historyRecipeRecorder.ts`, `HistoryRecipeRecorderDialog.tsx`, button at `HistoryPanel.tsx:365`). The only real gap: every witness producer is an *agent* executor, so **no hand gesture is recordable**. Two sub-goals are impossible as briefed — ADR 0030 and `recipeValidation.ts:365,396` **ban template tokens in minted steps**, so "a Procedure with parameter slots" cannot exist; and milestone mode and project batch consume **different artifacts**, not the same one. Confirmed exactly: 423 pinned commands, 268 reversible, 22 with parameter schemas. |
| **AX17** | `proofRule: 'canary-target-milestones'` is the enforced authority boundary | **It is enforced nowhere.** Its sole runtime consumer (`agentExecutionPolicy.ts:57`) only asks whether the profile is `interactive-s`. ADR 0060 therefore supersedes **prose, not code** — which makes the lane smaller and the ADR more important. Also: the fan-out ledger **cannot** live in the Jobs DB (`decodeAutomationJobPlan:697-705` and `decodeAutomationJobRecord:897-903` byte-pin the shapes), and `MAX_DOCUMENT_TABS = 24` makes `project-l`'s `maxTargets: 1000` unusable for interactive fan-out — the lane bounds at 24 and never closes a tab. |
| **AX18** | Every lane must fear the regions scanner | **My warning was too broad, and a lane caught it.** `AgentRunWorkspace.regions.test.ts:17-40` scopes `productionSources` to `runWorkspace/**/*.tsx` **plus** `AgentRunWorkspace.tsx`. A module outside that directory may quote a marker freely. The hazard is location-specific, not program-wide — see §10. Also: two of the inbox's four sources are React `useState` that **die with the panel**, so they became AX19 handoffs rather than pretended-readable; and `vite.config.ts:294` already routes the panel to `agent-lazy/`, so the lane needs **no build-config edit at all**. |
| **AX22** | The observation budget is the binding constraint | **It is not, and IMP61B was falsified for exactly this claim.** `MAX_AGENT_VISUAL_OBSERVATIONS = 24` is a *wire ceiling*, not a grant: `AGENT_RUN_DEFAULT_BUDGET_V1` grants **12 against 4 mutations**, so an 8-mutation run is unreachable by default anyway. The lane claims no budget relief. My fence citation was also wrong — `:2196-2233` is `requireVisualReview`'s definition; the fence is `:2354-2364`. And routing a numeric verdict into the fence collides with a **written position**: `agentOutcomeAssertion.ts:22-27` invariant 2 forbids the verdict being "accepted as an authority token". That needs an ADR (now 0067), not a free widening. |
| **AX24** | The allowlist covers exactly two classes | **Five.** `ADR_0010_NON_DESTRUCTIVE_CLASSES` (`agentOperationAllowlist.ts:63-69`) has five members since ADR 0021; "two" is only true of the *UI copy* (`AgentTrustDial.tsx:98-116`), which the lane turned into the graduation's ceiling. Also: the evidence line I proposed ("11 of 11 kept, no undos") **is not derivable** — Keep/Undo is not journalled per mutation and the rewind ledger deletes its own checkpoints. |
| **AX25** | Render the corrective before asking | **Impossible where I put it.** The corrective is authored by the *next provider turn* (`AgentRunWorkspace.tsx:4818-4820` → `:3544-3545`), and a locally-derived value can never execute (IMP36). The preview branch is also gated on a pending proposal (`:6614-6618`), so it is unreachable from the offer card. The lane relocated the render to the **retry** card. My "zero evidence" framing was also overstated: the card already renders per-metric signed shortfall (`AgentRepairOfferCard.tsx:96-112`). |
| **AX29** | The ghost renders while you type | **Falsified, and the lane was re-scoped rather than abandoned.** Staging on the throwaway branch acquires document isolation (`editorStore.ts:2234`), which sets the whole app chrome inert and mounts an "Editing is temporarily unavailable" modal — and the agent workspace mounts *inside* that chrome, so a per-keystroke ghost would blur the goal textarea itself. Rendering-while-typing is impossible without new canvas authority. **But the pessimistic half was also falsified:** plan-scope staging *is* possible — `withRevertedDocumentState` installs an unbounded disposable history and rolls back every command; the one-proposal limit is the coordinator's, not the primitive's. The lane splits into a free planning half and a gestured render half. |

**Rule for every lane brief: cite these two tables before claiming something is absent.** Three lanes
in IMP61 corrected their own specs against source; two of §2's eleven rows were believed missing by
the ideation panel that produced this program, and six more fell to the lane specs above. This is the
system working, not a defect in it.

## 3. The five hard constraints

These are physical or contractual. A lane that ignores one produces a red gate, not a debate.

### 3.1 Bundle runway — the tightest constraint in the program

Measured at IMP61C Half A landing (`PLAN.md:10060-10063`):

| budget | measured | limit | headroom |
| --- | --- | --- | --- |
| Agent Run on-demand (the `agent-*-lazy/` family) | 280.40 kB | 300 kB | **19.6 kB gzip** |
| install-precached | **1117.74 kB** | 1118 kB | **0.26 kB** — the tightest in the repo |
| boot-critical | 521.10 kB | 522 kB | 0.90 kB |
| non-Agent on-demand | **214.28 kB** | 220 kB | 5.72 kB |

> **MEASURED 2026-08-27 by AX3, superseding the PLAN-quoted figures above.** Install-precache headroom
> is **0.26 kB, not 0.34** — tighter than this document originally claimed. The non-Agent figure is
> 214.28/220; my brief said it was recorded nowhere, which AX3 corrected — it is at `PLAN.md:9831`,
> `:9622`, `:9236`, but went unquoted for the whole IMP61 round. Resume recording it.
>
> **The same-HEAD rule, and it binds every lane.** `__BUILD_SHA__` is stamped into the bundle, so
> moving HEAD churns hashes and drifts every gzip figure by ~0.1 kB on every axis. AX3 measured a
> post-commit rebuild at `298.08 / 521.08 / 1117.62 / 280.39 / 214.26` against an identical
> pre-commit `298.10 / 521.10 / 1117.74 / 280.40 / 214.28`. **A lane's before/after must be measured
> at one HEAD**, or sha-stamp noise masquerades as feature cost.
>
> **AX3's counterfactual is the reason the reservation exists.** Routing a probe module the old way
> put it in `dist/assets/`, into the precache manifest, and pushed install-precache to **1117.96/1118
> — with the gate still GREEN, 0.04 kB to spare.** A module reached install precache silently under a
> fully green gate. That is the failure mode the four reserved roots close.

### 3.1b The roots buy attribution, not headroom — and the runway is the program's real limit

**All five `agent-*-lazy/` roots sum against the one 300 kB fence.** AX3 said so in its own
non-claims; AX11 and AX12 each re-derived it independently while looking for a way to buy room. There
is no way to buy room by splitting. Write this into every later lane brief so it stops being
rediscovered.

**Measured spend so far:** 280.40 at the program's start → 284.36 after Rounds 0–1 → roughly 288.9
projected after Round 2's four lanes. That leaves **~11 kB for the ~22 lanes of Rounds 3–6**, and the
`~0.65 kB per lane` planning average is now a genuine constraint rather than a slogan.

**Three rules follow, binding on Rounds 3–6.**

1. **The 2 kB line is a stop-and-escalate trigger, not a cap.** It exists to bring the number to the
   orchestrator. Three lanes have now hit it; all three were right to stop, and two were accepted as
   measured. A lane that silently trims to stay under it has done the wrong thing.
2. **Never buy runway with honesty or legibility.** Two lanes offered to cut a truthful sentence
   (~0.1 kB) or review copy (~0.5 kB) to come in under the line; both cuts were **refused**. The
   acceptable trim is *dead bytes* — AX11's Refine card was deferred because it renders nothing until
   AX9 wires it, which costs the program nothing.
3. **Default to lib-only or unmounted — but know what that actually buys.**
   **CORRECTED 2026-08-27 by AX9, and this correction matters more than the rule it fixes.** AX6 and
   AX7 both reported **zero** feature bytes, and both were telling the truth: nothing imported them, so
   Rollup shook them out and no gate counted them. **Unmounted is not free — it is deferred.** The
   moment AX9 wired AX6's handoff, ~3.1 kB of Assignment record/store/bridge entered the bundle for the
   first time and landed on *AX9's* measurement, not AX6's. Its own code was ~0.7 kB, inside the
   planning share.
   Two consequences. **For accounting:** a lane's delta may be mostly a *previous* lane's feature
   arriving, so read a bundle escalation for attribution before judging the lane. **For planning:**
   the runway must be forecast against unmounted substrate already on disk, not just against what has
   been measured. Shipping unmounted is still right — it keeps a half-built surface off the graph and
   lets the consuming lane decide the root — but it moves the bill, it does not cancel it.

**If the runway runs out, the answer is not a quiet fence raise.** `check-bundle-budget.ts` states the
on-demand budget is "an aggregate (rather than a feature-size exemption)", and `AGENTS.md` names
raising a fence to fit a feature as the anti-pattern. The repo *has* repriced budgets before — boot
520→521 in IMP53, precache 1116→1118 for the `recipes.ts` decomposition — but each time with a
measured written justification and as its own deliberate act. **That is an owner decision, not a
lane's and not the orchestrator's**, and it should be brought to the owner with numbers before Round 6
rather than discovered as a red gate inside it.

**The whole program has ~19.6 kB gzip of agent-chunk runway.** Thirty-plus features do not fit.
`ON_DEMAND_JS_GZIP_BUDGET_BYTES = 300 * KB` (`check-bundle-budget.ts:188`) covers exactly one root,
`agent-lazy`; every other `*-lazy/` root is charged to the shared 220 kB
`NON_AGENT_ON_DEMAND_JS_GZIP_BUDGET_BYTES` (`:197`).

**The answer is sub-segmentation, not budget raises,** and the precedent is written into the file:
the Designer Team program reserved five `*-lazy/` roots *before its lanes emitted anything*, "so a
lane's first heavy module cannot reach install precache by default"
(`check-bundle-budget.ts:485-487`). AX does the same in Round 0 (lane **AX3**). Raising a fence
because a feature grew is the named anti-pattern in `AGENTS.md`; keeping the module off the graph is
the fix.

### 3.2 The provider tool-declaration cap is nearly full

`MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1 = 20` (`agentProviderTurn.ts:502`); the fixed set is 17,
plus one conditional `propose_plan` = 18. **Headroom is 2**, and IMP61E's CI invariant now asserts
`fixed.length + 1 ≤ cap`. Frontier **M6 owns the raise** and IMP61E's adopted recommendation is not
to pull it forward.

Therefore: **no AX lane may add a provider tool declaration.** Every AX feature is built from
harness-side computation, existing tools, and UI. A lane that believes it needs a new tool must stop
and escalate — adding one is a five-file transaction (`agentToolNames.ts:19` + `agentToolSurface.ts:147`
+ `agentProviderTurn.ts:469` + instructions `:120` + `agentExecutionPolicy.ts:69/:174/:1336`) against
a joint budget neither of two concurrent lanes can see the other spending.

### 3.3 The workspace and its regions are one contention unit

`AgentRunWorkspace.tsx` is **8,060 lines** with **no extension seam** — no context, no registry.
Regions are prop-drilled: `AgentRunDecisionRegion` takes **65 props**, `AgentRunIntakeRegion` 56,
`AgentRunStreamRegion` 49, and none of the props interfaces is exported. Any stateful region
change is four edits: props interface, destructure, JSX, and the parent's call site
(`:7836 / :7894 / :7945`) — plus a fifth in `AgentRunWorkspace.regions.test.ts:41-68`, whose
`REGION_MEMBERSHIP` matrix pins literal JSX markers per region file, so **two lanes adding mounts to
different regions still collide in that one test**.

> **CORRECTED 2026-08-27.** Two counts in this section were wrong and were falsified independently by
> four lanes (AX2, AX4, AX7, AX8) reading the same source. The matrix holds **18** marker strings, not
> 19 (5 intake + 3 stream + 8 decision + 1 receipt + 1 history), and it covers **five** region files,
> not three — `AgentRunReceiptRegion` and `AgentRunHistoryRegion` are pinned at `:67-68`. The practical
> consequence is wider than the original text implied: **a lane editing any non-test `.tsx` under
> `runWorkspace/` is inside this scanner's universe**, including the two region files no lane owns. AX5
> hits exactly that case — it edits `AgentRunHistoryRegion.tsx` without owning the test that guards it,
> and must stop and escalate rather than reach for the test file.

**Consequence: one lane per round owns the workspace + all three regions + the regions test**, until
Round 0 buys a seam (**AX2**). This is the program's critical path and the reason Round 0 exists.

### 3.4 Eight source-text scanners read the workspace as text

Extracting a region silently weakens them: the scanner keeps passing while its subject leaves its
universe. Three of the eight (`AgentRunWorkspace.regions.test.ts`,
`runWorkspace/providerRecipientCopy.test.ts`, `runWorkspace/copy.checkpoint.policy.test.ts`) walk
`.tsx` **only**, so any logic extracted into a `.ts` file goes unguarded with no red build anywhere.
`.codex/imp61d-workspace-decomposition-scanner-first.md` exists, is fully specced, and is
**unstarted**. It is AX's Round-0 prerequisite (**AX0**) — scanners first, code second, never
interleaved.

Second-order trap: `REGION_MEMBERSHIP` pins an **exact** owner list over 18 marker strings, so a new
module that merely *quotes* one of them **in a comment** turns the suite red. Lane briefs must say
so.

### 3.5 Six features are blocked by written positions, not missing code

Each has committed rationale in source. A lane told to "just build it" will either delete a guard
test or stall.

| feature | the position that blocks it | site |
| --- | --- | --- |
| Dollar/token cost figures | **CORRECTED 2026-08-27 by AX4 — I mischaracterised this.** ADR 0025 contains **no "never a figure" rule**; its Decision is a *classification* (cost vs authority budgets, with "output tokens" named as a legal cost axis). The no-figure rule exists only as a **test comment** (`agentRunBurndown.test.ts:509-511`) — a serialization-scope decision, not an ADR. Figures may already exist; the shipped boundary is that nothing *reads them back to decide* anything (`designCouncilBoard.ts:101-105`). | `agentRunBurndown.test.ts:496-516` (regex `:508`, numeric pin `:515` — also corrected from `:507,516`); `AgentRunCompareDialog.test.tsx:349` |
| Auto-revert in the default posture | "deleting a human decision point is new agent authority that needs its own ADR" | `AgentRunWorkspace.tsx:5135-5144` |
| Per-document interactive review | `proofRule: 'canary-target-milestones'` is the authority boundary | `agentAuthorityProfile.ts:7,47` |
| Histogram/chroma outcome assertions | "diagnosis surfaces, not outcome targets" | `agentOutcomeAssertion.ts:90-93` |
| Naming a saved selection in a goal | no user-authored text travels provider-ward | `docs/AUTOMATION.md:1466` (**CORRECTED 2026-08-27** from `:1468`, which is the `invert`/mode rule — AX4) |
| ~~Rewriting the operator's goal text~~ | **Withdrawn.** `GoalComposer.tsx:52-53` is the character-counter bullet and forbids only truncation; the composer already overwrites operator text on four paths | `GoalComposer.tsx:42-53`, `:584`, `:610`, `:646`, `:676` |

**These are ADR work before they are lane work.** Round 0's **AX4** drafts them as one coherent
authority round so six lanes are not each inventing consent policy in parallel.

## 4. ADR schedule

`0001-0018` in use; `0019` never minted (permanent gap, do not recycle); `0020-0046` in use;
**`0047-0053` are RESERVED for Frontier M2-M7 — do not take them**; `0054` is released and free;
`0055` is conditionally spoken for by IMP61D; `0056`/`0057` are Accepted. **Highest in use: 0057.**

AX takes **0058 upward**, assigned here so parallel lanes cannot double-book:

| ADR | lane | decides |
| --- | --- | --- |
| 0058 | AX4/AX9 | **The Assignment**: a durable unit above the run — what persists, what authority it carries (none), and that resume re-prepares and re-consents |
| 0059 | AX4/AX8 | **Run cost disclosure**: whether a figure may ever be shown, and if so that it is an *estimate*, harness-computed, never a budget axis — amends ADR 0025 and names the two guard tests it inverts |
| 0060 | AX4/AX17 | **Per-document review**: harness-driven fan-out with per-target human review, superseding `canary-target-milestones` by name for the interactive surface |
| 0061 | AX4/AX23 | **Segment-scoped preview consent**: extending ADR 0023's plan-scoped grant to non-plan segments, with an explicit observation allowance on the grant |
| 0062 | AX4/AX25 | **Pre-authorized repair in the default posture**: a per-proposal opt-in that narrows, rather than removes, the human Keep/Undo decision |
| ~~0063~~ | AX14 | **RELEASED — not needed.** AX14 designs entirely within ordinal slots: the wire is byte-identical, the policy is byte-identical, and no new field or tool declaration appears. The lane answers the question by not asking it. Return 0063 to the free pool. |
| ~~0064~~ | AX10 | **RELEASED — not needed.** An append-only interview is *strictly narrower* than behaviour that already ships without an ADR: four existing paths overwrite the whole textarea on one click. Appending preserves every operator byte in order. Return 0064 to the free pool. |
| 0065 | AX4/AX24 | **Durable trust graduation**: persisted, expiring, revocable per-class review deferrals earned from recorded outcomes |
| **0066** | **AX31** | **NEW, added 2026-08-27 — the schedule missed it.** The centaur turn narrows the absolute document fence with a human-opened single-use exception, **and removes a recovery affordance**: after a centaur step the run can no longer offer rollback or rewind at any index (`agentRunRollback.ts:415`). `AgentRunWorkspace.tsx:5135-5144` says deleting a human decision point needs an ADR; read in the mirror, removing a human *recovery* affordance needs one too. AX31 correctly stopped and escalated rather than inventing a number. |

| **0067** | **AX22** | **NEW, added 2026-08-27 — the schedule missed it.** Accepting a numeric verdict as post-mutation evidence collides with `agentOutcomeAssertion.ts:22-27` invariant 2, which forbids the verdict being "accepted as an authority token". AX22 stopped and escalated rather than widening a written position for free. Decides: what may discharge the evidence fence, and that a harness-computed verdict grants no authority beyond it. |

**Two ADRs became unnecessary and two were missing — that is the authority round doing its job.** A
third, **0059 (cost disclosure)**, is likely also unnecessary: AX8 recommends shipping counts the
harness already computes with no currency, no price table, and no estimate, which grants nothing,
moves no bytes to a new recipient, and **extends** rather than inverts the two guard tests. AX4 should
draft 0059 only if the owner rejects that recommendation and asks for a figure.

Every lane minting one must restate its assignment in the ADR's Status section and stop if a sibling
claims it — the precedent is `0056:5-7` and `0057:5-9`. Use the IMP61-era template: `## Status` /
`Context` / `Decision` / `Alternatives considered` / `Consequences` / `Verification boundary` /
`Rollback` / `References`. There is no `Proposed` status anywhere in the tree; a provisional record
says so in prose, as `0056:23-26` does.

## 5. The lane map

Thirty-four lanes in seven rounds. **Round 0 is not optional and not parallel with the rest** — it
buys the seams that make Rounds 1-6 parallel at all. Within a round, lanes are parallel; rounds are
serial.

### Round 0 — Runway (makes parallelism possible)

**Round 0 is itself split, and the split is not optional.** The conflict audit found AX0 and AX2 both
claiming `AgentRunWorkspace.tsx` — the very file §3.3 says may have only one owner per round. AX0
deletes hook bodies and replaces them with call sites; AX2 wraps the root in a provider and rewrites
the three region call sites; both edit the same hook-sequence region, and AX2 additionally targets a
second state block that AX0's extraction also moves. A three-way merge there produces a diff no
reviewer can verify — which is what `.codex/imp61d-workspace-decomposition-scanner-first.md` already
says in words ("scanners first, code second, **never interleaved**") and what AX2's own §5.2 concedes.

- **Round 0a — AX0 alone** on the workspace. AX1, AX3 and AX4 touch none of its files and run
  concurrently with it.
- **Round 0b — AX2**, rebased onto post-AX0 `main`. AX2 must **re-derive** `REGION_MEMBERSHIP`'s line
  numbers at rebase rather than trusting this document: AX0's stage-2 extractions move logic into
  `.ts` files and shift them. AX2 already caught IMP61D's own cited `eslint-disable` lines drifting
  from `:5049/:5745` to `:5303/:6001`; expect the same here.

| lane | spec | owns | why first |
| --- | --- | --- | --- |
| **AX0** | `.codex/imp61d-workspace-decomposition-scanner-first.md` *(exists, unstarted)* | the eight scanners, then five extractions | §3.4 — no code may move before the guards can see it move |
| **AX1** | `ax1-policy-dispatch-seam.md` | `agentExecutionPolicy.ts`, `agentToolSurface.ts` | `agentToolSurface.ts:51-67` declares `executionPolicyBranch` and `agentExecutionPolicy.ts` **never reads it** (the file's only `switch` is `:502`, unrelated). Wiring it into a real dispatch Record converts the second-worst hot file into a parallel-safe registry. |
| **AX2** | `ax2-region-seam.md` | the three regions, their props, the workspace JSX, `AgentRunWorkspace.regions.test.ts` | §3.3 — export the props interfaces and introduce a run-state context so a region change stops being a five-file transaction. **This lane alone determines whether Rounds 2-6 are parallel or serial.** |
| **AX3** | `ax3-bundle-runway.md` | `check-bundle-budget.ts`, `sw-build.ts`, `vite.config.ts` | §3.1 — reserve `agent-brief-lazy/`, `agent-review-lazy/`, `agent-project-lazy/`, `agent-learn-lazy/` before any lane emits a byte, DT0 precedent |
| **AX4** | `ax4-authority-round.md` | `docs/adr/0058…0065`, `AGENTS.md` amendments | §3.5 — eight ADRs written once, coherently, instead of six lanes inventing consent policy in parallel |

### Round 1 — Durable substrate

| lane | spec | headline |
| --- | --- | --- |
| **AX5** | `ax5-brief-object-and-queue.md` | Widen the one-slot goal mailbox into a structured **brief** (text + attachments + region refs + scope) and a persisted FIFO **inbox**, so handoffs queue instead of bouncing off the goal lock |
| **AX6** | `ax6-assignment-record.md` | The **Assignment** — a named durable object above the run, owning a chain of segments (ADR 0058) |
| **AX7** | `ax7-trust-track-record.md` | Persisted delegation **profiles** + a per-operation-class track record derived from run history |
| **AX8** | `ax8-cost-disclosure.md` | Token/cost **estimate** surfaces under ADR 0059, inverting the two guard tests under authority |

### Round 2 — The run loop

| lane | spec | headline |
| --- | --- | --- |
| **AX9** | `ax9-park-and-resume.md` | **[workspace lane]** Close guard, Park, and mid-goal rehydration — resume continues instead of clearing |
| **AX10** | `ax10-goal-composition.md` | Brief interview, capability legibility ("what can the agent do here?"), and operator-text composition under ADR 0064 |
| **AX11** | `ax11-decision-surfaces.md` | Partial acceptance, batched milestone triage, post-run **Refine**, confidence on the card |
| **AX12** | `ax12-narrative-and-waiting.md` | Away Digest, the waiting affordance, and failure storytelling for mechanical failures |

### Round 3 — Briefing

| lane | spec | headline |
| --- | --- | --- |
| **AX13** | `ax13-reference-attachments.md` | Reference images and worked examples on the brief, riding the existing labeled multi-part preview channel |
| **AX14** | `ax14-region-briefs.md` | Operator-marked regions as first-class brief terms, on ordinal slots (ADR 0063) |
| **AX15** | `ax15-standing-project-brief.md` | A persistent per-project brief + decision memory ("we chose the warm grade") |
| **AX16** | `ax16-scope-pill.md` | Pilot-then-fleet: a hub selection becomes the stated shape of the run |

### Round 4 — Project scale

| lane | spec | headline |
| --- | --- | --- |
| **AX17** | `ax17-project-fanout.md` | **The literal ask.** Harness-driven traversal: one goal walks a project, canary first, per-target review (ADR 0060) |
| **AX18** | `ax18-review-inbox.md` | One hub surface listing every decision waiting on a human, across runs, assignments and jobs |
| **AX19** | `ax19-segment-train.md` | **[workspace lane]** Budget cliffs become a relay: the continuation carries the whole brief |
| **AX20** | `ax20-overnight-shift.md` | Sequential unattended execution under existing grants — honest about the tab-open constraint |
| **AX21** | `ax21-library-restore-point.md` | A durable road back via Library versions, sidestepping IMP61C Half B's blocked atomic restore |

### Round 5 — Verification and trust

| lane | spec | headline |
| --- | --- | --- |
| **AX22** | `ax22-numeric-verification.md` | Numeric verdicts satisfy the verify fence; every step becomes gradeable (the §2 row-1 delta) |
| **AX23** | `ax23-segment-consent.md` | **[workspace lane]** One consent per segment, with a counted, revocable chip (ADR 0061) |
| **AX24** | `ax24-earned-autonomy.md` | Trust that graduates on recorded evidence and survives the session (ADR 0065) |
| **AX25** | `ax25-informed-repair.md` | Show the fix before asking; pre-authorize the retry (ADR 0062) |
| **AX26** | `ax26-plan-board.md` | An editable plan that persists as the assignment's checklist, scored against its own predictions |

### Round 6 — Learning and frontier

| lane | spec | headline |
| --- | --- | --- |
| **AX27** | `ax27-taste-ledger.md` | Keep/Undo history becomes a bounded local prior that re-ranks proposals |
| **AX28** | `ax28-demonstration-compiler.md` | Record one edit by hand; get a reviewed Procedure that batches the other forty |
| **AX29** | `ax29-ghost-run.md` | The keyless local planner speculates the whole task on a throwaway branch while you type |
| **AX30** | `ax30-critic-bench.md` | Deterministic local critics judge each edit; verdicts feed the FA7 scoreboard |
| **AX31** | `ax31-centaur-turn.md` | A capability gap pauses the run and hands **you** the brush as one witnessed step, instead of ending it |
| **AX32** | `ax32-procedure-provenance.md` | Signed, portable procedure files with a manifest diffed against the importer's own policy |
| **AX33** | `ax33-touch-review.md` | The review half of the lifecycle, usable at 375 px |

## 6. Lane mechanics

Verified on this machine, 2026-08-27.

**Model and effort.** `~/.codex/config.toml` says `model = "gpt-5.6-sol"`,
`model_reasoning_effort = "ultra"`. **Both `~/.claude/bin/codex-handoff.sh:2,114` and
`~/.claude/commands/codex.md` are stale** — they say `gpt-5.6-terra` and claim the default effort is
`medium`. The banner is cosmetic; `codex exec` reads the config. **Pass `-e` explicitly on every
lane.** Note `job_max_runtime_seconds = 1800` — a 30-minute hard cap on Codex sub-agent jobs.

**Worktrees.** One per lane, from **local `main`** (the tree is 33 commits ahead of `origin/main`;
briefs must not say "from origin/main"). Use the sanctioned root and **globally unique basenames** —
`codex-handoff.sh:59` sets `RUN_TAG="$(basename "$WORKDIR")"`, so two lanes sharing a basename
silently overwrite each other's receipt, and `:62` truncates the last-message file on start.

```bash
git -C "/Users/josenunez/Projects/Photo Editor" worktree add ~/.gimpshop-worktrees/ax5-brief -b ax5-brief main
cp -Rc "/Users/josenunez/Projects/Photo Editor/node_modules" ~/.gimpshop-worktrees/ax5-brief/node_modules
~/.claude/bin/codex-handoff.sh -C ~/.gimpshop-worktrees/ax5-brief -o ~/.gimpshop-worktrees/ax-receipts -e ultra "$(cat .codex/ax5-brief-object-and-queue.md)"
```

`cp -Rc` is APFS copy-on-write (~2 s) and is what `AGENTS.md:360-362` requires: **worktrees must not
share `node_modules` by symlink when any of them runs a dev server** — concurrent servers share
`node_modules/.vite/deps`, and one re-optimizing hands the others a second React instance. If a lane
touches `package.json`, it needs a real `npm ci`.

**Receipts.** Always pass `-o`; without it no receipt is written at all (`:64-65`).
`produced_work=yes` iff `commits_since_base` is neither `0` nor `n/a` — so **`exit=0` does not mean
work happened**, and `produced_work=NO` does not mean nothing changed (uncommitted edits show only in
`dirty_files`). Poll for the `.receipt` file, not the PID.

**Commits.** Conventional Commits, lowercase imperative, no trailing period; scopes appear only as
`docs(plan):` and `spec(agentic):`. Lane branches merge with merge commits, not squashes, so lane
messages survive into `main` history.

## 7. Verification standard

Per `CLAUDE.md` and `AGENTS.md`, every lane runs, in order: `npm run lint` (zero errors; the
warning budget is 33 and **must not grow**) · `npm run typecheck` · `npm run build` ·
`npx vitest run --no-file-parallelism` · `npx vite-node scripts/check-bundle-budget.ts` ·
`npm run docs:check` · `npm run automation:check` · `npm run automation:artifacts:check` ·
`npm run agent:parity:check` · `npm run ui:contract:check` · its own e2e suite · a live in-browser
exercise. Baseline: **871 test files / ~11,158 tests, 1 skip; lint 0 errors / 33 warnings.**

Three rules that are not negotiable, all of them earned:

1. **Never weaken a fail-closed test to make it pass.** Where AX genuinely must invert one (AX8's two
   cost guards), it does so *under a named ADR*, converting the assertion to the new behaviour rather
   than deleting it.
2. **Never delete an `eslint-disable` comment.** `AgentRunWorkspace.tsx` carries exactly two
   (`:5049`, `:5745`), both with hand-written justifications.
3. **Verification is the orchestrator's, not the lane's.** A lane reporting "23 tests passing" is a
   claim. Every landed lane is mutation-audited: break the source, require the named test to go red,
   restore byte-identically, record the sha256. Beware equivalent mutants over layered guards.

**Regeneration, never hand-editing:** `docs/generated/*` and `automation-agent-kit/*` come from
`npm run automation:manifest && npm run automation:agent-kit`.

**The orchestrator writes every `PLAN.md` entry.** Lanes editing `PLAN.md` is the one reliable source
of merge conflicts (`docs/agents/spec-authoring.md:48-50`); a lane hands back the paragraph it would
have written. Program entries use the `## Agent-experience AX<N> — <title> (<date>) <emoji>` heading
form, following the `## Frontier-agency M1 —` precedent at `PLAN.md:9386`.

## 8. Spec-then-falsify

Every `file:line` in this document and in every AX lane spec was read against the working tree and
**is still a hypothesis**. When one dies on contact, the lane records it in its own spec file as a
dated blockquote — `> **DEVIATION (implementation, YYYY-MM-DD): …**` — with the true `file:line` and
what was built instead. It does not silently build the specced design anyway, and it does not
silently substitute its own.

This is not ceremony. In IMP61, **two of three lanes corrected the orchestrator's spec against
source, and one killed its own premise and backed its work out** — which is the outcome the rule
exists to produce. Specs in this repo are hypotheses; reality wins, and the deviation is recorded in
the spec, not worked around in the code.

### 8b. When a lane spec contradicts its ADR, the ADR wins

**All 33 lane specs were written before AX4 drafted the ADRs**, so a spec can carry a design its own
governing ADR later rejected. This is a structural feature of the program's ordering, not a mistake to
be surprised by — and it will happen again.

**The rule: the ADR governs; §3 of a lane spec is explicitly labelled *suggested* and is deviatable.**
A lane that finds the contradiction must **stop and escalate** rather than pick, and then record the
resolution as a dated deviation blockquote in its own spec — including any §4 file-ownership entries
that the resolution makes unnecessary, so the orchestrator can see why a file list shrank.

**Third instance, 2026-08-27 (AX19) — and this one leaves a hole worth naming.** The spec's §3.3
wanted a counted standing grant spanning up to three segments *across* continuation seams. ADR 0061
Decision 3 kills a grant "at segment end, budget cliff, **continuation seam (a new run id)**, Stop,
drift teardown, and an age bound", and Decision 4's count is "a maximum number of auto-consented
**observations** … a consent counter, never a budget" — a count of observations inside one segment,
not of segments. The Alternatives section separately rejects parking a grant on the durable
Assignment, closing the other route. So the design was not unauthorized; it was **contradicted by
name**. The lane shipped §3.2's carry half alone and refused to amend an ADR from inside a lane.

**The consequence, stated plainly: the "segment train" as originally imagined — a run that continues
itself across seams — remains unbuilt, and now has no ADR path.** Continuation still costs a fresh
preview and a fresh consent at every seam. Anyone who wants otherwise must amend ADR 0061 or mint a
new one first; it is not a lane's call. **Downstream re-briefing this forces:** AX20 planned to import
grant/liveness/spend pure functions that do not exist, and AX23 planned to inherit a counted grant it
must now mint itself under its own half of ADR 0061.

First instance, 2026-08-27 (AX6): the spec mandated a new IndexedDB database plus a hand-maintained
`PRIVATE_DATABASES` append; **ADR 0058 decision 4 mandates `localStorage` under a `gimpshop:` key and
explicitly rejects the IndexedDB alternative.** The ADR is right, and its argument is not new — it is
inherited verbatim from the shipped `agentOperationPolicyStore.ts:1-14`, which chose localStorage under
ADR 0014 for exactly this reason: `clearGimpshopStorage` erases every `gimpshop:`-prefixed key with
zero edits elsewhere, so **cleanup cannot be forgotten**, whereas a forgotten `PRIVATE_DATABASES`
append is a silent privacy hole. Fail-safe beats fail-forgetful for local-only data. (`AGENTS.md:420`'s
"IndexedDB-only" line does not bar this: it sits in the *upload* guardrail and scopes to library
projects, history, FSA handles, and local recovery.) AX5's and AX7's specs already inherit the same
reasoning, so AX6's was the outlier.

**Two constraints the ADR itself does not carry, added by the orchestrator and binding on every lane
that stores in localStorage:** it throws `QuotaExceededError`, so bound the record count (the
run-history LRU caps at 50), bound the text fields, and make the quota path **fail closed and
visible** — a silently dropped record is the same class of defect as AX3's module reaching install
precache under a green gate. And **reading never writes**: a malformed stored value stays on disk for
the operator to inspect, per `agentOperationPolicyStore.ts:12-14`.

## 9. Out of scope, permanently

- **A backend, a server, Electron, or native deps.** Every AX feature is client-side. Scheduling is
  tab-open only; AX20 says so in its own UI copy rather than implying otherwise.
- **New provider tool declarations** (§3.2). Frontier M6 owns the cap raise.
- **General computer use.** A browser tab cannot drive other applications; this is a platform fact
  inherited from `.codex/north-star-frontier-agency.md:109-111`.
- **Provider-quality claims.** Nothing in AX measures whether a frontier model produces good photo
  edits. AX30 feeds the FA7 scoreboard; FA7 remains the only instrument that could answer it, and it
  still has few measurements.

## 10. Shared-file ownership rules (from the Round 0-1 conflict audit)

Thirty-three lanes writing into one repo collide in predictable places. These rules were derived by
auditing the first eight specs' actual §4 sections against each other; apply them to every lane brief
before handoff.

**Fatal, already fixed above:** AX0 × AX2 on `AgentRunWorkspace.tsx` → the Round 0a/0b split.

**Fatal, fix at brief time:** AX5 × AX8 both claim `src/ui/automation/runWorkspace/copy.ts` in
Round 1 — and AX8 ships `copy.byoKey.policy.test.ts`, a **new source-text scanner over that file**,
so AX5's added strings can turn AX8's brand-new test red on land order alone. This is semantic, not
textual; do not resolve it by land order. **Fix: AX5 does not touch `copy.ts`.** Its strings move to a
new lane-owned `agentBriefCopy.ts`, which also helps AX5's own byte case — `copy.ts` is boot-adjacent
and install-precache headroom is 0.34 kB.

**Append-anchor files.** `CHANGELOG.md` is claimed by AX5, AX6, AX8 and AX9. Each lane adds its bullet
as the **last** line of `[Unreleased]` and never reorders, retitles, or reflows a neighbour; conflicts
then resolve by concatenation. `runWorkspace/types.ts` (26 importers) is parallel-safe **only** for
appended declarations — no lane may touch `AgentRunStage:13-30` or `ProposalDecision:58`, and each
lane gets a named append anchor.

**Contiguous-subsection files.** `docs/AUTOMATION.md` is claimed by AX6, AX8 and AX9. AX6 already
constrains itself correctly — "one new subsection, appended at the end of the existing Agent Run
material, single and contiguous". Every other claimant inherits that same shape, and **no lane may
edit `:1466` or the ordinal-addressing clauses**, which AX4 and AX14 both depend on.

**Line-range ownership.** `AgentRunWorkspace.regions.test.ts` is split: AX0 owns the walker
(`:21-30`); AX2 owns the `REGION_MEMBERSHIP` matrix (`:41-68`) and the mount-count assertions. Neither
touches the other's range, and neither touches the class-C parent-root pins at `:181-195`.

**Designed handoffs that look like conflicts but are not.** AX3 × AX5 on `vite.config.ts`: AX3
falsified its own premise — `evaluateSourcePathPinExistence` **fails a dead pin**, so AX3 reserves the
lazy root in the gate and the SW builder but *cannot* write the source pin; AX5 writes the one pin AX3
is forbidden to write. Both reports must state their side so the orchestrator can confirm the seam
from both ends.

**Fatal, fix at brief time (Round 4):** AX17 × AX18 both claim `src/app/AutomationWorkspaceHost.tsx`.
AX17 takes "the third `lazy()` mount and its open-request parse only" and flagged the collision itself;
AX18 takes "the Jobs producer effect only". The scopes are disjoint as written, so this is resolvable
— but only if both briefs carry the qualification. **Give AX18 the file and make AX17's mount a
handoff**, or land AX17 first and require AX18 to rebase; do not let two Round-4 lanes edit an
`src/app/` coordinator on trust.

**The standing warning every lane brief carries — corrected 2026-08-27.** The regions scanner's
universe is **not** program-wide. `AgentRunWorkspace.regions.test.ts:17-40` scopes `productionSources`
to `runWorkspace/**/*.tsx` plus `AgentRunWorkspace.tsx`, so a module *outside* that directory may
quote a marker string freely — AX18 proved this and it narrows the warning materially. The rule that
stands: **a lane editing any non-test `.tsx` inside `runWorkspace/` is in the scanner's universe even
when it does not own that test** (AX5 is exactly this case). If the suite reddens, stop and escalate;
do not reach for a file outside §4.

## 11. Program risks

1. **AX2 is the load-bearing bet.** If the region seam cannot be built safely, Rounds 2-6 collapse
   from parallel to serial and the program's calendar roughly triples. It is the first lane to
   verify and the one most worth over-auditing.
2. **19.6 kB of agent-chunk runway against 30+ features.** AX3 must land real sub-segments, and every
   subsequent lane must measure rather than assume. The fix when a budget trips is to keep the module
   off the graph, never to raise the fence.
3. **Eight ADRs is a lot of authority movement for one program.** They are deliberately separable and
   individually revertible; if the owner declines one, exactly one lane stalls rather than the round.
4. **`AgentRunWorkspace.tsx` at 8,060 lines with no seam** is where regression risk concentrates.
   AX0 and AX2 both target it, and both are Round 0 for that reason.
5. **Test churn concentrates in three places** — `agentProviderTurn` snapshots, receipt parity, and
   the `AgentRunWorkspace` suites. Each lane regenerates deliberately and says so in its commit; a
   blind snapshot update is the named failure mode.
