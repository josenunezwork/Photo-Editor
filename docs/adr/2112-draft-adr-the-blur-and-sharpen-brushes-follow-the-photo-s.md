# ADR 2112 — Draft ADR — The Blur and Sharpen brushes follow the photo's size, not GIMP's 3×3 kernel

Status: accepted. Decided by the lane under the owner's delegation, 2026-12-24.

## Context
The brushes used GIMP's 3×3 kernel. At the default 50% one stroke changed a 10 MP photo by at most 2 levels of 255, so
the tool looked broken; at 100% the kernel was still under a pixel wide.

## Decision
Both brushes use a gaussian whose width grows with the rate and with the photo's long side (formula in
`GIMP_ALGORITHMS.md` § 6.9). Rate 0 now changes nothing. Saved pixels, the options and the History steps are unchanged.

## Consequences
One pass at the default is a clear, soft blur at any photo size, and further passes add to it. The result no longer
matches GIMP's Convolve tool pixel for pixel.
