# CP0 — Canonical contracts and decision checkpoint

**READ FIRST:** `AGENTS.md`, `PLAN.md`, [CP program](north-star-creative-partner.md), [automation contracts](../docs/agents/automation-contracts.md), [ADR 0068](../docs/adr/0068-deliberate-largeness.md), and [spec-authoring](../docs/agents/spec-authoring.md).

**Status:** proposed CP contracts at baseline `29f2682e`; no new authority accepted and no runtime changed. Root reconciles this document before CP01–CP17 implementation. Any technical assumption disproved by CP00 receives a dated DEVIATION here and in the affected packet. Interfaces below are design sketches, not existing APIs or permission grants.

## 1. Scope and first architectural proof

CP00 must demonstrate how a single assignment can perform global → local → Keep → global → Keep with exact two-step Undo/Redo. Existing `creativeSessionReducer` refuses another initial/whole-photo request after a reference exists; `buildCreativeCorrectionDocumentV1` rebuilds from the original audition rather than a parent raster. Neither can be assumed to support the required chain by rerouting text.

The proof must preserve source resources, avoid unowned-node mutation, avoid duplicate adjustments, retain coherent native history and remain correct on real RGBA16F and RGBA8 paths. Build the smallest nonpublishing graph experiment first, then a checked publication experiment. A failed graph algebra changes the contract before parallel production writers start.

## 2. Canonical domain and ownership

One CP01 owner controls the proposed `src/lib/automation/agent/creativePartner/` public schema files: `assignmentTypes.ts`, `assignmentValidation.ts`, `assignmentCanonical.ts`, `assignmentEvents.ts`, `assignmentView.ts`, `assignmentPorts.ts`. Leaf modules use these contracts; they do not each add another partially overlapping source/consent/session representation.

Use existing `AgentAssignmentRecordV1` correlation where compatible. New runtime correlation never implies a new durable task database. Every value crossing an untrusted boundary uses a strict versioned parser and shared guards. Unknown fields, invalid finite/integer values, unsupported enum members, duplicate IDs and oversized lists refuse.

| Record | Required content | Authority/lifetime |
|---|---|---|
| Assignment brief | Version, assignment ID, bounded original wording, intent revision, ordered clauses, chosen references, explicit constraints, exclusions | Inert; ephemeral unless an explicitly saved bounded projection exists |
| Clause | Stable clause ID, kind, original wording, interpretation, target, support classification, acceptance method, dependency/conflict links | Describes intended work; does not execute |
| Source identity | Document ID, model/replacement/history evidence, geometry, source digest, resource and renderer generation | Correlation plus private live witnesses; digest alone is insufficient |
| Draft identity | Runtime session, assignment, branch/parent, source digest, canonical graph digest, intent revision, work epoch | Binds asynchronous work; no publication capability |
| Commit anchor | Current live source head, last publication/command, owned graph digest, required resource ownership | Advanced only by proven native publication or explicit source reconciliation |
| Region | Source/reference identity, grid mapping, mask generation/digest, acceptance, provenance, polarity and protected reference | Serialized description is inert; accepted live mask held privately |
| Evidence | Branch/frame/source binding, mechanical proof or semantic observation or user decision, coverage and unavailable reason | Different evidence kinds cannot substitute for each other |
| Involvement | Selected mode, policy revision, pending effective boundary | Presentation/scheduling preference; no scope increase |
| Exploration descriptor | Exact targets, provider/model/recipient, allowed text/image classes, operations, limits, expiry/revocation | Description only; private live capability authorizes covered work |
| Publication review | Exact branch/graph/frame/proofs, expected source head, destination, scope/count | Final gesture creates a one-use private grant |
| Settlement | Attempt identity and rejected/draft-ready/committed/stopped/uncertain outcome; native witness when applicable | Facts about what happened, not a reusable command |

Separate **support** (`executable`, `needs-target`, `needs-clarification`, `guided`, `unsupported`, `already-satisfied`) from **assessment** (`unattempted`, `mechanically-verified`, `visually-supported`, `needs-human-judgment`, `contradicted`, `unserved`). A supported operation can fail, and an unsupported clause cannot become complete when another succeeds.

Bounds to freeze: initial brief at most 2,000 characters; at most eight clauses in one submission, with up to eight further unmet clauses carried from earlier submissions and retained on the brief until explicitly withdrawn (amended 2026-09-07, R101/R102: a carried clause never spends a new submission's budget); at most eight operation instances; one active targeting region, at most three retained treatment-region bindings across the graph, and one active protected-reference constraint; three retained candidate slots. A protection using an existing region reuses its binding; a distinct protection counts within the three-region bound. Reference and image-byte bounds come from resource/transport admission. W1 qualifies one treatment region; W2 must qualify successive regions within the final three-region envelope. These are proposed CP defaults, not inherited facts. Excess clauses retain original text and request explicit prioritization; they are never silently dropped.

## 3. Graph, source and history semantics

Maintain three distinct objects: immutable admitted source, complete canonical draft graph, and live commit anchor. A branch stores typed semantic slots and ordering, not a series of accumulated natural-language commands. “Less warmth overall” replaces the assignment-owned global temperature slot. It does not add another node or rewrite a user-owned temperature adjustment.

Each operation instance names a stable role, scope, typed operation/parameters and ownership. IDs are locally allocated. Model output cannot select arbitrary layer IDs, node IDs, mask bytes, coordinates, code or registry bags. Absolute values are resolved against the current branch; relative text becomes a new absolute typed proposal.

Required example:

1. Admit `S0`, derive global `G1` and prove/display it.
2. Accept mask `M1` against `G1`; derive local `L1`. Prove complement relative to `G1`.
3. Keep publishes `L1` as one native command `K1`, advancing anchor to `H1`.
4. Derive global `G2` by replacing a global owned slot while retaining compatible local slots. Re-render the complete graph. The old complement proof does not apply to this intentional global change.
5. Keep publishes `G2` as `K2`. Undo reaches `H1`; another Undo reaches pre-`K1`; Redo reproduces both exact states.

Discarding unkept `G2` restores view of `H1` without touching History. Native Undo while an audition is displayed first releases/suspends that display, then executes ordinary history. Draft branch navigation never inserts native history rows.

“Protect this area” is an ongoing constraint distinct from “the previous correction only affected this area.” A global update conflicting with protection must use an admitted complementary scope or ask to change the constraint. Every protected appearance names its inspected reference. Updating that reference requires an explicit visual decision; it is not inferred from whichever candidate is newest.

Unowned existing effects/resources are inputs and remain unchanged. An owned graph may compile to duplicated carrier effects under the current regional algebra; the compiler updates all corresponding owned nodes consistently. Shared resources require measured ownership/lifetime rules, not assumed reference counting.

Choosing a second targeting region does not delete an earlier kept regional treatment or an independent protection. Prior treatment masks remain bound to their ordered graph slots; the active target changes only for the new correction. Overlap uses the explicit graph order and current branch as the new correction reference. At the three-region/resource limit, retain all existing work and offer revising an existing area, removing an explicitly selected unkept treatment, or finishing the current assignment and starting a new admitted one from the kept photo. Never merge, replace or forget an area silently. Required story: local face-area correction → Keep → protect that area → mark sky → local edit, with preserved earlier treatment and protection.

## 4. Runtime ports and private publication

Suggested runtime intents: `submit`, `steer`, `chooseDirection`, `acceptRegion`, `setInvolvement`, `dismissPreview`, `pause`, `continue`, `stop`, `reconcileSource`. Expose readonly view/subscription, not a generic editor mutation callback. Provider/renderer/evaluator ports each return typed outcomes and accept explicit cancellation/currentness bindings.

The UI asks the publication host to prepare a review for the selected branch. A real Keep gesture mints one opaque live grant. The Canvas host validates source head, branch, graph, exact displayed final frame, proof set and destination under existing execution exclusion immediately before its synchronous commit tail. Retain existing one-use claim, witness, uncertainty and recovery behavior. Never move private mint/consume state out of its reviewed closure simply to make the new scheduler convenient.

Approximate drafts, thumbnails, model judgments, stored records and identical-looking JSON cannot create publication authority. Source/region/proof identities are revalidated after every relevant async boundary. A final currentness check cannot be replaced by a prior hash comparison.

## 5. State and interaction semantics

Use orthogonal execution, source-validity, publication and presentation state. Do not derive runtime truth from which panel is mounted.

| Dimension | States |
|---|---|
| Execution | Idle, interpreting, proposing, rendering, evaluating, awaiting choice, pause requested, paused, stopping, stopped |
| Source | Current, changed, unavailable |
| Publication | None, preparing review, committing, committed, refused, uncertain |
| Presentation | Live document, progressive draft, exact checked draft, original/alternative comparison |

Each async attempt includes runtime session, assignment, intent revision, work epoch, request/attempt ID, source and parent. Frame work adds renderer and candidate identities. Involvement policy has its own revision: changing review cadence alone does not obsolete otherwise valid image data or sharing consent.

Steering supersedes obsolete pending work and retains the last settled view. Keep stores at most one newest successor input while committing; no successor executes until the commit outcome and new source are known. Stop removes that successor. If publication is uncertain, retain the words but block execution.

Pause waits for the current bounded stage, schedules nothing further and retains valid live coverage. It is useful in long work/Activity, not a second primary control for every tiny preview. Stop aborts cancellable work, revokes unspent execution handles, and settles already-started atomic publication. A proven late commit must still be recorded. Stop is not Undo.

Dismiss Preview restores the live document view and keeps the assignment; it must not call terminal Stop. Escape cancels the innermost gesture/disclosure first and may return review to peek; it never silently publishes, deletes a draft, stops background work or performs Undo. Close/Collapse and End Assignment have separate lifecycle contracts.

Manual edit, native Undo/Redo, replacement, crop/resize, source resource change or incompatible graph change invalidates dependent drafts. Preserve actual human work; offer Continue From This Photo with fresh bindings. Pan/zoom and view-only DPR changes update display mapping only. Do not silently warp old regions through new geometry.

## 6. Involvement and decision cadence

Guide Me pauses before each typed meaningful creative decision; Use This Direction advances the detached draft. Work With Me proceeds through routine work and asks at a material taste conflict. Finish for Me chooses a reasonable supported interpretation, checks and revises within its envelope, then presents the best supported draft. All require final Keep. A mode cannot remove an explicit constraint or satisfy missing permission.

| Current state | Mode switch effect |
|---|---|
| Interpreting/preparing | Apply before next decision/dispatch, preserve useful work |
| Rendering/evaluating | Current bounded stage may settle; next stage uses new cadence |
| Awaiting creative choice | More involvement keeps choice; less may resolve nonessential taste ambiguity and release already-covered pending work in the submitted assignment; never a permission/target/constraint conflict |
| Ready for final review | Change preference only; do not restart refinement or Keep |
| Keep committing | Queue policy for following settled boundary |
| Stopped/recovery | Preference changes only, no resume or mutation |
| Continue | Revalidate current source, remaining allowances and live/new grants as required |

Persist a local involvement preference only; absent value defaults to Work With Me. First-use Finish copy says “Prepares an editable draft; Keep applies it.” No graduation by accepted-edit count. Creative boldness stays a contextual brief choice.

A mode switch can release a pending creative decision within already-submitted work when its source, scope, allowance and permission remain valid. It cannot start idle/stopped work, dispatch outside that coverage, or mint/replenish an allowance. Choosing less involvement is therefore a scheduling decision, not a new model request agreement. Ready/stopped states stay as described above.

## 7. Bounded exploration defaults

These numerical defaults are proposed design decisions requiring CP00 transport/resource qualification and CP-B disposition before use:

- One reviewed model-assisted allowance: at most **six outbound provider requests**, **three model-proposed candidate render attempts** (initial/recommended alternative/revision share this count), **one automatic revision**, and **120 seconds autonomous active work**. All modes have the same ceiling. Explicit user-requested local edits and local Guide decisions are outside the model-attempt counter; each still has bounded stage/resource admission. Failed model-candidate rendering consumes an attempt.
- One provider planning response may suggest at most two initial candidates; rendering both consumes two candidate attempts. Retain at most three candidate slots, including favorite and comparison probes. Scratch/capture bytes count independently.
- Reserve two remaining provider requests for checking/revision before optional exploration. Reserve before dispatch; count once transport begins. Invalid replies, cancellation, timeout and charged-but-unreturned responses do not refund request allowance.
- A live exploration grant expires after a proposed **30-minute wall-clock lifetime**, or earlier on revocation/scope change/Stop according to CP-B. Human-decision wait pauses active-work accounting but not wall expiry. Device resume checks both before dispatch.
- A deliberate local visual-comparison activity allows at most three answered questions per invitation. It consumes resource/local-work budgets but no provider requests. It does not reset an unrelated model segment's counters.
- Budget exhaustion retains the best current checked draft and all unmet clauses. Continue Refining presents the concrete additional allowance; mode changes, remount, Pause or Stop do not silently reset accounting.
- CPU/GPU/history/tab admission is independent. No packet raises an existing ceiling or invents a dollar cap. Request counts cannot promise actual billed prices.

The allowance starts only when the concrete model-sharing agreement is authorized. Its ledger covers the agreed source and admitted descendants until expiry, explicit end/replacement of the agreement, or exhausted limits. Keep, ordinary correction, mode change and Another Direction do not reset that ledger. Stop revokes live execution handles but retains spent counts and any still-valid reviewed coverage; explicit Continue revalidates and obtains fresh handles without manufacturing a new allowance. Covered local correction after Keep needs no provider-budget prompt. A model-assisted correction consumes the existing remainder or offers a concrete additional agreement if exhausted. Local Neither/veto/probes never renew provider permission.

Ask collapse/reopen within the same live runtime preserves counters. Full application reload never revives execution handles: restore inert accounting if durably available; otherwise treat the old allowance as closed and require a concrete new agreement before new model work. Missing accounting cannot be interpreted as zero spent. Persisting such metadata must join CP-D and contain no credentials or raw request payloads.

**Series accounting:** the first CP series route adapts a kept example deterministically on-device; it has no per-target provider loop. Separately requested model exploration on named example/anchor candidates shares one reviewed set-wide allowance: six requests, three model-candidate attempts and 120 seconds across all admitted anchors, never multiplied by target count. A model-authored candidate rendered on an anchor consumes an attempt. After the user keeps that example, applying its checked treatment through the frozen local adaptation algorithm to 23 selected targets consumes 23 deterministic preparation attempts and no new model attempts. Altering a target through fresh model authorship is not that deterministic adaptation and is unavailable without separately admitted scope/accounting. Adding photos to sharing coverage requires exact review and does not reset spent counts.

Deterministic series work has a separate typed budget: proposed one active full-resolution target, one initial preparation plus at most one exact rebuild of a successfully prepared draft per selected target, 60 seconds cumulative active preparation/proof per target and 1200 seconds across the exact set; existing stricter time/resource limits always win. Count failed work and exact rebuilds for final review/Keep; no automatic retry of a failed target. An exact rebuild reproduces the frozen graph and must match its evidence; it cannot generate a new treatment. Human wait pauses active time; wall elapsed remains factual in Activity. CP10/14 must qualify or explicitly revise these proposed limits before enabling series. A fresh remaining review names its exact new local-work allowance and preserves the prior job/counters; it cannot renew provider allowance implicitly.

Worked traces: (a) Guide may render eight explicitly chosen local steps if each is admitted; no provider allowance is spent. If it asks a model for each decision, the sixth dispatched request exhausts the same allowance. (b) Work uses one proposal and one review, then the person makes two local corrections and Keep: two requests remain spent, local corrections create no provider calls, and Keep does not reset the four remaining requests. (c) Finish proposes two alternatives, reviews one, renders one revision and reviews it: three model-candidate attempts are consumed, with four provider requests in this example; the unused request allowance cannot create a fourth candidate. (d) Too Similar widens a local pair once under that explicit comparison activity; it spends no model requests. (e) A failed third model render exhausts attempts and returns the best checked earlier draft or an honest failure. Adding another allowance requires a new explicit agreement; pressing a mode does not do it.

Series trace: one model proposal and one review produce a kept example (two provider requests, one model-candidate attempt). The person reviews a 23-target local set. Nine drafts prepare successfully, target ten fails, then Stop leaves thirteen not started and zero target versions published. The old job retains that 9/1/13 partition and elapsed work. A fresh remaining review can select the failed target plus thirteen not started under a new named local-work allowance; the nine earlier checked drafts remain separately reviewable for exact Keep. Provider accounting remains two requests/one model candidate spent, with no new sharing or calls from preparing the set.

If measurement shows these defaults cannot produce useful behavior, change them with before/after cost and quality evidence in CP0 before qualifying Finish. Never make a loop pass by ignoring failed attempts or sacrificing mandatory final checking.

## 8. Proposed authority decision schedule

| Symbol | Decision scope | Must precede |
|---|---|---|
| CP-A | Owned continuous draft graphs, successive exact Keep, history/resource ownership, source reconciliation | Global-after-local/Keep execution |
| CP-B | Bounded exploration, derived-image sharing, separate involvement, limits/revocation/expiry | Automatic model refinement and standing covered requests |
| CP-C | Typed composed operations, reviewed segmentation/refinement/protection, spatial support and proof | Newly admitted operations/targets |
| CP-D | Explicit context influence, saved decisions/vetoes, deletion/fences and storage compatibility | New durable context writes/influence |
| CP-E | Detached series artifacts, final exact set publication, navigation lifetime and crash recovery | Draft-first series Finish |
| CP-F | Explicit manual demonstration as a bounded proposal input | Follow This Edit interpretation |

Numerical ADR allocation, **2026-09-06 implementation checkpoint**: root reconciled the registry through 0079, declined slots, program schedules and active CP authors; no competing CP reservation was found. The owner instructed “start implementation until you finish.” Root accepts the specified architecture under that authorization; actual product sharing, saving, targeting and Keep still require their explicit user actions. This committed schedule is the allocation authority.

| Symbol | Assigned ADR | Scope |
|---|---|---|
| CP-A | 0080 | Continuous owned graphs and exact successive Keep |
| CP-B | 0081 | Covered finite model exploration |
| CP-C | 0082 | Composed photographic operations and reviewed regions |
| CP-D | 0083 | Explicit context, schema compatibility and revocation |
| CP-E | 0084 | Detached series drafts and exact set publication |
| CP-F | 0085 | Explicit bounded manual demonstration |

Root authors/integrates the records with the corresponding packet owner and independent reviewer. Library schema **5**, store **creativeContinuity**, is reserved to CP12. Separate Jobs schema **5**, draft sidecar **seriesDrafts**, is reserved to CP14. Compatibility openers and verified rollback targets must precede positive writes; an unchanged v4 binary is not a supported downgrade.

Provider assistance uses only existing admitted agentic/browser or configured same-device companion transports. No standalone/hosted browser-provider escape hatch, new backend, arbitrary code executor, automatic cloud transfer or credentials in artifacts. A provider can author inert typed suggestions, never source identities, grants or publication evidence.

## 9. W0 decisions and later qualification register

CP00/root owns the W0 design/prototype disposition of every row, consulting the future packet owners below. W0 needs canonical examples, a bounded core-graph prototype, frozen interfaces and an explicit owner/join for unresolved proof. It does not require later production parsers, full loop timing or external evaluation to exist before CP01 starts. A disproven core assumption must be resolved before its consumers; an unqualified later capability stays gated at its named join.

| ID | Decision/proof required | Consulted / implementation owner | Later qualification evidence |
|---|---|---|---|
| D01 | Global/local/global algebra and native history | CP01 + CP02, independent reviewer | Actual render parity, two Keep commands, full Undo/Redo and failed allocation cases |
| D02 | Canonical namespaces, source/attempt/frame identities | CP01 | Strict parsers, fixtures and consumer API agreement |
| D03 | Reusable source and proof resource ownership | CP02/CP10 | Byte/object accounting, disposal and alias-mutation proof |
| D04 | Scope of initial composed operations/order | CP06 | Registry mapping and operation-specific proof matrix |
| D05 | Region polarity/protected reference | CP05 | Complement/feather equations and explicit UI-reference semantics |
| D06 | Mode transitions and limits | CP03/CP07/CP08 | State matrix, accounting examples, real bounded-work timing |
| D07 | Storage schema reservation and rollback target | CP12 | Current-version verification, compatibility build design and restore/erase plan |
| D08 | Series draft versus saved-version semantics | CP14 | Manifest/artifact/publication/recovery contract |
| D09 | Neutral Ask host and artifact capability gates | CP04/CP17 | Build-mode migration matrix; independently available routes preserved |
| D10 | Real-model/human study protocol and source consent | CP18 | W0 drafts tasks/metrics and records source eligibility; actual evaluation authorization and results gate W5/W6 quality claims, not local implementation |
| D11 | 12/24 MP and edited-graph admission | CP10/CP11 | Stage profile, exact proof strategy and explicit capability tiers |
| D12 | Manual demonstration limits | CP16 | Supported history-span interpretation; no implicit training or overwrite |

CP00 may resolve routine design choices under the owner's implementation instructions when execution is authorized. It must still record actual ADR acceptance and falsified assumptions. A resource/model/human blocker leaves the affected claim unverified; independent work continues without asking the user to reapprove already-authorized routine work.

Qualification joins: D01/D02/D03 core evidence at W1; D04/D05 at W2 (one-region foundation at W1); D06 at W3; D07 compatibility before any new positive writes and influence at W4; D08/D12 at W4; D09 per migrated route at W5; D10 quality at W5/W6; D11 S1/S2 at W3/W4 with S3's explicit disposition. The W0 handoff records these as qualified, scheduled or concretely blocked rather than claiming implementation proof from a design review.

## 10. Acceptance and handoff

CP00 reports baseline SHA, exact owned files, conflicts with this design, contract revision, symbolic/numeric ADR dispositions, graph/history proof, resource estimates versus measurements, provider accounting semantics and unresolved blockers. CP01 publishes a consumer fixture pack before UI/runtime/domain writers proceed. A downstream contract change returns to its sole owner and updates affected dependent fixtures before integration.

Planning verification is documentation/index/link/dependency review. Implementation contract verification includes strict parser boundaries, role/scope collisions, alias mutation, stale identities, source replacement, mismatched evidence, repeated grants, independent history oracle and exact native-frame checks. Full release gates live in [CP4](cp4-execution-and-verification.md).
