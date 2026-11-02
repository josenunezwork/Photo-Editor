# Qualified Python Tool Discovery

## Scope

Node-owned optional discovery describes a fixed container helper only when the supervisor explicitly configures a reviewed qualification record and the runner resolves that exact immutable image ID. It does not enable a default runtime, modify browser contracts or grant editing authority. Old/custom runners without the optional discovery port expose no descriptor. No inference from a Docker tag, model text or browser JSON is permitted.

`GeneralImageDockerRunner.pythonToolQualification` is exact `{imageId,revision}` with immutable `sha256:<64hex>` and only revision `pymatting-cf-ml-v1`. Supervisor CLI optionally accepts `--docker-image` and `--qualified-python-tools <local JSON file>`; absent flags preserve the existing default image and no tool discovery. Unknown fields/revision, malformed/oversized JSON fail startup. An actual image mismatch suppresses discovery. This is trusted operator configuration backed by reviewed cold qualification—not cryptographic attestation of visual efficacy. No experimental digest is embedded in defaults.

## Node context

The optional `qualifiedPythonTools()` runner port returns only an initialized, non-quarantined exact-image descriptor. Service binds it to the final admitted ordinary planner `backendRequest`, after request projections and before model dispatch. A Node-only WeakMap stores frozen metadata with task/intent/currentness checks. Critics, serialized/cloned requests and stale runtime/grant records cannot retrieve it. Existing OpenAI/Gemini/mixed backends forward the same request object into the shared model contract. A future backend projection must explicitly preserve this safe context after its own checks or omit discovery; never infer it from JSON.

Model-contract integration is a separate owner change consuming `getGeneralImagePythonToolContext(request)`. It may append planner-only API guidance and descriptive metadata. No browser/status/wire fields, provider grants, bootstrap authority, mask rules, sandbox limits, Stop, deadline or execution changes arise from this context.

## Qualified experimental helper contract

`matte_foreground(image_rgb, trimap)` is global and importable from `matting`. Revision `pymatting-cf-ml-v1`; NumPy float32/float64 RGB H×W×3 finite [0,1], trimap H×W exact0/0.5/1, edges3–256, unknown1–8192 and both anchors. Returns dictionary revision/alpha float64/foreground float64/unknownPixels. Known foreground RGB is restored from input. No color-domain conversion or compositing is implied; returned estimates do not authorize changes outside task permission or require use on every task.

The separate runtime owner qualifies immutable experimental images under the existing cold512MiB/30-second sandbox before any operator opts in. No default tag change or Office visual efficacy is claimed here.

## Verification

Focused proof covers initialized exact-image match, absent qualification, mismatch and quarantine; exact supervisor JSON; final service request identity; legacy custom runners; and critic/clone/stale omission. Model-contract consumer must separately prove optional guidance and unchanged legacy output. No browser, build or live API qualification is implied.
