# Agent Run improvement slate — four expert lenses, collided

**Date:** 2026-08-12 · **Status:** ⚠️ two tranches executed (PLAN.md:7199, :7266) and at least one
item explicitly rejected; the remainder is still open. **Check PLAN.md before picking anything from
this slate** — re-proposing a shipped item is the failure mode this file is most likely to cause.
**Method:** four independent Fable design critiques — first-run UX, live-run information design,
harness capability, trust calibration — each grounded in file/line evidence, read-only. Every
load-bearing claim below was independently re-verified against the tree before inclusion; citations
are to verified locations, not to the critiques.

**The one-sentence synthesis:** the safety architecture is exceptional and finished; what remains is
that the surface still *speaks the safety architecture's language instead of the user's*, several
shipped strings and layouts were silently invalidated by later changes, and the harness's own best
machinery — plan mode, the repair loop, the preflight partition, the insights store — is built but
dark, gated behind gestures and gaps no first-run user will cross.

---

## Tier 1 — the UI contradicts the product (verified defects; XS–S each; no ADR)

These are not opinions. Each is a statement the surface makes that is false today.

| # | Defect | Evidence | Fix | Effort |
|---|---|---|---|---|
| 1.1 | The shipped keyless build's primary mode tab says **"Gemini Run"** — the first named concept is a provider that is not there, contradicting the "On-device" pill and "No network request is made" consent copy beside it | `AgentRunWorkspace.tsx:6264`, hard-coded regardless of `localAiCompanionEnabled`; label predates ADR 0024 | Rename to **"Interactive Run"** in every build (the tab names the mode, not the vendor; run source already has its own disclosure). Sweep: manual `agent-run.md:125,131`, ≥4 e2e locators | XS + rename sweep |
| 1.2 | During the most decision-critical state, a full-width accent button reads **"Approve Proposal Above"** — but IMP30 moved the proposal card *below* it. It points away from the decision, disabled at 45% opacity | `AgentRunWorkspace.tsx:4617` (label), proposal renders in the Decision region below | While a proposal is pending: enabled **"Go to Proposal Review ↓"**, calling the existing `focus.bind("proposalDetailsHeading")` + scroll | S |
| 1.3 | A *matched* composite goal ("warm vintage look" — a starter the manual advertises) refuses with `goal-unsafe-for-local-planner` when Plan Mode is unarmed — a **wrong diagnosis code**; the goal was matched, not unsafe | `agentLocalPlanner.ts:428-437`: plan-proposal only if `planArmed === true`; else falls to the unsafe refusal | Covered structurally by 2.1; at minimum, a distinct refusal code + copy naming Plan Mode | XS (code) |
| 1.4 | `accessibility.md` Known Gaps still says budget pressure "is not passed to the narration channel"; it is | doc line 412 vs `AgentRunWorkspace.tsx:7354` | Delete/rewrite the stale entry | XS |
| 1.5 | Basis points reach user-facing decision copy: "80 bp short", "200–800 bp". FX-desk vocabulary for photographers; the measurement *is* bp-resolution so this is presentation only | `AgentRepairOfferCard.tsx:91-99`, `OutcomeVerdictBadge.tsx:10-19`, `AgentRunWorkspace.tsx:7104-7109` | Render percent ("2.4% short of the expected change") + humanized metric names ("median brightness"); keep bp in `data-*` and receipts for audit | S |
| 1.6 | Plan steps that mutate the document are visually indistinguishable from those that don't — `data-agent-plan-step-mutates` exists only for tests | `PlanReviewCard.tsx:86-101` | Visible words-not-colour suffix on mutating steps: `· edits the image` | XS |
| 1.7 | Numeric value+unit pairs can wrap mid-value at the 380px minimum ("240 / bp"), and the diff viewer's side-by-side uses a **viewport** breakpoint inside a **container-sized** column, so before/after evidence renders ~166px wide | `AgentDiffViewer.tsx:223` (`sm:grid-cols-2`); same class in `AgentCandidateContactSheet.tsx:79,141` and `ProjectAutomationWorkspace.tsx:1005`; wrap sites in `AgentRepairOfferCard.tsx:92-98`, `ProposalPreviewControls.tsx:84-86` | `whitespace-nowrap` on value+unit; container queries (`container-type: inline-size` on the workspace body) for the two-up grids. Same defect class as the Layers-panel truncations | S–M |

Tier 1 is one lane: a single "the surface tells the truth again" pass, all inside
`src/ui/automation/`, no authority changes, mostly copy/layout + test/manual sweeps.

---

## Tier 2 — light the dark machinery (capability; ranked by capability-per-ADR-cost)

The harness finding, verified: plan mode, plan-derived budgets (up to 8 mutations, ADR 0022), the
repair loop (ADR 0026), the preflight partition, and the insights store all exist — and each is
dark for a reason that is a design choice, not a safety requirement.

### 2.1 Auto-offer the plan card for matched composites — **XS, ADR 0013 one-paragraph amendment**
`planCompositeLocalTurn` emits the plan-proposal only when the operator pre-armed a checkbox the
starters never mention; otherwise a matched composite refuses (1.3). The protocol already declares
the plan-proposal kind inert — consumes no budget, executes nothing, becomes review-timing relief
only after explicit approval (`agentRunProtocol.ts:162-168`). Emit it anyway; arming becomes a
preference. **The highest capability-per-line change available in this codebase**: it turns the five
advertised composite recipes from dead ends into the product's teaching moment for plans.

### 2.2 Make the repair loop reachable keylessly — **S–M, no authority ADR (0026 evidence note only)**
ADR 0026 shipped this cycle and is **dark in the shipped build, twice over** (verified):
composites never carry an expectation (`emitTurn` default `expectation = null`; no observe step, so
no baseline), and even a fired repair cannot vary the parameter — the execution policy proves every
numeric against the operator's goal text, so re-attempts re-propose the same value and terminate
`non-converging` on attempt two. ADR 0026's own motivating example ("remove background…coverage
decreases") is unreachable: `remove` is a whole-goal unsafe term.
Fix: (a) closed expectation templates per composite step + one prepended `inspect_image` for the
baseline (cost budget covers it post-ADR 0025); (b) wire the existing **Compare Strengths** staging
into the repair card so the *operator's* pick supplies the varied value — human-in-loop repair, no
policy loosening. Pairs with 1.5 so the newly-lit surface speaks percent, not bp.

### 2.3 Instrument the funnel top + surface the expectation base rate — **S, no ADR**
Two verified store gaps with one shape: (a) every keyless refusal journals a generic
`no-safe-action` — `goal-unmatched` (lexicon too small), `goal-ambiguous` (matcher tuning), and
`unsafe-shape` (route to handoff) are indistinguishable in every stored record, so the roadmap
cannot see why users bounce; (b) `agentRunInsights.ts` contains **zero** occurrences of
"expectation" — per-run matched/missed verdicts are stored and never aggregated, so the one number
that would calibrate trust in the advisory badge is withheld. Both are counts over closed
vocabularies, device-local, nothing leaves. Render the base rate as counts, never a percentage, and
never adjacent to Approve (trust agent's anchoring caveat).

### 2.4 Partition instead of veto — **M, ADR 0024 amendment**
One unsafe word anywhere vetoes the whole goal: "brighten this and crop to square" refuses
everything, including the brighten the planner serves. Meanwhile `agentGoalPreflight.ts` already
partitions goals against the full catalog into Agent Run / Local review / Manual chips — advisory
only, never fed to the planner. On a mixed goal: propose the supported clauses as a plan, render the
remainder as a named human-handoff list on the plan card *and in the receipt* so "partially done"
can never masquerade as "done". Refuse only when zero clauses are supported. Amendment wording:
"the honest ceiling is a partition, not a veto."

### 2.5 Plan synthesis for multi-clause goals — **M, one new ADR**
"Warm it up and sharpen" scores two intents equally → `ambiguous` → refusal (verified,
`agentLocalPlannerLexicon.ts:404-413`). Every downstream piece for N-step work exists: plan parse
admits 2–8 steps, budgets scale to 8 mutations, the allowlist covers the classes. Missing: one
module — clause segmentation → per-clause single-intent match → per-clause argument extraction at
act time (values still from goal text, so `agentExecutionPolicy` holds byte-unchanged). The new ADR
pins the segmentation grammar and "a synthesized plan may only union individually-admissible
intents". This is the "feels like Claude Code" unlock.

### 2.6 The Jobs bridge — **M–L, one new ADR; answers "remove background from all images" honestly**
Verified constraint: a run binds one `documentId`, so no per-run ceiling raise can serve N-document
work — "run" is the wrong unit, and the right unit already exists: Jobs' project batch with an
approved canary. Missing: any path from a settled run to it. On a settled run whose committed
mutations are recipe-expressible, offer **"Apply this result to more images…"** — mint an
`AutomationRecipe` from the committed steps, open the existing Jobs enqueue flow with the current
document pre-selected as the reviewed canary. Every existing Jobs consent stays human; destructive
ops are structurally non-expressible in the mint. Precedent: the `ai-treatment-plan-v1` provenance
lane (ADR 0003).

---

## Tier 3 — calibrate, don't just gate (trust; each carries a named backfire risk)

The trust finding, verified: the system never observes the reviewer. No streak counter, no
decision-latency tracking, no fatigue-responsive behaviour anywhere in `src/` — while ADR 0010's own
context section names review fatigue as the motivating problem.

| # | Proposal | Effort | Backfire risk (must ship with mitigation) |
|---|---|---|---|
| 3.1 | **Streak-aware deferral offer**: after ~5 consecutive keeps of one allowlistable class *with pass verdicts*, a dismissible card navigates to the existing two-click allowlist surface. Offers only; never grants; once per run; recorded in the journal | M | Arrives when vigilance is lowest — a compliance nudge in calibration clothing unless the pass-verdict requirement and two-click ceremony hold |
| 3.2 | **Verdict-coupled action hierarchy**: on a *fail* card, Undo becomes visually primary (Keep drops to secondary), aligning salience with the system's own "undo recommended". Verified inversion: `OutcomeVerdictBadge.tsx:94` recommends undo while `DeferredMilestoneReview.tsx:23` keeps Keep as accent-primary | XS–S | Grants the advisory badge de facto authority through salience. Fallback if judged disqualifying: copy-only ("Undo is the recommended answer for this card") |
| 3.3 | **Disclose the deferral promotion at grant time**: deferred review auto-undoes a missed expectation (`agent-run.md:610`) — the advisory badge becomes an *actor* — and the Confirm Allow copy never says so. One sentence | XS | None worth naming; mild allowlist-adoption drag is an acceptable price for accuracy |
| 3.4 | **Three-voice epistemic grammar**: "Agent says" (exists, good) / "Agent predicts" (the `Expects:` line currently borrows system-voice authority inside the validated-fields block) / "Measured on this device" | S | Label proliferation → banner blindness; state the "agent sets the bar, system measures" nuance once, not per card |
| 3.5 | **Progressive disclosure of the authority cluster** (first-run agent's #4) + **risk-proportional consent copy** (trust agent's #7): hide the Reviewed Procedure tab until a procedure exists; collapse the trust dial to "Every change is reviewed before it runs." when only one position is enabled; keyless consent shortens to one sentence with the paragraph one disclosure away, provider consent stays verbose | M | Short consent trains skimming; keep the ceremony's *structure* byte-identical across sources so shape, not word count, carries the habit |
| 3.6 | **Budget HUD: summarize until pressure** — one numeric line while all axes are `ample`, auto-expand (and stay expanded) the moment any axis leaves it. The teaching notes never change and currently sit above the preview for the whole run | M | Narration reads `burndown.pressure` upstream and is untouched; HUD tests and the F3 no-double-announce invariant must survive |
| 3.7 | **Plain account in the receipt**: a deterministic rendering of the closed summaryCodes into the manual's own sentences, parity-tested like `journalSummaryCodeParity`, beneath the raw grammar — so the person the receipt protects can read it | M | Fluent narrative reads as more complete than the codes license; the non-claims ("not proof of saved output") must appear in the same plain voice |

Also in tier 3, from the first-run lens: refusals become redirects (a "Show What It Can Do" button
on refusal copy — chrome around the closed strings, not rewrites), starters open by default on a
true first run, Cmd+Enter performs the current primary action instead of documented dead air, and
the repair card stops explaining allowance economics ("an undone attempt doesn't count against this
run's edit limit" replaces the refund arithmetic).

---

## Recommended sequencing

1. **Tier 1 as one milestone (IMP34): "the surface tells the truth."** Small, no ADRs, every item a
   verified falsehood. The Gemini tab rename alone changes what the product *is* to a first-run user.
2. **2.1 + 1.3 + 2.3 immediately after (IMP35): light the plan card, fix the refusal codes,
   instrument the funnel.** XS+S; makes every later lexicon decision evidence-driven, and composites
   — the product's best keyless feature — stop refusing their own advertised goals.
3. **2.2 (IMP36): make ADR 0026's repair loop real in the shipped build.** It shipped this cycle and
   is currently unreachable keylessly; that gap is the difference between a marquee feature and a
   changelog line.
4. **Owner decisions, each gated on its ADR:** 2.4 (partition), 2.5 (plan synthesis), 2.6 (Jobs
   bridge). 2.6 is the honest answer to the original ambition — "remove background from all images"
   — and 2.5 is the day-to-day "feels capable" unlock. They compose: partition feeds synthesis feeds
   the bridge.
5. **Tier 3 interleaves** — 3.3 and 3.2-fallback are XS honesty patches that can ride any milestone;
   3.1 (streak offer) should wait for 2.3's instrumentation so its trigger is tuned on real streak
   data rather than a guessed N.

## What was deliberately not proposed

Raising the 4-mutation authority ceiling (wrong unit for the goal it would chase — see 2.6); any
removal of human review from destructive operations (fixed constraint in every lens's brief); an
expectation-met *percentage* near the Approve button (anchoring; counts only, and far from the
button); auto-granting the streak offer (the offer navigates, the human grants).


---

## Owner decisions (delegated; decided 2026-08-12)

The owner delegated all remaining picks. Decisions and reasoning:

**GREENLIT for the second tranche (IMP35):**

- **2.2 Repair reachability for composites** — the marquee ADR 0026 feature is dark in the shipped
  build; that gap is the difference between a feature and a changelog line. Both halves: closed
  expectation templates + a prepended observe step (planner lane), and Compare-Strengths wiring
  into the repair card so the operator's pick supplies the varied value (workspace lane, second
  wave — it depends on the expectation shape the first wave lands).
- **2.5 Plan synthesis** under a new **ADR 0027** pinning the segmentation grammar. The
  "feels like Claude Code" unlock; every downstream piece already exists. Values still come from
  the operator's goal text, so the execution policy holds byte-unchanged.
- **The funnel journaling half of 2.3** — distinct refusal codes (`goal-unmatched` /
  `goal-ambiguous` / `unsafe-shape`) reaching the journal, so 3.1's trigger can later be tuned on
  data instead of a guess.
- **First-run smalls** (ux lens #2/3/6/7): Cmd+Enter performs the current primary action; refusals
  carry a "Show What It Can Do" redirect; starters open on a true first run; one teaching line
  under Prepare Exact Preview.
- **3.4 (three-voice grammar)** — the `Expects:` line becomes "Agent predicts:", separating the
  planner's claim from validated fields.
- **3.2 in its copy-only fallback form** — fail cards state "Undo is the recommended answer for
  this card" in words. The salience flip is REJECTED outright: granting the advisory badge de
  facto authority through visual hierarchy is the backfire the trust lens warned about, and the
  manual's own caveat (a verdict measures the claim, not the picture) argues the same way.

**DEFERRED, each with the reason:**

- **2.4 Partition-not-veto** — deferred until 2.5 lands: synthesis gives partition its natural
  shape (clauses that matched become the plan; clauses that didn't become the handoff list), and
  building the handoff-list UI twice would be waste. Next tranche, with the ADR 0024 amendment.
- **2.6 The Jobs bridge** — deferred to its own milestone with its own ADR (0028). It is the
  largest item, it touches the Jobs lane's durable-executor contracts, and it deserves a spec
  written against the tree rather than a slate paragraph. It remains the honest answer to the
  original "all images" ambition and the highest-value item on the board.
- **3.1 Streak-aware deferral offer** — deliberately waiting for the funnel data its trigger needs;
  greenlighting it on a guessed N would be the compliance-nudge failure the trust lens named.
- **3.5 Progressive disclosure** and **3.6 HUD summarize-until-pressure** — both M, both heavy on
  focus-order/e2e churn, both purely additive later. Sequenced behind the capability work because
  a first run that *works* teaches more than a first run that is merely tidy.
- **3.7 Plain-account receipts** — worthwhile, parity-testable, not urgent; next tranche.
