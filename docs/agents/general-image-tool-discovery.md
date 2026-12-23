# General Image tool discovery

`scripts/generalImageWorker/modelContract.ts` describes the actions admitted for a
specific request. Its response schema and existing metadata remain the discovery
surface; there is no separate execution catalog. A descriptive field never grants
an operation, an asset, a package, a recipient or another attempt. A layer-program turn (plan, follow-up, point,
repair, review, ranking) is built in `src/lib/automation/generalImage/turnBrief`, whose `sends` lists every field and
picture that goes out.

| Existing discovery | Prerequisites and output | Composition boundary |
| --- | --- | --- |
| Delivery identity gate (host-only) | Independent `/v1/delivery-gate/status` probe, source preparation and candidate evaluation by the paired worker. | Never offered to the model as an action; fixed worker checks constrain delivery without granting edits, spending, region handles or publication. |
| `regionCapabilities`, `regions`, `remainingRegionOperations` | Advertised SAM model/checkpoint and prompt kinds; bounded operations return task-local region handles. | Region handles are metadata, not image arrays. They narrow original permission. `currentRegionInput` is required for accepted-CURRENT localization; original and current handles are not interchangeable. |
| `nativeAdjustmentStep` from `nativeAdjustmentMetadata` | Admitted bases, source regions, remaining local slots and the existing four adjustments; staged editable adjustment layers. | ORIGINAL operations use listed source regions. CURRENT operations use the actual accepted parent footprint. The native final does not become worker-issued CURRENT for a later image-service call. |
| `experimentContract`, assets and experiment proposal variants | Existing isolated Python receives admitted straight-RGBA arrays, NumPy and Pillow; returns source-sized pixels or a numeric observation. | `images["mask"]` is immutable effective permission. `currentRegionInput` and `localRepairInput` add only their explicitly described input variants. Preview-only references do not become arrays. |
| `pythonTools` from the Node-only qualification context | Exact live runner image and helper revision; `pythonToolCatalog.ts` describes the admitted helper's call, inputs, bounds and return dictionary. | The formatter does not discover or qualify anything. Matting alpha is an internal mixture weight, never permission or document alpha. The caller still owns linear-light composition and source protection. |
| `imageServicesAllowed`, service-availability feedback, `imageEditInput`, `repairInput` | Existing disclosed recipient and remaining allowance; fresh raster candidate requiring independent review. | CURRENT and REPAIR appear only through their admitted variants. They do not authorize arbitrary candidates, reference assets or new recipients. A service being enabled is not a quality or execution claim. |
| `methods`, `loadedMethod`, `methodLearning`, preparation capabilities | Exact method version, validated invocation and any advertised fresh SAM preparation. | V3 preparation is source-only; V4 requires one admitted reference and a Python artifact; V5 prepares source-only named support groups. Definitions and advisory learning are not execution proof or qualification. |

`pythonToolCatalog.ts` deliberately describes only the optional helpers whose
availability comes from `getGeneralImagePythonToolContext`. It retains the existing
`imageId` and `matteForeground.revision` descriptor fields. Its structured details
replace the duplicate matting paragraph in planner instructions; they do not add a
second catalog for the other rows above. Runtime constraints remain implemented
in `runtime/general-image-worker/`; changes to a helper's contract must update its
bounded description. The legacy matting-only descriptor is unchanged when the
qualified context does not contain `bounded-image-toolkit-v1`.

The optional toolkit revision adds exactly three descriptions, with revisions
copied from the qualified context. These helpers run only inside the existing
isolated Python experiment, return data, and share its resource limits. They do
not grant additional operations, imports, assets or publication:

| Qualified helper | Useful composition | Limits that discovery must preserve |
| --- | --- | --- |
| `compose_foreground_background` | Combine supplied foreground/background fields with an internal matte on one crop grid. | Does not estimate either field. Composition support must be a subset of supplied allowed support; masks remain caller assertions. Restores source outside allowed support and source document alpha everywhere. Crop pixels must be reinserted into an admitted full-sized result. |
| `warp_perspective_rgba` | Produce a bounded planar raster from an admitted RGBA input. | Explicit TL/TR/BR/BL output-edge coordinates and output dimensions. No curvature, lighting or occlusion treatment. Fixed sampling can soften small text; raster alpha is not permission or task document alpha. |
| `recolor_preserving_luminance` | Transfer diffuse-patch color while retaining source luminance detail. | Requires corresponding material samples under comparable lighting; does not establish correspondence or transfer texture/reflectance. Source/reference grids may differ. Quantization and composition can alter the floating-point luminance invariant. |

Adding these entries does not qualify a container image. The supervisor's exact
image match, complete toolkit revision and live task-bound context still decide
whether any of them appear. Partial helper sets and forged request JSON must not
advertise toolkit availability.

For request-size evidence, measure the UTF-8 instruction and metadata strings
actually retained at the provider boundary. Keep prospective serialization
differences separate from sent-request measurements, and do not equate byte
counts with token counts, billing or model quality. A missing optional descriptor
must remain missing in a measured replay; inserting it manufactures discovery
evidence.
