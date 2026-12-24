# ADR 2085 — Draft ADR: the brush starts at Flow 100%

Decided 2026-12-24 by the design advisor of the 2026-12-23 UI round, under the owner's delegation of design choices.
A changed default: it lands alone, with the full gate.

## Context

Flow started at 35%. Someone who picked Brush and black and dragged once got a see-through grey, with Opacity reading
100%, so the brush looked broken. The Pencil and Eraser share the value and looked half-working too.

## Decision

- Flow starts at 100%: one pass lays the full colour, up to Opacity. Double-clicking the Flow slider resets to 100% too.
- No other default changes, nor does the Flow control, its keys, or how a stroke is built (ADR 0318).

## What people see

- Tool options are not saved, so there is no stored Flow to keep and nothing to migrate: everyone starts at 100% the
  next time the app loads. Someone who liked the soft build-up sets Flow lower, once per session.
- Clone Stamp, Dodge / Burn, Sponge, Blur / Sharpen and Quick Mask painting read the same Flow. One pass now reaches the
  Exposure or Rate that is set, where it used to reach about two fifths of it, so those strokes are stronger.
  Healing and Smudge do not use Flow.
- Finished documents do not change: strokes are saved as pixels.
- Batch runs do not change. Only strokes made by hand on the canvas read this option; the one other user of the brush,
  refining an area in Ask, sets its own Flow.
