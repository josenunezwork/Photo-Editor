# ADR 0076: Exact Local Creative Correction and Bounded Instruments

## Status

**Accepted by the delegated implementing agent, 2026-09-06.** Assigned to CC-A by `.codex/north-star-creative-continuity.md` § Execution decision record, schedule committed at `e8456821`. The user explicitly authorized implementing all waves and delegated decisions. This acceptance is that delegated architectural decision; it does not replace the product user's per-use choices. This number comes from the program schedule, not an inferred directory gap.

## Context

The person needs an initial visual audition, a correction to a reviewed region, and one exact Keep/Undo. Existing Instant authority is bounded to its own plan. The existing reviewed-region coordinator publishes three separate commands (`agentSelectionScopedAdjustmentExecution.ts:48–68`); this decision requires a coherent native command instead. The generic mask executor is metadata-only (`agentLayerMaskExecution.ts:19–34`) and must not be used for this feature. Evidence baseline: `811cc8c4`.

## Decision and Closed Grammar

Allow an ephemeral, on-device Creative Session with one immutable reference, at most three retained alternatives, one selected candidate and one pending render. Initial eligibility is one source-verified opaque, normal-blend, untransformed raster with no pre-existing mask, active document selection, or unsupported effects/structure. Reviewed region coverage is detached from the editor selection state; a live global selection must be refused rather than cleared silently. Subsequently admit only the exact session-owned base/duplicate pair with valid identities, resources and owned fields. Arbitrary transparency, groups, clipping, layers and manual rebasing remain excluded.

Initial template `cc-warm-evening-v1` is exactly `color-temperature {temperature:0.18,tint:0}`. Initial selection freezes the whole-photo reference and does not mutate the editor. A regional correction has `{version,sessionId,documentFence,referenceCandidateId,regionHandle,target:'region',temperaturePermille,preservation:'keep-complement'}`. IDs are bounded local opaque handles; temperature is an integer −1000…1000 mapped by division by 1000, tint fixed zero. UI step is 10. Values are absolute against the initial source/reference, not cumulative deltas. The initial less-orange proposal may use 80. Reject unknown keys, nonfinite values, unsupported versions and stale bindings.

Region means explicit user acceptance of a canonical document-space alpha8 mask. Complement is exactly `255-maskByte`. Region nouns, a model response and a cached selection cannot mint acceptance. Keep the original full opaque audition underneath a source-identical duplicate with the regional temperature effect replaced and the accepted mask attached. No bottom complementary mask or generic pixel branch mixing is admitted. Source/compositor evidence must prove this exact graph.

The initial reference remains frozen across Keep and repeated corrections. Update the witnessed pair rather than adding duplicates. Starting another whole-photo audition starts a new reference/session. Foreign document/resource changes, source disposal, undo/redo, mask changes, cancellation, document switch and teardown revoke pending execution; fresh evidence is required afterwards.

### Accepted Later Catalog Extension

After the first journey's affected proofs pass, the same session architecture may expose Light Balance with `balanceMillistops` and `liftMillistops`, each integer −1000…1000. Inside exposure is `(lift+balance)/1000`; outside is `(lift-balance)/1000`; both stay within −2…2 EV, blackLevel fixed zero. Exactly two owned exposure instances apply to the accepted complementary regions. This visible instrument explicitly changes both treatments and must not claim that the complement stayed unchanged. Its comparison reference remains frozen. It is not available through the first region-only correction intent.

Three fixed whole-photo directions are admitted: warm-color is color-temperature temperature .18/tint0; tonal-contrast is brightness-contrast brightness0/contrast.18; soft-detail is clarity amount−.18/radius42. Registry evidence is `src/engine/ops/registry.ts:357`, `:171`, and `:617`; clarity is spatial (`opSpatialClass.ts:173`). Selecting one produces an inert audition; it does not silently replace the current correction reference or inherit a preservation guarantee. Explicitly selecting it as a new whole-photo reference creates a new session. Any regional use needs its own full-render preservation proof under this grammar before admission. No additional scalar or operation follows from a named direction.

CC1 owns canonical types/parsers. CC4 alone owns template/scalar mapping and pure candidate construction. CC2 owns mask/preservation proof; CC9 owns host/resource/native-history integration. Existing document/resource/speculation limits remain upper bounds, including the existing 24 MP/4 s restrictions; no budget is raised here.

## Invariant Proof and Execution

Preparation never publishes a document/history command. Exact preview binds recipe, source/ref/mask digests, document and resource generations, selected candidate and renderer evidence. Fully protected pixels must match the frozen reference under a fixed renderer-specific numerical oracle; feather pixels follow the explicit weighted compositor equation. Missing measurement is unverifiable. Tolerance cannot permit a changed protected recipe. This is numerical/structural preservation, not identity or taste certification.

One explicit Keep consumes a one-use in-memory capability bound to that exact preview, current document, History and resources. Recheck under the execution lock; prepare/admit resources before one native command publishes the entire graph/history transition. Before-publication failure leaves no intermediate graph/history/resource leak. Uncertain publication is reported honestly. Undo/Redo restores the entire preceding/selected graph and resources. Double activation cannot duplicate a commit. Each later Keep needs its own gesture and witness.

No generic command, unattended execution, provider egress, export, automatic retry, persisted authority or cross-document permission is created. Existing deny/Ask policy still applies. ADR 0070 Instant grants and advisory critics do not authorize these commits. Durable restore still means its actual documented new-tab behavior, not guaranteed in-place rollback.

## Feasibility Evidence

CC2 Wave 0 at `811cc8c4` ran actual Chromium/ANGLE Metal on Apple M5 Pro. Its report `/private/tmp/cc-regions/.tmp/cc2-wave0/REPORT.md` records an 8×4 asymmetric opaque fixture, branches temperature .6 and .1, and independent native-frame oracle `C+m(R-C)`: zero protected RGB mismatches in 24 samples; fractional errors .0002230775 RGBA16F and .0019223376 forced RGBA8, below fixed bounds 2^-11 and 1/255. Protected comparisons retain zero tolerance. Repeated top-effect replacement also passed unchanged bounds. Mask readback requires the existing vertical normalization helper; direct rows mismatched 30/32, normalized 0/32. Missing resources and live global selection each changed 16 protected samples, supporting their refusal. The RGBA8 result is a real forced fallback context on this GPU, not intrinsically unsupported hardware. This proves the narrow topology; it does not prove the exact .18 audition constants, canonical builder, UI, publication or Undo. Those remain integrated gates.

## Receipt and Consequences

Local ephemeral receipts contain session correlation, candidate/reference/mask digests, exact template/scalars, before/after generation/revision, preservation status/reason, command witness and prepared/applied/refused/cancelled/uncertain status. No pixels, paths, freeform goal, keys or reusable grant. Reload restores no session authority.

Release requires actual GPU masks/readback, exact displayed/committed frames, coherent Undo/Redo, cancellation/stale/race cases, resource accounting and repeated-pair proof. Preview-only may be released with an honest narrower label but does not complete the requested Keep/Undo journey. Human preference evaluation remains separate from functional proof and is not a blocker to an honestly scoped functional release.

Alternatives rejected: metadata-only masks; three commands labelled one Undo; changing the frozen reference after every correction; generic effect bags; automatic critic Keep. Implementation deviations belong in the CC0/CC2/CC4/CC9 specs and must not silently widen this grammar.

## Accepted Proof-Memory Admission — 2026-09-06

The first production Creative Session admits at most **3,000,000 source pixels**, in addition to existing dimension/resource/speculation limits. CC2 exports one pre-capture memory predicate; CC9 checks it before creating native readbacks or copies. The sum of original carriers, detached proof copies, source-alpha readback, canonical mask and retained scratch must be at most **512 MiB**, with GPU/History resources admitted separately under existing limits. Fail before allocation when the bound cannot be established. Never downsample evidence and label it a full-resolution proof.

This conservative engineering bound follows from four native RGBA float carriers plus source and detached ownership copies. Larger sources retain the established editing route with a truthful explanation; no automatic resize/flatten/source replacement is authorized. A tiled/streamed proof can extend this bound later only with actual full-resolution, cancellation, memory and precision evidence. Existing24MP/4s limits remain upper bounds, not a claim that this first proof implementation accepts24MP.

## Catalog composition precision and continuation — 2026-09-06

The accepted Exposure operation preserves linear HDR values. An exposure-bearing reference followed by a Light Balance branch can reach 16 within the closed catalog. Native composition therefore admits finite RGB values in [0,16], normalized opaque alpha, and uses the actual outside/inside branch carriers at full resolution. Original reference pixels remain provenance when Light Balance intentionally changes the outside treatment.

For each nonzero-mask component separately, let `A = max(abs(outside), abs(inside))`. The accepted binary16 composition bound is `2 ** (max(0, ceil(log2(A))) - 11)`, with A=0 using `2^-11`. Apply that component's bound, never the largest bound from another pixel. This is the spacing below the closed branch envelope; measured framebuffer conversion did not justify a nearest-rounding half-step assumption. Native Chromium/ANGLE Metal tests reached outside16 and observed error0.007720588235294201 against bound0.0078125. Forced RGBA8 remains bounded by1/255. Zero-mask components must exactly equal the actual outside render with zero tolerance. These are tested admission bounds, not a claim about every GPU's rounding.

The original warm-only preservation evaluator retains its [0,1] range and fixed bound. A separately named catalog-HDR preservation route may use the same component-wise HDR bound for a checked exposure-bearing reference: both the parent and candidate must still exactly equal the original reference at every zero-mask component. This preserves the original-complement promise; it is distinct from Light Balance's two-region composition evidence. Exact source/graph/frame/resource identity remains independently required.

Directions may replace a previous whole-photo Keep only when the actual current document is the exact owned, single-raster treatment. The bounded builder preserves the current revision and metadata and reuses the same raster resource. It refuses a committed regional pair. Such a pair remains editable with regional controls and Light Balance; switching to a new whole-photo reference requires the user to Undo the paired Keep explicitly. There is no automatic Undo, resource removal, arbitrary branch reconstruction or frozen-source revision rollback.
