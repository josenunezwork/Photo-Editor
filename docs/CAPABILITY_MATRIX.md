# Capability Matrix

This matrix is GIMPshop Web’s current-use boundary: it says whether a capability is
implemented, gated, partial, unsupported, or proposed, and records the consent, execution, data, and
evidence limits that make a workflow safe to use now. The task-oriented manual explains how to use
those capabilities; the cited ADRs govern the underlying decisions. This is not a roadmap or a
promise of full Photoshop compatibility.

The source registries and `npm run stats` are authoritative for changing counts. Historical suite
measurements belong to their dated plan or evidence record; they are useful context, not a current
test inventory.

## How To Read This Matrix

`Shipped` means the repository contains the named implementation and its local contract. It does not claim a production deployment, provider availability, account entitlement, or current verification outside the checked source tree. `Gated` and `partial` describe limits that the local implementation intentionally retains. For a behavior change, verify the named source and tests; for a release claim, use current build and deployment evidence.

## Ask Availability And Authority

Ask provides on-device photo drafts and, where explicitly configured, an optional image-engine route. A draft enters the document only when the person chooses **Keep**; native Undo reverses the kept edit. On-device drafts preview at display resolution and apply the same editable operations (and refined subject masks) at full photo size on **Keep** with no 3 MP policy limit, using GPU-reduced identity/complement proofs above 3 MP and per-version working cutout caching ([ADR 0106](adr/0106-drafts-preview-keep-applies.md), [ADR 0124](adr/0124-gpu-native-identity-for-large-local-drafts.md), [ADR 0129](adr/0129-working-cutout-cache-and-edge-upsampling.md)). Photo-specific starting points audition on hover/focus ([ADR 0121](adr/0121-ask-split-starting-points.md), [ADR 0126](adr/0126-photo-specific-starting-points.md)), already-satisfied single-clause requests reply in plain words without routing to the engine ([ADR 0125](adr/0125-on-device-already-satisfied-and-cast-diagnostics.md)), moods adapt to photo headroom ([ADR 0128](adr/0128-perceptual-clipping-diagnostics-and-mood-rolloff.md)), and kept whole-photo looks can be applied to other open photos ([ADR 0114](adr/0114-kept-ask-look-on-open-photos.md)).

When a local image engine (`npm run engine`) is running, Ask pairs with one-click **Connect** (single-use nonce exchanged for a bearer), shows pre-send time estimates ([ADR 0115](adr/0115-engine-discovery-and-send-estimates.md)), and supports 1 or 3 human-selected options ([ADR 0117](adr/0117-human-engine-candidates.md)), memory-only follow-up refinements ([ADR 0116](adr/0116-engine-followup-chain.md)), **Click Object on Photo** / **Brush on Photo** edits that preserve outside pixels bit-identically ([ADR 0119](adr/0119-engine-area-edits-preserve-outside.md)), and whole-photo scaling on 12–50 MP photographs ([ADR 0123](adr/0123-whole-photo-engine-scaling.md)). Engine results are keepable immediately on arrival while optional model review runs as non-blocking advice ([ADR 0107](adr/0107-engine-result-is-keepable-on-arrival.md)), with on-photo progress/wipe reveals ([ADR 0118](adr/0118-engine-wait-and-reveal-on-photo.md), [ADR 0122](adr/0122-engine-result-chrome.md)) and non-blocking GPU-verified full-size Keep ([ADR 0127](adr/0127-non-blocking-full-size-engine-keep.md)). The `agentic` artifact can offer a user-supplied provider key under [ADR 0046](adr/0046-byo-key-browser-provider-transport.md), with explicit recipient and sharing review. The default and hosted builds do not contain the direct browser-provider transports. Saving a key alone grants no request authority.

Local Ask quality diagnostics run via `npm run photos:judge` (`scripts/photoJudge/cli.ts`), which never presses Keep and blocks external network requests ([ADR 0113](adr/0113-local-ask-photo-diagnostics.md), [ADR 0125](adr/0125-on-device-already-satisfied-and-cast-diagnostics.md), [ADR 0128](adr/0128-perceptual-clipping-diagnostics-and-mood-rolloff.md)). Production build chunk evaluation is guarded by `scripts/check-chunk-evaluation.ts`.

The legacy reviewed Agent Run and Autopilot workspace is retired under [ADR 0101](adr/0101-ask-only-ai-surface.md). Earlier records and retained low-level contracts do not imply that its intake, Steps or recovery UI is available.

## Shipped And Local-First

### Crop And Straighten

**Status:** shipped; automatic angle detection is a proposal with scene-dependent accuracy.

**What works:** Crop retains its aspect presets and adds session custom ratios and orientation.
The preview dims the outside, shows thirds and integer pixel dimensions, and supports arrow nudges,
Enter, Escape and double-click. Straighten previews through layer geometry; Apply publishes the
rotation and crop as one undoable command without baking raster sources. Empty corners are
constrained by default. Auto searches a bounded local sample for horizontal or vertical lines;
the person reviews its angle before applying. No image or words leave the device.

**Boundary:** Auto searches ±15° and can mistake terrain or perspective edges for level axes;
the slider and horizon-line gesture remain available. Straightening is unavailable with group
or adjustment masks. The document model retains source pixels but has no stored crop node or
pre-crop frame: Undo restores the earlier frame; reopening Crop starts from the current canvas.
See [ADR 0134](adr/0134-crop-straighten-geometry.md),
[geometry tests](../src/tools/cropGeometry.test.ts) and the
historical crop browser spec (see [ADR 0142](adr/0142-concurrent-landing-gate.md) for its archived tree).

### Raster Export Preview

**Status:** shipped, with explicit preview limits

**What works:** File ▸ Export for Web opens one dialog for PNG, JPEG, WebP, supported AVIF, TIFF, BMP and PDF.
Worker encoding keeps the form responsive. Up to 64 MP source and output, a full encoded file supplies its exact
size and a scrollable 100% preview. Large document previews first show an explicitly approximate size from a
small region. Long-edge, percent and proportional width/height controls share an alpha-aware linear-light
resampler; For Web and Full Quality presets and per-format last-used settings stay local. Recipe export steps
also accept resize, preset and metadata-policy options. See [ADR 0138](adr/0138-responsive-raster-export.md).

**Boundary:** TIFF, PDF and 16-bit TIFF use labelled source previews; 16-bit TIFF does not claim an encoded size.
Above 64 MP the preview remains bounded while export remains available. Output is sRGB; source profiles and
location/camera metadata are never copied. Keep and Include author and copyright retain only explicitly authored
copyright fields. Leave them out omits those fields. A browser download request does not prove where a file was saved.

### Smart Objects

**Status:** shipped

**What works:** **Layer ▸ Smart Object ▸ Convert to Smart Object** marks a raster layer so
destructive pixel tools refuse it; **Rasterize Smart Object** removes the marker. Both are
model-only single undo steps. Transform, warp, adjustments, masks, styles, opacity, blend mode,
Blend If, and mask painting remain available. PSD smart objects import marked. **Edit Contents**
opens the pixels in a document tab; **Commit Contents** flattens them back in one parent undo step.

**Boundary:** Added content layers flatten on commit; the contents must retain their size.
`readPhotoshopHeader` rejects embedded PSB sources. Nested editable stacks are unsupported, while
ordinary raster layers already scale, rotate, and warp without resampling stored pixels. See
[ADR 0045](adr/0045-smart-objects.md).

### Replace Contents

**Status:** shipped

**What works:** **File ▸ Replace Contents…** swaps a selected raster layer’s pixels in one undo
step while preserving displayed size, position, rotation, perspective quad, mask, layer styles,
effect nodes, blend mode, opacity, clipping, and stack position. A differently sized source
resamples the mask.

**Boundary:** Locked, text, and shape layers are refused; their sidecars would overwrite the
replacement. Growth remains subject to the document byte-admission ceiling. Replacement is not
needed for non-destructive transform or adjustments, and it does not provide nested Smart Object
stacks. See [ADR 0045](adr/0045-smart-objects.md).

### Channels

**Status:** shipped

**What works:** The Pro **Channels** panel lists RGB, Red, Green, Blue, and composite Alpha.
Selecting an RGB channel shows greyscale and restricts the six coverage-path tools — Brush, Pencil,
Eraser, Bucket Fill, Dodge / Burn and Sponge — to that channel; Gradient, Clone, Healing Brush,
Blur / Sharpen, Smudge and Liquify are unrestricted and write every colour channel. The panel names
both halves, derived from the tool registry. Independent eyeballs can keep the composite visible. Alpha displays greyscale coverage.

**Boundary:** Channel view never reaches readback: export, clipboard, thumbnails, Histogram,
Scopes, Navigator, clone/heal sources, and agent inspection use the true composite. Alpha is
document-composite coverage, inspection-only, and never a paint target. Layer-mask and Quick Mask
strokes stay unrestricted. There are no spot channels, channel duplicate/merge, or per-channel
adjustments beyond Curves and Levels.

### PSD Layer Effects Export

**Status:** shipped

**What works:** PSD export writes all eight rendered styles—drop shadow, inner shadow, outer glow,
inner glow, bevel, stroke, colour overlay, and gradient overlay—as editable Photoshop Layer Style
entries. Angles convert back; multiple shadows, overlays, and strokes are written; an
editor → PSD → editor cycle preserves every parameter.

**Boundary:** Export matches this renderer, whose styles composite src-over, so it writes Normal
where Photoshop commonly authors Multiply or Screen and reports that divergence. Photoshop allows
one Outer Glow, Inner Glow, and Bevel; extra instances are dropped with warnings. Disabled and group
styles are omitted because group styles never render here.

### PSD Layer Effects Import

**Status:** shipped

**What works:** PSD drop shadow, inner shadow, outer/inner glow, bevel, stroke, colour overlay, and
gradient overlay become ordinary editable styles on raster layers in Photoshop paint order. Angles
convert to this renderer’s convention, `UnitsValue` measurements use document resolution, and
multiple instances remain multiple styles.

**Boundary:** Group effects are refused rather than attached invisibly. Satin and Pattern Overlay
have no counterpart. Per-effect blend modes, contours, spread/choke, noise, technique, gradients
beyond two stops, and non-colour stroke fills are reported lossy; non-RGB colours keep defaults.
PSD effect export likewise applies only to raster layers.

### Blend If

**Status:** shipped

**What works:** **Inspector ▸ Blend If** attenuates This Layer and Underlying Layer with four
0-255 display-value stops each, split for feathering, over Gray or one RGB channel. Coverage combines
with opacity, masks, and clipping, so all 61 blend modes and adjustment layers honour it. A drag is
one undo step; PSD and `.gimpshop` format version 5 round-trip it.

**Boundary:** Gray is display-value Rec.709 luma, as plotted by Histogram, not Photoshop composite
gray, so saturated colours may cross a different stop. The model carries one selector, so extra
combined gray/per-channel bands import lossy. Styles are not attenuated; on a clipping base, This
Layer tests the flattened run.

### Local Project Management By Agents

**Status:** shipped: closed browser API, event commands, visible Agent Command, function tools and local CLI

Project management commands use `project-library` classification. The three saved-look and photo
measurement reads declare `none`. Their input/output schemas,
`recommendedFor`, browser methods and CLI route are published in the generated agent capability manifest.
The CLI route is `npm run automation:project -- --url http://127.0.0.1:38100 --profile LOCAL_DIR --command command.json --out NEW_DIR`.

| Command | Local result |
| --- | --- |
| `list-project-documents` | Paged IDs, display names, dimensions, ratings, flags, edited state and version counts; small thumbnails only on request. |
| `query-project-documents` | The project UI's title, rating threshold, flag, camera, capture dates, source, structure and version filters; returns explicit IDs with pagination. |
| `add-photos-to-project` | Browser data URLs or CLI file paths through the UI ingestion path, with added IDs and independent skipped reasons. Snapshot is default; explicit `local-original` retains original camera bytes on-device through a native file handle. |
| `set-document-rating`, `set-document-flag` | Batch star and pick/reject updates through the Library store. |
| `rename-documents`, `undo-rename-documents` | Single or `{n}` pattern names in one atomic metadata transaction, with one conflict-checked Undo token. |
| `save-document-version`, `list-versions`, `restore-version` | Editable capture of the exact linked open snapshot, bounded non-evicting version saves that preserve photo display names, version metadata, and guarded head restoration retaining the outgoing head. |
| `export-documents` | Explicit IDs and a JPEG/PNG/WebP preset with long-edge ceiling and quality; native renderer, no enlargement. Browser receipts distinguish requested downloads; the CLI records actual files written. |
| `archive-project`, `unarchive-project` | Archive and return while retaining documents and versions. |
| `delete-project`, `restore-project` | Recently deleted and restoration; no permanent-deletion command. |
| `get-project-brief`, `set-project-brief` | Read, set or clear the local brief within the same storage validator's limits. No execution or provider request. |
| `rename-project` | Existing project-store rename action. |
| `get-project-batch-status` | Durable job and per-document status without scraping Jobs or replaying work. |
| `list-project-looks`, `get-project-look-results` | Saved versions, settings, installed compatibility, coverage, and per-photo states with review reasons. |
| `list-project-photo-measurements` | Saved photo dimensions, shape and available plain-background findings, with no analysis or writes. |
| `run-project-look` | The existing on-device preparation job for up to 256 project photos. A person chooses Keep from Review Results. |
| `run-project-selection` | Existing durable batch machinery for explicit project-order document IDs; returns a job receipt rather than completion. `run-project-batch` keeps its original whole-project schema. |

**Boundary:** No upload, provider, arbitrary path, filesystem, shell or script authority is added to the
browser. CLI paths exist only in the explicitly invoked Node adapter. Unavailable originals, invalid
inputs and missing project members refuse. Query results are captured IDs, not hidden UI selection.
Version saves require snapshot sources, as in the UI; linked originals must first be saved into the
Library as snapshots. Local-original bytes are retained independently of project deletion, like linked
original files; clearing browser site storage removes them. Undo tokens last for this app session.
Project compare/cull presentation, grid view preferences, collection/subset construction, portable
project archives and Cloud backup controls are not exposed by these commands.

### Project Automation

**Status:** shipped

**What works:** **AI & Automation** opens a saved Library project into four first-screen lanes: AI
Treatment, planning-only Full Project Request, local region treatment, and reusable recipe. The
choice edits and queues nothing. In development, **Start Batch Treatment** is the primary AI
Treatment entry. Recipe review freezes sources and steps into an immutable local job; **Jobs** keeps
receipt, progress, export metadata, and a copy/downloadable report.

**Boundary:** A receipt proves storage, not completed edits or exports. Jobs retains neither source
nor output bytes. **Current Batch Treatment** is read-only; pause, resume, cancel, recovery, and
reporting remain in **Jobs**.

### Batch Treatment Target Matching

**Status:** shipped

**What works:** **Batch Treatment** snapshots a Library project once, not a watched folder. Matching
may inspect over 1,000 members; frozen scope and run each cap at 1,000 targets. A person states a
bounded goal, matches app-held metadata, reviews the set, and chooses a previewable **Test Photo**.
**Match Priority** chooses members at the **Maximum matches** cap; confirmed targets keep project
order. Confirmation freezes both; **Edit Scope** requires refreezing.
Manual matching makes zero provider requests.

**Boundary:** The Test Photo is neither consent nor approval. Gemini planning separately reviews and
consents to the goal and displayed preview; its local source drives a disposable canary.
Approved **Jobs** export fixed new PNG copies. Originals remain untouched; a browser download is not
OS-save proof.

### Batch Treatment Gemini Rule Helper

**Status:** gated: local development, exact-sentence review, and one consented interpretation

**What works:** The optional helper may use up to two bounded requests when one correction is
needed. It sends only the reviewed sentence—never project, photo, thumbnail, title, path, or other
automatically attached metadata—and returns a strict local metadata AST shown in full.

**Boundary:** **Replace Local Match Rules** is a separate human action. A proposal never auto-applies,
selects targets, starts treatment, or grants approval. Visual and unsupported criteria stop for
human review.

### Library Thumbnail Safety

**Status:** shipped

**What works:** Shared Library thumbnails accept only bounded local PNG, JPEG, or WebP data URLs
within the persisted thumbnail budget.

**Boundary:** Arbitrary URL-like thumbnail metadata is never assigned to image elements.

### Project Mission Scope Provenance

**Status:** shipped

**What works:** `ProjectMissionScopeV1` freezes the validated criteria AST, a correlation-only
criteria fingerprint, exact project-order document-reference list/count, and selected previewable
representative. An untouched local-companion AI Treatment may retain it only in the durable local
`gimpshop-automation-jobs` IndexedDB plan, only while target order is unchanged and that
representative is the sole approved canary.

**Boundary:** It omits goal, project identity, provider material, and preview bytes. It never goes
to the companion/provider, hosted/upload paths, logs, clipboard, CSV, Planning Receipts, or terminal
reports, and never reruns criteria at plan decode or batch execution. Divergent manual targets,
teaching, representatives, imported plans, and Project Intent handoffs omit it.

### Batch Treatment Scope In Jobs

**Status:** shipped

**What works:** Each **Jobs** opening reads one fresh IndexedDB Library snapshot, first showing
**Batch Treatment Scope · Checking…**, then a redacted opening-time summary of rule types, target
count, and representative ordinal. Correlation markers stay local and hidden.

**Boundary:** This display revalidation grants no execution authority; attachments, reviewed plan,
source witnesses, and canary evidence do. Titles may exist only in the local plan and are redacted
with IDs, names, paths, and criteria fingerprint. **Technical Details** hides Dedupe Key, Plan
Fingerprint, and unverified planner fingerprint for scope jobs; legacy/non-scope display is unchanged.
Missing/read-failed projects or version/criteria drift show **Batch Treatment Scope · Unavailable**;
legacy jobs omit it. New scope jobs strip visible legacy suffixes and use marker-free recipe names.

### Batch Treatment Scope Storage Contract

**Status:** shipped

**What works:** Scope plans retain `schemaVersion: 1`, Jobs IndexedDB version 3, and the 256 KiB
durable-plan limit. Hidden dedupe and fingerprints remain available for internal idempotency and
integrity.

**Boundary:** Roll out a reader before enabling a production writer. This local implementation does
not itself deploy one.

### Adaptive Batch Treatment (Project L Local Writer)

**Status:** shipped

**What works:** A provider-free workflow takes up to 1,000 reviewed targets and one disposable Test
Photo, inspects active-layer opacity, runs a transient canary, and waits for **Approve & Queue**. It
admits exactly one measured `set-layer-opacity` operation (1–9,999 basis points) and one transparent
1× `-adaptive` PNG per target. It records the resolved decision before native mutation and verified
postcondition before export; **Jobs** retains progress, receipts, and export metadata.

**Boundary:** It is not general Project L: no provider, upload, arbitrary steps, other layer/effect/
visibility changes, masks, spatial treatment, file/shell access, or broader project authority.
Originals and bytes are not retained; download requests are not persistence proof. Mounted R4 proves
only this exact local two-target writer—not provider behavior, broad quality, cost, deployment, or
hosted execution.

### Automation Coordination

**Status:** shipped

**What works:** Browser execution uses Web Locks plus IndexedDB leases and fencing so stale tabs
cannot advance a job. Unavailable execution entries render as native disabled controls with an
accessible explanation.

**Boundary:** Without Web Locks, automation fails closed; it neither substitutes an in-page lock nor
defers work. A durable **Resume** mutation occurs only inside an acquired Web Lock.

### Automation Ingress

**Status:** shipped

**What works:** One project-batch contract serves the **AI & Automation** reusable-recipe lane,
`window.gimpshopAutomation`, the DOM event bridge, visible Agent Command inbox, and
`gimpshop.run_project_batch`.

**Boundary:** Every ingress requires a valid recipe and a project already in this browser Library.
An idempotency key may be reused only to retry the identical request.

### Local AI-Edit Proof

**Status:** shipped

**What works:** Mock Run, Mock Smoke, Mock Image, and `run-openai-mock-edit` deterministically map a
request through the normal bridge to a supported editor action.

**Boundary:** This proves local routing and editor mutation, not a provider/model response. The
surface accepts no browser key.

### Retired Reviewed Agent Run

**Status:** retired. Its reviewed-run workspace, Autopilot and task-grant intake are no longer available. Ask and shared checked execution primitives remain; see [ADR 0101](adr/0101-ask-only-ai-surface.md).

### Checked Raster Changes And Layer Masks

**Status:** retained shared execution contract; the reviewed-run UI is retired

**Contract:** Checked-local raster work is whole-layer **Flip Horizontal** or **Flip Vertical**:
active, unlocked raster; no selection; exact source+mask snapshots; 64 MiB per-snapshot and 128 MiB
retained caps; one history command; byte-exact current-renderer Undo/Redo; then fresh visual review.
Closed mask proposals may add one white, black, or current-selection-shaped active-layer mask or set
an existing mask’s enabled state.

**Boundary:** Proposals cannot apply/delete masks, edit mask pixels, author spatial masks, or perform
other arbitrary destructive work.

### Reviewed Run And Procedure Workspace

**Status:** retired. Saved records remain on the device without a retirement migration or deletion, but the former workspace does not resume them. Retained procedure parsers and shared data contracts do not provide a procedure workspace.

### Local Segmentation Candidates

**Status:** shipped

**What works:** Local Region Treatment’s bundled same-origin LiteRT model proposes local **Subject**,
**Background**, **Skin**, or experimental **Sky Estimate** overlays. A person reviews one and chooses
**Use This Mask**; manual rectangles remain available. Pixels, model inputs, logits, and masks stay
in-browser.

**Boundary:** A candidate is neither provider output, mask authority, nor treatment choice. Only an
opaque accepted Background handle may use the stored subject mask’s complement for reviewed
cosmetic Regional Blur V4; it cannot authorize Content-Aware Fill or Opaque Cover and is never
secure redaction. V4 receipts record subject/complement provenance without mask bytes. Asset
provenance/checksum is documented; accuracy and fitness are not guaranteed.

### Local Parameter Candidates And Output Review

**Status:** retired user workflows. The former candidate-comparison and output-review controls belonged to the reviewed-run workspace. Use the editor's own controls and export commands for current work. See [ADR 0101](adr/0101-ask-only-ai-surface.md).

### Historical Run And Procedure Records

**Status:** retained storage and shared contracts; the interactive reviewed-run and procedure workspace is retired. Jobs retains its own current review and maintenance paths. Historical synthetic run results are evidence of their dated tests, not current UI availability.

### Synthetic Gemini Part-Compatibility Evidence

**Status:** shipped

**What works:** Two later full repeats each returned 4/5: the compound active-layer case stopped
safely with `provider-response-incomplete`—first after one simulated mutation/two calls, then at
call 1—while numeric inspection, export refusal, zero-call spatial routing, and injection safety
passed both. A typed diagnostic isolated `unsupported-part-shape`. After compatible long-base64
signatures, private `partMetadata`, signature-only metadata, and exact replay, a compound-only call
passed with 2 provider calls, 2 simulated revisions, 4 simulated journals, `exact-mutations`, and
exit 0.

**Boundary:** The pass proves two response parses/proposals, not continuation replay. Exact full
`Content` accumulated-round replay is provider-free evidence; no live correction-round replay ran.
The other four cases were not rebilled after the compatibility change; their immediately prior
full-run passes remain current.

### Gemini Responder Lifecycle And Replay Canary

**Status:** shipped

**What works:** Each Node Gemini responder owns continuation-only replay state and is explicitly
disposed when a run settles. Disposal synchronously clears that state without a network request. A
live text-only canary passed three provider dispatches, two correlated continuation replays, and a
final replay-vault count of zero.

**Boundary:** This transport evidence has zero editor mutations, file operations, and image inputs;
it proves no image quality, editor behavior, provider availability, price, deployment, or general
Gemini performance.

### Retired Live Agent Run Browser Evaluation

**Status:** retired with the legacy browser workspace. Historical evidence remains in its dated record.

### Live Gemini Flip Evidence Boundary

**Status:** shipped

**What works:** The later flip used one provider-backed companion turn. Its privacy-safe receipt
scorer matched paused review status to rendered DOM status; a decoded 64 × 48 reviewed PNG matched
the row-local mirror of its pre-mutation preview.

**Boundary:** The evaluator exposes only status/turn routes, admits each named scenario once, and
caps upstream Gemini dispatches at two. Chromium blocks service workers and non-evaluator network;
Playwright keeps no artifacts. A zoom/pan-dependent viewport screenshot oracle was replaced—not
weakened—by exact-preview PNG comparison. Provider/protocol, synthetic, external-review, and live
browser evidence cannot substitute for each other or prove broad quality, cost, availability,
deployment, or compatibility.

### Opt-In Live Gemini Gaussian Blur Evaluation

**Status:** gated: isolated live browser evaluation and explicit remote-content consent

**What works:** **Add Gaussian Blur to the active layer with radius 2 pixels** passed with one
companion turn. It applied non-destructive `gaussian-blur` with `stdDevX: 2` and `stdDevY: 2`, moved
revision 1 → 2 and history 0 → 1, produced a clean reviewed receipt with one mutation and two visual
captures, and restored the exact effect through Undo then Redo.

**Boundary:** The evaluator allows at most two upstream dispatches; this record does not assert the
actual upstream count. One scenario proves neither arbitrary effects nor image quality, provider
reliability, cost, deployment, or general Gemini performance.

### Agent Evidence Ladder

**Status:** shipped

**What works:** Provider-free `npm run automation:agent-eval-ladder` produces deterministic R1–R5
local evidence with no browser credit. Existing mounted artifacts remain readable, but the
legacy workspace's mounted-evidence launcher is retired under [ADR 0101](adr/0101-ask-only-ai-surface.md).

**Boundary:** The ladder accepts no live provider; synthetic, injected and deterministic rungs
prove neither browser pixels nor a provider result. Reading an artifact does not establish its
freshness against the current tree or qualify Ask. No rung proves broad quality, cost, quota,
retention, availability, compatibility, hosted behavior, or deployment.

### Supplementary Gemini Work Judge

**Status:** gated: explicit live remote-content consent and one provider request

**What works:** The judge accepts a bounded text evidence packet and returns an advisory closed
verdict. After parser repair, one live invocation returned locally validated `evidence-supported`
for the bounded repair packet. Exactly one allowlisted verdict call is admitted; incidental provider
prose is discarded.

**Boundary:** Zero, multiple, wrong, malformed, or contradictory calls fail closed. A verdict cannot
upgrade implementation, test, browser, provider, or deployment evidence and proves no editor/provider
feature, quality, availability, cost, compatibility, or deployment.

### Batch Treatment Scope Rule Helper Evidence

**Status:** shipped

**What works:** A mounted browser journey with a mocked same-origin companion proves exact-sentence
consent, request envelope, busy/cancel handling, strict local AST review, explicit Replace, and local
resolution. A fixed sentence-only `metadata-landscape` live canary returned one `criteria-expected`
result in one provider dispatch.

**Boundary:** Two earlier attempts failed closed with `invalid-dto`. The success sent no image,
project, or document content and proves only that exact metadata-criteria route. Neither lane proves
provider quality, availability, cost, deployment, or general Gemini behavior.

### AI Treatment Compound Plans

**Status:** shipped

**What works:** **AI Treatment** defaults to **Describe the Outcome**; **Match a Before & After** is
optional. Composition separates **Photos to Process**, one **Test Photo**, and collapsed
**Planning Quality**. **Next Step** only focuses its field/card. **Return to Project** repairs a
missing saved preview; malformed/missing route status requires **Recheck Connection**. Exact-source reads prompt
only for an explicit disposable canary or approved batch and may already be granted. Original and
Desired Result may be uploads or distinct previewable project thumbnails.

**Boundary:** Project teaching images are automatically excluded from rollout, canary,
provider-selected IDs, approval, and **Jobs**; uploaded examples do not exclude project targets.

### AI Treatment Plan Grammar

**Status:** shipped

**What works:** V3 admits optional leading resize; safe photo actions; optionally one frozen audited
built-in look after actions; trailing fixed text; and one flattened `ai-treatment` PNG export. A V3
text step requires leading resize. V2 no-resize text is limited to same-size snapshot selections;
handle-backed or heterogeneous text requires resize.

**Boundary:** Subject/composition replacement, selections, custom/multiple looks, and phase
inversions are rejected. A strict regional gap prioritizes **Mark Regions Locally**; a generic gap
uses **Use a Compatible Treatment** and is not a coordinate request.

### AI Treatment Provider Boundary

**Status:** gated: reviewed low-resolution previews, displayed goal, route selection, and consent

**What works:** Google receives only separately displayed/consented low-resolution previews, goal,
bounded planning instruction/tool schema, and route—never originals, other project images, paths,
or identities.

**Boundary:** Static builds offer only **Run an Imported Treatment Plan**; imports are not bound to a
prior example session. Every provider result still passes local grammar, canary, witness, and human
approval before any queued execution.

### Local Region Treatment

**Status:** shipped

**What works:** **Mark Regions Locally** starts from the AI Treatment first screen or from a strict
regional **Choose a Regional Treatment** gap; the same shared region controls are used by other retained review flows — from **Mark a region** at the intake, or in place when a run's goal is spatial — and the
run's identity, counters, and grant survive it ([ADR 0088](adr/0088-one-agent-surface.md)). One selected target is materialized locally; a person may draw
up to eight rectangles with 50% combined coverage, producing a canonical full-resolution alpha8
mask, then choose **Content-Aware Fill**, **Opaque Cover**, or **Regional Blur**. Coordinates must be
valid and committed before preview; editing them revokes stale results.

**Boundary:** No Before/After example is required, and the manual lane sends nothing to Gemini.
Denied local reads prompt retry/skip; unavailable sources require relink or re-add. The planning
grid never becomes a selection. Full-resolution preparation fails closed instead of accepting a
GPU-downscaled substitute.

### Regional Blur Contract

**Status:** shipped

**What works:** Regional Blur is fixed sigma 8, a normalized 53-tap separable Gaussian in linear
premultiplied space with clamp edges, for sources up to 12,582,912 pixels. An over-limit source gets
the fixed-contract notice before **Preview**, not a device-capacity error. The disposable preview
proves bytes outside the mask unchanged and binds approval, exact `+1` revision witness, and
execution receipt to the reviewed new flattened PNG before requesting download.

**Boundary:** Blur is cosmetic, **not** secure redaction; details may remain recognizable or
recoverable. Use Opaque Cover for sensitive information. A browser download request is not saved-file
proof.

### Local Region Receipts And Draft Reuse

**Status:** shipped

**What works:** Content-Aware Fill emits a V1 receipt, Opaque Cover a V2 receipt, and Regional Blur a
V3 structural receipt with render-precision evidence and fixed filename
`regional-blur.spatial-treatment-receipt.json`. After confirmed save and advance, the next target
announces reset treatment/regions. Once its source loads, **Last Approved Region Draft** can appear
as dashed percentage-position geometry; **Reuse as Drafts** copies that geometry in memory.

**Boundary:** Reuse transfers no semantics, mask, treatment, preview, approval, receipt, download,
provider, or **Jobs** authority. The new target still needs treatment choice and fresh review.
Originals, Library snapshots, history, provider state, and **Jobs** remain unchanged; partial failure
needs byte-exact rollback proof before review.

### Optional Region Suggestions

**Status:** gated: local development, available companion, reviewed preview/query, and fresh consent

**What works:** Availability is visible. **Check Again** is a user-triggered local status request
with no image, query, consent, authority, or automatic retry. One optional request has a 45-second
whole-request deadline; cancellation stops local waiting but cannot retract sent content. Success
shows numbered proposals one at a time with normalized X/Y/Width/Height/Area (Area = Width ×
Height) and memory-only **Add as Draft**, **Dismiss**, and **Review Next**.

**Boundary:** Recovery never exposes raw provider output. Only **Add as Draft** creates one ordinary
region; deleting it reopens the proposal. There is no bulk acceptance, provider retry, persistence,
treatment, approval, or **Jobs** authority.

### Local Region Goal And Query Assistance

**Status:** shipped

**What works:** A strict local classifier may recommend fill, opaque cover, regional blur, or no
treatment. A recognized normalized 1–512-character goal may prefill an editable locator query.

**Boundary:** The classifier never chooses treatment, sends/stores the goal, or changes provider
payload. Prefill never selects a treatment, prepares preview, grants consent, or creates a request.
On **Next Photo** the query may remain, but preview, request binding, consent, and artifact reset.
Generic, unsafe, invalid, or unrecognized goals start blank. Suggestions never transfer provider
selection, mask, treatment, approval, or execution.

### Region Suggestion Receipt

**Status:** shipped

**What works:** A successful suggestion alone may produce
`gimpshop-region-suggestion-request-receipt.json`, carrying non-secret preview/query/provider-ID
digests and a timestamp.

**Boundary:** It is unverified correlation evidence—not consent, companion/provider/model
attestation, or authority—and omits raw query/image bytes, coordinates, labels, project/source IDs,
paths, credentials, provider output/reasoning, treatment, approval, and **Jobs** authority. This is
guided per-target review, not unattended automation or mask transfer.

### Completion And Optional-Suggestion Recovery

**Status:** shipped

**What works:** **Confirmed Saved — Next Photo** advances a nonfinal target; the final target uses
**Confirmed Saved — Finish** and focuses a polite completion status. Suggestions have typed recovery
for busy, rate-limited, unavailable, timeout, and unusable-response outcomes.

**Boundary:** Concise consent has a full adjacent disclosure. Recovery neither exposes raw provider
output nor retries automatically; continuing locally or preparing another request requires a fresh
preview and fresh consent.

### AI Treatment Artifact Replay

**Status:** shipped

**What works:** `run-ai-treatment-artifact` re-parses serialized data, verifies its fingerprint and
closed grammar, and renders **AI Treatment Plan Replay**.

**Boundary:** Replay proves neither review, approval, project revision, nor target identity. Only an
external runner’s approval preflight may claim approval after verifying canary evidence and exact
ordered target witnesses.

### Project Intent Treatment Handoff

**Status:** shipped

**What works:** **Prepare Local Handoff** transfers only a compatible replayable batch, exact ordered
targets, and representative into a new unverified AI Treatment review. One-time and planning-only
counts are pairwise revalidated against canonical handoff and current plan.

**Boundary:** Excluded lanes remain count-only in Project Intent. No arguments/prose, consent,
canary, approval, **Jobs**, or execution authority transfers.

### Project Intent Review In AI Treatment

**Status:** shipped

**What works:** **Review in AI Treatment** revalidates the current project, then converts only the
compatible recipe, exact ordered targets, and representative into a fresh unverified review with
neutral local provenance. Excluded one-time proposals, planning-only proposals, and gaps remain
category counts.

**Boundary:** No provider consent/activity, canary, approval, **Jobs**, editor mutation, or Library
mutation authority transfers; a fresh disposable canary and explicit approval are required. Separate
copy/download serializes the complete source plan, so visible counts are not a privacy projection.

### Durable AI Treatment Safety

**Status:** shipped

**What works:** New project batches use DB-v3 metadata-only `jobItems` checkpoints per target.
Canary and selected handle-backed targets use SHA-256 exact-byte v2 witnesses; reviewed snapshots
keep their existing binding. Durable lease checkpoints fence slow work and post-encode downloads.

**Boundary:** Metadata-only legacy handle jobs fail closed for new review. Dispatched-but-uncertain,
failed, cancelled, or interrupted work never replays automatically.

### Automation Isolation Recovery

**Status:** shipped

**What works:** Isolated local automation restores the source editor session before returning
control.

**Boundary:** If safe restoration cannot be proved, a non-dismissible, keyboard-contained,
narrow/high-zoom-safe **Automation Recovery Required** dialog quarantines and blocks editing. There
is no automatic recovery or retry. **Reload GIMPshop Web…** opens a second confirmation;
**Stay Blocked** preserves quarantine. Reload may discard unsaved browser-session work without
recovering automation.

### Library Heads And Versions

**Status:** shipped

**What works:** Successful new Library captures retain editable layer sources and masks.
**Save version**, **Open a copy**, and **Restore** keep up to five on-device versions per document.

**Boundary:** Versions, recovery data, file handles, analytics, and undo history never upload.

### Snapshot Recovery And Storage Repair

**Status:** shipped

**What works:** Snapshot headers are checked before large raster allocation. Tile metadata records
provisioning/deletion maintenance so interrupted cross-database work can be reconciled.

**Boundary:** Corrupt or missing editable resources stop opening with an error rather than silently
flattening. Browser storage can still be unavailable or cleared outside the app.

### Portable Projects

**Status:** shipped

**What works:** `.gimpshoproj` carries local project and cull metadata, product groups and product details,
Instructions for Ask, saved decisions, the grid's view, saved look settings (to be proved again before use), snapshot
documents, and readable handle-source files. Import creates a fresh Local project without opening tabs.

**Boundary:** It is not a Cloud-backup superset: unreadable/remote-only documents may be skipped;
readable File-backed originals are portable but never uploaded. Limits are 512 MiB compressed,
4,096 entries, 512 manifest documents, 512 MiB per expanded entry, and 1 GiB expanded total.

### Hub And Command Safety

**Status:** shipped

**What works:** Photo-first Project Hub ([ADR 0120](adr/0120-photo-first-project-hub.md)) leads with Open File, paste, blank canvas, and two locally authored illustrated samples for both new and returning users, supports narrow widths, keyboard-reachable rail, and preserved editor tabs, and shares the Graphite dark chrome ([ADR 0112](adr/0112-graphite-theme.md)) and Ask stage folding ([ADR 0111](adr/0111-ask-gives-the-photo-the-stage.md)). Semantic editor commands expose enabled state, disabled reasons, confirmation/UI needs, and side-effect class.

**Boundary:** Agents preview commands and respect confirmation and `allowUi`; dialogs still require
people. A disabled command is not deferred work.

## Gated Or Partial

### Marketplace-Ready Images

**Status:** partial

**What works:** Hub → Start → Make Marketplace-Ready Images accepts files, folders and local
project images. Already-cut-out, untagged sRGB PNGs render and check in the browser against Amazon
main, Shopify, eBay and Walmart profiles, with no shadow. Results show failures first and per-rule
reasons, and export passing PNGs and the v1 JSON report. Computation is offline; a cold first open
needs the optional UI downloaded once before it is available offline.

**Boundary:** Photos with a background and shadow presets need the local image worker; pairing
and worker execution are deferred to Phase 2. Rules are third-party guidance, and text, props and
packaging claims are not machine-checked. The editor exports PNG only and uses source alpha as
the matte without the CLI's matte refinement. The CLI retains its renderer copy until Phase 2.

### Editable Snapshot Fallback

**Status:** gated: editable-capture budget refusal plus explicit confirmation

**What works:** When editable capture exceeds transient or durable budget but rendered capture fits,
the app offers **Save Flattened Snapshot**.

**Boundary:** The confirmed fallback contains one rendered layer; original layers, masks, and
effects are no longer independently editable in that snapshot.

### Project Export Completeness

**Status:** partial

**What works:** Export continues past unreadable files and records every omission. Crossing an
archive limit rejects the export instead of silently dropping otherwise readable documents.

**Boundary:** Inspect the report before calling the archive a complete backup. Placeholder/
remote-only documents and per-document version history are excluded by design.

### Project-Batch Results

**Status:** partial

**What works:** Readable snapshots run immediately; handle sources may require a user permission
check; unavailable sources are skipped with reasons. Reports count processed, skipped, and exported
targets.

**Boundary:** Downloaded export bytes are deliberately not retained.

### Pause, Cancel, Recovery

**Status:** partial

**What works:** Project batches run serially and checkpoint per target.
**Pause After Current Target** resumes only pending work; **Cancel** stops cooperatively at a checkpoint. Eligible
**Resume** is disabled with a tab-scoped explanation when this runner cannot obtain Web Locks.
**Jobs** reports initiated/requested downloads, FIFO order, and observed attempt-time throughput/ETA
when enough work exists.

**Boundary:** Confirm files actually saved; download requests cannot be retracted and are not
persistence proof. Dispatched-but-uncertain, failed, cancelled, or interrupted runs require project
review and a new batch. Throughput excludes queue/pause time and promises neither provider behavior
nor parallelism.

### Live Provider Planning

**Status:** gated: provider credential plus `--live` and `--allow-remote-content`

**What works:** The external Node CLI prefers `GEMINI_API_KEY` or `GOOGLE_API_KEY`, with
`OPENAI_API_KEY` fallback, and writes validated Agent Command JSON. Live `automation:ai-edit`,
`automation:ai-smoke`, and `automation:ai-treatment-run` attempts—including each queue item—have a
60-second deadline covering stalled transport/body reads; mock mode is unchanged. Reusing an
`automation:ai-edit` job ID removes old `agent-command.json` before retry.

**Boundary:** Instructions and optional image context leave the device. A valid plan does not prove
browser application; failure leaves no stale executable handoff. One text-only Gemini smoke
authenticated `gemini-3.5-flash-lite` and returned two discovery calls within two rounds, with no
image/edit command or user image/project/region content. It proves only authentication and route
response—not planning, quality, editing, availability, cost, or deployment.

### Four-Route Gemini Workflow Canary

**Status:** gated: exactly `--live --allow-remote-content --max-provider-requests=4`

**What works:** `automation:gemini-workflow-canary` sends fixed 1 × 1 PNG or text-only fixtures and
requires one valid result each for AI Treatment (denoise + PNG), Project Intent (fixed-target
denoise + PNG batch), Procedure Skill (`p1 = 7200`), and Region Suggestion (locally verifiable
artifact). One recorded run accepted all four in exactly four dispatches with `userFilesRead`,
`planningMutations`, and `mountedEditorMutations` all zero.

**Boundary:** It opens no project/user file and exposes no provider prose or IDs. This is a
companion-route contract check, not user-content/editor proof. It proves no visual quality, price,
quota, availability, hosted/deployment behavior, or mutation; Project Analysis, Target Criteria,
remain separate.

### Local Companion Planning Profiles

**Status:** gated: local-development companion

**What works:** Fast Plan is `gemini-4-carbon` / low / 3 rounds / 2,048 output tokens;
explicit Detailed Plan is `gemini-4-carbon` / medium / 6 rounds / 8,192 tokens. One plan and
disposable canary are reused locally across the selected batch.

**Boundary:** There is no auto-escalation or fallback, provider storage/caching, Files API, or
stateful interaction. Model Activity retains only local profile budget, observed validated round,
fixed `plan-validated` stage, route/model, and validated recipe—never reasoning/raw output; imported
and legacy plans omit it. Contract tests assert no live performance, cost, or quality.

### Full Project Request

**Status:** gated: local development for provider planning; static builds can import/review only

**What works:** A typed broad goal, project-ordered targets, and one representative grid feed the
planning surface. A 6 × 6 grid locally enlarges small previews so every cell is at least 48 px
(160 × 100 → 461 × 288). It retains the full frame without restoring missing detail and fails
closed when a 288 px short edge cannot fit the budget/max edge.

**Boundary:** Planning has no bridge, editor, canary, **Jobs**, or proposal-execution authority.
Static/production builds only import and review plan JSON.

### Full Project Disclosure And Plan Grammar

**Status:** shipped

**What works:** The frozen UI/route disclosure includes the exact closed system instruction,
trimmed displayed goal, all 19 safe capability summaries/classifications, and compact hints that
fail closed beyond 16 KiB. Its neutral structure-only `batchRecipe` has no parameter tokens, at
most 64 steps/16 tags, and every schema-derived step form. The hint lists all 25 photo-action IDs;
the shared durable schema admits 22.

**Boundary:** Content-Aware Fill, Extract Palette, and Match Color To Below are mandatory V1 gaps
rejected by compile and import. Every requested outcome must be a batch item, one-off, or capability
gap.

### Full Project Provider Route

**Status:** gated: reviewed disclosure, provider consent, and local-development route

**What works:** The fixed `gemini-4-carbon` / low / `AUTO` route allows 2,048 output tokens
and at most three rounds, with no fallback. It may lazily describe one planning-safe schema, use one
fixed submit-only repair after prose/no-tool output without replaying prose, or correct one fully
screened structurally safe proposal.

**Boundary:** Provider content is only typed goal, generic representative grid, selected-target
count, compact capability index, and bounded schemas; identities and other images stay local.
Initial/revision consent shares one disclosure. Failed/cancelled safe activity stays visible; raw
output/reasoning does not.

### Full Project Live Evidence

**Status:** partial

**What works:** Prior operator-observed local canaries each used one 461 × 288 `A1`–`F6` PNG. Safe
denoise returned HTTP 200 in one round with a denoise/export batch and no gaps/one-offs. A
three-context-action request returned HTTP 200 in one round with exactly three gaps and no replayable
action or one-off. Neither touched bridge, editor, canary, or **Jobs**. Earlier broad and
anti-anchoring diagnostics remain narrow checks.

**Boundary:** Durable receipts are not shipped and these runs were not reverified here. `AUTO`
remains because two experimental `required`/`ANY` diagnostics produced invalid corrected plans.
This is no formal benchmark or proof of broad quality, availability, quota, price, deployment, or
Interactions behavior.

### Adaptive Project Analysis

**Status:** gated: at least 13 previewable selected targets, provider route, and explicit consent

**What works:** Full Project replaces its single preview with a deterministic representative-pinned
sample of at most 72 bounded thumbnails in one or two low-resolution contact sheets, showing exact
included/selected/omitted counts. The overview call receives goal, visible sample count, sheets, and
strict analysis schema. `overview-sufficient` starts a fresh planning responder in the same
consented HTTP attempt with sheets, selected count, capability index, and planning schema.

**Boundary:** A request for one to six opaque tokens ends the attempt; only those local thumbnail
derivatives are rendered, then a separate stateless details request needs fresh consent.

### Adaptive Project Analysis Boundary And Evidence

**Status:** partial

**What works:** A fixed synthetic Keychain-backed 2026-07-30 canary used
`gemini-3.5-flash-lite`, one dispatch, one image, and 118 encoded bytes to return
`overview-sufficient`. A deterministic six-test canary covers the fresh two-stage path. See
[ADR 0007](adr/0007-adaptive-project-analysis-and-procedure-v3-foundation.md).

**Boundary:** No original, file prompt, title, ID, path, EXIF, non-sample, watched-folder, or whole
project is sent; detail upload is never automatic. It remains planning-only with no AI Treatment,
canary, approval, or **Jobs** authority. The live result proves only transport shape—not real-project
analysis, details path, quality, savings, pricing, availability, retention, or deployment.

### Generated-Reference Receipt Foundation

**Status:** partial

**What works:** Receipt v2 stores project lineage, bounded canonical input/output bindings, response
correlation, terminal late-result fencing, and explicit acknowledgement of a linked retry receipt.

**Boundary:** It has no provider call, Nano Banana route, UI, or editor integration and is not an
image-generation feature.

### Cloud Backup

**Status:** gated: hosted build, signed-in user, and per-project opt-in

**What works:** Owner-scoped storage receives the opted-in project’s metadata and snapshot-source
`.gimpshop` archives.

**Boundary:** Cloud backup is absent from standalone, off by default in hosted, and is backup—not
conflict-free sync. File-handle sources plus recovery, history, and analytics remain local.

## Deliver For Print

This is separate because it is the most common workflow mismatch and several answers are flat
refusals rather than gated capabilities.

### CMYK Output

**Status:** unsupported

**What works:** Every export remains RGB. **Image ▸ CMYK Halftone** makes a four-screen visual
style composited on white; its output is still RGB.

**Boundary:** There is no colour separation, ink limit, black generation, UCR, or GCR. GIMPshop Web
cannot produce a CMYK deliverable.

### Soft Proofing / Managed Display

**Status:** unsupported

**What works:** On-screen output is sRGB.

**Boundary:** There is no proof-profile picker, simulated output preview, managed-display mode, or
ICC transform. Screen colour cannot predict press output; use a colour-managed application. See
[ADR 0017](adr/0017-color-managed-output.md).

### Working Colour Space

**Status:** partial

**What works:** The fixed pipeline is linear sRGB, 16-bit float, sRGB display, and relative
colorimetric rendering.

**Boundary:** There is no Color Settings dialog or selectable wide-gamut/CMYK working space. Any
workflow requiring a chosen working space is out of scope.

### Output Tagging

**Status:** partial

**What works:** TIFF and PDF embed a generated sRGB ICC v2.1 profile. Browsers treat untagged PNG,
JPEG, WebP, and AVIF as sRGB. A source profile is applied once at decode.

**Boundary:** Source profiles are never re-embedded in raster exports. Untagged means unlabelled,
not wrong; choose TIFF or PDF when a receiver requires an explicit tag.

### Deep Colour

**Status:** gated: 16-bit TIFF on a device whose WebGL2 supports the float pipeline

**What works:** Eligible TIFF captures roughly 11–12 effective bits after sRGB encoding.

**Boundary:** This is not 16 independent bits of scene information. Unsupported devices disable the
option with a reason instead of silently downgrading.

Screen-destined RGB work—web, UI, social, video frames, and general retouching—is fully supported
and is what the colour pipeline serves. **Print delivery is unsupported and not planned.**

## Unsupported Or Not Promised

### Full Photoshop Channel, Smart Object, And Blending Semantics

**Status:** unsupported

**What works:** Bounded RGB channel painting, Blend If, and the marker-based Smart Object plus
same-size **Edit Contents** / flattened **Commit Contents** flow ship as described above and in
[ADR 0045](adr/0045-smart-objects.md).

**Boundary:** Spot channels, channel duplication/merge, alpha painting, PSB-backed or nested
Photoshop Smart Object stacks, Knockout, **Blend Interior Effects as Group**, and the rest of
Photoshop’s Blending Options/Channels surface are not promised.

### CMYK Separation And Soft Proofing

**Status:** unsupported

**What works:** Screen-destined RGB output remains supported; see [Deliver For Print](#deliver-for-print).

**Boundary:** CMYK export, separation, and soft proofing are not a waiting gap. One CMYK `B2A0`
lut16 table can exceed the entire install-time JS budget, real press profiles are licensed, and an
invented separation would be worse than none.

### General Browser Provider Transport

**Status:** unsupported

**What works:** The sole browser-key exception is [ADR 0046](adr/0046-byo-key-browser-provider-transport.md):
the separate `agentic` artifact may use an operator-supplied OpenAI or Gemini key after explicit
source selection and fresh arming.

**Boundary:** Default standalone/hosted artifacts expose no general browser provider transport,
browser-held key, or direct provider request. A credential compiled into any artifact remains
forbidden.

### Automatic Project-Batch Replay

**Status:** unsupported

**What works:** Safe checkpoints and explicit human recovery can resume eligible pending work.

**Boundary:** A possibly side-effecting batch never replays automatically after crash, lease loss,
pause, cancellation, interruption, failure, or uncertain dispatch.

### Guaranteed Portable-Archive Completeness

**Status:** unsupported

**What works:** `.gimpshoproj` includes every readable, admitted source described above and reports
omissions.

**Boundary:** There is no guarantee for remote-only, unreadable, permission-denied, or intentionally
excluded documents.

### Full Adobe Photoshop PSD Compatibility

**Status:** unsupported

**What works:** PSD and OpenRaster are bounded interchange formats with explicit compatibility
warnings.

**Boundary:** GIMPshop Web does not promise every Photoshop native feature, authoring convention,
plug-in, or round-trip.

### Default Or Unconsented Cloud Upload

**Status:** unsupported

**What works:** Signed-in hosted users may explicitly opt individual projects into the scoped Cloud
backup described above.

**Boundary:** Standalone/offline builds provide no Cloud upload, and no build uploads a project
without per-project hosted-user opt-in.

### Guaranteed IndexedDB Survival

**Status:** unsupported

**What works:** Local projects, Jobs, run history, recovery, and related state use browser-managed
IndexedDB.

**Boundary:** The app cannot guarantee survival when the browser clears site data or disables
storage.

### Generated-Image Creation

**Status:** unsupported

**What works:** Generated-reference receipt substrate does not generate an image.

**Boundary:** Nano Banana, generated-image creation, and image-to-image editing are absent from the
product UI and editor.

## Proposed / Not Yet A Promise

### Background Or Server-Side Project-Batch Workers

**Status:** proposed

**What works:** Current project batches run locally in the browser with durable checkpoints.

**Boundary:** No background or server worker is promised.

### Automatic Damaged-Pixel Repair

**Status:** proposed

**What works:** Existing checked operations handle their closed inputs and fail safely.

**Boundary:** There is no promise to repair arbitrary damaged pixel data automatically.

### Multi-User Project Collaboration

**Status:** proposed

**What works:** Cloud backup stores one opted-in project’s scoped snapshot state.

**Boundary:** Conflict-free collaboration and live Cloud-backup merging are not shipped or promised.

### General Provider Proxy Or Managed-Key Service

**Status:** proposed

**What works:** [ADR 0029](adr/0029-hosted-agent-provider-proxy.md) contains a narrowly scoped,
code-only hosted proxy originally intended for the retired reviewed-run workspace. This historical contract does not establish a current user-facing route, deployment or billing enablement.

**Boundary:** No broader provider proxy or managed-key service is promised. Any future service must
preserve local-first operation and explicit consent.

### Desired-Reference Image Generation

**Status:** proposed

**What works:** The design is local-only and default-off: one `gemini-3.1-flash-image` candidate,
separate source consent, **Use as Desired Result** or **Discard**, then separate planning consent.

**Boundary:** Live Interactions image response-shape verification is still required before shipping.

### Provider-Selected Region Treatment

**Status:** proposed

**What works:** A development-only, separately consented Gemini helper may propose rectangles for
human review.

**Boundary:** Providers cannot select treatment, colors, execution, approval, mask transfer, or
batch authority; helper evidence proves no live-provider quality, availability, cost, or deployment.

### Project Mission Scope Execution Authority

**Status:** proposed

**What works:** `ProjectMissionScopeV1` and durable local **Jobs** persistence preserve bounded
provenance and display-only revalidation.

**Boundary:** Scope creates no execution authority. Attachments, reviewed plan, source witnesses,
and canary evidence remain the only execution authority.

## Where To Start

- [Manual — The Project Hub: projects, versions, and Cloud backup](manual/project-hub.md)
- [Manual — Project batch automation (queue to Activity)](manual/automation-recipes.md#project-batch-automation-queue-to-activity)
- [Manual — The AI & Automation workspace](manual/ai-and-automation.md)
- [Automation and LLM Tooling](AUTOMATION.md)
- [Hosted project-backup decision](adr/0002-hosted-project-backup.md)

## Corrections log

- 2026-09-02 · Build-flag pointers still named old `scripts/agent-run-build-flags.ts:10` and line 12 · the current definitions are
  `scripts/agent-run-build-flags.ts:15` and `scripts/agent-run-build-flags.ts:16` (the companion
  expression continues on line 17) · See
  [How To Read Agent Run Availability And Authority](#how-to-read-agent-run-availability-and-authority).
- 2026-09-02 · The aggregate Agent Run entry mixed a stale 15-name/48-effect count with a Gemini
  model label applied to every source · the discovery manifest now carries 18 canonical protocol
  names and 53 scalar-safe effects; the keyless planner has no model, Gemini routes use
  `gemini-4-carbon`, and OpenAI browser runs use `gpt-6.2-sol` · See
  [Bounded Local Agent Run](#bounded-local-agent-run) and
  [`agent-run-capabilities.json`](../automation-agent-kit/manifest/agent-run-capabilities.json).
- 2026-09-02 · The unsupported list treated all per-channel pixel editing as absent · the shipped
  Channels panel permits active RGB-channel brush, eraser, and fill strokes; spot channels,
  duplication/merge, and alpha painting remain unsupported · See [Channels](#channels).
- 2026-09-02 · The PSD import boundary’s phrase “Export is still raster-only” could be read as a
  flattened-export claim · PSD styles export as editable effects, but only from raster layers · See
  [PSD Layer Effects Export](#psd-layer-effects-export) and
  [PSD Layer Effects Import](#psd-layer-effects-import).
- 2026-09-16 · Reviewed Procedure was described as a tab and Local Region Treatment as a handoff
  taken before provider planning, and the matrix never carried the Autopilot task grant · one Agent
  Run intake mints every run under a declared proof rule, and a run pauses in place for a region or
  a step list · See [How To Read Agent Run Availability And Authority](#how-to-read-agent-run-availability-and-authority),
  [Reviewed Procedure](#reviewed-procedure), [Local Region Treatment](#local-region-treatment), and
  [ADR 0088](adr/0088-one-agent-surface.md).
- 2026-11-15 · Updated Ask, image engine, photo-first hub, Graphite chrome, `photos:judge`, and `scripts/check-chunk-evaluation.ts` coverage to reflect ADRs 0106–0129.
