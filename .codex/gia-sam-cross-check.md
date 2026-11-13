# GIA SAM cross-check — catch and repair a wrong selection

Evidence (Lane 6 of `gia-rough-edges.md`, eleven photos, one Mac): half precision and a 1008-pixel working size are
the right settings — full precision changes nothing at twice the cost and larger sizes make masks worse. Three of
eleven box prompts returned a wrong mask (backdrop or shadow with the product). Asking by name as well and comparing
caught all three with no false alarm (box-versus-name IoU 0.47 / 0.49 / 0.71 against ≥ 0.92 on the good photos), and
using the name's answer repaired all three — but only when the name's answer was not capped at four masks (six
bottles and eight grocery items need more). Re-ranking the four box candidates cannot fix it: on two of the three no
right candidate exists. Boundary length per √area above 30 flagged the same three (good photos ≤ 18.7).

## Decisions

1. **Settings stay**: half precision, 1008, cut-off 0.
2. **Text answers keep up to twelve masks.** Interactive prompts keep four.
3. **A box may carry the object's name.** A geometric region request takes an optional short `label`. When it has one
   and text prompts are available, the worker also asks by name, takes the union of every detection scoring ≥ 0.5,
   clips it to the box grown by 3 px, and compares it with the top box mask. Below IoU 0.85 the region returned is
   the name's union, and the region says so; otherwise the box mask is returned as before. One region operation is
   charged either way.
4. **Every region says how far to trust it.** After cleanup the worker computes boundary length per √area; above 30
   the region is marked unreliable. The planner is told what that means: ask again by name, or with a label on the
   box; do not build on an unreliable region.
5. **No protocol version change** (saved collection records carry `general-image-v13`); new fields are optional and
   exact on both sides, changed in the same commit.
6. The editor's own Select Object route is unchanged.

## Proof

The eleven-photo table reproduced from the saved masks by the shipped functions (three repaired, zero false alarms,
shampoo and groceries complete); unit and process tests for the cap, the label path, the comparison threshold, the
clip, the unreliable flag and the charge; mutation checks on each new guard. Live: the integration owner runs one
task on the pressure cooker (0266) and one on the fire-pit table (0474).
