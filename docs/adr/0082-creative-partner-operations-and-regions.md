# 0082 — Composed Photographic Operations and Reviewed Regions

## Status

Accepted for implementation, 2026-09-06, under the owner's instruction to implement the accepted CP program through completion. Assigned CP-C by the committed [CP0 schedule](../../.codex/cp0-contracts-and-decisions.md) at 4fa231a2; root is author/integrator. This is architectural acceptance, not a product-user sharing or publication gesture. No sibling may reuse this number.

## Decision and invariants

CP may propose only the discriminated seven-operation grammar and numeric bounds in CP0/CP2: exposure, temperature/tint, brightness/contrast, vibrance/saturation, clarity, Gaussian blur and sharpen. The capability registry independently qualifies each operation, scope, source topology and artifact. Structural parsing alone does not make an operation executable. W1 exposes only qualified exposure/temperature.

No generic parameter bag, editor command string, script, shell or provider-authored resource identity is admitted. CP01 validates shape/bounds; CP06 alone maps to native parameters and canonical order; the native host supplies source/resource identities. Missing/guided/unsupported clauses remain visible after partial Keep.

One active target and at most three retained region bindings are allowed, with one explicitly frozen protected reference. W1 qualifies one binding; later stages must prove retained successive regions. Pointer-up, segmentation, nouns, proposed candidates and metadata clones never accept a region. One explicit Use This Area action accepts a source/frame-bound detached alpha8 mask through private admission. Ordinary editor selection is neither mutated nor silently cleared. Refinement uses bounded provisional history and reviewed provenance.

Canonical protected coverage p produces complement 255-p. Zero edit support means exact unchanged native channels; feather support is a bounded blend and is never labelled unchanged. A local correction's parent and an ongoing protected reference are distinct. Changing targets retains earlier graph bindings. Capacity refusal keeps previous work. Complete protection composition must restore/blend against its frozen reference, not merely mask an already-different parent.

Spatial sampling permission and unchanged output are separate: a blur may sample protected input without changing protected output. Each spatial operation needs full-resolution footprint, halo/seam, precision and preservation qualification. No face identity, skin texture, arbitrary object or generative recovery guarantee follows from a reviewed mask.

Streaming evidence retains exhaustive pixel/channel coverage, canonical orientation, source/resource/renderer identities and alias-proof ownership. Missing, duplicate, reordered, stale or overlapping tiles refuse. Sampled statistics never become full preservation proof.

Keep remains ADR 0080's exact private publication. Existing V1 tolerances, mask handles and source fences stay intact; new native backends qualify separately. No numerical/resource/bundle fence is weakened to claim readiness.

*Amendment, 2026-11-13:* [ADR 0099](0099-on-device-ask-uses-native-ranges.md) widens the numeric bounds for one
origin only — a request a person typed that is drafted on the device — to the native effects' own ranges, after
native qualification at their extremes. What a model may propose keeps the CP0/CP2 bounds above, and the seven-operation
grammar, exact Keep and its proof are unchanged.

## Evidence and rollout

The [CP execution ledger](../../.codex/cp-execution-ledger.md) records exact implementation, native, mounted, artifact and quality evidence separately. [CP4](../../.codex/cp4-execution-and-verification.md) defines packet ownership and blocking joins. Preserve legacy behavior until each new path qualifies; the existence of this record does not make an unmounted feature complete.


## Draft-size amendment

[ADR 0106](0106-drafts-preview-keep-applies.md) supersedes this decision's on-device megapixel policy and
preview-versus-kept pixel-equality requirements. Local drafts promise the same native operations and values at full
size; kept-result alpha, regional preservation, one-command publication and exact Undo remain required. Historical
qualification measurements above describe their original implementations. Model-origin limits remain unchanged.
