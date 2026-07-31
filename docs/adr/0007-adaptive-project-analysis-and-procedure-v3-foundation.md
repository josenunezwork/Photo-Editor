# ADR 0007: Adaptive Project Analysis and Procedure V3 Foundation

- **Status:** Accepted
- **Date:** 2026-07-30
- **Decision owners:** GIMPshop Web maintainers

## Context

Full Project Request is a planning-only workflow. A single representative is a
useful bounded provider input for a small selection, but it can miss
cross-image relationships in a large current selection. Sending every image or
asking the provider to select arbitrary local files would widen the privacy,
identity, and inference surface.

Reviewed Procedure V2 has a deliberately linear runner: each committed mutation
must prove a native command and then stop for a fresh exact preview and human
review. A richer procedure language needs conditionals, repeated symbolic roles,
read-only inspection, and assertions. Treating a V3 control-flow document as a
V2 step list would silently omit branch, postcondition, and checkpoint semantics.

## Decision

### Adaptive Project Analysis V1

For a Full Project Request with at least 13 previewable selected targets, the
browser constructs an analysis-only local bundle instead of a single
representative grid:

- The selected representative is pinned first. The remaining sample is
  deterministic in project order, with at most 72 thumbnail-bearing positions
  in one or two low-resolution contact sheets.
- The UI shows exact included, selected, and omitted counts, the exact rendered
  sheets, and a local-only mapping from opaque tokens (`S1-A1` through
  `S2-F6`) to titles. Preparing the bundle makes no provider request.
- The first consented provider attempt receives only the displayed goal,
  selected-target count, exact displayed sheets, compact capability index, and
  bounded planning schema. It receives no original, file handle or permission
  prompt, local title/ID/path, EXIF, non-sampled image, watched-folder content,
  or whole-project payload.
- The provider may respond only that the overview is sufficient or request one
  to six opaque tokens. It cannot choose targets, author an edit, select a
  canary, approve work, or create Jobs.
- A valid detail request is terminal for that provider attempt. The browser
  renders the exact requested bounded local thumbnail derivatives, displays
  them, and requires fresh human consent before a separate stateless
  reviewed-details attempt. It never auto-fetches the details or reuses
  consent.

The resulting Project Intent Plan is still a proposal. This feature does not
edit a document, invoke the bridge, run a canary, approve a plan, or create a
Jobs record. Any later AI Treatment handoff starts a new unverified review with
its established canary and approval boundaries.

### Procedure V3 And Procedure M

Introduce a literal `agent-procedure-v3` closed parser/compiler and workspace
admission path. The language permits bounded typed image inspection and
assertion values, bounded `if` branches, a single static target-set `foreach`,
and typed layer-property calls. The compiler statically expands the permitted
target set, computes worst-case counts, and revalidates each primitive template
through the V2 parser. It emits an identity-free audit IR with source and
execution digests.

V3 execution is a separate, local Procedure M path. The default policy is review
after every mutation and admits at most four mutations; it has no schedule
control. Only a source request for checked-local milestones whose compiled calls
qualify can show a derived schedule. A person binds each symbolic role to an
exact current layer and approves that schedule before preparing an exact local
preview. The schedule acknowledgement is not execution authority: the reviewed
preview mints the one-use local activation, bound to the compiled procedure,
role binding, checkpoint, cursor, document, revision, epoch, generation, and
preview. Running consumes that activation. The qualifying route receives the
16-mutation admission envelope and no more than four checked-local mutations in
one milestone span. Each mutation remains checkpointed; a milestone boundary,
trailing read, postcondition, drift, or uncertain settlement returns to exact
local review. Final human review remains mandatory.

The schedule acknowledgement remains valid through normal milestone document,
revision, and checkpoint changes for the same compiled import/execution plan,
binding, and schedule; it cannot cross a different import, execution plan,
binding, or schedule. Every changed exact state requires a fresh reviewed-preview
one-use activation. Procedure M is in-tab only and does not
resume after reload. It sends no provider or companion request and creates no
Jobs/Library record, export, file/shell/Python capability, generic browser
automation, project-scale execution, or spatial/regional-treatment authority.

## Consequences

The contact-sheet route makes cross-image overview possible without treating a
large project as one unrestricted upload. The precise count and exact-byte
review make the scope legible, but do not establish cost savings, model quality,
provider availability, or deployment behavior.

Procedure V3 gains a narrow, testable execution boundary without borrowing V2's
linear runner. The dedicated interpreter defines branch selection, inspection
freshness, postcondition failure, role binding, native commit proof, exact preview
creation, checked-local milestone spans, recovery, and final review. It preserves
the no-provider, no-Jobs, no-spatial, no-file, and no-generic-script boundaries.

## References

- `src/lib/automation/project/projectVisualAnalysis.ts` — local bounded sampling,
  contact-sheet/detail rendering, and bundle validation.
- `src/lib/automation/project/projectVisualAnalysisPlanning.ts` — opaque-token,
  read-only provider contract.
- `src/lib/automation/provider/projectAnalysisCompanion.ts` — two-stage companion
  request validation and stateless request boundary.
- `src/ui/automation/FullProjectRequestWorkspace.tsx` — exact-sheet review,
  fresh reviewed-details consent, and planning-only UI.
- `src/lib/automation/procedure/agentProcedureV3.ts` — V3 parser/compiler and V2
  primitive revalidation.
- `src/lib/automation/procedure/agentProcedureExecutionContractV3.ts` — digest-bound V3
  review plan, activation witness, and milestone permit contract.
- `src/lib/automation/procedure/agentProcedureInterpreterV3.ts` — V3 control-flow and
  checkpoint interpreter.
- `src/lib/automation/procedure/agentProcedureWorkspacePolicyV3.ts` — local V3 workspace
  admission and Procedure M schedule policy.
- `src/ui/automation/ReviewedProcedureWorkspaceV3.tsx` — in-tab V3 review,
  activation, milestone, and recovery UI.
- [ADR 0005](0005-reviewed-agent-procedures.md) and
  [ADR 0006](0006-reviewed-procedure-v2-symbolic-authority.md) — existing
  procedure execution and symbolic-authority boundaries.
