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

**Recovery status:** the following installation and execution results are prior
recorded outcomes. A reboot removed the temporary experiment directory and its raw
receipts, programs and output images. The committed account survives; these files
are not currently available for a fresh audit, and the recorded image ID does not
establish that the installed image survives. A fresh recovery below independently
confirms the retained image and supplies new persistent execution receipts; it
does not restore the lost historical files.

All three additions use the existing NumPy dependency. `requirements.lock` and `matting.py` remain unchanged. The recorded experimental installation used a two-line image layer over exact qualified matting base `sha256:b644249f0df0e800436fd6bfa6bba8af0ec9b5b9eafb6fce15fada4664da4e81`, copying the reviewed bootstrap and three helper modules. This reuses installed dependencies and numerical caches without downloads or synthetic prewarming. The regular Dockerfile includes the same helper modules for future installation. No default tag is changed.

The recorded revised experimental image was `sha256:840975610e5ef29a32bd768720bf15a7dffc1679c454a6b55811b7c39d3d20bc`, 164099195 bytes, 9081 bytes above the existing matting image. Installation evidence, exact copied-source hashes and the experimental Dockerfile were stored under the now-missing `/private/tmp/gia-astra-parallel-20261102/runtime-toolkit/`; the former `installation-revised.json` recorded that image. The qualification record is operator-controlled experimental configuration, not a claim that every tool has received broad numerical or visual qualification.

The prior execution report records one actual photographed box-label placement that ran through `GeneralImageDockerRunner` on predecessor experimental image `cbe9ab74…` before the appearance memory-bound refinement: 0.749 seconds, 27008 nonzero-alpha output pixels. The former `receipt.json` bound source/program/output and image; the reported `transparent-placement.png` was artwork only, not a composited scene. The former `attempt-1-preexecution-failure.json` recorded an earlier module-load failure before any container execution. The perspective source is unchanged in the revised image; this does not turn the earlier run into execution evidence for the revised image. Two independently cleared real-image packets subsequently executed once each on the final `84097561…` image through `GeneralImageDockerRunner`, with the actual complete qualified-tool descriptor recorded in the now-missing `runtime-toolkit/real-pair/receipt.json`. The 96×80 hair crop called matting and composition once each in 0.907 seconds; outside-permission, foreground-core, document-alpha and background-anchor mismatches were zero. The photographed chair/fabric diagnostic edited 10578 pixels in 1.403 seconds, with reported prequantization linear-luminance error 4.16e-17 and zero outside-patch/alpha mismatches. Both are recorded controlled helper runs, not ordinary autonomous planner choice or finished scene acceptance. Missing raw outputs prevent a fresh independent visual audit of these runs.

The default image remained `sha256:2508fa97ac0bb924072547d3de6fec8d7f16df4879935d4cd0b6dead19187edd`. Each installation/experiment held the exclusive physical native lease, verified an empty worker namespace and drained/released it. The existing rootless, read-only, network-none, one-CPU, 512MiB, 30-second confinement is unchanged.

## Fresh persistent recovery execution

[Runtime recovery](</Users/josenunez/Projects/Photo Editor Research/20261102-recovery/runtime/RECOVERY.json>) confirms that exact image
`sha256:840975610e5ef29a32bd768720bf15a7dffc1679c454a6b55811b7c39d3d20bc`
survived in the existing Colima VM and was used without a rebuild. At source
`2c1d89c9afae4532a15949623f372314ae013248`, two real-image programs ran through
`GeneralImageDockerRunner`: the chair recolor took 1.300 seconds and the planar
label artwork took 0.780 seconds. Their outputs matched prior reported hashes.
The fresh [receipt](</Users/josenunez/Projects/Photo Editor Research/20261102-recovery/runtime/runs/recovery-2026-11-03T02-10-09.033Z/receipt.json>)
has SHA-256 `dc642ab61601d6a00ade1ba0706d9039f4037c7b1847de96fbc22c9452bef60d`
and retains current input/program/output identities, exact tool discovery and
container confinement. The default image remained unchanged; cleanup completed.
No paid calls or code tests ran. These controlled executions do not establish
autonomous planner choice, a complete fabric replacement or scene acceptance.
The historical hair/matting run was not repeated by this recovery.

## Verification deviation

The user explicitly prohibits all automated code checks and synthetic tests in this cycle. No unit/e2e/browser suite, typecheck, lint, app build, syntax check, or synthetic numerical experiment ran for these changes. Docker installation and real-image harness execution were the permitted evidence; the reported historical runs above do not replace their missing raw artifacts. Source review does not establish unexecuted boundary cases, resource maxima, model selection quality or broad image efficacy. Default activation remains withheld.
