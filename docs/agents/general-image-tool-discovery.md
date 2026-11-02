# General Image tool discovery

`scripts/generalImageWorker/modelContract.ts` describes the actions admitted for a
specific request. Its response schema and existing metadata remain the discovery
surface; there is no separate execution catalog. A descriptive field never grants
an operation, an asset, a package, a recipient or another attempt.

| Existing discovery | Prerequisites and output | Composition boundary |
| --- | --- | --- |
| `regionCapabilities`, `regions`, `remainingRegionOperations` | Advertised SAM model/checkpoint and prompt kinds; bounded operations return task-local region handles. | Region handles are metadata, not image arrays. They narrow original permission. `currentRegionInput` is required for accepted-CURRENT localization; original and current handles are not interchangeable. |
| `nativeAdjustmentStep` from `nativeAdjustmentMetadata` | Admitted bases, source regions, remaining local slots and the existing four adjustments; staged editable adjustment layers. | ORIGINAL operations use listed source regions. CURRENT operations use the actual accepted parent footprint. The native final does not become worker-issued CURRENT for a later image-service call. |
| `experimentContract`, assets and experiment proposal variants | Existing isolated Python receives admitted straight-RGBA arrays, NumPy and Pillow; returns source-sized pixels or a numeric observation. | `images["mask"]` is immutable effective permission. `currentRegionInput` and `localRepairInput` add only their explicitly described input variants. Preview-only references do not become arrays. |
| `pythonTools` from the Node-only qualification context | Exact live runner image and helper revision; `pythonToolCatalog.ts` describes the admitted helper's call, inputs, bounds and return dictionary. | The formatter does not discover or qualify anything. Matting alpha is an internal mixture weight, never permission or document alpha. The caller still owns linear-light composition and source protection. |
| `imageServicesAllowed`, service-availability feedback, `imageEditInput`, `repairInput` | Existing disclosed recipient and remaining allowance; fresh raster candidate requiring independent review. | CURRENT and REPAIR appear only through their admitted variants. They do not authorize arbitrary candidates, reference assets or new recipients. A service being enabled is not a quality or execution claim. |
| `methods`, `loadedMethod`, `methodLearning`, preparation capabilities | Exact method version, validated invocation and any advertised fresh SAM preparation. | V3 preparation is source-only; V4 requires one admitted reference and a Python artifact; V5 prepares source-only named support groups. Definitions and advisory learning are not execution proof or qualification. |

`pythonToolCatalog.ts` deliberately describes only the optional helper whose
availability comes from `getGeneralImagePythonToolContext`. It retains the existing
`imageId` and `matteForeground.revision` descriptor fields. Its structured details
replace the duplicate matting paragraph in planner instructions; they do not add a
second catalog for the other rows above. Runtime constraints remain implemented
in `runtime/general-image-worker/matting.py`; changes to that helper's contract
must update its bounded description.

For request-size evidence, measure the UTF-8 instruction and metadata strings
actually retained at the provider boundary. Keep prospective serialization
differences separate from sent-request measurements, and do not equate byte
counts with token counts, billing or model quality. A missing optional descriptor
must remain missing in a measured replay; inserting it manufactures discovery
evidence.
