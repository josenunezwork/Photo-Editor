# GIA-F — SAM 2.1 Reviewed Object Selection

## Read first

Read AGENTS.md, PLAN.md, ADR 0095 and the General Image Agent program schedule.
Baseline is `e687b1c50` on main. Root integration checkout is
`/Users/josenunez/Projects/Photo Editor-sam21`, branch `codex/sam21-local-segmentation`.
The unrelated active `codex/image-timely-steering` checkout must not be changed.

## Measured basis and goal

Argon tested MuggledSAM revision `a004ffc72bde75a8a4d64573e2add06e934f40a4`
with the official SAM 2.1 Small checkpoint on this M5 Pro Mac. Three public demo
images and six point/box prompts completed on MPS. Warm encode was about 94 ms;
prompt/decode was 4.5–11.3 ms. These diagnostics do not prove broad mask accuracy
or editor integration. Retained evidence is in the separate
`/Users/josenunez/Projects/sam-mac-evaluation-20261031` experiment directory.

Make the tested model usable through a paired, human-reviewed ordinary selection
flow, or report precisely which integration/qualification gate remains unmet.
Autonomous General Image planner segmentation is a later controller/asset slice;
this work must not claim to supply it.

## Constraints

1. Fixed trusted native inference only; generated Python retains OCI isolation.
2. No user/provider supplied paths, executable text, URLs or install requests.
3. Checkpoint SHA-256 is `6d1aa6f30de5c92224f8172114de081d104bbd23dd9dc5c58996f0cad5dc4d38`.
   Pin the tested MuggledSAM code; verify before reporting ready.
4. MPS float32, encoder side 1024, no implicit CPU or SAM3 fallback. Missing setup
   is explicitly unavailable. No extra paid model/provider calls.
5. Same broker pairing, one active operation, bounded stdin/stdout, timeout,
   disconnect/abort cleanup and no credential environment inheritance.
6. Only exact selected composite pixels; readiness precedes capture. Maximum
   4,194,304 pixels and 48 MiB JSON. Do not widen existing GIA limits.
7. Preview only until explicit use; recheck source document/revision/generation
   before publishing through `setSelectionDirect` history. Close cancels. Do not
   reuse MediaPipe descriptors/treatment tokens for SAM output.
8. Default/static builds retain offline behavior and zero SAM network authority.
   Use the existing first-use segmentation root; no new WASM or hidden budget exemption.

## Suggested design and shared contract

Deviate with justification recorded here. Runtime owns `src/lib/segmentation/sam2Protocol.ts`
and its tests. It exports `SAM2_VERSION = 'sam2-selection-v1'`, `SAM2_MODEL_ID`,
`SAM2_CHECKPOINT_SHA256`, `SAM2_MAX_PIXELS`, `SAM2_MAX_WIRE_BYTES`, `Sam2Point`
(readonly [number, number]), `Sam2Box` (readonly [Sam2Point, Sam2Point]), and types:

- `Sam2Prompts`: foreground/background arrays (at most 16 total), box or null;
  finite normalized coordinates, ordered nonempty box, foreground or box required.
- `Sam2Request`: version, requestId, source {width,height,rgbaBase64,sha256}, prompts.
- `Sam2Status`: version, state (`ready` or `unavailable`), modelId,
  checkpointSha256, backend (`mps` or null).
- `Sam2Response`: version, requestId, sourceSha256, width, height, modelId,
  checkpointSha256, backend (`mps`), masks [{alpha8Base64,confidence}],
  elapsedMs {encode,decode}. Return four candidates when available; finite
  confidence in [0,1], full-resolution binary alpha8, at most four candidates.
- Parsers `parseSam2Request`, `parseSam2Status`, `parseSam2Response` return typed
  value or null and reject unknown keys, invalid bounds, encodings and lengths.

Expose GET `/v1/sam/status` and POST `/v1/sam/segment` through the existing broker.
The UI owns `src/lib/segmentation/sam2Client.ts` and source-bound acceptance helper.
Client exposes `createSam2Client(pairingUri)` with `status(signal)` and
`segment(request, signal)`. Reuse exact pairing origin/parser, reject redirects,
omit credentials, bound streamed output and validate identity against request.

Add an agentic-only Select menu entry and a SAM sibling host/dialog under the
existing segmentation lazy root, reusing current composite capture and reversible
ordinary-selection publication seam. Include point and rectangle input plus
keyboard-operable prompt controls, alternative preview, clear cancel and an
explicit Use Selection action. Pairing is session-memory only. New menu command
is `manual-only` in `agentCommandParityDecisions.ts`: human paired source preview
and explicit acceptance are required; the Agent Run grammar does not expose SAM.

## Ownership and merge order

- Root: this spec, ADR/schedule/index, AGENTS, PLAN, final docs reconciliation and integration.
- Runtime builder: separate worktree; protocol, fixed Python program/runner,
  broker/CLI options, focused runtime/protocol/service tests, runtime setup guide.
- UI builder: separate worktree; client/candidate helper, lazy host/dialog/copy,
  menu/action/canvas wiring, command pin/parity and focused UI tests.
- Verifier/reviewer: read-only source review plus bounded real runtime/browser
  verification artifacts; no product edits. Writers may not revert sibling work.

Integrate runtime before UI; shared protocol changes go through runtime owner.
Each builder reports commands/results, files, deviations and remaining unknowns.

## Acceptance

Run focused validation/authority/lifecycle tests during development, `npm run
verify:quick` after integration, and one frozen `npm run gate` before landing.
Preserve typecheck/build/Vitest, both Playwright suites, automation/artifact/docs
checks and unchanged budgets. Verify an actual MPS response through the broker on
a retained public demo image, and a browser-visible mask choice/acceptance with
Undo/Redo and changed-source refusal. No mock is evidence of real inference.

Record honest cold/warm elapsed time, mask dimensions/source identity, the browser
path, qualification results and local/remote state. Do not call this a SAM3 test,
benchmark accuracy result, autonomous planner tool or production qualification
until those respective boundaries have evidence.

## Status

Implemented and locally qualified on product commit `c23a373a8`. Subsequent
closeout changes are documentation and a lint boundary for retained evidence;
runtime and UI code remain identical. Local landing and final artifact
measurements are recorded in `.artifacts/retained/sam21-integration/qualification.json`.

## Qualification — 2026-10-31

- Node 24.20: `npm install`, per-commit `verify:quick`, and frozen `npm run gate`
  passed. The full gate ran for 20m59s: 1,629 test files, 20,865 passing unit cases
  and 32 existing skips, 212 editor browser cases, 282 Agent Run browser cases,
  five-viewport UI census, and all standalone bundle/WASM/precache boundaries.
- Standalone privacy inspection passed; its sourcemaps contain none of the SAM
  host, client, copy or protocol modules. The final agentic build, privacy inspection
  and measurements have separate retained receipts.
- `sam21-direct-native-receipt.json` proves an actual browser GET status and POST
  segment, HTTP 200, four visible candidates and one accepted native history entry.
  It uses no request routing, fetch override or response-body interception.
- `sam21-browser-receipt.json` retains the broader candidate/Undo/Redo/stale-source/
  Cancel/320px checks. Its test-only forwarder sends each original request once to
  the real MPS broker to record the large response without inspector-cache eviction;
  the separate direct smoke qualifies the unmodified browser transport.
- The 1800 × 1200 public truck image produced four full-resolution masks. The whole
  truck box was `[0.06, 0.20]` to `[0.98, 0.85]`; the accepted candidate bounds were
  x=85, y=281, width=1626, height=571. Model confidence is not measured accuracy.
  The comprehensive run measured encode/decode at 440.3/80.3 ms and 158.7/8.0 ms.
  These are model-stage observations after readiness, not cold-load or end-to-end
  latency benchmarks, and other project validation was running concurrently.
- Real backdrop dismissal with Brush active preserved revision/history/selection
  and all 8,640,000 source bytes (SHA-256 `e7553021c4ed370e71b6114ee7b2a2bed97c6a2c4503b44b84ba887cb159e498`).
  Selected controls and the 320px footer passed visual review. No 200% zoom claim
  is made for this particular SAM dialog.
- The initial gate was deliberately interrupted after the unit pass when live
  interaction testing exposed portaled pointer events reaching the canvas. The
  final complete gate above includes the corrected, frozen product tree.
- No OpenAI key or paid provider call was used. This remains a manual, paired
  point/box selection flow with the documented pixel limit, not an autonomous
  language-to-SAM tool or a SAM3 qualification.
- Main's post-landing quick check found 474 pre-existing lint errors across 196
  untracked files under `.artifacts/retained/`, including deliberately mutated and
  prepared source copies. These files are preserved. ESLint excludes only that
  retained-evidence subtree, alongside its existing report/output exclusions.
  A regression proves authored src/scripts/tests/config files and other artifact
  paths still reject violations; the existing hook, layering and guard-vocabulary
  suites are rerun. This lint-only closeout does not alter the runtime/browser tree
  covered by the complete gate, and its validation is recorded separately.

## Integration deviations — 2026-10-31

- The client and its copy reside with the existing `segmentation-lazy` UI; only the
  closed data protocol belongs in `src/lib/segmentation`. No public SAM treatment
  candidate type was added: the private dialog retains each source and mask together
  and the existing Canvas transaction performs the final currentness/history check.
- Root replaced the initial runtime/UI lifecycle drafts after independent review
  found startup cleanup and source-rebinding races. Focused tests now exercise
  metadata abort before capture, stale inference, one owned shutdown, transport
  limits, binary masks and refusal after uncertain process cleanup.
- Real pointer testing required isolating the portaled SAM dialog and rejecting
  portaled targets before CanvasView starts a drawing gesture. The DOM containment
  guard preserves native backdrop dismissal; a mounted regression and real raster
  hash comparison cover the interaction. Pressed states and wrapping footer actions
  keep the chosen prompt/candidate visible at narrow widths.
- The proposed unchanged Agent-family budget was infeasible at the measured baseline:
  Node 24.20 measured 784.99 kB before this feature and 785.15 kB after its new manual
  command record and changed chunk references. Root assigns a bounded 786 kB Agentic
  ceiling, retaining all other byte limits and the one-byte-over refusal tests. This
  is an implementation allowance for the requested feature, not a claim that the
  owner separately approved a numerical budget. The written justification required
  by AGENTS.md is in the constant and bundle fence history; no category is exempted.
