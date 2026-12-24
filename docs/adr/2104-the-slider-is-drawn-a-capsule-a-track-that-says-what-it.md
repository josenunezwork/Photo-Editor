# ADR 2104 — The slider is drawn: a capsule, a track that says what it measures, a plate while dragging

Decided under the owner's delegation, 24 December 2026. Amends the Slider paragraph of `docs/DESIGN_SYSTEM.md`.

- The thumb is a 9 x 16 px capsule in the same 24 px target. Its middle line is the value. At the default the line is a dot.
- `kind` draws the track: amount, size, opacity, hardness, feather, temperature, tint, hue, saturation, exposure. The colour kinds have no fill. `origin` still makes any plain track two-way.
- A drag catches on the default within 2.5 px and goes on from there, so no value is out of reach. Alt lets go. Keys never catch.
- A press on the default's tick, or a double-click, applies the default at once; only the thumb and the fill travel.
- The value plate belongs to a drag or a step key. It sits on the body, so no panel cuts it.
