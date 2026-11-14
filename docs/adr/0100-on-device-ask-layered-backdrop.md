# 0100 — On-Device Ask Above an Existing Layer Stack

## Status

Accepted 2026-11-13 by the planning session, under the owner's standing delegation of product decisions for the continuous UI rounds; the owner has not reviewed this decision individually.
This amends the source-topology bound in [CP2 § 10](../../.codex/cp2-runtime-and-capabilities.md)
and [ADR 0082](0082-creative-partner-operations-and-regions.md) for person-typed,
on-device whole-photo requests only. Historical CP specifications remain unchanged.

## Decision

The new source tier **S4** uses `top-level-backdrop-adjustment`: one owned,
non-destructive adjustment layer above every existing layer. Existing layers are
immutable baseline inputs, including groups, masks, hidden layers, non-normal
blends, styles and editable text. They are never flattened, rasterised, reordered
or rewritten. Every replacement draft derives from that same baseline.

Admission requires an opaque native composite, live resource witnesses, canonical
document metadata and the existing source, memory, renderer and History limits.
Opacity is checked over every composite sample, not inferred from any layer's
opacity. Missing resources, translucent pixels or an unprovable graph refuse.
The model has no document lock flag; an entirely locked S4 layer stack refuses.
Individual locked layers in an otherwise editable stack remain unchanged.

S0–S3 retain their existing qualification. S4 does not admit model-origin work,
provider image capture, regions or protected-reference graphs. An ordinary selection remains context:
the existing selection-neutral compiler carries the identical selection through
the draft and Keep, and the native compositor applies its existing selection
semantics. No selection is cleared or accepted as a reviewed region implicitly.

## Publication and proof

The existing exhaustive native proof must bind the exact displayed frame before
Keep is available. Preview creates no History. The person's explicit Keep
publishes one checked document replacement and one History command; Undo restores
the previous document and composite. Baseline metadata and native texture/mask
identities must remain unchanged throughout preparation and publication.

No operation grammar, command ID, record version, provider consent, spending
default, engine worker protocol or automatic publication authority changes.

## Evidence

`layeredBackdrop.parity.browser.test.ts` at `cbd6a64d8` exercises the real WebGL2
adapter, compositor and History on both RGBA16F and RGBA8: seven operations on
24 × 16 fixtures with and without a selection, plus warmth at 2000 × 1500.
All 30 cases produce an exact proven frame, one-command Keep, unchanged baseline
metadata and native resources, a composite equal to the draft, and exact Undo.
Fixtures include a group, screen and soft-light blends, a layer style, text,
a mask and a hidden layer. The whole-photo release row records this evidence
separately from its previous native evidence and retains its 3 MP ceiling.

Co-located admission and compiler tests cover positive and refused directions,
origin and region boundaries, and prepared-graph identity. Desktop sample timing
is recorded separately from structural and native correctness evidence.

## Desktop measurement

On the shipped 1600 × 1000 seven-layer sample, at a 1440 × 900 viewport,
Chromium using ANGLE Metal on Apple M5 Pro, five native adapter cycles measured:

| Measurement | Samples (ms) | Median (ms) |
|---|---|---|
| Draft creation through exact proven frame, after admission | 113.9, 115.9, 112.6, 113.2, 106.2 | 113.2 |
| Native Keep | 8.7, 5.4, 5.1, 5.2, 4.9 | 5.2 |
| Mounted submit click through enabled Keep | 314, 363, 282, 441, 460 | 363 |
| Mounted Keep click through updated document | 204, 153, 228, 206, 222 | 206 |

Mounted measurements include Playwright actionability/polling, first-request
source admission, display scheduling and full exact proof. They are not an
isolated shader benchmark. The mounted draft median exceeds 300 ms; stage-level
attribution of the time beyond the native adapter has not been measured. Source
and candidate capture still examine the full 1.6 MP composite, including the
sample's group effects and styles, under the unchanged proof budget.

Real mouse clicks also verified draft → Keep → Undo at 1280 × 720 and 1440 × 900:
seven baseline layers before Keep, eight afterwards, one History command, seven
again after Undo, text still editable, and no page errors. The layered refusal
and Flatten offer disappear on successful admission without a panel change.


## Draft-size amendment

[ADR 0106](0106-drafts-preview-keep-applies.md) supersedes this decision's on-device megapixel policy and
preview-versus-kept pixel-equality requirements. Local drafts promise the same native operations and values at full
size; kept-result alpha, regional preservation, one-command publication and exact Undo remain required. Historical
qualification measurements above describe their original implementations. Model-origin limits remain unchanged.
