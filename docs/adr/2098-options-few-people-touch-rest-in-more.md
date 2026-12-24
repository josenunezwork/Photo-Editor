# ADR 2098 — Options few people touch rest in More

Status: accepted, 24 December 2026, decided under the owner's delegation for UI round 2.

The options row used to show everything that fitted and send the overflow to More. It now shows what a tool needs every
time, in one order: name, the values that matter most, mode, the rest, More.

- An option few people touch rests in More while it is at its default. Once changed it joins the row, so a setting that
  shapes the result is in sight. Set back to its default, it stays until the tool changes.
- When a changed option does not fit, More carries a dot. Symmetry follows the same rule and no longer pushes Opacity out.
- The four selection tools start with New, Add, Subtract and Intersect at the same place, as every brush starts with Size.
- Exposure and Rate take Opacity's place; Opacity and Flow rest in More for those tools.
- The row holds no help sentences. They are in tooltips.

No option was removed, and none is more than one click further away. Stored tool options are unchanged.
