# ADR 0188 — Studio Shadows on Clipped White Floors

Draft decision by the planning session under the owner's delegation. The studio-shadow renderer retires the high-key exposure headroom introduced in `cad57bffc` and applies attenuation to the displayed floor luminance. This preserves visible contact and cast shadows on clipped studio sweeps. Gap columns clip above the nearest support and native Keep scales the pixel bounds to the working grid.

On the saved census5 A01 input at strength 0.5, the main renderer changed 21 pixels with a 3-level maximum drop. The revised renderer changed 5,939 pixels with a 44-level maximum drop. The three legshadow fixtures went from 107, 124, and 131 changed pixels to 5,801, 6,808, and 6,014, with zero writes in the measured mid-air regions and zero writes to opaque product detail on both grids. The plinth fixture had zero writes at or above its measured base.

See the [offline verification receipt](../../.artifacts/cadd1b.md).
