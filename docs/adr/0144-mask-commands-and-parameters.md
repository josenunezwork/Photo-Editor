# ADR 0144 — Layer mask gestures are commands; three carry bounded parameters

Status: Accepted — decided by the planning session under the owner's delegation.

## Decision

Every layer mask gesture is a named command with an explicit id and a declared side effect: mask to selection
(replace, add, subtract, intersect), copy, paste, copy to a named layer, feather, density, and the selection
refinement entry. "Reveal All" is titled "Add Mask" and keeps its id. Rotate 180° is a command
(`editor.image.rotate-180`), recorded as reviewed-local because the agent's resize tool carries only quarter turns.

The declared-parameters table for editor commands, previously closed at Color Range plus 21 photo actions, admits
three mask commands: feather (0–1000 px), density (0–100%) and copy to a named layer. Values are bounded by the same
descriptors their dialogs use and are refused, not clamped. Each is one reversible History command. The
`apply-photo-action` recipe step schema is unchanged, so a provider-authored plan still cannot carry parameters.

In Ask and the command palette the bare word "rotate" means Rotate 90° clockwise, and "mask" offers Add Mask when the
layer has none and view, invert or disable when it has one.

## Reason

Mask work was reachable only by modifier-clicking a thumbnail, which a person cannot discover and a command-line
agent cannot drive.

## Consequences

The command catalogue pin grows from 451 to 461 ids with none removed. The store and recipe surface pins gain the
mask clipboard and the three parameter descriptors.
