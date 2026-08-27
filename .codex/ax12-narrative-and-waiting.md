# AX12 — Narrative: the away digest, the waiting affordance, and failure storytelling

**Written 2026-08-27 by the planning session (Claude), for implementation by Codex.**

Three gaps that share one shape: the surface knows something and does not say it. The run keeps a
bounded journal and never tells you what happened while you were looking somewhere else. It spins an
indeterminate ring for an unbounded wait while holding sixteen measured latencies from this very
session. And when a turn dies mechanically it prints one true sentence and stops, leaving the
operator to work out whether the document moved, what a retry costs, and whether retrying is even the
right idea.

None of the three needs new authority, new state, or a new provider tool. All three are **projections
over evidence the run already produced** — the journal, the timeline, the telemetry tail, the closed
status vocabulary. That is what makes the lane fit inside a program with 19.6 kB of chunk runway, and
it is also the honesty constraint: a projection cannot invent a fact, and every sentence this lane
ships must trace to a value the run measured on this device.

The lane is deliberately small where it would be easy to make it large. It ships no dock badge and no
document-title suffix — §3.1c refuses the title on evidence and hands the badge to a dock-owning
lane — because both need files this round does not own and boot bytes this program cannot spare.
What it ships instead is the enumerated predicate those surfaces will need, and one DOM stamp that
makes it observable today.

## Binding lane rules (these override anything below them)

1. **READ FIRST**: `AGENTS.md` (especially §Copy conventions at `:256-275`), then
   `docs/agents/spec-authoring.md`, then `.codex/north-star-agent-experience.md` §2, §3 and §7,
   then `docs/agents/e2e-discipline.md` §3. Where this spec and `AGENTS.md` disagree, `AGENTS.md`
   wins and you stop and say so in your report.
2. **Do NOT edit `PLAN.md`.** The orchestrator writes every `PLAN.md` entry after verifying. Put the
   paragraph you would have written into your final report.
3. **Do not touch any file outside §4 File ownership.** In particular **`AgentRunWorkspace.tsx` is
   AX9's this round** — this spec is designed so that not one line of it needs to change. If you
   believe it does, stop and escalate rather than editing it.
4. **Rebase relationship.** AX0 (`.codex/imp61d-workspace-decomposition-scanner-first.md`) and AX2
   (`ax2-region-seam.md`) merge to `main` before this lane starts. **Rebase onto post-AX2 `main`
   before the first edit.** Where AX2 has exported the region props interfaces or introduced a
   run-state context, prefer it over the prop-drilling described in §3; §3 is written against the
   pre-AX2 tree because that is what could be read on 2026-08-27, and every data path it uses is one
   the region *already* receives, so the design survives either way.
5. **Spec-then-falsify.** Every `file:line` below was read against the working tree at `main` @
   `102fb644` on 2026-08-27 and is **still a hypothesis**. When one dies on contact, record it here
   as a dated blockquote — `> **DEVIATION (implementation, 2026-08-27): …**` — with the true
   `file:line` and what you built instead. Do not silently substitute your own design.
6. **Never weaken a fail-closed test to make it pass.** `copy.policy.test.ts:69-88` and
   `providerRecipientCopy.test.ts:63-85` both constrain the copy this lane writes. They are correct
   and they stay.
7. **Never delete an `eslint-disable` comment.** None of §4's files carries one today; if a rebase
   brings one in, it stays.
8. **No new provider tool declaration, no new wire field, no new policy-hint id.** North-star §3.2.
   Everything here is harness-side computation and local copy.

---

## 1. Evidence

### 1A — What the stream shows during an in-flight turn

- `AgentRunStatusPanel.tsx:187` computes `const streaming = streamStage !== null && stage === 'requesting';`
  and `:220-227` renders `STREAM_STAGE_COPY[streamStage]` plus `<StreamStageTicks>`. The ticks
  (`:132-155`) walk `AGENT_TURN_STREAM_STAGES` (`agentRunProtocol.ts:388` —
  `['preparing','request-sent','provider-response','validating']`).
- The spinner is `ActivityIndicator` (`:97-122`), and its doc comment (`:91-95`) already states the
  boundary this lane must not cross:
  > It is deliberately indeterminate. A turn's wall-clock is unbounded, so any percentage here would
  > be invented; the honest quantities live next door in the budget HUD (spend) and the elapsed
  > meter (time).
  **That comment is the design constraint, not an obstacle to it.** AX12 adds a *measured* quantity
  beside the indeterminate one; it does not make the ring determinate.
- `ElapsedMeter.tsx:16-40` renders `Elapsed m:ss` for the **whole run**, on its own 1 Hz interval,
  and only inside `AgentRunBudgetHud`, which the stream region mounts behind
  `budgetMeterVisible && telemetryLive` (`AgentRunStreamRegion.tsx:174-180`). **Nothing on the
  surface reports the duration of the current request.**
- Telemetry already carries what an in-session estimate needs:
  `AgentRunProviderLatencyV1` (`agentRunTelemetry.ts:49-58`) has `requestCount`, `lastLatencyMs`,
  `maxLatencyMs` and **`recentLatenciesMs: readonly number[]`**, an oldest-first tail capped at
  `MAX_AGENT_RUN_TELEMETRY_LATENCY_SAMPLES = 16` (`:33`, enforced `:187-190`). The live view adds
  `providerRequestInFlightMs: number | null` (`:73-75`).
- `AgentRunStreamRegion` already receives `telemetryLive` (props `:99`, destructured `:151`) and
  today uses it **only** for the HUD gate at `:174`. It renders `<AgentRunStatusPanel …>` at
  `:483-491`. So the estimate can reach the status panel with **no workspace edit**.

### 1B — The honest bound on a wait

`docs/AUTOMATION.md:1233` (the brief located this at `:967`; **that is wrong — `:967` is the Jobs
checkpoint paragraph**):

> One turn gets a 45-second dispatch deadline, the same bound the local-companion and hosted
> transports apply to a turn; on expiry the page signals cancellation to the in-flight request and
> the whole turn fails closed as `timeout` … That is client-side cancellation and local settlement
> only: the app cannot tell whether provider generation or billing stopped.

`docs/AUTOMATION.md:239` states the same 45-second whole-request deadline for the local companion.
Any copy this lane writes about the deadline must carry that second sentence's meaning.

### 1C — What already exists for narration and status (do not rebuild)

- `agentRunNarration.ts` is a pure, closed, enum-keyed module (header `:1-25`) with one always-mounted
  polite region. `AgentRunNarrationEventV1` (`:84-103`) has 18 events;
  `AGENT_RUN_NARRATION_COPY_V1` (`:106-137`) is an exhaustive `Record`, so adding an event is a
  compile error until its copy exists. Precedence lives in `agentRunNarrationEventV1` (`:226-247`)
  and its doc comment (`:203-225`) already names the ordering rule this lane depends on:
  **"the run is waiting on you" outranks a terminal stage.**
- `RunNarrationLiveRegion.tsx:93-102` renders the region and already stamps
  `data-agent-run-narration={narration?.event}`.
- `AgentRunAuxiliaryRegions.tsx` is **109 lines** (the brief said "find it"). The narration mount is
  `:82-106`; the budget-pressure derivation is `:84-89`
  (`agentRunNarrationBudgetPressureFromBurndownV1(projectAgentRunBurndown(...).pressure)`). Its
  comment at `:75-81` states the invariant this lane must preserve: *"Every predicate here is copied
  verbatim from the corresponding card's own mount condition."*
- `AgentRunStatusPanel.tsx:22-27` already declares `AgentRunActivityV1 = 'idle'|'working'|'waiting'|'settled'|'failed'`
  and `STAGE_ACTIVITY` (`:29-39`) already maps exactly two stages to `'waiting'`:
  `awaiting-consent` and `paused`. `STAGE_LABEL` (`:46-55`) spells both **"Waiting for you"**.
  **The stage machine therefore already makes "waiting on you" enumerable**, which answers the
  brief's question about `types.ts:13-30` affirmatively: `AgentRunStage` (`types.ts:13-21`) is
  closed, and `agentRunStageNeedsCloseGuard` (`types.ts:28-30`) is the existing precedent for a
  shared predicate over it — but note it answers a *different* question (nonterminal ⇒ has
  discardable state), so it is a template, not a source.

### 1D — What the away digest can actually be built from

- `timeline` is **capped at the last 12 entries**: `addTimeline` at `AgentRunWorkspace.tsx:1226-1236`
  ends `].slice(-12)` (`:1231`). **A digest over the timeline alone cannot cover a long absence.**
- The journal is the deeper record and is also capped: `appendJournal`
  (`runWorkspace/runJournal.ts:24-52`) ends `.slice(-MAX_AGENT_JOURNAL_ENTRIES)` (`:51`), and
  `combinedRawJournal` (`:59-64`) re-applies it, with
  `MAX_AGENT_JOURNAL_ENTRIES = 48` (`agentRunLimits.ts:22`). **48 entries is the ceiling on any
  "while you were away" claim, and the digest must say so rather than imply completeness.**
- `AgentRunReceiptRegion.tsx:10-21` receives `timeline`, `fullRawJournal`, `runReceipt`,
  `telemetryLive` and `activeRunSource`, and passes all of them into `RunReceiptTail`
  (`:37-48`). **`RunReceiptTail.tsx` already has every input the digest needs and needs no new
  prop from anywhere.** Mount site: `AgentRunWorkspace.tsx:8017-8028`.
- `AgentJournalEntryV1` (`agentRunProtocol.ts:174`) carries `turn, actionId, kind, tool, outcome,
  sideEffect, revisionBefore, revisionAfter, summaryCode, errorCode`, with `AgentJournalOutcomeV1`
  `:172` (`'ok'|'rejected'|'failed'|'skipped'`) and `AgentSideEffectV1` `:173`
  (`'none'|'visual-observation'|'mutation'|'local-region-review'`).
- **Trap, and it is the one most likely to be missed.** On that interface `summaryCode` and
  `errorCode` are typed **`string` / `string | null`**, *not* the closed unions.
  `JOURNAL_SUMMARY_CODES` (`agentRunProtocol.ts:287`) and `JOURNAL_ERROR_CODES` (`:289` —
  `['invalid-observation','budget-exhausted','validation-failed','execution-failed','capability-gap']`)
  are enforced **only in the parser**, at `:652` (`enumValue(r.errorCode, JOURNAL_ERROR_CODES)`).
  The in-memory journal the UI renders never passes through that parser. **Therefore any
  code→sentence table in this lane must be an indexed lookup with a fail-closed fallback, never an
  exhaustive `Record` indexed by a live value.**
- `RunReceiptTail.tsx` already renders `LedgerDisclosure` twice (`:103-151` journal, `:152-186`
  timeline), both `defaultOpen`, with a stated count and a `testId`. The digest reuses that
  component rather than inventing a third disclosure idiom.
- Placement caveat: the ledger portals into the shell drawer when one is mounted
  (`AgentRunRegion.tsx:123-140`), and that drawer has its own persisted open/closed state
  (`agentWorkspaceLayout.ts:41` — `gimpshop:agentWorkspaceLedgerOpen`). **A digest in the ledger can
  be behind a closed drawer.** §3.1 addresses this and §8 keeps it as a live risk.

### 1E — The closed failure vocabularies, and what copy already exists

- `STATUS_COPY` (`copy.ts:119`) is `Readonly<Record<string, string>>` — **open-keyed**, and
  `statusMessage` (`:531-533`) falls through to `code.replace(/[_-]/g,' ')`. It already carries
  full, honest sentences for the mechanical failures:
  `provider-request-failed` `:143-144`, `provider-unavailable` `:145-146`, `rate-limited` `:147-148`,
  `stale-response` `:149-150`, `timeout` `:151-152`, `invalid-response` `:139-140`,
  `invalid-request` `:137-138`, `invalid-plan` `:141-142`, `busy` `:134`, `cancelled` `:135-136`.
  **This lane does not rewrite any of them.** Most already state part 1 (what happened) and part 2
  (the document was not changed). The delta is parts 3 and 4 — what a retry costs, and a control.
- **`rate-limited` is origin-shared and its copy is pinned origin-neutral.** IMP61E's finding is
  enforced at `copy.policy.test.ts:69-88`, which requires `/check the selected provider or service
  limits/i` and forbids `/provider is rate-limited/i`, `/right now|temporary|temporarily|transient|
  wait a little|wait a moment/i`, `/(?:continue|resume) (?:this|the) run/i` and
  `/will (?:automatically )?retry/i`. **Every sentence AX12 adds beside a `rate-limited` story
  inherits those prohibitions.**
- The provider taxonomy is genuinely closed: `AGENT_PROVIDER_REJECTION_CODES_V1`
  (`agentProviderTurn.ts:180-189`) is ten codes, and `AGENT_RETRY_CORRECTIONS_V1` (`:201-213`) is an
  exhaustive `Record` over them. Its doc comment (`:193-200`) states the rule AX12 mirrors on the
  operator side: *"EVERY closed rejection family carries a fixed corrective instruction. The
  exhaustive `Record` is the point."* **But these are model-facing** — `correctionInstruction`
  strings are written to be read by a provider, not a person.
- **There is no distinct "the model refused" code.** The brief lists refusal as one of five
  mechanical failures; in source a refusal arrives as `provider-output-invalid`
  (`agentProviderTurn.ts:188`) and surfaces to the operator as the `invalid-response` status. AX12
  must not mint a refusal code; it tells the truth the taxonomy supports.
- `agentPolicyFeedback.ts:26-38` is ADR 0031's closed 12-id wire vocabulary and **stays closed**
  (out of scope, §5.4).
- **Recipient copy is scanner-enforced.** `providerRecipientCopy.test.ts:46-85` walks **every
  production `.tsx` under `src/`** and (a) fails on five inline-company-name regexes including
  `/not sent to Google\./` and `/before this Gemini turn can continue/`, and (b) requires the joined
  production text to contain `agentRunProviderRecipientLabelV1(` and `providerRecipientLabel`.
  `AgentRunStreamRegion` already holds `providerRecipientLabel` (props `:79`). Any failure sentence
  that names who received bytes routes through it.

### 1F — Contention, scanners, and where bytes land

- `AgentRunWorkspace.regions.test.ts:42-68` pins `REGION_MEMBERSHIP` over 19 literal JSX markers
  with an **exact** owner list per marker (`PRIMARY_ACTION_OWNERS` `:70-74` is the single
  three-owner exception). Its universe is every production `.tsx` under
  `src/ui/automation/runWorkspace/` plus `AgentRunWorkspace.tsx` (`:21-40`). **A new module that
  merely quotes `<AgentRunStatusPanel`, `<RunReceiptTail`, `<AgentRunBudgetHud`,
  `id="agent-run-connection-status"` or `data-agent-run-primary-action` — in a comment — turns the
  suite red.** §3 therefore adds **zero new production `.tsx` files**.
- `providerRecipientCopy.test.ts` and `copy.checkpoint.policy.test.ts` walk `.tsx` **only**
  (`providerRecipientCopy.test.ts:48-57`), so logic moved into a `.ts` file leaves their universe
  silently. AX0 is the lane that fixes this; AX12 must not rely on a `.ts` file being scanned.
- **Chunk placement is not automatic.** `vite.config.ts:290-295` pins `src/ui/automation/Agent*`
  and `src/ui/automation/runWorkspace/` (prefix) into the `agent-run` chunk, but of
  `src/lib/automation/agent/` only `agentColorDifference` and `agentCheckpointDiff`.
  `runDurationFormat.ts:3-7` says so in its own header:
  > Lives under `runWorkspace/` on purpose … A helper parked anywhere else would be pulled into the
  > precached entry weight instead.
  **Every new module this lane creates goes under `src/ui/automation/runWorkspace/`.**
- Budgets: `BOOT_GZIP_BUDGET_BYTES = 522 * KB` (`check-bundle-budget.ts:186`),
  `PRECACHED_JS_GZIP_BUDGET_BYTES = 1118 * KB` (`:187`),
  `ON_DEMAND_JS_GZIP_BUDGET_BYTES = 300 * KB` (`:188`). Measured at IMP61C Half A: agent on-demand
  280.40 kB (**19.6 kB free for the whole AX program**), precache 1117.30 (**0.34 kB free**), boot
  521.09 (0.92 kB free).

### 1G — The out-of-panel signal: what the two candidates actually cost

- **`document.title` is already owned, by an effect that will clobber a suffix.**
  `CanvasView.tsx:1784-1786` is the app's only writer:
  `window.document.title = document ? \`${titleName}${dirty ? '*' : ''} — GIMPshop Web\` : 'GIMPshop Web'`,
  inside `useEffect(…, [dirty, document])`.
  It is unconditional and keyed on `[dirty, document]`. A run that is waiting on the operator is
  precisely a run that has just committed an edit — i.e. changed `document` and `dirty` — so a
  second writer's suffix would be erased at the moment it became true. Making it correct means
  editing `CanvasView.tsx`, which is out of bounds and out of this program's area. **Refused.**
- **A dock badge is the right target and is not reachable from here.** `panelDockBadgeMeta`
  (`panelDock.ts:421`) is an if-chain over `PanelDockPanelId` (`:67`), which is
  `'layers'|'properties'|'history'|'color'|'scopes'|'navigator'|'project'|'channels'` — **Automation
  is not one of them**; it is a separately collapsed section driven by
  `AUTOMATION_PANEL_COMMAND_EVENT` / `AUTOMATION_PANEL_VISIBILITY_EVENT` (`:27-38`,
  `AutomationPanelCommand = 'focus'|'hide'|'show'|'toggle'` at `:31`), consumed in
  `AppShell.tsx:536` and `PanelDock.tsx:410`.
- And the state could not reach the dock cheaply even if the badge existed:
  `agentWorkspaceLayout.ts:13-19` states that AppShell and MenuBar are on the eager boot path and
  that the module is *"intentionally free of any `src/ui/automation` import"*. A live "waiting"
  flag readable by dock chrome must therefore live in a boot-path store, against **0.92 kB** of boot
  headroom, in files owned by other lanes.

---

## 2. Authority

**No ADR. This lane is in charter, and the north-star's own schedule agrees:** the ADR table at
`.codex/north-star-agent-experience.md:150-160` assigns 0058–0065 to AX4 paired with AX9, AX8,
AX17, AX23, AX25, AX14, AX10 and AX24. **AX12 appears nowhere in it.** `0047-0053` are RESERVED for
Frontier M2–M7 and must not be taken.

The argument, point by point, against the six written positions in north-star §3.5:

1. **No cost figure (ADR 0025).** The wait estimate is a **duration in milliseconds measured on this
   device**, derived from `AgentRunProviderLatencyV1.recentLatenciesMs`. Time is not an ADR 0025
   budget axis and no figure this lane renders is a price, token count, quota or currency. The two
   guard tests stay untouched and unweakened; `agentRunBurndown.test.ts:508-515` asserts against
   `/price|token|quota|usd|\$/i` over the burndown projection, which this lane does not modify.
2. **No new authority.** Nothing here approves, consents, stops, spends, or moves a budget. The
   failure story's controls are **existing props already wired to existing handlers** —
   `prepareFromButton` (`AgentRunStreamRegion.tsx:71`) and `stopOrClear` (`:93`) — reached through
   one additional affordance, not through a new code path. In particular **retry never re-consents**:
   preparing a fresh exact preview lands the operator back on the consent gate exactly as the
   primary action does today (`:402-414`).
3. **No wire movement.** No provider tool declaration (north-star §3.2; cap 20 at
   `agentProviderTurn.ts:502`, 18 in use), no field on `AgentTurnResponseV1`, no new
   `agentPolicyFeedback` hint id (ADR 0031).
4. **No narration authority.** `agentRunNarration.ts:1-25` states the module "carries zero
   authority: narration cannot approve, consent, stop, or move a budget." Adding a derived
   *predicate* over the same closed input keeps that property.
5. **Not §2's shipped work.** North-star §2 lists eleven already-shipped features; none is a digest,
   a wait estimate, or a composed failure story. The nearest neighbours are the commit-time
   self-grading + repair offer (`AgentRunWorkspace.tsx:4749-4779`, `:5145-5161`) and the durable
   Jobs checkpoints (`:7111-7131`) — this lane **reads** the artefacts of both and rebuilds neither.

**If, during implementation, any part of this design appears to need a provider tool, a wire field,
a policy-hint id, or an ADR: STOP and escalate in the report.** Do not mint one.

---

## 3. The decision

Three parts, independently landable, in this order. Each is a pure module under
`src/ui/automation/runWorkspace/` plus rendering inside a file that already exists.

### 3.1 The away digest — a projection, and nothing else

**`runAwayDigest.ts` (new, pure).** `agentRunAwayDigestV1(input): AgentRunAwayDigestV1 | null` —
`null` when nothing happened past the watermark. Input: `watermarkTurn: number` (the last journal
turn the operator had already seen; `0` means "seen nothing"), `journal: readonly AgentJournalEntryV1[]`,
`timeline: readonly TimelineEntry[]`, `journalCapacity: number`. Output: `sinceTurn`, `turns`,
`appliedMutations` (`sideEffect === 'mutation' && outcome === 'ok'`), `failedSteps`
(`outcome === 'failed'`), `rejectedSteps`, `observations` (`sideEffect === 'visual-observation'`),
`reverted` (`summaryCode === 'repair-attempt-reverted'`), `lines: readonly string[]` (one closed
sentence per non-zero count), and `truncated: boolean`.

Binding properties:

- **It is a projection, not state and not authority.** It reads; it holds nothing; it decides
  nothing. The only mutable thing in the whole feature is `watermarkTurn`, which is one number in
  component state, never persisted, never sent anywhere, and never an input to any policy, gate, or
  budget. Say this in the module header, in those terms.
- **`truncated` is mandatory and load-bearing.** With `MAX_AGENT_JOURNAL_ENTRIES = 48`
  (`agentRunLimits.ts:22`) a long run drops its oldest steps. A digest that silently summarised a
  truncated record would be the exact defect this lane exists to remove. When
  `journal.length >= journalCapacity`, the rendered summary states that the record holds the most
  recent 48 steps.
- **`errorCode`/`summaryCode` are looked up, never indexed exhaustively** (§1D). Any code the table
  does not know contributes to a generic count and no sentence.
- **Verdicts are out.** The brief asks for outcome verdicts in the digest.
  `AgentOutcomeEvaluationV1` reaches `AgentRunAuxiliaryRegions` (`:39`, `:105`) and the deferred
  cards, **not** the receipt region (`AgentRunReceiptRegion.tsx:10-21`). Threading it there is an
  `AgentRunWorkspace.tsx` edit, which is AX9's this round. **Deliberately not done.** Report it as
  the one input the digest wanted and could not have.

**Rendering — inside `RunReceiptTail.tsx`, no new file, no new prop.** A third `LedgerDisclosure`,
placed *above* the "Step journal" disclosure, `testId="agent-run-away-digest"`,
`summary="While you were away"`, `count` = the turn span, and **collapsed by default** (the other
two are `defaultOpen`; this one is a catch-up, and it renders only when it has something to say).
The watermark advances to the newest journal turn when the operator opens it.

*Suggested* watermark source, implementer's choice after reading the tree: (a) a `visibilitychange`
listener local to the digest, recording the newest journal turn when the tab was hidden — copy then
reads *"while this tab was in the background"*; or (b) the newest journal turn when the digest was
last opened — *"since you last opened this"*. **Whichever ships, the copy states the watermark it
actually used.** "Away" as "not looking at the screen" is unknowable and must never be claimed. The
pure module takes `watermarkTurn` as a parameter precisely so this choice is a component detail and
the projection stays unit-testable with no DOM.

**§1D's placement caveat stands:** the digest can sit behind a closed ledger drawer. Do **not** solve
that by forcing the drawer open — that seizes the operator's layout (§5.7, §8.3).

### 3.1c The out-of-panel waiting signal — decided, and deliberately not shipped

**Decision: the dock badge is right, the `document.title` suffix is wrong, and neither ships in
AX12.** The title is refused on the evidence at §1G — `CanvasView.tsx:1784-1786` rewrites the title
unconditionally on `[dirty, document]`, so a suffix would be erased exactly when a run committed an
edit and started waiting. The badge is correct but unreachable from this lane's files, and it needs
boot-path state against 0.92 kB of boot headroom (§1G).

What AX12 ships instead is the seam, entirely inside the agent chunk:

1. **`agentRunNarration.ts` gains a closed reason union and a derived predicate**, over the
   **same `AgentRunNarrationInputV1`** the narration already takes — reuse of that input type is the
   anti-drift device, so the badge and the announcement can never disagree about whether the run is
   waiting. `AgentRunAttentionReasonV1 = 'plan-review' | 'proposal-review' | 'milestone-review' |
   'repair-offer' | 'preview-consent' | 'continuation'`, and
   `agentRunAttentionReasonV1(input: AgentRunNarrationInputV1): AgentRunAttentionReasonV1 | null`.
   Precedence is **the same order** as `agentRunNarrationEventV1` (`:226-247`): plan → milestone →
   repair → continuation → proposal, with `stage === 'awaiting-consent'` mapping to
   `'preview-consent'`. It **fails closed to `null`**, and `'paused'`/`'finished'`/`'stopped'` alone
   are not attention. Justification that this is enumerable at all: `STAGE_ACTIVITY`
   (`AgentRunStatusPanel.tsx:29-39`) already maps exactly `awaiting-consent` and `paused` to
   `'waiting'` and `STAGE_LABEL` (`:46-55`) already says "Waiting for you".
2. **`RunNarrationLiveRegion.tsx` stamps `data-agent-run-attention={reason}`** beside the existing
   `data-agent-run-narration` (`:97`), computed in the same effect from the same props. That makes
   attention observable in the DOM today, by tests and by any future consumer, at a cost of one
   attribute.
3. **No window event, no boot-path constant, no store field.** Publishing an event nobody consumes
   would spend boot bytes on dead code. The consumer is named in §5.1: a dock-owning lane, or
   **AX18** (`ax18-review-inbox.md`), whose headline is literally "one hub surface listing every
   decision waiting on a human". `agentRunAttentionReasonV1` is the function AX18 imports.

### 3.2 The waiting affordance — a measured estimate, never a promise

**`runWaitEstimate.ts` (new, pure).**
`agentRunWaitEstimateV1(latency: AgentRunProviderLatencyV1, inFlightMs: number | null): AgentRunWaitEstimateV1 | null`
— `null` when no request is in flight. Output: `kind: 'no-samples' | 'typical' | 'longer-than-typical'`,
`typicalMs: number | null` (null iff `no-samples`), `sampleCount: number` (≤ 16), `inFlightMs: number`.

- `typicalMs` is the **median** of `recentLatenciesMs`, not the mean: one 40 s outlier must not
  reshape the sentence. Cite that choice in the module header.
- `kind === 'longer-than-typical'` when `inFlightMs > typicalMs * 2` (*suggested* factor; pick and
  justify). It changes only the sentence, never a control and never the run.
- With `sampleCount === 0` the estimate is `'no-samples'` and **renders the elapsed figure alone**.
  A first turn gets no invented number.

**Copy, and every clause of it is a constraint** (Title Case is for titles; these are sentences —
`AGENTS.md:256-275`):

- `typical`: `Usually about {formatDurationMs(typicalMs)} in this session ({n} turns so far). {formatDurationMs(inFlightMs)} on this one.`
- `longer-than-typical`: the same, plus one sentence naming the deadline, whose meaning is fixed by
  `docs/AUTOMATION.md:1233`: it stops **this browser** waiting and cannot establish that provider
  work or billing stopped. Draft: `This turn stops on this device if nothing arrives within its 45-second limit. That stops this browser waiting; it cannot stop work already started at the provider.`
- `no-samples`: `{formatDurationMs(inFlightMs)} so far. This session has no earlier turn to compare it with.`

Forbidden, absolutely: a countdown, a percentage, a progress bar, an ETA phrased as the future
("about 4 s left"), the word "should", any claim about provider-side state, and any figure not
derived from `recentLatenciesMs` in **this session**. The label always says "in this session".

**Rendering.** Reuse `formatDurationMs` (`runDurationFormat.ts:23-32`) — do not write a second
formatter; that file's header (`:9-21`) explains why two already exist and why a third would be
worse. Add an `AgentRunWaitEstimate` presentational component to the **existing**
`AgentRunStreamPresentation.tsx`, and render it from `AgentRunStatusPanel.tsx` under the existing
`streaming` branch (`:187`, beside `<StreamStageTicks>` at `:225-227`). The panel gains one prop,
`waitEstimate: AgentRunWaitEstimateV1 | null`; `AgentRunStreamRegion.tsx:483-491` computes it from
the `telemetryLive` it already holds (`:151`). **No workspace edit.**

It re-renders on the run's existing cadence and **owns no timer**: `ElapsedMeter.tsx:22-28` already
demonstrates the 1 Hz pattern, and adding a second interval to a surface that re-renders ~64× per
turn (`AgentRunWorkspace.tsx:5805-5808`) buys nothing. If the figure proves visibly stale in the
browser exercise, say so in the report rather than adding an interval.

The indeterminate spinner **stays indeterminate** (`AgentRunStatusPanel.tsx:91-95`). Do not touch
`ActivityIndicator`, `STAGE_ACTIVITY`, `STAGE_LABEL`, `ACTIVITY_FRAME` or `StreamStageTicks`.

### 3.3 Failure storytelling — four parts, all of them already true

**`runFailureStory.ts` (new, pure).** `agentRunFailureStoryV1(input): AgentRunFailureStoryV1 | null`.
`AgentRunFailureKindV1` is a closed seven-member union, each mapped from an enumerated status code:
`'no-answer'` (`timeout`) · `'refused-by-limit'` (`rate-limited`, `busy`) · `'unreachable'`
(`provider-unavailable`, `provider-request-failed`) · `'unusable-answer'` (`invalid-response`,
`invalid-plan` — the surface a `provider-output-invalid` rejection reaches) · `'stale'`
(`stale-response`) · `'not-sent'` (`invalid-request`) · `'local-step-failed'` (`local-action-failed`).
The story carries `kind`, `statusCode`, `what` (part 1: verbatim
`statusMessage(statusCode, { runSource })`, never rewritten), `documentState` (part 2), `retryCost`
(part 3), and `canRetry: boolean`.

- **The kind table is an explicit allow-list keyed by status code, with a fail-closed default of
  `null`** — no story, no new chrome, current behaviour unchanged. `STATUS_COPY` is open-keyed
  (`copy.ts:119`), so an exhaustive `Record` over live status codes is impossible; an allow-list is
  the honest shape.
- **Part 1 is `statusMessage(...)` verbatim.** The existing sentences are correct, pinned, and in
  voice. Do not paraphrase them into the story.
- **Part 2 comes from `mutations`** (already a stream-region prop, `AgentRunStreamRegion.tsx:64`,
  and already used for the "Applied — Review Result" heading at `:229`). Three sentences only:
  no edits applied · *n* edits applied and still undoable · nothing certain (reserved, and **not
  reachable in this lane** — see the exclusion below).
- **Part 3 uses the budget the surface already shows** — `activeRunBudget` (`:46`) and
  `telemetryLive.turns` / `.mutationAuthority` — and states the two costs that are true here:
  another attempt spends one turn from the run's remaining turns, and **it requires a fresh exact
  preview and fresh consent** (`docs/AUTOMATION.md:239`, `:1233`; every retry path needs both).
  **Never a currency, token, quota or price figure** — ADR 0025, §2.1.
- **Part 4 is the control pair**, rendered from props that already exist: *Prepare A New Exact
  Preview* → `prepareFromButton` (`:71`, gated on `canPrepare` `:51`) and *Clear Run & Receipts* →
  `stopOrClear` (`:93`). **Park is AX9's** (`ax9-park-and-resume.md`). AX12 leaves an explicitly
  named, empty slot for it and ships no park control; when AX9 lands, one component fills the slot.
- **`rate-limited` copy stays origin-neutral.** `copy.policy.test.ts:69-88` (§1E) governs every
  sentence rendered beside it. In particular the retry-cost sentence must not say or imply that
  waiting will clear it, must not use "temporarily/right now/transient", and must not promise a
  retry.
- **Deliberately excluded: the uncertain-commit family** — `commit-state-uncertain`,
  `partial-mutation-needs-attention`, `pixel-action-unverified`, `rollback-integrity-failed`,
  `reentrant-mutation-needs-attention` (`copy.ts:183-200`). Those already have dedicated alert copy
  and an escalated presentation (`AgentRunStatusPanel.tsx:198-200` promotes a failed outcome to
  `role="alert"`), and a story that offered a one-click retry beside "the document may have been
  changed" would be actively dangerous. §5.5.
- **Deliberately excluded: `cancelled`.** The operator caused it; it is not a story.

**Rendering.** Add `AgentRunFailureStory` to the **existing** `AgentRunStreamPresentation.tsx` and
mount it from `AgentRunStreamRegion.tsx` inside the block that already renders when
`renderedPreview || rendererRecoveryRequired || controllerRef.current || runIdRef.current`
(`:378-471`), **above** the primary action, and only when `!controllerRef.current` (a live run is
not a failure). Do not disturb `data-agent-run-primary-action` (`:390-394`) — it is one of the
`REGION_MEMBERSHIP` markers with a pinned three-owner list (§1F).

Any sentence naming a recipient uses `providerRecipientLabel` (`:79`), never an inline company name
(§1E).

**Expected byte cost: ≤ 2.0 kB gzip against the `agent-lazy` on-demand budget**, which would leave
≈17.6 kB for the rest of the program. Measure it, do not assume it:
`npm run build` then `npx vite-node scripts/check-bundle-budget.ts` — **there is no npm alias for
the second command**, and `npm run build` is exactly `tsc -b && vite build` and does **not** run the
gate. Report the before/after `agent-lazy` figure. **If it trips, cut a feature — never raise a
fence** (`AGENTS.md`; north-star §3.1).

---

## 4. Scope — file ownership

An implementer lane may create or edit **only** these:

- `src/ui/automation/runWorkspace/runAwayDigest.ts` *(new)*
- `src/ui/automation/runWorkspace/runAwayDigest.test.ts` *(new)*
- `src/ui/automation/runWorkspace/runWaitEstimate.ts` *(new)*
- `src/ui/automation/runWorkspace/runWaitEstimate.test.ts` *(new)*
- `src/ui/automation/runWorkspace/runFailureStory.ts` *(new)*
- `src/ui/automation/runWorkspace/runFailureStory.test.ts` *(new)*
- `src/ui/automation/runWorkspace/AgentRunStreamRegion.tsx`
- `src/ui/automation/runWorkspace/AgentRunStreamPresentation.tsx`
- `src/ui/automation/runWorkspace/AgentRunStatusPanel.tsx`
- `src/ui/automation/runWorkspace/AgentRunStatusPanel.test.tsx`
- `src/ui/automation/runWorkspace/AgentRunAuxiliaryRegions.tsx`
- `src/ui/automation/runWorkspace/RunNarrationLiveRegion.tsx`
- `src/ui/automation/runWorkspace/RunNarrationLiveRegion.test.tsx`
- `src/ui/automation/runWorkspace/RunReceiptTail.tsx`
- `src/ui/automation/runWorkspace/RunReceiptTail.test.tsx`
- `src/ui/automation/runWorkspace/copy.ts`
- `src/lib/automation/agent/agentRunNarration.ts`
- `src/lib/automation/agent/agentRunNarration.test.ts`
- `CHANGELOG.md` *(`[Unreleased]`; all three parts are behaviour-altering)*
- `.codex/ax12-narrative-and-waiting.md` *(deviation blockquotes only)*

Anything else is out of bounds — explicitly including `AgentRunWorkspace.tsx`,
`AgentRunWorkspace.regions.test.ts`, `AgentRunReceiptRegion.tsx`, `AgentRunDecisionRegion.tsx`,
`AgentRunIntakeRegion.tsx`, `types.ts`, `panelDock.ts`, `PanelDock.tsx`, `AppShell.tsx`,
`CanvasView.tsx`, `agentWorkspaceLayout.ts`, `vite.config.ts`, `scripts/check-bundle-budget.ts`,
`tests/e2e/agent-run.browser.spec.ts`, `docs/AUTOMATION.md`, `docs/adr/*`, and `PLAN.md`.
If you believe one must change, **stop and say so in the report.**

**Add no new production `.tsx` file** under `src/ui/automation/runWorkspace/` (§1F). If you conclude
one is unavoidable, it must contain none of the 19 `REGION_MEMBERSHIP` marker strings — including
inside comments — and you must say so explicitly in the report.

## 5. Out of scope — with reasons

1. **The dock badge and any boot-path attention store.** §1G: `PanelDockPanelId`
   (`panelDock.ts:67`) has no automation entry, `panelDockBadgeMeta` (`:421`) is an if-chain over
   it, and `agentWorkspaceLayout.ts:13-19` forbids the agent import that would feed it. Boot
   headroom is 0.92 kB. The consumer is a dock-owning lane or **AX18**; this lane hands them
   `agentRunAttentionReasonV1`.
2. **The `document.title` suffix.** Refused on evidence (`CanvasView.tsx:1784-1786`), not deferred.
   A future lane wanting it must first make `CanvasView`'s effect composable.
3. **Park.** `ax9-park-and-resume.md` owns it and owns `AgentRunWorkspace.tsx` this round. AX12
   renders a named empty slot beside Retry and ships no park control.
4. **A new `agentPolicyFeedback` hint id or any wire text.** `agentPolicyFeedback.ts:26-38` is ADR
   0031's closed vocabulary. Failure storytelling is operator-facing only; nothing new crosses the
   wire.
5. **The uncertain-commit status family** (`copy.ts:183-200`). Offering a one-click retry beside
   "the document may have been changed" would be a safety regression, not a narrative improvement.
6. **Rewriting any `STATUS_COPY` sentence.** They are correct, in voice, and pinned
   (`copy.policy.test.ts`). The lane composes around them.
7. **Forcing the ledger drawer open for the digest.** Seizing the operator's layout to show a
   catch-up is the wrong trade. If the digest proves undiscoverable in the browser exercise,
   **report it** — the fix is a placement decision for the orchestrator, not a unilateral one.
8. **Outcome verdicts in the digest.** `AgentOutcomeEvaluationV1` does not reach the receipt region
   (§1D); threading it is an `AgentRunWorkspace.tsx` edit.
9. **Any `tests/e2e/agent-run.browser.spec.ts` change.** 6,259 lines, heavily contended this round,
   and every claim in §6 is provable in Vitest. The e2e suite is still **run** (§7).
10. **A second interval/timer anywhere.** §3.2.
11. **Multi-run or cross-session history.** The digest is scoped to the current run's bounded
    journal. Durable substrate is AX6's.

## 6. Acceptance criteria

1. `runAwayDigest.ts`, `runWaitEstimate.ts` and `runFailureStory.ts` exist under
   `src/ui/automation/runWorkspace/` and each is pure: no React, no DOM, no clock, no I/O.
   *Check:* `grep -nE "\bfrom 'react'|document\.|window\.|Date\.now" src/ui/automation/runWorkspace/run{AwayDigest,WaitEstimate,FailureStory}.ts` returns nothing.
2. No new production `.tsx` file was added under `runWorkspace/`, and
   `AgentRunWorkspace.tsx` is byte-unchanged. *Check:* `git diff --stat main` lists no
   `AgentRunWorkspace.tsx` and no new non-test `.tsx`.
3. `AgentRunStatusPanel` renders a wait figure **only** while `streaming` is true, and renders no
   number at all when `sampleCount === 0` beyond the elapsed figure.
   *Check:* new assertions in `AgentRunStatusPanel.test.tsx`, plus mutation **M3**.
4. No countdown, percentage, or future-tense estimate appears anywhere in the new copy.
   *Check:* a test asserting the rendered wait text matches neither `/\d+\s*%/` nor
   `/\b(?:left|remaining|should (?:be )?(?:done|finish))\b/i`.
5. The deadline sentence carries `docs/AUTOMATION.md:1233`'s meaning: it names the 45-second limit
   **and** states it cannot establish that provider work or billing stopped.
   *Check:* a test asserting `/45-second/` and `/cannot stop work already started at the provider/i`
   (or the implementer's equivalent, quoted in the report).
6. `agentRunFailureStoryV1` returns `null` for every status code outside its allow-list, and for
   every code in the uncertain-commit family named in §5.5.
   *Check:* a table test over those five codes plus `'cancelled'` plus one invented code.
7. Nothing beside a `rate-limited` story violates `copy.policy.test.ts:69-88`'s prohibitions.
   *Check:* a test asserting the composed `rate-limited` story text matches none of
   `/provider is rate-limited/i`, `/right now|temporary|temporarily|transient/i`,
   `/(?:continue|resume) (?:this|the) run/i`, `/will (?:automatically )?retry/i`.
8. No price, token, quota, or currency figure appears in any of the three new modules.
   *Check:* `grep -niE "price|token|quota|usd|\\\$" src/ui/automation/runWorkspace/run{AwayDigest,WaitEstimate,FailureStory}.ts` returns nothing.
9. `agentRunAttentionReasonV1` is exported from `agentRunNarration.ts`, takes
   `AgentRunNarrationInputV1` unchanged, and its precedence matches `agentRunNarrationEventV1`.
   *Check:* a test in `agentRunNarration.test.ts` that runs both functions over the same inputs and
   asserts every input yielding a `plan-review-ready`/`milestone-review-ready`/`repair-offer-ready`/
   `proposal-ready`/`stage-awaiting-consent` event yields the paired reason, and that every other
   input yields `null`.
10. `data-agent-run-attention` appears on exactly one element in `src/`.
    *Check:* `grep -rn "data-agent-run-attention" src/` shows one production hit, in
    `RunNarrationLiveRegion.tsx`.
11. The digest states its own bound. *Check:* a `RunReceiptTail.test.tsx` assertion that a
    48-entry journal renders text naming the most-recent-48 limit, and a 3-entry journal does not.
12. The digest renders nothing when nothing happened past the watermark.
    *Check:* `agentRunAwayDigestV1` returns `null`; the disclosure is absent from the DOM.
13. `npm run lint` is 0 errors and **≤ 33 warnings**; `npm run typecheck` and `npm run build` are
    zero-error. *Check:* orchestrator's consolidated pass (§7).
14. The `agent-lazy` on-demand figure after this lane is reported as an exact number and is
    ≤ 282.4 kB. *Check:* `npx vite-node scripts/check-bundle-budget.ts`, quoted in the report.
15. Every behaviour-altering part has a `CHANGELOG.md` `[Unreleased]` entry.

## 7. Verification

Run, in order: `npm run lint` · `npm run typecheck` · `npm run build` ·
`npx vitest run --no-file-parallelism` · `npx vite-node scripts/check-bundle-budget.ts` ·
`npm run docs:check` · `npm run automation:check` · `npm run automation:artifacts:check` ·
`npm run agent:parity:check` · `npm run ui:contract:check` · `npm run test:e2e:agent-run` · one live
in-browser exercise of a failing turn and an in-flight turn. Baseline to compare against: **871 test
files / ~11,158 tests / 1 skip; lint 0 errors / 33 warnings.**

**Never run `npm run test:e2e:agent-run:live` — it is billed.**

**The mutation script. A new assertion that has never been red is not trusted here.** For each:
make the exact edit, run the named command, confirm the named red, then restore **byte-identically**
(`git diff` must be empty afterwards) and record the sha256 of the restored file.

- **M1 — the digest ignores its watermark.** In `runAwayDigest.ts`, drop the
  `entry.turn > input.watermarkTurn` filter so every journal entry is counted.
  **Expected red:** the `runAwayDigest.test.ts` case that passes a watermark above the newest turn
  and expects `null` now receives a digest. *If it does not go red, the watermark is decorative.*
- **M2 — the digest hides truncation.** Hard-code `truncated: false`.
  **Expected red:** the 48-entry `RunReceiptTail.test.tsx` case (criterion 11) loses its
  most-recent-48 sentence.
- **M3 — the estimate invents a number with no samples.** In `runWaitEstimate.ts`, return
  `kind: 'typical'` with `typicalMs: 5_000` when `recentLatenciesMs` is empty.
  **Expected red:** the criterion-3 assertion that a first turn renders only the elapsed figure.
- **M4 — the estimate becomes a mean.** Replace the median with the arithmetic mean.
  **Expected red:** the `runWaitEstimate.test.ts` case feeding `[800, 900, 850, 40_000]` and
  asserting `typicalMs` stays in the 800–900 band. *This is what proves the outlier choice is
  load-bearing rather than assumed.*
- **M5 — the deadline sentence drops its second half.** Delete the "cannot stop work already
  started at the provider" clause. **Expected red:** criterion 5's assertion. This is the sentence
  `docs/AUTOMATION.md:1233` exists to protect.
- **M6 — the failure story opens up.** Make `agentRunFailureStoryV1`'s allow-list lookup fall
  through to a generic story instead of `null`. **Expected red:** criterion 6's table test, on
  `commit-state-uncertain` and on the invented code.
- **M7 — the rate-limited story acquires an origin.** Append `Wait a moment and try again.` to the
  retry-cost sentence for `refused-by-limit`. **Expected red:** criterion 7's assertion (the
  `/right now|temporary|temporarily|transient|wait a little|wait a moment/i` clause mirrors
  `copy.policy.test.ts:83`).
- **M8 — attention drifts from narration.** In `agentRunAttentionReasonV1`, move the
  `proposalPending` check above `planReviewPending`. **Expected red:** criterion 9's paired-precedence
  test, on an input where both are true. *If it does not go red, the two derivations are not
  actually pinned together and the badge AX18 builds could contradict the announcement.*
- **M9 — a marker leaks into a new module.** Add the literal comment `// see <AgentRunStatusPanel`
  to any new module you created **that is a `.tsx`** (skip if §4's no-new-`.tsx` rule held, and say
  so). **Expected red:** `AgentRunWorkspace.regions.test.ts` "has unexpected production owners".
  This is the trap north-star §3.4 names; prove you are clear of it or prove you cannot trip it.

**What this proof does NOT establish — restate every line of this in your report:**

- It does not establish that any wait *is* typical. `recentLatenciesMs` is at most 16 samples from
  one session on one device (`agentRunTelemetry.ts:33`); a median over 2 samples is a number, not a
  distribution. The copy says "in this session" because that is the entire extent of the claim.
- It says nothing about provider-side state. Per `docs/AUTOMATION.md:1233` the 45-second deadline is
  client-side cancellation and local settlement only; no test here can observe generation or
  billing, and none tries.
- The digest is bounded by `MAX_AGENT_JOURNAL_ENTRIES = 48` and `timeline`'s `.slice(-12)`
  (`AgentRunWorkspace.tsx:1231`). It is a summary of a bounded record, never a complete history of a
  long run, and `truncated` is the only honest signal of that.
- The digest carries **no outcome verdicts** (§3.1). Nothing here grades anything.
- `agentRunAttentionReasonV1` is proven to agree with the narration precedence. It is **not** proven
  to be visible anywhere outside the Agent Run panel, because §3.1c ships no out-of-panel consumer.
  Do not report an away-signal as delivered.
- Green Vitest + `test:e2e:agent-run` proves the keyless `chromium-agent-run` project only
  (`docs/AUTOMATION.md` on that config). It proves nothing about live provider behaviour, the
  `shipped`/`live` Playwright configs, real pointer gestures, or model quality.
- Nothing here measures whether an operator is actually better informed. There is no telemetry and
  no usability test in this repo, and none is in scope.

## 8. Risks / known failure modes

1. **The estimate reads as a promise.** The single most likely defect. A person who sees "usually
   about 6 s" and waits 40 s has been misled by this lane, not by the provider. Mitigations: the
   phrase "in this session", the sample count rendered beside it, `longer-than-typical` changing the
   sentence rather than hiding it, and M3/M4.
2. **`REGION_MEMBERSHIP` goes red from a comment.** `AgentRunWorkspace.regions.test.ts:42-68` pins
   18 markers with exact owners over every production `.tsx` in `runWorkspace/`. §4 forbids new
   `.tsx` files for this reason; M9 is the proof.
3. **The digest is invisible behind a closed ledger drawer** (`AgentRunRegion.tsx:123-140`,
   `agentWorkspaceLayout.ts:41`). Accepted for this lane; §5.7 forbids forcing the drawer; report
   what you observe in the browser exercise.
4. **The 12-entry timeline cap is mistaken for the record.** `AgentRunWorkspace.tsx:1231` is easy to
   miss. Build the digest on `fullRawJournal` (48) and use `timeline` only for its status codes.
5. **`summaryCode`/`errorCode` treated as closed unions.** They are `string` on
   `AgentJournalEntryV1` (`agentRunProtocol.ts:174`) and closed only at the parser (`:652`). An
   exhaustive `Record` indexed by a live value yields `undefined` and renders "undefined" to a
   person. §1D.
6. **A recipient name inlined into a failure sentence.** `providerRecipientCopy.test.ts:63-79` scans
   every production `.tsx` and will catch the five known phrasings — but it is a fixed list, so a
   *new* phrasing naming a company would pass the scanner and still be wrong. Route through
   `providerRecipientLabel` (`AgentRunStreamRegion.tsx:79`).
7. **Bundle trip.** 19.6 kB is the runway for **thirty-plus** features. If the gate trips, cut the
   away digest's per-code sentences down to counts, or drop `longer-than-typical`. Do not raise a
   fence; do not move a module out of `runWorkspace/` to dodge the agent budget — that lands it in
   precache, which has **0.34 kB** free.
8. **AX9 collision.** AX9 owns `AgentRunWorkspace.tsx` and Park. If AX9's rebase changes a prop this
   lane reads (`mutations`, `telemetryLive`, `prepareFromButton`, `stopOrClear`), adapt to AX9's
   shape and record it as a deviation; do not reach into the workspace.
9. **Post-AX2 drift.** If AX2's run-state context supersedes the props §3 threads, use the context.
   Record the substitution as a deviation with AX2's real `file:line`.
10. **Scope creep into the status panel's visual language.** `ActivityIndicator`, `STAGE_ACTIVITY`,
    `ACTIVITY_FRAME` and `StreamStageTicks` all carry written rationales
    (`AgentRunStatusPanel.tsx:41-45`, `:59-65`, `:86-96`, `:124-131`). Adding a figure beside them is
    this lane; restyling them is not.

## 9. Report

Return, and do not compress any of it: the per-file diff summary; the nine mutation results with the
quoted failing assertion text for each (or, for M9, the explicit statement that §4's no-new-`.tsx`
rule held and the mutation was therefore inapplicable); the exact before/after `agent-lazy` gzip
figures from `npx vite-node scripts/check-bundle-budget.ts`; the lint warning count against the
ceiling of 33; the test-file and test counts against the 871 / ~11,158 / 1-skip baseline; every
deviation you recorded as a dated blockquote in §1; every non-claim from §7 restated in your own
words; the watermark option you chose in §3.1 and why; whether the digest was discoverable in the
browser exercise with the ledger drawer in its default state; and the exact `PLAN.md` paragraph the
orchestrator should apply, using the `## Agent-experience AX12 — <title> (<date>) <emoji>` heading
form.

Also report, explicitly, as a correction the orchestrator should carry forward: the lane brief cited
`docs/AUTOMATION.md:967` for the 45-second deadline; the real citation is **`docs/AUTOMATION.md:1233`**
(and `:239` for the local companion's whole-request deadline). `:967` is the Jobs-checkpoint
paragraph.

---

> **DEVIATION (implementation, 2026-08-27): watermark advances on close, not on open.** §3.1 says
> "the watermark advances to the newest journal turn when the operator opens it." Advancing at open
> recomputes the projection against the new watermark and empties the very disclosure being opened
> (or forces a frozen snapshot that hides steps arriving while it is open). Shipped semantics:
> the digest is live while open, and closing it advances the watermark to the newest rendered turn
> (`RunReceiptTail.tsx`, `awaySeenTurn`). The body copy states the watermark actually used ("since
> you last read this catch-up; closing it marks what it covers as seen"). The pure module is
> unchanged by this choice — `watermarkTurn` stays a parameter, exactly as §3.1 designed.

> **DEVIATION (implementation, 2026-08-27): the attention stamp is computed in render, not "in the
> same effect".** §3.1c asked for `data-agent-run-attention` "computed in the same effect from the
> same props". The effect stores the *deduplicated announcement*, which deliberately lags and holds;
> attention is a *state*, not a transition, so the stamp is derived during render from the identical
> `AgentRunNarrationInputV1` snapshot (`RunNarrationLiveRegion.tsx:104-120`). Anti-drift holds
> stronger than specced: `agentRunAttentionReasonV1` derives *through* `agentRunNarrationEventV1`
> itself, so the two cannot disagree by construction, and the paired-precedence test pins it.

> **DEVIATION (spec anchors, 2026-08-27): the tree moved under AX2/IMP61D before this lane ran.**
> (a) `AgentRunWorkspace.regions.test.ts:42-68` no longer pins membership — AX2 split it into
> per-region `*.membership.test.ts` files over a shared scanner (`src/test/agentRunRegionMembership.ts`)
> that walks `.ts` **and** `.tsx` and blanks comments; this lane edited
> `AgentRunStreamRegion.membership.test.ts` (its own, per the round brief) and added markers
> `<AgentRunFailureStory` (owner: stream region) and `<AgentRunWaitEstimate` (owner: status panel).
> (b) §1F's "providerRecipientCopy.test.ts walks .tsx only" is stale — IMP61D widened it to `.tsx?`
> over all of `src/`, so the new pure `.ts` modules ARE in its universe; they pass it.
> (c) `RunReceiptTail`'s props are `journal`/`receipt`/`telemetry`/`runSource`/`timeline`
> (`RunReceiptTail.tsx:28-50`), not §1D's `fullRawJournal`/`runReceipt`/`telemetryLive`/
> `activeRunSource` — those names live one level up in `AgentRunReceiptRegion.tsx:10-21`.
> (d) The stream region reads core fields (`statusCode`, `stage`, `activeRunSource`,
> `controllerRef`, `runIdRef`) from AX2's `useAgentRunCore()` context rather than props; the failure
> story and wait estimate read the context values, re-drilling nothing.

> **DEVIATION (scope addition, 2026-08-27): the AX8 BYO-key seam was extended, per the round brief.**
> The lane brief (post-dating this spec) handed AX12 the codes AX8 found still naming Gemini inline
> on a BYO-key run. Shipped: `BYO_KEY_STATUS_COPY` gained `invalid-response`, `invalid-plan`,
> `stale-response`, `provider-turn-requested`; a new `streamStageMessage(stage, { runSource })`
> selects a `BYO_KEY_STREAM_STAGE_COPY` sibling for the three company-naming stream stages (keyed by
> the short label, so `gemini-browser` stays byte-identical to the shipped sentences and
> `validating` names no company for any source); `AgentRunStatusPanel` renders stream copy through
> it. `copy.byoKey.policy.test.ts` was extended additively — no existing assertion weakened — with
> the same honesty pins over the new codes, and every non-BYO source is pinned byte-identical to the
> shipped copy.

> **DEVIATION (output shape + bundle cut, 2026-08-27): the digest gained `firstTurn`/`latestTurn`
> and lost its `timeline` input.** The two turn fields are additions the disclosure's turn-span
> count label and the watermark advance need. A `latestFailureCode` projection of the §3.1
> `timeline` input (its status codes only, per §8.4) was built, tested, and then **cut when the
> first measurement landed at +2.11 kB gzip against the agent budget** — over the round's 2.0 kB
> stop-line. §3.3's own fallback order names the digest's per-code sentence as the first cut, and
> it was also the digest's only per-code sentence (it duplicated the timeline rows rendered
> directly beneath the digest). With it gone, `timeline` had no remaining use, so the input
> narrowed to `watermarkTurn`/`journal`/`journalCapacity` rather than carrying a dead parameter.
