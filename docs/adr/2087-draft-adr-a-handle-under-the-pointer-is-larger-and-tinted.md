# ADR 2087 — Draft ADR: a handle under the pointer is larger and tinted

Date: 2026-12-24. Decided in the editor UI round on the owner's direction ("every editor tool should look better, feel more alive").

## Context

A handle grew by 2 px under the pointer and kept its white fill. On a busy photo the change could not be seen. A layer that lined up with another drew a line in the same ink and weight as its own outline, so the snap was easy to miss.

## Decision

- Under the pointer a handle grows by 4 px (was 2 px) and its white fill takes a light tint of the canvas ink. Held or selected it stays at that size and fills with ink. It never changes hue.
- The change shows in the frame the pointer arrives. It is not eased.
- A crop grip stays white: 3 px wide at rest, 7 px under the pointer, 9 px when held.
- A line a dragged box lines up on has a dot at each end of what it joins. As it catches it is lit in the same ink, and the light fades over `MOTION_MS.glow`. With reduced motion there is no light.

## Consequences

- This amends "Under the pointer a handle grows by 2 px" in `docs/DESIGN_SYSTEM.md`, "Canvas cursors and marks".
- Hit areas, grab radii and snap positions are unchanged.
