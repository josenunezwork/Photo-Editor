# Clipping-aware independent layer insertion

## Observed failure

On a layered bag design, adding a neutral Exposure adjustment above the active artwork inserted it between the artwork and its clipped shading. Clipping normalization released the shading, changing the composite even though source pixels were not edited. The retained renderer-history trial is private research evidence; it does not establish a broad PSD compatibility result.

## Contract

An independent sibling created above a clipping base or a clipped member belongs above the entire same-parent clipping run. The insertion boundary follows group descendants and remains inside the destination parent. When the destination differs from the active layer's parent, retain the existing child insertion position. Ordinary raster, group, text, vector and adjustment creation, Agent Add Group, and Agent recipe text share the destination-aware boundary. Existing reorder, delete, clipping normalization, checked execution and resource ownership semantics remain unchanged.

## Qualification

The focused regression reproduced the lost clipping link for active base and middle selections, with the tail as a control. Candidate tests cover all ordinary add paths, a bag-like layer structure, nested clipped groups and descendants, child versus sibling placement, Agent Add Group, recipe text and Undo/Redo. The combined qualification passed 83 CPU tests and five Chromium WebGL2 browser tests, both typechecks, documentation checks, changed-file lint and diff checks.

In the real bag trial, adding neutral Exposure preserved the original clipping relationships, source resources, full RGBA8, PNG and native composite. The changed adjustment and Redo matched, as did the neutral state and Undo. Independent visual review accepted all five bag images at full view and native detail. A separate hoodie visibility and Undo trial preserved source resources and restored its full composite. Both used SwiftShader software rendering; physical GPUs remain unqualified. The hoodie import still has severe unsupported Fill behavior, and these trials do not establish general PSD fidelity or PSD export fidelity.
