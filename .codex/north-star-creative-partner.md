# Creative Partner — CP program and wave schedule

**READ FIRST:** `AGENTS.md`, `PLAN.md`, [spec-authoring](../docs/agents/spec-authoring.md), then this program and the specification for the assigned packet.

**Status, 2026-09-06:** detailed implementation plan; product implementation has not started. The owner accepted the creative-partner direction and requested detailed UI/UX planning with parallel agents and waves. Twelve returning Astra specialists developed the engineering/experience packets after the fourteen-agent design audit. The integrating root reconciled their contracts. Planning baseline is clean `main` at `29f2682e`; planning branch is `codex/creative-partner-plan`. None of this prose, an interactive mockup, or prior CC test evidence establishes new CP runtime behavior, accepted new authority, creative quality, or deployment.

**Implementation started, 2026-09-06:** the owner authorized completion of the program. The [execution ledger](cp-execution-ledger.md) supersedes historical planning-only status. Root integration is `/private/tmp/creative-partner` on `codex/creative-partner`, based on `3e291cfe`. CP0 assigns CP-A–F to ADRs 0080–0085.

## 1. Product promise and definition of done

**You can keep shaping the result without starting over, and choose how much of the creative work to delegate.** Ask follows the photograph and the assignment. The agent develops detached editable drafts; one exact Keep publishes the selected result. A selected mode controls creative participation. Task scope, provider sharing and publication have distinct meanings.

The complete CP program must deliver:

1. One persistent Ask experience with truthful capability routing, useful local work and separately reviewed model assistance.
2. Global → local → Keep → global continuation, repeated Keep and native Undo/Redo, with manual-edit reconciliation and no cumulative parameter drift.
3. Three observably different involvement choices: Guide Me, Work With Me (default), Finish for Me (a finished editable draft for final Keep).
4. A composed photographic vocabulary, reviewed region selection/refinement/protection, visible constraints and correct partial/unsupported outcomes.
5. Actual visual preference comparisons, exact supported attribute borrowing, veto examples and bounded refinement.
6. Responsive draft rendering, exhaustive final checks, and declared qualification of ordinary camera photographs and an explicit existing-graph subset.
7. Named project directions, inspectable scoped preferences, return context, durable deletion and rollback-compatible storage.
8. Reviewed series preparation, a genuine draft-first final-Keep path, complete per-photo outcomes and Activity review.
9. An explicit manual demonstration route for supported owned adjustments; unsupported demonstrations remain references or guided work.
10. Migration of competing entry points after workflow parity, artifact/privacy/bundle gates, and a separate human/real-model evidence report.

Do not call the program complete after improving warmth synonyms or mounting an unused scheduler. Every required packet has an observable user journey and an evidence gate. If a target cannot be met, record the failed proof and a proposed scope change; do not silently move it to “future.”

Research outside this program: generative fill/sky replacement, arbitrary named-object recognition, general clone/heal automation, universal perceptual style transfer, arbitrary complex blend/group/smart-object topology, implicit learning from ordinary edits, and dependable closed-tab/cloud execution. Existing supported editor workflows remain available through honest guided handoffs.

## 2. Baseline and motivation

These are source findings at the dated baseline, not usability measurements:

| Finding | Current symbols | Required change |
|---|---|---|
| Five warmth phrases gate the creative entrance | `tryCreativeRequest`, `compileCreativeInitialIntentV1` | A stable Ask route with supported interpretation, clarification, guided handoff or explicit refusal |
| Follow-up submission assumes a reviewed region | `CreativeSessionExperience`, `createCreativeSessionCoordinatorV1` | Whole-photo correction is a first-class action; region scope is explicit |
| Existing graph cannot support unrestricted global-after-regional continuation | `creativeSessionReducer`, `buildCreativeCorrectionDocumentV1` | Canonical owned graph, separate immutable source and commit anchor |
| Six initial model templates; regional model temperature only | `CreativePlannerWorkspacePanel` | Versioned typed composition and clause-level capability accounting |
| Initial source is restricted opaque raster, at most 3 MP | `creativeInitialSourceShapeIsEligibleV1` | Resource-qualified source tiers; no implicit flattening or resizing |
| Busy composer and terminal cancel/stop limit interaction | `CreativeSessionExperience`, `creativeSessionCanvasHost` | Editable steering, supersession, separate dismiss/pause/stop/settlement |
| Series acceptance saves versions; later Keep records a verdict | `projectSeriesRestore`, `ApplyRunToProject` | Distinguish reviewed application from new draft preparation/publication |
| Saved examples transfer temperature; standing brief already mounts | `creativeReferenceHost`, `ProjectDetail`, `agentBriefProjectHandoff` | Reuse existing brief; add bounded explicit context rather than a competing task/brief store |
| Technical criticism is not creative quality | `agentEditCritic`, `creativePlannerBenchmark` | Separate mechanical, semantic and human evidence |

Current CC continuity, retained directions, Light Balance, references, rehearsal, series adaptation, Stop and result review are foundations. Their recorded full gate at `e1469779` and subsequent artifact evidence remain dated CC results. See [CC closeout](north-star-creative-continuity.md#final-implementation-and-verification-closeout--2026-09-06).

Historical M5 Pro/ANGLE Metal 3 MP regional timing was 1496.6 ms median / 3388.1 ms sample p95 (ten warm samples), versus 86.35 ms median for 384×240. CP00 must measure a fresh matched baseline before optimizing. See [CC8](cc8-experience-and-release-evidence.md).

## 3. Specification map

| File | Authority within this plan |
|---|---|
| [CP0 — Contracts and decisions](cp0-contracts-and-decisions.md) | Canonical identities, graph/history, permission, budgets, ADR schedule and decisions that block dependent work |
| [CP1 — User experience](cp1-ask-experience.md) | Journeys, layouts, actions, copy, modes, accessibility and all important screen states |
| [CP2 — Runtime and capabilities](cp2-runtime-and-capabilities.md) | Interpretation, graph compilation, region/proof/rendering, evaluation, scale and manual demonstration |
| [CP3 — Context, series and migration](cp3-context-series-and-migration.md) | Storage compatibility, preferences, return context, series lifecycle, Activity and route parity |
| [CP4 — Parallel execution and verification](cp4-execution-and-verification.md) | Twenty owned work packets, dependency edges, dispatch instructions, test/quality gates and release evidence |

CP0–CP4 are specification documents. **CP00–CP19 are execution packets** inside CP4; avoid confusing a document number with a packet. The root owns this schedule, canonical decision resolution, PLAN status and shared-host integration. Leaf-agent local wave labels are superseded by the global schedule below.

## 4. User-facing delivery waves

| Wave | User can now do | Ready parallel packets | Join/exit gate | Useful active agents |
|---|---|---|---|---|
| W0 — Contracts and evidence | No new product promise yet; verify current tasks and architectural feasibility | CP00, CP18 baseline/design; read-only CP10/11/12 feasibility | Core prototype and design dispositions; freeze revision 1 and path ownership; assign later qualification joins | 6–10 |
| W1 — Continuous local Ask | Ask, globally correct, mark locally, Keep, globally continue and use Undo/Redo | CP01, CP02, CP06-A compiler, CP03, CP04; CP05 detached-region foundation after types; CP18 fixtures | Real Canvas journey with exact history, interruption, manual-source preservation; pilot mount only | 8–12 |
| W2 — Broader photographic work | Compose light/color/detail, inspect regions, compare alternatives, request richer interpretation | CP06-B, CP05 refinement, CP07 adapter, CP08 evidence, CP09; CP10 streaming proof; CP12 compatibility | Each admitted operation has render/proof parity; unsupported clauses visible; no autonomous provider loop yet | 10–14 |
| W3 — Meaningful involvement | Switch guidance, collaborate or receive a bounded finished draft | CP03 scheduler extension, CP07 exploration, CP08 bounded revision, CP04 mode UI; CP10/11 scale/graphs; CP13 context UI | Mode matrix, limits, independent evidence and final Keep; 3 MP pilot correctness plus resource-track joins | 8–12 |
| W4 — Project continuity and series | Return to named direction; prepare series drafts, inspect exceptions, Keep exact set | CP12/13 context; CP03/06/07/08/19 consumer follow-ups; CP14/15/16; CP10/11 qualification | Authoritative context revocation through Keep, save/reopen/delete, complete set accounting, genuine series drafts and explicit demonstration | 8–12 |
| W5 — Cohesive product | Reach migrated workflows through Ask/Context/Activity in every supported artifact | CP17, CP19 integration, CP18 UX/quality; owner-specific repairs | Route-by-route parity, keyboard/touch, storage rollback, real-model/human evaluation dispositions | 6–10 |
| W6 — Release qualification | Use the declared qualified capability set | CP18, CP19; read-only reviewers | Frozen full gate, shipped/agentic/hosted artifacts, resource/latency/quality evidence and honest closeout | 4–6 |

Counts include read-only analysis and verification; they are ceilings for useful independent work, not quotas. Slow qualification does not prevent independent packets progressing, but a dependent feature cannot be declared shipped before its join.

```mermaid
flowchart TD
  W0[W0 Contract and proof checkpoint] --> W1[W1 Continuous local Ask]
  W1 --> W2[W2 Capability and visual decisions]
  W2 --> W3[W3 Bounded involvement and Finish]
  W3 --> W4[W4 Context and series]
  W4 --> W5[W5 Migration and user evaluation]
  W5 --> W6[W6 Frozen release qualification]
  W0 --> R[CP10 and CP11 resource and graph track]
  R --> W3
  R --> W4
  W0 --> D[CP12 storage compatibility]
  D --> W4
  W0 --> E[CP18 baseline and evidence]
  E --> W1
  E --> W6
```

The critical chain is graph/history proof → exact local publication → continuous Ask → composed operations/evidence → bounded exploration → final review. Memory UI, storage compatibility, benchmark preparation and source-tier research can run beside it. Series final Keep depends on genuine detached-artifact publication, not merely on a prettier Jobs card.

## 5. Decisions made by this planning synthesis

- One assignment identity reuses existing assignment correlation; CP does not become a second durable Jobs/task system.
- New CP schemas live in proposed `src/lib/automation/agent/creativePartner/`; new controlled UI in `src/ui/automation/agentRun/creative/partner/`; runtime modules in `src/automationRuntime/creativePartner/`. These paths do not exist by virtue of being planned.
- Old V1 creative contracts retain their meaning. Adapters cross into CP; no silent grant or proof reinterpretation.
- All new modes operate on drafts. Guide choices advance a draft; final Keep publishes. Existing Studio Create and already-applied series verdicts remain accurately named until their own adapters migrate.
- Whole-photo corrections replace owned semantic slots; they do not append repeated warmth/exposure adjustments. User-owned graph nodes are immutable inputs.
- Protected appearance always names its reference. A global change cannot reuse the proof from an earlier region-only change.
- Pause is cooperative at a bounded stage; Stop aborts/revokes future work and settles commit truth. Escape handles the innermost UI, never doubles as implicit Stop/Undo.
- First qualified automatic loop permits one automatic revision; larger retry policy requires new measured benefit. Default accounting and retained-candidate limits are in CP0.
- New storage writes follow a schema-compatible rollback foundation. Turning off a flag cannot downgrade IndexedDB.
- New series drafts and existing reviewed application are different routes until publication parity is proven.
- Display guidance and ordinary refusals stay in the same conversation. Rich local or model interpretation never fabricates unsupported capabilities.

These are concrete design defaults. CP00 must falsify technical assumptions and record changes before downstream writers rely on them. They are not declarations that a new authority ADR is accepted.

## 6. Authority schedule and worktree discipline

CP-A through CP-F are symbolic decisions in CP0. Numerical ADR slots are deliberately unassigned during planning. At W0 execution, root reconciles the current registry, program reservations and active authors, commits one allocation table, then dispatches authors. No lane chooses an apparently free number. Existing adequate authority receives an explicit “existing contract sufficient” disposition rather than a ceremonial duplicate ADR.

Every writer has an isolated worktree from the required integration checkpoint. Root uses `codex/creative-partner` for future integration and `codex/cp-<packet>-<slug>` for lanes, if available. These future branches are not created by this planning document. No dependency work is handed off against a stale baseline; rebase onto the verified dependency checkpoint first. Never share writable `node_modules` caches between dev-server worktrees.

At most twenty children and two spawned levels; prefer direct children and no recursive fan-out here. The session explicitly requested Astra: use Astra agents with the packet responsibilities described in CP4, and report the actual route. If a later owner chooses specialized custom model profiles, use the matching named roles and report that actual routing. Do not claim a named profile when a generic child inherited a model.

## 7. Release and completion boundary

Keep separate status columns for implementation, mounted behavior, native integrity, artifact/privacy, performance/source qualification, real-model/human quality and publication. Each can be incomplete independently. A mocked provider pass is not real-model evidence; a rendered screenshot is not preservation proof; a local gate is not deployment.

Planning-only gate: `npm run docs:check`, local-link/packet-dependency/ownership review and `git diff --check`. Product tests are not evidence for prose changes and are not rerun for this planning commit. Implementation wave gates and the full corpus required before final integration are specified in CP4. No product, build or dependency file changes are part of this planning round.

First execution dispatch is CP00 plus CP18 and independent resource/storage feasibility work. Do not launch all builders before the canonical graph and interfaces are settled. The next owner should be able to dispatch from CP4 without reconstructing this conversation.

## 8. Planning evidence

All six specifications are indexed. `npm run docs:check` passes, and `git diff --check` is clean. A dedicated local check resolves all 38 CP Markdown links/anchors, verifies exactly CP00–CP19 packet headings and validates an acyclic 33-node staged dependency graph. Source-review evidence and illustrative design remain distinct from implementation verification.

Independent architecture and adversarial reviewers checked the full plan and rechecked the corrected joins. Resolved findings include W1 compiler scheduling, W0 design versus later proof, explicit context-consumer follow-ups, shared-file ownership exceptions, mode-triggered continuation, series-wide accounting and explicit failed-target retry semantics. UX review also led to ordinary short-reply handling, one region acceptance action, a non-warmth mode exemplar, manual-panel return and additional phone/comprehension stories.

This round creates a planning handoff only. No product code, dependencies, provider requests, implementation tests or publication are part of its completion claim. Product implementation remains todo, beginning with the W0 dispatch and actual contract/path-ownership checkpoint.
