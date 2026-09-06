# CC6 — References and Series Memory

Program: [Creative Continuity](north-star-creative-continuity.md). Its wave schedule, shared ownership and central release gate govern this spec.

Status: Explicit temperature borrowing, local image references, saved project examples and preference lifecycle are implemented and mounted. Actual reload, deletion and Undo-withdrawal browser evidence passes; the frozen full-wave gate passed at `e1469779`. Final artifact evidence and delivery limits are recorded in the program closeout.

> **IMPLEMENTATION (2026-09-06):** All-wave work is now authorized. CC6a consumes CC1 canonical contracts `787c869f` and accepted ADR 0078 from `05c6ba2b`. The first borrowed property is the accepted temperature scalar, not the plan's illustrative contrast/effect-stack example. `referenceBorrow.ts` resolves an explicitly selected retained candidate, fences exact source/session/frozen reference/region/semantic ownership, and emits an inert current-parent correction. CC4's temperature reader is injected so no template mapping is duplicated. Fourteen focused tests, scoped ESLint and `npm run typecheck` pass. The actual candidate-list/reader binding and UI mount remain CC9-owned; this is not a delivered reference workflow. Local image admission and durable examples await the corresponding canonical type additions and shared adapter.

> **DEVIATION (implementation, 2026-09-06):** Review found the first borrowing implementation wrongly required frozen original/region source S0 to equal the live post-Keep head S1. CC1 added `CreativeReferenceBorrowPortV1` in `486c9191`; the revised borrower requires CC9's current owned-pair/frozen-lineage resolver and preserves original stamps. Regression covers valid S0/S1 continuation and refused absent attestation. No old source stamp is rewritten to renew eligibility.

> **PACKET VERIFICATION (2026-09-06):** CC6 new-file implementation now consumes canonical schema through `486c9191` and scalar/parser code `c1e9d7f3`. `referenceAdmission` inspects dimensions before decode, applies 8 MiB source and 8 MiB decoded transient caps, checks dimensions/digest/current selection, and releases once. `referenceResources` owns one session reference. The controlled tray/provenance UI supports explicit file selection, inspection, Remove and Save callbacks. `memoryEvents` strictly parses canonical records and permits idempotent repeat or terminal revocation. `memoryProjection` counts distinct compared-image digests, retains contradictory choices, excludes removed/unselected examples and refuses corrupt identity; temperature influence requires an explicit temperature-bearing template. `memoryResources` invalidates in-flight projections on removal/project change. `SeriesMemoryPanel` exposes images, support/contradiction counts and separate Use/Delete controls. Nine owned test files / 32 tests pass; scoped ESLint and typecheck pass. No full suite, browser release, provider request or database write was run by this lane.

> **INTEGRATION BOUNDARY:** CC9 still owns actual file-picker decoding/resource adapters, retained-candidate resolver, preview URLs, same-document source inspection, canonical 512 px saved-preview production, atomic Library save/delete/Undo/erase bindings, and mounts. CC9-D received strict validator commit `a23fd224`. The same-project visual examples are explicit saved context, never automatic learning from Keep or restored execution grants. The feature browser scenario awaits the real CC9 mount; component tests are not claimed as mounted acceptance.

## READ FIRST and dependency order

Read `AGENTS.md`, `PLAN.md`, `docs/agents/spec-authoring.md`, `docs/agents/automation-contracts.md`, and `docs/agents/e2e-discipline.md`. Then read the CC0 program decisions, CC1 canonical types, CC4 candidate-lineage plan, and CC9 integration/storage ownership plan. Falsify every source premise before editing; record corrections as dated DEVIATION blocks here.

The program's first delivery is ephemeral, single-photo local correction. CC6 must not become its dependency. Start CC6 implementation only after CC1 types and CC4 candidate lineage land and verify; rebase onto their integrated commit. Same-document borrowing precedes explicit local references. Durable examples and preference influence additionally require CC0's symbolic **CC-C** decision and CC9's reviewed storage/Assignment adapter. No numeric ADR is assigned here; CC0 owns allocation and decision publication.

## Why this lane exists

Current source contains five-sample, per-operation strength averaging (`src/lib/automation/agent/operation/agentTasteLedger.ts:590–608`). It cannot distinguish projects, scenes, or contrasting candidates. Interactive kept outcomes persist `assetClass: 'unknown'` and `parameters: []` (`src/ui/automation/agentRun/AgentRunWorkspace.tsx:9408–9420`). The fan settles a chosen Look without recording its alternatives (`src/ui/automation/agentRun/fan/AgentFanStrip.tsx:527–535`). This loses exactly the visual distinction needed for creative continuity.

Existing ingredients are useful but distinct: attachment roles include style/before/after examples (`src/ui/automation/agentBrief/agentBriefAttachment.ts:12–45`); Studio has 90-day taste events and an existing database writer (`src/lib/automation/studio/memory/tasteMemory.ts:55`, `src/lib/automation/studio/storage/creativeStudioDatabase.ts:782`); Assignment already supplies durable task identity/lifecycle (`src/lib/automation/agent/delegation/agentAssignmentRecord.ts:92–114`). These are reference seams, not permission to join stores or widen their semantics.

## Goal and boundaries

Let a person borrow one visible property from an earlier version of the same photograph, then explicitly select a local reference, and eventually reuse project-local visual examples across sessions. Every influence remains inspectable and removable. Report the implemented subset if a resource or persistence boundary is unavailable; do not invent continuity from aggregates.

1. Reference selection is explicit. Never scan Library, recent projects, folders, or other projects for examples. No new egress or provider payload fields.
2. The current taste ledger remains governed by its existing presentation/strength contract. Do not feed its counters into creative planning, migrate them into contextual facts, or interpret a discarded candidate as dislike unless the person compared it and made a qualifying choice.
3. Persisted creative-session metadata is a companion keyed to the existing Assignment and project. It introduces no second scheduler, task lifecycle, retry engine, or autonomous work queue.
4. CC1 alone owns canonical types in `src/lib/automation/agent/creative/creativeSessionTypes.ts`. Request missing reference, comparison, revision, resource-handle, and memory-event types there; do not declare competing domain records.
5. Preserve the existing first-use lazy boundary. New command IDs are out of scope. If implementation proves one necessary, stop that packet and request CC0/CC9 ownership plus explicit parity-tier treatment.

## Suggested design and independently owned packets

Deviate with justification recorded here. Packets may use separate worktrees; one writer owns each file set, and no one reverts another lane's edits.

**CC6a: same-document borrowing.** Own new `src/lib/automation/agent/creative/referenceBorrow.ts` and `referenceBorrow.test.ts`. Consume CC4 immutable candidate IDs/lineage, exact source revision, and typed properties. Offer only properties represented by the current executable grammar—for example a recorded effect stack or strength—not inferred colors or arbitrary visual intent. “Use the contrast from version B” creates an inert candidate whose provenance names version B and the borrowed property. CC4 owns candidate creation/publication; a missing or changed version produces a visible unavailable result, never a nearest-version fallback.

**CC6b: local reference admission.** Own new `referenceAdmission.ts`, `referenceResources.ts`, and their co-located tests in the same library directory. Start after CC6a's contract settles. Admit one user-selected local image through injected decoding/resource APIs. Validate bytes, decoded size, digest, role, source generation, and cancellation. Do not import canvas presentation into this library. Selection makes an example available for comparison; local analysis can propose only supported typed properties. Any unsupported match is described as unavailable. No automatic provider invocation or reference upload follows selection.

**CC6c: project memory derivation.** Own new `memoryEvents.ts`, `memoryProjection.ts`, `memoryResources.ts`, and their tests under the same directory. Start after CC-C and the CC9 durable adapter are approved. Record a witnessed, kept comparison with candidate IDs, compared dimensions, explicit project membership, source evidence, and an idempotent settlement identity. Keep acceptance, contradiction, and revocation distinct. An uninspected alternative is not rejection; an Undo revokes the relevant supporting event. Derive simple support/contradiction counts; never claim a confidence percentage. Project context is explicit, with no inferred global-person profile. Same photograph variants count as one source when reporting independent-image support.

**CC6d: reference and evidence UI.** Own only new `src/ui/automation/agentRun/creative/references/ReferenceTray.tsx`, `ReferenceProvenance.tsx`, `SeriesMemoryPanel.tsx`, `referenceCopy.ts`, and their co-located tests. This packet can parallel CC6b after CC1 contracts freeze, using adapters/fakes. Show originating version/image, borrowed dimensions, support and contradiction examples, unavailable sources, and remove/delete controls with honest wording. Distinguish “remove from this comparison” from “delete this saved example.” Expose session-only versus saved state and an explicit save action. CC9 owns mounting and routing through the existing host.

## Exact ownership and integration requests

CC6 may create only the files listed above plus `tests/e2e/creative-references.agent-run.browser.spec.ts`. Existing files remain read-only, including taste/brief/Studio memory modules, Assignment stores, Library/reference databases, `AgentRunWorkspace.tsx`, canvas ports/hosts, reducers, manifests, indexes, and build configuration.

Request these seams from CC9: current candidate/committed-revision reads; checked candidate publication; retained-resource acquire/release; project and Assignment identity; durable read/write/revoke/delete with generation checks; and deletion/Undo notifications. CC9 alone edits shared DB schemas, migrations, Assignment plumbing, registries, hosts, erase-local-data wiring, and manifests. CC1 alone changes cross-lane types. Root owns plan/index/changelog publication. No duplicate persistence facade with its own database is permitted.

## Durable resource decision gate

Before CC6c implementation, CC0/CC9 must adjudicate the concrete storage capacity and lifecycle: which existing IndexedDB store can own image resources and companion metadata; actual byte/count limits; per-project and total quotas; pinned-example retention versus expiring derived evidence; reference counting; atomic metadata/resource writes; migration/rollback; deletion on project/Assignment removal; and erase-local-data integration. Measure source/archive and decoded-preview costs separately. The existing Studio 90-day window is evidence of a precedent, not an inherited policy.

Do not store raw pixels, encoded images, or object URLs in localStorage. Do not silently add a database or enlarge a budget. A quota refusal leaves the session usable and explicitly unsaved. On reload, resolve durable handles afresh; a missing source stays unavailable. Clear transient decoded buffers/object URLs on replacement, cancellation, host teardown, or context loss. Deleting a source invalidates downstream projections and future influence, including cached results, without deleting unrelated project bytes. Retain no reference beyond the adjudicated resource policy.

## Acceptance: implementation-time commands and evidence

Run from the integrated worktree after the named files exist; commands below are requirements, not reported results:

```sh
npx vitest run src/lib/automation/agent/creative/referenceBorrow.test.ts src/lib/automation/agent/creative/referenceAdmission.test.ts src/lib/automation/agent/creative/referenceResources.test.ts src/lib/automation/agent/creative/memoryEvents.test.ts src/lib/automation/agent/creative/memoryProjection.test.ts src/lib/automation/agent/creative/memoryResources.test.ts --no-file-parallelism
npx vitest run src/ui/automation/agentRun/creative/references --no-file-parallelism
npm run test:e2e:agent-run -- tests/e2e/creative-references.agent-run.browser.spec.ts
git diff --check
```

CC9 alone runs `npm run verify:full` as the central integrated gate. At the inspected baseline it includes typecheck/scripts typing, lint/imports, docs/UI/parity/automation/artifact checks, build, full coverage, both Playwright suites, privacy inspection, and bundle gates. Full coverage satisfies the ordinary unit gate; do not repeat solely for acceptance. Coordinate one quiet final gate slot with CC9.

Required cases: exact same-document borrowing; stale revisions and deleted versions; cross-document mismatch; unsupported property refusal; oversized/decode-failed/cancelled references; released resources; explicit source selection; no network on local admission/save/reload; quota/partial-write recovery; idempotent Keep; Undo revocation; contradictory choices; inspection-only non-events; project separation; reload into missing/expired/corrupt sources; deletion racing in-flight analysis; project/Assignment deletion; and erase-local-data completeness. Real browser clicks must demonstrate the visible source and affected candidate before Keep. Verify no UI mentions a saved example when persistence failed.

## Handoff report

Report commits/files, each delivered packet, source assumptions falsified, exact test counts and commands, browser artifacts, retained-resource bytes/counts, quota outcomes, deletion/reload/Undo evidence, unresolved storage decisions, and remaining unsupported reference properties. Distinguish session continuity from durable continuity and deterministic property reuse from visual-style inference. No packet is complete while its mount or shared adapter is still an unused proposal.
