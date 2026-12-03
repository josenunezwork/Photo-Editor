# ADR 0189 — Centre Products Above Kept Corner Logos

Decided by the planning session under the owner's delegation.

When a verified logo retained by a Look intersects the full-margin placement, prefer
vertical clearance if it retains at least 90% of the scale available with horizontal
clearance. This keeps the product horizontally centred while preserving its size when
the vertical option would cost too much. Legacy-catalogue Looks retain their qualified
placement. Adding a replacement logo to a photo without a verified mark retains the
scale-first placement for that case.

A resumed run retains previously written exports. Mixing placements would therefore
be possible if a run spanned the framing change with the same Look identity. The new
implementation digest requires fresh Look qualification and prevents that cross-version
resume. A fresh output directory gives the whole set the new placement policy.
