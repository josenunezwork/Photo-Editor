# ADR 0278 — Draft ADR: Enter applies in Create Shape Selection and Edit Anchor

Status: draft (u-shapeapply). Product decision taken under the owner's delegation (2026-12-13): Enter applies when
the values are valid.

## Context

Both dialogs were built on the rule "only the Apply button applies": every number field swallowed Enter
(`event.stopPropagation()` and nothing else), and Apply was natively disabled with no reason given. People press
Enter after typing a number and nothing happened, while the invalid-numbers sentence was printed even when the
numbers were valid.

## Decision

- Enter in a number field (not during IME composition, not a key repeat) runs the same `applyDraft` as the Apply
  button. It is still one explicit gesture, and it still goes through the existing refusals: a retired, consumed or
  busy visit, or numbers that do not parse, apply nothing. In Create Shape Selection the visit is consumed once, so
  a second Enter does nothing. In Edit Anchor each Apply already adds its own Undo step; Enter behaves the same.
- Enter never reaches the editor's own shortcuts from these fields (default prevented, propagation stopped).
- While the numbers are invalid, Apply stays focusable with `aria-disabled="true"`, a tooltip and
  `aria-describedby` naming the reason. A busy or finished visit still disables Apply natively; the status line
  says why.
- The invalid-numbers sentence shows only while the numbers are invalid. The "Position … · px" line is removed:
  every field label already carries its unit.
- Blur, switching point and closing still apply nothing.

## Consequences

The contract comments on both dialogs now name Enter. Tests: `ShapeSelectionDialog.test.tsx`,
`VectorAnchorGeometryDialog.test.tsx`.
