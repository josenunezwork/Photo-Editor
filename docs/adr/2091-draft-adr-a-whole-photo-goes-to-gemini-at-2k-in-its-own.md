# ADR 2091 — Draft ADR: a whole photo goes to Gemini at 2K in its own shape

Decided 2026-12-24 under the owner's delegation of product choices. R3: it changes what a paid call costs and the size of the copy that is sent.

## Decision

- With automatic sizing, Nano Banana 3 gets a whole photo over 1024 px on the 2K canvas closest to the photo's shape.
  Before, only the 3:2 canvas could be 2K. Square and tall photos were sent at 1K, and 4:3, 5:4 and 16:9 photos were
  stretched by 12 to 20% to fit 3:2.
- This covers edits with no mask, and edits whose mask is too large for a smaller window.
- Photos up to 1024 px, crop-only calls and the window around a masked edit keep their canvases. Another shape for that
  window could show the service more of the photo.
- Nano Banana 2.1, Lite and the agy route are unchanged. 2.1 is kept only for saved setups.
- Lighting-only edits get 2K too, although they gain little: 3:2 photos already did.

## What it costs

| | 1K | 2K |
|---|---|---|
| Published price of one picture | $0.0336 | $0.0504 |
| Most one call can be quoted, and what it settles at without a usage report | $0.795456 | $0.812256 |
| Held for a whole-photo call, and named on the Send card | $1.50 | $1.50 |

Photos that move from 1K to 2K cost about 1.7 cents more a call. Photos that were on the 3:2 2K canvas cost the same.
The Send card names the hold, not a price for each size; the hold already covers a 2K call, so neither it nor any consent step changes.

## Limits

- The same area of the photo leaves as before, in a sharper copy.
- For shapes almost exactly between 4:3 and 3:2 the new canvas is up to 1% coarser than 3:2 was, and no more stretched.
