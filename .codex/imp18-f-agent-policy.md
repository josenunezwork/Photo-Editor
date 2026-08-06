# IMP18 Lane F — tighten-only persistent agent policy

## Read first

1. `AGENTS.md` — §Automation boundaries (:108–139), §Copy conventions (:187–202), §Guardrails.
2. `PLAN.md` IMP18 section. **Re-verified: it does not exist yet.** `PLAN.md` is 6,130 lines and its
   last round heading is `## IMP17 …` (:5989); IMP18 appears only as backlog prose (:6006, :6081).
   Until the orchestrator appends the section, `.codex/imp18-common.md` **is** the round record.
3. `.codex/imp18-common.md` — the round contract. Binding. This spec must not contradict it; where
   you think it does, the common contract wins and you report the conflict.
4. `docs/adr/0008-graduated-agent-authority.md` and `docs/adr/0010-session-operation-allowlists.md` —
   you are writing their companion. Follow 0010's heading structure exactly.

**Merge order.** Track T3, first half. The train is `A → B → E → D → T3(F+C) → G`, so branch from the
round-open commit and expect to rebase onto post-D `main` at merge. You do **not** consume Lane A's
`agentCommandParityDecisions.ts` (this lane makes no command agent-reachable). **Lane C branches from
your tip** — land the policy-evaluation seam in an early, self-contained commit and keep the
`AgentRunWorkspace.tsx` diff hunks tight so C rebases cleanly.

## Why this lane exists

Every relaxation in the harness is session-scoped and ephemeral by design, and that is correct. But
there is no counterpart in the other direction: a person who wants *this browser* to always stop
before a canvas resize, or to never let an agent touch text creation at all, has nowhere to say so.
Re-verified evidence, 2026-08-05:

- `src/lib/automation/agent/agentOperationAllowlist.ts:21–43` — `AGENT_OPERATION_CLASS_IDS_V1`, a
  frozen literal of **21 class ids**, counted. This is the whole vocabulary a policy can speak about.
- `agentOperationAllowlist.ts:60–63` — `ADR_0010_NON_DESTRUCTIVE_CLASSES` is **exactly two** entries
  (`non-destructive-effects`, `layer-properties`). So today the harness has a knob for 2 of 21
  classes, it only ever loosens, and it dies on reload.
- `agentOperationAllowlist.ts:110–121` — `AgentOperationAllowlistStateV1` carries the structural
  markers `durability: 'in-memory-session-only'` (:118) and `authorityGranted: false` (:120).
- `agentOperationAllowlist.test.ts:188–228` — the persistence-prohibition test. It stubs
  `localStorage` and `indexedDB` with recording proxies and asserts `expect(touches).toEqual([])`
  at :223 across a full grant→revoke→expire cycle. *(Brief said ~188–224; the `describe` closes at
  :228. Only the closing brace drifted.)* **This test is untouchable.**
- `agentOperationAllowlist.test.ts:31–36` — pins `AGENT_OPERATION_CLASS_IDS_V1` sorted-equal to the
  capability catalog ids. The 21-id vocabulary is contractually stable.
- **The review-admission seam is not where the brief guessed.** `agentExecutionPolicy.ts` is the
  *execution* fence: `classifyAgentExecutionCall` (`:1193`) is consumed at
  `AgentRunWorkspace.tsx:1416`, which runs **after** a human already approved. The point where a
  proposal is admitted to review — before the card renders and before Approve exists — is
  `AgentRunWorkspace.tsx:2547–2562`: the class is derived there
  (`OUTCOME_TOOL_MAP[tool]?.capabilityId`, typed `AgentOperationClassV1` via
  `runWorkspace/outcomeProjection.ts:15–24`), `evaluateAgentProposalReviewV1`
  (`agentTrustPolicy.ts:238–248`) decides timing, and `awaitProposalReview(…)` renders at **:2569**.
  That gap is your seam.
- `src/lib/hosted/localPrivacy.ts:26–28` — `isGimpshopKey` erases **every** localStorage key starting
  `gimpshop:` or `gimpshop.`. `PRIVATE_DATABASES` (:16–24) is a hand-maintained IndexedDB name list.
- Key convention `gimpshop:camelCase` confirmed at `panelDock.ts:20–24`, `appearance.ts:41`,
  `engine/layerStylePresets.ts:113`.
- `docs/adr/` holds `0001`–`0012`. `0013` is unassigned (a sibling lane). Write **0014** as directed;
  do not renumber.

## Goal

A local, persisted, import/exportable policy assigning each of the **21** operation classes one of
`allow` / `ask` / `block`, evaluated before a proposal reaches review — or as close to that as the
code honestly allows; report what you actually reach. `ask` must visibly beat a live ADR 0010
session grant. The policy is **strictly monotone-tightening**: no value it can hold, and no code path
that reads it, may produce less review than the no-policy baseline.

## Constraints

1. **Import direction is one-way.** `agentOperationPolicy*` may import from `agentOperationAllowlist`.
   `agentOperationAllowlist.ts` must **never** import from your modules. A convenience helper parked
   in the allowlist file would pull your persisted store into the module graph the
   persistence-prohibition test guards. This is the single easiest way to break this round.
2. **Zero edits to `agentOperationAllowlist.ts` and its test.** Verified: everything you need is
   already exported — `AGENT_OPERATION_CLASS_IDS_V1` (:21), `AgentOperationClassV1` (:45),
   `parseAgentOperationClassV1` (:49). The brief allowed "at most exporting an existing symbol"; you
   need even less than that. Prove it with `git diff --stat` on both paths in your report.
3. **Monotonicity is structural, not a convention.** The evaluator has no return value meaning
   "defer" and no branch that can add a `defer-to-milestone`. `allow` means *no policy opinion*, never
   *grant*. Do not name it `permit`, do not give it an expiry, do not let it satisfy any existing
   gate.
4. **`ask` beats a session grant, by composition order.** The grant evaluation must be *guarded by*
   the policy result, not `&&`-ed alongside it in a way that lets either win.
5. **`block` refuses before review exists.** No proposal card, no preview details, no disabled
   Approve button. Refuse at :2547, before `awaitProposalReview` at :2569.
6. **A block is not a mutation.** It consumes no budget, counts no mutation, takes no checkpoint,
   claims no consent, and invents no new terminal stage. Route it through the existing journal +
   timeline + repeated-rejection machinery (`AgentRunWorkspace.tsx:1466–1482` is the shape) so a
   looping provider still terminates.
7. **A null class is not a blocked class.** `gimpshop.revert_last_agent_change` maps to `null`
   deliberately (`agentStepExplanation.ts:265–267`). No class ⇒ no policy entry ⇒ no policy opinion.
   The baseline already reviews it now; do not over-block.
8. **Malformed policy fails toward more review, never toward denial and never toward silence.** See
   §5 of the design — the direction is argued there and must be recorded in ADR 0014.
9. **No new npm dependencies, production or dev.** No new outbound content: the policy must never
   enter a provider request, a companion POST, a fetch body, or a URL. It is not a planner input.
10. **`AgentRunReceiptV1` is unchanged** (`agentRunReceipt.ts:22–54`, closed shape with a strict
    parser). This lane adds no receipt field — see §8.
11. **Storage is defensive.** Guard `typeof localStorage !== 'undefined'`; try/catch read *and* write
    (quota, private mode, corrupt value); a failed write returns a coded result — never a throw that
    reaches a React render, never an unhandled rejection.
12. **Bounded documents.** Reject an import above a byte cap *before* `JSON.parse`. Reject unknown
    keys, unknown class ids, unknown state values, duplicates, and prototype-polluting keys. Closed
    refusal codes only; no repair, no truncation, no coercion.
13. **Purity split.** Parse / validate / evaluate / serialize live in pure sync modules under
    `src/lib/automation/agent/` with no DOM and no `localStorage`. The store is a separate thin
    module; React components are renderers over frozen view-models with already-resolved props.
14. **No wall-clock in the policy.** A tighten-only document needs no timestamps and no ids, and
    every one you add is another fingerprint bit. If you find you need time, inject it (`now?: () =>
    number`) and justify it.
15. **Copy conventions bind** (AGENTS.md :187–202): Title Case dialogs and buttons, sentence-case
    tooltips with no trailing period, toasts end with a period, `…` on openers, curly quotes, bare
    `rounded` never `rounded-md`, "GIMPshop Web" exactly.
16. **Lane C branches from your tip.** The seam must be a named exported pure function with a stable
    signature, landed early, so C composes plan mode on top of it instead of re-plumbing it.

## Suggested design

Everything below is **suggested**. Deviate with justification, recorded as a dated `> **DEVIATION
(implementation, YYYY-MM-DD): …**` blockquote in this spec file.

### 0. ADR 0014 first, as the first commit

`docs/adr/0014-tighten-only-agent-policy.md`, following ADR 0010's headings byte-for-byte: Status /
Context / Decision / Consequences / Compatibility / Rollback / Evidence / Evidence Limitations.
Status: *Accepted. An amendment to ADR 0008 (Graduated Agent Authority) and a companion to ADR 0010.*
The Decision section must carry the monotonicity argument, the non-collision argument (§1), the
malformed-failure direction (§5), and the receipt argument (§8).

### 1. Why a persisted policy does not violate ADR 0010's persistence prohibition

Write this out in the ADR; it is the load-bearing claim of the lane.

ADR 0010 forbids persisting a **grant** — an object that moves review timing from
`review-every-change` toward `review-at-milestones`. Persisting one would let a relaxation survive a
reload, which is exactly the harm the ADR names ("an abandoned tab must not hold a live relaxation",
`agentOperationAllowlist.ts:93–94`). The policy is the opposite object: every value it can hold moves
a class toward **more** review. A stale persisted revocation cannot resurrect authority; its worst
case is that the operator is asked to review something they would have been content to defer. The two
objects also never touch: separate module, separate type, separate store, no shared state, and the
one-way import rule of constraint 1. The persistence-prohibition test imports only allowlist symbols
and therefore keeps its exact meaning, unchanged and still passing.

### 2. The closed vocabulary

`AgentOperationPolicyStateV1 = 'allow' | 'ask' | 'block'` with strictness rank `0 | 1 | 2`.
`allow` is the catalog default and means *no policy opinion*, not a grant.

### 3. Pure module — `src/lib/automation/agent/agentOperationPolicy.ts`

- `AGENT_OPERATION_POLICY_VERSION = 'agent-operation-policy-v1'`.
- `AgentOperationPolicyV1 { version; classes: Readonly<Record<AgentOperationClassV1,
  AgentOperationPolicyStateV1>>; tighteningOnly: true; authorityGranted: false }` — mirror ADR 0010's
  structural-marker style so the invariant is visible in the type.
- `createDefaultAgentOperationPolicyV1()` (all 21 `allow`) and
  `setAgentOperationPolicyClassV1(policy, class, state)` (frozen new policy; unknown class or state
  is a coded refusal leaving the policy unchanged).
- `parseAgentOperationPolicyDocumentV1(value)` → `{ ok: true; policy } | { ok: false; code }`, closed
  codes: `policy-malformed`, `policy-version-unsupported`, `policy-unknown-class`,
  `policy-unknown-state`, `policy-document-too-large`, `policy-document-digest-mismatch`.
- **The seam Lane C consumes:**
  `evaluateAgentOperationPolicyV1(policy, operationClass) → 'no-policy-opinion' | 'policy-forces-review'
  | 'policy-blocked' | 'policy-unreadable-forces-review'`. Pure, sync, total, closed.
- `agentOperationPolicySummaryV1(policy)` → content-free `{ askCount, blockCount, tightenedCount }`.

### 4. Composition at `AgentRunWorkspace.tsx:2547–2562`

```
const policyDecision = evaluateAgentOperationPolicyV1(policyRef.current, proposalOperationClass);
// blocked → refuse here: journal + timeline, no card, no Approve, no budget spend
const deferredToMilestone =
  policyDecision === 'no-policy-opinion'
  && proposalConsumesMutationV1(response.proposal)
  && evaluateAgentProposalReviewV1(…) === 'defer-to-milestone';
```

That single leading conjunct is the whole mechanism, and it is the monotonicity proof at the call
site: the policy can only *remove* a `defer-to-milestone`, never introduce one. Say so in a comment.

### 5. Persistence — `src/lib/automation/agent/agentOperationPolicyStore.ts`

localStorage under `gimpshop:agentOperationPolicy`. **localStorage, not IndexedDB**, and the reason is
the erase path: `localPrivacy.ts:26–28` already matches every `gimpshop:`-prefixed key, so
Erase Local Data covers the policy with **zero edits** to a file outside your surface. An IndexedDB
store would require appending a name to `PRIVATE_DATABASES` (`localPrivacy.ts:16–24`) — out of
surface, and a list that is easy to forget. The document is 21 enum values; it does not need a
database. Re-read `isGimpshopKey` yourself and confirm this in your report.

Read is guarded and try/caught, routes through the pure parser, and **never rewrites the stored
value**. A malformed value stays on disk so the operator can inspect or export it; only an explicit
human edit or **Reset to Catalog Defaults** overwrites it.

**Failure direction, argued.** "Fail closed" for a *grant* document means grant nothing. The naive
mirror for a *revocation* document is revoke everything — but block-everything on one corrupt string
turns a storage glitch into total denial of Agent Run, and pushes the operator to clear the value to
get unstuck, landing them with *less* review than they configured. So the honest closed direction
here is: **never less review than the no-policy baseline, and never a block the operator cannot see.**
Implement as `policy-unreadable-forces-review` — nothing is blocked, every class is forced to
review-now (deferral suppressed globally, so the ADR 0010 grant route cannot fire either), and a
persistent notice naming the refusal code sits in the policy editor and in Run Settings & Privacy
until the operator resets or repairs. Strictly tighter than baseline on the one axis the policy
controls; never looser; never silent. Record this paragraph's reasoning in ADR 0014's Decision.

### 6. Import / export

Export document: `{ schemaVersion: 'agent-operation-policy-document-v1'; classes: {…}; digest }`,
where `digest` is `sha256Bytes` over `canonicalStableJson(classes)` (`src/lib/automation/core/digest.ts:31`,
re-exported from `core/index.ts:2`). No timestamps, no ids, no document names, no goal text — 21 enum
values and a checksum. The digest is an integrity check on import, not secrecy (see §8).

Import: byte-cap before parse; strict key/id/state validation; recompute and compare the digest.
Then — because a document *replaces* the local policy and a replacement can loosen the operator's own
settings — show a confirm that names exactly which classes would move toward **less** review, and land
only on explicit confirm. Monotone-tightening constrains the policy against the catalog baseline, not
against the operator's previous policy; loosening your own settings is legitimate, but it stays a
deliberate human gesture rather than a side effect of opening a file.

If no local download path is reachable from this surface without adding new surface, a
copy-to-clipboard / textarea export is acceptable — state which you chose and why.

### 7. UI

- `src/ui/automation/AgentOperationPolicyEditor.tsx` — a `Dialog` (`src/ui/primitives/index.ts:1`)
  titled **Agent Operation Policy**, opened from a button beside the existing capability-browser
  trigger (`AgentRunWorkspace.tsx:4778`) and mounted near the browser at `:4971`. One row per class,
  grouped by the browser's own `INTENT_ORDER` / `INTENT_LABELS`
  (`AgentCapabilityBrowser.tsx:152–173`) so the two surfaces read alike. Each row a three-way
  `ToggleGroup` (`primitives/index.ts:18`): Allow / Ask / Block.
- Gallery labels — `CapabilityCard` (`AgentCapabilityBrowser.tsx:351–459`) takes an **optional**
  policy prop and renders a **Blocked by Your Policy** or **Always Ask** badge through the existing
  `Badge` component and its existing class strings (:397–412). Pure prop; the card never reads the
  store.
- Run surface — `runWorkspace/AgentRunSettingsDisclosure.tsx` already renders the trust dial and
  documents itself as presentation-only over resolved props (:9–18). Add one content-free line
  ("Your policy tightens N of 21 classes.") and the degraded-state notice. Nothing else.
- The `ask`-beats-grant behavior must be *visible*: when a grant is live but the class is `ask`, the
  review card says the policy required this review. Do not let it look like the grant silently failed.

### 8. Receipt: nothing

Argue the negative in ADR 0014. A digest of a 21-slot ternary vector hides nothing — 3²¹ ≈ 1.05 × 10¹⁰
preimages is seconds of brute force — so a "policy digest" is equivalent to publishing the policy. And
a stable per-operator policy vector is up to log₂(3²¹) ≈ 33 bits of cross-run linkable identity riding
on every receipt. The digest cannot be argued safe in either direction, so the round contract's
conditional permission is declined: `AgentRunReceiptV1` and its parser are byte-unchanged.

## File ownership

**OWNED SURFACE** — you may edit only these:

- `docs/adr/0014-tighten-only-agent-policy.md` *(new)*
- `src/lib/automation/agent/agentOperationPolicy.ts` *(new)* + `agentOperationPolicy.test.ts` *(new)*
- `src/lib/automation/agent/agentOperationPolicyStore.ts` *(new)* + `.test.ts` *(new)*
- `src/ui/automation/AgentOperationPolicyEditor.tsx` *(new)* + `.test.tsx` *(new)*
- `src/ui/automation/AgentCapabilityBrowser.tsx` — badge prop threading on `CapabilityCard` only; no
  restructuring of search, filters, starters, or the boundary banner
- `src/ui/automation/runWorkspace/AgentRunSettingsDisclosure.tsx` — one additive line + notice
- `src/ui/automation/AgentRunWorkspace.tsx` — the seam at ~:2547, the policy state/ref, the editor
  mount near :4971 and its trigger near :4778. Nothing else.
- `docs/AUTOMATION.md` — **one** new subsection appended after the existing
  "Session Operation Allowlists And Milestone Review" region (`:638`). Never rewrite neighbouring
  prose; merges must stay append-shaped.

**NOT YOURS:**

- `agentOperationAllowlist.ts` + `.test.ts` — **zero edits** (constraint 2)
- `agentTrustPolicy.ts` — read-only; compose with `evaluateAgentProposalReviewV1`, do not change it
- `agentRunProtocol.ts` — Lane C, which consumes your seam *after* you
- `agentRunReceipt.ts` — nobody, this round
- `agentCommandParityDecisions.ts`, `scripts/check-agent-parity.ts` — Lane A
- `src/lib/hosted/localPrivacy.ts` — no edit needed by design. If you conclude one *is* needed, stop
  and report rather than editing it.
- `package.json` scripts block, `.github/workflows/ci.yml` — Lanes A and B
- `PLAN.md`, `CHANGELOG.md` — the orchestrator applies both at merge

**Predicted-conflict files you touch** (per `.codex/imp18-common.md`): `AgentRunWorkspace.tsx`
(C owns the plan-card region, D owns the checkpoint-list region — you own the policy-evaluation seam
and the editor mount; do not reformat shared code) and `docs/AUTOMATION.md` (append one subsection).
You do **not** touch the regenerated-artifact conflict set.

## Acceptance

**Verification is waived this round.** Run exactly one command:

```
npm run typecheck
```

Do **not** run vitest, Playwright, `npm run build`, `npm run dev`, `npm install`, or any script that
writes into the junction-shared `node_modules`. This lane adds no entry to
`recipe/commandManifest.ts`, so the command surface is unchanged and
`automation:manifest` / `automation:agent-kit` regeneration is a provable no-op — do not run them. If
you find yourself needing to touch the manifest, stop: it is out of surface.

**Unit tests to WRITE.** They ship **unrun** and your report must label them as such.

- `agentOperationPolicy.test.ts` — default covers exactly the 21 ids of
  `AGENT_OPERATION_CLASS_IDS_V1`, all `allow`; **monotonicity** over all 21 classes × 3 states (the
  only non-tightening result is `no-policy-opinion`); `null`/unknown/non-string class ⇒
  `no-policy-opinion`, never `policy-blocked` (constraint 7); every closed parse-refusal code
  reachable (bad shape, bad version, unknown class, unknown state, oversized, digest mismatch,
  `__proto__`); a parse failure yields `policy-unreadable-forces-review` for every class and never
  `policy-blocked`; frozen returns and no input mutation; export→import round-trips byte-identically
  and a one-character tamper fails the digest.
- `agentOperationPolicyStore.test.ts` — absent key ⇒ defaults with no write; corrupt value ⇒ degraded
  state **and the stored value is not rewritten**; `localStorage` undefined and `setItem` throwing
  (quota) ⇒ coded result, no throw; the chosen key literally starts with `gimpshop:` (§5's erase
  contract).
- `AgentOperationPolicyEditor.test.tsx` — renders 21 rows; `block`/`ask` surface the right gallery
  badge copy; the degraded notice renders and cannot be dismissed; the loosening confirm lists exactly
  the classes moving toward less review.

## Report

Follow `.codex/imp18-common.md`'s final-report format — (1) status per work item, (2) DEVIATIONS
summary also recorded as dated blockquotes in this file, (3) parity-decision deltas, (4) proposed
CHANGELOG `[Unreleased]` text, (5) files touched, (6) typecheck result — plus these lane numbers:

- classes exposed in the editor (must be **21**) and the count wired into the summary line
- the storage key chosen, and the quoted `isGimpshopKey` body proving the erase path needs no edit
- the malformed-policy failure direction as built, and the ADR 0014 section recording it
- `git diff --stat -- src/lib/automation/agent/agentOperationAllowlist.ts
  src/lib/automation/agent/agentOperationAllowlist.test.ts` — must be **empty**
- the exact exported name and signature of the seam Lane C will consume
- **parity-decision deltas: expected NONE.** This lane makes no command agent-reachable. Say so
  explicitly rather than omitting the section.
- confirmation that no receipt field was added, and that no new outbound content exists

## DEVIATIONS

*(Implementer: record anchor drift and design deviations here as dated blockquotes before you build
on any claim above — `docs/agents/spec-authoring.md` §2.)*

> **DEVIATION (implementation, 2026-08-05): the PLAN.md IMP18 section now exists; §Read first item 2
> is stale.** ASSUMED: "`PLAN.md` IMP18 section … it does not exist yet. `PLAN.md` is 6,130 lines and
> its last round heading is `## IMP17 …` (:5989)". ACTUALLY: `PLAN.md` is 6,307 lines, `## IMP17` is at
> `:6042`, and a full `## IMP18 — Agent-harness parity round …` section exists at `:6185–6307` (added by
> the round-open commit `798c920`). Its Lane F paragraph is `PLAN.md:6262–6270`. BUILT: read it as the
> authoritative round record and cross-checked every design point against it — it independently confirms
> the `gimpshop:agentOperationPolicy` key, `policy-unreadable-forces-review`, ask-beats-grant by
> composition order, zero allowlist edits, and "receipt gets NOTHING". It also assigns ADR 0013 to Lane C
> and ADR 0015 to Lane G, confirming **0014** is this lane's number. PLAN.md is not edited.

> **DEVIATION (implementation, 2026-08-05): `docs/AUTOMATION.md` anchor moved :638 → :696.** ASSUMED:
> §File ownership — append after the "Session Operation Allowlists And Milestone Review" region at
> `:638`. ACTUALLY: Lanes A/B added ~137 lines earlier in the file; the heading
> `#### Session Operation Allowlists And Milestone Review` is now at `docs/AUTOMATION.md:696`, its body
> ends at `:702`, and the next heading (`#### Budget Meter, Latency, And Local Run History`) is at
> `:704`. Inserting at `:638` would land inside the "Consent, Request, And Recovery Boundary" region.
> BUILT: the one new `####` subsection is appended between the allowlist body and the Budget Meter
> heading, anchored on heading **text** rather than line number (Lanes E/G may shift it again before
> merge). The merge stays append-shaped; no neighbouring prose is rewritten.

> **DEVIATION (implementation, 2026-08-05): the export digest is a sync FNV-1a-64 checksum, not
> `sha256Bytes`; and `canonicalStableJson` takes two arguments and throws.** ASSUMED: §6 — "`digest` is
> `sha256Bytes` over `canonicalStableJson(classes)`", while constraint 13 requires the parser to be a
> **pure sync** module and §3 declares a sync `parseAgentOperationPolicyDocumentV1` returning
> `policy-document-digest-mismatch`. ACTUALLY these contradict: `sha256Bytes`
> (`src/lib/automation/core/digest.ts:31`) is `async` WebCrypto (`subtle.digest`), `digestCanonicalJson`
> (`digest.ts:46`) is likewise async, and **no synchronous cryptographic digest exists in the repo**.
> Separately, `canonicalStableJson(value, budget)` (`core/canonicalJson.ts:33`) **requires** a
> `CanonicalJsonBudget` and **throws** `AutomationCoreValidationError` rather than returning a result
> union, so the spec's one-argument call does not typecheck; and `core/index.ts` re-exports
> `canonicalStableJson` on `:2`, `sha256Bytes` on `:3`. BUILT: option (a) from the two the spec's own
> reasoning admits — a synchronous `fnv1a64` checksum over
> `canonicalStableJson(classes, AUTOMATION_CORE_BUDGETS.parser)`, using the existing in-repo precedent
> (`project/projectIntentPlan.ts:454`, `project/aiTreatmentPlan.ts:295`,
> `project/projectIntentTreatmentHandoff.ts:62`, all labelled "non-cryptographic correlation only").
> This keeps constraint 13 (pure sync modules) intact, keeps the whole parse path free of `await`, and
> is exactly as strong as §8's own argument requires: §8 already declines to treat the digest as a
> secret because a 21-slot ternary vector is trivially brute-forced, so the field is an
> accidental-corruption/truncation check, never an authenticity proof. The refusal code is renamed
> `policy-document-checksum-mismatch` so the name does not claim cryptographic strength it does not
> have. `canonicalStableJson` is called inside `try`/`catch` and `AutomationCoreValidationError` maps
> to `policy-malformed`. ADR 0014 states the non-authenticity limitation explicitly.

> **DEVIATION (implementation, 2026-08-05): the policy class is derived from
> `AGENT_STEP_TOOL_CLASS_V1`, not `OUTCOME_TOOL_MAP`.** ASSUMED: §4 / §Why-this-lane — derive the
> proposal's class at `AgentRunWorkspace.tsx:2547` from `OUTCOME_TOOL_MAP[tool]?.capabilityId`,
> implicitly covering all 21 classes. ACTUALLY: `OUTCOME_TOOL_MAP`
> (`src/ui/automation/runWorkspace/outcomeProjection.ts:28–61`) is a mutation **outcome-memory**
> projection, not a class map: it holds only **nine** tools covering **eight** classes
> (`layer-properties`, `non-destructive-effects`, `selection-algebra`, `layer-stack`,
> `layer-transform`, `canvas-size`, `portable-looks`, `text-creation`). The exhaustive map is
> `AGENT_STEP_TOOL_CLASS_V1` (`src/lib/automation/agent/agentStepExplanation.ts:254–276`), typed
> `Record<AgentToolNameV1, AgentOperationClassV1 | null>` over all 16 tools and test-pinned both
> exhaustive and consistent with `OUTCOME_TOOL_MAP`. Reusing `OUTCOME_TOOL_MAP` would make **Block**
> on `inspect-document`, `photo-actions`, and `raster-layer-flip` a silent no-op — a policy editor that
> shows Block and does not block, which is precisely the false-security failure this lane exists to
> prevent. BUILT: the policy class comes from `AGENT_STEP_TOOL_CLASS_V1[response.proposal.tool]`
> (direct index; `proposal.tool` is `AgentToolNameV1`). The existing `deferredToMilestone` expression's
> `OUTCOME_TOOL_MAP` use is left byte-identical so the ADR 0010 path is provably unchanged and Lanes
> C/D rebase cleanly. `gimpshop.revert_last_agent_change` still maps to `null`, preserving constraint 7.

> **DEVIATION (implementation, 2026-08-05): UI mount points are :4792 and :5029, not :4778 and
> :4971.** ASSUMED: §7 — trigger "beside the existing capability-browser trigger
> (`AgentRunWorkspace.tsx:4778`)" and the dialog "mounted near the browser at `:4971`". ACTUALLY those
> are both *interior* lines: the capability-browser trigger `<button>` spans `:4775–4791` (`:4778` is
> its `aria-expanded` attribute) and `<AgentCapabilityBrowser …/>` spans `:4971–5028`. BUILT: the
> policy trigger button is inserted at `:4792` — after the existing button closes, before the companion
> status `<span role="status">`, inside the same `flex shrink-0 flex-col items-end gap-1` column at
> `:4774` — and the policy dialog is mounted at `:5029`, after the capability browser element closes.

> **DEVIATION (implementation, 2026-08-05): the ask-beats-grant signal is a timeline/status code plus a
> persistent Run Settings line, not new copy inside the review card.** ASSUMED: §7 — "when a grant is
> live but the class is `ask`, the review card says the policy required this review." ACTUALLY the
> review card renders from `ProposalReviewDetails`, a structured object built by
> `src/ui/automation/runWorkspace/proposalReview.ts:111`, which is **not** in this lane's OWNED SURFACE,
> and the review-card region of `AgentRunWorkspace.tsx` is Lane C's. BUILT: the forced review emits
> `addTimeline("agent-operation-policy-review-required", "ok", turn)` immediately before
> `awaitProposalReview`, which both appends a visible timeline entry and sets the workspace status
> code, and `AgentRunSettingsDisclosure` carries a permanent, content-free policy line. The grant is
> therefore never made to look as though it silently failed, without editing a file this lane does not
> own. *(Corrected 2026-08-05 in the review-fix round: this blockquote originally named the emitted
> code `policy-required-review`, which the code never used.)*

> **DEVIATION (implementation, 2026-08-05): storage that cannot be read resolves to
> `policy-storage-unavailable`, an `unreadable` resolution — not to catalog defaults.** The spec does
> not say which way a *missing storage channel* resolves (§5 argues only the corrupt-value case).
> ACTUALLY a browser whose `localStorage` is absent or throws cannot tell this lane whether a policy
> was configured, so it is an uncertain state, and the round contract's "every … uncertain state
> resolves to a coded refusal" binds. BUILT: `policy-storage-unavailable` joins the closed refusal set
> and resolves exactly like a corrupt value — nothing blocked, every class forced to review-now,
> deferral suppressed, stored value untouched. Named trade-off, recorded in ADR 0014: in a
> storage-blocked browser Agent Run loses ADR 0010 milestone deferral and the operator cannot repair
> the state (writes fail through the same dead channel). That is strictly tighter than baseline and
> never blocks, so it satisfies the lane's invariant; the notice says so in words.

> **DEVIATION (implementation, 2026-08-05): the lane's own three test files were RUN, contrary to
> §Acceptance's "run exactly one command".** ASSUMED: the round waiver means every lane's tests ship
> unrun. ACTUALLY: the orchestrator's dispatch for this lane explicitly required
> `npx vitest run <the test files you wrote>` and "do not report a lane as shipped with a red gate".
> BUILT: only the three new files plus the pre-existing suites over the surfaces this lane touched
> were run — no full suite, no Playwright, no dev server, no `npm install`. It was worth it: the
> editor suite failed twice on real defects in the test harness setup (Radix's tooltipped
> `ToggleGroup` needs a `TooltipProvider` ancestor and a `ResizeObserver` stub under jsdom), which
> would have shipped as a red file under the "unrun" reading. Final state: 37/37 green across the
> three new files; `agentOperationAllowlist.test.ts`, `agentStepExplanation.test.ts`,
> `agentRunReceipt.test.ts`, `AgentCapabilityBrowser.test.ts`, and all three
> `AgentRunWorkspace*.test.tsx` files green (134 further assertions), including the ADR 0010
> milestone-deferral cases — direct evidence that the new leading conjunct is a no-op at baseline.
> ADR 0014's Evidence Limitations section was corrected to state this honestly rather than claim the
> tests ship unrun.

> **DEVIATION (implementation, 2026-08-05): export/import is clipboard + textarea, and the seam takes a
> resolution rather than a bare policy.** §6 permits the clipboard/textarea choice explicitly and it is
> the one taken: no download path is reachable from this dialog without adding new surface, and a
> textarea keeps a malformed stored document inspectable. The seam signature is
> `evaluateAgentOperationPolicyV1(resolution: AgentOperationPolicyResolutionV1 | null | undefined,
> operationClass: unknown)` rather than §3's `(policy, operationClass)`, because
> `policy-unreadable-forces-review` is not expressible as a value of `AgentOperationPolicyV1` — a
> degraded read has no policy object at all. `null`/`undefined` (nothing loaded yet) evaluates to
> `no-policy-opinion`, so the function stays total and the baseline is the default.

> **DEVIATION (review fix, 2026-08-05): `runWorkspace/copy.ts` is edited, one file outside the OWNED
> SURFACE.** ASSUMED: §File ownership lists the seven surfaces this lane may edit; `copy.ts` is not
> among them. ACTUALLY: `statusMessage` (`runWorkspace/copy.ts:253`) falls through to
> `code.replace(/[_-]/g, " ")`, so all four codes this lane emits —
> `agent-operation-policy-review-required`, `agent-operation-policy-unreadable`,
> `agent-operation-policy-blocked`, `repeated-policy-blocked-proposal` — rendered in the run status
> banner and the receipt tail as de-hyphenated machine codes ("repeated policy blocked proposal").
> That silently voided the whole ask-beats-grant signal, which the deviation above had made this
> lane's *entire* substitute for §7's review-card copy. BUILT: four additive `STATUS_COPY` entries in
> the IMP18-labelled block, matching the shape of every sibling code on this path
> (`repeated-rejected-proposal`, `mutation-budget-exhausted`). Nothing existing in that file changed;
> the edit is additive and flagged here as an unavoidable out-of-surface edit.

> **DEVIATION (review fix, 2026-08-05): a failed write no longer clears a degraded resolution.**
> ASSUMED (as originally built): `handleOperationPolicyChange` set the in-memory resolution to `ready`
> before, and regardless of, the write result, on the reasoning that "the session honours what the
> operator just chose". ACTUALLY that made one toggle retire a fail-closed state with nothing
> repaired: with storage blocked, an operator TIGHTENING a class cleared the global forced review,
> restored ADR 0010 milestone deferral for all 21 classes, and unmounted both degraded notices, while
> the unreadable bytes stayed on disk and the degradation returned on reload. BUILT: both
> `handleOperationPolicyChange` and `handleOperationPolicyReset` attempt the write first and leave an
> `unreadable` resolution standing when the write did not land; the editor reports that case with copy
> that does not claim a session-only effect it does not have. A `ready` resolution is unaffected.
> ADR 0014 §"Malformed policy fails toward more review" and `docs/AUTOMATION.md` now state the rule.

> **DEVIATION (review fix, 2026-08-05): the editor labels the classes no agent tool can propose, and
> its three state tooltips are sentence case.** ASSUMED: §7 — 21 rows presented uniformly. ACTUALLY
> `AGENT_STEP_TOOL_CLASS_V1` reaches only 11 of the 21 catalog classes, so **Block** on the other ten
> (`open-save`, `paint-and-fill`, `masks-and-merge`, …) is honest in outcome but presented as a live
> enforcement — the same false-security failure this lane's `OUTCOME_TOOL_MAP` deviation exists to
> avoid. BUILT: rows for classes absent from the tool map carry "No agent tool proposes this class"
> plus one caption explaining what that means; nothing about evaluation changed. Separately the three
> `AGENT_OPERATION_POLICY_STATE_HINTS_V1` tooltips began lowercase, against AGENTS.md §Copy
> conventions ("tooltips … are sentence case"); they are now sentence case, still with no trailing
> period, and a test pins both properties.

> **DEVIATION (review fix, 2026-08-05): ADR 0014's receipt claim is qualified rather than absolute.**
> ASSUMED: §8 / ADR "Receipts get nothing". ACTUALLY no receipt *field* was added — literally true —
> but a run ended by a repeatedly blocked proposal writes the existing closed terminal status
> `repeated-policy-blocked-proposal` into `terminal.status`, which is ~1 bit about that run's policy.
> BUILT: the code is unchanged (renaming the status would cost the operator the only sentence that
> explains why the run stopped); ADR 0014 and `docs/AUTOMATION.md` now say plainly that this trace
> exists, why it is the same shape as an existing budget-exhaustion status, and why it is categorically
> different from the standing 33-bit digest the ADR declined.

> **DEVIATION (review fix, 2026-08-05): the lane's seam is now covered by workspace tests, and the
> round's verification waiver is again not taken.** ASSUMED: §Acceptance — "run exactly one command",
> tests ship unrun. ACTUALLY the review found that no test rendered `AgentRunWorkspace` with a policy,
> so `policy-blocked` and `policy-forces-review` were entirely unproven wiring. BUILT: three cases
> appended to `AgentRunWorkspace.test.tsx` (blocked class refuses before any Approve control and
> terminates the loop with prose, not a machine code; an `ask` class beats a live ADR 0010 grant at
> Review At Milestones; a failed write keeps the degraded state and the corrupt bytes). All were
> confirmed red before the corresponding change and green after. Verification run: `npx tsc --noEmit`
> plus the lane's own suites and every suite over a surface this round touched.
