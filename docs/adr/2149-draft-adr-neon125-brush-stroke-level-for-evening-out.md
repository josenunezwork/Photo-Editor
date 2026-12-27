# ADR 2149 — Draft ADR (`neon125`): Brush stroke `"level"` for evening out blotches, creases and uneven skin

- **Status:** Draft (decided by `neon125`, 2026-12-27; adds to ADR 2131)
- **Context:** Retouching uneven walls, creased cloth or blotchy skin requires leveling slow brightness and color cast variations while leaving fine grain, weave and pores intact. `lighten` and `darken` with `"even": true` look for one discrete shadow or bright patch with a rim; on blotches without one clear shadow they find nothing, and on long soft shadows they take one uniform step and leave patches behind.

## Decision

- Extend the closed hand stroke contract (`src/lib/hand/contract.ts`) and Ask's closed hand answer schema (`src/lib/automation/agent/creativePartner/hand/handAnswer.ts`) with one new tool: `"level"`.
- `"level"` always works inside a closed outline (`"area": true`) and accepts optional `"soft"` (default 24 px of the shown picture), `"size"` (finest pattern scale that stays, default `soft / 3.5`, at least 5 photo pixels), `"amount"` (0.02 to 1, default 0.6), `"corners"`, `"hold"`, `"thing"`, and `"not"`.
- The stroke reads the area and a surrounding rim (`~2/3 * soft` wide) in linear-light log2 RGB (excluding `"not"` and outside-`"thing"` pixels before smoothing), smooths at pattern scale (`size`), fits a robust plane through the rim across nine seeds (whole rim plus eight 45° half-planes) normalized to the rim's bounds so two-material splits cannot masquerade as a smooth lighting ramp, rejects rim outliers beyond `max(0.35, 2.5 * s)` stops, refuses when more than a third of the rim is unusable, carries the good rim light smoothly inward with `spreadKnown`, and applies only the slow difference fading smoothly inward from strictly inside the outline so texture stays untouched and nothing leaks outside. `unevenAfter` is measured from the leveled output pixels.
- `lighten` and `darken` remain unchanged in pixel output; only their `"Nothing darker/lighter ... was found"` report appends `"For blotches without one clear shadow use \"level\"."`.

## What may now happen

- When a person explicitly sends a request in Ask or runs the hand CLI, a model may emit `"tool": "level"` strokes within the closed stroke contract to even out slow unevenness inside an outline on one material. The result arrives as a draft layer like every other stroke, and only the person's explicit **Keep** changes the document (one Keep = one History step; one Undo removes it; Discard leaves nothing behind).

## What still may not happen

- No generic command string, shell, browser, file, network or script authority is added.
- Nothing is sent, paid for, downloaded or stored beyond what Ask and the hand CLI do today.
- An outline over mixed materials (more than a third of its rim unusable) is refused and changes nothing.
- `"level"` never runs automatically as a second pass behind `lighten` or `darken`.
