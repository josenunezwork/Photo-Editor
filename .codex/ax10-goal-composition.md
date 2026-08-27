# AX10 — Goal composition: the brief interview, and legibility that already exists

**Written 2026-08-27 by the planning session (Claude), for implementation by Codex.**

The owner's complaint is that "agentic experience has a lot of friction currently." A large share of
that friction sits in the first fifteen seconds, before anything has been spent: the composer asks a
person to produce one perfect prompt, cold, against a capability surface they cannot see from where
they are standing, and answers a weak goal with `too-vague`, a fixed sentence, and a pointer at ten
fixed starters whose only interaction model is **replace everything you typed**. That is a rejection
with a link to a menu. This lane makes the composer converge instead of judge: when the local
preflight says a goal is too vague, it offers two or three tappable clarifiers whose answers
**append** a fixed clause to what the operator already wrote — their words stay, in their order, byte
for byte, and the badge re-reads the result. Nothing is sent, spent, or consented to. The operator
composes a brief through choices instead of guessing at an incantation.

The second half of the ask — "let them see what the agent can and cannot do HERE before they type" —
**is already built**, and the most valuable thing this spec does is say so before a lane spends a
week rebuilding it. `AgentCapabilityBrowser.tsx` is 989 lines of contextual can/can't disclosure with
per-capability unavailable reasons computed against nine live document flags, a coverage summary, an
availability filter, and a drafting example on every card. §1B carries the evidence. AX10 therefore
adds **no capability surface**; it makes the composer's existing, inert capability pills say what the
boundary means, and it offers the workspace one optional prop so the existing browser can be opened
from the refusal instead of only from the header rail.

## Binding lane rules (these override anything below them)

1. **READ FIRST**: `AGENTS.md`, then `docs/agents/spec-authoring.md`, then
   `.codex/north-star-agent-experience.md` (§2, §3, §4, §5, §7 are binding on this lane), then
   `docs/agents/e2e-discipline.md` §3. Where this spec and `AGENTS.md` disagree, `AGENTS.md` wins and
   you stop and say so in your report.
2. **Do NOT edit `PLAN.md`.** The orchestrator writes every `PLAN.md` entry. Hand back the paragraph
   you would have written, in your final report.
3. **Do not touch any file outside §4 File ownership.** In particular `AgentRunWorkspace.tsx`, all
   five region modules, and `agentGoalPreflight.ts` are owned by other lanes this round. If you
   believe one must change, stop and put the exact prop or seam you need into the report (§5.1
   pre-writes the one handoff this lane expects to need).
4. **Rebase relationship.** **AX0 (`.codex/imp61d-workspace-decomposition-scanner-first.md`) and AX2
   (`ax2-region-seam.md`) merge before this lane starts — rebase onto post-AX2 `main`.** AX2 exports
   the region props interfaces and introduces the run-state context; design against the seam it
   provides and do not re-derive prop drilling. AX10 mounts nothing new in a region, so its only
   contact with AX2 is that `GoalComposerProps` grows one optional prop that AX9 wires.
5. **Spec-then-falsify.** Every `file:line` below was read against the working tree at `main` @
   `102fb644` on 2026-08-27 and is still a hypothesis. When one dies on contact, record it here as a
   dated blockquote — `> **DEVIATION (implementation, 2026-08-27): …**` — with the true `file:line`
   and what you built instead. Do not silently build the specced design anyway, and do not silently
   substitute your own.
6. **Never weaken a fail-closed test to make it pass.** This lane inverts nothing and has no ADR
   behind it; if a guard goes red, the guard is right.
7. **Never delete an `eslint-disable` comment.** Several in this tree carry hand-written
   justifications.
8. **No new provider tool declaration.** `MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1 = 20`
   (`agentProviderTurn.ts:502`), 18 in use, headroom 2, and Frontier M6 owns the raise. Nothing in
   this lane reaches a provider at all; if you conclude otherwise, stop and escalate.

---

## 1. Evidence

### 1A — The composer, read in full (713 lines)

- **Starter chips OVERWRITE; they do not rewrite.** `GoalComposer.tsx:638-649`, the provider-catalog
  branch:
  ```tsx
  onClick={() => {
    // Drafting only: the selection carries
    // `authorityGranted` and `executionRequested` as literal
    // false.
    const selection = selectAgentCapabilityStarterV1(starter.id);
    if (selection?.composerDraft) {
      onChange(selection.composerDraft);
      onDraftSelected?.();
    }
  }}
  ```
  `onChange(selection.composerDraft)` replaces the textarea wholesale. The keyless branch is the same
  shape twice: reviewed-plan starters at `:583-586` and single-edit starters at `:609-612`, both
  `onChange(starter.goal)`. The recent-goal recall at `:676` is a third overwrite,
  `onClick={() => onChange(recent.goalText)}`.

  > **Falsified, and it matters.** North-star §3.5 lists `GoalComposer.tsx:52-53` as a written
  > position blocking "rewriting the operator's goal text". The line reference is correct but its
  > **subject is the character counter**, not the composer as a whole. Read the header contract as
  > four bullets: `:45-48` is the starter bullet ("insert the catalog's own fixed draft text through
  > `selectAgentCapabilityStarterV1`, which grants nothing and executes nothing" — no non-rewriting
  > promise at all); `:49-51` is the recent-goals bullet; `:52-53` is the counter bullet, in full:
  > "the **character counter** warns at the existing goal cap. It never rewrites or truncates what
  > the user typed." The sentence is a promise about the *cap notice*, and it is the reason
  > `maxLength` plus a status line was chosen over silent truncation. So the composer today already
  > replaces operator text on three separate paths, and the only thing `:52-53` actually forbids is
  > **truncation at the cap**. §2 relies on this reading; §6.4 pins the truncation half of it.

- **Weak-goal detection already exists and already points at starters.** `:408-412`, inside the
  verdict block:
  ```tsx
  {preflight.suggestedStarters.length > 0 ? (
    <p className="mt-2 text-[11px] leading-4 text-muted">
      Try one of the starters below.
    </p>
  ) : null}
  ```
  (The prompt scoping this lane cited `~:412-415`; the true range is `:408-412`.) The starters it
  points at are the disclosure rendered by `GoalComposerHelpers` **after** the primary action —
  `AgentRunIntakeRegion.tsx:399-417` — so "below" is one collapsed disclosure and one primary action
  away.

- **The three verdict Records are keyed exhaustively on the admissibility union**, so adding a
  verdict is three edits in this file plus a fourth in `agentGoalPreflight.ts`:
  `VERDICT_CLASSES` at `:132-152`, `VERDICT_ICONS` at `:158-166`, `VERDICT_ICON_CLASSES` at
  `:168-176`. A fourth Record, `AVAILABILITY_LABELS` at `:180-186`, is keyed on
  `AgentCapabilityAvailability` instead. **AX10 adds no verdict** — that would require editing
  `agentGoalPreflight.ts`, which this lane does not own (§5.3).

- **The verdict block is a live region.** `:363` is `<div aria-live="polite"
  data-testid="agent-run-goal-preflight">`, and everything the badge renders sits inside it. Anything
  interactive placed inside that div is re-announced on every debounce settle and re-rendered under a
  container a screen reader is actively reading. §3 places the interview **outside** it.

- **The matched capability rows are inert pills that name a boundary without explaining it.**
  `:385-401` renders `{match.label} · {AVAILABILITY_LABELS[match.availability]}` — literally
  `Masks, Merge, and Flatten · Manual`. The `authority` field is on the match
  (`agentGoalPreflight.ts:115`) and is never rendered anywhere in this file.

- **`aria-describedby` is an ordered, load-bearing chain**, `:256-264`: cap notice, verdict,
  workspace-supplied id, counter. §3 does not extend it (§8.6).

- **Placement is a product rule with a browser proof.** `:437-451` states the goal input and the
  current next action must reach the first screen together, "the browser canary asserts it at
  390 × 720". That canary is `tests/e2e/agent-run.browser.spec.ts:1146-1245`; the binding assertion is
  `:1208-1218` — `actionRect.bottom <= scrollRect.bottom && scrollAncestor.scrollTop === 0` — with
  `:1219-1245` pinning document order goal → primary action → plan mode → settings. **It runs with a
  blank goal** (`:1161`, `:1173`), so a surface that renders only for a non-blank goal cannot move it.
  §6.5 and §8.1 turn that into a rule rather than luck.

### 1B — The preflight verdict payload: what it can and cannot say

`src/lib/automation/agent/agentGoalPreflight.ts`, 702 lines, read in full.

- **The payload**, `AgentGoalPreflightV1` at `:120-138`: `version`, `admissibility`, `reason`,
  `label`, `guidance`, `matches`, `decidingCapabilityId`, `suggestedStarters`, `analyzedChars`,
  `truncatedForAnalysis`, `advisoryOnly: true`. Each `matches[]` entry (`:110-118`) is
  `capabilityId`, `label`, `intent`, `availability`, `authority`, `score`.

- **It cannot say which slots are unbound, because it has no concept of a slot.** There is no
  subject/target/amount/scope decomposition anywhere in the module. Classification is (a) two closed
  phrase scans — `MODEL_DIRECTIVE_PHRASES` `:273-289` and `REFUSED_OPERATION_PHRASES` `:296-314` —
  then (b) weighted whole-word scoring of catalog rows, `scoreCatalogItem` `:418-452`, anchored by
  keywords/operation labels or two title words (`:71`, `:77`), then (c) a boundary walk over the
  ranked deciders `:673-701`. **A "which slot is empty?" interview cannot be sourced from this
  verdict.** The only structured handle a clarifier can key on is `reason` — fifteen members,
  `AGENT_GOAL_PREFLIGHT_REASONS_V1` `:89-105` — and the `matches`/`decidingCapabilityId` it carries.
  §3 keys on `reason`, and that is the single largest design consequence in this spec.

- **The six `too-vague` reasons**, from `REASON_ADMISSIBILITY` `:205-223`: `not-a-primitive-string`,
  `empty-goal`, `goal-too-long`, `unsupported-goal-text`, `no-capability-match`,
  `local-planner-ambiguous`. Only two reach the rendered badge with useful content:
  `no-capability-match` (`:658-661`, carries `starters`, no matches) and `local-planner-ambiguous`
  (`:627-632`, carries `starters`, **no matches and no `decidingCapabilityId`**). `empty-goal` and
  `not-a-primitive-string` cannot render at all, because `showPreflight` requires a non-empty trimmed
  goal (`GoalComposer.tsx:239`).

- **`local-planner-ambiguous` guidance already enumerates the disambiguating operations**, `:195`:
  "…Name one operation explicitly — for example the exposure, contrast, vibrance, temperature,
  sharpening, opacity, visibility, or blend-mode starters below."

- **The module is advisory by construction and asserts it**, `:10-16`: "there is no mutating or gating
  API, and `agentGoalPreflight.test.ts` asserts that". Nothing AX10 does may change that.
  `safeAgentRunGoalTextV1` stays the authority on goal text (`:381-386`), and the cap is
  `AGENT_GOAL_PREFLIGHT_GOAL_CHAR_CAP = 2_000` (`:58`) — the same constant the textarea's `maxLength`
  uses (`GoalComposer.tsx:329`).

### 1C — "What can the agent do here?" is already answered

`src/ui/automation/AgentCapabilityBrowser.tsx`, 989 lines, read in full.

- **Contextual can/can't, per capability, against live document state.**
  `AgentCapabilityBrowserContext` at `:25-44` carries nine flags (`hasDocument`, `hasEditableLayer`,
  `hasEditableRasterLayer`, `hasTextCreationAnchor`, `hasSingleRasterWholeImage`,
  `hasActiveSelection`, `canCaptureExactRasterSnapshots`, `isAgentRunReady`, `canDraftGoal`).
  `agentCapabilityUnavailableReason` at `:236-287` converts them into named human next steps —
  `:261` "Select a compatible editable layer before using this capability.", `:282` "Clear the active
  selection before flipping a whole raster layer.", `:284` "Wait for the current Canvas renderer to
  support exact raster snapshots before flipping this layer."
- **Coverage legibility**, `:801-818`: "N capability families · N ready in Agent Run · N local review
  · N manual boundaries · N guided starters", from `AGENT_CAPABILITY_CATALOG_SUMMARY_V1`
  (`agentCapabilityCatalog.ts:137-143`) over a 23-row catalog (`:110-134`).
- **The workaround is on every card.** `agentCapabilityExampleGoal` `:290-330` gives manual and
  local-review rows a human instruction, not an agent goal — `:319` "Use the Layers panel to add a
  mask or merge after reviewing the result.", `:324` "Choose Open or Save, then use the browser
  picker yourself."
- **It is already reachable from intake, twice**: the header rail's Explore control
  (`AgentRunWorkspaceHeader.tsx:118-146`, `popup={providerSourceOffered ? 'dialog' : false}`) and the
  refusal redirect `AgentRunIntakePresentation.tsx:78-85`
  (`data-testid="agent-run-refusal-redirect"`, labelled **"Show What It Can Do"**). It mounts behind
  `AgentRunDeferredSurface` at `AgentRunWorkspaceOverlays.tsx:91-152`.

**Conclusion, binding on §3: AX10 does not build a capability surface.** The two honest residual
gaps, both recorded here so a later lane can take them:

1. `agentCapabilityUnavailableReason` returns `null` for every non-`agent-run` row — the early exit
   at `:243`, `if (item.availability !== 'agent-run') return null;`. Manual and local-review rows
   therefore never receive a *contextual* line; their boundary lives in the static description prose
   and the example. Fixing that is an edit to `AgentCapabilityBrowser.tsx`, which AX10 does not own.
2. In the keyless build the Explore control toggles the starters disclosure rather than opening the
   browser (`AgentRunWorkspaceHeader.tsx:135`, `:139`, `:145` all branch on `providerSourceOffered`),
   so "what can it do here?" routes to ten starters instead of 23 capability families. That is a
   workspace/header wiring decision and belongs to AX9.

### 1D — The scanner and bundle fences this lane sits inside

- **`REGION_MEMBERSHIP` pins an EXACT owner list.** `AgentRunWorkspace.regions.test.ts:41-68` names
  18 markers; `expectOwnedMounts` `:82-104` computes every production `.tsx` under
  `src/ui/automation/runWorkspace/` (plus the workspace itself, added at `:39`) whose text
  `.includes(needle)` and asserts `toEqual(expectedOwners)`. **`GoalComposer.tsx` is inside that
  universe** (`productionTsxFiles` at `:50-59` walks the region root recursively). Writing the literal
  string `<GoalComposer` or `<GoalComposerHelpers` — **including inside a comment** — into
  `GoalComposer.tsx` turns `:138` red. `<AgentRunSourceSelector`, `<PlanModeToggle`, and
  `data-agent-run-primary-action` are the same trap. §7 M5 proves the lane knows it.

  > **DEVIATION (implementation, 2026-08-27): AX2 rebuilt this guard between spec and
  > implementation, and the comment half of the trap is gone by design.** The intake marker list now
  > lives in `runWorkspace/AgentRunIntakeRegion.membership.test.ts:19-27` over the shared scanner
  > `src/test/agentRunRegionMembership.ts`; `expectOwnedMounts` is at `:118-141` of that scanner and
  > the walker admits `.ts` as well as `.tsx` (`:31-40`). Crucially, `blankComments` (`:66-70`)
  > blanks block-comment interiors and whole-line `//` comments **before** the ownership scan, so a
  > marker quoted in a comment no longer reddens anything — M5 as written above runs green. Executed
  > instead: M5-comment (`/* M5 probe: <GoalComposerHelpers */`) stayed green as AX2 intends, and
  > M5-code (the same marker in a string literal) went red with
  > `<GoalComposer has unexpected production owners` from `agentRunRegionMembership.ts:136`. Code —
  > string literals included — is still fully guarded.
- **Bundle.** Agent Run on-demand is 280.40 / 300 kB gzip — **~19.6 kB for the whole AX program** —
  with `ON_DEMAND_JS_GZIP_BUDGET_BYTES = 300 * KB` at `scripts/check-bundle-budget.ts:188` (boot 522
  at `:186`, install-precache 1118 at `:187`, non-agent on-demand 220 at `:197`). `GoalComposer.tsx`
  is inside `agent-lazy/` via the chunk router at `vite.config.ts:371-372`. There is **no npm alias**
  for the gate: run `npm run build`, then `npx vite-node scripts/check-bundle-budget.ts`.

---

## 2. Authority

**No ADR. This lane deliberately declines ADR 0064 and leaves the number free.**

North-star §4 reserves **ADR 0064 (AX4/AX10)** for "**Goal composition**: whether the composer may
transform operator text, and the boundary against fabricating intent." An append-only interview does
not reach that question, for four reasons, in order of strength:

1. **It is strictly narrower than shipped behaviour.** Three code paths already write the whole
   textarea from fixed local copy on one operator click — `GoalComposer.tsx:646`, `:584`, `:610` —
   plus recall at `:676`. An append preserves every byte the operator typed, in order, and adds fixed
   copy after it. A behaviour strictly narrower than one already shipped without an ADR cannot
   require new authority that the shipped one did not.
2. **The `:52-53` contract is about truncation, and this lane honours it exactly.** §1A falsifies the
   broad reading. The one thing that sentence forbids is silently shortening the operator's text at
   the cap; §3 refuses to append at all rather than truncate, and §6.4 pins it.
3. **It fabricates no intent, because the operator reads the exact bytes before clicking.** Each chip
   displays verbatim the clause it will append — no expansion, no inference, no model in the loop, no
   provider request, no budget, no consent, no grant. Nothing leaves the device: the interview reads
   `preflight.reason` and the settled goal string and nothing else.
4. **The verdict stays advisory.** `agentGoalPreflight.ts:10-16` and the `advisoryOnly: true` field at
   `:137` are untouched; the interview cannot block, gate, submit, or change what is sent.

**Say this plainly in the report, because it is the better outcome:** AX10 lands its user-facing win
without spending an authority change, and ADR 0064 stays unminted and free for a later lane that
genuinely wants to *rewrite* operator text.

**Escalation clause — do not resolve this yourself.** If, on contact with the code, you conclude that
appending is a transform under the owner's reading (for instance because the composed string is what
later reaches `safeAgentRunGoalTextV1` and the wire), **stop, build nothing, and put the argument in
your report.** Do not mint 0064 unilaterally: north-star §4 assigns it jointly to AX4/AX10, and a
double-booked ADR number is worse than a delayed one (`0056:5-7`, `0057:5-9` are the precedent for
restating the assignment in the Status section).

**Tool cap:** untouched. This lane adds no provider tool declaration and issues no provider request;
`MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1 = 20` at `agentProviderTurn.ts:502` is not approached.

---

## 3. The decision

Everything below is inside `GoalComposer.tsx` and its test. Every constant is a frozen module-level
`Object.freeze` in that file — **not** a new sibling module, because (a) three of the eight
source-text scanners walk `.tsx` only (north-star §3.4), so vocabulary extracted to a `.ts` file
would leave the scanners' universe unguarded, and (b) a new `.tsx` under `runWorkspace/` immediately
joins `REGION_MEMBERSHIP`'s ownership universe (§1D).

### 3.1 The brief interview — append-only clarifiers

Render a clarifier block **only** when all of these hold:

- `showPreflight` is true (non-blank trimmed goal — `:239`); **and**
- `preflight.admissibility === 'too-vague'`; **and**
- `preflight.reason` has clarifiers, which is exactly `no-capability-match` and
  `local-planner-ambiguous`. `goal-too-long` and `unsupported-goal-text` are `too-vague` too and get
  **nothing** — offering to lengthen an over-long goal is absurd, and appending to text the protocol
  guard rejected is worse; **and**
- `readOnly` is false (a locked run may not be edited).

Place it as a **sibling below** the `aria-live="polite"` wrapper at `:363-416`, never inside it
(§1A, §8.5). Give it `data-testid="agent-run-goal-clarifiers"`.

Shape (*suggested*; the copy is the implementer's subject to the rules below): a short prompt line,
then one to three question groups, each a `<p>` question and a row of `<button type="button">`
chips. Each chip's visible label **is** the clause it appends, verbatim — no summary label, no
expansion. On click, append the clause to the live `value` prop (never to `settledGoal`) with a
single space join and a leading trim — `` onChange(`${value.trimEnd()} ${clause}`.trimStart()) `` —
and run nothing else: no `onSubmit`, no focus steal, no disclosure toggle.

**Binding rules on the clause vocabulary** — each is a §6 criterion and a §7 mutation:

- **Append only.** The operator's bytes are never reordered, re-cased, de-duplicated, or removed. A
  goal that ends without punctuation stays that way; the clause carries its own terminal period.
- **Never truncate.** If `value.length + 1 + clause.length > AGENT_GOAL_PREFLIGHT_GOAL_CHAR_CAP`, the
  chip renders `disabled` with a visible reason. It must not append-and-clip. This is the `:52-53`
  contract, applied to a new path.
- **No banned bare tokens.** No clause may contain, as a whole word, any of
  `no · not · or · if · without · except · unless · avoid · never`. These are the bare tokens
  `goalHasDisallowedNegativeConstruction` (`agentExecutionPolicy.ts:678`) uses to kill
  `normalizedPositiveGoal` outright, so appending one would silently poison every downstream tool
  grammar. Pin this with a test that scans the whole frozen vocabulary, not one hand-picked clause.
- **No capability promise.** No clause and no prompt line may say the run will succeed, be accepted,
  or be supported. The verdict above it is already worded as a guess (`agentGoalPreflight.ts:174`);
  the interview must not out-promise it.
- **Already-present clauses are filtered out** (*suggested*): a chip whose content words already
  appear as whole words in the settled goal is omitted, so a second click cannot stack
  `Make it warmer. Make it warmer.` A disabled chip is acceptable in place of omission; say which you
  chose and why.

  > **DEVIATION (implementation, 2026-08-27): disabled, not omitted, and checked against the LIVE
  > value, not the settled goal.** Disabled keeps the row layout stable and lets a visible line say
  > why ("Choices already in your goal are disabled."). And the settled goal is the wrong operand for
  > exactly the stacking case this rule targets: after a first click the settled goal lags the value
  > by the debounce, so a second click inside that window would stack if the check read
  > `settledGoal`. The shipped check (`clauseAlreadyInGoal`, `GoalComposer.tsx:336-347`) reads the
  > live `value`; a test pins the double-click case under a frozen (60 s) debounce.

Clause sets (*suggested*, and the implementer should sharpen the wording):

- `no-capability-match` — three questions. **What should it apply to?** (`Apply this to the whole
  image.` / `Apply this to the active layer.` / `Apply this to the current selection.`) · **Which
  direction?** (`Make it brighter.` / `Make it darker.` / `Make it warmer.` / `Make it cooler.`) ·
  **How reversible?** (`Keep the edit non-destructive.`)
- `local-planner-ambiguous` — one question, **Which operation?**, over the operations the guidance at
  `agentGoalPreflight.ts:195` already names: exposure, contrast, vibrance, temperature, sharpening,
  opacity, visibility, blend mode. Prefer reading that vocabulary over inventing a second one; if you
  cannot without importing a file you do not own, hard-code it **and say so** (§8.7).

### 3.2 Capability legibility — extend the pills, link to what exists

**Do not build a second capability browser.** §1C is the evidence. Two small changes:

1. **Say what the boundary means, on the deciding row only.** When `preflight.decidingCapabilityId`
   is non-null and the deciding match's `availability !== 'agent-run'`, render one line under the
   pill list naming the human move, keyed on the match's `authority` — a frozen local
   `Record<AgentCapabilityAuthority, string>` over the four members declared at
   `agentCapabilityCatalog.ts:17`. *Suggested:* `human-target-and-review` → "You choose the area or
   the source; the agent can explain the workflow but cannot pick it."; `human-gesture-required` →
   "This needs your own gesture — a picker or a download — which the agent cannot make.";
   `checked-local` → "This runs locally under an exact check before you review it."; and
   `agent-with-review` renders nothing (it is not a boundary).
   **Do NOT import anything from `AgentCapabilityBrowser.tsx`.** It imports Radix `Dialog` and
   `SearchInput` at `:23`, and it is deliberately behind `AgentRunDeferredSurface`
   (`AgentRunWorkspaceOverlays.tsx:92`); an import from the composer would drag the dialog into the
   always-mounted intake chunk. That is the named bundle anti-pattern for this lane (§8.4).
2. **Offer the existing browser one click away from the refusal.** Add
   `readonly onShowCapabilities?: () => void;` to `GoalComposerProps`. When it is supplied **and** the
   verdict is `outside-agent-run` or `needs-human-step`, render a secondary button whose label is the
   string the app already uses — **`Show What It Can Do`** (`AgentRunIntakePresentation.tsx:83`).
   When the prop is absent, render nothing. AX10 therefore lands green with **zero** edits outside
   its own file; the wiring is handed to AX9 in §5.1.

### 3.3 What is deliberately NOT done

- No new preflight verdict, reason, or field (needs `agentGoalPreflight.ts`; §5.3).
- No rewriting, reordering, de-duplicating, or truncating of operator text, ever (§2).
- No change to the existing starter/recall overwrite paths. They are pre-existing behaviour with
  their own tests; changing them to append is a separate argument and would break
  `GoalComposer.test.tsx:332` and `:482`.
- No persistence. The interview holds no state that outlives the goal string itself — no
  `localStorage`, no IndexedDB, no session marker. (`sessionStartersAutoOpened` at `:428` is the
  existing precedent for how carefully this file treats even in-tab memory; do not add a second one.)
- No `aria-describedby` entry for the clarifier block (§8.6).
- No auto-append, ever. Nothing is appended without an explicit click.

---

## 4. Scope — file ownership

An implementer lane may create or edit **only** these:

- `src/ui/automation/runWorkspace/GoalComposer.tsx`
- `src/ui/automation/runWorkspace/GoalComposer.test.tsx`
- `CHANGELOG.md` *(`[Unreleased]` only; this is user-visible behaviour)*
- `.codex/ax10-goal-composition.md` *(deviation blockquotes only)*

Anything else is out of bounds — explicitly including `AgentRunWorkspace.tsx`,
`runWorkspace/AgentRunIntakeRegion.tsx`, the other four region modules,
`AgentRunWorkspace.regions.test.ts`, `agentGoalPreflight.ts`, `agentCapabilityCatalog.ts`,
`agentCapabilityStarters.ts`, `AgentCapabilityBrowser.tsx`, `intakeDisclosure.tsx`, `PLAN.md`,
`docs/adr/*`, and every file under `tests/e2e/`. If you believe one must change, stop and say so.

## 5. Out of scope — with reasons

1. **Wiring `onShowCapabilities` in the intake region. → Hand to AX9.** The exact handoff, so AX9 does
   not have to derive it: in `runWorkspace/AgentRunIntakeRegion.tsx` at the `<GoalComposer` mount
   (`:245-259` pre-AX2), pass `onShowCapabilities={onShowCapabilities}` from the same workspace
   handler the header rail already uses — `AgentRunWorkspaceHeader.tsx:145` `onClick={onExploreCapabilities}`,
   which reaches `setCapabilityBrowserOpen(true)` at `AgentRunWorkspace.tsx:7786`. One optional prop,
   one line at the mount, no region-membership marker involved. Until AX9 lands it, the prop is
   absent and the button does not render — which is a correct, shippable state, not a stub.
2. **A second capability surface.** §1C. It exists, it is contextual, and it is reachable from two
   places in intake.
3. **Any edit to `agentGoalPreflight.ts`** — a new reason, a slot decomposition, a structured
   "unbound terms" field. It is the honest long-term home for a real interview and it is a different
   lane's file this round. Record the argument in your report; do not make the edit.
4. **Giving manual-only and local-review rows a contextual unavailable reason**
   (`AgentCapabilityBrowser.tsx:243`). Real gap, named in §1C.1, not this lane's file.
5. **Routing the keyless build's Explore control to the capability browser**
   (`AgentRunWorkspaceHeader.tsx:135/:139/:145`). §1C.2; AX9's file.
6. **Changing the starter/recall overwrite semantics** (`:646`, `:584`, `:610`, `:676`). §3.3.
7. **Any `tests/e2e/` change.** The 390 × 720 first-screen canary
   (`agent-run.browser.spec.ts:1146-1245`) runs with a blank goal and this lane renders nothing for a
   blank goal, so it is unaffected by construction (§6.5). Adding a typed-goal height assertion is
   worth doing and belongs with whichever lane owns that spec file.
8. **Correcting north-star §3.5's `GoalComposer.tsx:52-53` attribution.** True and needed (§1A); the
   orchestrator owns that document. Put it in the report.
9. **Persisting anything the operator composed.** Brief durability is AX5's (`ax5-brief-object-and-queue.md`).

## 6. Acceptance criteria

1. The clarifier block renders for `no-capability-match` and `local-planner-ambiguous`, and nothing
   else. *Check:* new tests assert `queryByTestId('agent-run-goal-clarifiers')` is non-null for a goal
   producing each of those two reasons and null for a `likely-supported`, an `unsafe-shape`, an
   over-long, and a blank goal — identifying the verdict through the existing `data-preflight-verdict`
   attribute (`:370`) plus the rendered `preflight.guidance`, never by assuming one.
2. Clicking a chip appends and does not rewrite. *Check:* a test types a known goal, clicks one chip,
   and asserts `onChange` was called exactly once with a string that `startsWith` the original goal
   byte-for-byte and `endsWith` the chip's own visible label.
3. No clause contains a banned bare token. *Check:* a test iterates the whole frozen clause
   vocabulary and asserts each fails
   `/\b(?:no|not|or|if|without|except|unless|avoid|never)\b/iu`. The vocabulary must be exported (or
   otherwise reachable) for this to be a scan and not a spot-check.
4. A chip that would cross the goal cap is disabled and appends nothing. *Check:* a test sets `value`
   to `AGENT_GOAL_PREFLIGHT_GOAL_CHAR_CAP - 3` characters, asserts the chip has the `disabled`
   attribute, clicks it, and asserts `onChange` was not called.
5. Nothing renders for a blank goal, so the 390 × 720 first-screen canary cannot move. *Check:* a
   test asserts `queryByTestId('agent-run-goal-clarifiers')` is null when `value` is `''` and when it
   is `'   '`; plus `npm run test:e2e:agent-run` stays green on
   `agent-run.browser.spec.ts:1146` ("keeps the Agent Run goal and current next action together on
   the first screen").
6. The clarifier block is **not** inside the `aria-live` wrapper and **not** in `aria-describedby`.
   *Check:* a test asserts the block is not a descendant of
   `getByTestId('agent-run-goal-preflight')`, and that the textarea's `aria-describedby` token list is
   byte-identical to the pre-change list for the same props.
7. Chips are keyboard-reachable, `type="button"`, and ≥ 44 px tall (`min-h-11`), matching every other
   control in this file. *Check:* a test reads the rendered class list for `min-h-11` and asserts
   `getAttribute('type') === 'button'`; `npm run ui:contract:check` stays green.
8. The boundary line renders only for a non-`agent-run` deciding match, and is absent otherwise.
   *Check:* two tests, one goal per branch, asserting presence and absence of the copy.
9. `onShowCapabilities` renders a `Show What It Can Do` button when supplied and the verdict is
   `outside-agent-run` or `needs-human-step`; nothing when the prop is omitted. *Check:*
   `getByRole('button', { name: 'Show What It Can Do' })` present in one test, `queryByRole` null in
   the other.
10. `GoalComposer.tsx` contains none of `<GoalComposer`, `<GoalComposerHelpers`, `<PlanModeToggle`,
    `<AgentRunSourceSelector`, `data-agent-run-primary-action` — including in comments. *Check:*
    `grep -n '<GoalComposer\|<PlanModeToggle\|<AgentRunSourceSelector\|data-agent-run-primary-action' src/ui/automation/runWorkspace/GoalComposer.tsx`
    returns nothing, and `npx vitest run src/ui/automation/AgentRunWorkspace.regions.test.ts` is green.
11. No import is added from `AgentCapabilityBrowser.tsx`, `AgentRunWorkspace.tsx`, or any region
    module. *Check:* read the import block of the diff.
12. **Bundle.** `npm run build` then `npx vite-node scripts/check-bundle-budget.ts` is green, and the
    report states the Agent Run on-demand figure **before and after** this lane. Expected cost: two
    frozen Records, ~15 short strings, and roughly 45 lines of JSX in a file already in
    `agent-lazy/` — **estimate ≤ 1.2 kB gzip** against the program's ~19.6 kB. If you measure more
    than 2.0 kB, stop, say so, and do not raise a fence; raising a fence is the named anti-pattern
    (`AGENTS.md`, north-star §3.1).
13. The full gate sweep is green: `npm run lint` (0 errors; **33 warnings is the ceiling and must not
    grow**) · `npm run typecheck` · `npm run build` · `npx vitest run --no-file-parallelism` ·
    `npx vite-node scripts/check-bundle-budget.ts` · `npm run docs:check` · `npm run automation:check`
    · `npm run automation:artifacts:check` · `npm run agent:parity:check` · `npm run ui:contract:check`
    · `npm run test:e2e:agent-run`. Baseline: 871 files / ~11,158 tests / 1 skip. **Never run
    `test:e2e:agent-run:live` — it is billed.**
14. A `CHANGELOG.md` `[Unreleased]` entry exists, worded as operator-visible behaviour and making no
    capability promise.

> **DEVIATION (implementation, 2026-08-27), two small ones.** (1) The pre-existing counter test
> "shows no warning one character below the cap" (`GoalComposer.test.tsx:550-556`) asserted
> `queryByText(/character limit/u)` — a regex broad enough to also match the clarifier block's new
> cap status line, which legitimately renders for a 1999-character no-capability-match goal. The
> query is now pinned to the cap notice's own copy (`/reached the 2000-character limit/u`); the
> test's subject — the cap warning must not render below the cap — is unchanged and still fails if
> that notice renders early. (2) Criterion 13's baseline was stale at spec time: the post-Round-1
> tree measures **897 test files / 11,505 tests (1 skipped)**, not 871/~11,158.

## 7. Verification

Mutation script. **A new assertion that has never been red is not trusted here.** For each: make the
exact edit, run the named command, quote the failing assertion text in your report, then restore
**byte-identically** and re-run to confirm green. Record the `sha256` of `GoalComposer.tsx` before the
first mutation and after the last restore; they must match.

- **M1 — overwrite instead of append.** In the chip `onClick`, replace the append expression with
  `onChange(clause)`.
  *Command:* `npx vitest run src/ui/automation/runWorkspace/GoalComposer.test.tsx`
  *Expected red:* criterion 2's test — the `startsWith(originalGoal)` assertion. If it does not go
  red, the append is not actually pinned and criterion 2 is decorative.
- **M2 — remove the cap guard.** Drop the `disabled` condition so the chip appends past
  `AGENT_GOAL_PREFLIGHT_GOAL_CHAR_CAP`.
  *Expected red:* criterion 4's test, on the `toBeDisabled` assertion and then on `onChange` having
  been called.
- **M3 — poison one clause.** Change one clause to contain a banned bare token, e.g.
  `Keep the edit non-destructive.` → `Do not bake the pixels.`
  *Expected red:* criterion 3's vocabulary scan. **This is the mutation that proves the scan is a
  scan**: if only a hand-picked clause is asserted, M3 on a different clause survives, and the guard
  is an equivalent-mutant trap. Run M3 against **two** different clauses and report both.
- **M4 — render for the wrong verdict.** Delete the
  `preflight.admissibility === 'too-vague'` condition so the block renders for every verdict.
  *Expected red:* criterion 1's `likely-supported` and `unsafe-shape` cases **and** criterion 5's
  blank-goal case. If only one goes red, say which, and treat the other as unproven.

  > **DEVIATION (implementation, 2026-08-27): M4 as written is an equivalent mutant, and it
  > survived — 60/60 green.** The vocabulary is keyed on `reason`
  > (`GOAL_CLARIFIER_QUESTIONS_V1`, `GoalComposer.tsx:262`), and both clarifier reasons map to
  > `too-vague` in `REASON_ADMISSIBILITY`, so deleting only the admissibility comparison changes no
  > behaviour: the Record lookup is a second, stronger guard. Per the layered-guard rule the
  > mutation was re-run neutralising every layer at once
  > (`GOAL_CLARIFIER_QUESTIONS_V1[preflight.reason] ?? GOAL_CLARIFIER_QUESTIONS_V1['no-capability-match']`,
  > with the `showPreflight`/`readOnly`/admissibility gates removed): **6 tests went red** —
  > likely-supported, unsafe-shape, boundary, over-long, blank/whitespace, and read-only. The
  > admissibility check stays in the shipped code as defence in depth, but the reason-keyed lookup
  > is the assertion-bearing guard.
- **M5 — the region-membership trap.** Add the literal text `<GoalComposerHelpers` inside an ordinary
  comment in `GoalComposer.tsx`.
  *Command:* `npx vitest run src/ui/automation/AgentRunWorkspace.regions.test.ts`
  *Expected red:* `keeps asking and arming mounts in the intake module` fails with
  `<GoalComposerHelpers has unexpected production owners`, the message from
  `AgentRunWorkspace.regions.test.ts:100`. Restore. This mutation exists so the lane proves it
  understands §3.4's second-order trap rather than merely reading about it.
- **M6 — unconditional capability button.** Render the `Show What It Can Do` button even when
  `onShowCapabilities` is undefined.
  *Expected red:* criterion 9's absence test. A button that calls `undefined` would also throw on
  click; report whether the test failed on presence or on the click.

**What this proof does NOT establish — restate every line of this in your report, in your own words:**

- **It does not prove any operator converges faster, or at all.** There is no telemetry and no
  usability test in this repo and none is in scope; the friction argument opening this spec is design
  reasoning, not a measurement.
- It does not prove an appended clause makes a run succeed, be accepted by a tool grammar, or change
  the verdict. The banned-token rule prevents one *known* poisoning mode
  (`goalHasDisallowedNegativeConstruction`) and says nothing about the other grammars in
  `agentExecutionPolicy.ts`.
- It does not prove the composer is the right home for an interview. The structured place is
  `agentGoalPreflight.ts`, which this lane cannot touch; keying on `reason` is a deliberate
  second-best (§5.3).
- It does not measure the block's rendered height in a real browser. jsdom asserts structure only; the
  390 × 720 canary is untouched **because it types nothing** — an argument from reading
  `agent-run.browser.spec.ts:1161`, not a new measurement.
- §2's no-ADR argument is proven for **append** only. It says nothing about, and pre-approves nothing
  in, any future rewriting, reordering, or summarising design.
- Green Playwright `agent-run` does not mean the `shipped`, `live`, or `agentic` configs are green;
  they are separate configs and were not run.

## 8. Risks / known failure modes

1. **Layout regression on the first screen.** The clarifier block sits between the goal textarea and
   `data-agent-run-primary-action`, and is safe only because it never renders for a blank goal. If you
   render it for an empty or whitespace goal "just to show it exists",
   `agent-run.browser.spec.ts:1208-1218` catches it — late, in Playwright, not in unit tests.
2. **The append reads as a rewrite.** The single mitigation is that the chip's visible label *is* the
   appended bytes. Any label that summarises ("Add a target", "Be specific") re-opens §2's authority
   question and must not ship.
3. **`REGION_MEMBERSHIP`'s exact-owner rule** (§1D, M5). The likeliest way to trip it is a helpful doc
   comment.
4. **Bundle creep via a convenient import.** `agentCapabilityExampleGoal` and
   `agentCapabilityUnavailableReason` are exactly the functions you will want, and both live in a
   989-line module that imports Radix `Dialog` (`AgentCapabilityBrowser.tsx:23`) and is deliberately
   deferred (`AgentRunWorkspaceOverlays.tsx:92`). Importing either pulls the dialog into the intake
   chunk. Duplicate the four short strings locally, and say in the report that you did.
5. **The live region.** Buttons inside `aria-live="polite"` (`:363`) are re-announced on every debounce
   settle and can move focus out from under a user mid-interaction. Render as a sibling. This repo has
   shipped bugs of exactly this class: `docs/agents/e2e-discipline.md:94` opens the synthetic-input
   blind-spot catalog, whose entries were all shipped bugs synthetic verification missed.
6. **`aria-describedby` bloat.** The chain at `:256-264` is ordered and deliberate; a clarifier id in
   it makes the textarea read a whole question set aloud on focus. Criterion 6 pins it byte-identical.
7. **A duplicated operation list.** §3.1's `local-planner-ambiguous` chips restate
   `agentGoalPreflight.ts:195`. Hard-coded, they can drift with nothing going red — say so.
8. **Clause stacking and contradiction.** `Make it warmer.` plus `Make it cooler.` is a
   self-contradicting goal no guard catches. §3.1's filter is *suggested*, not proven; if you cannot
   make it clean, ship without it and name the gap rather than half-landing a filter that silently
   drops a legitimate chip.
9. **Scope creep into the preflight.** Adding a `slots` field to `AgentGoalPreflightV1` is the obvious
   right fix — and it is §5.3, another lane's file this round.

## 9. Report

Return, in this order:

1. The diff summary per file, and the exact clause vocabulary you shipped, quoted in full.
2. The six mutation results with quoted failing assertion text — both M3 runs included, and any
   mutation that did **not** go red stated as an honest gap rather than papered over.
3. The `sha256` of `GoalComposer.tsx` before the first mutation and after the last restore.
4. Bundle: the Agent Run on-demand gzip figure before and after, and the delta in bytes.
5. Your §2 verdict in one paragraph — agreement that no ADR is needed (and that **ADR 0064 remains
   unminted and free**), or an escalation.
6. Every deviation you recorded as a dated blockquote in §1, plus every non-claim from §7 in your own
   words.
7. The `PLAN.md` paragraph the orchestrator should apply, in the
   `## Agent-experience AX10 — Goal composition (2026-08-27) <emoji>` heading form, including the
   correction that north-star §3.5 attributes `GoalComposer.tsx:52-53` to composer-wide non-rewriting
   when its subject is the character counter.
8. The AX9 handoff from §5.1, as a one-line prop change AX9 can apply without reading this spec.
9. Name every suite you ran, and claim no suite green that you did not run.
