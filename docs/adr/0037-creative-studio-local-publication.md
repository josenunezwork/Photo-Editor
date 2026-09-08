# ADR 0037: Creative Studio Local Publication

## Status

Accepted for the pre-release V1 local workflow.

## Context

Creative Studio can capture one exact editor source, render three local previews,
verify their evidence, and mint a one-use selected intent after explicit human
approval. That intent is not itself document-mutation authority. The editor
still needs a checked way to turn the selected material into editable layers
without replacing the source document, reusing transient resource identities,
or implying that the result was saved or uploaded.

The existing generic new-tab helper accepts an asynchronous callback. It is too
broad for this boundary: publication must be the only operation, must install a
closed prepared layer set, and must have no awaited gap after its first editor or
GPU mutation.

## Decision

### 1. Human-only authority

**Approve Exact Direction** and **Create Editable Document** are separate human
gestures. The latter is exposed only through the UI `CanvasActions` context. It
is absent from `AutomationCanvasActions`, command catalogs, Agent Run, provider
tools, recipes, and the public Studio barrel.

The two review preconditions — preview presented, verification details
presented — are **caller-attested, and this ADR says so rather than implying
verification**. Each compares only against values the controller already holds,
so a holder of the review handle can satisfy them without rendering an `<img>`.
No stronger runtime check exists: inside one JavaScript realm every candidate
(taking the real `HTMLImageElement`, demanding laid-out visibility) is
satisfiable by that same caller, and the visibility variants would additionally
refuse honest reviewers whose preview is scrolled out of view. Containment is
therefore the fence, not the comparison: these actions live only on
`CanvasActions`, are absent from `AutomationCanvasActions`, and are named
nowhere under `src/lib` or `src/ui/automation`. That fence was previously true
but untested; `src/app/creativeStudioReviewFence.test.ts` now pins it both at
runtime and at compile time. If it ever falls, the two gates stop meaning
anything and must be redesigned rather than patched.

The action accepts only the opaque selected intent minted by the mounted review.
It consumes that intent synchronously before its first preparation await. A
second call, forged object, stale source, closed review, or already transferred
selection is refused. Closing or changing an untransferred review revokes it.

### 2. Preparation before mutation

The Canvas-owned lazy Studio host retains the exact detached source pixels,
font-readiness witness, candidate plan, brief, brand policy, references,
artifact, evidence, and decision behind private WeakMaps. Publication reruns the
closed candidate preparer for only the selected candidate and consumes its
one-use result before entering the mutation tail.

Preparation verifies the canonical candidate, source, materialization, preview,
evidence, and decision lineage. It also precomputes the capability-free V1
receipt, its canonical digest, and the selected-to-published session transition.
Those inert records are not exposed unless the Canvas transaction succeeds.
The first reviewed preparation records a domain-separated digest of every
prepared RGBA8 layer. Publication must reproduce that exact ID-neutral byte
witness and independently rebuild the complete compiled plan, document, and
layer graph; a self-consistent plan with different pixels cannot inherit the
reviewed preview digest.

Every publication mints a fresh bounded document identity. Layer, vector, and
effect identities derive from that document identity, not only from the
candidate digest. Re-publishing the same reviewed design therefore cannot alias
resources or effect caches owned by another open tab. Compiler layout frames
become layer geometry only; the published `Document.layoutFrames` remains an
empty array.

### 3. Exclusive zero-await mutation tail

All asynchronous parsing, hashing, font checks, raster preparation, and Web Lock
waiting finish before the first mutation. Inside the shared cross-tab execution
gate, Canvas rechecks the exact source document, history object, revision,
generation, replacement epoch, active tab, compositor, resource bridge, context,
editor-draft state, tab state, count limit, and retained-memory limit.

Canvas then acquires the opaque `DocumentTransitionToken`. From the first GPU
install through the final postcondition audit, the tail is synchronous and
contains no promise, callback, provider, storage, encoding, or browser dialog.
It:

1. marks the tab transition busy;
2. installs every exact prepared raster through
   `installLayerPixelsChecked`;
3. publishes one fresh dirty, unsaved revision-1 document with an empty History;
4. appends and activates exactly one new document tab;
5. proves the source tab and every pre-existing tab remain present and unchanged;
6. proves the source document's exact texture, mask, selection, and resource
   revision witnesses still match;
7. proves the new tab, document, History, installed texture identities, save
   metadata, and memory accounting match the prepared result; and
8. privately seals the receipt fact, clears busy state, and releases the
   transition token last before returning that fact to the UI.

The zero-await property is enforced across the whole **transitive callee
closure**, not just the tail function's own text. `captureBaseline`,
`rollbackPublication`, the canonical `exactDataWitnessMatches`, `tabStateMatches`, the
seal/complete pair, `requireCreativeStudioPublicationRecovery` and the tab/byte
estimators are all reached by a static call-graph walk in
`creativeStudioCanvasPublication.test.ts`, which fails closed on any callee it
cannot resolve to a declaration. The injected boundaries the walk cannot follow
— the `Pick<Compositor, …>` on the environment and the editor-store transition
members — are checked by their declared member types instead, with the
compositor list read out of the environment type rather than hand-copied. A
regex over one function body would have stayed green while any one of these
became `async`, reopening an awaited gap after the first GPU install.

Waiting for the shared Web Lock remains cancellable without consuming the
selected intent. Once the callback owns the lock, cancellation is intentionally
ignored and the bounded preparation/commit finishes under the exclusive gate.
When a pre-consumption tab-capacity check refuses publication, Studio can hide
while retaining that exact approval so the user can close another tab; all
post-consumption failures require a fresh preview and approval.

The result is an in-memory editable tab. It is not a disk save, Library record,
recovery checkpoint, Cloud backup, upload, or durable Studio settlement.

### 4. Rollback and quarantine

Before mutation, every refusal is a no-op. After a partial install or publication
failure, Canvas attempts every inverse operation: restore the exact source
session and tab timeline, dispose only newly installed resources, clear the tab
busy state, and audit the complete rollback.

Candidate resources are disposed only after the restored tab timeline proves
that no live tab still references the candidate document. A reentrant subscriber
that republishes the candidate during rollback therefore forces quarantine while
retaining those resources for reload, rather than destroying pixels under a
still-visible tab.

If that audit succeeds, the transition token is released and the user is told
that no editable document was created. If any store notification, resource
cleanup, restoration, or postcondition is ambiguous, Canvas retains the exact
token and enters `studioPublicationTransitionQuarantine`. No receipt is issued,
mutation remains blocked, and the UI truthfully requires a reload. Uncertainty is
never converted into success or an automatic replay. A closure-held terminal UI
witness complements the store quarantine so a subscriber cannot hide the reload
boundary by clearing a publicly writable Zustand field.

### 5. Receipt meaning

The V1 `StudioReceiptV1` is a capability-free fact about the exact successful
Canvas publication. It declares `new-unsaved-editable-tab`, revision `1`, the
fixed materializer and mapping versions, and exact brief/source/generation/
candidate/materialization/preview/evidence/decision lineage. It contains no tab
id, document id, handle, path, bytes, or mutation capability.

Publication does not persist the receipt in this slice. A future storage change
must require a separately reviewed process-local capability and compare the
exact receipt; parsing or possessing this inert record can never authorize a
document mutation or storage transition.

## Consequences

Creative Studio gains one local, explicit path from reviewed preview to editable
layers while preserving the original source tab. Failures are either exact
no-ops, proven rollbacks, or terminal recovery-required states. The workflow
adds no provider, hosted, filesystem, upload, generic automation, or storage
authority.

Rollback is a normal code revert. Existing selected intents and prepared
capabilities are process-local and disappear on reload; no data migration or
backfill is required.

## Superseded parallel design

A second publication design was developed concurrently under this same ADR number,
`0037-creative-studio-reviewed-publication.md`, backed by
`studio/publicationAuthority.ts`, `publicationActivation.ts`, `publicationHost.ts`,
`canvasExecutor.ts`, `preparePublication.ts`, `ui/canvas/studioPublicationIssuer.ts`,
`studioCandidateMaterializer.ts`, and `state/studioEditorPublicationWitness.ts`.

It was removed rather than merged, because it could not complete:
`mintStudioCanvasPostconditionCapabilityV1` returned `null` unconditionally, its
`postconditions` WeakMap was declared and read but never written, and its own tests
asserted that `null`. The receipt capability and persistence ledger were therefore
unreachable by construction, not merely uncalled. The parallel activation chain had
no callers and no tests.

Its preparation limits were also a looser three-field subset of the five enforced by
`prepareCandidate.ts`, and its `documentFileHandleRegistry` was superseded by the
Canvas-owned handle maps this design uses. Nothing from it was ported. Its text
remains in git history; it is not preserved here at a new number because it never
governed reachable code.

Three capability-free modules from that branch DO survive underneath this design and
are deliberately unwired: `storage/creativeStudioDatabase.ts`,
`storage/studioStorageIntegrity.ts`, and `intake/localIntake.ts`. Note that
`storage/studioStorageIntegrity.ts` currently has **no test file**, so its sign/verify
path has never had an assertion run against it; that must be fixed before any slice
adopts it.

A **fourth** module was also unwired, and it was not capability-free:
`src/app/creativeStudioAgentRunHandoff.ts` had no production caller, yet
`handoffCreativeStudioDecisionToAgentRunV1` writes the Agent Run goal mailbox via
`publishAgentWorkspaceGoalDraft` and forces workspace focus via `openAgentWorkspace`.
An unreachable module holding side-effect capability is precisely the shape the
reviewed-publication chain was deleted for, so it had to be wired behind a human
gesture or removed.

**It is now wired**, because the gesture already existed: the Delivery stage shipped
a disabled placeholder button, and the command palette's "Plan this with the agent…"
row had already established the draft-only pattern against the same mailbox. The
Delivery stage's button now reads **"Draft This Direction as an Agent Run Goal"** and
calls `offerCreativeStudioSelectionToAgentRunV1`, which composes the boundary over
`readCreativeStudioSelectedDecisionEvidenceV1` — a non-consuming controller read that
returns only parsed records plus the source-currency predicate, mints the contract's
own `outcome: 'selected'` receipt, and hands no source capability, candidate set,
pixels, or compiled plan across the seam.

Three properties are load-bearing and asserted, not asserted-by-comment:

1. **It drafts and starts nothing.** One text entry in the goal mailbox and one focus
   request; `liveRunGuard`, the editor document, the history, and the document
   replacement epoch are all unchanged.
2. **It spends nothing.** The one-use intent stays `open`, so Create Editable Document
   remains the only path that changes a document. Reading is repeatable; it starts
   refusing the moment the intent is claimed, the review is released, or the source drifts.
3. **The draft carries no lineage.** No digest, id, blob URL, brand policy, or image
   material reaches the goal text; the boundary's existing safety screens reject an
   unsafe brief rather than redacting it.

`src/app/creativeStudioAgentRunHandoffWiring.test.ts` proves 1–3 against a **real**
review and approval rather than a hand-built evidence set, which is the only way to
prove that the controller can actually produce a set the boundary accepts. Creative
Studio inerts the Agent Run column while it is open, so a successful draft hands the
shell back through the already-shipped "keep the approval" pause path; otherwise the
focus request would land on an inert surface.
