# ADR 0174 — Local Finishing Preserves Photo Details

Status — Accepted. This was decided by the planning session under the owner's delegation on 2026-11-20.

Local glass rendering treats a multi-pane bank as one surface for reflections while
keeping shading inside each pane. The inner rim must stay free of a bright halo. The
critic looks for one coherent reflection and flags diagonal streaks and bezel smudges.
The current helper defaults to zero erosion and a half-pixel feather. An explicit erosion
setting remains available for a loose mask. Contents-only relighting has its own scope
in [ADR 0169](0169-relight-the-contents-before-a-paid-glass-fallback.md).

Local composite grounding adds contact shading and defaults to a soft cast shadow for a
wide standing object with floor support. A cast strength of zero requests contact only.
Where the lighting evidence is weak the estimate falls back to overhead. Subject and floor
reference masks can guide the shadow across a segmentation gap. Automatic fill limits
each gap to 2% of supported floor or 4,096 pixels, whichever is smaller. An explicit
limit is available, including zero to disable filling. The approved edit mask still bounds
all writes. Recolouring protects metallic fittings by default when detail preservation is
enabled, with an explicit option to disable the hardware protection.

See the removed local helper catalog (`scripts/generalImageWorker/pythonToolCatalog.ts`, deleted when Engine v3 retired the `/v1/experiment` helper catalog),
[glass renderer](../../scripts/generalImageWorker/glassRecess.py) and
[contact shadow helper](../../scripts/generalImageWorker/contactShadow.py).
