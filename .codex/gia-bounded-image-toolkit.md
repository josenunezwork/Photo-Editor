# Bounded Experimental Python Image Toolkit

Read `AGENTS.md`, `gia-qualified-python-tools.md`, and ADRs 0090/0096. This extends only the separately installed Python image runtime and its Node-owned discovery. No browser contract, provider recipient, task support, host-code execution, publication, export, or default-runtime authority changes.

## Qualification

Supervisor qualification remains exact `{imageId, revision}` with an immutable SHA-256 image ID. Revision `pymatting-cf-ml-v1` retains the exact legacy matte-only descriptor. The additional revision `bounded-image-toolkit-v1` expands to the complete fixed set below, with a distinct `toolkitRevision`; it never substitutes the toolkit revision for the matting helper revision. `GeneralImageDockerRunner.qualifiedPythonTools()` exposes it only after exact image resolution and while not quarantined. Node context requires the complete exact helper set, retains current task/intent/Stop checks, and remains planner-only. Neither JSON requests nor Docker tags infer availability.

| Global helper | Revision | Bound and purpose |
| --- | --- | --- |
| `matte_foreground` | `pymatting-cf-ml-v1` | Existing unchanged 3–256 edge, 1–8192 unknown-pixel alpha/foreground estimator |
| `compose_foreground_background` | `linear-foreground-background-v1` | Exact crop at most 1024 per edge/262144 pixels; linear foreground/background mixture, separate bool allowed/composition supports, source alpha retained |
| `warp_perspective_rgba` | `perspective-linear-rgba-v1` | At most 2048 per edge/1048576 pixels; planar transparent artwork, linear-premultiplied bilinear interpolation and fixed 2×2 subpixel averaging |
| `recolor_preserving_luminance` | `patch-gain-luminance-v1` | At most 1024 per edge/262144 edited pixels; 16–65536 diffuse samples, bounded channel gains, source linear luminance retained before quantization |

Exact signatures and failure conditions live at the function declarations. Composition inputs assert their roles but do not authenticate permission. Warp alpha is not edit permission. Diffuse sample correspondence must come from image evidence; recoloring does not transfer weave, reflectance or new geometry. Prefer native editable placement/adjustments where they meet the task. Independent review and the existing source/core/native publication checks remain required.

## Installation and evidence

All three additions use the existing NumPy dependency. `requirements.lock` and `matting.py` remain unchanged. The experimental installation uses a two-line image layer over exact qualified matting base `sha256:b644249f0df0e800436fd6bfa6bba8af0ec9b5b9eafb6fce15fada4664da4e81`, copying the reviewed bootstrap and three helper modules. This reuses installed dependencies and numerical caches without downloads or synthetic prewarming. The regular Dockerfile includes the same helper modules for future installation. No default tag is changed.

The revised experimental image is `sha256:840975610e5ef29a32bd768720bf15a7dffc1679c454a6b55811b7c39d3d20bc`, 164099195 bytes, 9081 bytes above the existing matting image. Installation evidence, exact copied-source hashes and experimental Dockerfile are retained under `/private/tmp/gia-astra-parallel-20261102/runtime-toolkit/`; `installation-revised.json` records the final image. The qualification record is operator-controlled experimental configuration, not a claim that every tool has received broad numerical or visual qualification.

One actual photographed box-label placement ran through `GeneralImageDockerRunner` on predecessor experimental image `cbe9ab74…` before the appearance memory-bound refinement: 0.749 seconds, 27008 nonzero-alpha output pixels. `receipt.json` binds source/program/output and image; `transparent-placement.png` is artwork only, not a composited scene. `attempt-1-preexecution-failure.json` preserves an earlier module-load failure before any container execution. The perspective source is unchanged in the revised image; this does not turn the earlier run into execution evidence for the revised image. Two independently cleared real-image packets subsequently executed once each on the final `84097561…` image through `GeneralImageDockerRunner`, with the actual complete qualified-tool descriptor retained in `runtime-toolkit/real-pair/receipt.json`. The 96×80 hair crop called matting and composition once each in 0.907 seconds; outside-permission, foreground-core, document-alpha and background-anchor mismatches were zero. The photographed chair/fabric diagnostic edited 10578 pixels in 1.403 seconds, with reported prequantization linear-luminance error 4.16e-17 and zero outside-patch/alpha mismatches. Both are controlled helper execution evidence, not ordinary autonomous planner choice or finished scene acceptance. Their output review is separate from execution evidence.

The default image remained `sha256:2508fa97ac0bb924072547d3de6fec8d7f16df4879935d4cd0b6dead19187edd`. Each installation/experiment held the exclusive physical native lease, verified an empty worker namespace and drained/released it. The existing rootless, read-only, network-none, one-CPU, 512MiB, 30-second confinement is unchanged.

## Verification deviation

The user explicitly prohibits all automated code checks and synthetic tests in this cycle. No unit/e2e/browser suite, typecheck, lint, app build, syntax check, or synthetic numerical experiment ran for these changes. Docker installation and the retained real-image harness execution are the permitted evidence. Source review does not establish unexecuted boundary cases, resource maxima, model selection quality or broad image efficacy. Default activation remains withheld.
