# ADR 2117 — Draft ADR — A badge is a group with one shape and one text

Decided 24 December 2026 under the owner's delegation of product decisions.

- A badge (`ui/badges/`) has no saved kind of its own. It is a group holding exactly one live shape and one live text,
  and `model/shapeWithWords.ts` knows it by that alone. A group a person built the same way, or one from an older file,
  behaves the same.
- With Move's Auto-select on layers, a press on either half carries the group. A half that is already picked in the
  Layers panel still moves alone. A double-click anywhere on the shape opens the words.
- While the words are typed they keep the middle they had when the edit opened and get smaller before they leave the
  shape (`state/textInShape.ts`). This holds for centred text without a box that already stands inside a closed shape.
  Moving, boxing, resizing or aligning the text to a side by hand ends it for that edit. Nothing about it is saved: the
  result is an ordinary font size and position.
- Adding a badge and typing its first words are one History step: the commit takes the adding step back and adds the
  badge again with the typed words, but only while nothing came between. Otherwise the words are a step of their own.
- A text dragged alone takes the middle lines of a shape with its middle only. Its top and bottom edges used to catch
  on the same line a few pixels away, so the true middle was hard to hit.
