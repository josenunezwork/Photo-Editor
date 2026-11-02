# Checked Content Update of Existing Editable Text

## READ FIRST and status

Read AGENTS.md, PLAN.md, docs/agents/spec-authoring.md,
docs/agents/automation-contracts.md and ADR 0004. This ADR-first WIP contract is
owned in isolated `codex/gia-next-contracts-docs-20261102`, originally based on main
`bb8101d4a981b3e7a99ffc93dc1ac1d16a175f8b`. Commit before source implementation.
The owner authorizes broader editor/PSD tool planning, not file access or export.
The current 24-hour engine campaign retains cumulative $150 OpenAI / $120 Gemini
ceilings including prior spending/holds; this document performs no paid work.

## Observed gap and bounded goal

The existing Agent transport can add text, but cannot content-edit an observed
existing editable text layer through an equivalently closed checked primitive.
`commitTextSplices` validates expected document object/ID/revision and base/final
content, replays `applyTextSplices`, and creates one native Edit text history step.
However `renderTextLayerPixels` can return without a resource bridge; the raw store
helper alone cannot establish successful raster resource publication or exact Undo
for imported cached pixels. `commitTextRunStyle` and checked text creation provide
resource/publication patterns, not permission to invoke a broad setter.

Add `gimpshop.update_text_content` with only an existing active observed opaque
layer handle and exact replacement content. Preserve native text editability and
all unrelated layer properties, or return a clear refusal. No raster OCR editing,
PSD file/export promise or generic text/style/command payload is introduced.

## Closed admission

1. Only an actual current imported/native `layer.text` target qualifies. The opaque
   handle must resolve to the currently active observed editable layer under the
   exact observation/document owner; a local ID, name, index, stale handle, raster
   text or model assertion does not qualify. Reject locked/unavailable targets.
2. First slice is full-content replacement with uniform EFFECTIVE character
   typography and compatible paragraph formatting. Compare resolved inherited and
   explicit styles, not just run-array count; preserve all supported typography
   and paragraph sidecars through existing splice semantics. Ambiguous mixed runs
   or incompatible paragraph formats refuse clearly. No observed text-range seam
   was found, so partial selection/single-run editing is not admitted here.
3. Content is exact user-requested text admitted under existing text/tool size and
   consent limits. No raw style, font choice, coordinate, range, local ID, script,
   arbitrary object or `setTextContent(Partial)` payload is exposed. The model
   cannot infer replacement text from an image or invent authority from an echo.
4. Preserve layer identity/type, transform, text box, effects, clipping, masks,
   visibility, opacity, blend and unrelated content metadata. Do not create a new
   raster replacement layer or silently flatten an editable text target.
5. Exact content equality is a no-op: no new history, resource allocation, mutation
   budget consumption or claimed progress. One admitted change costs one existing
   local mutation and retains current review timing and Stop boundaries.

## Checked native commit and resources

Derive the canonical whole-content splice with `deriveCanonicalTextSplice` and
apply existing `applyTextSplices` semantics. Publish through a checked native
Edit text resource transaction equivalent to `commitTextSplices`, retaining exact
document/layer/text ownership, captured before/after backing pixels, resource
installation and history/publication witnesses. Do not require invoking the raw
store helper unchanged; a dedicated exact resource-command adapter is acceptable
and stronger when it proves those invariants without broad setters or nested
history commands. This preserves checked splice semantics, not an unsafe helper
success label.

Capture the exact BEFORE resource bytes: imported PSD cached pixels can differ
from a later rerender, so rerendering old text is not exact Undo evidence. Render
and retain exact AFTER bytes for Redo. Require the live bridge, resource owner,
compositor/document generation, expected document object/ID/base revision, exact
base text content and document-replacement epoch. Recheck after every await and
inside the shared automation lock immediately before publication. Stop, user text
edits, active/observed target changes, same-ID document replacement, bridge changes,
resource mismatch or history/publication uncertainty refuse; do not retry silently.

The candidate resource, new TextContent and layer metadata must describe the same
actual result. One successful transaction creates one native Edit text Undo/Redo
entry and exact checked backing resources. Failure before commit leaves native
state/history untouched; publication uncertainty reports uncertainty, never a
fabricated clean refusal or an automatic second commit. Release partial resources
with existing cleanup/byte admission. No bridge means unavailable, not success.

## Layout and honest fit

Keep original typography, text box and effective type scale. Longer replacement
text is not promised to fit; do not silently shrink, enlarge the box or move the
layer to manufacture fit. Use actual text layout/rendering evidence, including
line metrics/effective size, to identify overflow or incompatible auto-fit behavior.
Reject when the unchanged geometry/style cannot be rendered under this bounded
contract; otherwise surface actual overflow/fit evidence for requirement-specific
review. Never label a clipped or uninspected string as fitting. A request requiring
specific fit needs that actual check, not a character-count heuristic or automatic
style change. This primitive does not add resizing or a general typography editor.

## Agent transport, authority and ownership

Use existing Agent transport and typed policy/dispatch. Add the closed tool/parser,
provider declaration and descriptive capability `text-content-update`; do not call
it text creation or silently enable a new session allowlist. Existing review,
consent, observation and mutation gates apply. This is a narrow extension of ADR
0004's active observed-layer mutation grammar, explicitly authorized before code.
No new browser command, script/file/PSD authority or General Image task grant is
implied. A readable imported `layer.text` is evidence of native editability only;
PSD editable export remains unavailable unless separately implemented/qualified.

Suggested sole implementation owner is the text lane: new
`agent/recipe/agentTextContentUpdate` contract/execution satellites and tests; narrow
`agentToolNames`, `agentToolSurface`, protocol parser, execution classifier,
local dispatch and injected canvas/resource seams. Update compile-locked provider,
step-copy/capability guidance as required. No generalImage controller/service or
composition files, broad editor-store setter rewrite, or unrelated tools belong
here. Root owns integration and shared-file conflict resolution. Keep existing
`commandManifest` unchanged unless actual derived transport/parity wiring requires
it; do not invent a parallel command list. No editor command ID changes. The new
typed mutation has `agent-run` reachability with existing local review and native
Undo; keep parity data and generated outputs truthful through their owned sources.
Record falsified source assumptions as dated deviations here before broadening.

## Acceptance and report

Cover uniform effective typography with inherited/explicit equivalent runs;
compatible multiline paragraphs; exact Unicode/grapheme splice boundaries;
mixed/ambiguous formatting refusal; no selected-range inference; stale active
handle/content/document/replacement epoch; lock/Stop/bridge loss at awaits;
imported cached BEFORE pixels; exact AFTER Redo; one history entry; no-op no
history/resources/progress; overflow/auto-fit honesty; byte/cleanup/publication
uncertainty; and unchanged identity/transform/box/effects/masks. Reject raw extra
fields/local IDs/script/styles, raster text and unsupported editable-export claims.

At qualification run targeted contract/execution/resource/browser tests, both
typechecks, build, automation/parity/generated/docs checks and the combined frozen
`npm run gate`, plus applicable privacy gates. Inspect actual imported editable
text and native Edit text Undo/Redo separately. This contract commit needs only a
diff check and proves no browser behavior, export support or live-model quality.
Report exact files/revision, actual evidence, refusals, layout limits, deviations
and remaining capability gaps without implying broad PSD tooling is complete.
