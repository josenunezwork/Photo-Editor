# 0099 — On-Device Ask Uses the Native Effect Ranges

## Status

Accepted 2026-11-13 under the owner's direction for round MAGIC1 ([the photo answers](../../.codex/magic1-20261113-the-photo-answers.md))
to make Ask the best-feeling AI editor. The number was assigned by the round's orchestrator with the decision; the
lane that implemented it (MAGIC1 L3) records it. It **amends [0082](0082-creative-partner-operations-and-regions.md)'s
sentence** "CP may propose only the discriminated seven-operation grammar and numeric bounds in CP0/CP2" for one
origin: a request a person typed and the device drafted. For anything a model proposes, that sentence stands
unchanged.

## Context

[CP2 § 2](../../.codex/cp2-runtime-and-capabilities.md) set Ask's numeric bounds — temperature −600…600 ‰, vibrance and
saturation −400…400 ‰, brightness, contrast and clarity −300…300 ‰, exposure −2…2 EV — when the same grammar bounded
what a **model** may propose. CP2 itself describes them as "deliberately conservative CP limits [that] sit inside
editor capability; they are not current provider authority or validated photographic thresholds", and forbids
approximating a request and declaring success.

On the device there is no model. The person typed the words, the draft is a preview, and nothing changes until their
explicit **Keep** on the exact frame shown. Measured on the MAGIC1 grammar, the conservative bounds became Ask's own
ceiling rather than the editor's:

- "Warmer" defaults to 480 ‰ (it has to, to be visible at fit), so one "more" reached 600 and the second answered
  "That's as far as Ask can take warmth here." The native temperature effect runs −1…1, i.e. ±1000 ‰. Vibrance had
  the same squeeze (default 300 of 400 in the "vivid" recipe).
- "Black and white", "monochrome" and "grayscale" produced no draft: full desaturation is saturation −1 natively,
  the bound was −400 ‰, and CP2 forbids approximating. Ask pointed at the Looks list instead.

## Decision

1. **Two tables, chosen by origin.** `assignmentValidation.ts` keeps CP2 § 2 verbatim as
   `CREATIVE_ASSIGNMENT_CP2_FIELD_RANGES_V1` and adds the on-device table
   `CREATIVE_ASSIGNMENT_OPERATION_FIELD_RANGES_V1`, whose six amount fields Ask names take the native slider range
   from `src/engine/ops/registry.ts`: exposure −8…8 stops (−8000…8000 milli-EV); brightness, contrast, temperature,
   vibrance, saturation and clarity amount −1…1 (−1000…1000 ‰). Tint, clarity radius, Gaussian blur and sharpen keep
   their CP2 values. The graph wire grammar admits the on-device table, because a graph carries no origin and a
   person's draft must survive parsing everywhere it travels.
2. **A model is still held to CP2 § 2**, at every point it can propose a value:
   - `providerResponse.ts` parses a provider proposal with the CP2 parser, and the provider tool schema
     (`providerPrompt.ts`) is generated from the same CP2 table;
   - the model route of the grammar (`interpretCreativeAssignmentForModelV1`) steps and clamps inside CP2, and a
     look or black and white beyond CP2 is unserved there;
   - the coordinator refuses (`invalid-input`) a model-origin interpretation or draft — including a revision — that
     moves any value outside CP2 (`creativeAssignmentGraphWithinCp2BoundsV1`). A value carried in unchanged from
     the graph the request started from (black and white the person asked for on the device, say) is not a model
     proposal and stays as it was; a model may not move it.
3. **Monochrome is reachable on the device.** "Black and white", "monochrome", "grayscale", "greyscale", "b&w" and
   "desaturate it" draft saturation −1000 ‰ with vibrance 0 (the native shader is grey only then) and reply
   "Black and white". "Black and white film" drafts the same and adds that the B&W Film look, which also adds
   grain, contrast and a vignette, is in Looks. "More colour" and "a bit of colour back" step saturation back up;
   "less saturated" and "muted" remain partial steps.
4. **Default steps do not change.** Each default and small step is the one MAGIC1 L2 measured for visibility.
   "More" now has at least three steps past every default, and the last lands exactly on the native limit with the
   existing `at-limit` hint.
5. Ask's own exploratory proposals that are not a person's words — taste probes — keep CP2 § 2.

## What does not change

The seven-operation discriminated grammar; explicit **Keep** on the exact frame shown, after its check; the
exact-frame proof; one History command per Keep (ADR 0076, ADR 0080, ADR 0082's publication); no automatic Keep;
what is sent to a model and when. `treatmentMapping.ts` still refuses any value the live registry does not accept,
so the on-device table can never exceed what the effect accepts. Persisted records keep their version: every record
valid before still parses (the wire range only widened). The `.codex/` specifications are historical and are not
rewritten.

## Consequences

- A person can take warmth, vibrance, saturation, contrast, brightness, clarity and exposure as far as the Inspector's
  own sliders, by words, and can make a photo black and white with Ask.
- Two shipped looks, Bleach Bypass (saturation −55 %) and Clarity Pop (clarity 60 %), now fit the seven native
  operations and are drafted by name on the device, as Vivid and Matte Fade already were. Like those, they are
  drafted in the graph's canonical operation order, which for pointwise operations can differ slightly from the
  Looks list's node order; this is an existing property of look projection, not new to this record.
- A manual demonstration of exposure between 2 and 8 stops is now admitted, since a person's own manual value is
  on-device input.
- A graph written by this build with a value outside CP2 does not parse in an older build.
- Model-backed Ask is unchanged; widening what a model may propose would need its own qualification and record.

## Qualification performed

`src/lib/automation/agent/creativePartner/nativeRanges.parity.browser.test.ts` drives the real WebGL2 pipeline
(headless Chromium, float working precision and the forced RGBA8 fallback) from an 8-bit 24 × 16 source. For
temperature (−1000, 500, 1000), exposure (−8000, 3000, 8000), contrast (−1000, 600, 1000), brightness 1000 with
contrast −1000, vibrance (−1000, 700, 1000), saturation (−1000, 600, 1000) and clarity (−1000, 600, 1000 at radius 8),
each case: the draft renders and is `draft-ready` with an `exact` frame and proven evidence bound to it; Keep
commits; exactly one History command is added; the native effect's parameters equal the mapped draft values; the
kept composite equals the draft's pixels; Undo restores the source pixels exactly and removes the effect. At
saturation −1000 every pixel's R, G and B are within 1 of each other (a −900 mutant measures 12). A deep-colour
(16-bit) source was not exercised; the harness uploads 8-bit layers.

The grammar's limits are pinned by `intentCompiler.nativeRanges.test.ts` (each table range equals the registry's;
three-plus "more" steps ending on the limit; black-and-white phrases; the model route at CP2) and the origin split by
`assignmentCoordinator.test.ts` (*ADR 0099: Ask's numeric bounds split by origin*). Removing any leg of the split —
origin-blind ranges, the provider's CP2 parser, either coordinator check, or the carried-value exemption — fails a
test. A real-browser pass on the mounted editor walked "make it warmer" → "more" ×3 → "less" and "black and white" →
Keep → Undo (recorded in the MAGIC1 L3 lane report).


## Draft-size amendment

[ADR 0106](0106-drafts-preview-keep-applies.md) supersedes this decision's on-device megapixel policy and
preview-versus-kept pixel-equality requirements. Local drafts promise the same native operations and values at full
size; kept-result alpha, regional preservation, one-command publication and exact Undo remain required. Historical
qualification measurements above describe their original implementations. Model-origin limits remain unchanged.
