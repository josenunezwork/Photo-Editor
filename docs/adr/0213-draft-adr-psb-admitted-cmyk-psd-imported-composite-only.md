# ADR 0213 — Draft ADR: PSB admitted, CMYK PSD imported composite-only

Status: draft (lane compat-r2-psd). Amends the PSD capability contract in `src/lib/project/photoshop.ts`.

## Decision

- Version 2 (PSB, Large Document Format) files are admitted. ag-psd already reads 64-bit section lengths;
  the same file-size, decoded-memory and dimension guards apply. Export still writes PSD only.
- 8-bit CMYK PSD/PSB imports as one flattened composite. ag-psd refuses CMYK in its reader and does not
  expose the admitted-mode list from its package index, so the composite (raw or PackBits RLE) is decoded
  in `photoshop.ts`. Layers, masks and effects of a CMYK file are not read; a lossy warning
  (`cmyk-composite-only`) says so. Conversion is the naive, profile-less R = (255-C)(255-K)/255, the same
  documented form as the TIFF decoder, so colours are approximate.
- 16-bit CMYK, Indexed, Multichannel, Duotone and Lab stay refused.

## Why composite-only

Mutating a library-internal mode list reaches two different module instances (CJS in Node, ESM in the
browser build) and is fragile; the corpus and the common real-world CMYK case (a flattened print file)
need only the composite.

## Follow-up

Layered CMYK import (needs an ag-psd upgrade or an upstream export of the mode list) and ICC-based CMYK.
