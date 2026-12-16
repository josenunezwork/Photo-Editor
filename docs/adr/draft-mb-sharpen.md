# ADR — Draft — Sharpen and Clarity draw no coloured or dark outlines

## Status

Proposed. Decided by the lane (product decisions are delegated). Amends how Ask's sharpening and clarity render
([0099](0099-on-device-ask-uses-native-ranges.md)); keeps Unsharp Mask as GIMP's filter (`GIMP_ALGORITHMS.md` §4.2).

## Context

Sharpen and Clarity added `amount × (pixel − blurred)` to red, green and blue separately, with no limit. Each channel
overshot on its own, so dark grey print turned black or navy, coloured edges changed hue, bright edges got a glowing
rim, and flat areas gained noise. Ask's "make it sharper" (scale 0.9 at 1.5 px per 1500 px of long edge) and every
Clarity slider value showed it plainly at 100 %.

Saved work holds these nodes: documents, History, saved Looks, built-in Looks (presets), project methods, kept Ask Looks
and engine programs. They must keep rendering byte for byte.

## Decision

**One function for both effects, two settings** (`src/engine/ops/edgeSafeDetail.ts`, GPU twin
`src/engine/shaders/ops/edgeSafeDetail.ts`):

- Work on Oklab lightness only. The change is applied as a lightness delta on the pixel's cube-rooted LMS, so a and b
  (hue and colourfulness) stay, and a zero change returns the pixel exactly. A pixel pushed out of gamut steps back
  towards its own original value per channel, not towards grey, so it keeps its colourfulness.
- Highlights and shadows roll off softly (tanh, using at most 60 % of the room left to white or black) instead of
  clipping, so black print does not turn solid black.
- Each pixel is limited against the lightest and darkest of its eight neighbours; transparent neighbours do not count.
- **Sharpen** (and Ask's "make it sharper") uses the same Gaussian as before, the slider value × 2, eases off detail
  under about 1 % lightness, and may pass its neighbours by `min(0.04, 0.2 × their range + 0.015)` lightness. A
  small overshoot of 2–4 L* is what makes good sharpening look crisp; 0.2 L* (the first version) looked unchanged.
- **Clarity** uses an edge-aware base: a guided filter (He, Sun and Tang 2010) on lightness, σ = radius / 2,
  ε = 0.004. Strong edges sit in the base, so they are not boosted and draw no glow or dark band, and flat areas next
  to them are not darkened. Texture and local contrast are boosted × 6 with the old mid-tone weighting, eased off
  under 0.4 % lightness, and approach a limit of the neighbours' range again + 0.004 softly (tanh) rather than being
  clamped flat. Negative Clarity smooths towards the base and never inverts detail.

**Versioning follows the hidden-parameter precedent** (`finishLayers`, `subjectSafeMask`): a node with
`params.edgeSafe === 1` uses the rule; a node without it (every saved node) runs the old shader and the old CPU loop,
whose code is unchanged.

- `createNewAdjustmentNode` adds `edgeSafe: 1` for Sharpen and Clarity. The menu commands, Add Adjustment Layer and the
  menu preview use it. Reset keeps the parameter.
- Ask's live compiler (`ownedGraphCompiler`) adds it to the Sharpen and Clarity nodes it writes.
- `createAdjustmentNode` and `mapCreativeAssignmentTreatmentV1` do not add it, because built-in Looks, recipes, saved
  methods, kept Ask Looks without captured nodes, and engine programs rebuild their nodes through them. The
  layer-program contract does not admit the key, so engine planners cannot ask for it.
- Unsharp Mask is unchanged for new nodes too: it is GIMP's per-channel filter.

Screen, export, the Ask draft and Keep run the GPU executor; the CPU path in `layerProgramAdjustments.ts` (CLI and
worker renders) has the same rule. The browser test holds the GPU within 2e-3 of the CPU for Sharpen and 6e-3 for Clarity (half-float rounding amplified
by the gain on saturated colours; measured 4.1e-3).

## Evidence

Nine photos (print on a label, dark engraving on grey metal, coloured print, linen, suede, a knife blade, a face, a
plant, a noisy print), each rendered and exported by the editor in a browser, 360 px at 100 %, old node ("today")
against new node. Benefit is measured as well as faults: local contrast = spread of L* in a 4–20 px band-pass,
texture = spread of L* detail away from strong edges, both as a ratio to the original.

- Ask's "make it sharper": texture 1.50–2.01 (today 1.64–2.25, first version 1.13–1.43); overshoot at the 99th
  percentile 2.9–4.5 L* (today 6–39); colour change at edges at least 60 % below today on every photo where today's
  is above 1 (label print 12.3 → 1.1, noisy print 10.7 → 0.7, coloured print 8.3 → 0.6).
- Clarity 0.3: local contrast 1.08–1.87 and texture 1.10–2.00 (first version 1.07–1.33 and 0.85–1.31); halo in flat
  rings next to strong edges ≤ 1.3 (today up to 16.2); colour change at edges ≤ 0.71 (today up to 13.4). Clarity 0.1
  is subtle (local contrast 1.03–1.39); 1.0 is strong (1.16–2.28) with halo ≤ 1.7.
- Print-heavy photos (label, coloured print, noisy print, knife) gain little local contrast (about 1.1) at any gain:
  their contrast sits in strong edges, which the rule leaves alone on purpose.
- Blind pairs at 100 %, majority of three independent judges per pair, names hidden: Ask "sharper" is clearer than
  the original on 9 of 9 and more natural than today on 7 of 9 (lost the plant and the engraving). Clarity 0.3 at
  gain 6 is clearer than the original on 7 of 9 (lost the label and the knife) and more natural than today on 8 of 9;
  gain 5 scored 6 of 9 and 8 of 9.
- Speed, GPU (Apple M5 Ultra, ANGLE Metal), old → new: 12 MP Sharpen 5 → 3 ms, Clarity 2 → 3 ms; 24 MP Sharpen
  5 → 5 ms, Clarity 3 → 5 ms. CPU path (CLI and worker renders): 12 MP Sharpen 2.3 → 3.7 s, Clarity 2.2 → 6.9 s;
  24 MP Sharpen 3.1 → 6.4 s, Clarity 4.5 → 14.4 s.

## Consequences

- Clarity no longer darkens text to black, saturates colours or darkens regions near edges; it adds texture and
  local contrast instead. Someone who liked the old punch on print and graphics gets less there.
- The CPU path is about 1.6–3× slower (guided filter, Oklab per pixel). Screen, export and Keep run on the GPU and are
  not affected.
- Without float colour buffers (RGBA8 fallback) the guided filter's moments lose precision; Clarity still runs but is
  coarser.
- Out-of-range channels no longer come from Ask's sharpening; one masked-region parity fixture relied on them and now
  asserts the range instead.
- The CPU preview for Ask on a set of photos (`askSetWorkerOps.ts`) still approximates the old per-channel sharpening;
  the full-size Keep uses whatever node the kept Look captured.
- Old documents keep the old look until the node is replaced; there is no in-place upgrade.
