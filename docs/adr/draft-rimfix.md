# Draft ADR: Exposure Fusion lines up shots of a turning camera and carries highlights past a shot's border

- **Status:** accepted (2026-12-29), decided by the lane `rimfix`
- **Changes:** ADR 2194 (alignment and warp of Exposure Fusion; its shared 4-DOF primitives and Focus Stack stay as they are)
- **Context:** Hand-held dark and bright shots merged with bright rims at dark edges and a white strip at the border. Two causes:
  1. A turning camera tilts the picture. The 4-DOF similarity of ADR 2194 cannot follow that and was 5 to 15 px off at 0.25–2 % shake.
  2. Where the reference is clipped and no darker shot was usable, the pixel was painted pure white past the tone curve.
- **Decision:**
  - The similarity stays the first guess. A perspective fit follows, at 360 px and then at full size, repeated until it stands still. It uses only edges that both shots show and that run the same way in both.
  - The clearest shot is lined up first; how much it tilts per shift (the lens) holds the fit of the others where they show few edges.
  - A shot is left out and named when it moved more than 8 % of the long side, when its fit never stands still, or when the fit is not a sane one. Before, such a shot could go in unaligned.
  - Clipped pixels no darker shot covers take their light from the darker shots on a coarse grid: freely inside one blown area, fading out beyond it. The untoned white path is gone.
- **What still may not happen:** Focus Stack, Less Noise and Line Up Layers keep their results to the bit; no blur is laid over an edge to hide a bad fit; the merge worker keeps its 40 kB limit.
- **Known limits:** Corners without edges can still be about 2 px off, and at 4–7 % shake up to about 5 px in very bright shots. Highlights that no shot shows stay white.
