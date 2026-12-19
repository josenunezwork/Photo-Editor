# Agent-experience (AX) program

> Historical plan archive, editorially revised 2026-09-12 from the original at `ecf9920c`.
> Archived from `PLAN.md` on 2026-09-02, oldest first. Status markers describe the archive date;
> dated *Status notes* correct later-discovered drift. For active work and the archive index, see
> [`PLAN.md`](../../PLAN.md).

This archive records thirty-three lanes completed from 2026-08-27 to 2026-08-30: runway work, the
run loop, briefing and restore, repair and provenance, the budget decision, and AX13 recovery.

---

## Agent-experience (AX) program — Round 0a: the runway (2026-08-27)  ✅

*Status note (2026-09-02): The AX program's 33 lanes were resolved on 2026-08-28 (see “AX28 and AX31 land”). This historical text is retained with editorial revisions.*

**Program spec:** `.codex/north-star-agent-experience.md`. The owner-directed objective was to make
*giving the agent a project* usable. The diagnosis was that **a run was the wrong delegation unit**:
it bound one document, lived in component state, ended with the panel, and left cross-document work
to a separate frozen-recipe system unavailable to the interactive agent. Thirty-three lane specs
(`.codex/ax1..ax33-*.md`, ~22k lines) used the IMP61F template and were audited. This entry records
the four Round-0a lanes that landed. Fable subagents implemented them in separate worktrees; the
orchestrator verified and merged them.

**Round 0 required two stages.** The conflict audit found AX0 and AX2 both claiming
`AgentRunWorkspace.tsx`, which may have only one owner per round. Round 0a assigned the workspace to
AX0 and gave AX1, AX3, and AX4 disjoint files. **Round 0b was AX2**, rebased; AX2 alone determined
whether Rounds 2–6 could run in parallel.

### Lanes

- ✅ **AX0 — `AgentRunWorkspace.tsx` decomposition, scanners first.** Spec
  `.codex/imp61d-workspace-decomposition-scanner-first.md` (written for IMP61, unstarted until now).
  Stage 1 rewrote the source-text scanners **before** any component code moved, as its own commits:
  the region-membership and provider-recipient walkers now admit `.ts`, not only `.tsx`, and the
  rewind-port occurrence counts became a cross-file sum. Stage 2 then extracted `useAgentRunReceipt`,
  `useAgentOperationPolicy` and the run-source/stage derivations. **Orchestrator verification** (not
  the lane's claim): planting the marker `<RunCheckpointList` into the extracted
  `runWorkspace/useAgentRunReceipt.ts` turns the exact-owner assertion red (1 of 8) — the `.ts`
  admission genuinely guards extracted logic. **Recorded honestly: reverting the walker to `.tsx`-only
  is an *equivalent mutant today***, because no membership marker currently lives in a `.ts` file; the
  admission protects future extractions rather than a present one. File restored byte-identically.
- ✅ **AX1 — execution-policy dispatch seam.** Spec `.codex/ax1-policy-dispatch-seam.md`. No ADR: a
  behaviour-preserving refactor moves authority in neither direction. `classifyAgentExecutionCall`'s
  sixteen-arm `if (canonicalName === …)` chain became a frozen, exhaustively-typed
  `AGENT_EXECUTION_POLICY_DISPATCH_V1` keyed by canonical tool name, so a future lane adding a policy
  branch adds one Record line instead of a hunk in a 289-line shared function. The previously **dead**
  `executionPolicyBranch` tag (declared on all eighteen tools, read by nothing) now has a consumer
  that fails on drift — but it is deliberately **not** the dispatch key, because `validate_recipe` and
  `apply_recipe` share a tag and not a policy. Proven by a 132-row golden generated from the
  *unmodified* chain and committed **before** the refactor (`git show --stat` proves the refactor
  commit does not touch it); `agentExecutionPolicy.test.ts` is byte-identical to its base. The lane's
  load-bearing deviation: **the spec's own suggested `entry?.classify` guard would have made the
  prototype-pollution mutation an equivalent mutant**, so it implemented a falsifiable shape instead.
  **Orchestrator verification:** independently weakening that guard (`!== null` → `!== undefined`)
  turned 8 of 137 parity tests red; file restored byte-identically, sha256 `7cc5fa73…`.
  Honest cost: the file **grew** 1,694 → 1,761 lines — the seam is the deliverable, not the line count.
- ✅ **AX2 — deferred to Round 0b.** Not started; must rebase onto post-AX0 `main` and **re-derive**
  the `REGION_MEMBERSHIP` line numbers rather than trusting the spec, since AX0's extractions shift them.
- ✅ **AX3 — bundle runway.** Spec `.codex/ax3-bundle-runway.md`. Reserved four on-demand chunk roots
  before any lane emits a byte — `agent-brief-lazy/`, `agent-review-lazy/`, `agent-project-lazy/`,
  `agent-learn-lazy/` — the DT0 precedent applied to the Agent budget, all four summed with
  `agent-lazy` against the **unchanged** 300 kB fence as one family, so the gate now names which
  family spent a kilobyte. **No budget constant moved.** The lane's strongest evidence is its
  counterfactual: routing a probe module the old way put it in `dist/assets/` **and into the precache
  manifest** at install-precached `1117.96`/1118 kB — **with the gate still green, 0.04 kB to spare**.
  A module reached install precache silently under a fully green gate; that is the failure mode the
  reservation closes. The per-lane byte contract landed as `docs/agents/bundle-audit.md` §5.
  Two measured corrections to the program doc: install-precache headroom is **0.26 kB**, not 0.34; and
  because `__BUILD_SHA__` is stamped into the bundle, **a lane's before/after must be measured at one
  HEAD** or sha churn drifts every axis by ~0.1 kB and masquerades as feature cost.
- ✅ **AX4 — the authority round (docs only, no product code).** Spec `.codex/ax4-authority-round.md`.
  Seven ADRs drafted in one pass so six later lanes share one consent doctrine — *narrowed, counted,
  revocable, never deleted* — instead of inventing it in parallel: **0058** the Assignment (durable
  record above the run, `executionAuthority: 'none'` by type, resume re-prepares and re-consents),
  **0060** per-document interactive review (fourth *additive* profile; `project-l` byte-identical),
  **0061** segment-scoped preview consent (a **counted** allowance — ADR 0023's plan grant is
  uncounted), **0062** pre-authorized repair in the default posture (the ADR that ADR 0026's
  reachability section demanded), **0065** durable trust graduation (what persists is a **track
  record, never a grant**), **0066** the centaur turn, **0067** numeric verification evidence.
  **0063 and 0064 were released unused** — AX14 and AX10 each reached their own authority section and
  declined their number with arguments this session accepted. **0059 was deliberately not written:**
  the lane re-verified AX8's count-only recommendation against source and found **ADR 0025 contains no
  "never a figure" rule at all** — that rule lives only in a test comment
  (`agentRunBurndown.test.ts:509-511`), a serialization-scope decision. An unspent number is the
  better outcome. `AGENTS.md` gained the AX-envelope bullet and a guardrail clause that an ADR number
  comes from its program's schedule, never from scanning `docs/adr/`.

### Orchestrator gate sweep on the merged tree

lint **0 errors / 33 warnings** (ceiling held) · typecheck clean · build clean · Vitest **877 files
(876 passed, 1 skipped) / 11,330 tests (11,329 passed, 1 skipped)** — up from 872 / 11,159 · bundle
entry `298.09`/340, boot `521.09`/522, install-precached `1117.67`/1118 (**0.33 kB**), on-demand Agent
Run `281.38`/300 (**18.62 kB of program runway left, down from 19.60**), non-Agent on-demand
`214.27`/220 · `docs:check`, `automation:check`, `automation:artifacts:check`, `agent:parity:check`,
`ui:contract:check` all clean. Four lanes merged with **zero conflicts** — the file-ownership
discipline held.

**Limits of this round.** Round 0a shipped no user-visible AX feature; it established seams, roots,
and doctrine. AX1 parity covers 132 enumerated scenarios, not all inputs or goal text. AX3 added
attribution rather than headroom: four empty roots under one 300 kB ceiling left about 18.6 kB for
about 29 remaining lanes. **No ADR was owner-accepted**; all seven remained provisional, and an owner
rejection would stall one lane. Parallel safety improved but was not proven: two lanes adding dispatch
keys still modify one file, although their merge is now line-local instead of hunk-overlapping. No
Playwright configuration beyond `test:e2e:agent-run` ran, and the billed live configuration did not run.

## Agent-experience (AX) — Round 0b and Round 1 substrate (2026-08-27)  ✅

*Status note (2026-09-02): resolved with the AX program on 2026-08-28.*

Three more lanes landed, each implemented by a Fable subagent in its own worktree and verified by the
orchestrator. **A session usage limit killed all three mid-flight**; the lane that had been committing
incrementally lost nothing, the two that had not lost a full session of design work. *"Commit at every
green milestone" belongs in the opening brief, not the resume* — that is the durable lesson.

### Lanes

- ✅ **AX2 — the region seam.** Spec `.codex/ax2-region-seam.md`. The program's load-bearing lane, and
  it bought two things. **First**, the ten props all three regions received *byte-identically* now
  travel as `AgentRunCoreV1` over a context (`runWorkspace/agentRunCoreContext.ts`), **assembled fresh
  on every workspace render and deliberately never memoised**. That rule is not prose: the lane's M3
  froze the value with `useMemo(…, [])` and turned the workspace suite red 28 times over. Region props
  drop **56/49/65 → 46/39/55** and the three interfaces are now exported. **Second**, `REGION_MEMBERSHIP`
  stopped being one central matrix — each region declares its own markers in
  `runWorkspace/<Region>.membership.test.ts` over a shared, marker-free scanner
  (the retired Agent Run region-membership scanner), so two lanes touching different regions now touch different
  files. The scanner blanks comment prose (length-preserving, `check-ui-contract.ts` precedent) before
  the ownership scan, retiring IMP61D's marker-in-a-comment landmine **for this scanner** — proven by
  the M6-red / M7-green / M7b-red triple, where M7b shows a marker in a *string literal* still counts as
  code. The lane engaged the repo's React-identity catalogue honestly rather than skipping it: entry 6
  condemns a mutable object registered once, and this design inverts that shape.
  **Orchestrator verification** (not the lane's claim): removing the fail-closed `useAgentRunCore`
  guard turned 1 of 3 context tests red, and `runCore` is structurally a bare object literal with no
  `useMemo` anywhere near the provider. File restored byte-identically.
  **An honest process failure, reported rather than hidden:** a first e2e baseline was **discarded as
  invalid** because the lane edited the tree mid-suite and the dev server HMR'd, producing four phantom
  failures — the `docs/agents/e2e-discipline.md` rule, confirmed the hard way. Both counted runs (base
  87/87, tip 87/87) were on the shipped script against a quiet tree.
- ✅ **AX6 — the Assignment record.** Spec `.codex/ax6-assignment-record.md`, implemented against
  **ADR 0058**. The object the program was missing now exists: a named, durable, digest-sealed record
  carrying brief, constraints, success checks, scope, lifecycle and an append-only chain of segment
  references. **The lane escalated a genuine spec-versus-ADR contradiction rather than picking**: the
  spec mandated a new IndexedDB database plus a hand-maintained `PRIVATE_DATABASES` append, and ADR 0058
  decision 4 mandates `localStorage` under a `gimpshop:` key and explicitly rejects that alternative.
  **The ADR won**, and its argument is not new — it is inherited from the shipped
  `agentOperationPolicyStore.ts`, which chose the same thing under ADR 0014 because
  `clearGimpshopStorage` erases every `gimpshop:`-prefixed key with zero edits elsewhere: cleanup
  cannot be forgotten, whereas a forgotten `PRIVATE_DATABASES` append is a silent privacy hole. The
  orchestrator added two constraints the ADR did not carry — a bounded, **visible** `QuotaExceededError`
  path (a silently dropped record is AX3's silent-precache defect in another costume), and
  *reading never writes*. `executionAuthority: 'none'` is **parse-enforced, not merely typed**: the
  lane's M1 proved a tampered record with an honestly recomputed digest would otherwise parse.
  **Orchestrator verification:** independently widening that guard to accept any string turned 1 of 27
  record tests red; restored byte-identically. Verified live in a real browser — create an Assignment,
  hard-reload the tab, it survives, and starting a segment drafts the brief into the goal composer with
  **no run started and no review prompted**. Ships **unmounted** by design, so zero feature bytes.
- ✅ **AX7 — delegation profiles and the trust track record.** Spec `.codex/ax7-trust-track-record.md`.
  Round-1 substrate with **no production importer by design**: a strict closed-key codec for named
  *posture* bundles, a `localStorage` store on the same erase-path reasoning, and a pure per-class
  rollup over run history. **A profile can never carry a session grant** — mutation-proven from two
  directions (a grant-spelling injection into the serializer, and a storage touch in the codec's parse
  path), with `agentOperationAllowlist.test.ts` left **byte-unchanged**. All three claims the lane was
  told to distrust were confirmed stale or wrong: milestone mode already accepts an allowlist grant,
  `review-destructive-only` is unreachable by design, and the library carries **five** non-destructive
  classes, not two — "two" is only the trust dial's UI copy. The lane also **falsified its own spec's**
  `repairReverted` derivation (the ADR 0026 marker rides only the revert tool's null-class row, so the
  specced table computes constant zero) and replaced it with the `agentRunLimits.ts` pairing discipline.
  Bundle delta **zero to the byte**, proven by a same-HEAD A/B. What it will not claim is as valuable as
  what it will: **there is no per-class kept/undone rate**, because Keep/Undo is not journalled per
  mutation and a proven rewind truncates its own checkpoints — so it ships a documented run-level lower
  bound instead of an invented statistic.

### Orchestrator gate sweep on the merged tree

lint **0 errors / 33 warnings** (ceiling held) · typecheck clean · build clean · Vitest **891 files
(890 passed, 1 skipped) / 11,439 tests (11,438 passed, 1 skipped)** — up from 877 / 11,330 at the end of
Round 0a and 872 / 11,159 at the program's start · bundle entry `298.09`/340, boot `521.09`/522,
install-precached `1117.72`/1118 (**0.28 kB**), on-demand Agent Run `281.54`/300 (**18.46 kB of program
runway left**), non-Agent on-demand `214.27`/220 · `docs:check`, `automation:check`,
`automation:artifacts:check`, `agent:parity:check`, `ui:contract:check` all clean. **Seven lanes have
now merged with zero conflicts.**

### Corrections and a closed loop

`agentOperationPolicy.ts` and `agentOperationPolicyStore.ts` both described the operation-class enum as
**21 values**; `AGENT_OPERATION_CLASS_IDS_V1` has held **23** since ADR 0021. Found by AX7, verified by
count, corrected. Separately, AX2 flagged `PLAN.md:10068` ("IMP61C Half B still owes provisional ADR
0047") as contradicting the north star's reservation of 0047–0053 for Frontier M2–M7. **It does not:**
IMP61C *is* Frontier M3, and 0047 is precisely M3's reserved number, so the two statements agree. No
change; recorded so the question is not re-opened.

**Not claimed.** Round 0b bought a seam, not a feature — nothing a user can see shipped in any of these
three lanes, and AX6's strip is deliberately unmounted. **Whether the seam actually makes a Round-2 lane
cheaper is a claim only Round 2 can settle**, and AX2 declined to make it: parallel-safety is real for
the three region files and their membership tests, and explicitly *not* claimed for the parent
`AgentRunWorkspace.tsx`, `runWorkspace/types.ts`, `copy.ts`, or the Receipt/History/Settings/Auxiliary
props. AX6's segment chain never closes in the shipped app until AX9 wires it. AX7's numbers are proven
derived, not meaningful — nothing in AX measures edit quality. No `shipped`/`live`/`agentic` Playwright
config was run, and the billed live config never was.

## Agent-experience (AX) — Round 1 complete (2026-08-27)  ✅

*Status note (2026-09-02): resolved with the AX program on 2026-08-28.*

- ✅ **AX5 — the brief object and the brief inbox.** Spec `.codex/ax5-brief-object-and-queue.md`. A
  handoff into a busy Agent Run now **queues instead of bouncing**: a closed versioned `AgentBriefV1`
  codec (with reserved `attachments`/`regions`/`scope` shapes for AX13/AX14/AX16), a bounded FIFO under
  `gimpshop:agentBriefInbox` that **refuses when full rather than evicting**, and a pump that promotes
  the head only when the pending draft, composer occupancy and live-run gates are **all** clear —
  peek-publish-then-remove, so a failed publish is recoverable rather than lost. Creative Studio's
  Delivery bounce and Run History's "Use as New Goal" both queue now.
  **Two measurements are the lane's real value.** Its spec instructed it to import `agentRunProtocol`
  for the shared guards; doing so **hoisted the protocol cluster into install-precache at 1133.09/1118
  — a live red gate, +15.39 kB.** It duplicated two small guards instead, test-pinned byte-identical to
  their originals. And deleting the chunk pin (M7) put the modules into precached `assets/` at
  **1120.07/1118**, over budget — ~2.4 kB is the measured cost of forgetting a pin. This is also the
  **AX3↔AX5 seam closing from both sides**: AX3 reserved the root everywhere but could not write the
  pin (a dead pin fails the gate); AX5 wrote the one pin. Both reports state their half.
  **Orchestrator verification:** removing the live-run gate from the pump turned 3 of 10 tests red;
  restored byte-identically.
  **Known gap, by design and stated plainly:** no surface lists the queue yet, and the pump arms only
  after a same-session enqueue — a brief queued and then reloaded into sits until then. AX9/AX18 own it.
- ✅ **AX8 — run cost disclosure, and the number that was not written.** Spec
  `.codex/ax8-cost-disclosure.md`. Shipped **option (c): counts, never currency**, and **ADR 0059 was
  not minted** — the lane independently re-verified that `grep -in "figure"` over ADR 0025 returns
  *nothing*, and that the "never a figure" rule exists only as a test comment at
  `agentRunBurndown.test.ts:509-511`. The BYO-key arming card now states what arming buys in the
  provider's own unit — at most `maxTurns × MAX_AGENT_PROVIDER_REQUESTS_PER_TURN_V1` requests, the
  recipient by name, and the compare dialog's exact words, *"never a cost or a price"*.
  **The hard gate paid off twice.** The lane was told to confirm at runtime that `activeProviderVariant`
  is null for BYO-key before writing copy. It is — and the check found something worse than predicted:
  the settings panel affirmatively tells a BYO-key operator that the run *"makes no network request"*
  on a run that will hit `api.openai.com`. Reported, not fixed (a Round-2 workspace lane owns it).
  A turn-1 key failure also no longer reads as an agent failure: source-scoped BYO copy replaces
  *"Gemini is temporarily unavailable. Wait a moment"* on an OpenAI run, with **zero workspace edits**.
  A live "test this key" probe was **escalated, not built** — it is a third gesture beyond ADR 0046's
  two and needs that ADR amended.
  **Orchestrator verification:** injecting a `$` into the arming card turned the extended currency guard
  red; and `git diff 102fb644` over both original guard tests is **empty** — they were extended, never
  weakened. Restored byte-identically.

**Bundle ruling (orchestrator).** AX5 measured +2.65 kB on the Agent family and **escalated before
landing**, exactly as `docs/agents/bundle-audit.md` §5.2 requires of a lane over 2 kB. **Accepted**, on
four grounds: boot and install-precache deltas are **0.00** (the two tightest budgets are untouched);
the 2.31 kB sits in the dedicated on-demand `agent-brief-lazy/` root and is confirmed absent from the
precache manifest; it is *foundational* — AX13/AX14/AX15/AX16 consume `AgentBriefV1` instead of each
inventing one, so the cost amortises across four lanes; and the lane proved the cheaper-looking
alternative was 6× worse. **Consequence for every later lane: runway is now 15.64 kB across ~24
remaining lanes — about 0.65 kB each. A brief-consuming lane that builds a parallel structure instead
of reusing this one will be sent back.**

### Orchestrator gate sweep

lint **0 errors / 33 warnings** · typecheck · build · Vitest **897 files / 11,505 tests (11,504 passed,
1 skipped)** — from 872 / 11,159 at the program's start · bundle entry `298.08`/340, boot `521.08`/522,
install-precached `1117.67`/1118, on-demand Agent Run `284.36`/300 **[agent-lazy 282.05,
agent-brief-lazy 2.31]** — AX3's per-family attribution now visible in the gate line — non-Agent
`214.70`/220 · docs/automation/artifacts/parity/ui-contract all clean. **Nine lanes merged**; the only
conflict in the program so far was one `CHANGELOG.md` append, resolved by concatenation exactly as §10
predicted.

## Agent-experience (AX) — Round 2: the run loop (2026-08-27)  ✅

*Status note (2026-09-02): resolved with the AX program on 2026-08-28.*

**Four lanes in parallel — the first round to test whether AX2's seam bought real parallelism. It did:
three region lanes and the workspace lane ran concurrently and merged with exactly one conflict, a
`CHANGELOG.md` append resolved by concatenation.**

- ✅ **AX9 — park and resume.** Spec `.codex/ax9-park-and-resume.md`. Corrected the round's framing: the
  panel-close guard was never missing (IMP47's cost-stating confirm); what was missing was **the tab
  door** and a non-destructive way through the panel door. Shipped a run-scoped `beforeunload`
  registered exactly while a stage is nonterminal, **Park Run & Close** as a third door offered *iff*
  the checkpoint writer's own refusal predicate says the save would succeed, and mid-goal rehydration
  under ADR 0058 — Park retains goal text as an authority-free Assignment record and resume drafts it
  back **only when its digest equals the checkpoint's own plan digest**. Both inherited handoffs
  honoured: **AX6's segment chain now closes** and **AX5's brief pump arms at workspace mount** — each
  had zero production callers before this lane.
  **It also found and fixed a latent shipped defect**: modern Chrome reports client rects for a closed
  `<details>`' content-visibility-hidden children, so the sheet's modal focus walk disagreed with
  native Tab order and **focus could escape the modal**. Fixed with `checkVisibility()`, attributed at
  baseline in a throwaway worktree.
  **Two of its own specced mutations were exposed as equivalent over layered guards** — the legacy
  `Event.returnValue` cancel alias, and the draft path's stage re-clear — and each test was
  strengthened until the red was real. **Orchestrator verification:** inverting the Assignment
  authority guard so a non-`'none'` value parses turned 1 of 34 tests red across the record and park
  suites; restored byte-identically.
- ✅ **AX10 — goal composition.** Spec `.codex/ax10-goal-composition.md`. When preflight settles on
  `too-vague` for a reason an interview can serve, clarifier chips **append their exact visible words**
  to the operator's goal — byte-preserving, cap-guarded (disabled, never clipped), stack-guarded, and
  scanned against the very tokens the policy grammar refuses. **ADR 0064 stays unminted**: append is
  strictly narrower than four whole-textarea overwrites already shipping. It built **no** second
  capability surface, having confirmed `AgentCapabilityBrowser` already reasons over nine live document
  flags. Its own M4 survived as an equivalent mutant (reason-keying subsumes the admissibility check)
  and went six-red once every layer was neutralised. **+0.88 kB — under the line, no escalation.**
- ✅ **AX11 — decision surfaces.** Spec `.codex/ax11-decision-surfaces.md`. **The honest answer to
  partial acceptance is that it is impossible, and the lane says so.** The undo fence is *positional*,
  not class-based: every deferred card is already a non-destructive ADR 0010/0021 class and a middle
  edit still refuses, because a forward inverse would trip `foreign-commands-after-run` and destroy
  whole-run rollback plus all seven checkpoints. So the lane made the **provable** set cheap — Keep All
  Passed in one press, Undo the newest suffix behind the two-press destructive grammar, and *words*
  rather than a button for the blocked set, naming whole-run rollback as the sound route. Non-newest
  cards state the positional fact **before** the press and keep their button enabled, because a
  disabled mystery button is the named anti-pattern. Also corrected `RunCheckpointList.tsx`'s stale
  "at most three rows" to seven. **Escalated at +2.41 kB; the orchestrator directed option (c)** —
  defer the Refine card mount, since it renders nothing until AX9 wires it — landing at **+1.77 kB**.
  Copy trims were **refused**: the program does not buy runway with legibility.
- ✅ **AX12 — narrative.** Spec `.codex/ax12-narrative-and-waiting.md`. Four surfaces: an away digest
  as a pure projection over the bounded journal, a **session-measured** wait estimate (median of this
  device's own latencies, labelled "in this session", no countdown or percentage can render), a
  seven-kind failure story failing closed to nothing for unknown codes, and a closed attention-reason
  seam. It extended **AX8's BYO seam to all five remaining wrong-company codes**, so an OpenAI BYO run
  no longer reads *"Gemini is temporarily unavailable"* mid-turn. **Escalated at +2.07 kB and was
  accepted as measured**; its offer to drop the 45-second honesty sentence for 0.1 kB was **refused**.
  Honest to the end: it flagged that the wait-estimate line was the one item it could verify only in
  jsdom, because a mocked route cannot hold a stream open.

### Orchestrator gate sweep

lint **0 errors / 33 warnings** · typecheck · build · Vitest **906 files / 11,635 tests (11,634 passed,
1 skipped)** — from 872 / 11,159 at the program's start · docs/automation/artifacts/parity/ui-contract
all clean · **13 lanes merged, 2 CHANGELOG conflicts total across the whole program.**

### ⚠️ The runway is now the binding constraint — an owner decision is due

| budget | measured | limit | headroom |
| --- | --- | --- | --- |
| on-demand Agent Run | **293.11** | 300 | **6.89 kB** |
| install-precached | **1117.89** | 1118 | **0.11 kB** |

**Twenty-one lanes remain and 6.89 kB is 0.33 kB each** — below what any lane in Rounds 0–2 achieved
except the deliberately unmounted ones. Rounds 3–6 cannot land as designed against this fence.

The cause is not sprawl; it is arithmetic plus one accounting truth this round established:
**unmounted is deferred, not free.** AX6 and AX7 honestly reported zero bytes because nothing imported
them; ~3.1 kB arrived the moment AX9 wired the handoff, landing on AX9's measurement. Roughly 3 kB of
what looks like Round 2's spend is Round 1's features finally being paid for. Splitting cannot help —
**all five `agent-*-lazy/` roots sum against the one 300 kB fence**; three lanes re-derived that
independently this round.

**This is an owner call and it is deliberately not being made here.** `check-bundle-budget.ts` states
the on-demand budget is "an aggregate (rather than a feature-size exemption)", and `AGENTS.md` names
raising a fence to fit a feature as the anti-pattern — while the repo *has* repriced twice before
(boot 520→521 in IMP53; precache 1116→1118 for the `recipes.ts` split), each as its own deliberate,
measured act. The honest options are a measured reprice of the Agent on-demand fence *with the trade
stated* (only operators who open Agent Run pay; boot and install are untouched), or a scope decision
about which of the remaining 21 lanes ship. **Nothing further should land against a 0.11 kB
install-precache headroom without that decision.**

## Agent-experience (AX) — the zero-byte round (2026-08-27)  ✅

*Status note (2026-09-02): resolved with the AX program on 2026-08-28.*

With the runway at 6.89 kB and the fence decision pending, four lanes were reordered out of Rounds 5–6
and run under a **lib-only** constraint: ship the pure modules, mount nothing, target a 0.00 kB delta.
**All four complied. Their combined cost was +0.18 kB** — a single provider instruction sentence.

- ✅ **AX22 — numeric verification substrate.** Spec `.codex/ax22-numeric-verification.md`, ADR 0067.
  Two inert modules plus one taught sentence. The record — never the verdict — is the evidence:
  `buildAgentNumericVerificationV1` **re-derives every condition from the underlying measurements**, so
  a forged evaluation carrying `verdict: 'pass'` over an unverifiable assertion is still refused
  (M5 proves the re-check is load-bearing rather than inherited from the evaluator). `agentOutcomeAssertion.ts`
  invariant 2 stands unamended. It **claims no budget relief** and changed no budget constant — the
  IMP61B grave, avoided by name. Landed as **substrate and a handoff, not a working feature**: the fence
  is byte-unchanged until AX23 applies the committed H1–H4 patch, and the lane says so plainly.
- ✅ **AX24 — earned autonomy, lib half.** Spec `.codex/ax24-earned-autonomy.md`, ADR 0065.
  **The lane escalated a head-on spec-versus-ADR collision instead of picking**, exactly as §8b requires:
  its spec mandated a persisted acceptance that re-mints grants on load; ADR 0065 forbids it in terms
  ("Nothing restores a grant on load, under any wording"). The ADR won, and what replaced it is better
  than either document asked for — **the only durable object is a tighten-only suppression memory** that
  can remove offers and never create one, and fails *unreadable → no offers*. Eligibility is judged from
  derived evidence; accepting still takes one human click per session through the ordinary grant path.
  The friction win is stated honestly: **four gestures become one, per session, per earned class — never
  zero.** ADR 0010's "no remember-this" sentence needed no amendment and `agentOperationAllowlist.ts`
  gained zero edits. **Orchestrator verification:** widening the offer ceiling from the dial's manual
  surface to the full library set turned **7 of 36** tests red; restored byte-identically.
- ✅ **AX27 — taste ledger, lib half.** Spec `.codex/ax27-taste-ledger.md`. Bounded integer tallies with
  a five-decision minimum and tie-silence, 255-cap floor-halving decay, reading-never-writes, and
  inspect/reset as library functions. **Its value is mostly what it refused to build:** Compare Options
  is a closed monotone triple, the starters are two items, and `proposalParameterDeltas` carries no
  before-values — so there is nothing rankable and no parameter delta to learn from. It says so rather
  than inventing a statistic. Part (b), injecting a behavioural prior into the provider request, was
  **not built and is recommended to stay unbuilt**. It also corrected the record: the "remember kept
  result" checkbox **does** have consumers, contrary to the ideation note.
- ✅ **AX30 — critic bench, and FA7's first measurement.** Spec `.codex/ax30-critic-bench.md`. Eight pure
  deterministic critics over receipts the harness already holds, with a taste-free lexicon enforced by
  test. It argued the **diagnosis-versus-outcome-target** distinction rather than glossing it: a critic
  runs *after* the commit, is invisible to the model, and drives nothing, so it may read the bins and
  percentiles the outcome vocabulary deliberately excludes — and `AGENT_OUTCOME_METRICS` is untouched.
  A cross-model judge was recommended against and not built.
  **FA7 now has a measurement.** The instrument has had none since IMP61A. The committed
  `agent-local-planner-v1` row, verified independently by the orchestrator: **28 tasks — 11 pass,
  13 unverifiable, 4 refused (3× `goal-unsafe-for-local-planner`, 1× `goal-unmatched`), 0 fail.** The 13
  unverifiable are exactly the tasks whose predicate needs document-space image evidence that has not
  shipped. That is an honest absence, **not "almost 24 of 28 passing"**, and no test asserts a pass rate.
  **Its M8 is the round's most useful finding:** a static import of the critic from the boot graph passed
  **every byte gate green** (install-precache 1117.79 → 1117.90/1118) and was caught only by the lane's
  own import sweep — AX3's silent-landing failure mode reproduced live. With the `agent-learn` pin now
  in place the same mutation goes **gate-red at 1118.81/1118**.

### Orchestrator gate sweep

lint **0 errors / 33 warnings** · typecheck · build · Vitest **910 files / 11,787 tests (11,786 passed,
1 skipped)** — from 872 / 11,159 at the program's start · bundle entry `298.11`/340, boot `521.14`/522,
install-precached `1117.80`/1118 (**0.20 kB**), on-demand Agent Run `293.29`/300 (**6.71 kB runway**),
non-Agent `214.69`/220 · all five checkers clean. **17 lanes merged.**

### Where the program stands

**Sixteen of the thirty-three lanes remain, and every one of them ships UI.** Three of the four lanes
above additionally left a *measured* deferred bill for whoever wires them — AX22 ≈2.25 kB, AX27 ≈1.80 kB,
AX24 ≈4.8 kB (its own pair plus AX7's track record arriving with its first consumer). Against 6.71 kB of
runway, **the wiring alone exceeds what remains**, before a line of JSX. The fence decision is now the
program's gating item, not a caution.

## Agent-experience (AX) — Round 3/4 batch: briefing, carry, restore, touch (2026-08-27)  ✅

*Status note (2026-09-02): resolved with the AX program on 2026-08-28.*

Four lanes, disjoint ownership, run against the repriced fence. **Two escalated over the 2 kB line and
both were accepted as measured; four separate offers to trim honest copy were refused.**

- ✅ **AX14 — region briefs.** Spatial delegation on ordinal slots with the **wire and the policy
  byte-identical**. The composer gains a "Point at a Stored Selection" picker whose click *appends* the
  canonical `Load saved selection N.` — minted from the wire-contract bounds, never hand-written digits
  — and a binding readout that asks the **real** `classifyAgentExecutionCall` about every slot the goal
  names. The renumbering hazard is answered live: M3 proved that deleting a slot flips the readout from
  "Face" to "Shirt" under the operator's eyes while the goal text stays put. **ADR 0063 confirmed
  unnecessary and released.** +2.16 kB, escalated and accepted.
- ✅ **AX19 — the segment carry.** **The lane refused to build its own §3.3.** ADR 0061 Decision 3 kills
  a grant "at … continuation seam (a new run id)" and Decision 4's count is *observations within a
  segment*, not segments — so a cross-seam counted grant is contradicted by name. It shipped the carry
  half alone: posture, preview binding, plan-mode arm and the unserved-clause remainder cross the seam;
  **consent never does.** Its `segment-source-changed` refusal closes a real silent-provider-switch
  hole. **Two of its specced mutations were exposed as equivalent over layered guards** (M4's ordering
  is defensive, not load-bearing; M10's consent revocation is enforced independently at three shipped
  layers) and it wrote a harder one (M10b) rather than claim a proof it did not have.
  **Its most valuable finding is a program constraint:** pinning a *new* chunk costs about **+0.11 kB of
  install-precache in preload-edge strings alone**, and with value imports its pinned chunk hoisted
  `agentLocalPlanner` into a shared precached chunk — **install-precache 1146.68 kB, gate RED at
  +28.68**. It withdrew the pin; `vite.config.ts` ends byte-identical. Against ~0.13 kB of precache
  headroom this means **a lane can rarely afford to mint a new pinned root at all**. +0.88 kB.
- ✅ **AX21 — the Library restore point.** A durable road back **without touching what IMP61C Half B is
  blocked on** — explicitly not byte-exact in-place restore, and Half B is neither closed nor weakened.
  One ordinary Library version is minted at the operator's own Run press, behind six fail-closed
  refusals: it **refuses at the version cap rather than evicting a hand-saved version**, and never
  silently downgrades editable→flattened. The offer reads "Reopen pre-run version" and the copy carries
  all three limits — new tab, current document unchanged, post-run-start edits absent. Capture measured
  **≈0.94 s** on a 2000×1500 four-layer noise document. M8 (making the field required on decode) turned
  **26 of 43** store tests red, including a pre-AX21 seven-name row — the additive-optional contract is
  real. +2.20 kB, escalated and accepted. **Orchestrator note:** it shipped dormant behind three
  optional props; this round applies the exact activation patch it specified (see below).
- ✅ **AX33 — touch review, and a live shipped defect.** The lane's first finding was a **desktop** bug:
  the Keep Edit / Undo Edit consent pair used `sm:grid-cols-2`, a *viewport* query that is always true
  beside the canvas, so consent buttons rendered ~154 px wide inside the 380 px column at every desktop
  size. Fixed with **zero new CSS** by moving three grids onto the shipped container query. The
  swipe-never-approves invariant is proven by **real CDP touch drags**, not synthetic events, and its
  mutation reddened both the source guard and the e2e. It **refused to build a mobile before/after
  toggle**: below 480 px of container, Side-by-side already *is* the stacked mobile diff. §3.6.2 was
  measured (inside hash noise, but the group's only new boot-charged rule) and declined. ~+0.04 kB.

### Orchestrator integration and verification

**The merge needed a hand.** AX14 and AX19 both touched `GoalComposer.tsx`; a mechanical
concatenate-both-sides resolution — correct for `CHANGELOG.md`, wrong for code — produced a duplicate
`RunContinuationSummary` import that `tsc` caught immediately. Resolved by keeping AX19's superset
import and dropping AX14's single-symbol line. **Recorded because the auto-resolver is only safe for
append-only files, and this round is where that stopped being true.**

**AX21's activation applied by the orchestrator**, exactly as its report specified: three optional
props (`captureLibrarySnapshot`, `runIdRef`, `stage`) on the `AgentRunHistoryRegion` mount, which sits
outside the run-core provider — the falsification AX21 recorded against its own spec §3.7. Without it
the lane would have shipped a feature that never captures. Verified: typecheck clean, the restore-point,
regions and membership suites green, full suite unchanged at 922 files / 11,923 tests, +0.02 kB.

Gate sweep: lint **0 errors / 33 warnings** · typecheck · build · Vitest **923 files / 11,924 tests
(11,923 passed, 1 skipped)** · bundle entry `298.11`/340, boot `521.15`/522, install-precached
`1117.82`/1118, on-demand Agent Run `298.58`/**355** (**56.42 kB runway**), non-Agent `214.70`/220 ·
docs/automation/artifacts/parity/ui-contract clean. **21 lanes merged.**

## Agent-experience (AX) — Round 5: repair, provenance, plan editing, segment consent (2026-08-27/28)  ✅

*Status note (2026-09-02): resolved with the AX program on 2026-08-28.*

Four lanes landed serially against ADR 0062 (pre-authorized repair), the provenance-manifest decision,
and ADR 0061 (segment-scoped preview consent) — the last two explicitly built on the first two's H1–H3
handoffs.

- ✅ **AX32 — procedure provenance.** A pure manifest/envelope projection over an existing procedure
  export, plus an import-review card behind a first-use gesture. Signing was **dropped for v1** in
  favor of shipping a digest; sanitization ships as **disclosure, not default stripping** — both
  recorded as deliberate scope cuts rather than deferred work. Recorded two implementation deviations:
  `main` moved between the spec's read and the lane's start, and the inherited
  `agentProcedureProvenanceV1.test.ts` fixture needed a rebase-driven correction. Pinned to
  `agent-learn-lazy`.
- ✅ **AX25 — informed repair, Half A′.** Ships the retry outlook on the repair-offer card — predicted
  direction and distance from the last attempt — as a pure projection with no wiring into an actual
  retry. Explicitly **does not** ship Half B (the pre-authorization grant module) as running behavior:
  with AX23's handoff unlanded at the time, no grant is minted, no auto-revert fires, and no
  auto-preview renders. Handed H1–H3 to AX23 as exact file:line edits. Its own mutation audit records a
  fail-closed null-vs-zero distinction (M5: `previousDistanceBp === null` means "no previous attempt",
  never `0`) as the one most likely to be silently broken by a later edit.
- ✅ **AX26 — the plan board.** Adds a tighten-only plan-edit algebra (`agentPlanEdit.ts`) and a
  durable per-step tally, keeping the existing two-gesture (approve/decline) admission model —
  editing narrows a plan, it never patches an approved one. Touched one file outside its own
  ownership, flagged rather than silently expanded: `touchConsentInvariant.test.ts` (owned by AX33)
  scans `PlanReviewCard.tsx`'s source text for handler names and cannot distinguish a forwarded
  `onEditChange` prop from a DOM handler, so the lane added `'onEditChange='` to that file's per-file
  allowlist with a justifying comment, leaving the actual touch-ban assertions untouched. **Orchestrator
  verified this independently**: widening the allowlist further changes nothing (the allowlist alone
  doesn't enforce the ban), while planting a real `onTouchEnd` handler in `PlanReviewCard.tsx` turns
  2/16 tests red — the actual touch-ban scan still works. Both probes restored byte-identically.
- ✅ **AX23 — segment-scoped preview consent (ADR 0061).** Wires ADR 0061 end to end and completes
  AX25's H1–H3 repair handoff. **Found and fixed a real bug along the way**:
  `agentRunDocumentGeneration()` is a non-idempotent publish-order counter, so calling it a second time
  at outcome-evaluation always read as spurious drift — AX25's pre-authorized repair grant would have
  *always* refused to consume, shipping silently broken. Fixed by capturing the generation once per
  turn and reusing it for both mint and consume. **Orchestrator independently mutation-verified this**:
  re-deriving the generation live at the consume site (rather than reusing the captured value) turns
  `AgentRunWorkspace.preauthorizedRepair.test.tsx` red (1 failed / 1 passed), confirming the fix is
  load-bearing; restored byte-identically after. The lane also strengthened its own M3 proof after
  finding the spec's suggested version (checking that a consent chip disappears) survives the mutation
  it's meant to catch — the underlying grant ref stays live with no visible sign — and while
  strengthening it, found a second real bug: the primary consent checkbox's untick didn't recognize a
  segment-consented generation, leaving the grant live for the next preview. Reported honestly that its
  M5 mutation did not reproduce in the RTL harness, and that AX25's auto-preview exercise is not yet
  reachable because nothing reads `repairOriginRef` — a documented gap, not a claimed pass. Updated ADR
  0061's Status/Consequences sections to record the actual shipped outcome.

Gate sweep after AX23: lint **0 errors / 33 warnings** · typecheck · build · Vitest **936 files /
12,061 tests (12,060 passed, 1 skipped)** · bundle entry `298.10`/340, boot `521.14`/522,
install-precached `1117.76`/1118, on-demand Agent Run `306.97`/**355** [agent-lazy 301.23,
agent-brief-lazy 2.31, agent-learn-lazy 3.43] (**48.03 kB runway**), non-Agent `214.69`/220 ·
docs/automation/artifacts/parity/ui-contract clean. **25 lanes merged.**

## Agent-experience AX13 — reference attachments (2026-08-28)  ✅

*Status note (2026-09-02): recovered and landed on 2026-08-30 (see 'AX13 recovery'); the precache runway this entry warned about was repriced to 1126 kB on 2026-09-01.*

Adds a reference-attachment strip to the goal composer: drop or pick local images, inspect them, and
choose whether to append a bounded description to the goal text — with a separate, enumerated
disclosure of what's actually sent to the provider (`agentBriefAttachmentDisclosure.ts`). Per the
binding orchestrator amendment, the drop path's four size/dimension limits are enforced by a **narrow
local header probe** the lane wrote itself, with **zero import** from
`src/lib/image/encodedDimensions.ts` — avoiding the precache hazard a forecast pass had found in the
spec's original design (importing the install-precached `ProjectAutomationWorkspace` chunk's decoder
would have forced a new shared `assets/` chunk into precache). The lane's `agent-brief-lazy` chunk
binding did not hold as specced — the prefix match is case-sensitive and its files are under
`src/ui/…`, not `src/lib/automation/agent/agentBrief` — so its modules fold into `agent-lazy` instead;
not a budget problem, since all five Agent roots sum against one fence.

**Recorded three implementation deviations** in its own spec: the recipient-copy scanner was rebased
to admit both `.ts` and `.tsx`; M9's prescribed marker-collision mutation is no longer reachable
because `AgentBriefAttachmentStrip.tsx` sits outside the region-membership walker's scanned paths (a
recorded blind spot, not silently patched over); and Part B (a proposed goal-history parameter-delta
surface) is blocked pending an orchestrator-assigned ADR number, since both 0066 and 0067 are already
taken by AX31 and AX22.

**The lane's own process crashed before writing its report or running its final verification pass** —
`codex exec` exited with an empty last-message and zero commits, leaving ~2,900 lines of implementation
and tests uncommitted in the worktree. The orchestrator snapshotted the dirty tree as a `wip` commit
before it could be lost, then ran the full verification pass itself: typecheck clean; targeted and full
Vitest green (939 files / 12,077 tests, then 941/12,089 after the fix below); lint at the **0 errors /
33 warning** ceiling. **The bundle gate initially failed** — a same-fork-point comparison found install-
precache at `1118.01`/1118, **0.01 kB over budget**, because the new attachment strip imported
`Paperclip` from `lucide-react`, the only icon in the file unused anywhere else in the app, pulling
+870 raw bytes into the shared, install-precached `icons` chunk. **Fixed by the orchestrator**: swapped
the header icon to `Images`, already precached and already imported in the same file for another
purpose. Rebuilt clean at `1117.88`/1118 (**0.12 kB runway remaining — the tightest point yet**).

Gate sweep: lint **0 errors / 33 warnings** · typecheck · build · Vitest **941 files / 12,089 tests
(12,088 passed, 1 skipped)** · bundle entry `298.11`/340, boot `521.21`/522, install-precached
`1117.88`/**1118** (**0.12 kB runway**), on-demand Agent Run `316.06`/355 [agent-lazy 310.32,
agent-brief-lazy 2.31, agent-learn-lazy 3.44] (**38.94 kB runway**), non-Agent `214.70`/220 ·
docs/automation/artifacts/parity/ui-contract clean. **26 lanes merged.** ⚠️ marked because
install-precache runway is now critically thin: any further lane that shifts a shared chunk's byte
count — a new icon, a new dependency, even certain import-order changes — risks tipping the gate red,
and there is no more slack to spend without either trimming an existing precached chunk or a measured,
justified reprice of the 1118 kB constant itself.

## Agent-experience (AX) — the Sol round: five lanes planned and built autonomously (2026-08-28)  ✅

*Status note (2026-09-02): resolved with the AX program on 2026-08-28.*

The owner moved implementation to Codex on `gpt-5.6-sol` at `ultra` effort, with an explicit mandate to
plan, handle edge cases, and decide rather than ask. Seven lanes ran concurrently in detached
worktrees. **Three launch attempts were needed and the first two failures are worth recording**: the
handoff script blocks forever on `Reading additional input from stdin...` unless stdin is closed, and
`nohup … &` alone does **not** survive the launching shell — every lane died ~90 s in with `exit=0`,
`produced_work=NO`, and a log ending mid-read. A `setsid` double-fork launcher fixed it; the surviving
lanes all show `ppid=1`. **`exit=0` never means a lane did anything** — the receipt's `produced_work`
field is the only honest signal, and it read `NO` for all five on the failed attempts.

**The orchestrator repriced install-precache 1118 → 1120 kB** against a measured 1117.97 kB before the
round started. The prior reprice's 0.90 kB had been spent down to **0.03 kB** by ordinary hash-cascade
accounting across 25+ lanes plus the ADR 0060 profile literal — no new precached feature, just the
per-merge cost of renaming ~65 chunk hashes. Per-lane allocations were then handed out explicitly
(boot ≤0.60 for AX15a, precache ≤0.30 for AX20, ≤0.25 for AX29/AX31, 0.00 for AX16), because the
lanes' own amendments all cited a stale 0.18 kB figure.

- ✅ **AX20 — the overnight shift.** Durable local not-before floors for already-approved Jobs land
  live; the full shift controller and banner ship dormant. It measured the minimum subset **first** as
  instructed and finished at **+0.22 kB precache against its ≤0.30 allocation**. It kept the honesty
  the spec demanded: the tab must stay open, there is no service-worker execution path, and a floor is
  never a punctuality promise. **Orchestrator-verified by mutation**: deleting the transactional claim
  recheck (`database.ts:968`) turns `refuses a direct claim before the durable not-before floor` red —
  the coordinator's sibling filter does **not** mask it, so the two guards are genuinely independent
  rather than the equivalent-mutant pair they resemble. Restored byte-identically (sha256 match).
- ✅ **AX17 — project fan-out, second attempt.** Its first attempt correctly **stopped without writing
  code** because ADR 0060's fourth authority profile did not exist and was outside its ownership. The
  orchestrator minted `project-review-l` exactly as Decision 1 specifies and confirmed the ADR, then
  relaunched it scoped to build dormant. It shipped 5,346 lines of plan/ledger/store/conductor/panel
  as pure isolated modules at **+0.03 kB precache, 0.00 boot**, with no live mount. Its own final
  adversarial review caught a bypass in its own store — `create()` accepting an already-progressed
  ledger — and closed it in `f26bf490`. **Orchestrator-verified**: dropping only the freshness guard,
  leaving its two siblings on the same line intact, turns the store test red. Restored byte-identically.
- ✅ **AX16 — the project scope pill.** Built inside the Agent chunk per its amended criterion 9, at
  **+0.03 kB precache / +0.02 boot** (hash noise). It respected its ownership boundary exactly:
  `ProjectDetail`, `ProjectAutomationWorkspace` and the `libraryStore` hub actions are untouched, so
  the hub multi-select → "Brief the agent" gesture stays deferred and the pill renders nothing until a
  later lane supplies a scope. **Its process was killed before it could write a report**; the
  orchestrator committed its in-progress deviation record and verified it independently.
- ✅ **AX29 — the ghost run.** A keyless, on-device preview that plans the typed goal and stages every
  previewable step in a disposable branch, proving exact document/history/generation restoration before
  resolving. If any step of the family cannot be previewed, the **whole** ghost refuses — no partial
  thumbnail. **+0.04 kB precache.** It reported one gate not green — the Agent Run browser suite at
  90/91 — and, rather than claim a flake, reproduced the failure in an isolated clean worktree at the
  branch point. **The orchestrator independently confirmed it**: the test fails on `main` with AX29 not
  merged. AX29 also flagged that it could not write its own `CHANGELOG.md` entry because that file is
  outside its ownership; the orchestrator added it.
- ⬜ **AX15a — the standing project brief. Built, verified, and deliberately NOT landed.** It stopped
  on the budget condition rather than weaken validation or widen a fence, and it was right to: the
  measured cost is **+0.79 kB boot against its ≤0.60 allocation and +0.78 kB precache against 0.00**,
  taking the boot gate **red at 522.04/522.00**. **Orchestrator-verified by building the branch
  directly** — the gate is red exactly as reported. The lane also correctly argued that the
  dormant-module fallback does not apply here, because the deliverable *is* live `libraryDb`
  persistence and `libraryStore` actions; making it unreachable would delete the feature rather than
  defer its cost. **The judgment call is the orchestrator's and it is to defer.** Boot is the budget
  this repo defends hardest, it is paid by every user before first paint, and AX15a delivers **nothing
  user-visible on its own** — it is substrate for AX15b, which is itself deferred. Repricing boot for
  an unreachable feature with no scheduled consumer would be the weakest justification in that
  constant's history. The branch is kept; the standalone bill AX15b would inherit is **+920 B gzip**
  (`libraryDb` +640 B, `libraryStore` +280 B).

### The regression this round caught, and the one the unit suite could not

Verifying AX29's honest 90/91 report surfaced a **real shipped defect on `main`**, and bisect pinned
it: the first-screen e2e passes at `7fabbbc5` and fails once **AX13** landed. AX13's reference-
attachment strip mounted *between the goal and the primary action* and rendered always-expanded,
pushing **Prepare Exact Preview about 35 px past the fold at 390×720** — measured, not estimated: the
action sat at y 710–754 inside a scroll container ending at 719. The shipped guarantee that "the goal
and the current next action stay together on the first screen" was broken for every mobile-width user,
and **12,273 unit tests were green the whole time** — no unit test covers the geometry.

Fixed by the orchestrator in two steps, neither of which trims a word of copy: the strip is collapsed
into the shared `intakeDisclosure` its four siblings already use, and moved **below** the primary
action, where Plan Mode, Run source and Starters & Recent Goals already sit. AX13 had put it in the one
position that breaks the pattern. **`npm run test:e2e:agent-run` is 91/91**, up from the 90/91 AX29
inherited. The lesson for the remaining lanes: an intake surface added above the primary action is a
mobile-layout regression that only the browser gate can see.

Gate sweep: lint **0 errors / 33 warnings** · typecheck · build · Vitest **955 files / 12,273 tests
(12,272 passed, 1 skipped)** · Agent Run e2e **91/91** · bundle entry `298.14`/340, boot `521.25`/522,
install-precached `1118.35`/**1120**, on-demand Agent Run `322.67`/355 [agent-lazy 312.26,
agent-brief-lazy 2.31, agent-learn-lazy 8.10], non-Agent `214.72`/220 ·
docs/automation/artifacts/parity/ui-contract clean. **30 lanes merged**, AX15a deferred, AX18 and AX31
still running, AX28 still blocked on the owner.

## Agent-experience (AX) — the budget decision, AX15a, AX18, and AX28 unblocked (2026-08-28)  ✅

*Status note (2026-09-02): resolved with the AX program on 2026-08-28.*

**The owner raised two fences and ruled on the last blocked lane.** Boot **522 → 524 kB** and
install-precache **1120 → 1122 kB**, measured against boot 521.25 / precache 1118.35, with the argument
written into the constants themselves.

**The finding that drove the reprice corrects the AX28 amendment.** `assets/toolRegistry-*.js` is
**both a modulepreload and an install-precached chunk** — verified in `dist/index.html` and
`dist/precache-manifest.json` — so a byte added there is **charged twice**. AX28's synchronous mint
witness lands in exactly that chunk. At the old fences its expected **+0.89 kB reddened boot at
522.14**, while precache, with 1.65 kB free, would have passed. The 2026-08-27 amendment called
install-precache "the real and larger overrun": true of magnitude, **false about which fence breaks
first**. Boot was the blocker all along.

- ✅ **AX18 — the Review inbox.** A lazy Project Hub review inbox at **0.00 kB boot, 0.00 kB precache**,
  +1.98 kB Agent, widening no decision authority, persistence, provider, or eager-bundle boundary. All
  16 changed paths inside its ownership list.
- ✅ **AX15a — the standing project brief, landed after all.** Held back one round on value-per-byte
  grounds (it is substrate for the deferred AX15b and delivers nothing user-visible alone); the owner
  ruled it should land once boot had room. Measured **+0.77 kB boot / +0.77 kB precache**, landing at
  boot `522.02`/524. Brief records, `libraryDb` persistence with 400-char objective / 6-line /
  240-char-line / 160-char-decision / 24-decision caps, and three `libraryStore` actions, all on the
  existing atomic `mutateProject` path. **Orchestrator-verified by mutation**: adding `brief` to
  `toSyncableProject` in `syncEngine.ts` turns `projectBriefCloudBoundary.test.ts` red — the privacy
  boundary keeping briefs and decision ledgers off the Cloud projection is real, not decorative.
  Restored byte-identically (sha256 match).
- 🔵 **AX28 — the demonstration compiler, unblocked and running.** Four decisions recorded as an OWNER
  RULING appended to its spec: **(1)** build full mint coverage and **keep supersession** — the ~3-site
  cut is rejected, because it trades the load-bearing capability for bytes that are now paid for;
  **(2)** mint synchronously in `editorStore`, extending the already-statically-imported
  `historyRecipeMintWitness.ts`, with the "sync capture, lazy compile" split considered and explicitly
  not chosen; **(3)** two goals are **cut by decision, not missed** — ADR 0030 and
  `recipeValidation.ts:365` ban template tokens so "a Procedure with parameter slots" cannot exist, and
  milestone mode and project batch consume different artifacts so one minted artifact cannot arm both;
  **(4)** most of the spec **already ships** — the recorder, its blocker list, its all-or-nothing
  refusal, and its History-panel button all exist, and **the one real gap is that every witness
  producer is an agent executor, so no hand gesture is recordable.** Closing that gap is the whole
  lane. No new ADR: in charter under ADR 0030 §Decision item 1.

Gate sweep: lint **0 errors / 33 warnings** · typecheck · build · Vitest **961 files / 12,316 tests
(12,315 passed, 1 skipped)** · bundle entry `298.13`/340, boot `522.03`/**524**, install-precached
`1119.15`/**1122**, on-demand Agent Run `324.64`/355, non-Agent `214.72`/220 ·
docs/automation/artifacts/parity/ui-contract clean. **32 lanes merged.** AX31 and AX28 still running.

## Agent-experience (AX) — the fence-raise post-mortem and the rule it produced (2026-08-28)  ✅

The owner asked whether raising the budget was a good idea. Reviewed honestly, **it was two decisions
and only one of them holds up.**

**The precache reprice (1118 → 1120) was maintenance and stands.** Headroom had eroded to **0.03 kB**
— not enough to absorb a chunk-hash shift, let alone a feature — through ~65 filenames changing across
25 merges. No new precached feature caused it.

**The boot reprice (522 → 524) is the one that broke the repo's own rule.** `git log` shows boot has
been repriced **three times in the project's history**. The previous one (2026-08-20) bought
user-visible correctness: undo accounting that stopped a 512 MB budget under-counting a 96 MB
`Float32Array`, and an exact PNG writer that stopped `.gimpshop` saves quantizing straight alpha. This
one bought **unreachable substrate**: boot went 521.13 → 522.03, and **+0.77 of that +0.90 kB is
AX15a**, whose only consumer (AX15b) is deferred. About **85% of the day's boot growth is code no user
can reach**, paid by every user on every cold load.

The sharpest form of the criticism is that the orchestrator had written the counter-argument itself one
turn earlier — deferring AX15a precisely because boot "is paid by every user before first paint" and
the lane "delivers nothing user-visible on its own" — and then, when the fence moved, landed it anyway.
Nothing about the value changed; only affordability did. `AGENTS.md` already named "an eager import
with a raised fence" as the anti-pattern, and the AX28 amendment had named it again in writing.

**What was done about it**, rather than reverting work that is correct and verified:

1. **`AGENTS.md` gained the rule it was missing** — *dormant code does not get boot bytes, and "it fits
   now" is not a reason to spend them*. The test to apply before any reprice: **can a user reach the
   bytes you are about to charge them for?** If not: lazy, defer, or drop — do not move the fence. The
   2026-08-20 raise is named as the bar (user-visible correctness, not scheduling convenience).
2. **AX28 was told there is no third fence move.** Its addendum caps it at the measured 1.97 kB boot /
   2.85 kB precache, forbids proposing a reprice, and forbids treating the recent movement as
   precedent. AX28 is the strong case for spending bytes — it makes a person's own edits recordable,
   which is reachable and user-visible — and it is told to keep it that way.
3. **The debt was written where the next reprice will be considered**: at the `BOOT_GZIP_BUDGET_BYTES`
   constant, and on `LibraryProjectBriefV1` itself. It resolves exactly two ways — **AX15b ships and
   the bytes are paid for, or AX15b is abandoned and AX15a is removed rather than left resident.** A
   third outcome, AX15a sitting unreachable while a later lane cites this reprice as precedent, is
   named as the thing not to let happen quietly.

No code was reverted: AX15a is correct, mutation-audited work, and its privacy boundary (briefs never
reach the Cloud projection) is proven. The defect was in the byte-for-value trade, not the lane.

## Agent-experience (AX) — AX28 and AX31 land; the program's 33 lanes are resolved (2026-08-28)  ✅

- ✅ **AX28 — the demonstration compiler. The lane the budget was raised for, and it earned it.** A
  person's own gestures now mint exact local History-recipe witnesses through the recorder that
  already shipped: hand-added adjustment layers mint document-scoped `minted-adjustment-add`, hand-
  added effects mint layer-scoped `minted-effect-add`, and single-layer visibility/opacity/blend
  gestures mint `minted-layer-property`. Effect parameter, opacity, reset and settled-drag changes
  refresh the full-valued node witness. **Nothing ships dormant** — the witnesses are wired into the
  live store actions and the existing History-panel recorder consumes them with no new mount. It
  measured **+0.69 kB on boot and +0.69 kB on install-precache**, inside the capped headroom, and
  **did not ask for another reprice.** It independently re-derived the dual-membership finding:
  synchronous editor-store bytes land in `assets/toolRegistry-*.js`, present in both
  `dist/index.html` as a modulepreload and `dist/precache-manifest.json` as precached, so AX3's root
  assignment for this lane was stale. Both owner-cut goals are recorded as deviations rather than
  quietly attempted. **Orchestrator-verified by mutation on the capability the reprice was spent to
  keep**: moving the supersession skip *ahead* of the duplicate fence lets a genuinely duplicated
  `Command` slip past as a superseded one, and the recorder's duplicate test goes red. The ordering
  is load-bearing, not incidental. Restored byte-identically (sha256 match). Its honest disclosure
  that two of the 91 browser cases are pre-existing annotated `test.fail()` contracts was confirmed
  at `agent-run.browser.spec.ts:5672` and `:6124`.
- ✅ **AX31 — the centaur turn, landed dormant after a stall.** Its process **hung**: last log write
  11:56 against 16:34 wall clock, with **14 seconds of CPU across five hours elapsed**. It had
  already committed four coherent chunks, which typecheck and pass 23 tests, so the orchestrator
  killed the wedged process and verified and merged the committed work rather than restarting it.
  **Measured at 0.00 kB on every axis** — the substrate has no importer yet, so Rollup shakes it out
  entirely. That is the sharpest illustration of the program's own "unmounted is deferred, not free"
  rule: the bill is not waived, it is simply not due until a wiring lane arrives.
  **Its 13 deviations are the valuable output.** Two are live-tree findings a future wiring lane must
  honour: (1) Accepted **ADR 0066 decision 1 unconditionally routes every `unsupported-command` gap
  to the human window, including one reported on the last available turn — but the live loop cannot
  dispatch another turn at `turn === maxTurns`** (`AgentRunWorkspace.tsx:3593-3598`), so the card's
  promise that the same run continues would be false there. Adding a budget gate would contradict the
  ADR, so **the lane refused to choose either behaviour** and left it for an ADR amendment. (2)
  Invalidating the current preview does **not** by itself force fresh consent — `:2284-2304`
  auto-consents a newly prepared preview while an ADR 0023 plan grant or ADR 0061 segment grant is
  live — so a live mount must also call `revokePreviewConsentGrants()`. The lane granted no consent
  rather than half-landing the missing revocation.

Gate sweep: lint **0 errors / 33 warnings** · typecheck · build · Vitest **964 files / 12,346 tests
(12,345 passed, 1 skipped)** · bundle entry `298.12`/340, boot `522.69`/**524**, install-precached
`1119.71`/**1122**, on-demand Agent Run `324.62`/355, non-Agent `214.86`/220 ·
docs/automation/artifacts/parity/ui-contract clean. **34 lanes merged**, AX15b deferred with a
recorded bill, and **no AX lane remains blocked.**

## Agent-experience AX15b — the standing project brief editor, and the debt it repaid (2026-08-30)  ✅

**This lane existed to pay a debt, and it did — then found the bug the debt was hiding.**

AX15a had landed on a boot fence raised for it, with ~85% of that day's boot growth going to a
persistence layer no user could reach. `AGENTS.md`, the `BOOT_GZIP_BUDGET_BYTES` comment, and
`LibraryProjectBriefV1` all recorded the same two-way resolution: **AX15b ships and the bytes become
reachable, or AX15a is deleted.** The owner chose ship. AX15b was briefed with the constraint inverted
from every recent lane — **nothing may ship dormant** — because a dormant AX15b would have deepened the
debt it existed to clear.

**What shipped, reachable.** A Standing Project Brief disclosure in Project Detail: an unconditional
section with a real toggle, the editor behind `lazy()`, and the compiler/handoff in the Agent graph.
The mount, toggle and copy constants are the only things living in the install-precached
`ProjectDetail.tsx`. `agent-brief-lazy` grew `2.31 → 4.19 kB`; **nothing brief-related appears in
`dist/precache-manifest.json`.** Measured: **+0.03 kB boot, +0.60 kB install-precache** (exactly its
allocation), **+5.30 kB Agent on-demand** against ~30 kB free.

**The bug it found, and why it was invisible.** AX15a's `setProjectBrief` / `clearProjectBrief` /
`appendProjectDecision` advanced the project-wide `updatedAt`. That field is Cloud backup's
**project-granularity last-write-wins arbiter** (`syncEngine.ts:17`, sent at `:179`) — even though
`brief` and `decisions` are excluded from the upload allowlist. So a local-only brief edit on a stale
device could make its **stale allowed metadata overwrite a newer remote project.** The lane stopped
advancing that clock and stopped re-sorting on autosave. **Orchestrator-verified by mutation**:
restoring the `bumpedUpdatedAt` call and `reorder: true` turns two `libraryStore` tests red. Restored
byte-identically (sha256 match). **The bug shipped in AX15a and was unobservable precisely because
nothing could reach it** — the concrete case for the rule the reprice produced.

**It corrected the orchestrator twice, and was right both times.**
1. *First attempt, stopped without shipping.* The ruling claimed a lowercase
   `src/ui/automation/agentBrief/` editor "will fold into `agent-lazy`, which is fine". False:
   `manualChunkForPinnedSource` matches **case-sensitively** and an unmatched chunk falls through to
   install-precached `assets/`. A 296-byte editor shell behind the required `lazy()` mount emitted into
   the precache manifest at **+0.90 kB**, over allocation before the real editor existed. It measured
   it, reported it, and **deleted its own working prototypes rather than leave dormant substrate** —
   obeying the rule it had been given even at the cost of its own work.
2. *Second attempt.* Capital-`A` routing (`src/ui/automation/AgentProjectBriefEditor.tsx`, matching the
   existing `src/ui/automation/Agent` prefix at `vite.config.ts:305`) was **necessary but not
   sufficient**: a direct `ProjectDetail` → editor lazy edge still expanded Vite's precached
   dependency-name map for the whole Agent Run graph, `1119.75 → 1120.57 kB`. It used a **two-stage
   edge through an existing root** instead.

**Four further live-tree corrections**, each recorded as a dated deviation rather than silently
absorbed: §3E/AC-8 predate AX5's shipped brief inbox, so the handoff queues `{ origin: 'workspace' }`
instead of publishing; §1F's "no document-to-project provenance exists" is stale
(`projectDocumentLinkage.ts` carries a session-only witness); §3D's editor-owned disclosure would have
mounted the Agent lazy graph on **every** Project Detail open, breaking cold-offline first use, so the
shell and toggle stay precached and collapsed; and AX5's three volatile busy signals are **not** the
complete FIFO condition after a reload — a durable inbox entry can survive with all three clear, so a
direct publish would overtake an older draft. A non-empty persisted inbox is now a queue condition.

**The AX15a debt is closed.** The boot bytes are reachable, and the latent sync defect they were
hiding is fixed and pinned.

## AX13 recovery — the finished lane work the orchestrator lost, and the consent defect it was hiding (2026-08-30)  ✅

**This is an orchestrator error, found while auditing which branches were still unmerged.** AX13's
process appeared to have crashed with an empty report, so its dirty working tree was snapshotted at
**10:06** and merged. The lane was in fact still alive: it committed its finished work at **11:08** in
three proper commits on a ref that was never merged. Main therefore shipped **AX13's mid-work state**,
and `git branch --no-merged` was the only thing that ever said so.

**What that cost, and why it mattered.** The merged snapshot counted an inserted description only on
an **exact whole-block match** (`goalContainsDescriptionBlock`). Editing a single character of an
inserted description dropped it from `countAgentBriefInsertedDescriptionsV1` — while the edited text
**still travelled to the provider inside the goal**. The Reference Attachments disclosure ("N local
descriptions … sent to X") could therefore **understate what was actually sent**. That is a consent
surface, so an undercount is the failure direction that matters. The finished lane fixes it with span
projection, keeping an edited description counted until its whole inserted span is removed.
**Orchestrator-verified by mutation**: reverting the counter to the shipped exact-match behaviour turns
**11 tests red** across two files. Restored byte-identically (sha256 match).

**Five further behaviours were recovered with it**, none present in the snapshot: multi-file overflow
refused **before** any header read; one serial queue for stale and current document decodes; a Run
History retry after a transient `unavailable` result; EXIF-**oriented** browser-display dimensions; and
honest strip copy — the section is now **"Local Reference Descriptions"**, carries an `N/4 · attachment
pixels stay local` counter, states that a prepared preview uses separate consent, and says plainly that
**source pixels are never attached to the run request**.

**Integration was manual, not a merge.** The branch is stale by 30+ lanes, so merging it directly
proposed 17,578 deletions. Main had only ever touched one of the ten files
(`AgentBriefAttachmentStrip.tsx`), so the other nine were taken wholesale and the strip was resolved by
three-way merge. The conflict was instructive: **the lane had independently solved the same mobile
first-screen problem**, using a raw `<details>` where the orchestrator had used the shared
`intakeDisclosure`. The lane's version won on merit — its tests require `aria-busy` on the strip, which
the shared component does not accept, and its copy is more honest about what leaves the device. The
orchestrator's own fix survives where it was actually load-bearing: the strip still sits **below** the
primary action in `AgentRunIntakeRegion.tsx`, which is what the e2e proved was necessary.

**Bundle improved**, because the finished strip imports **no lucide icon at all** — the `Paperclip`
overrun that cost a post-merge fix is moot. Boot `522.74 → 522.66`, install-precache
`1120.39 → 1120.17`, Agent on-demand `329.93 → 331.42`.

**The lesson, recorded because it will recur:** an orchestrator snapshot of a *running* lane's dirty
tree is not that lane's output. `produced_work=NO` and an empty last-message meant the process had not
*reported*, not that it had stopped working. Before merging a rescued snapshot, confirm the process is
actually dead — and audit `git branch --no-merged` at the end of a program, which is the only reason
this was found at all.

**Docs followed on 2026-08-31.** The lane's fourth deliverable — commit `70f36f6e`, the documentation
of the recovered feature — was found still unlanded by the branch-triage sweep and cherry-picked to
main as `4f6c5ec0`: the USER_GUIDE "Add optional local reference descriptions" section, the
AUTOMATION.md contributor note, the corrected CHANGELOG wording (the shipped strip is **Local
Reference Descriptions**, not the snapshot-era "Reference Attachments"), and the lane's DEVIATION
records in `.codex/ax13-reference-attachments.md`. Conflicts resolved by keeping main's newer
"Project-scope handoff status" paragraph alongside the feature docs. `docs:check` and lint (0/33)
green. With this, every commit on `ax13-attachments` is content-landed.

Gate sweep: lint **0 errors / 33 warnings** · typecheck · build · Vitest **968 files / 12,381 tests
(12,381 passed, 1 skipped)** · Agent Run e2e **91 passed** · bundle entry `298.14`/340, boot
`522.66`/524, install-precached `1120.17`/1122, on-demand Agent Run `331.42`/355, non-Agent
`214.90`/220 · docs/automation/artifacts/parity/ui-contract clean.
