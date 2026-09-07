# CP4 — Parallel execution packets, acceptance and release runbook

**READ FIRST:** `AGENTS.md`, `PLAN.md`, [CP program](north-star-creative-partner.md), [CP0](cp0-contracts-and-decisions.md), then the relevant [experience](cp1-ask-experience.md), [runtime](cp2-runtime-and-capabilities.md) and [context/series](cp3-context-series-and-migration.md) sections. Follow [spec-authoring](../docs/agents/spec-authoring.md), [baseline triage](../docs/agents/verify-baseline.md), [e2e discipline](../docs/agents/e2e-discipline.md), [bundle audit](../docs/agents/bundle-audit.md) and [automation contracts](../docs/agents/automation-contracts.md).

This document is an implementation handoff, not completed work. Packet IDs CP00–CP19 differ from specification documents CP0–CP4. Every packet must falsify its assumptions, implement its whole mounted outcome, verify it, report deviations and hand off exact commits. Root reconciles shared interfaces, owns integration/PLAN/index status, and refuses completion claims without required evidence.

## 1. Execution rules and global ownership

1. Capture integration SHA, dirty state, worktree ownership, required dependency commits and current tests before dispatch. Preserve user work. Root remains focused on decisions, scheduling, integration and evidence.
2. One writer per isolated worktree. Branches use `codex/cp-<packet>-<slug>` from the verified dependency checkpoint. Do not share writable dependency caches; use an independent installation or APFS copy. Never start a second dev server over a sibling's writable `node_modules`.
3. Reuse the existing agent for follow-up in the same owned context. Parallelize ready, disjoint work and read-heavy verification. No agent exists merely to restate this plan. At most twenty children/two spawned levels; typical useful active count is 8–14.
4. The current session requests Astra. Execute packet responsibilities with actual Astra routing unless the owner changes that preference. Role names below describe responsibilities; do not falsely report a fixed custom profile if a generic Astra agent was used. A later explicit profile preference uses its real named role/tool route.
5. CP01 alone changes canonical schema/view/port files. CP19 alone changes pre-existing shared Workspace/Canvas/layout/store/build integration files except the explicit CP12/CP14/CP18 allocations below. A packet requesting a shared change supplies a patch/interface proposal to that owner. It does not edit behind the owner's back.
6. A packet's new leaf module remains owned by that packet during follow-up waves. CP19 imports/mounts it; integration does not grant permission for overlapping leaf edits. Existing engine/Library leaf exceptions are explicit below.
7. Root alone changes PLAN, CP schedule, central indices, ADR allocation, CHANGELOG and architecture contributor maps. Individual ADR text can be drafted by its assigned author after allocation, then integrated serially. User-visible product changes need CHANGELOG entries during implementation; this planning commit does not invent one.
8. Integration is serial. Independent builders may work concurrently from a frozen contract checkpoint; the earlier playbook's serial handoff rule applies to dependencies and shared integration, not a ban on the owner's requested independent worktrees. Do not treat a test run over a tree changing under it as evidence.
9. Do not weaken source pins, authority guards, coverage, numerical tolerance, test isolation or bundle ceilings to close a packet. Record causal baseline comparisons for failures.
10. No live provider calls, image uploads, external publication or deployment follow from a planning dispatch. Implementation authorization, per-use product consent and actual evaluation-image/request authorization are different. Prepare reviewable work before any genuinely required final approval.

### Shared-file allocation

| Boundary | Sole writer | What leaf packets provide |
|---|---|---|
| New `creativePartner/assignmentTypes`, validation/canonical/events/view/ports | CP01 | Schema/API deltas and contract fixtures |
| Existing `AgentRunWorkspace`, `CreativeSessionExperience`, `CanvasView`, `creativeSessionCanvasHost`, canvas ports/hooks | CP19 | Focused adapters and integration instructions |
| Existing AppShell/MenuBar/AgentWorkspaceShell/layout store/ProjectDetail/Hub/automation host | CP19 | CP04/13/15/17 controlled components and route maps |
| Existing Compositor/raw GL adapters | CP19; CP10 supplies reviewed patch | CP10 owned new tile/preview modules, parity and lifecycle evidence |
| Existing Library DB/version/cleanup, example storage and combined quota | CP12 | CP13 view contracts; CP14 draft-storage requirements |
| Existing Jobs schemas/restore/execution shared modules | CP14 | CP15 projections/UI; CP12 common Library transactions via its owner |
| Existing operation registry/shaders/parity/manifest/build config | CP19 | CP06 mapping/proof/parity decisions; CP10 backend requirements |
| Existing canonical browser/artifact files and configurations | CP18 | Packet test requirements; disjoint new tests where assigned |
| PLAN, CP/index/ADR allocation, changelog/architecture | Root/CP19 | Verified packet reports |

File movement is not part of the default work. If needed, first inspect history/deliberate residency and source readers/pins, then follow the moving-files playbook. Do not begin by splitting the Workspace against ADR 0068.

Before any production writer starts, W0 publishes a concrete path-to-owner manifest for new modules and every touched existing file. The subsystem table is the reservation policy, not a substitute for that manifest. Unlisted existing files default to CP19 until explicitly reassigned. Include exact CP12 Library paths, CP14 Jobs paths and CP18 browser/config paths. Separate CP10's microbenchmark/performance harness files from CP18's independent corpus and release benchmark files. A reassignment is recorded before either writer edits; no duplicate ownership is permitted.

## 2. Packet dependency table

| Packet | Responsibility | Earliest useful start | Required join |
|---|---|---|---|
| CP00 | Contract/architecture proof and decision reconciliation | W0 | Frozen CP contract revision and applicable ADR dispositions |
| CP01 | Canonical schemas/graphs/ports | CP00 proof outcomes | CP02/03/04/05/06 consumer fixture pack |
| CP02 | Native detached resources, exact proof and publication adapter | CP01 | W1 real continuous local Keep/history |
| CP03 | Assignment lifecycle, interruption, modes and scheduler | CP01; loop later CP07/08 | W1 lifecycle; W3 bounded mode behavior |
| CP04 | Ask frame/composer/modes/decision presentation | CP01 view contract | W1 pilot; W3 complete modes |
| CP05 | Detached region matching/refinement/protection | CP01; native join CP02 | W2 successive regions and spatial proof |
| CP06 | Intent, capability registry and composed operations | CP06-A compiler after CP01 alongside CP02; CP06-B after W1 | W1 exposure/temperature derivation; W2 expanded vocabulary |
| CP07 | Provider adapter and covered exploration | CP01; CP-B before loops | W2 explicit model use; W3 covered requests |
| CP08 | Clause evidence, completion and bounded revision policy | CP01; loop CP03/06/07 | W3 truthful Finish/partial/no-change |
| CP09 | Visual comparisons, attribute borrowing and vetoes | CP01/06 plus CP02 render port | W2 local probes; W3 richer composed choice |
| CP10 | Latency, streaming proof and large photos | W0 profiling; implementation CP01/02 | W3/W4 resource-qualified S1 |
| CP11 | Existing-graph admission and preservation | W0 discovery; CP01/02/06 | W3/W4 S2 and explicit S3 proof |
| CP12 | Context storage compatibility/migration/deletion | W0 schema review; CP-D before new writes | W2 rollback foundation; W4 durable context |
| CP13 | Context/return UI and influence provenance | CP01/12; live join CP03/04/09 and W4 consumer follow-ups | W4 save/reopen/reuse/delete with authoritative influence |
| CP14 | Series artifacts/runtime/set publication/recovery | CP01; native draft CP02/06; CP-E | W4 genuine draft-first series |
| CP15 | Activity and series-review presentation | CP01/14 projection contract | W4 runtime-backed navigation/review |
| CP16 | Explicit manual demonstration | CP01/03/06/11; CP-F | W4 supported demonstration/reconciliation |
| CP17 | Workflow migration and artifact defaults | CP04; each route's domain join | W5 per-route retirement parity |
| CP18 | Independent verification, benchmarks and user evaluation | W0 | Every wave and W6 evidence ledger |
| CP19 | Shared integration, release and operator handoff | W0 coordination; staged merges | All mounted joins and final status |

Only dependency-ready work may write production consumers. UI builders can develop controlled components against the frozen fixture pack before native wiring; those components are not complete until mounted through CP19 and verified against actual behavior.

## 3. Dispatchable work packets

### CP00 — Architecture, contracts and proof checkpoint

**Role:** architect with independent reviewer/verifier. **Owned output:** CP0 decision/proof amendments through root; isolated experiments and evidence. No broad production rewrite. Inspect current source pins, active authors, source masks, graph/history and registry assumptions before proposing APIs.

Prove global/local/global derivation, two native Keeps/Undo/Redo, resource ownership/aliasing and source-reconciliation semantics. Coordinate CP10 stage profiling, CP11 graph inventory, CP12 schema reservation and CP18 current public-UI baseline. Allocate numeric ADRs only through the root's reconciled schedule, then record actual acceptance/disposition before dependent authority implementation.

**Acceptance:** D01–D12 each has a W0 design/prototype disposition, later qualification owner and blocking join; no competing schema/identity; a minimal native graph experiment proves or concretely falsifies the core continuation. Later production parsers, full loop timing and external evaluation are not prerequisites for starting CP01/local work. **Handoff:** contract revision, exact source/experiment SHA, concrete path-to-owner manifest, consumer fixtures required, accepted versus proposed decisions, numerical limits requiring qualification and remaining blocked packets.

### CP01 — Canonical assignment and graph contracts

**Role:** builder/architect. **Own:** new public schema/canonical/validation/events/view/ports under `src/lib/automation/agent/creativePartner/`; related pure tests. **Dependencies:** CP00 graph/identity decisions. No UI, live grants, Library or Canvas edits.

Implement strict records from CP0, canonical digest material, clause support versus assessment, graph/source/anchor identities, source-tier descriptors, region/reference/polarity, attempt/settlement and per-route publication meaning. Prepare representative readonly UI fixtures for every CP1 state. Keep old V1 contracts unchanged; adapters require explicit versions.

**Acceptance:** reject malformed/out-of-bound/unknown/duplicate identities, no serializable grant, exact canonical order and stable revision semantics; examples cover partial/unresolved, manual drift, overlapping regions, no-change and series count partitions. **Handoff:** API signatures/fixtures plus protocol change log; all downstream schema changes return here.

### CP02 — Detached native graph, proof and Keep

**Role:** builder with verifier/reviewer. **Own:** new CP candidate resource/proof/publication adapter modules and tests; shared Canvas integration goes to CP19. **Dependencies:** CP01 and CP-A acceptance.

Prepare detached editable documents/resources using CP06-A's pure owned-graph compiler; bind exact shown final frame and independent proof; adapt the current checked publication kernel. CP02 ports and CP06-A derivation develop in parallel after CP01, then join CP05's one-region foundation before W1 acceptance. Retain original source, full owned graph and current commit anchor. Preserve unowned inputs and every resource needed for native history. Reconcile stopped/committed/uncertain settlement.

**Acceptance:** global → local → Keep → global → Keep with exactly two native commands; cancel adds none; double grant rejected; two Undo/Redo exact frames; real RGBA16F/RGBA8; source drift, alias mutation, context loss and each allocation-failure point. No partial layer/history publication. **Handoff:** native command/resource receipts, graph matrix, proof equations, failure state and CP10 reusable ownership seam.

### CP03 — Runtime, steering and involvement scheduler

**Role:** builder. **Own:** new coordinator/reducer/scheduler/interruption/accounting composition under `src/automationRuntime/creativePartner/`, plus pure policy modules not reserved by CP01/08. **Dependencies:** CP01; CP02 native ports for local join; CP07/08 and CP-B for automatic model stages.

Implement orthogonal source/execution/publication/view state, latest successor, separate dismiss/pause/stop, manual reconciliation, navigation lifetime and covered continuation. In W1 support local steering; in W3 consume evaluation/policy and provider ports for distinct modes. Private publication remains outside the general runtime interface.

**Acceptance:** every CP0 switching state both directions; mode can release already-covered pending work but cannot start idle/stopped work or renew allowance; budget ledger survives Keep/Stop/Ask collapse-reopen, and full reload never restores execution authority; Guide decisions remain detached; Stop-raced commit truthful; late work cannot replace newer frame; one successor after proven Keep only; recovery blocks. W4 follow-up consumes authoritative context revisions and invalidates affected attempts before dispatch/installation/continuation. **Handoff:** state traces with attempt/source/counter correlation and exact action-availability view fixtures.

### CP04 — Ask shell and main experience

**Role:** builder with UX reviewer. **Own:** new Ask frame/header/composer/conversation/decision/mode/progress/copy leaf modules; CP19 changes existing shell/layout/nav. **Dependencies:** CP01 view fixtures, CP1 experience; mounted gate depends on CP02/03.

Implement no-photo intake, scope, interpretation display, editable busy composer, clear final result/partial states, Context/Activity slots and manual-tool return. Reuse existing responsive/focus/peek semantics, never a second runtime. Mode options appear only when their behaviors are qualified.

**Acceptance:** CP1 journeys at desktop/phone/keyboard/IME/zoom; no remount state loss; one current decision, no hidden Stop; all primary unavailable states explained; global-local-Keep-global flow actually mounted. **Handoff:** screenshots and actual interaction receipts, focus map, copy imports, measured layout limits and unresolved usability issues.

### CP05 — Reviewed areas and protection

**Role:** builder with spatial verifier. **Own:** new CP region-admission/refinement/polarity modules and controlled overlay/candidate components; pure reuse adapters for local segmentation. CP19 owns existing Canvas/selection-host edits. **Dependencies:** CP01/02 and CP-C.

Bridge ordinary candidate algorithms through detached mask acceptance; one Use This Area gesture; optional local match; provisional brush/keyboard refinement. Preserve prior treatment masks when targeting another area. Bind one protected appearance and its exact/feather support. W1 qualifies one area; W2 final envelope admits successive areas within CP0 limits.

**Acceptance:** ring/matcher/refinement cannot mutate ordinary selection/history; mouse/touch/keyboard region journey; late inference and mask alias refused; face-area Keep → protect → sky targeting preserves earlier work; complement corruption blocks Keep; same precision on actual fallback. **Handoff:** source/mask/reference lifecycle, sampling-versus-output guarantees, capacity behavior and stale-geometry disposition.

### CP06 — Intent and composed photographic capability

**Role:** builder. **Own:** CP intent compiler, capability-release table, treatment catalog/mapping and graph derivation leaf modules. CP01 owns canonical schema; CP19 owns registry/shader/manifest integration. **Dependencies:** CP06-A starts after CP01 alongside CP02; CP06-B consumes W1 native qualification; CP05 joins regional forms; CP-C precedes new operation/scope semantics.

**CP06-A, W1:** implement the exposure/temperature owned-graph compiler, units/order and absolute-slot replacement against CP01's frozen representation. CP02 consumes it through the pure port; W1 completion joins CP02 resources, CP05 one-region foundation and CP19 mounting. **CP06-B, W2:** expand to CP2's complete seven-op staged vocabulary, guided/unsupported clauses and model-to-inert-brief admission. No hidden provider fallback. Unknown aesthetic language must not become warmth by default. Classify actual command parity if any command changes; do not use the generic bridge. **W4 follow-up:** consume CP12's current context manifest as supported/unresolved clauses with provenance; never silently use deleted or incompatible context.

**Acceptance:** every capability-table row has faithful result class; all proposed values map exactly; independent order/parity/render tests; multiple clauses stay accounted after partial Keep; owned slots replace without drift; each regional/spatial form has its own proof and source-tier gate. **Handoff:** operation×scope×source×artifact matrix, sample natural requests, tested limits and explicit unserved capability.

### CP07 — Provider adapter and exploration coverage

**Role:** builder with security reviewer. **Own:** new CP provider request/response/coverage/accounting adapters and controlled sharing-review leaf component/copy. Existing transport/key/store/build hosts remain their owners. **Dependencies:** CP01; CP-B before multi-turn execution; CP03/08 for loop join.

Prepare exact admitted source/reference/derived image parts, request schema and recipient review. Consume a private covered capability without reusing old one-turn semantics. Apply six-request allowance and per-request local admission; no automatic fallback or refund of dispatched failures. Scope changes require relevant fresh review.

**Acceptance:** no call before explicit authorized Send; cancellation/expiry/refusal budgets correct; changed references/recipient/source scope refuse; local edits spend no model calls and mode changes create/reset no allowance; a covered stage released by reduced involvement consumes the normal request counter; keys never enter artifacts/receipts; all late responses inert. W4 follow-up checks CP12's authoritative context revision immediately before request dispatch. **Handoff:** request-by-request ledger, payload digests, privacy/build matrix and actual mock versus live evidence distinction.

### CP08 — Evidence, completeness and bounded revision

**Role:** builder/architect with independent quality reviewer. **Own:** CP evidence projection, semantic-review admission, completion and revision-selection policy modules. CP03 owns runtime loop; CP06 graph edits. **Dependencies:** CP01/06; CP07 for semantic review; CP-B for automatic revision.

Keep hard proof, technical diagnostics, semantic observations and human decisions distinct. Every required clause has a current disposition. Recommend one result; choose one supported revision only for a named unmet clause within budget. Retain best valid candidate; allow no-change and partial completion. W4 follow-up reprojects completeness/evidence after context revision; obsolete influence cannot retain a current success judgment.

**Acceptance:** optimistic model cannot override failed proof; missing evidence never pass; unserved clauses remain partial in Ask/Activity after Keep; duplicate/non-improving/constraint-threatening work stops; no automatic Keep; one automatic revision cap proven. **Handoff:** deterministic adversarial cases, semantic input isolation, stop taxonomy, benchmark limitations and evidence requirements per claim.

### CP09 — Visual decisions, borrowing and vetoes

**Role:** builder plus UX reviewer. **Own:** CP taste-experiment/decision/attribute/veto leaf modules and controlled comparison UI/copy. **Dependencies:** CP01/02/06; CP05 for later regional borrowing. Existing provider diversity gate unchanged.

Implement optional real local A/B probes, favorite, Neither/Too Similar semantics, up to three answered questions, revisiting decisions, compatible warmth/exposure borrowing and one confirmed veto counterexample. Later composed alternatives must express meaningful supported priorities, not merely renamed scalar strengths.

**Acceptance:** identical held coordinates and actual-frame distinction; bounded slots/scratch; source-change/cancel safety; side-by-side and phone A/B same framing; viewing not choosing; no History until Keep; no permanent preference from rejection; contradiction handling. **Handoff:** comparison corpus, direction-attribution tests, comprehension/quality evidence and unsupported semantic borrowing.

### CP10 — Responsive preview, streaming proof and source scale

**Role:** engine builder with independent numerical/resource verifier. **Own:** new CP preview scheduler port implementation, engine tile/readback helpers, streamed proof/buffer/cache modules and performance harness; CP19 edits existing Compositor/host, CP01 canonical ports. **Dependencies:** W0 profile; CP01/02 ownership; CP06 operation footprint.

Qualify progressive draft versus exact settle, complete tile coverage, immutable carriers, cancellation, byte-counted cache and 12/24 MP S1 pointwise path. Preserve current proof oracle/fences. Tiled readback alone is insufficient if whole-frame clones remain. Spatial operations need independent halos/seams.

**Acceptance:** S0 timing targets or explicitly reported misses; S1 full-resolution edit/proof/Keep/history on declared hardware; complete pixel coverage, no alias mutation; all partial allocation cleanup; twenty cycles stable; no unchanged budget silently raised. **Handoff:** all raw timing samples, backend/extensions, accounted versus measured memory, supported dimension/operation matrix, exact resource regression comparison.

### CP11 — Already-edited source admission

**Role:** architect/builder. **Own:** CP existing-graph classifier, immutable input adapters and compatibility tests; CP06 owned graph compiler interface, CP19 legacy admission adapters. **Dependencies:** CP01/02/06; large graph join CP10.

Qualify S2 enumerated existing single-raster pointwise stacks and specific S3 normal-composited raster/mask topology. Preserve unowned nodes, order, disabled/opacity state and alpha semantics. Whole-photo draft may preview a composite but cannot publish a flattened substitute. Explain unsupported topology before expensive work.

**Acceptance:** named admitted/refused graph fixtures; source/resource identity and native history; manual edit during pending draft preserved; owned slots don't absorb foreign nodes; exact render/editability on qualified sizes/backends. **Handoff:** explicit graph matrix and failed feasibility cases. If S3 cannot be admitted, it remains unresolved until root records a scope decision; no generic multilayer claim.

### CP12 — Storage compatibility and explicit context data

**Role:** data-engineer responsibility. **Own:** existing Library database version/upgrade, creative metadata storage, combined quotas, project deletion/erase/fences and new CP context storage modules/tests. **Dependencies:** CP-D disposition and reserved schema; consume CP01 inert context types.

Ship compatible opener/cleanup/accounting before positive writes. Reuse existing standing brief/examples; additive sidecar, read-only legacy projection, no raw conversation. Save/delete transactionally across membership and old/new stores. Own context-manifest construction and authoritative revision/revocation read-port implementations against CP01 types. Support revocation, quota, late writes and cross-tab authoritative revalidation; join the named consumers below before declaring influence delivered.

**Acceptance:** legacy upgrade and documented rollback foundation; exact count/byte races; abort/corrupt/missing source; save/reopen/delete and Undo withdrawal; successful erase leaves no influence; failed durable revocation not reported successful. **Handoff:** migration/backfill/retention policy, rollback SHA, storage ledger, zero-authority hydration and provider/cloud exclusion.

### CP13 — Project context and return experience

**Role:** builder with UX reviewer. **Own:** named-direction save, preference/veto save, Context/return cards, provenance and copy leaf modules; CP19 mounts ProjectDetail/Ask. **Dependencies:** CP01/12; live preview CP03/04; comparison evidence CP09.

Implement explicit scope, named supported properties, saved unresolved decisions, Start Fresh and queue-preserving return. Reflect deletion/currentness from CP12/03 ports; CP13 presents influence and its provenance but does not own planner/execution invalidation. Existing brief editor remains canonical. Keep alone never teaches. Mounted acceptance waits for the W4 context-consumer join.

**Acceptance:** save→reopen→inspect→fresh preview; explicit edit/project comprehension; no auto request or execution after reload; missing references/contradictions/quota remain actionable; stored context removal affects future proposals and leaves kept pixels untouched. **Handoff:** exact UI/storage state map, mobile/keyboard receipts and influence provenance.

### CP14 — Series contracts, artifacts and lifetime

**Role:** builder/data-engineer responsibility with recovery reviewer. **Own:** CP series intent/manifest/group/patch/artifact/runtime modules; explicitly existing Jobs schema/restore/continuation adapters. CP12 writes shared Library integration, CP19 shared Workspace/Canvas mounts. **Dependencies:** CP01/02/06 and CP-E; CP10/11 tier qualification consumed, not assumed.

Retain truthful legacy Apply behavior; implement new Prepare Series Drafts leaving sources unchanged and final Keep exact selected drafts. Extend three confirmed lighting groups, neutral patch, full scope/outcome partition and runtime lifetime across UI navigation. Retain lightweight drafts under measured admission and reconcile each target commit. Implement CP0's distinct set-wide model and finite deterministic target accounting; the initial local adaptation path creates no per-target provider loop. Expose elapsed/counter truth, failed-attempt costs and exact rebuild admission.

**Acceptance:** 0/1/23/overflow, exclusions/no-change/failed/unavailable/uncertain all counted; actual rehearsal; exact set/source drift; CP0's 9-ready/1-failed/13-not-started trace with Stop/fresh remaining review and unchanged provider spend; Stop mid-prepare/commit; fresh remaining review preserves old job; no later-manual-head overwrite; durable crash recovery. **Handoff:** artifact retention/cleanup, publication/verdict semantics, complete ledgers, recovery/rollback and qualified adaptation limits.

### CP15 — Series review and Activity

**Role:** builder with UX reviewer. **Own:** controlled Series contact sheet/group/neutral picker/result review and Activity projections/components/copy; CP19 mounts existing Jobs/Hub hosts. **Dependencies:** CP14 frozen view/intent ports; ongoing work promise waits for CP14 runtime lifetime.

Show all considered targets, factual counts, reviewed set consequences and helpful exceptions. Activity shows attention/current/parked/completed and preserves native History semantics. Provide accessible equivalent group movement/rectangle selection, lazy full-image comparison and exact Put Back UI.

**Acceptance:** desktop/390px real scope→group→patch→rehearse→subset→Keep→Activity→Stop/remaining journey; status cardinality correct; incomplete/partial retained; no hidden failures; view navigation does not create authority or lose work. **Handoff:** real UI/ledger parity, focus/keyboard/touch evidence, route action semantics and lifecycle dependencies.

### CP16 — Follow This Edit

**Role:** builder/architect. **Own:** CP explicit demonstration records, history-span classifier, supported typed interpretation and controlled preview UI. CP19 wires editor handoff. **Dependencies:** CP01/03/06/11 and CP-F.

Admit an explicitly chosen settled manual change, initially supported effect-value edits. Show proposed interpretation and a new draft. Unsupported brush/heal/complex graph demonstrations remain references/guided clauses. Neither ordinary edits nor explanation requests train preferences.

**Acceptance:** manual original retained through proposal/reject/Stop; source/Undo drift invalidates old span; no automatic capture/share/persist from normal editing; supported inferred typed update is inspectable and exact; user chooses whether to save it. **Handoff:** supported demonstration matrix, before/after evidence, provenance and explicit refusal behavior.

### CP17 — Navigation migration and artifact defaults

**Role:** builder with UX reviewer. **Own:** inert route adapters/compatibility map and retirement tests; CP19 edits central navigation/shell/flags. **Dependencies:** CP04 plus each migrated domain's exact join.

Migrate per CP3, retaining old workflows under compatible fallback until parity. Ask must not be Agent-gated when replacing independently available Studio/project routes. Preserve IDs/deep links/recipes, accurate Keep/Create/Apply/verdict language, optional residency and offline outcomes.

**Acceptance:** each old route's complete public-UI behavior/cancel/recovery exists in each affected build; no orphan action, duplicate primary Ask or hidden essential workflow; source absence/privacy and artifact tests pass. **Handoff:** route×artifact matrix with evidence per row and explicit unretired routes.

### CP18 — Independent proof, performance and user quality

**Role:** verifier, reviewer and UX-reviewer responsibilities partitioned into read-only/disjoint evidence work. **Own:** central browser/artifact configs/spec integration, independent CP acceptance suite, baseline/corpus/benchmark/study protocols and receipts. Product fixes return to owners.

Begin W0 with current public-UI tasks, collection inventory, documented expected failures and historical/current distinction. Develop numerical/race/source/proof adversaries, licensed/authorized real-photo tasks and held-out study protocol. Run quiet frozen qualification, never benchmark while large suites or writers compete.

**Acceptance:** all gates below have exact commits/commands/outcomes; no uncollected tests; negative mutations prove critical stale/preservation/authority fences; model mocks separated from live quality and human evidence; full failed/unchanged/excluded outcome accounting. **Handoff:** release evidence ledger, limitations and red items with owning packet.

### CP19 — Integration, release and handoff

**Role:** root integration owner; may delegate read-only review. **Own:** shared integration files except the explicit CP12/CP14/CP18 exceptions, planning/status/indices, accepted ADR integration, changelog and central release. The W0 exact path manifest governs; unlisted existing files default to CP19. No parallel writer touches this checkout.

Merge verified dependency commits in order, reconcile type changes through CP01, mount every packet through actual production entry, run frozen wave gates and repair through sole owners. W4 wires CP12's authoritative context check into the private publication boundary and proves revocation cannot race through Keep. Preserve unrelated changes and prior expected failures; never call a planned/test-only/dormant module delivered.

**Acceptance:** required packets and source tiers have truthful dispositions; UX journeys and artifacts match; rollback defined; final gates green or explicit unresolved blocker without false completion. Record no push/deploy unless actually authorized/executed. **Handoff:** exact SHA, branch/dirty/publish state, user-facing changes, test/performance/quality proof, remaining limits and operator instructions.

## 4. First dispatch and merge queues

**W0 first dispatch:** CP00 architect for graph/history, CP18 verifier for current mounted journeys, CP10 resource profiler, CP11 graph inventory, CP12 schema/rollback analyst, and two independent UX/authority reviewers. These can all be read-heavy or isolated bounded experiments. Root records W0 design/prototype dispositions for D01–D12, later proof owners/joins and the exact path manifest before production builders; this does not require later implementation or unavailable external evaluation evidence to exist already.

**W1 launch:** CP01 schema/fixture pack merges first. Then CP02 native ports, CP06-A pure compiler, CP03 lifecycle and CP04 controlled UI build in parallel. CP05 starts detached region helpers after its port is frozen. CP18 builds independent acceptance fixtures. The explicit join is CP01 → CP02 ports + CP06-A derivation → CP05 one-region integration → CP19 real Canvas mount → W1 native/experience acceptance. CP02 never duplicates CP06's compiler. No structural-only green as a user-experience gate.

**W2/W3:** CP06-B/05/07/08/09 own disjoint new modules. CP03 alone composes loop policy; CP07 never mutates coordinator state directly. CP10/11 have separate resource/graph modules but all existing Canvas/Compositor edits go through CP19. CP12 compatibility can land without enabling influence.

**W4:** CP12/13 context, CP14/15 series/Activity and CP16 demonstration proceed against fixed shared contracts. CP14 proposes Library transaction requirements to CP12; neither both edits the DB. CP15 cannot promise navigation lifetime before CP14 proves it.

**Required W4 context-consumer join:** CP12 constructs manifests and implements authoritative revision/revocation reads; CP06 consumes supported/unresolved context with provenance; CP03 invalidates affected attempts before continuation/installation; CP07 revalidates before dispatch; CP08 withdraws stale judgments; CP19 revalidates at private publication. CP13 presents this actual state. Schedule follow-up work with those existing owners; storage/UI alone do not complete context. CP18 independently deletes context in another tab during planning, rendering and Keep and checks truthful settlement/withdrawal.

**W5/W6:** stop feature expansion, integrate remaining route parity and measured fixes, freeze source and run central evidence. A discovered product defect returns to its owner; subsequent verification reruns only the affected gates plus final aggregate gates required by the changed surface.

If a dependency fails, keep independent ready work progressing. Do not create duplicate writers or silently substitute a weaker implementation. Post a short root update explaining the user-visible implication and next proof.

## 5. Required verification families

### Packet and wave gates

Each implementation packet runs focused meaningful unit/contract/parity tests, typechecking and relevant lint. Behavioral changes require real mounted evidence appropriate to their risk; source readers alone do not prove interaction. Keep tests independent of implementation and use copy constants, not duplicated sentences.

At each integrated milestone W1–W5, freeze the tree and run `npm run verify` (typing/scripts/lint/imports/docs/UI/parity/automation/artifact/readiness/build), the full unit corpus or qualified full coverage equivalent required by session hygiene, and affected public-UI browser paths. One root-scheduled corpus run satisfies all packets at that checkpoint; do not have every leaf repeat it. New changes/failures determine repeats.

At W6 run the complete release sequence on frozen production source:

```sh
npm run verify:full
npm run test:e2e:agent-run:shipped
npm run test:e2e:agent-run:agentic
npm run agentic:inspect:dist
```

Use the repository's required agentic build-mode environment when inspecting its artifact; verify exact script/config behavior at dispatch. Build/inspect hosted in a clean environment with only hosted mode enabled when changed source affects hosted routing. Restore/rebuild the final intended standalone artifact afterward and run its privacy/bundle inspection. Do not run competing build commands over the same `dist` or live worktree.

`verify:full` already includes full coverage and both main browser suites; do not repeat ordinary full Vitest solely to satisfy the same gate. Existing suite outcome counts are baseline evidence to discover, not hardcoded forever. The prior marked Agent adjustment-layer authoring failure remains separately identified unless actually repaired and verified.

### Collection and routes

Suggested new Agent browser names use `<topic>.agent-run.browser.spec.ts`, such as `cp-continuity.agent-run.browser.spec.ts`; editor-native canaries use the actual current editor suffix. Shipped/agentic canonical specs/config are CP18-owned. Every new spec must appear in `playwright --list` for the intended project before running. Never invent project names or assume a file ran because the suite was green.

```sh
npx playwright test --config=playwright.agent.config.ts --list
npx playwright test --config=playwright.config.ts --list
npx playwright test --config=playwright.shipped-agent-run.config.ts --list
npx playwright test --config=playwright.agentic.config.ts --list
```

Use fresh browser contexts and actual pointer/keyboard/touch actions through displayed UI. Do not rely only on direct handler invocation, preloaded mocked view state or screenshot equality contaminated by moving chrome. Observe actual document/layer/history/source/resource evidence and verify relevant visible canvas bounds.

### Must-prove integrity matrix

| Family | Required proof |
|---|---|
| Continuity/history | Global/local/global and successive areas; one native command per Keep; exact Undo/Redo; unkept draft adds none |
| Intent/capability | Natural paraphrases, short replies, partial/unsupported clauses, explicit local/model routing, no capability-by-command-name inference |
| Modes | All CP0 states, both directions, hidden-label behavioral distinction, no grant/counter change from cadence |
| Concurrency | A/B/C reversed completion, late provider/evaluation, queued Keep successor, Stop at every stage, no duplicate publication |
| Source/protection | Manual edit/Undo/Redo, stale display/reference/mask/resource, alias mutation, feather/zero-support/HDR/RGBA8 correctness |
| Resources | Partial allocation, context loss, immutable tile coverage, buffers/cache/session/history bounds, repeated lifecycle drain |
| Storage | Version compatibility, quota races, transaction abort, revocation/late writes, cross-tab stale reads, erase and rollback |
| Series | Full scope partition, exact selected subset, no-op/excluded/failure/uncertain, source/anchor drift, Stop and fresh remaining |
| Migration/artifact | Complete old route parity, Agent-disabled independent routes, standalone/hosted/agentic transport absence/presence, offline lazy-load behavior |

Critical negative mutations should make tests fail: accept stale frame, drop protected-channel comparison, omit a tile, reuse grant, install late candidate, reset spent counters on mode/Stop, accept changed set head, ignore context tombstone. A surviving mutant is evidence of a test gap and must be reported.

## 6. Performance and actual creative quality

CP10/18 measure acknowledgement, progressive frame and exact settlement separately on named hardware/backend; distinguish GPU accounting, CPU allocations and process/VRAM observations. Use matched baseline/candidate fixtures, all samples and quiet runs. Current historical timings are not new evidence. Declare source tier, operation, precision, max dimensions, history/session load and browser.

Prepare development and held-out licensed/consented real-photo sets early. Proposed pilot: 8–12 participants across novice/experienced workflows, with at least two independent expert reviewers for output assessment. This is a usability/pilot sample, not a claim of population-level statistical proof. Estimate variance then preregister held-out sample size and success criteria before the final model/catalog is scored.

Tasks include participant-authored mixed-light, flat-tone and excessive-detail requests; non-warmth portrait/window tradeoff; continuous global/local/Keep corrections; second region/protection; Neither twice; Too Similar; attribute borrowing; unsupported clause; manual-tool return; Follow This Edit; mode switching; interruption; save/reopen/delete preference; series with all outcome classes.

Compare current product, relevant simple presets, CP output and expert edit where available. Randomize and hide provenance; include originals and briefs. Human owner preference, expert technical defects and mechanical preservation are separate outcomes. Record ties/disagreements/refusals/failed cases rather than discarding them.

Primary metrics: time to first worthwhile result, time to accepted result, reformulations/clarifications, meaningful decisions, one-correction success, preference over original/preset, brief fulfillment, protected-detail failures, severe artifacts, abandonment and rework after Keep. Mode labels hidden during one task must yield identifiable behavior, not just different copy.

Proposed UX comprehension gate: at least 80% correctly understand preview versus Keep, involvement stopping behavior and assignment versus project scope; publish denominator/uncertainty and investigate every critical misunderstanding. Any observed severe unauthorized publication/sharing or destroyed protected data is blocking regardless of averages. Human aesthetic acceptance is not inferred from the technical gate.

Add a new versioned task-specific benchmark for recommendation-first and no-change tasks; do not weaken the existing 12-case benchmark to fit a new definition. `npm run design:eval` remains deterministic conformance evidence only. Real-model runs need exact allowed commands, bounded authorized requests and eligible image sources; no broad billed alias/CI/provider fallback. If those inputs are unavailable, mark that evidence pending instead of calling the creative claim verified.

## 7. Dispatch prompt and closing report

Each dispatch includes this filled template:

> Implement CPxx at `<worktree>` from verified `<dependency SHA>`. Read AGENTS, PLAN, CP program, CP0 and your packet first. Own `<exact paths>` only; you are not alone in the codebase, do not revert others' work, and adapt to dependency changes. Shared-host changes go to CP19; schemas go to CP01. Falsify the named assumptions before coding. Deliver `<observable journey>` through the frozen ports. Run `<focused commands>` and collect `<native/UI evidence>`. No unapproved provider calls or publication. Report outcome, exact commit/files, test commands/counts, deviations, resource/authority/UX evidence and remaining unknowns. Do not declare a component complete before its required mounted join.

Root closeout records for every packet: planned/active/integrated/verified/blocked; exact commits; files; contract/ADR revision; current supported capability matrix; UX/native/artifact/performance/quality evidence; outstanding decisions; rollback; repository clean/dirty and remote publish state. No stage status silently substitutes for another.

## 8. Planning-only verification

This prose round changes six new indexed specifications, the `.codex` index and PLAN. Run `npm run docs:check`, `git diff --check`, local-link checks including these `.codex` files, a CP00–CP19 coverage/dependency DAG check, and independent contradiction/ownership review. No product tests or provider calls are necessary to claim the plan written; they remain mandatory at the implementation gates above.

Do not mark CP implementation started or complete because these documents are committed. The first execution step is the bounded W0 dispatch described above.
