# ADR 2099 — Every value is direct: the slider and the number field

Decided on 2026-12-24 under the owner's delegation (UI round 2). Amends "Slider" and "Numbers" in `docs/DESIGN_SYSTEM.md`.

- **The thumb rests at 14 px** and is 16 px under the pointer (was 16 and 18). The size changes at once; only the halo's
  light fades. The fill rests at three quarters of its ink and takes all of it under the hand or with focus, so one
  slider in a column carries the weight.
- **A tick marks the default** (`defaultValue`) as it already marked zero. Double-click anywhere on the slider puts the
  default back, not only on the thumb. A press on the track brings the thumb's centre exactly under the pointer.
- **Alt with an arrow key** moves a tenth of a step where the step is a fraction. Where the step is whole, one step stays
  the finest: those values are counts and percentages their callers keep whole.
- **`trackGradient`** draws a color scale as the track, without a fill.
- **A number field scrubs from the figure itself**, until it has focus; then a drag selects text. A slider's readout in
  the options row turns into a field on a click.
- **Every `DraftNumberInput` reads sums** (`math` is on by default). "-5" takes five away in a field that cannot hold a
  negative number and is minus five in one that can. "50%" is halfway along the range of a field that does not count in
  percent. A field's own reader is asked first and keeps its meaning.
