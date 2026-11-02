# GIA container-local foreground matting

Read first: AGENTS.md, PLAN.md, ADR 0090. Baseline 0c6ba072ecc1dd15dd73089a1f1a966a2f883511.

Own runtime/general-image-worker matting, dependency lock, Dockerfile, bootstrap and focused tests only. Root owns eventual discovery and default image admission. This experimental numerical helper does not confer mask, asset or publication authority.

Implement closed-form alpha plus multilevel foreground estimation on finite normalized RGB and exact 0/0.5/1 trimaps, max 256 per edge and 8192 unknown pixels. Both foreground and background anchors are required. Snapshot inputs, fix solver parameters and reject nonconvergence/nonfinite outputs. No automatic trimap erosion, permission widening, image rescaling or compositor is included.

Build binary hash-locked dependencies and prewarm Numba caches in a separate image. Qualify fresh read-only UID65534 containers at one CPU,512MiB,64MiB scratch,30s. Record cold timings, peak RSS and installed image delta; do not infer visual success from numeric success. Existing qualified default image and service files remain unchanged.

Focused verification: container-only unittest coverage for validation, input detachment, exact anchors, finite output and synthetic mixed-color decontamination; cold fresh-container runs including maximal bounds. No broad app suite or paid calls. Office source experiment requires separately pinned admitted source/trimap/current-parent evidence and independent visual review.

> **DEVIATION (implementation, 2026-11-02):** Numba rejects a read-only cache locator before loading existing entries. The image therefore seeds its precompiled cache into the existing bounded `/tmp` scratch. The seed is capped at16MiB; measured use is2470382bytes, unchanged after maximal test. No runtime network/install is used. Foreground output is explicitly float64 before restoring known anchors because upstream ML returns float32.

Qualification: four focused tests pass in two fresh confined Linux ARM64 containers, including maximal bounds and synthetic decontamination; bootstrap global helper probe passes. Coldwall0.52–0.57s,peakRSS184880–185472KiB. Exact experimental image and size delta are in runtime README.matting.md. Default image and model discovery remain unchanged. No real Office quality proof yet. Broad app tests are intentionally deferred by root because this lane changes only the separate experimental container.
