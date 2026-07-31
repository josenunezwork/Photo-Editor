# ADR 0006: Reviewed Procedure V2 Symbolic Authority

- Status: Accepted and product-mounted in local-development Agent Run
- Date: 2026-07-30

## Context

[ADR 0005](0005-reviewed-agent-procedures.md) defines a local, reviewed V1
procedure: its limited actions resolve only the active layer at the instant they
run. That is deliberately safe, but it cannot express a reviewed sequence that
refers to more than one human-selected layer without importing a local layer ID
or a reusable handle. Either would make the imported procedure an authority over
the editor rather than a description that the editor can review.

V2 introduces symbolic layer roles, such as `base` and `folder`. A role must
remain a name in the imported procedure and every user-visible receipt. It must
not be a disguised local ID, positional handle, provider token, or name-matching
rule. The companion/provider is not involved in importing, binding, reviewing,
or executing a V2 procedure.

The implementation mounts V2 in the existing local-development **Reviewed
Procedure** tab. Literal version dispatch selects either V1 or V2 locally; it
does not upgrade or cross-bind the formats. V2's mounted execution path is
provider-free and limited to the small tool catalog below. The mounted browser
flow is independently verified provider-free; that local proof is separate from
every Gemini/live-provider evaluator. V2 makes no Gemini-backed durable
resumption, broader-tool-catalog, image-quality, or deployment claim.

## Decision

V2 is a local-only, review-gated extension of the V1 model. It uses a closed
symbolic intermediate representation and a separate, local capability binding
phase. It does not convert V1 input, expand V1 authority, or make provider
output executable.

### Admission and symbolic roles

The import boundary accepts only the literal `agent-procedure-v2` discriminator
and a closed registry. The current foundation admits only local status,
bounded image inspection, and the target-required `gimpshop.set_layer_properties`
mutation. A V2 procedure declares a bounded list of role keys, human labels,
and accepted layer types. A targeted step names one role, never a layer ID,
handle, document ID, provider call, file, path, URL, or credential.

V2 applies the same defensive-data principle as V1: it accepts bounded ordinary
data, rejects getters, symbols, unsafe prototypes, cycles, unsupported fields,
forbidden authority-shaped keys, control characters, and concrete local-identity
tokens. Both its raw UTF-8 import and its canonical representation are bounded.
Version dispatch is admission-only: it does not upgrade, execute, persist, or
cross-bind V1 and V2 digests.

The mounted workspace applies the existing Agent Run four-mutation budget even
though the portable V2 grammar can represent up to 16 mutations. Admission
produces a local audit with `providerContacted: false` and
`durability: in-tab-only`.

### Explicit human binding

After local admission, the UI shows each declared role and local candidates as
opaque `candidate-N` choices. A person must explicitly make a complete,
one-to-one binding. The system must not select candidates by layer name, text,
order, similarity, a previous binding, a model suggestion, or any other
automatic rule. Candidates that do not meet a role's type requirement, or that
are locked for the initial mutation surface, are unavailable.

Candidate tokens are only local UI choices. Their map to a concrete `Document`
and `Layer` object stays in a module-private `WeakMap`; public session and
authority values intentionally expose neither local IDs, handles, nonces, nor
layer objects. A binding digest commits the procedure digest and private
role-to-layer identity material without disclosing that material. A future
provider request, receipt, audit, or exported diagnostic may name only the
symbolic target role and the digest.

### Exact-object capabilities

The binding is a short-lived local capability, not durable configuration. Its
validity is fenced by all of the following:

- The exact in-memory `Document` object, not only its ID or revision.
- A local document epoch that advances on every published object replacement,
  including an A → B → A undo/redo or replacement sequence.
- A private, monotonic capability generation for the active binding lineage.
- The expected revision and the continuing presence, type, lock status, and
  exact object identity of every bound layer.

The public resolver reports only that a symbolic role is valid for the current
local state. A closed module-owned mutation operation derives and resolves a
fresh positional V1 handle only while dispatching its fenced native command.
No public callback receives the handle, raw layer binding, nonce-derived digest
input, or local IDs. Its public outcome is identity-free (a result code and, for
a committed command, revision pair); private commit proof remains internal to
the authority module. No caller, procedure, provider, receipt, or UI state
receives local identity material.

After an accepted mutation, a successor capability may exist only for the same
document lineage with exactly one adjacent revision and epoch advancement and
the next private generation. The predecessor is consumed before successor
validation so an error cannot leave stale authority live. Only the closed
operation's private proof of a committed native command may mint that successor:
a failed, cancelled, malformed, or no-op operation cannot advance authority. A
deleted, replaced, retargeted, or type-changed bound layer invalidates
continuation instead of rebinding by name or position.

### Review, checkpoint, and receipt boundary

V2 inherits ADR 0005's review-first semantics. Before a mutation, the mounted
workflow must obtain an exact local preview of the same document object,
revision, procedure digest, and binding digest, then require explicit human
acknowledgement. It must observe execution before and after the native editor
command and accept a mutation only with an exact `+1` revision proof.

A successful mutation writes a local in-tab checkpoint with only the procedure
digest, binding digest, next step, final revision, and symbolic receipts. It
then stops for a fresh preview and an explicit review witness before another
mutation. A receipt contains the tool, step, target role, side-effect class, and
revision pair—never a layer/document ID, handle, nonce, provider result, or
pixel data. The checkpoint is evidence of the committed command, not permission
to chain actions.

## Trust Boundaries

| Boundary | Receives | Must never receive or decide |
| --- | --- | --- |
| Imported procedure | Closed symbolic roles and bounded plain arguments | Local identity, a capability, a handle, or execution authority |
| Local binding UI | Candidate tokens and review-safe candidate metadata | Automatic selection or a durable/reusable binding |
| Private binding store | Exact document/layer identity and nonce-derived digest input | Provider access, serialization, receipts, or export |
| Closed module-owned mutation operation | Private exact-layer binding and a transient handle only while dispatching a fenced command | Exported callback access to a binding/handle, or arbitrary tool, file, browser, shell, or script authority |
| Provider/companion | Nothing from this V2 foundation | Pixels, IDs, handles, nonces, raw provider output, or chain of thought |

This preserves the local-first and explicit-opt-in boundaries in
[AGENTS.md](../../AGENTS.md), as well as the separate Agent Run boundary in
[ADR 0004](0004-agent-runs.md). In particular, V2 has no Python, shell,
filesystem, PSD/import-export, project, download, browser automation, or
general scripting authority. It has no spatial authority: a procedure cannot
select a region, coordinate, mask, sensitive treatment, or pixel operation.

## State Machine

```text
Imported JSON
  → Local versioned admission
  → Local audit
  → Human binds every symbolic role exactly once
  → Binding confirmation (exact object + epoch + generation)
  → Exact preview and acknowledgement
  → One locally fenced command
  → Checkpoint + symbolic receipt
  → Fresh exact preview + review witness
  → Continue with an adjacent successor capability, or stop
```

At every arrow, cancellation, a changed document object/revision/epoch,
generation mismatch, missing bound layer, failed or no-op operation, failed
observation, invalid digest, or ambiguous command outcome stops the workflow.
It does not guess a replacement layer or silently recover authority. A committed
command remains available to ordinary editor Undo/Redo; recovery is human review
of a new exact preview, not automatic replay or rollback.

## Privacy and Retention

V2 has no provider dispatch, network request, storage record, Library record,
Jobs record, export, reload-resume, or durable procedure history. Its admitted
audit, candidate session, authority, checkpoint, and review witness are
in-memory local state. This does not create an exception to the project backup
rules or any hosted-control-plane rule.

The product must never display or retain raw provider prose, raw errors,
reasoning, or chain-of-thought as V2 procedure state. Any later provider-facing
feature requires a separate decision that preserves the no-pixels/no-identities
boundary and cannot reuse a local V2 capability.

## Failure and Recovery

- Invalid, tampered, stale, over-budget, or cross-version input is rejected
  before a candidate session exists.
- An incomplete, duplicate, incompatible, or locked-layer selection is rejected
  without deriving a capability.
- A document publication, ABA restoration, revision jump, or authority
  generation mismatch invalidates the binding; the person must start again from
  the current document and make a new explicit binding.
- A post-commit preview or checkpoint failure is attention-required. The
  committed native edit is not relabeled as reviewed, and no successor can run
  until the normal exact-preview/review boundary is restored.
- Reload, tab close, Stop, and loss of the local execution owner end V2 state;
  there is no generic resume path.

## Verification

The V2 contract and mounted local execution have focused unit coverage for
parsing and digest stability, hostile input admission, symbolic-only audit
output, version dispatch, candidate one-to-one/type/lock checks, private role
resolution, predecessor revocation, document-epoch ABA behavior, exact review
boundaries, and the closed local executor. The mounted browser specification at
`tests/e2e/reviewed-procedure-v2.browser.spec.ts` independently passed 4/4 in
31.0 seconds with the plain reporter. It covered explicit duplicate/locked/
incompatible/forged binding rejection and tab retention; two exact mutations
separated by checkpoint review with Undo staleness; keyboard recovery, bounded
overflow, and privacy at a 720 CSS-pixel viewport and CDP 200% page scale; and
a genuine 360 CSS-pixel Inspector-drawer pointer center-hit plus normal click.
It asserted zero companion/nonlocal requests and a clean console; typecheck was
also green. This is provider-free mounted local proof, not Gemini/provider,
image-quality, billing, availability, browser-compatibility, or hosted-deployment
proof.

The recorded browser run and green typecheck do not replace a future change's
focused V2 tests, build, or adversarial authority review covering stale object,
revision, epoch, generation, reorder, deletion, failed observation, and
ambiguous commit paths. Any optional Gemini evaluation is supplementary external
feedback, not a substitute for these local proofs and not a claim of V2 provider
execution.

## Consequences and Follow-ups

This foundation makes multi-layer reviewed procedures possible without making
imported JSON or a remote model an editor capability. It also adds complexity:
the UI must make role binding understandable, integrations must carry the exact
object/epoch/generation fence through every async boundary, and each new tool
requires an explicit symbolic-target and local-execution review.

The mounted surface deliberately remains small. Future work requires a separate
review for durable history, provider planning, an additional tool family,
spatial work, file/export authority, hosted integration, or any relaxation of
the explicit role-binding and checkpoint/review rules.

## References

- [ADR 0004: Bounded Local Agent Runs](0004-agent-runs.md)
- [ADR 0005: Reviewed Agent Procedures](0005-reviewed-agent-procedures.md)
- [Project guardrails](../../AGENTS.md)
- `src/lib/automation/procedure/agentProcedureV2.ts` — closed V2 symbolic IR, digest,
  checkpoint, witness, and receipt contracts.
- `src/lib/automation/procedure/agentProcedureWorkspacePolicyV2.ts` and
  `src/lib/automation/procedure/agentProcedureVersionedWorkspacePolicy.ts` — local V2 admission and literal
  version dispatch.
- `src/lib/automation/procedure/agentProcedureRoleBindingV2.ts` — private local binding,
  role resolution, revocation, and successor seam.
- `src/lib/automation/procedure/agentProcedureDocumentEpochV2.ts` — exact-object epoch
  tracker.
