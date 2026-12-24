# ADR 2083 — Draft ADR: one light may outlast 240 ms

Decided 2026-12-24 by the design advisor of the 2026-12-23 UI round, under the owner's delegation of design choices.

## Decision

- Nothing a person waits for runs longer than 240 ms, bounces or delays input. Before, nothing at all ran longer.
- The one longer thing is a glow: a light going out where something landed (a snap that caught, a selection that
  arrived, a dropped row). It moves nothing, blocks nothing and lasts 360 ms (`--motion-glow`, `MOTION_MS.glow`).
- On a control it is `.mo-glow`. On the photo it is `overlayPulse`, timed by the overlay's own frame loop, so an idle
  canvas repaints no more often than before.
- With reduced motion a glow is over the moment it starts, so nothing may depend on one being seen or finishing.
- The canvas keyboard focus ring is one hairline everywhere, as it already was with Ask open. Any shortcut pressed on
  the canvas shows it, and the 2 px frame read as a selection or an error.
