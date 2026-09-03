# Agent surface — accessibility audit

**Scope.** The ~60 components under `src/ui/automation`, including `agentRun/workspace/`, measured at
commit `04a3716` (the IMP30 foundation baseline). Excluded, because IMP30 lane G owns and has
already fixed them: `agentRun/hooks/useAgentRunKeyboard.ts`, `agentRun/workspace/focusHandoff.ts`,
`agentRun/run/AgentRunShortcutsDialog.tsx`.

**How to read this.** Five lanes restructured these components in parallel with the audit, so a line
number is a pointer, not an address — by the time you act on a finding the code will have moved, and
some of it will have been rewritten wholesale. Every finding therefore leads with the *durable*
problem — "this state is distinguished by hue alone", "this region announces on every tick" — and
cites file:line only as evidence. Fix the problem, not the line.

If a citation no longer resolves, re-locate the finding by its mechanism rather than its address:
grep for the class string (`border-danger/60`, `text-yellow-100`, `min-h-9`), the attribute
(`aria-live`, `aria-atomic`, `aria-describedby`), or the predicate named in the finding. A finding
is closed when the *property* is gone from the surface, not when the cited line is.

Severity:

- **P1** — a person cannot perceive or operate a high-stakes decision point. Fix before IMP30 ships.
- **P2** — a specific WCAG 2.2 AA failure on state-bearing content.
- **P3** — robustness and consistency; degrades under change rather than failing today.

Contrast figures below are computed against the dark theme in `src/theme/tokens.css`, against the
surface an element **actually renders on** — which, because of S0, is usually not the surface its
class list implies. AA thresholds: 4.5:1 for text under 18.66px — which is every size on this
surface — and 3:1 for non-text indicators (WCAG 1.4.11).

---

## Top ten, ranked

| # | Finding | Where the problem lives |
|---|---|---|
| 1 | Opacity modifiers on semantic tokens emit no CSS; "waiting" and "destructive" render as a default gray border | S0 — `tailwind.config.js:6-23` + ~340 call sites app-wide |
| 2 | The contract's own state palette fails AA on every surface, and fixing S0 makes it worse | S1 — `src/theme/tokens.css` + the contract's state table |
| 3 | No `success`/`warn` token, so ~150 state strings are hard-coded and vanish on the light theme (1.03:1) | S2 — `tailwind.config.js` + `agentRun/workspace/*`, `AutomationJobsDialog.tsx` |
| 4 | A batch job announces every completed target, on every job card, in parallel | F1 — `AutomationJobsDialog.tsx:934-941`, `automationJobsViewModel.ts:577-611` |
| 5 | Plan consent, milestone review, and the repair offer arrive with no announcement | F2 — `agentRun/plan/PlanReviewCard.tsx`, `DeferredMilestoneReview.tsx`, `AgentRepairOfferCard.tsx` |
| 6 | The one narration channel is missing its budget input while a second channel competes | F3 — `AgentRunWorkspace.tsx:7271-7275` vs `AgentRunBudgetHud.tsx:180` |
| 7 | Replay filmstrip: 24×12px targets 2px apart, and "this step changed the image" is yellow-only | F4 — `AgentRunReplayDialog.tsx:305-330` |
| 8 | Consent revocation is a 36px target; five authority-bearing buttons are 40px | F5 — `AgentRunWorkspace.tsx:6458-6465`, `AdaptiveBatchWorkspace.tsx:86-92` |
| 9 | `text-muted` fails AA on raised and hovered surfaces — which is where the new cards put it | F6 — `--text-muted`, ~294 call sites |
| 10 | Errors and preflight verdicts are rendered beside their control but not associated with it | F8 — `agentRun/workspace/GoalComposer.tsx:166-174`, `AgentOperationPolicyEditor.tsx:367` |

Items 1–3 are one edit each and unblock most of the rest. Items 4–6 are the difference between a
screen-reader user being able to run an agent and not.

---

## 0. Systemic findings — no leaf-component edit can fix these

These four are the root cause of most of what follows. They are token- and contract-level, they
affect every lane simultaneously, and each costs one edit to fix versus hundreds of edits to work
around.

### S0 (P1) — Every opacity modifier on a semantic token emits no CSS at all

**This is the single highest-value finding in the audit.** Tailwind 3 cannot apply an opacity
modifier to a colour defined as a bare `var(--token)`, because it has no channel values to
decompose. `tailwind.config.js:6-23` defines every semantic colour that way. So
`bg-accent/10`, `border-accent/40`, `bg-danger/10`, `border-danger/60`, `bg-accent-muted/20`,
`bg-panel/95` and friends **generate nothing** — not a faint tint, not a faint border: no
declaration.

Verified in the built stylesheet (`dist/assets/index-*.css`): zero rules match `accent\/` or
`danger\/`. The only surviving opacity modifiers are on real colour values Tailwind can decompose —
`.bg-black\/55`, `.border-white\/10`, `.bg-yellow-400\/10{background-color:#facc151a}`. That last
one is why the yellow washes of S2 *are* visible while the accent and danger ones are not.

What renders instead is worse than nothing. Tailwind's preflight sets
`*,::before,::after { border-width:0; border-style:solid; border-color:#e5e7eb }`, so an element
with `border border-danger/60` draws a **light-gray #e5e7eb border** — a neutral chrome line on a
dark panel. Lane D confirmed this in the running app: the deferred-milestone review's accent border
and both rollback danger cards render as plain grey. The two highest-stakes states in the agent
surface — "waiting on you" and "this is destructive" — currently have **no visual distinction at
all**, which is a straight 1.4.1 (Use of Colour) and 1.4.11 failure, not a contrast shortfall.

Repo-wide counts of dead classes (not only `src/ui/automation` — **grep the whole app**):

```
80 bg-danger/10      57 bg-accent/10       38 border-danger/60   24 border-accent/30
19 border-danger/40  15 border-danger/50   13 bg-panel/95        10 bg-accent-muted/20
 9 border-accent/60   8 bg-accent-muted/25  7 border-accent/40    7 bg-accent/20
 7 bg-accent-muted/10 7 bg-panel/90         6 border-accent/50    5 bg-danger/20
 4 border-danger/35   4 bg-panel/85         3 bg-accent-muted/30  3 bg-accent-muted/15
 2 border-border/70   2 bg-panel/60         2 bg-panel/55         2 bg-panel/45   2 bg-input/60
```

`bg-panel/9x` deserves its own look: those are scrims and floating surfaces that currently have **no
background**, so their text sits directly on whatever is behind them.

**Fix.** Define the tokens as channel triplets (`--accent: 59 130 246`) and consume them as
`rgb(var(--accent) / <alpha-value>)` in `tailwind.config.js`, which restores every modifier at once;
or replace each tint with a purpose-named solid token (`--surface-waiting`, `--surface-danger`).
Whichever is chosen, do it **before** the state work in S1, because turning the tints on changes
every text-contrast number underneath them — see S1.

**Do not** simply delete the modifiers and use the solid colour: `bg-accent` behind body text is a
saturated blue at 3.12–3.68:1 (S3, F11).

### S1 (P1) — The foundation contract's own state palette fails AA on the dark theme

`.codex/imp30-agent-ux-foundation.md` maps agent state to treatment, and two of the six rows
prescribe a colour combination that does not clear 4.5:1 on any surface this app has. Because the
tinted backgrounds do not currently exist (S0), the honest measurement is per surface, and the
"tinted" column is what the number *becomes* once S0 is fixed:

All figures below are computed for this audit directly from the hex values in
`src/theme/tokens.css`, per surface:

| Token as text | on `--bg-panel` #26262b | on `--bg-panel-raised` #2e2e34 | on `--bg-hover` #34343c | on its own 10% tint, once S0 is fixed |
|---|---|---|---|---|
| `--danger` #ef4444 | **4.00** | **3.59** | **3.28** | **3.63** |
| `--accent` #3b82f6 | **4.09** | **3.67** | **3.35** | **3.64** |

Every cell fails AA. (Two numbers for `--danger` are in circulation; the difference is which palette
was measured. 3.39:1 is what `src/theme/tokens.css:36-44` cites for `#ef4444` on the *light* panel,
which is exactly why `--danger` is overridden to `#b91c1c` there. On the dark palette the same token
measures 4.00:1 on panel and worse on every raised or hovered surface. The conclusion does not
depend on which figure you take — the token cannot carry text.)

Note the direction of the trap: **fixing S0 makes the text contrast worse**, because turning on a
10% tint of the same hue moves the background toward the text. Fix the token and the tint together
or the surface will regress the moment the tints start rendering.

The borders meant to carry those states as *non-text* indicators fail 1.4.11 too. Today they emit
nothing at all (S0); once restored, `border-accent/40` over its own fill measures **1.54:1** and
`border-danger/60` over panel **2.22:1**, both under the required 3:1. State borders must be solid
tokens, not alphas.

**Recommended pattern — apply it surface-wide rather than rediscovering it per component.**
Originated by IMP30 lane D while rebuilding the outcome verdict badge: put the hue on a small
non-text glyph (a 4×4 swatch or an icon), where only the 3:1 non-text threshold applies, and keep
the label itself in a compliant text colour. That satisfies 1.4.1, 1.4.3, and 1.4.11 at once and
survives both themes — which matters because, as lane D established, no emerald in the Tailwind
palette clears 4.5:1 on the dark panel without dropping under 3:1 on the light one. There is no
single text colour that works for a "succeeded" state in both themes; there is a glyph that does.

The light theme already documents the fix for exactly this problem: `src/theme/tokens.css:36-44`
explains that `#ef4444` measures 3.39:1 on the light palette and overrides `--danger` to `#b91c1c`
there. The dark theme never got the same treatment in the other direction.

**Fix.** Add dark-theme text-safe variants — `--danger-text` and `--accent-text` at roughly
`#ff8a8a` and `--accent-hover` (#7aa8ff, already 6.36:1 on panel) — and use them wherever the
token is *text* rather than fill. Raise the state borders to a solid token, not an alpha of a fill
colour. Then correct the contract table, because right now every lane is being told to build to a
failing spec.

### S2 (P1) — There is no `success` or `warn` token, so ~150 state strings are hard-coded and invert on the light theme

`tailwind.config.js:6-23` exposes exactly one semantic state colour: `danger`. Every "succeeded",
"needs review", "stopped", "unverified", and "consent required" string in the agent surface
therefore reaches for a raw Tailwind palette class, and raw palette classes do not respond to
`:root[data-theme='light']`.

Measured: `text-yellow-100` (#fef9c3) is 14.02:1 on the dark panel and **1.03:1 on the light
panel** — literally invisible. `text-emerald-200` on the light panel is 1.16:1. The affected copy
is not decorative; it is the state itself.

Representative sites (there are ~150; these are the ones that carry a decision):

- `src/ui/automation/agentRun/workspace/OutcomeVerdictBadge.tsx:44,46` — `text-emerald-200` "expectation
  matched" / `text-yellow-100` "did not match — undo recommended".
- `src/ui/automation/agentRun/workspace/StepExplanationCard.tsx:30,31` — non-destructive vs.
  "consequential, always reviewed".
- `src/ui/automation/agentRun/run/RunReceiptTail.tsx:140` — receipt rejected.
- `src/ui/automation/agentRun/run/runHistoryTone.ts:17,37` — run stopped.
- `src/ui/automation/agentRun/workspace/GoalComposer.tsx:83,84,193` — needs-human-step, outside-agent-run,
  at character cap.
- `src/ui/automation/jobs/AutomationJobsDialog.tsx:406,408,410` — job succeeded / failed / queued.
- `src/ui/automation/agentRun/AgentRunWorkspace.tsx:6180,6183,6205,6750` — companion ready / offline,
  Gemini not connected.

Class-frequency across the scope: `bg-yellow-400/10` ×46, `text-yellow-100` ×29,
`border-yellow-400/35` ×26, plus green/emerald/red-100 variants.

**Fix.** Add `--warn` / `--success` to `src/theme/tokens.css` with light-theme overrides, exactly as
`--danger` has, expose them in `tailwind.config.js`, and mechanically replace the palette classes.
This is a prerequisite for S1's fix and for most of §2 below.

### S3 (P2) — `text-bg-input` is not a real class; three accent buttons render at 3.12:1

`src/ui/automation/projectMission/FullProjectRequestWorkspace.tsx:2396, 3321, 4258` set
`bg-accent … font-medium text-bg-input`. The Tailwind colour key is `input`, not `bg-input`
(`tailwind.config.js:12`), so `text-bg-input` generates nothing and the label falls back to
inherited `--text-primary` #ececf0 on `--accent` #3b82f6 = **3.12:1**. All three are primary
actions. (`text-white` on `bg-accent`, used at 22 other sites, is only marginally better at
**3.68:1** — see F11.)

---

## 1. P1 — decision points a person cannot perceive or reach

### F1 — A batch job announces every completed target, on every job card, forever

`src/ui/automation/jobs/AutomationJobsDialog.tsx:934-941` is an `aria-live="polite" aria-atomic="true"`
region whose content is `automationJobLiveStatus`
(`src/ui/automation/jobs/automationJobsViewModel.ts:577-611`), which renders
`"Running. 412 of 1,000 targets completed. Active target 413."` — a string that changes on **every
completed target**. The region is inside the per-job card, mapped over the job list at
`AutomationJobsDialog.tsx:2027` and `:2254`, so a 1,000-target batch queues up to 1,000
announcements and several running jobs open several simultaneous polite channels. A screen-reader
user cannot hear anything else on the page, including a refusal or a consent prompt.

`src/ui/automation/jobs/AutomationCurrentRun.tsx:205-212` has the same region with the same string.

The module comment at `automationJobsViewModel.ts:573-576` says the churn is deliberate. It should
not be: the durable rule for a long asynchronous process is *announce milestones, not ticks*.

**Fix.** Announce on transitions only — status changes, first target, completion, failure — plus a
throttled progress statement at coarse intervals (every 10%, or no more often than every 20s).
`agentRun/run/AgentRunBudgetHud.tsx:43-50, 180-184` already does exactly this with its
`ANNOUNCED_PRESSURE` gate; copy that shape. Keep the per-target number visible, just not live.

### F2 — Plan consent, milestone review, and the repair offer arrive silently

The one narration channel for a run, `agentRun/run/RunNarrationLiveRegion.tsx:58-66`, is driven by
a closed 14-event vocabulary (`src/lib/automation/agent/run/agentRunNarration.ts:42-56`) and is mounted
at `AgentRunWorkspace.tsx:7271-7275` with `proposalPending`, `stage`, and `verdict`. A *proposal* is
announced. These are not:

- `agentRun/plan/PlanReviewCard.tsx:43-55` — "Review This Plan", approve/decline plus a
  preview-sharing consent checkbox. `<section aria-label>` only, no live region. The plan card is
  a consent gate; its arrival is the single most important moment in a run to announce.
- `agentRun/workspace/DeferredMilestoneReview.tsx:26-27` — deferred results awaiting keep/undo.
- `agentRun/repair/AgentRepairOfferCard.tsx:33-34` — the post-failure repair offer, including the
  measured shortfall. `aria-labelledby` only.
- `agentRun/run/RunContinuationCard.tsx:65-70` — terminal "budget reached / needs more input". The
  stage transition is announced; the *reason* is not.

All four do hand focus to a `tabIndex={-1}` heading, which announces the heading when the handoff
lands — but lane G's focus work now (correctly) declines to move focus while the operator is
typing, which is precisely when these surfaces appear. Focus is not a substitute for a live region.

**Fix.** Extend the narration vocabulary in `agentRunNarration.ts` with `plan-review-ready`,
`milestone-review-ready`, `repair-offer-ready`, and a terminal-reason event, and pass the
corresponding props at the mount site. One channel, discrete events — do not add a second
`aria-live` node per card.

### F3 — The one narration channel is missing its budget input while a second channel competes

`RunNarrationLiveRegion` accepts `budgetPressure` (`:26,32,45,56`) and
`agentRunNarration.ts:74-75` defines `budget-elevated` / `budget-critical` copy — but
`AgentRunWorkspace.tsx:7271-7275` never passes the prop, so that copy is dead on this surface.
Meanwhile `agentRun/run/AgentRunBudgetHud.tsx:180-184` runs its own polite region for the same
information. Two channels, one of them dead, and the live one is not the one the design says owns
narration.

**Fix.** Pass `budgetPressure` at the mount site and drop the HUD's private region, or delete the
narration events. Either is fine; having both is not.

### F4 — The replay filmstrip is a 12px-wide target and encodes "this step changed the image" in yellow alone

`src/ui/automation/agentRun/AgentRunReplayDialog.tsx:305-330`. Each frame button is `h-6 w-3` — **24×12 px**,
laid out `gap-0.5`, so adjacent targets are 2px apart. That fails WCAG 2.2 SC 2.5.8 (24×24 minimum)
outright, not merely the project's 44px house rule.

The same button carries the mutation marker as `bg-yellow-400/40` versus `bg-input`
(`:316-318`), while its `aria-label` (`:312`) is `Step N of M: {headline}` and never mentions
mutation. The machine-readable `data-replay-mark="mutation"` is invisible to assistive tech, and
the dialog has no legend. "Which step actually changed my image" is exactly what a person opens the
replay to find out, and it is available only to someone who can distinguish a 12px yellow swatch.

**Fix.** Widen to at least 24×24 with spacing, append the marker to the `aria-label` ("…, changed
the image"), and give the mark a second visual channel — a border style or a glyph, not another
hue. A legend under the strip costs one row.

### F5 — Consent revocation is a 36px target

`src/ui/automation/agentRun/AgentRunWorkspace.tsx:6458-6465` — the "Stop sharing previews" button is
`min-h-9` (36px) inside a `min-h-11` chip. Revoking consent should be the easiest control on the
panel to hit, and it is one of the few that misses the house rule. Same class of problem, with
authority attached, at `src/ui/automation/jobs/AdaptiveBatchWorkspace.tsx:88, 90, 92` — `h-10` (40px)
on "Inspect Test Photo Locally", "Run Disposable Test", and "Approve & Queue" — plus `:86, :87` and
`src/ui/automation/projectMission/ProjectAutomationWorkspace.tsx:897`, and
`src/ui/automation/jobs/AutomationJobsDialog.tsx:513` (a `py-1` summary in an 11px context, ≈23px, where
its three sibling summaries at `:567, :587, :602` correctly use `flex min-h-11`).

`src/ui/automation/jobs/AdaptiveBatchWorkspace.tsx:87` also puts `min-h-6` checkbox rows inside a
`max-h-40 overflow-y-auto` scroller — small targets in a moving list.

---

## 2. P2 — WCAG 2.2 AA failures on state-bearing content

### F6 — `text-muted` drops below 4.5:1 as soon as the surface is raised or hovered

`--text-muted` #90909b measures 4.77:1 on `--bg-panel` — a 6% margin — and **4.27:1 on
`--bg-panel-raised`** and **3.91:1 on `--bg-hover`**. Since the foundation puts cards on raised
panels, every existing `text-muted` on a card is now failing. Meaningful copy affected:

- `agentRun/workspace/GoalComposer.tsx:156` — "this is a new run with a fresh budget… you will consent
  again", `text-[10px] text-muted` on the `bg-panel-raised` continuation card (`:152`).
- `agentRun/workspace/GoalComposer.tsx:386` — tone heading + timestamp inside a `hover:bg-hover` button
  (`:377`) → 3.91:1 on hover.
- `src/ui/automation/jobs/AutomationCurrentRun.tsx:220, 226, 232, 238` — the Selected / Completed /
  Skipped / Exports `<dt>` labels, on `bg-panel-raised` in the terminal and default branches
  (`:85-91`).
- `agentRun/proposal/ProposalPreviewControls.tsx:61, 81`; `agentRun/plan/PlanReviewCard.tsx:162`;
  `src/ui/automation/agentRun/AgentRunCompareDialog.tsx:190, 226, 241, 278, 285, 343, 350, 367, 408`;
  `src/ui/automation/agentRun/AgentConversationThread.tsx:68, 69, 79`.

**Fix.** Either lift `--text-muted` to clear 4.5:1 on `--bg-panel-raised` (≈ #9a9aa5) or forbid
`text-muted` on raised and hover surfaces. The token change is one line and fixes ~294 call sites.

### F7 — `opacity-80/85` stacked on 10px text

Each multiplies an already-marginal ratio (`text-secondary` at 0.8 opacity ≈ 4.52:1 on panel — at
the threshold, below it on any raised surface), and all four instances carry meaning:

- `agentRun/workspace/OutcomeVerdictBadge.tsx:55` — "This check is advisory. It never keeps or reverts an
  edit by itself." The one sentence that tells you the verdict is not authoritative.
- `agentRun/workspace/StepExplanationCard.tsx:64, 69` — the `<dt>` term and the decisive-fact detail.
- `agentRun/plan/PlanReviewCard.tsx:76` — `{step.targetLabel} · {step.effectLabel}`, the only place
  a plan step's *effect* is stated before you consent to it.

**Fix.** Drop the opacity and pick the token that actually encodes the hierarchy. Opacity on text is
never the right dimmer; it is a contrast reduction with no name.

### F8 — Errors are visible but not associated with the control that caused them

Named-but-under-described controls. (Labelling itself is in excellent shape — see §5 — this is the
one gap.)

- `agentRun/workspace/GoalComposer.tsx:166-174` — the primary goal textarea. `describedById` exists as a
  prop (`:62, :119, :167`) but `AgentRunWorkspace.tsx:6407-6411` only supplies it in the
  spatial-goal case; otherwise it is `undefined`. So the preflight verdict (`:205`), the at-cap
  warning (`:193`), and the character counter (`:186`) are all rendered next to the field and none
  of them is announced as its description. No `aria-invalid` either. This is the highest-traffic
  input on the surface, and `ProjectMissionWorkspace.tsx:972-973` and
  `ProjectTargetCriteriaPlanner.tsx:211` show the codebase already knows the pattern.
- `src/ui/automation/agentRun/AgentOperationPolicyEditor.tsx:367-368` — textarea with two `role="alert"`
  validation messages at `:252, :262` that no `aria-describedby` points at, and no `aria-invalid`.
- `src/ui/automation/agentRun/AgentConversationThread.tsx:80` — feedback textarea with a hard `maxLength` and
  no description of the limit: silent truncation for a non-sighted user.
- `src/ui/automation/projectMission/OutcomeMemoryDisclosure.tsx:32, 33, 34` — three selects that should share the
  `aria-describedby="outcome-memory-disclosure"` their sibling consent checkbox uses at `:38`.

### F9 — An `aria-describedby` wired to the opposite condition

`src/ui/automation/jobs/AdaptiveBatchWorkspace.tsx:87`:

```
aria-describedby={!targetIds.includes(document.id) ? undefined : 'adaptive-target-required'}
```

The help text is "Keep at least one target selected." It is announced on **checked** rows, where the
constraint does not yet apply, and suppressed on unchecked ones. Judging by the `disabled` guard on
the same element, the intent was to describe only the last remaining checked target, so the
condition is over-broad rather than merely inverted. No `aria-invalid` anywhere in the file.

### F10 — `aria-atomic` without `aria-live`, which does nothing

`src/ui/automation/projectMission/ProjectMissionWorkspace.tsx:645` and
`src/ui/automation/reviewedProcedure/ReviewedProcedureWorkspace.tsx:1564-1565` set `role="status"` +
`aria-atomic="true"` with no `aria-live`. `role="status"` implies `aria-live="polite"` in most
implementations, but `aria-atomic` on a node that mounts with its content announces nothing either
way. Either make it a real live region that mutates in place, or drop the attribute so it stops
reading as one.

### F11 — `text-white` on `bg-accent` is 3.68:1, on 22 primary actions

`AgentCandidateContactSheet.tsx:90, 151`; `ProjectAutomationWorkspace.tsx:1192, 1224`;
`ProjectTargetCriteriaPlanner.tsx:216, 218`; `AiTreatmentWorkspace.tsx:2847`;
`AgentOutputWorkspace.tsx:283-286`; `FullProjectRequestWorkspace.tsx:4075`;
`AdaptiveBatchWorkspace.tsx:88, 90, 92`; `AgentConversationThread.tsx:76`;
`ProjectMissionWorkspace.tsx:1104`; `agentRun/repair/AgentRepairOfferCard.tsx:80`;
`agentRun/workspace/DeferredMilestoneReview.tsx:87`; `agentRun/workspace/AgentExportRequestCard.tsx:17`;
`agentRun/plan/PlanReviewCard.tsx:104`; `agentRun/run/RunContinuationCard.tsx:69`.

**Fix.** Darken `--accent` for use as a *fill* behind white text (#2563eb gives 4.6:1), or keep the
fill and use a near-black label. This is one decision applied to one class string.

---

## 3. P2 — states carried by colour alone

The contract requires a text label per state. These are the places that do not have one.

### F12 — Which capability decided the verdict is `text-primary` versus `text-muted`

`agentRun/workspace/GoalComposer.tsx:222-224`. The deciding capability chip is otherwise identical to its
siblings — same `{match.label} · {availability}` text, no `aria-current`, no marker. The distinction
is a text-colour step that is also the *only* thing telling you why the preflight said what it said.

### F13 — Selected treatment mode is an accent border with the radio hidden

`src/ui/automation/aiTreatment/AiTreatmentWorkspace.tsx:2864-2865, 2890-2891` render the selected card as
`border-accent bg-accent/10` versus `border-border bg-input`, and `:2871, :2897` make the real
`<input type="radio">` `sr-only`. Screen readers still get the selected state from the radio; a
sighted user with a colour deficiency gets a 1px hue change and nothing else. Today they do not even
get that: per S0 the `bg-accent/10` fill emits nothing, so selected and unselected differ only in
border colour. Once S0 is fixed the fill is a 1.1:1 tint, which is not a perceivable state change
either.

### F14 — "Left is better" and "right is better" share one class string

`src/ui/automation/agentRun/AgentRunCompareDialog.tsx:69-70` — two opposite verdicts, identical
`border-accent bg-accent-muted text-primary`. Already documented as known at `:62-66`, and rescued
by `AGENT_RUN_COMPARISON_VERDICT_COPY` at `:147`, so this is colour *ambiguity* rather than
colour-only. Worth closing while the file is open.

### F15 — Advisory / consent-required washes with no word for the wash

`agentRun/repair/AgentRepairOfferCard.tsx:35`, `AgentOperationPolicyEditor.tsx:383`,
`agentRun/workspace/AgentExportRequestCard.tsx:17`, `AgentCandidateContactSheet.tsx:78`,
`AgentConversationThread.tsx:70, 74`, `AgentTrustDial.tsx:628`, and eight sites in
`AiTreatmentWorkspace.tsx` use `border-yellow-400/35 bg-yellow-400/10` to mean "needs your
attention". The body copy carries the meaning, so nothing is lost outright — but the at-a-glance
triage cue is hue-only, and it disappears entirely on the light theme (S2). The equivalent success
wash is `ProjectAutomationWorkspace.tsx:111` (`border-green-400/25 bg-green-400/10`), whose only
reinforcement is an `aria-hidden` green check at `:792` — the same hue twice, not a second channel.

**Fix.** Once S2 lands, give each wash a leading label chip ("Needs review", "Queued") and an icon
with a real accessible name.

---

## 4. P3 — robustness

> **Before you verify any keyboard finding in this section, read this.** *Never infer safety from a
> synthetic no-op.* A dispatched `KeyboardEvent` **does** reach a plain `window` listener — that is
> how IMP30 lane A reproduced the collision in F21 — but it does **not** appear to drive
> `useGlobalKeymap`'s tool shortcuts. So a synthetic keystroke is a usable *positive* result and a
> worthless *negative* one: "I pressed it and nothing happened" distinguishes nothing. Verify
> positively, or assert the structure (DOM ancestry, the boundary attribute), or use real input in a
> browser.

### F16 — Focus handoff keyed to the text of an `aria-label`

`src/ui/automation/localRegion/LocalRegionSuggestionPanel.tsx:243`:

```
document.querySelector<HTMLInputElement>(`input[aria-label="${pendingAcceptedRegionId} X"]`)?.focus();
```

Any copy change to that label silently breaks focus handoff, with no type error and no test to catch
it. `src/ui/automation/projectMission/ProjectAutomationWorkspace.tsx:438` has the same shape more loosely:
`surface?.querySelector('[tabindex="-1"]')?.focus()` takes whichever `tabIndex={-1}` node happens to
be first after a re-render.

**Fix.** Use the named registry in `agentRun/workspace/focusHandoff.ts` — `focus.bind(name)` plus
`focus.now(name)` — which is exactly the problem it exists to solve, is unit-testable, and now also
declines to interrupt typing.

### F17 — Ten focus-moving effects in one component with overlapping dependencies

`src/ui/automation/projectMission/FullProjectRequestWorkspace.tsx:651-740` is a run of separate `useEffect` calls
that each move focus, with overlapping dependency sets; the same shape appears at
`ReviewedProcedureWorkspace.tsx` (21 `.focus()` sites) and `AiTreatmentWorkspace.tsx` (16). When two
fire in the same commit, the last writer wins and which one that is depends on declaration order.
There are ~95 `.focus()` call sites in scope. I did not trace the dependency arrays far enough to
assert a specific collision; the density itself is the finding.

**Fix.** One focus-arbitration point per surface, resolving a priority order, rather than N
independent effects. `focusHandoff`'s ordered candidate list (`{ target: ["a", "b"] }`) expresses
that directly.

### F18 — `tabIndex` removed under the user's cursor

`src/ui/automation/projectMission/FullProjectRequestWorkspace.tsx:3048` and `:3293` set
`tabIndex={revisionOpen ? -1 : undefined}`. If focus is inside that element when `revisionOpen`
flips, the element leaves the tab order with focus still on it and the next Tab starts from the
document. `ProcedureRoleBindingsV2.tsx:306` does the same thing but pairs it with an explicit
`statusRef.current?.focus()` at `:208`, which is the correct shape.

### F19 — An unguarded 1 Hz re-render for the life of a run

`agentRun/workspace/ElapsedMeter.tsx:22-28` re-renders `Elapsed m:ss` every second, unconditionally. It is
outside any live region — verified — so it does not flood assistive tech, and the global
reduced-motion rule cannot reach a JS timer. Low harm, but it is the one piece of continuous motion
on the surface that nothing suppresses. `AiTreatmentWorkspace.tsx:695` has an unguarded
`window.setInterval` too.

### F20 — `Cmd/Ctrl+Enter` means two different things and the cheat sheet documents only one

`agentRun/workspace/GoalComposer.tsx:175-182` binds `Cmd/Ctrl+Enter` inside the goal textarea to "submit
the goal / start the run". The Agent Run keymap binds the same chord, outside any text field, to
"approve the proposal under review"
(`src/lib/automation/agent/run/agentRunKeymap.ts:128-136`). The two never fire at once — the resolver
refuses text-entry targets — so this is not a collision, and "commit the primary action" is a
defensible shared meaning. But the shortcuts sheet says shortcuts are live "never while you are
typing in a field", which is now not the whole truth.

**Fix (lane G will take this if the goal chord is confirmed as intended).** Add the goal-field
submit as a `text-entry`-scoped row in `AGENT_RUN_KEY_BINDINGS_V1` so the sheet documents it, or
adjust the sheet's boundary sentence. Do not remove the binding — it is a genuinely useful gesture.

### F21 — Two rules about the keymap boundary that nothing in the toolchain enforces

Not findings against components in scope — rules the whole surface has to keep, recorded here
because both are invisible to typecheck, to unit tests, and to a synthetic keystroke. Both were
found the hard way during IMP30.

**Rule 1 — the boundary is DOM ancestry, so a portal silently leaves it.**
`isAutomationWorkspaceTarget` (`src/lib/shell/keymap.ts:437-441`) walks `closest()`. Content written
inside the workspace and then portaled into shell chrome keeps its React parent and loses its DOM
ancestor, landing outside the boundary with the editor keymap live over it. Lane A hit exactly this
with the ledger drawer — receipt copy/download controls and the history list, portaled into chrome,
measured outside the host — and fixed it by putting the attribute on the drawer. *A portaled subtree
needs the boundary attribute of its own.* Assert it in a test as you write the portal
(`AgentRunWorkspace.regions.test.ts`, `AgentRunRegion.test.tsx` are the models); nothing else will
tell you.

**Rule 2 — a keyboard widget only guards the keys it handles, so its other axis falls through.**
The precise predicate, because a loose version of this rule sends people adding the attribute to
controls that are already covered:

> A **focusable** control **whose role is not in `EDITABLE_SHORTCUT_BOUNDARY_SELECTOR`**, that owns
> **some keys but not others**, needs the boundary attribute for the keys it does not own.

All three clauses do work. A widget that calls `preventDefault()` on its own keys is safe *on those
keys* — the window-level consumer at `src/ui/canvas/hooks/useCanvasInteraction.ts:4528-4530` bails on
`event.defaultPrevented`, and React's root-delegated listener runs first — so only the unowned keys
are exposed, and they go straight through to the Move-tool nudge at `:4720`, registered on `window`
at `:4737`. And a control whose role is already on the boundary list is covered by a different
mechanism entirely: `isEditableTarget` (`src/lib/shell/keymap.ts:475`) matches
`[role="combobox"]` plus `listbox, option, treegrid, row, dialog, alertdialog, menu, menuitem,
menuitemcheckbox, menuitemradio` (`:427-428`). Dialogs, menus, listboxes, comboboxes and grid rows
need nothing.

That is exactly why the two separators were the whole gap: `role="separator"` is not on that list,
and neither is a plain `div[tabindex]`.

Measured live in a built preview (Move tool, unlocked layer, tool-options position readout):

| Handle | Owns | Press | Result |
|---|---|---|---|
| `PanelDockResizeHandle` (`AppShell.tsx:918-1010`) | Left/Right/Home/End | **ArrowUp** | layer y 0 → −1 |
| Pro split handle | Up/Down/Home/End | **ArrowLeft** | layer x 0 → −1 (split correctly unchanged) |

Both are pre-existing, both were **live, not latent**, and lane A fixed both in `9ee8bef` by adding
the boundary attribute rather than more key cases — which covers whatever keys the control does not
handle today and keeps covering them when the key list changes. Regression tests assert the ancestry
in `AppShell.test.tsx` and `PanelDock.width.test.tsx`, since jsdom cannot see the collision.

One consequence for the new Agent Run layouts: the boundary attribute is load-bearing on the
**column** presentation, which is not a dialog. The narrow **sheet** was already outside the nudge
before the attribute was added, because it carries `role="dialog"` when open and so matches
`isEditableTarget` by role.

**The rest of the population, swept.** Applying the predicate: the roles that can own arrows and are
*not* on the boundary list are `separator` (both instances now fixed) and `slider`. The two sliders
are **covered by construction**, because each owns the entire arrow set and so has no unowned axis:

- `src/ui/primitives/Slider.tsx:93` (Radix) — the shipped handler at
  `node_modules/@radix-ui/react-slider/dist/index.mjs:319-330` calls `preventDefault()` on `Home`,
  `End`, and `PAGE_KEYS.concat(ARROW_KEYS)` — all four arrows plus PageUp/PageDown.
- `src/ui/primitives/ScrubValue.tsx:178` (`role="slider"`, `tabIndex={0}`) — `:133-147` handles
  ArrowUp/ArrowRight/ArrowDown/ArrowLeft/Home/End and reaches `event.preventDefault()` on every one.

And the consumer side is closed too: enumerating **every** `window` keydown registration in `src`
(8 non-test hits) leaves exactly one arrow consumer on the editor route —
`useCanvasInteraction.ts:4737`. The others are Space-panning and Escape
(`useCanvasInteraction.ts:247`), Escape (`CanvasView.tsx:2441`, `NotificationCenter.tsx:86`), the
capture-phase blocker (`AppShell.tsx`, `blockInteractiveShortcut`), the hub (`ProjectHub.tsx:351`),
cull mode
(`CullMode.tsx:353`), and `useGlobalKeymap` (`keymap.ts:923`), which binds no arrows.

**Stated honestly: that is an argument from the shipped implementations plus a listener enumeration,
not a live measurement.** It is decisive for the arrow/nudge collision — no unowned arrow exists to
leak — and it says nothing about non-arrow keys reaching `useGlobalKeymap`, which per the note at the
top of this section cannot be probed synthetically anyway.

**Two conditions void slider coverage. Both are one-line changes somebody could make innocently.**

1. *If either slider drops a key from its own handler*, it re-enters the population.
2. *If the nudge listener moves to capture phase.* Slider coverage rests **solely** on
   `defaultPrevented` — unlike the sheet, `role="slider"` is not in
   `EDITABLE_SHORTCUT_BOUNDARY_SELECTOR`, so there is no second mechanism underneath. And
   `defaultPrevented` is only true in time because React's root-delegated handler runs before a
   listener bound on `window` (target → … → React root → document → window). Converting
   `useCanvasInteraction.ts:4737` to capture phase inverts that order, and **every slider arrow in
   the app starts nudging the active layer** — silently and everywhere.

   This is not a hypothetical shape: capture phase is already established here, in two of the eight
   registrations enumerated above — `blockInteractiveShortcut` in `AppShell.tsx` and the cull-mode
   handler in `CullMode.tsx:353`, both `…, true)`. The plausible route to the bug is someone
   "hardening" the nudge guard by matching the blocker's shape.

   The ordering itself is *measured*, not assumed, and the evidence is already in the table above:
   on the dock handle, ArrowLeft did not nudge while ArrowUp did — same element, same dispatch, same
   frame, the only difference being that the handle calls `preventDefault()` on Left and not on Up.
   That asymmetry is a direct observation of React's `preventDefault` landing before the window
   listener reads `defaultPrevented`.

   **If you are touching that listener, put a comment on it.** It is load-bearing for every slider
   in the app and nothing in the file says so.

   **LANDED — do not apply.** Integration placed this comment in `fea227b`, together with
   `src/ui/canvas/hooks/nudgeListenerPhase.test.ts`, which fails the build if the registration ever
   gains `true` or `{ capture: true }`. The shipped comment says the same thing in different words;
   the version below is kept only as the record of what was handed over. **Do not add a second
   copy** — that is the exact outcome the hand-off note was written to prevent, and this block is
   now the likeliest cause of it.

   The mitigation is stronger than the hand-off asked for: a comment tells a careful reader, while
   the test tells a careless one. If you are hardening this listener and the test blocks you, the
   fix is to give the affected controls an explicit boundary — not to relax the test.

   *Original hand-off text, for the record.* `useCanvasInteraction.ts` is owned by no IMP30 lane —
   last touched by IMP19 lane D — so neither lane A nor lane G reached into it during a seven-lane
   merge, and both said so explicitly rather than assume the other had:

   ```ts
   // Bubble phase, deliberately. The guard at the top of this handler bails
   // on `event.defaultPrevented`, and that is the ONLY thing stopping a
   // focused slider from nudging the active layer with its own arrow keys —
   // `role="slider"` is not in EDITABLE_SHORTCUT_BOUNDARY_SELECTOR, so there
   // is no second mechanism underneath. It holds only because React's
   // root-delegated onKeyDown runs before a window-bound listener. Moving
   // this to capture phase inverts that order and silently arms every slider
   // arrow in the app. See docs/agents/agent-ux-a11y-audit.md F21.
   ```

   One copy only — and integration has already applied it. See the note above.

**How this audit originally got it wrong, because the same mistake is easy to repeat.** An earlier
revision of this finding called the collision latent, on the grounds that no global arrow consumer
existed. That search was wrong: it swept `src/lib/shell/keymap.ts` and the `src/ui` panels by key name and
concluded the only Arrow handlers were element-scoped (`NavigatorPanel.tsx:34`,
`ColorPanel.tsx:995`, `PropertiesPanel.tsx:713`). The real consumer lives in
`src/ui/canvas/hooks/`, its key check sits ~200 lines above its `window.addEventListener`, and
neither is near anything named like a shortcut. **Search for the registration, not the key** —
`grep -rn "addEventListener('keydown'" src` — and read outward from there. That is the sweep above,
and it is the one that terminates.

---

## 5. What is already right — do not "fix" these

Recorded so that no lane spends effort here, and so that a lane looking for a pattern to copy knows
where to look.

- **Form labelling is complete.** Every `<input>`, `<textarea>`, and `<select>` in scope resolves an
  accessible name through `aria-label`, `<label htmlFor>`, implicit wrapping, or `aria-labelledby`.
  There is not one unlabelled control. `ProjectMissionWorkspace.tsx:356-495` and
  `AgentTrustDial.tsx:380-457` are the reference implementations, the latter with `<legend
  className="sr-only">` and per-radio `aria-describedby`.
- **Focus order follows visual order.** No positive `tabIndex` anywhere in scope, no `autoFocus`, no
  `order-*` / `flex-row-reverse` / `flex-col-reverse`, and no `onClick` on a non-interactive
  element. All four `tabIndex={0}` sites are legitimate roving-tabindex widgets
  (`AgentDiffViewer.tsx:247`, `AgentRunReplayDialog.tsx:326`, `AgentRunCompareDialog.tsx:219`,
  `AgentRunWorkspace.tsx:6247,6267`), each with a real `onKeyDown` contract.
- **Reduced motion is handled at the root and then again where it matters.**
  `src/index.css:58-66` collapses every CSS animation and transition with `!important` and forces
  `animation-iteration-count: 1`, so every `animate-spin` in scope is neutralised without a
  `motion-reduce:` variant. On top of that, `AgentRunReplayDialog.tsx:33, 116-134, 149-158, 356-373`
  withholds auto-advance entirely under reduced motion, does not render the Play button, and
  explains the state in copy — the strongest handling in the repo — and
  `agentRun/run/AgentRunBudgetHud.tsx:62-75, 118, 161` guards its own width transition.
- **`AgentSaysLiveStream.tsx:21-31` is deliberately not a live region.** It re-renders on ~64 deltas
  per turn; making it live would be a textbook flood. The trade-off is correct. The only gap is that
  a screen-reader user has no on-demand way to read the streamed text — a "read the latest agent
  message" button would close it without touching the stream.
- **`RunNarrationLiveRegion.tsx` is the right architecture**: one polite channel, a closed 14-event
  vocabulary, and `:53` suppressing repeats. F2 and F3 are about feeding it, not replacing it.
- **`AgentRunBudgetHud.tsx:130-133, 179-184`** states budget pressure in words, exposes
  `role="progressbar"` with `aria-valuetext`, and throttles announcements to `critical`/`exhausted`.
  This is the model for F1.
- **The focus-ring system is sound.** `src/index.css:120-180` uses `--accent-hover` (6.36:1 on
  panel), has a danger variant that stays legible on a red fill, and — unusually — handles
  `@media (forced-colors: active)` with `CanvasText`.
- **`min-h-11` is a real convention**, not an aspiration: 372 lines across 44 components, including
  `<label>` wrappers around small checkboxes so the input's own box is never the target. F5 lists
  the outliers, and they are outliers.
- Other correctly-labelled states, checked and cleared: `BatchTreatmentJourney.tsx:84-99`
  (sr-only progress + `aria-current`), `AgentRunWorkspace.tsx:6172-6210` (companion dot is
  `aria-hidden` behind visible "Ready"/"Offline" text), `OutcomeVerdictBadge.tsx:44-46`,
  `AgentCapabilityBrowser.tsx:186-212`, `AutomationCurrentRun.tsx:77-92`,
  `runHistoryTone.ts` paired with `TONE_HEADINGS`.

---

## 6. Corrections to `.codex/imp30-agent-ux-foundation.md`

1. **The state-colour table prescribes two failing combinations** (S1). "Accent border, accent text"
   and "destructive text, destructive left border" do not clear AA on this palette, and the alpha
   borders do not clear 1.4.11 either. The table needs text-safe tokens before lanes build to it.
   And per S0, the alpha form of those borders does not render at all today, so a lane that follows
   the table literally ships a state with no visual distinction whatsoever. S0 first, then S1, then
   the table.
2. **The token list is incomplete for the states the table names.** There is no `--primary` /
   `--secondary` *colour* token in the sense the document implies (`primary`/`secondary` are text
   tokens), and there is no success or warning token at all, which is why "Succeeded → success text
   only" currently has no legal way to be implemented (S2).
3. **"Interactive targets are at least 44px" is stated as already true** ("the codebase already uses
   `min-h-11`"). It is true 372 times and false at the eight sites in F5, two of which are
   authority-bearing.
4. **The motion rule implies per-component `prefers-reduced-motion` detection. It should not.**
   `src/index.css:58-66` already handles every CSS animation and transition globally, with
   `!important` and `animation-iteration-count: 1`. The correct rule, which the contract should
   state, is:

   > CSS animation and transition need no per-component detection — the global rule covers them, and
   > `motion-reduce:` variants are redundant. Consult `matchMedia`/`usePrefersReducedMotion` **only**
   > for motion the CSS rule cannot reach: JS-driven frames (`setInterval`, `requestAnimationFrame`),
   > auto-advancing playback, and `scrollIntoView({ behavior })`. For those, prefer withholding the
   > motion entirely over slowing it down — `AgentRunReplayDialog.tsx:116-134, 356-373` is the
   > reference: no auto-advance, no Play button, and copy that says why.

5. **The document's own count** — "48,240 lines across ~60 components" — is right about the shape of
   the problem; worth noting that `AgentRunWorkspace.tsx` alone is 7,278 lines and holds ~95 of the
   surface's focus calls, which is what makes F17 hard to fix inside a lane.
