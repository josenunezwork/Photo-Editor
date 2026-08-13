# ADR 0005: Reviewed Agent Procedures

- Status: Accepted
- Date: 2026-07-30

## Context

Interactive **Agent Run** is a bounded, in-memory, one-proposal-at-a-time
development surface. Operators also need a way to run a short, reviewed,
portable sequence of already-typed local operations without asking Gemini to
generate, select, or execute it. A procedure must not turn imported JSON into
arbitrary scripting, file, image, or editor authority.

## Decision

Implement `agent-procedure-v1` as the local-only **Reviewed Procedure** tab
inside `AgentRunWorkspace`. A human pastes or chooses JSON, which is normalized
and audited locally before it can run. The workspace has no companion POST,
Gemini/provider request, browser bridge command, **Jobs** record, Library/storage
record, export, or reload-resume path. Gemini Run and Reviewed Procedure share a
synchronous execution owner: either can hold it, never both. *(Naming note,
2026-08-12: the interactive tab is now labelled "Interactive Run" in every build —
the tab names the mode, not the vendor — while the internal mode value, element
ids, and this invariant are unchanged. This record keeps the name it was written
with.)*

The parser accepts a closed registry of local tool shapes and bounded plain data.
It rejects provider, file, path, URL, export, spatial, script, shell, browser,
download, credential, and similar authority-bearing fields, as well as accessors,
prototypes, cyclic/shared references, and unsafe control characters. The shared
parser permits at most 32 steps and 16 mutations; the mounted Reviewed Procedure
workspace applies its stricter Agent Run budget of at most four mutations. Its
digest binds the normalized procedure; opaque active-layer handles are resolved
from a fresh local observation at each eligible step, rather than being supplied
by the procedure. Parsed input is also bounded to 262,144 canonical JSON bytes,
8,192 traversed nodes, and 131,072 total text units.

### Review-Gated Execution Contract

The mounted tab uses the same closed local executor as Agent Run. It requires a
human acknowledgement and an exact local preview bound to the same in-memory
document object and revision before execution. The executor observes before and
after each operation. Read-only steps must preserve the revision. A successful
mutation is accepted only when both the executor and fresh observation prove
exactly one revision increase. It is a native editor command, so normal Undo/Redo
remains available.

The adapter retains an in-tab checkpoint containing the procedure digest, next
step, revision, and contiguous mutation receipts. The kernel returns
**review-required** immediately after that checkpoint; it never chains another
mutation automatically. The UI must then capture and show a fresh exact local
preview. If that capture or the renderer is unavailable after a committed edit,
the checkpoint remains but the tab enters recovery-preview-required state; it
cannot continue until a recovery preview is captured for the same object and
revision.

To continue, the person uses **Keep Result & Continue Procedure**, which supplies
both the unchanged checkpoint and an explicit review witness containing the same
digest, revision, and next-step value. That witness is deliberately separate from
checkpoint retention: the checkpoint records what happened, while the witness
represents the required visual-review boundary.

The foundation fails closed at these boundaries:

- A pre-start or between-step cancellation stops before another action. A
  cancellation that races with a committed mutation cannot erase that action; a
  successfully persisted checkpoint still requires review.
- A changed revision, a read that changes revision, an invalid/tampered
  checkpoint or witness, or an unexpected revision jump stops as stale or
  invalid instead of continuing.
- If a mutation may have changed revision while its executor reports failure, the
  result is **attention-required** with unattributed evidence, never an executed
  receipt. If post-mutation observation or checkpoint persistence fails after an
  exact `+1`, the result is also **attention-required** rather than a claim that
  review is complete.

This workflow is not arbitrary Python, Photoshop/PSD tooling, shell or raw
scripting, filesystem access, browser automation, export authority, or pixel/
spatial authority. Unsafe/context-dependent photo actions and any spatial
treatment intent are rejected rather than acquiring regional coordinates, masks,
treatment choice, approval, or execution authority. It does not establish image
quality, provider behavior, cost, or hosted deployment.

## Consequences

The tab remains intentionally in-memory and local. It must not reuse a prior
procedure, checkpoint, active handle, preview, or review witness after the
surrounding document object or revision changes. Any future durable procedure
history, provider planning/generation, **Jobs** orchestration, arbitrary scripts,
files, exports, or browser work requires a separate design and review decision.

## References

- `src/lib/automation/procedure/agentProcedure.ts` — closed parser, digest, checkpoint,
  active-handle rebinding, and stop conditions.
- `src/lib/automation/procedure/agentProcedureWorkspacePolicy.ts` — normalized local audit
  and the mounted workspace's stricter four-mutation admission budget.
- `src/ui/automation/ReviewedProcedureWorkspace.tsx` — in-tab preview,
  acknowledgement, shared local execution, recovery preview, and review UI.
- `src/ui/automation/AgentRunWorkspace.tsx` — separate tab and synchronous
  Gemini/procedure mutual exclusion.
- `src/lib/automation/procedure/agentProcedure.test.ts` and
  `src/ui/automation/ReviewedProcedureWorkspace.test.ts` — parser, revision,
  checkpoint, preview, recovery, and workspace boundary coverage.
- [ADR 0004](0004-agent-runs.md) — the separate interactive Agent Run boundary.
