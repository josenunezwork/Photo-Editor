# ADR 0008: Graduated Agent Authority

## Status

Accepted. Interactive S remains available, Procedure M has a dedicated local
reviewed-procedure lane, and Project L remains reader-first/non-mutating.

## Context

Agent Run is safe today because its review policy is literally **after every mutation**. Larger reviewed procedures and adaptive batches need bounded progress without turning a provider plan or a self-computable digest into authority.

## Decision

### Profile Budgets

Three policy descriptions are closed and non-authorizing: interactive S (8 turns, 4 mutations, 5 observations, each mutation reviewed); procedure M (16 mutations, spans of at most 4 checked-local mutations); and project L (1,000 targets, 16 mutations per target, milestones of 25 targets). The existing **after every mutation** behavior remains literal and unchanged. Every mutation, including a checked-local mutation, has an internal checkpoint.

### Procedure Review and Compatibility

Procedure M is explicit local opt-in only. Its default policy is review after
every mutation with the interactive four-mutation cap. Only a separately
human-approved, derived schedule for a qualifying checked-local import is
available. That acknowledgement permits an exact preview but is not execution
authority. The exact reviewed preview mints the local, non-importable one-use
activation witness required at runtime; running consumes it. That path admits at
most 16 mutations and spans of at most four checked-local mutations when their
declared invariant is machine-checked; this does not weaken mandatory final human
review. Imported plans are proposals and inactive. V1 and V2 execution remain
unchanged. A reader-first adaptive-job rollout (read, measure, and present only)
is required before any project-scale mutation rollout.

### Observation Algorithm

The fixed visual diff algorithm is `srgb8-rgba-absolute-v1`: a pixel changed when any RGBA byte differs (one byte is the threshold), and metrics are basis points. A provider may request only a bounded read-only rectangle. It cannot select a region or mutate from that request.

### Adaptive Jobs

Project L is reader-first: it may enumerate eligible targets, take the bounded observations, resolve values within an approved envelope, and show measurements and proposed work before it is allowed to mutate any target. Its canary and milestone controls are future admission work, not an implied right to execute.

### Mask Authority

Mask-scoped authority is a process-local, one-use capability, not a public hash verifier. The public descriptor is correlation-only and has a domain-separated fingerprint; it cannot create consent. It correlates exact project, document, intent, proposal, observation, treatment-policy, preview, source, target, revision, generation, and mask fingerprints. A reviewed UI boundary separately mints an opaque review token only after validating that whole descriptor, the exact in-memory project/session and document objects, the exact preview digest, a copied alpha8 mask, dimensions, localized-mask inspection (nonempty, not full frame, and at most 50% selected), and a mandatory asynchronous mask hash. The module-private token record holds that exact reviewed state and is consumed to mint a capability. Capability mint repeats descriptor/mask/dimension/hash verification and requires the same project/session and document objects. The capability binds those exact objects, generation, revision, target and source digests, copied alpha8 bytes, dimensions, bounded spatial-policy area, and Regional Blur parameter range. Consume repeats every current correlation comparison, mask inspection, and hashing, and marks the capability used before any await. A stale, mismatch, range, bounds, or hash failure revokes it. The sole eligible treatment envelope is cosmetic Regional Blur; it is not redaction and always requires final exact-result human review. Sensitive treatments require their own exact-result approval.

## Consequences

All wire parsers use detached, frozen exact schemas and reject accessors, symbols, hidden keys, unusual prototypes, sparse arrays, and unsafe numbers. Receipts are chained and revision-correlated. The retry registry has one Gaussian alias correction only; unknown, invalid-argument, stale, consent, budget, authority, commit-uncertain, and spatial failures are terminal. Goal envelopes contain only bounded operation/postcondition correlations: never raw user goals or provider output.

## Compatibility

V2 execution is not reused by V3. Existing V2 procedures and
after-every-mutation flows keep their semantics. Procedure M introduces only its
dedicated local reviewed execution: no provider call, upload, durable capability,
Jobs record, file/shell/Python access, general browser automation, project-scale
execution, or spatial authority.

## Rollback

Disable the Procedure M and future Project L admission points and discard
in-memory capability state. Interactive S remains available with its present
per-mutation review. No durable migration or editor-pixel upload is introduced.

## Evidence

Focused Procedure M coverage exercises the derived review plan and schedule
boundary, one-use exact activation and milestone-permit consumption, policy
caps, and terminal recovery. Mounted local browser coverage exercises qualifying
approval, the after-every-mutation fallback, preview/review boundaries,
revert/recovery, and the absence of companion or Jobs activity. Typecheck and
relevant project verification remain required for changes to the runtime lane.

### Evidence Limitations

This ADR makes no provider-quality or deployment claim. It does not claim hostile-input coverage beyond the tests that have actually passed, and no contract in this document is runtime execution evidence.
