# AX18 — The Review Inbox: one place for everything waiting on a human

**Written 2026-08-27 by the planning session (Claude), for implementation by Codex.**

The owner's ask for this program is "giving the agent projects to work well." Half of that is
handing work over; the other half is **checking on it on Friday**. Today there is no such place.
A deferred milestone edit waits inside a React component that dies when the panel closes. A repair
offer waits beside it. A job that hit an uncertain side effect waits behind a floating launcher
pinned to the bottom of the editor. A parked Assignment (AX6) waits in IndexedDB with nothing that
lists it. Four queues, four surfaces, no roll-up — and the operator learns about the first one only
when they try to start the *next* run and Prepare refuses with
`'Keep or undo each deferred edit in the milestone review before starting a new run.'`
(`AgentRunWorkspace.tsx:6011-6012`). Review debt in this app is invisible until it blocks you.

**This lane builds a projection, not a queue.** Every item it lists already exists, already has an
owner, and already has a consent-gated surface where its decision is made. The inbox adds one thing:
a fourth Project Hub section that answers "what is waiting on me, on what, for how long, and what
happens if I ignore it" — and then hands you off to the surface that already exists. It stores no
decision state, renders no Keep/Undo/Approve control, and grants no authority. That last property is
not a nicety; it is the whole reason this lane is safe to build in a program whose other lanes are
each spending an ADR.

The second thing this lane is about is **bytes**. The Project Hub is on the eager entry path on
purpose (`AGENTS.md:432-433`; `CanvasView.tsx:103` imports it statically), boot headroom is
**0.92 kB gzip**, and every previous AX lane got to hide behind `agent-lazy/`. This one cannot. §3.5
is the most important section in the file, and its answer is smaller than the brief asked for.

## Binding lane rules (these override anything below them)

1. **READ FIRST**, in this order: `AGENTS.md` (bundle guardrails `:426-443`), then
   `.codex/north-star-agent-experience.md` §2/§3/§4/§5/§7, then `.codex/ax3-bundle-runway.md` §3.5
   (the per-lane byte contract — it is binding on this lane and quoted from, not re-derived), then
   `.codex/ax6-assignment-record.md` §3.1-§3.3 and §5.5, then `docs/agents/spec-authoring.md`.
   Where this spec and `AGENTS.md` disagree, `AGENTS.md` wins, you stop, and you say so.
2. **Rebase.** Rounds 0-3 merge before this lane starts: **AX0 and AX2 merge before this lane
   starts; rebase onto post-AX2 `main`**, which by Round 4 also carries AX3's reserved roots and byte
   contract, AX6's Assignment store, AX11's decision surfaces, AX12's narrative work, and AX16's hub
   scope pill. If `agentAssignmentStore.ts` (AX6) is absent on your base, **do not build it** — ship
   the Assignment source as a registered-but-unfed channel producer and say so in the report.
3. **Do NOT edit `PLAN.md`** — the orchestrator writes every entry. Hand back the paragraph you
   would have written, in the `## Agent-experience AX18 — <title> (2026-08-27) <emoji>` heading form.
4. **Do not touch any file outside §4.** In particular **do not touch `AgentRunWorkspace.tsx`, the
   three region files, or `AgentRunWorkspace.regions.test.ts`** — Round 4's workspace lane is
   **AX19**. Where this lane needs the workspace to publish something, §3.4 specifies a handoff, and
   the handoff is written in the report, never in the file.
5. **Spec-then-falsify.** Every `file:line` below was read against the working tree at `main` @
   `102fb644` on 2026-08-27 and **is still a hypothesis**. When one dies on contact, record it *in
   this file* as a dated blockquote — `> **DEVIATION (implementation, 2026-08-27): …**` — with the
   true `file:line` and what you built instead. Do not silently build the specced design anyway; do
   not silently substitute your own.
6. **Never weaken a fail-closed test to make it pass.** The two `hubModel.test.ts` array assertions
   this lane updates are exact-list *registry* pins, not fail-closed guards (§1B); updating them in
   step with the registry is the shipped idiom (`check-bundle-budget.test.ts:748`). Everything else
   ends this lane stricter or identical.
7. **Never delete an `eslint-disable` comment.** Several in this tree carry hand-written
   justifications.
8. **Add no provider tool declaration.** `MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1 = 20`
   (`agentProviderTurn.ts:502`), 18 in use, Frontier M6 owns the raise. Nothing in this lane crosses
   the wire; if you think it does, you have misread the scope — stop and escalate.
9. **Raise no budget number.** Not `BOOT`, not `PRECACHED`, not `ENTRY`, not `ON_DEMAND`. If the
   measurement in §3.5 says the section does not fit, the answer is to ship less of it, not to move
   a fence (`AGENTS.md:435-443`).

---

## 1. Evidence

### 1A — The four sources, and which two are durable

**Deferred milestone decisions.** The record is `DeferredMilestoneResult`,
`src/ui/automation/runWorkspace/types.ts:114-126` — `key`, `turn`, `title`, before/after data URLs, a
`ResultDiffPresentation`, an `AgentOutcomeEvaluationV1 | null` verdict, the `EditorDocument`,
`revisionAfter`, `command`. It is rendered by `DeferredMilestoneReview`, mounted at
`AgentRunDecisionRegion.tsx:383-391` under `{deferredResults.length > 0 && !controllerRef.current ? (`.

**And it is component state.** `AgentRunWorkspace.tsx:805-810` — a `useState` plus a mirroring
`useRef` (`/** Mirrors deferredResults for the serial async run loop. */`). No store, no IndexedDB
row, and no checkpoint field: `InteractiveRunCheckpointV1` (`interactiveRunCheckpoint.ts:59-95`)
carries digests, a cursor, counters, mutation settlement, a reload phase and a redacted journal —
**no deferred-decision list**. Closing the workspace discards the queue. That is the single most
consequential fact in this lane (§3.3).

**The Prepare refusal the brief names.** `AgentRunWorkspace.tsx:5874` —
`const milestoneReviewBlocking = deferredResults.length > 0 && terminalStage;` (with `terminalStage`
at `:5646-5647`: `stage === 'idle' || stage === 'finished' || stage === 'stopped'`) — consumed at
`:6011-6012`:

```ts
const prepareReason = milestoneReviewBlocking
  ? 'Keep or undo each deferred edit in the milestone review before starting a new run.'
```

The debt is *enforced* but never *surfaced*: nothing tells the operator it exists until they try to
start the next run inside the same still-mounted workspace.

**Repair offers.** `AgentRepairOfferV1` is declared and **exported** at
`AgentRunWorkspace.tsx:476-482` (`attemptsUsed`, `distanceBp`, `shortfall`, `targetKey`, `turn`),
under an ADR 0026 header at `:470-475` ("It carries no authority — the revert is still fenced against
the exact reviewed history state at click time"). State is a ref plus a `useState` at `:1105-1106`;
the card mounts at `AgentRunDecisionRegion.tsx:392-399`. **Also component state, also ephemeral.**
`agentRepairLoop.ts` (`agentRepairDecisionV1` `:208`, `MAX_AGENT_REPAIR_ATTEMPTS_PER_TARGET = 3`
`:42`) persists no open offer.

**Jobs items needing attention — durable, and already projected.** The real states:
`AutomationJobStatus` (`jobs/types.ts:24-31`) is
`'queued' | 'running' | 'paused' | 'interrupted' | 'succeeded' | 'failed' | 'cancelled'`;
`AutomationJobItemStatus` (`:228`) is `'pending' | 'running' | 'succeeded' | 'skipped' | 'uncertain'`;
`AutomationJobStep` carries a distinct `status: 'uncertain'` arm with a required `error` at `:192`;
`AutomationJobRecord` splits by status at `:305-321` and `batchSummary.resumeSafety` gates recovery.
The shipped attention predicate is `automationJobRequiresReview` (`automationJobsViewModel.ts:686-706`):
any `uncertain` step or `resumeSafety === 'uncertain'` ⇒ true; `interrupted` ⇒ true unless
`resumeSafety === 'safe'`; `failed` ⇒ true with attempts or a failed step; `paused` ⇒ true with
attempts and `resumeSafety !== 'safe'`. It already feeds a **`'Needs Attention'`** section (id union
`:33`, built `:903`).

> **DEVIATION (implementation, 2026-08-28):** §1A, §3.4, and §8.8 said the Jobs `Needs
> Attention` section was fed by `automationJobRequiresReview`. The landed section instead filters
> with `automationJobNeedsAttention` (`src/ui/automation/automationJobsViewModel.ts:878-908`), whose
> durable contract is an attention condition not yet acknowledged by `attentionReviewedAt`
> (`src/lib/automation/project/jobs/types.ts:928-942`). The lazy AX18 panel imports that canonical
> predicate directly (`src/ui/automation/AgentReviewInboxPanel.tsx:17-20,61-72`), rather than
> importing the much larger Jobs view-model graph or re-deriving and widening the predicate.

**The coordinator's recovery path**, `coordinator.ts:300-302`, is why those items sit:

> Interrupted records are intentionally not candidates: an operator must
> explicitly resume/review them after an uncertain side effect.

`runNext` calls `database.recoverStaleRunning()` (`:285`; `database.ts:1581-1611` re-opens only
`running` records on an expired lease), then filters `status === 'queued'` only. An `interrupted` job
is durable, invisible to the pump, and waits for a person forever.

**The launcher already computes the count.** `AutomationWorkspaceHost.tsx:15` is the `fixed z-40`
launcher class; `:28-33` declares `AutomationJobsLauncherSummary` (`activeCount`, `attentionCount`,
`badge`); `:48-81` derives `attentionCount` at `:56` from the `'attention'` section's length; `:147`
computes it per render; `:261-264` renders the button. The host is `lazy()`-imported
(`AppShell.tsx:66-68`) and mounted unconditionally at `:836-841` behind a coordinator-published gate
whose rationale (`automationJobCoordinatorStore.ts:53-62`) names it "the one consumer that mounts at
boot rather than on a user action". **A boot-mounted, lazily-chunked producer that already knows the
Jobs half of the answer is this lane's free lunch.**

**Parked Assignments.** AX6 §3.1/§3.3 lands `AgentAssignmentRecordV1` with
`lifecycle: 'draft' | 'active' | 'parked' | 'closed'` in a client-only IndexedDB database
`gimpshop-agent-assignments`, `authority: 'none'` checked on parse. `parked` is exactly "handed over,
not finished, waiting on you". AX6 §5.5 declined a hub nav section and shipped an
`AssignmentsStrip.tsx` mount instead; §1B falsifies the cost argument it used, and §5.9 says why AX18
still does not absorb the strip.

> **DEVIATION (implementation, 2026-08-28):** §1A and §3.3 assumed AX6 stored Assignments in an
> IndexedDB database named `gimpshop-agent-assignments` with an `authority: 'none'` field. The landed
> AX6 contract instead stores the sealed envelope under the `gimpshop:agentAssignments`
> `localStorage` key (`src/lib/automation/agent/agentAssignmentStore.ts:1-10,56-60`), covered by
> prefix-based local-data erasure, and the parsed record carries `executionAuthority: 'none'`
> (`src/lib/automation/agent/agentAssignmentRecord.ts:92-109,222-228`). AX18 reads it only through
> `listAgentAssignmentsV1()` and adds no database or privacy-registry entry.

*Confirmed en route:* `interactiveRunCheckpoint.ts:7-13` says the module deliberately avoids
importing `agentRunProtocol` because it "is reachable from the precached automation-jobs graph" —
which **confirms AX3 §1H's flagged hypothesis** that the Jobs/checkpoint graph is precached. It does
not follow that AX18 may read it eagerly (§3.5).

### 1B — The hub shell, and the section vocabulary spelled four times

`src/lib/projectHub.ts` is 42 lines. `openProjectHub(options?)` at `:32-42` sets `hubOpen` on
`useEditorStore` and `hubSection`/`hubProjectId` on `useLibraryStore`; `OpenProjectHubOptions.section`
at `:18` is the inline literal union `'projects' | 'recents' | 'start'`.

`src/ui/hub/hubModel.ts` (128 lines, React-free, node-vitest-exercised per its header `:1-8`):
`:13` `export type HubSection = 'projects' | 'recents' | 'start';` · `:27-31` `HUB_SECTION_METAS`,
three `{ section, label }` entries in display order · `:40-42` `initialHubSection(projectCount)`
returns `'projects'` or `'start'` only · `:50-52` `showHubQuickActions(section)` is
`section !== 'start'` · `:60-62` `showHubSearch` · `:88-109` `nextHubSection`, roving focus by
**modular arithmetic over `HUB_SECTION_METAS`**, so it absorbs a fourth entry with no code change.

`src/ui/hub/ProjectHub.tsx` (704 lines) reads `hubSection` at `:130`, renders the rail at `:595` and
the below-`sm` segmented row at `:630` (both mapping `HUB_SECTION_METAS`), and switches the pane at
`:662-682` with `data-hub-section` on `:663` / `:667` / `:677`.

**The vocabulary is written out four times and only once as a named type:** `hubModel.ts:13`,
`libraryStore.ts:123` (state), `libraryStore.ts:264` (`setHubSection`), `projectHub.ts:18`.

**What actually pins the set — and a falsified cost claim.** AX6 §5.5 declined a fourth section
partly because "`data-hub-section` is asserted in eight e2e files". Measured:
`grep -rn "data-hub-section" tests` returns **19 occurrences across 10 files** — and **every one is a
positive locator for `[data-hub-section="projects"]` or `[data-hub-section="start"]`. Not one asserts
the set of sections.** A fourth section breaks **zero** e2e assertions.

What does go red is exactly two assertions, both in `src/ui/hub/hubModel.test.ts`:

```ts
expect(HUB_SECTION_METAS.map((meta) => meta.section)).toEqual(['projects', 'recents', 'start']);  // :27
expect(HUB_SECTION_METAS.map((meta) => meta.label)).toEqual(['Projects', 'Recents', 'Start']);    // :31
```

These are exact-list registry pins in the same family as `check-bundle-budget.test.ts:748`. Updating
them in the same commit that extends the registry is the repo's own idiom, not a weakening.

**The hub-close invariant, which the deep-link must respect.** `editorStore.ts:591-597`:
"Initial state is true so every boot lands on the hub. Invariant: `document === null` ⇒
`hubOpen === true`". `libraryStore.test.ts:797-807` pins that `setHubOpen(false)` is a **guarded
no-op** with no document. A row that navigates out of the hub therefore cannot assume it succeeded.

### 1C — Bytes: what is eager, and the routing that already exists

`CanvasView.tsx:103` — `import { ProjectHub } from '@/ui/hub/ProjectHub';` — a **static** import on
the eager entry path. `AGENTS.md:107` calls `src/ui/hub/` "eager Project Hub shell and sections", and
`:432-433` states it deliberately: "`CanvasView` stays on the eager entry path on purpose: it hosts
the Project Hub and owns the WebGL2 compositor lifecycle."

Measured headroom at IMP61C Half A (`PLAN.md:10059-10062`): boot **521.09 / 522 kB → 0.92 kB**;
install-precache **1117.66 / 1118 → 0.34 kB**; Agent on-demand **280.40 / 300 → 19.6 kB**. Entry is
`298.10 / 340` (AX3 §1B, stale `dist/`) — roomy, and irrelevant, because the binding fence for a new
eager byte is boot.

**The on-demand routing this lane needs already exists and costs no config edit.**
`vite.config.ts:294` is `{ chunk: 'agent-run', match: 'prefix', path: 'src/ui/automation/Agent' }` —
so any module under `src/ui/automation/` whose path continues `Agent…` is pinned into the `agent-run`
manual chunk, routed to `agent-lazy/`, and charged to the 300 kB Agent fence. A new
`src/ui/automation/AgentReviewInboxPanel.tsx` therefore lands in `agent-lazy/` **without touching
`vite.config.ts` at all**. The lazy-mount idiom to copy is `AgentRunDecisionRegion.tsx:66-68`
(`lazy(async () => ({ default: (await import('./DeferredMilestoneReview')).DeferredMilestoneReview }))`).

`evaluatePrecacheStaticImportBoundary` (`check-bundle-budget.ts:842-876`) forbids a *static* import
from a precached chunk into an on-demand root and deliberately does not match `import("x")`
(`parseStaticImportSpecifiers`, `:807-816`). Dynamic is the sanctioned mechanism; `import type` is
erased and is also safe.

### 1D — Contention: what the region scanner can and cannot see

`AgentRunWorkspace.regions.test.ts:17-40` builds its universe as `productionTsxFiles(REGION_ROOT)` —
`src/ui/automation/runWorkspace/**`, non-test `.tsx` only — plus `AgentRunWorkspace.tsx` added by
hand at `:40`. `REGION_MEMBERSHIP` (`:42-68`) lists 18 marker strings (`'<DeferredMilestoneReview'`,
`'<AgentRepairOfferCard'`, `'<AgentConversationThread'`, `'{pendingProposalReview ? ('`, …) and
`expectOwnedMounts` (`:81-102`) asserts the containing-file list `toEqual` an exact owner array.

**Falsified for this lane's location:** a module at `src/ui/automation/AgentReviewInboxPanel.tsx` or
under `src/ui/hub/` is **not in `productionSources`**, so quoting a marker there — in a comment or in
code — cannot turn that suite red. The hazard is real only for a `.tsx` placed **under
`runWorkspace/`**. §3 places nothing there and §4 forbids it.

> **DEVIATION (implementation, 2026-08-28):** §1D describes the pre-AX2 monolithic `.tsx`-only
> region scanner and says a marker quoted in a `runWorkspace/` comment becomes an owner. The landed
> scanner now lives in `src/test/agentRunRegionMembership.ts:23-80`, walks non-test `.ts` and `.tsx`,
> blanks comment prose before scanning, and is consumed by per-region membership suites. AX18 still
> lands outside that universe, but comment text no longer creates a false production owner.

> **DEVIATION (implementation, 2026-08-28):** §1B described the narrow and wide Hub rails as two
> existing DOM surfaces but did not identify their shape as a responsive contract. The current
> `tests/e2e/responsive-canary.spec.ts` locates the narrow `div[aria-label="Project Hub sections"]`
> and the hidden-below-`sm` desktop `nav` separately. A measured one-rail consolidation therefore
> failed that canary. AX18 retains both surfaces, shares their item renderer, and keeps separate ref
> maps so roving focus targets the visible rail (`src/ui/hub/ProjectHub.tsx:294-315,344-402,584-602`).

> **DEVIATION (implementation verification, 2026-08-28):** The orchestrator amendment correctly
> found that adding a fourth `data-hub-section` value invalidated no set assertion, but the first
> shared rail implementation put `data-hub-nav` on both the simultaneously mounted compact and
> desktop buttons. `npm run test:e2e:agent-run -- --grep "mounted evidence R4"` went red with
> `locator('[data-hub-nav="start"]') resolved to 2 elements`. The landed renderer keeps that existing
> automation hook on the desktop rail only, gives compact buttons explicit accessible names, and
> names their wrapper as navigation; the same targeted browser case then passed 1/1.

---

## 2. Authority

**No ADR. This lane is in charter, and the argument is that it moves authority in no direction at
all.**

The north star §4 assigns `0058-0065` to AX, each to a named authority question — the Assignment,
cost disclosure, per-document review, segment consent, pre-authorized repair, region briefs, goal
composition, trust graduation. **None is a review inbox, and AX18 must not take one.** `0047-0053`
are reserved for Frontier M2-M7, `0054` is released, `0055` is conditionally IMP61D's, `0056`/`0057`
are Accepted. AX18 mints nothing.

The in-charter argument, in four points the report must restate:

1. **It creates no decision and consumes none.** Every row is a *reference* to a decision that
   already exists on a surface that already fences it. The panel renders no Approve, Keep, Undo,
   Resume, or Retry. §6.4 makes that mechanically checkable; §7 M4 makes it red-provable.
2. **It stores nothing new.** The projection is derived per render from producers that already own
   their state (§3.4). The channel holds an in-memory snapshot, never an IndexedDB record — so no new
   durable user text, no new `PRIVATE_DATABASES` entry (`localPrivacy.ts`), no ADR 0002 backup
   surface.
3. **Nothing crosses the wire.** No provider tool declaration (lane rule 8), no field on any `*V1`
   protocol type, no `agentPolicyFeedback.ts` hint id (ADR 0031's closed vocabulary). The row copy is
   a closed local vocabulary in the house style of `automationJobsHealth.ts:17-21` ("Deliberately
   projects only durable state booleans … must never become operator-facing Jobs copy").
4. **Navigation is not authority.** A row calls the same `openAgentWorkspace()`
   (`agentWorkspaceLayout.ts:208`) the Window menu calls at `MenuBar.tsx:2049-2051`, and the same
   Jobs opener the launcher calls at `AutomationWorkspaceHost.tsx:263`. The operator arrives at the
   identical gated surface, having skipped only the hunting.

If any of the four stops being true in implementation — most plausibly because you want the inbox to
*act* on a row — **stop and escalate**. An inbox with a Keep button is a different lane with an ADR.

---

## 3. The decision

Everything here is *suggested* except where it restates §2 or a hard constraint. Deviate with
justification, recorded as a dated blockquote in this file.

### 3.1 A fourth hub section, `'review'`, labelled **Review**

`HubSection` becomes `'projects' | 'recents' | 'start' | 'review'`, and `HUB_SECTION_METAS` gains
`{ section: 'review', label: 'Review' }`. **Order is the decision:** append **last**, after Start.
Putting it first moves the rail entry a returning operator's muscle memory lands on, and reorders
`nextHubSection`'s roving for every existing user, for a section that is empty most of the time.

Two consequences decided explicitly rather than inherited:

- `initialHubSection` (`:40-42`) is **unchanged**; a boot must never land on Review. Landing on a
  work-list before the user asked for one is the notification-centre-as-front-door mistake, and
  `initialHubSection`'s "zero-extra-click open the layered sample document" contract is a shipped
  promise. Pin it: `initialHubSection` never returns `'review'` for any non-negative count.
- `showHubQuickActions` (`:50-52`) returns `true` for `'review'` (it excludes only `'start'`).
  **Leave it true** and pin it: Review is a list section like Recents, and the header's
  New/Open/Import stay the way out. Changing it is a second decision this lane does not need.

The section renders unconditionally in the rail, even when nothing is waiting, with a plain empty
state — a rail entry that appears and disappears is a layout jump on every run.

### 3.2 The projection: one pure module, closed vocabularies

New `src/lib/automation/agent/agentReviewInbox.ts` — pure, React-free, store-free, deterministic
over its arguments, in the house style of `automationJobsHealth.ts`. Suggested shape:

```ts
export type AgentReviewInboxSourceV1 = 'run-decision' | 'run-repair' | 'assignment' | 'job';

/** What happens if this is ignored. Closed vocabulary; never free text, never an error string. */
export type AgentReviewInboxConsequenceV1 =
  | 'blocks-next-run'        // deferred milestone: Prepare refuses (AgentRunWorkspace.tsx:6011)
  | 'edit-stays-applied'     // a declined repair offer leaves the shortfall in the document
  | 'work-stays-parked'      // a parked Assignment starts no further segment on its own
  | 'job-stays-interrupted'; // coordinator.ts:300-302 — never a pump candidate again

export type AgentReviewInboxDestinationV1 =
  | { readonly kind: 'agent-run-decision' }
  | { readonly kind: 'automation-jobs-attention' }
  | { readonly kind: 'assignment'; readonly assignmentId: string };

export interface AgentReviewInboxRowV1 {
  readonly key: string;        // stable, source-prefixed, dedupe key
  readonly source: AgentReviewInboxSourceV1;
  readonly waitingOn: string;  // closed label code, resolved through a copy map
  readonly subject: string;    // document/project display name; LOCAL-ONLY
  readonly since: number;      // epoch ms; the row shows an age, never a timestamp
  readonly consequence: AgentReviewInboxConsequenceV1;
  readonly destination: AgentReviewInboxDestinationV1;
}

export const MAX_AGENT_REVIEW_INBOX_ROWS = 50;
/** `overflow` counts rows beyond the cap; they are counted, never dropped silently. */
export interface AgentReviewInboxProjectionV1 { readonly rows: readonly AgentReviewInboxRowV1[]; readonly overflow: number; }
export function agentReviewInboxProjection(published: readonly AgentReviewInboxRowV1[], now: number): AgentReviewInboxProjectionV1;
```

Rules the pure function enforces, each unit-tested: (1) **oldest first**, tiebroken lexicographically
on `key` so equal `since` is deterministic — the thing waiting longest is the thing most likely
forgotten, and a wobbling list is a bug report waiting to happen; (2) **dedupe by `key`, last publish
wins**, so a producer republishing its whole set cannot double; (3) **cap at
`MAX_AGENT_REVIEW_INBOX_ROWS` and report `overflow`** — silent truncation would let the inbox lie
about exactly the case it exists for; (4) **a future `since` clamps to `now`**, never a negative age;
(5) **the copy map lives beside it**, mirroring `automationJobsHealthBody`
(`automationJobsHealth.ts:41-48`) — one function from the closed `consequence` code to one sentence
of operator prose, so no producer ever hands the panel a sentence.

> **DEVIATION (implementation, 2026-08-28):** §3.2's `job-stays-interrupted` consequence assumed
> every Jobs row in Review represented an interrupted record. The durable `Needs Attention`
> contract also includes unacknowledged paused and failed records, plus cancelled records with
> uncertainty (`src/lib/automation/project/jobs/types.ts:928-942`). AX18 therefore landed the closed
> code `job-stays-in-attention`, whose prose says only that the item remains in Needs Attention until
> reviewed; it does not invent an interrupted lifecycle state.

> **DEVIATION (implementation, 2026-08-28):** §3.2 described every row subject as a document or
> project display name, but `AutomationJobTarget` can be an active document with only a nullable id,
> an attachments target with no single subject, or a project whose `projectName` is optional
> (`src/lib/automation/project/jobs/types.ts:64-68`). The Jobs producer uses the bounded local recipe
> display name as the honest work-subject fallback, and a present project name where available; it
> never invents a document/project name or widens the durable Jobs schema.

### 3.3 What is actually reachable today — the honest table

This is where the brief's premise meets `AgentRunWorkspace.tsx:805` and `:1105`. **Two of the four
sources are React component state and die with the panel.** State that plainly in §9.

| source | durable? | who can publish it | AX18 ships |
| --- | --- | --- | --- |
| Jobs needing attention | **yes** — IndexedDB; predicate `automationJobsViewModel.ts:686` | `AutomationWorkspaceHost.tsx` already computes it (`:147`) | producer **and** consumer |
| Parked Assignments | **yes** — AX6's `gimpshop-agent-assignments` | the panel, on open | consumer (producer if AX6 is on the base) |
| Deferred milestone decisions | **no** — `AgentRunWorkspace.tsx:805-810` `useState` | only the mounted workspace | consumer + **handoff to AX19** |
| Repair offers | **no** — `AgentRunWorkspace.tsx:1105-1106` `useState` | only the mounted workspace | consumer + **handoff to AX19** |

**The consequence, stated so nobody is surprised:** with AX18 alone, an operator who closes the Agent
Run panel with three deferred edits pending sees **nothing** in Review — the queue ceased to exist
when the panel unmounted. AX18 does not fix that. **Persisting the deferred queue is a durable-storage
decision with its own review-authority question** (an "applied but unreviewed" record outlives the
document it was applied to), and it belongs to AX19 or later. AX18 ships the socket and names the plug.

**The handoff to AX19, verbatim for the report:** in `AgentRunWorkspace.tsx`, one effect calling
`publishAgentReviewInboxRows('run-decision', …)` derived from `deferredResults` and one for
`repairOffer` under `'run-repair'`, each publishing `[]` on unmount — ~15 lines in the file AX19 owns,
no new state, one imported function. Put it in the report; **do not write it in the file.**

> **DEVIATION (implementation, 2026-08-28):** The opening premise and §2 point 4 assumed every
> parked Assignment already had a reachable decision-owning surface. On this base `AssignmentsStrip`
> is deliberately shipped unmounted ([AssignmentsStrip at implementation](https://github.com/josenunezwork/Photo-Editor/blob/8256b93edd52b50cf8270948b4f477cfabe265bf/src/ui/hub/AssignmentsStrip.tsx#L46-L49)), while the only
> id-specific bridge, `startAgentAssignmentSegment`, appends a pending segment and updates the record
> before it opens Agent Run (`src/app/agentAssignmentSegmentBridge.ts:66-113`). AX18 is forbidden to
> change Assignment lifecycle, so an `{ kind: 'assignment', assignmentId }` destination retains the
> stable id as correlation but only opens Agent Run and then asks the guarded Hub to close; it does
> not select, draft, start, append a segment, or mutate the Assignment. An id-specific Assignment
> handoff remains follow-up work.

### 3.4 The channel: publish/subscribe, lazy on both ends

New `src/lib/automation/agent/agentReviewInboxChannel.ts`, modelled **exactly** on
`src/app/automationJobCoordinatorStore.ts` (a module-level value, a `Set` of subscribers, a
`useSyncExternalStore` hook, a `publish…` called from a layout effect). Suggested API:

```ts
// publish replaces that source's set entirely
export function publishAgentReviewInboxRows(source: AgentReviewInboxSourceV1, rows: readonly AgentReviewInboxRowV1[]): void;
export function useAgentReviewInboxRows(): readonly AgentReviewInboxRowV1[];
export function readAgentReviewInboxRows(): readonly AgentReviewInboxRowV1[];
```

Keyed by `source` so a producer owns its slice and can never clear a sibling's. Two properties this
shape buys, both to be written into the module header: **(a) the snapshot is a lower bound of what is
known, never a completeness claim** — a producer that has not mounted has published nothing, and
absence of a producer is not evidence of absence of work (this is why §3.5 refuses an eager badge);
**(b) `getSnapshot` must return a referentially stable array** when nothing changed, or
`useSyncExternalStore` loops. Cache the merged array; rebuild only on publish. Budget a test for it.

**Producers:** **Jobs** — `AutomationWorkspaceHost.tsx` already holds `jobs` and computes
`launcherSummary` (`:147`); add a layout effect publishing one row per job in the `'attention'`
section, **consuming** `automationJobRequiresReview` / the existing section split rather than
re-deriving it, with `since` = the record's newest timestamp and
`consequence: 'job-stays-interrupted'`, publishing `[]` on unmount. The host is `lazy()`-chunked
(`AppShell.tsx:66-68`) — no eager bytes. **Assignments** — the panel reads AX6's store on open and
publishes `'assignment'` rows for `lifecycle === 'parked'`; if AX6 is absent on your base, register
the source and publish nothing. **Run decision / run repair** — the AX19 handoff (§3.3).

> **DEVIATION (implementation, 2026-08-28):** §3.4's suggested channel exported a React hook even
> though `src/lib/automation` is UI-neutral under `AGENTS.md`. The landed channel exports stable
> subscribe/read primitives and contains no React import
> (`src/lib/automation/agent/agentReviewInboxChannel.ts:23-31,43-46`); the lazy panel owns the
> `useSyncExternalStore` adapter (`src/ui/automation/AgentReviewInboxPanel.tsx:82-86`). The
> authority scanner pins that boundary.

> **DEVIATION (implementation, 2026-08-28):** §3.3/§3.4 assigned the Jobs producer to
> `AutomationWorkspaceHost.tsx`, but the binding amendment permits omitting that producer to avoid
> a statically shared channel. AX18 leaves the Host byte-identical. The Hub reaches the panel through
> `lazy(() => import(...))`; only after that boundary resolves does the panel start its sequential
> dynamic imports of the canonical Jobs predicate and store, subscribe to Jobs, and read parked
> Assignments (`src/ui/hub/ProjectHub.tsx:40-42,608-617`;
> `src/ui/automation/AgentReviewInboxPanel.tsx:88-132`). The closed source vocabulary includes run
> decisions and repair offers, but AX18 feeds neither; both remain explicit AX19 handoffs.

### 3.5 The byte plan — the lane's biggest risk, answered smaller than asked

The brief offers three ingredients: a lazy section, an eager count-only badge, and the panel on
demand. **Two are taken; the eager badge is deliberately declined.**

**Eager (target: under 400 bytes gzip):** one `HubSectionMeta` element and one union member in
`hubModel.ts`; union members only in `libraryStore.ts`/`projectHub.ts` (**zero runtime bytes** —
types erase); and in `ProjectHub.tsx` one `lazy()` binding, one `<Suspense fallback={null}>`, one
branch in the `:662-682` ladder, one `data-hub-section="review"` wrapper.

**On demand: everything else.** `src/ui/automation/AgentReviewInboxPanel.tsx` is pulled by
`lazy(async () => ({ default: (await import('@/ui/automation/AgentReviewInboxPanel')).AgentReviewInboxPanel }))`,
matching `AgentRunDecisionRegion.tsx:66-68`. The existing prefix pin at `vite.config.ts:294` lands it
in `agent-lazy/`, charged to the **300 kB Agent fence with 19.6 kB of headroom**, not to the 0.34 kB
precache. **No `vite.config.ts` edit, no new `*-lazy/` root, no `MANUAL_CHUNK_SOURCE_PINS` entry.**

> **DEVIATION (implementation, 2026-08-28):** §3.5 suggested a named-export adapter around the
> dynamic import. The landed panel has a default export, so the Hub uses the smaller direct form
> `lazy(() => import('@/ui/automation/AgentReviewInboxPanel'))`
> (`src/ui/hub/ProjectHub.tsx:40-42`). This is still a real `import()` boundary and adds no eager
> adapter or chunk pin.

> **DEVIATION (implementation, 2026-08-28):** §1C, §3.5, and §6.9 still describe a 300 kB
> Agent on-demand fence with 19.6 kB headroom and older boot/precache headroom. The fence was
> deliberately repriced to 355 kB (`scripts/check-bundle-budget.ts:188-237`); the orchestrator's
> current baseline is entry 298.10 kB, boot 521.13 kB, install-precached 1117.77 kB, Agent on-demand
> 300.43/355 kB, and non-Agent on-demand 214.69 kB. AX18 changes no budget or pin and still must
> measure a same-HEAD 0.00 kB boot delta and 0.00 kB install-precache delta.

> **DEVIATION (implementation measurement, 2026-08-28):** The amendment forecast a literal
> 0.00 kB aggregate movement on boot and install-precache. The pre-commit implementation pair
> displayed exactly that: 521.13 → 521.13 kB boot and 1117.77 → 1117.77 kB
> install-precache. Exact signed movement is -6 bytes and -5 bytes respectively, both within the
> amendment's ±20-byte hash-noise band; both builds emitted 62 `assets/*.js` chunks. Entry is
> 298.10 → 298.09 kB (-11 bytes), Agent on-demand is 300.43 → 302.41 kB (+1,984 bytes), and
> non-Agent on-demand is 214.69 → 214.71 kB (+17 bytes). The panel remains behind
> `ProjectHub.tsx:40-42`'s dynamic `import()`, no `agent-lazy/` URL is precached, the static-import
> shape guard is clean, and no pin, budget, script, or build configuration changed.

> **DEVIATION (closing verification, 2026-08-28):** The first clean-HEAD rebuild after committing
> the deviation ledger invalidated the preceding pre-commit measurement: install-precache displayed
> 1117.89 kB (1,117,894 bytes), +124 bytes against the supplied baseline, although boot remained
> 521.13 kB and the 65-URL manifest/preload shape was unchanged. This repository embeds the Git SHA
> in the production bundle, so the documentation commit changed content hashes and distributed gzip
> output across 41 precached chunks. AX18 does not accept that build as its closing measurement.
> A final-commit rebuild is therefore mandatory; its same-HEAD gate line in the handoff report, not
> this rejected sample, governs acceptance. AX18 changes no pin, budget, script, or build
> configuration.

> **DEVIATION (closing measurement protocol, 2026-08-28):** The exact final-commit byte totals
> cannot be written back into this tracked spec without changing the Git SHA that the build embeds
> and thereby invalidating those totals. The closing evidence is therefore the verbatim gate line
> and exact signed comparison from a clean build of the final commit in the handoff report. This
> preserves a single same-HEAD measurement rather than presenting a prior commit's numbers as final.

> **DEVIATION (implementation measurement, 2026-08-28):** The amendment's approximately 1.2 kB
> Agent forecast was falsified by the pre-commit build: the measured Agent-family delta was +1.984 kB
> (300.428 → 302.412 kB), still entirely on demand and 52.588 kB below the unchanged 355 kB fence.
> To preserve the binding zero-delta eager boundary, the final panel does not carry the provisional
> source-unavailable warning, minute timer, same-source owner-token cleanup, or Attention-heading
> focus poll. A failed durable-source read is therefore indistinguishable from a hedged empty result;
> ages refresh only when the panel renders; overlapping panels publishing the same source are not an
> ownership-safe case; and Jobs activation opens the existing reviewed surface without guaranteeing
> that its Attention heading receives focus. These are explicit limitations, not silently claimed
> behavior.

> *Escape hatch, only against a number:* if the closing measurement shows the panel dragging bytes it
> does not need, AX3 reserved `agent-review-lazy/`. Using it means moving the module out of
> `src/ui/automation/Agent…` (`manualChunkForPinnedSource` returns the **first** match) and adding
> one exact pin to an **AX3-owned file**. Record it as a deviation and flag it in the report.

**Why no eager count badge — two independent reasons, either sufficient.** *Bytes:* boot headroom is
0.92 kB, and a badge needs a subscription hook, a formatter and a styled span on the eager path —
plausibly 300-700 bytes before the section's own cost, in the lane AX3's contract names as the
archetypal precache-charged hub surface ("The default answer is *do not add a module there*",
`ax3-bundle-runway.md` §3.5 rule 3). *Honesty:* per §3.4 the snapshot is a lower bound, so at first
paint — before any producer mounts — an eager badge reads `0` for a user with four interrupted jobs.
A badge that is wrong exactly when it is most looked at is worse than no badge. **Therefore: no eager
count and no "0" anywhere.** The rail entry is a plain label; the opened panel is the authority.

**Measure, twice, per AX3 §3.5 rule 1** — `npm run build` then
`npx vite-node scripts/check-bundle-budget.ts` (no npm alias exists), before the first edit and after
the last. Quote both gate lines verbatim and report all five deltas. **The boot delta is the number
this lane lives or dies by.** If boot exceeds 522 kB: (i) shrink the eager surface — inline the
branch, drop the `Suspense` fallback node; (ii) if it still does not fit, **ship the panel behind an
existing entry point instead of a section** (the Window menu, or a Recents-section item) and report
the section as blocked on measurement. **Do not raise the fence and do not land a red gate.**

### 3.6 The panel: rows, ages, and the empty state

`AgentReviewInboxPanel.tsx` renders `agentReviewInboxProjection(...)` as an ordered list. Each row
carries the four things the brief names — what is waiting, on which document or project, how old,
what happens if ignored — plus one activation control whose accessible name states the *destination*
("Open in Agent Run", "Open in Jobs"), never a verb implying a decision.

- **Age, not a timestamp.** Reuse `runWorkspace/runDurationFormat.ts` if its output suits an elapsed
  age; otherwise write a five-line local formatter. Do **not** import `automationJobsViewModel.ts` —
  it is not pinned to `agent-run` and would drag an unrelated graph into the chunk.
- **The empty state says what it knows.** Suggested: "Nothing is waiting on you here. Decisions
  inside an open Agent Run appear while that run's panel is open." True given §3.3, and it promises
  no completeness.

> **DEVIATION (implementation, 2026-08-28):** §3.6's suggested empty heading can render before the
> asynchronous Assignment read settles, so "Nothing is waiting" can flash as a false completeness
> claim. The landed heading is "No waiting items are currently available here," followed by the
> explicit AX19 limitation. It describes the channel's current lower-bound snapshot without
> claiming that no durable or panel-local work exists.

> **DEVIATION (closing review, 2026-08-28):** §3.6 and the preceding implementation deviation said
> decisions inside an open Agent Run appear while that panel is open. The landed production graph
> falsifies that promise: AX18 defines the `'run-decision'` and `'run-repair'` source vocabulary,
> but no production publisher feeds either source before the AX19 handoff. The final empty-state
> body therefore says, “Deferred Agent Run decisions and repair offers are not included yet.” It
> does not promise visibility that the current runtime cannot provide.

- **Reuse by navigating, not by rendering.** The panel imports **no** review component — not
  `AgentDiffViewer`, not `DeferredMilestoneReview`, not `AgentRepairOfferCard`. A second render site
  is a second place consent-adjacent UI can drift. `import type` for `AgentRepairOfferV1` from
  `AgentRunWorkspace.tsx` is allowed (types erase); a value import is not.

**Deep-links** go through one pure module, `src/ui/automation/agentReviewInboxNavigation.ts`,
mirroring `automationWorkspaceNavigation.ts:1-16` ("Keeping this orchestration pure makes the
Jobs-to-project recovery path regression-testable without loading jobs"):

```ts
export function openAgentReviewInboxDestination(
  destination: AgentReviewInboxDestinationV1,
  openWorkspace: () => void,       // agentWorkspaceLayout.ts:208
  openJobsAttention: () => void,   // published opener, §3.4
  leaveHub: () => void,            // useEditorStore.setHubOpen(false)
): void;
```

> **DEVIATION (implementation, 2026-08-28):** §3.6 left `openJobsAttention` as a published-opener
> placeholder. The existing reviewed-surface `gimpshop:open-automation-jobs` handler is not that
> opener: it sets `focusJobsAttention` to `false`
> (`src/app/AutomationWorkspaceHost.tsx:198-215`), while the launcher path owns the shipped
> Attention-focus behavior. The Host is outside the amendment's chosen producer branch, so the lazy
> panel only dispatches that already-shipped reviewed-surface event
> (`src/ui/automation/AgentReviewInboxPanel.tsx:69-75`). It opens Jobs, but does not guarantee an
> Attention-section focus target. The navigation test pins event dispatch and destination-before-
> Hub-close ordering; no new event vocabulary, job state, polling loop, or authority is added.

**Order matters: open the destination first, then leave the hub** — the mirror of
`openJobProjectDestination`'s discipline, and the only order safe against
`document === null ⇒ hubOpen === true` (`editorStore.ts:591-597`). If `leaveHub` is a guarded no-op,
the operator stays on the hub with the destination armed rather than landing nowhere. **Pin the
ordering with a unit test** (§6.6); a later refactor reverses it without noticing.

### 3.7 Deliberately NOT done

- **No persistence of the deferred queue or the repair offer.** §3.3. That is durable-storage work
  with its own review-authority question, and it is not this lane's to decide.
- **No eager count badge, no unread state, no dismissal.** §3.5. "Dismiss" would be the inbox's first
  piece of authority.
- **No notification, toast, sound, or `document.title` mutation.** Nothing in AX18 interrupts.
- **No `beforeunload` warning.** That is AX9's close guard (north star §5, Round 2), and duplicating
  it here would produce two prompts.
- **No absorption of AX6's `AssignmentsStrip.tsx`.** §5.9.
- **No Assignment lifecycle change.** The inbox reads `parked`; it never sets it.

---

## 4. Scope — file ownership

An implementer lane may create or edit **only** these:

- `src/lib/automation/agent/agentReviewInbox.ts` *(new)*
- `src/lib/automation/agent/agentReviewInbox.test.ts` *(new)*
- `src/lib/automation/agent/agentReviewInboxChannel.ts` *(new)*
- `src/lib/automation/agent/agentReviewInboxChannel.test.ts` *(new)*
- `src/ui/automation/AgentReviewInboxPanel.tsx` *(new)*
- `src/ui/automation/AgentReviewInboxPanel.test.tsx` *(new)*
- `src/ui/automation/AgentReviewInboxPanel.authority.test.ts` *(new; the source-text scanner, §6.4)*
- `src/ui/automation/agentReviewInboxNavigation.ts` *(new)*
- `src/ui/automation/agentReviewInboxNavigation.test.ts` *(new)*
- `src/ui/hub/hubModel.ts`
- `src/ui/hub/hubModel.test.ts`
- `src/ui/hub/ProjectHub.tsx`
- `src/lib/projectHub.ts` *(the `section` union only)*
- `src/state/libraryStore.ts` *(the two `hubSection` unions only — `:123` and `:264`)*
- `src/app/AutomationWorkspaceHost.tsx` *(the Jobs producer effect only, §3.4)*
- `CHANGELOG.md` *(`[Unreleased]`; a new hub section is observable)*
- `.codex/ax18-review-inbox.md` *(deviation blockquotes only)*

Everything else is out of bounds — **explicitly including** `src/ui/automation/AgentRunWorkspace.tsx`,
`src/ui/automation/AgentRunWorkspace.regions.test.ts`, every file under
`src/ui/automation/runWorkspace/`, `src/ui/automation/AgentDiffViewer.tsx`,
`src/ui/automation/automationJobsViewModel.ts`, `src/ui/automation/AutomationJobsDialog.tsx`,
`src/lib/automation/project/jobs/**`, `src/lib/automation/agent/agentAssignmentStore.ts` (AX6's),
`src/ui/hub/ProjectsSection.tsx`, `src/ui/hub/RecentsSection.tsx`, `src/ui/hub/StartSection.tsx`,
`src/ui/canvas/CanvasView.tsx`, `src/ui/layout/AppShell.tsx`, `src/ui/layout/MenuBar.tsx`,
`vite.config.ts`, `scripts/**`, `tests/e2e/**`, `docs/adr/**`, `AGENTS.md`, and `PLAN.md`. If you
believe one must change, **stop and say so in the report** rather than editing it.

**Note two additions to the north star §5 sketch, and say you took them in the report:**
`src/state/libraryStore.ts` and `src/lib/projectHub.ts` are unavoidable — the section vocabulary is
spelled four times (§1B) and three of the spellings are outside `src/ui/hub/`. Keep both edits to the
literal unions; touch nothing else in either file.

## 5. Out of scope — with reasons

1. **`AgentRunWorkspace.tsx` and the three region files.** AX19 is Round 4's workspace lane; the file
   is 8,060 lines with no seam, and `REGION_MEMBERSHIP` makes two lanes' region mounts collide in one
   test (north star §3.3). §3.3 specifies the handoff instead.
2. **Persisting deferred milestone decisions or repair offers.** §3.3. A durable "applied but
   unreviewed" edit outliving its document is a review-authority question, not a projection.
3. **Any new provider tool declaration or wire field.** Lane rule 8. Headroom is 2 and Frontier M6
   owns the raise.
4. **A new `*-lazy/` root or any `vite.config.ts` edit.** AX3 owns the build-config registries, and
   the existing prefix pin at `:294` already routes this lane's panel (§3.5). A lane needing a new
   root escalates — that is the point of a closed registry.
5. **A new e2e spec, and any edit to `tests/e2e/**`.** Ten hub specs and the agent-run spec are
   shared surfaces; a Playwright spec pinned to a hub section that §3.5 might legitimately have to
   withhold on measurement is worse than none. Do the **live in-browser exercise** the north star §7
   requires, report exactly what you observed, and propose the spec as follow-up.

> **DEVIATION (implementation environment, 2026-08-28):** §5.5 and §9 require a live in-browser
> exercise, but the prescribed Browser runtime reported no available browser after bootstrap and
> its one permitted discovery check. AX18 therefore makes no visual/runtime claim from that exercise;
> it relies on focused jsdom interaction tests plus the required non-live Playwright gate and reports
> the unavailable manual observation explicitly rather than substituting another UI controller.

6. **`AutomationJobsDialog.tsx` and the Jobs section model.** The `'attention'` section
   (`automationJobsViewModel.ts:33`, `:903`) and `automationJobRequiresReview` (`:686`) are consumed
   as they are. Changing the predicate would change the launcher badge too.
7. **The floating launcher's position, badge, or copy** (`AutomationWorkspaceHost.tsx:15-81`,
   `:261-264`). The inbox is an addition, not a replacement; removing the launcher is a separate
   product decision with its own e2e blast radius (`automation-jobs.home-library.spec.ts`).
8. **`initialHubSection` behaviour.** §3.1. Landing a boot on Review is a product change nobody
   asked for.
9. **Absorbing or removing AX6's `AssignmentsStrip.tsx`.** It is a *Continue*-flavoured strip on an
   existing section; the inbox lists only `parked` work. Merging them means editing an AX6 file to
   delete a surface the owner has not asked to remove. Note the overlap in the report and let the
   orchestrator decide.
10. **Sorting, filtering, grouping, or search over the inbox.** A capped, oldest-first list is the
    honest v1. Every control added before anyone has looked at a full one is a guess.
11. **Anything under `src/ui/automation/runWorkspace/`.** §1D: that directory is the region scanner's
    universe, and AX11 and AX12 both own files inside it in earlier rounds.

## 6. Acceptance criteria

Each is independently checkable, and each names how.

1. `HubSection` has exactly four members and `HUB_SECTION_METAS` four entries ending with
   `{ section: 'review', label: 'Review' }`. *Check:* `npx vitest run src/ui/hub/hubModel.test.ts` —
   the `:27`/`:31` pins are updated to four-element arrays and a new case asserts
   `nextHubSection('start', 'ArrowDown') === 'review'` and
   `nextHubSection('review', 'ArrowDown') === 'projects'`.
2. `initialHubSection` never returns `'review'` and `showHubQuickActions('review')` is `true`.
   *Check:* two new assertions in `hubModel.test.ts`.
3. All four spellings agree. *Check:* `npm run typecheck` zero-error with
   `openProjectHub({ section: 'review' })` type-checking, and
   `grep -n "'projects' | 'recents' | 'start'" src/state/libraryStore.ts src/lib/projectHub.ts`
   returns **nothing**.
4. **The panel grants no authority.** A source-text scanner
   (`AgentReviewInboxPanel.authority.test.ts`, house style of `AgentRunWorkspace.regions.test.ts:20-40`)
   asserts `AgentReviewInboxPanel.tsx` contains none of `AgentDiffViewer`, `DeferredMilestoneReview`,
   `AgentRepairOfferCard`, `AgentConversationThread`, `onApprove`, `onKeep`, `onUndo`, `Approve`,
   `Keep Edit`, `Undo Edit`, `Resume`, `Retry`; has no import specifier beginning `./runWorkspace/`
   or `@/ui/automation/runWorkspace/`; and has no **value** import from `AgentRunWorkspace`.
   *Check:* the file exists, is named in the report, and §7 M4 turns it red.
5. Every row carries the four facts and a destination. *Check:*
   `npx vitest run src/lib/automation/agent/agentReviewInbox.test.ts` — oldest-first, deduped by
   `key`, capped at 50 with a non-zero `overflow`, future `since` clamped, and each of the four
   `consequence` codes mapping to distinct prose.
6. Deep-link ordering is pinned. *Check:* `agentReviewInboxNavigation.test.ts` records call order and
   asserts `['openWorkspace', 'leaveHub']`, and that `'automation-jobs-attention'` calls
   `openJobsAttention` and never `openWorkspace`.
7. The channel is source-keyed, referentially stable, and clears on unmount. *Check:*
   `agentReviewInboxChannel.test.ts` — publishing `'job'` twice does not double; it does not clear
   `'assignment'`; two `readAgentReviewInboxRows()` calls with no publish between return the **same
   array reference**.
8. **Boot did not grow past 522 kB.** *Check:* the report quotes both gate lines verbatim with a
   five-axis delta table and the boot delta in bytes; `git diff vite.config.ts` and `git diff scripts/`
   are both **empty**.
9. The panel is on-demand and lands in `agent-lazy/`. *Check:* after `npm run build`,
   `grep -rl "AgentReviewInbox" dist/agent-lazy/` finds it, the same grep over `dist/assets/` finds
   nothing, and `dist/precache-manifest.json` contains no `agent-lazy/` path.

> **DEVIATION (implementation verification, 2026-08-28):** §6.9's unrestricted `grep -rl` over
> `dist/assets/` also searches source maps, so it finds the entry `.js.map` that names the dynamic
> import's source module. Restricting the executable check to `*.js` finds the inbox only in
> `dist/agent-lazy/agent-run-*.js` and nothing in `dist/assets/*.js`; the debug source map is not a
> static executable import, and `dist/precache-manifest.json` contains no `agent-lazy/` URL.
10. Nothing crosses the wire. *Check:* `git diff --stat` touches none of `agentProviderTurn.ts`,
    `agentToolNames.ts`, `agentToolSurface.ts`, `agentRunProtocol.ts`, `agentPolicyFeedback.ts`.
11. The full battery is green and the ceilings held: `npm run lint` (0 errors, **≤ 33** warnings) ·
    `typecheck` · `build` · `npx vitest run --no-file-parallelism` (baseline 871 files / ~11,158
    tests / 1 skip — report actual counts) · `npx vite-node scripts/check-bundle-budget.ts` ·
    `docs:check` · `automation:check` · `automation:artifacts:check` · `agent:parity:check` ·
    `ui:contract:check` · `test:e2e:agent-run`. **Never run `test:e2e:agent-run:live`** (billed).
    `ui:contract:check` bans `rounded-md`, three-dot ellipses in labels, and **opacity modifiers on
    semantic tokens** — the new panel's classNames must obey.

> **DEVIATION (implementation, 2026-08-28):** §6.11's 871-file / approximately 11,158-test
> Vitest baseline is stale. The orchestrator supplied the current comparison baseline as 931 files /
> 12,031 tests; AX18 reports the actual serial-run file, test, and skip counts rather than treating
> either historical count as a pass condition.

12. Every §7 mutation was performed, produced the named red, and was restored byte-identically with a
    recorded `sha256`. *Check:* the report quotes the failing assertion text for each.

## 7. Verification

**The mutation script. A new assertion that has never been red is not trusted here.** For each: make
the exact edit, run the named command, confirm the named red, then **restore byte-identically** and
record the file's `sha256`.

- **M1 — the section registry drops its new member.** Delete `{ section: 'review', label: 'Review' }`
  from `HUB_SECTION_METAS` (`hubModel.ts:27-31`), leaving the `HubSection` union intact.
  **Expected red:** both updated `toEqual` pins (`hubModel.test.ts:27`, `:31`) and criterion 1's
  roving case. If the roving case survives, say so — `nextHubSection`'s wrap is then untested.
- **M2 — the projection stops sorting oldest-first.** Reverse the comparator. **Expected red:** the
  ordering case in `agentReviewInbox.test.ts`. Then, **separately, delete the `key` tiebreak** and
  confirm the equal-`since` determinism case goes red: one comparator carries two guarantees, and one
  edit proves only one of them.
- **M3 — the cap silently truncates.** Return `overflow: 0` while still slicing. **Expected red:** the
  overflow case — the proof that the inbox cannot lie about its own completeness.
- **M4 — the panel grows a decision control.** Add a literal `onApprove` prop and an `Approve` label
  to one row. **Expected red:** `AgentReviewInboxPanel.authority.test.ts` on both banned tokens.
  **This is the load-bearing mutation for §2**; if it does not go red, the no-authority claim is prose
  rather than proof and the report must say so. Then the second half: add
  `import { AgentDiffViewer } from './AgentDiffViewer';` and confirm the import-boundary assertion
  goes red independently.
- **M5 — the deep-link leaves the hub first.** Swap the two calls so `leaveHub()` precedes
  `openWorkspace()`. **Expected red:** the call-order assertion in
  `agentReviewInboxNavigation.test.ts` — what protects `document === null ⇒ hubOpen === true`
  (`editorStore.ts:591-597`) from a future refactor.
- **M6 — the channel loses source isolation.** Make `publishAgentReviewInboxRows` replace the whole
  snapshot rather than that source's slice. **Expected red:** the "publishing `'job'` does not clear
  `'assignment'`" case. Separately, make `readAgentReviewInboxRows` rebuild its array every call and
  confirm the referential-stability case goes red — a `useSyncExternalStore` loop surfaces no other
  way.
- **M7 — the panel becomes eager.** In `ProjectHub.tsx` replace the `lazy()` binding with a static
  `import { AgentReviewInboxPanel } from '@/ui/automation/AgentReviewInboxPanel';`. **Expected red:**
  rebuild and re-run the gate — the panel's bytes move onto the eager boot path against **0.92 kB**,
  and/or `evaluatePrecacheStaticImportBoundary` (`check-bundle-budget.ts:842-876`) reports a precached
  chunk statically importing an on-demand root. **Report the measured boot number either way, even if
  no fence trips** — it is this lane's most valuable single data point, telling you exactly how much
  room the design bought.

**Beware the equivalent mutant.** M1 and M4 sit over layered guards (an exact-list pin *and* a
behavioural test; a token scan *and* an import scan). If one edit leaves the suite green, do **not**
conclude the guard is unnecessary — neutralise the other and report which one carried the proof.

**What this proof does NOT establish — state each as a non-claim, in your own words:** it does not
prove the inbox is **complete** (by §3.3 it structurally cannot be — two of four sources are React
component state, the snapshot is a lower bound, and an empty Review section is not evidence that
nothing is waiting); it does not prove any **deferred milestone decision ever appears**, since
`'run-decision'` and `'run-repair'` stay registered-and-unfed until AX19 lands the publish effect; it
does not prove the **operator finds** the section (no telemetry, no usability test, none in scope —
the live exercise proves only that it renders and navigates); a green `npx vitest run` says nothing
about the Playwright `shipped`, `live`, `agentic`, or hub configs, and `test:e2e:agent-run:live` must
not be run at all; the bundle numbers are **one machine's measurement of one build** and predict
nothing about the next lane's cost on the same fence; and M4 proves only that the panel does not
*contain* a decision control today — whether navigating to a destination can reach an unconsented
surface is a property of the destinations, unchanged by this lane.

## 8. Risks / known failure modes

1. **Boot overflow — the headline risk.** 0.92 kB is not much for a section, a lazy binding, a
   Suspense node and four union edits. Measure *first* (§3.5), and take the two-step fallback rather
   than a fence. A partial landing with an honest measurement is a good outcome here.
2. **The eager badge creeps back in.** It is the obvious "one more thing" and it is what the brief
   suggested. Building it costs both the byte budget and the honesty property, and owes a deviation
   blockquote plus a measured argument.
3. **`useSyncExternalStore` snapshot instability.** A fresh merged array from `getSnapshot` throws
   "The result of getSnapshot should be cached" and can loop. M6's second half exists for this; do
   not skip it because the app "looked fine".
4. **The panel drags the world into `agent-lazy/`.** Importing `automationJobsViewModel.ts` for a
   formatter, or value-importing `AgentRunWorkspace.tsx` for `AgentRepairOfferV1`, pulls graphs it
   does not need. `import type` erases; a value import does not. Measure the Agent axis too.
5. **Placing a `.tsx` under `runWorkspace/`.** §1D — a file there that merely quotes
   `<DeferredMilestoneReview` in a comment turns `AgentRunWorkspace.regions.test.ts` red with a
   message that will not point at you. Stay out of the directory.
6. **The hub-close guard bites.** `setHubOpen(false)` is a no-op with no document
   (`libraryStore.test.ts:797-807`); the wrong deep-link order produces "the click does nothing",
   intermittently, depending on whether a document is open. M5 is the guard.
7. **AX6 is not on your base.** Register the Assignment source and publish nothing; **do not** build a
   substitute store — that is AX6's ADR 0058 object, and duplicating it is worse than an unfed source.
8. **The Jobs producer re-derives the attention set.** A second predicate that drifts from the
   launcher's badge is a bug report reading "the badge says 3, the inbox says 2". Consume
   `automationJobRequiresReview` and the `'attention'` section; do not re-derive.
9. **§1B was measured on `102fb644`, and AX16 touches the hub before you.** Re-run
   `grep -rn "data-hub-section" tests` on your rebased base and record the count you actually see. A
   new set-assertion is a finding, not an obstacle to route around.
10. **`ui:contract:check` on new copy.** It bans opacity modifiers on semantic tokens outright —
    `border-accent/40` emits *no CSS* and falls back to Preflight grey, the exact bug
    `DeferredMilestoneReview.tsx:19-24` documents having shipped. Copy that file's accent-border
    treatment, not your memory of it.

## 9. Report

Return, in this order: **(1)** the two gate outputs quoted verbatim with a five-axis before→after
delta table and the **boot delta in bytes** on its own line against 0.92 kB — and, if the section did
not fit, what you shipped instead; **(2)** the diff summary per file, with the two `hubModel.test.ts`
updates stated as registry updates, not test changes; **(3)** the §3.3 table as it actually landed —
which sources have producers on your base, which are registered-and-unfed, and the copy-pasteable
**AX19 handoff paragraph**; **(4)** the seven mutation results with the quoted failing assertion text
each, or an explicit statement where one did not go red and what that implies — **do not paper over a
survivor**, and give M4 (the no-authority proof) and M7 (the byte proof) their own paragraphs;
**(5)** the live in-browser exercise: what you clicked, what Review showed with real interrupted Jobs
present, what the empty state read, and what a row activation did both with and without a document
open; **(6)** the full battery with actual lint-warning and Vitest file/test/skip counts, an explicit
statement about `npm run test:e2e:agent-run` (run, or reasoned as unaffected — never silently
skipped), and that `test:e2e:agent-run:live` was not run; **(7)** the exact `PLAN.md` paragraph in the
`## Agent-experience AX18 — <title> (2026-08-27) ✅` form, with the five measured numbers;
**(8)** every deviation blockquote you recorded, restated; **(9)** every §7 non-claim in your own
words, especially that the inbox is structurally incomplete until the deferred queue becomes durable
and that an empty Review section is not evidence nothing is waiting; **(10)** findings handed off but
not fixed — the AX6 `AssignmentsStrip.tsx` overlap (§5.9), the §1B correction to AX6 §5.5's
`data-hub-section` cost claim, whether the floating Jobs launcher should survive the inbox (§5.7),
and anything else you saw and deliberately left.

---

> **ORCHESTRATOR AMENDMENT (2026-08-27) — binding: the channel must not be statically shared.**
>
> A forecast pass measured this lane at ~1.2 kB Agent (affordable) but **+0.37 kB install-precache and
> +0.20 kB boot** — against **0.18 kB and 0.85 kB**. The cause is a design hole, not size:
> `agentReviewInboxChannel.ts` is co-imported by the **precached** producer host and the **lazy** panel,
> so Rollup shares it into a precached chunk, and the obvious fix — pinning it — trips
> `evaluatePrecacheStaticImportBoundary`.
>
> **The required different answer: reach the channel through a dynamic `import()` from the precached
> side, or do not produce from that host at all.** Your precache and boot deltas must both be
> **0.00 kB**. Measure as a same-HEAD pair and quote both gate lines; if either moves beyond hash
> noise (~0.02 kB), stop and escalate before landing.
>
> **Do not solve it with a new pinned root.** AX19 measured a new pinned chunk at ~**+0.11 kB of
> install-precache** in preload-edge strings alone, and a value-importing pinned chunk hoisting
> `agentLocalPlanner` into a shared precached chunk took the gate **RED at 1146.68 kB**.
>
> **Two corrections to your own §1 findings, both in your favour.** A sibling verified that
> `data-hub-section` appears in 10 e2e files as **positive locators only** — none asserts the set — so
> a fourth hub section breaks **zero** e2e assertions; only the two `hubModel.test.ts` cases go red.
> And `vite.config.ts:294`'s existing `src/ui/automation/Agent` prefix already routes an
> `Agent*`-named panel to `agent-lazy/`, so you need **no build-config edit at all** — AX3's reserved
> `agent-review-lazy/` root (whose dispatch arm the orchestrator has now landed) is a measured escape
> hatch, not your default.
>
> **Finally, honour what AX9 and AX11 found:** two of the four sources you aggregate — deferred
> decisions and repair offers — live in React `useState` with no checkpoint field, so **they die with
> the panel**. Do not pretend they are readable across a reload; make them handoffs and say so.
