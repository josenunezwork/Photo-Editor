# Automation and LLM Tooling

GIMPshop Web's automation layer is built around closed, locally validated contracts. Recipes describe repeatable editor work; Ask prepares checked drafts, and AI Treatment has its own review and execution rules ([ADR 0101](adr/0101-ask-only-ai-surface.md)). This reference explains those boundaries for contributors and integrators. It does not establish deployment status, provider availability, or a production-service guarantee; use [CAPABILITY_MATRIX.md](CAPABILITY_MATRIX.md), the relevant ADR, and current configuration for those decisions.

## Local project management

The generated agent capability manifest describes the closed project commands and their input/output
schemas. Use `list-project-documents` or `query-project-documents` to resolve explicit IDs, then pass
those IDs to rating, flag, pattern rename, export or `run-project-selection`. Query rating is a minimum
star threshold, matching the UI. Pages default to 50 and cap at 100; follow `nextOffset` until null.

Browser methods use one request object (`listProjectDocuments({projectId, thumbnails:true})`,
`renameDocuments({projectId, documentIds, pattern:"Pick {n}"})`). DOM events, function tools and the
visible Agent Command inbox use `{command, payload}` with the same closed request schema. Pattern
rename returns one `undoToken`; call `undo-rename-documents` with it to undo the complete transaction.
A changed title refuses Undo instead of overwriting later work.

The same-device CLI is `npm run automation:project -- --url http://127.0.0.1:38100 --profile LOCAL_DIR --command command.json --out NEW_DIR`.
It reuses device-local Library state in that profile. A pipeline with an existing Playwright page can
call `runProjectCliCommand(page, command, outputDirectory)` from `scripts/automation-project-adapter.ts` and
observe that same live UI. It never scrapes panel text for results. For photo import, the Node-only
payload `{projectId, paths:["/local/photo.jpg"], storage:"local-original"}` becomes browser image data
URLs. Omit `storage` for snapshots. Explicit local-original storage retains camera bytes in this
origin's private local filesystem, outside the decoded snapshot budget, using the existing linked-file
source type. It does not grant browser access to arbitrary paths. These original bytes are retained
independently of project removal, like external linked originals, and disappear on browser site-data
clear. A snapshot import that exceeds the existing storage cap reports a skip rather than downscaling.

Use `save-document-version` only for the exact linked snapshot currently open in the editor. It captures
editable pixels with identity, revision, history and source fences and refuses the version limit rather
than evicting a prior version. `restore-version` keeps the outgoing head. Browser `export-documents`
returns requested download names and per-photo failures; the CLI waits for those downloads, refuses
existing output files, saves bytes and returns `filesWritten`. An export preset such as
`{format:"jpeg", longEdge:2000, quality:0.92}` is a long-edge ceiling, with no enlargement. A durable
selection-batch receipt is not proof of completion or that exported files were saved.

Use the [saved project look commands](manual/automation-recipes.md#use-a-saved-project-look-from-the-command-line)
to inspect saved settings and photo results, read cached photo facts and queue detached results on
the device. The preparation command returns a Jobs receipt. Only the screen offers Keep.

## Coding-agent CLI batch work

Start with `automation-agent-kit/AGENT_RULES.md`, a generated agent-neutral rules
file kept below 16 KB. Its pointer is near the top of `AGENTS.md` so it survives
Antigravity's observed 24,000-byte instruction cut. For implementation work,
read the full repository contract in chunks as well.

Run `npm run automation:agent-preflight` from the checkout. It prints installed
Codex/Antigravity versions, Node against the package engine minimum (the local
pipelines require Node 20+), and the pointer byte-cut check, each with a remedy.
It exits nonzero only when neither CLI reports a usable version; authentication,
model access, quota and pipeline input admission still require the actual run.

Use the generated `prompts/headless-codex.md` or
`prompts/headless-antigravity.md` under `automation-agent-kit/`. Both use the same
`prompts/headless-task.md` and a POSIX process-group supervisor with an explicit
time limit. The task runs the shipped local `graphics:pack` pipeline, saves a
SHA-bound manifest, fits full frames to 800 × 800 px on white, then verifies the
pack. Choose fresh output children beneath an existing private output parent;
`graphics:pack` refuses an existing destination, even when empty. Compare saved
PNG bytes separately from time/path-bearing reports. These synthetic inputs prove
CLI operation and repeatability, not photograph quality.

The [measured CLI proof](agents/agent-cli-batch-proof.md) records exact commands,
wall times, image hashes, metadata differences and verification limits.

The generator checks this checkout's `package.json`: it advertises the
`catalogue:prepare` entry only when installed. Otherwise the short rules direct
agents to the existing pipelines listed in [scripts/README.md](../scripts/README.md).
The browser command surface remains closed and manifest-owned; a local pipeline
job does not grant extra editor or provider authority. Local image processing
uploads nothing, and the coding CLI session does not authorize an image-service
call. Paid/provider work still requires the person's explicit choice and limit.

Antigravity recipes use the verified 1.5.9 invocation without `--mode auto`;
`--sandbox` is not a read-only guarantee. A tracked background task keeps its
headless session open, so stop every process started. Quota exhaustion is a
nonzero `AGY_ERROR` with `RESOURCE_EXHAUSTED` on stderr. Capture exit status,
stdout, stderr and wall time; a failed run is not output parity evidence.

## Saved local methods

For a coding agent applying a `.look.json` to a folder, start with the
[saved-look CLI guide](manual/saved-look-cli.md). It covers dry-run planning,
machine output and resume. Use `method create` to author a portable look,
`method package` to collect verified PNGs under SKU names, and `method review-project`
to open editable results and holds together in a Local project.

`npm --silent run method -- run --method FILE --in DIR --out NEW_DIR --json` runs a
`general-image-method-v6` recipe using installed local helpers. Invocation admission checks
method, helper and check identities and bounded parameters before decoding or creating the
destination. PNG, JPEG and WebP files use the existing catalogue sRGB intake, including files in
nested folders. Unsupported formats and profiles receive `needs-check` rows. Inputs are read-only,
and the output directory must be disjoint from the input tree. Outputs use exclusive creation
and are hashed again from disk. Independent per-file failures continue.

`receipt.json` records the method digest, resolved parameters, original-byte hashes, source
preservation checks, local execution and verified output hashes. `rows.ndjson` records durable
progress for `--resume`. Exit 0 means all rows were written, 2 means one or more rows need a check,
and 1 means invalid invocation or fatal delivery failure.

`--allow-smaller` lets an enlargement-only hold try one smaller frame at the same aspect ratio.
The output must pass the look's checks at the smaller size. Use the same setting on resume.
`exceptions.json` groups holds by reason and lists suggested actions. `needs-check.html` shows
each held photo. Escalation proposes requests for possible or confirmed on-product text overlays.
Adding `--yes` writes the plan to a local queue file.

The closed `run-local-method` command / `window.gimpshopAutomation.runLocalMethod(request)` accepts
`{ methodJson, parameters?, source: { width, height, rgbaBase64, identity, revision, decoder,
orientation, profile: "srgb" } }`. Source pixels are caller-normalized, upright, straight-alpha sRGB
RGBA8, capped at 64 million pixels. Identity, revision and decoder are caller-supplied witnesses,
not host-issued source or publication proof. The shared runner derives the pixel digest itself.
It returns a needs-check receipt or detached PNG and native-project base64 bytes with SHA-256 hashes.
No document, History, project head, download or provider changes. Browser callers own input decoding;
byte-level parity requires the same normalized pixels, method and parameters. Filesystem persistence
is verified only by the CLI's disk readback, not by the browser's returned bytes.

The native `.gimpshop` opens with the exact rendered result on its visible Result layer and retains
a hidden Original layer with full-resolution decoded pixels, mask, layout transform and effect nodes.
Hide Result and show Original to edit that source. This is not a completely decomposed rendition of
the local background/shadow/edge operations; those remain baked into Result. The archive also carries
`method.json` and `method-receipt.json`. Ordinary project resaving need not preserve these ancillary
archive entries; retain the original output archive and filesystem receipt as execution evidence.
Machine checks establish the declared measurements, not human product/label fidelity or approval.

## Designer Loops

For shell-driven scraped listings and local asset folders, use
[catalogue preparation](manual/catalogue.md): `npm run catalogue:prepare` conducts the shipped
local marketplace, graphics and mark stages, retaining listing identity and an exception ledger.
Its outputs are unapproved candidates; it makes zero provider requests and changes no editor document.

The built-in recipes target the repetitive work graphic designers run all day:

- Social Pack Starter: campaign grade, headline layer, sticker styling, square and retina exports.
- Product Cleanup White BG: catalog correction, white-matte export, transparent-source export.
- Thumbnail Cover System: high-contrast grade, editable title layer, pop styling, JPEG export.
- Brand Watermark Export: placeholder brand mark, shadow styling, client proof export.
- Proof Sheet Handoff: soft proof look, viewport fit, web proof export, handoff reminder.

Each recipe is visible in the Automation panel. Running a recipe applies the editable steps to the active document, then uses the browser export path for export steps.

Designer Loop Packs sit one level above recipes. They package common task briefs with a canvas preset, generated editable recipe, variables or variant jobs, and the exact visible Agent Command JSON. Use them when a designer or LLM needs a fast starting point for social launch variants, thumbnail A/B tests, brand watermark proofs, or client proof handoffs. Agents can list them, fetch their command JSON, or run them directly by id.

Creative Briefs sit above task packs. They let a human or LLM describe a client/campaign queue with fields such as client, brand, campaign, headlines, accent, proof label, and deliverables, then plan that brief into the existing job-sheet format. This is the easiest path for real designer loops: write the brief once, emit the queue, validate it, then run the generated handoff bundles.

Custom recipes are also first-class. Paste LLM-generated recipe JSON into Automation > Import Recipe, validate it, and save it locally. Saved custom recipes appear beside the built-ins, can be deleted, and can run through the same single-document and batch paths.

Every successful single run, batch run, or variant queue creates a Run Report in the Automation panel. The report records the recipe id, source count, executed steps, exported filenames, operator notes, and resolved parameters, then exposes copy/download actions for client handoff or LLM follow-up. Runs triggered by `window.gimpshopAutomation` also publish the same report into the panel.

The live editor command registry extends that compact recipe surface to menus, tools, tool options, look presets, layer-style presets, and text-style presets. An agent should call `listEditorCommands({ query?, group?, includeDisabled?, limit? })`, inspect one semantic id with `previewEditorCommand({ id })`, and then call `runEditorCommand({ id, confirmed?, allowUi? })`. Those semantic ids also back command-palette recents and favorites, so inserting a new menu item cannot silently retarget a saved command. Destructive and external commands require explicit confirmation; commands that open a dialog require `allowUi` and still leave the human in control of the dialog. Execution awaits promise-returning editor work and rejects explicit no-op receipts, so a following export cannot race ahead of a deferred photo action. Results distinguish witnessed `completed`, observed synchronous workspace `invoked`, `opened-ui`, and `unverified`; generic receipts and before/after status participate in OpenAI mutation proof, while read-only tool loops remain unverified instead of receiving a false success badge. The view-only `editor.view.toggle-before-after-compare` command can show the on-canvas Before-effects split without confirmation and reports its state under `effectComparison`; it never counts as document mutation proof. Save, export, compositor snapshots, and status document facts remain canonical After while that inspection view is open.

Recipes can also declare parameters and use `{{parameterId}}` placeholders in string fields such as text content, text layer names, colors, export suffixes, and operator notes. The Automation panel shows a Job Parameters JSON editor for templated recipes, and the runtime records the resolved values in the Run Report. For social, thumbnail, product, and client-proof loops, the Variant Queue editor can run the same templated recipe across multiple parameter sets and produce one multi-variant report.

### Structured Command Parameters

`runEditorCommand` used to be able to open a dialog and never finish one. A command marked `requiresInput` needed `allowUi`, its `run` was invoked with no arguments, and the result was always `opened-ui` — a guaranteed no-progress call for any caller without a human at the keyboard.

A small, closed set of commands now declares a **parameters schema**. `previewEditorCommand({ id })` reports it under `parameters`, and `runEditorCommand({ id, parameters })` completes the command headlessly. Only four scalar kinds are admitted: a `number` with an explicit `min`/`max`, an `enum` over a frozen option list, a `boolean`, and a `color` in canonical lowercase `#rrggbb`. There are no arrays, no free text, no seeds, no paths, and no identifiers.

Four rules bind the channel:

- **Every declared parameter is required.** A missing one is refused rather than defaulted, because supplying a default at an automation boundary substitutes a value the caller never chose.
- **Out-of-range is refused, never clamped.** Clamping is the dialog's job; at this boundary it is a silent lie about what ran.
- **Parameters answer *what*, never *may I*.** They satisfy the input gate only. A `destructive` or `external` command still requires `confirmed`, exactly as before.
- **Undeclared commands are unchanged.** No schema means `run()` is still called with zero arguments, `requiresInput` still forces `allowUi`, and the outcome is still `opened-ui`.

Every refusal carries a code from a closed union alongside the human-readable message. The prepare-time codes are `command-not-found`, `command-disabled`, `input-required`, `confirmation-required`, `params-not-declared`, `params-not-an-object`, `params-unknown-key`, `params-missing`, `params-invalid`, and `params-out-of-bounds`. A run that clears the whole ladder can still be refused by editor state the parameters could not describe, and those refusals are coded too: `run-document-missing` (nothing is open), `run-canvas-unavailable` (the renderer could not be read — hidden pane, lost context, nothing composited yet), `run-empty-result` (the command ran and changed nothing), `run-no-op` (a no-op with no more specific cause), and `run-result-unverified` (the handler returned without matching document completion evidence). A run-time refusal arrives as an `EditorCommandRefusalError`, whose message ends with its code in parentheses, so a caller never has to tell a refusal from an internal crash by reading English.

`editor.select.color-range` is the first participant. It accepts `antialias` (boolean), `color` (`#rrggbb`), `criterion` (composite, red, green, blue, alpha, hue, saturation, value), `feather` (0…256), `mode` (replace, add, subtract, intersect), and `threshold` (0…255), and commits through the same selection math and the same history entry as the dialog:

    { "command": "run-editor-command", "payload": { "id": "editor.select.color-range",
      "parameters": { "antialias": true, "color": "#3a7fd5", "criterion": "composite",
                      "feather": 0, "mode": "replace", "threshold": 32 } } }

A parameter-completed run reports `completed` only after its document receipt matches the observed before/after revisions. A missing receipt, unchanged document, or mismatched revision pair refuses with `run-result-unverified`; this never becomes `invoked`. Color Range applies empty matches too: Replace and Intersect can clear an existing selection. Its selection and Undo use the same path as the dialog.

All 21 parameterized whole-layer photo filters use that same headless contract. Their scalar schemas derive from `wholeLayerFilterParams.ts`; validated values reach the existing canvas transaction and background filter worker, and the returned promise settles after checked publication. They still use their existing raster operations and native Undo. The generated manifest's `editorCommands.parameterized`, `outcomes`, `refusals`, and `parameterizedCompletion` fields expose reachability and evidence requirements to shell callers; the live catalog remains the source for current availability.

Editor-command outcomes form a closed vocabulary: `completed` means a witnessed document change (or observed completion of asynchronous workspace work), `invoked` means an observed synchronous workspace-state change, `opened-ui` means a declared human-input command was dispatched to its controls, and `unverified` means the handler returned without observable completion evidence. Neither `opened-ui` nor `unverified` proves a document mutation or successful external side effect. Do not automatically retry an uncertain external action. Promise settlement alone never proves completion. Historical `invoked` results may predate this evidence check and must not be treated as verified edits.

## Bounded Local Catalogue Tone

`catalogue:tone` prepares local candidates from an explicit colour policy. It
makes no provider requests and needs no running interactive app. It starts a
private loopback module server and headless Chromium, then applies the editor's
native WebGL effects at the source dimensions. Chromium with float-capable WebGL2 must already
be installed; there is no automatic download or CPU approximation of the shaders.

```sh
npm run catalogue:tone -- --input /shop/photos --policy /shop/tone.json \
  --out /shop/tone-candidates --assume-srgb
```

The input is a flat folder of PNG/JPEG images. The output must be a fresh folder
separate from the input. Originals remain unchanged. `--assume-srgb` is the
caller's explicit colour-space assumption; this route is not an ICC conversion
pipeline. A corrupt or unsupported image produces an error row while other images
continue. Inspect the summary and per-image reports; a successful render is a
candidate, never an approval for customer publication.

Every policy choice is required. Caps are absolute milli-EV for exposure and
permille for the other effects. The conservative planner additionally limits
white balance to 300 permille temperature and 150 permille tint, even if the
policy allows more. For example:

```json
{
  "allowed": {
    "exposure": true, "contrast": true, "whiteBalance": true,
    "shadowsHighlights": true, "vibrance": false
  },
  "caps": {
    "exposure": 500, "contrast": 100, "whiteBalance": 150,
    "shadowsHighlights": 250, "vibrance": 0
  },
  "target": { "exposure": 0.2, "whiteBalance": "neutral" },
  "holdIfUncertain": true
}
```

`target.exposure` is linear-light luminance. `target.whiteBalance` can be
`"keep-cast"` to preserve a deliberate colour cast. An optional `whitePoint` is
an sRGB triple in (0, 1], interpreted by channel ratios. An optional `backdrop`
names a known normalized rectangle and target sRGB triple, for example
`{"region":{"x":0,"y":0,"width":0.1,"height":0.1},"target":[1,1,1]}`.
Only declare a backdrop region that actually represents the background. It does
not replace, mask, or recognize the background. Highlight bounds and caps may
prevent reaching its target exactly.

`--cohere` first measures the set and proposes one shared policy from median
exposure and white-point estimates. It flags mixed lighting and holds outliers
instead of forcing them to match. The shared proposal and per-image corrections
are available as the pure `proposeCatalogueTone` function too. A consistent cast
can remain in the shared target; choose the explicit neutral policy without
`--cohere` when neutralizing that cast is the intended result.

Each eligible image retains a native-size PNG candidate, an editable `.gimpshop`
project whose raster source is preserved beneath ordinary effect nodes, and a
report containing source/output hashes, statistics before and after, chosen
values, skipped reasons, holds and elapsed time. The set summary records totals,
shared targets when requested, and zero provider requests/spend. Image and native
project bytes are deterministic on the same renderer and environment; elapsed
time is observational metadata. GPU/driver changes are not qualified as
byte-identical. Estimates do not establish product-colour accuracy, badge removal,
semantic matching or release readiness.

The closed browser automation command uses the same statistics and planner:
`window.gimpshopAutomation.correctPhotoTone(policy)` (DOM command
`correct-photo-tone`). Calling it explicitly applies a whole-photo adjustment
layer as one History command; Undo removes that command. Invalid policies,
uncertain holds and balanced no-ops write no History. It refuses an active
selection rather than silently widening the correction. Ask retains its draft
and Keep interaction. See [ADR 0108](adr/0108-bounded-local-catalogue-tone.md).

## Recipe Contract

The TypeScript source of truth is `src/lib/automation/recipe/recipes.ts`.

Supported step types:

- apply-photo-action
- apply-look-preset
- apply-layer-style-preset
- apply-text-style-preset
- add-text-layer
- set-foreground-color
- set-background-color
- resize-canvas
- fit-to-window
- export
- operator-note

apply-photo-action is the main unattended image-editing step. It accepts one of the published action ids from the schema, including adaptive-equalize, dehaze, denoise, equalize, content-aware-fill, oil-paint, pixel-sort, quantize-colors, retinex, surface-blur, halftone, canny-edges, normal-map, pixel-art, and palette extraction. These dispatch through the existing editor actions rather than raw model-authored pixel code. OpenAI function callers can also use the direct `gimpshop.apply_photo_action` / `gimpshop_apply_photo_action` tool with `{ "action": "denoise" }`; the adapter wraps it in a tiny validated `run-recipe-json` command that uses this same step type.

The `export` step supports PNG, JPEG, WebP, AVIF (when the browser can encode it), TIFF, BMP and PDF.
Its optional delivery fields are `preset: "web" | "full-quality"`, `metadataPolicy: "keep" | "strip-location" | "strip-all"`,
and `resize: { "mode": "long-edge", "value": 2048 }`, `{ "mode": "percent", "value": 50 }`, or
`{ "mode": "pixels", "width": 1600, "height": 1200 }`. Explicit quality and sizing override preset defaults;
`resize` takes precedence over the legacy `scale`. The web preset limits the long edge to 2048 pixels without
upscaling, uses quality 82% and strips authoring metadata. Full quality uses native size and quality 100%.
These options encode a new local copy and never resize the editable document. Source location and camera
metadata are never copied. This extends recipe exports; it does not extend Ask's separately reviewed export grants.

operator-note is intentional. Browser file pickers, logo replacement, masking judgement, and client approval steps need a human gesture or visual decision, so recipes can preserve those instructions without pretending they are fully unattended.

Optional recipe parameters:

    {
      "parameters": [
        { "id": "headline", "label": "Headline", "required": true, "defaultValue": "Launching Friday" },
        { "id": "accent", "label": "Accent color", "required": true, "defaultValue": "#3b82f6" },
        { "id": "suffix", "label": "Export suffix", "defaultValue": "launch-square" }
      ]
    }

At run time, the resolved recipe is validated again. A templated color must resolve to a real six-digit hex color, and missing required values stop the run before the document is edited.

Variant queue entries can be compact variable objects or named jobs:

    [
      { "headline": "Launch A", "accent": "#3b82f6", "suffix": "launch-a" },
      { "name": "Launch B", "variables": { "headline": "Launch B", "accent": "#ef4444", "suffix": "launch-b" } }
    ]

### Recording Hand Edits From History

In the History panel, choose **Save These Steps as a Recipe…** and select an exact contiguous range. Hand-created adjustment layers, effects added or tuned on one layer, and single-layer visibility, opacity, or blend-mode changes retain exact local recipe steps. Consecutive parameter or effect-opacity changes to the same node collapse to one step with the final full node values; History labels are never parsed and intermediate values are not emitted.

The recorder remains all-or-nothing. Paint, brush, crop, transform, selection, mask, multi-layer property changes, local 3D LUT assets, and every other command without an exact portable step stay visible as named blockers, and any blocker prevents saving the range. Minted values are frozen literals with no parameter slots. A layer-scoped step replays on the active layer of each batch target, while a document-scoped adjustment adds a new adjustment layer. Saving writes only to the existing device-local custom recipe library; project review, the test-photo canary, and the explicit queue action remain required. This recipe does not create a Procedure or arm milestone mode.

## Workspace Experience And Automation

Essentials and Pro are presentation modes over the same automation runtime. `getStatus()` and automation run
status include `experienceMode` so an operator can describe the visible workspace, but the value is not a
permission, trust, or capability signal. Recipes, function tools, semantic editor-command ids, validation,
history, and mutation proofs behave the same in both modes.

Essentials hides the large Automation dock panel and the top-bar handoff button while keeping
`AutomationBridge`, the universal editor-command registry, DOM events, visible menu commands, command-palette
commands, and `window.gimpshopAutomation` mounted. Operators can switch the visible surface through the top-bar
mode control, Edit > Preferences, or the deterministic View commands **Use Essentials Workspace** and **Use Pro
Workspace**. Automation must never treat Pro as additional authority; destructive, external, clipboard, and
human-present safeguards still come from each command's safety metadata.

## Project Batches And Durable Jobs

**AI & Automation** is the preferred project launcher for a saved Library project. In a development build, **Start
Batch Treatment** is the primary AI Treatment entry. It takes a one-time local view of the current Library project's
members, not a watched folder or a background source. Its first screen otherwise offers separate lanes—**AI
Treatment**, **Full Project Request** (planning only), **Mark Regions Locally**, and a reusable recipe—and says that
nothing is edited or queued there. The reusable-recipe lane reviews sources, selected recipe,
resolved variables, and planned steps before queueing an immutable local job; it does not materialize the sources
during review. The receipt identifies a durable request only. It is not an assertion that the editor has already
changed a document or that a browser download completed.

The local Batch Treatment matcher is downloaded only after **Start Batch Treatment** is chosen and is then available
offline from the browser's runtime cache. If a device is offline before that first successful load, the matcher stays
closed and offers **Try Batch Treatment Again** or **Back to AI Treatment**. No match set is frozen, provider is
contacted, or document or job is changed while that module is unavailable; the other AI Treatment lanes remain usable.

The parent-owned **Jobs** surface is the record of execution. It stores the reviewed recipe snapshot, lifecycle,
attempts, step status, source-permission/skipped outcomes, exported-file metadata, and a bounded report summary. It
does **not** store source or output bytes, raw provider responses, or credentials. A successful report includes
processed, skipped, and exported counts; export bytes are downloaded during execution and intentionally not retained.

Project batches are serialized at two levels: browser execution is unavailable without Web Locks, and the IndexedDB
ledger claims leases with fencing epochs so a stale tab cannot advance a job. Do not simulate this in browsers without
Web Locks. A V3 batch paused at a completed target boundary can resume only its remaining pending targets. The durable
**Resume** transition is written only from within a successfully acquired Web Lock; a Web-Locks-shaped API alone is
not enough. If this tab's runner cannot obtain that lock, **Resume** is disabled with a tab-scoped explanation; that
does not describe or rule out another tab's runner. After a
failure, cancellation, lease loss, or interruption, a dispatched/external step can be **uncertain**. The coordinator
will not replay that job automatically; inspect the project and submit a new batch after review. If every target
already reached the durable `run-batch` success checkpoint and only report recording was interrupted, recovery builds
that report from the persisted bounded ledger without reopening a project/source/canary or replaying a target.
Persisted running leases that prove the wall clock moved materially backward are re-anchored to a conservative grace
window before normal stale-owner recovery; the owner and fencing epoch remain unchanged.

All public project-batch ingress points produce the same durable job contract: the workspace, `runProjectBatch()` on
`window.gimpshopAutomation`, the DOM event bridge, the visible Agent Command inbox (`run-project-batch`), and the
`gimpshop.run_project_batch` tool. Each needs an existing local Library project plus a validated recipe. Treat an
idempotency key as a retry key for the exact same request, never as a way to mutate a queued plan.

### Gemini Rule Helper And Local Batch Treatment Scope

**Batch Treatment** starts by defining a local Batch Treatment Scope, then proceeds through Plan, Test Photo, and Run. The
matcher may inspect a current Library project with more than 1,000 members because project size is not an execution
budget. Its final match set, frozen Batch Treatment Scope, and queued durable run remain capped at 1,000 exact targets. If
local rules match more than that, narrow them or set a maximum of 1,000 or fewer before continuing. The scope and its
previewable Test Photo freeze together. While frozen, the ordinary target controls cannot silently alter the reviewed
selection; **Edit Scope** reopens local matching and requires a new freeze before planning can continue.
The scope review mounts 25 selected photos per page. After freeze, AI Treatment mounts at most 50 **Photos to Process**
controls and 50 **Test Photo** controls per page, uses indexed document lookup, announces the visible range, and keeps the
current Test Photo summarized. Typing only the treatment goal does not rebuild either full target list.

The ordinary **Batch Treatment Scope** controls remain the local, app-owned matcher: they make zero provider requests. In a development build, the optional **Gemini Rule Helper** can interpret one short matching sentence. The operator reviews the exact normalized sentence, explicitly consents, then chooses **Interpret Local Rule**. That single interpretation attempt makes at most two bounded provider requests, and only when one correction is needed. The request contains only the sentence and explicit remote-content consent—no project identity, member list, document title, thumbnail, image/pixel data, source handle, path, or treatment goal is automatically attached.

The helper accepts only a strict closed provider result, which is compiled again into a local metadata-rule AST. It renders the complete local review—match mode, every predicate, ordering, and maximum—and nothing changes until the operator chooses **Replace Local Match Rules**. Replacement resolves locally against the current project, may clear an invalid Test Photo choice, and focuses the resulting match review. Visual or subject-matter criteria stop for human review; unsupported, malformed, canceled, or failed outcomes create no rule. The helper cannot select targets, start a treatment, create a canary, queue **Jobs**, or apply edits. **Current Local Rules** remains the source-of-truth summary for manual and replaced rules; **Reset All Local Rules** restores the default local matcher.

Mounted browser coverage uses a mocked same-origin companion response and verifies the consented exact-sentence envelope, strict local review, explicit replacement, local resolution, and busy/cancel behavior. Separately, the fixed text-only `metadata-landscape` live canary was accepted in one provider dispatch with one `criteria-expected` result. Two earlier live attempts failed closed as `invalid-dto`. The accepted canary had no image, project, or document content and establishes only that exact metadata-criteria interpretation route. Do not generalize it into provider quality, availability, cost, deployment, or general model behavior.

Library thumbnails are shared local metadata and may be imported or damaged. Before any UI treats one as an image source or Test Photo preview, `isBoundedLocalLibraryThumbnail` requires a within-budget local PNG, JPEG, or WebP data URL. Arbitrary URL schemes are rejected rather than assigned to an `<img>`, so they cannot trigger a browser fetch.

`ProjectMissionScopeV1` is a frozen, local-only provenance record for a reviewed Batch Treatment Scope selection. It carries the closed local criteria AST, a correlation-only criteria fingerprint, exact current-project-order document-reference IDs/count, and one selected previewable representative. The natural-language sentence/goal, project identity, provider material, and preview bytes are absent. It is retained as an optional field of the durable local **Jobs** plan only when all of the following remain true: the plan came from an untouched local-companion AI Treatment review, its exact selected IDs and project order still match, and its representative is the sole approved canary. Attachments, the reviewed plan, source witnesses, and canary evidence remain the execution authority; the scope cannot approve, permit, resolve, or execute a target.

The same local scope is validated at the review-to-canary boundary, before foreground source permission, after the strict project reload, inside the exclusive canary session, and again while the reviewed batch is constructed. That protects exact IDs and the representative/canary correlation across the permission, reload, and session seams. If an operator changes rollout targets, adds a project teaching image, chooses another representative, imports a plan, or starts from a Project Intent handoff, the scope is omitted rather than carried forward. Once a job is stored, plan decoding and batch execution use the frozen attachments and reviewed plan; they do not re-run the Batch Treatment Scope criteria to choose work. When **Jobs** opens, it reads one fresh local Library snapshot from IndexedDB and performs one display-only revalidation against that snapshot; it never changes execution authority.

This field is persisted only in the local `gimpshop-automation-jobs` IndexedDB durable plan; it travels only through the local Batch Treatment Scope and AI-approval handoffs, never as a provider or network transport field. It is not sent to the local companion, Gemini or another provider, an upload/hosted path, logs, the clipboard, CSV, a Planning Receipt, or a terminal report. A title predicate literal may exist only inside that local IndexedDB plan; the Jobs summary redacts it. A scope-bearing Job first shows **Batch Treatment Scope · Checking…** while that opening-time snapshot loads. It then shows the redacted summary as current as of that opening, while retaining its correlation markers locally and hiding them from the interface. For a scope-bearing Job, this hides the criteria fingerprint, Dedupe Key, Plan Fingerprint, unverified planner fingerprint, and any legacy short plan suffix in the visible job name; those values remain internal for idempotency and integrity. Newly queued scope-bearing jobs store a marker-free human recipe name. It shows no document IDs, names, paths, title literal, or scope-derived marker. Legacy and non-scope Jobs retain their existing Technical Details display. A snapshot read failure, missing project, version drift, or criteria drift shows generic **Batch Treatment Scope · Unavailable** instead. The job plan `schemaVersion` remains 1 and the `gimpshop-automation-jobs` IndexedDB version remains 3. Scope-bearing plans still fit the existing 256 KiB (262,144-byte) durable-plan limit; narrow the reviewed target set before queueing if they do not.

Once Batch Treatment is queued, its confirmation screen embeds **Current Batch Treatment** as a read-only view of the
durable Jobs record. It can show current status and target counts, but it cannot change execution. **Jobs** remains the
only surface for pause, resume, cancel, recovery, and the final report. The immutable submission receipt is a past-tense
acknowledgement and directs the operator to the separate current status below, so it cannot contradict a job that changes
while the screen remains open. **Current Batch Treatment** distinguishes failed, interrupted, cancelled, paused, running,
queued, and succeeded records. A local Jobs-load failure is shown as unavailable rather than as proof that the durable job
is missing.

For a production rollout, ship a reader that understands the optional scope field before enabling any writer that stores it. This local documentation and implementation work does not deploy or enable that writer in production.

## LLM Use

LLMs should generate JSON that matches AUTOMATION_RECIPE_SCHEMA and call the equivalent of gimpshop.validate_recipe before asking a browser session to run it.

The editor exposes the same artifacts in several places:

- Browser automation API: `window.gimpshopAutomation` exposes recipe, task-pack, creative-brief, manifest, status, editor-command, document/image bootstrap, custom-recipe, single-run, variant-run, and project-batch methods. Its OpenAI methods are intentionally limited to `runOpenAiMockEdit`, `runOpenAiMockSmoke`, and `runOpenAiMockSourceImageSmoke`. They use a deterministic local responder and never accept provider credentials or make provider requests. The document bootstrap method accepts width, height, optional name, and optional dpi; the image bootstrap method accepts a PNG/JPEG/WebP data URL plus optional name/mode and opens it through the normal image decoder; create-and-run methods combine a document payload with validated recipe JSON; and project batches reference a project already present in the browser Library.
- `runAiTreatmentArtifact(artifactJson)` is a low-level deterministic **AI Treatment Plan Replay**. It re-parses the serialized artifact, verifies its fingerprint and closed recipe grammar, and replays any audited look snapshot carried by that artifact. It is available through the window API, DOM event, and visible inbox as `run-ai-treatment-artifact`, but deliberately has no LLM function-tool definition. In addition to the standard Run Report sections (recipe, document, steps, exports, resolved parameters, and operator notes), its visible, copied, and downloaded reports carry only the source artifact's non-cryptographic correlation fingerprint plus fingerprint/closed-grammar replay provenance and this no-authority boundary; project, target, provider, model, and goal fields from the source artifact are omitted. This replay does **not** prove canary review, approval, project revision, or target identity; the external runner's approval preflight is the only command-line path that makes approval claims after validating its evidence and ordered target witnesses.
- Automation panel: copy/download the selected .gimpshop-recipe.json, import generated recipe JSON, plan creative briefs into job sheets, run saved custom recipes, paste bridge-compatible JSON into Agent Command, copy/download run reports, and check Agent Bridge readiness with Run Self-Test.
- Designer Loop Packs: load or copy ready Agent Command JSON for common designer loops without hand-authoring a command payload.
- Agent Capability Map: the generated manifest and agent kit include agentCapabilities / manifest/agent-capabilities.json, a compact table of every browser command, supported transports, input shape, side effect, document requirement, Run Report expectation, and validation command.
- Edit menu / command palette: Copy Automation Recipe Pack, Copy LLM Automation Prompt, Download Automation Recipe Pack.
- Agent playbook: the Automation panel can copy or download a Markdown playbook for browser agents, and the generated manifest includes the same content at `agentPlaybook.content`.
- Local scripts: `npm run automation:manifest` writes `docs/generated/gimpshop-automation-tools.json`; `npm run automation:agent-kit` writes the portable manifest, playbook, schemas, examples, browser mock snippets, and API-safe function-tool definitions; and `npm run automation:tool-call` converts an LLM function call into visible Agent Command JSON. `npm run automation:brief`, `npm run automation:task-pack`, `npm run automation:job-sheet`, and `npm run automation:validate` prepare or check local automation handoffs. `npm run automation:ai-edit` defaults to deterministic mock behavior and uses Gemini first in its explicit live Node mode. `npm run automation:openai-edit` remains a compatibility alias; `npm run automation:gemini-edit` selects Gemini explicitly.

## AI Treatment And Provider Boundary

**AI & Automation** starts with a stable four-lane choice and an explicit **Continue** action. **Describe the Outcome** is the default AI Treatment and needs no Before/After pair; **Match a Before & After** remains optional for transferring compatible whole-image color/tone treatment, never a subject or composition. The compose screen separates **Photos to Process** from the one **Test Photo** used for planning preview and a later disposable local test, and keeps the selected **Planning Quality** collapsed until you need to change it. A typed **Next Step** button only focuses its named field or recovery card; it does not prepare, send, approve, test, or queue work. If no selected photo has a saved local preview, **Return to Project** is the focusable recovery action. Missing or malformed route status directs to **Recheck Connection** rather than inferring an available quality. Static builds provide **Run an Imported Treatment Plan** only: importing a plan neither binds it to earlier examples nor retains those examples.

The opening status states the selected-photo count. Exact-source local read access may prompt when you explicitly run the disposable local test/canary or an approved batch; the browser may not prompt again when access is already granted. That permission stays local. Google receives only exact low-resolution previews that you separately display, review, and consent to, plus the displayed goal, bounded planning instructions/tool schema, and selected route. Full originals, other project images, local paths, and project identities do not go to Google. Subject/composition replacement and selections are outside the whole-image route; **Use a Recipe Instead** remains the deterministic workflow.

For **Match a Before & After**, provide both distinct teaching roles. Each role may be an uploaded PNG/JPEG/WebP example or a previewable thumbnail from the current project; choosing a project image replaces only that role’s uploaded example. The same project image cannot be both **Original** and **Desired Result**. Project teaching images are examples, not work: they are automatically removed from rollout targets, **Planning Preview + Canary**, the provider’s selected-project IDs, approval, and the durable **Jobs** request. Uploaded examples carry no project reference, so they leave the selected rollout unchanged. The composer shows `N project teaching images · M rollout targets`; when both distinct roles come from the project, the normal selected rollout is reduced by two. If no rollout target remains, planning and canary generation are blocked—choose different teaching images or add a runnable project image.

The product boundary is **unbounded intent, bounded execution grammar**. A person can describe an ambitious visual outcome in natural language or through examples; the planner may only return a small, strict, portable recipe that GIMPshop Web can validate, preview on one disposable target, and explicitly approve. A plan is a proposal, never an editor mutation or a batch authorization. Before an example reaches `FileReader` or a browser pixel decoder, GIMPshop Web validates its PNG/JPEG/WebP magic and encoded dimensions from a bounded header read; malformed files, images over 16,384 px on either edge, and images over 64 million pixels are rejected locally.

In **Describe the Outcome**, **Cleanup Request Starters** shows the exact editable local sentence before each action: **Result**: “Apply the supported Dehaze and Denoise actions for a cleaner whole-image result.”; **Constraints**: “Use only supported whole-image photo actions; do not add a look, resize, or text layer.”; and **Order**: “First apply Dehaze, then Denoise, then export the PNG copy.” Choose **Add This Result**, **Add These Constraints**, or **Add This Order** only after reviewing that sentence. Clicking one changes only the draft: it never sends, prepares a preview, runs, edits, or queues work. An added fragment follows the normal material-goal invalidation and revokes one-attempt consent, but preserves already-prepared exact preview bytes. Exact fragments are deduplicated; if the full fragment would exceed the request limit, the app refuses it without truncation. Review the exact preview again and grant fresh consent before planning.

Choose one eligible rollout target as **Planning Preview + Canary**. It is independent of batch inclusion, and it alone drives provider planning, the disposable canary, consent/review, and the reviewed source witness. Teaching images cannot appear in this picker. **Fast Plan** and **Detailed Plan** send only that chosen low-resolution target plus optional example pixels; they do not send the rest of the selected batch. The provider-bound example labels are generic (**Original example**, **Desired result example**, and **Planning target**). Local previews can still show a document title or filename, but that metadata does not leave the device.

Each outbound image is downscaled to no more than 1024 px on either edge (the current default is 768 px), then annotated with a model-only 6×6 `A1`–`F6` grid. To keep up to six images within the approximately 1 MB aggregate request budget, the companion adapts resolution and uses WebP or JPEG quality fallbacks; the returned planning image remains visibly gridded. Provider-facing grid metadata is compact—dimensions, `A1-F6`, and `transferableCoordinates: false`—not the local 36-cell coordinate array. A valid Fast Plan normally takes one provider round and can use at most **three total rounds**; Detailed Plan can use at most **six**. **Send to Gemini & Review Plan** makes one consented planning attempt and, after a valid response, stops at **Treatment Plan Ready**. It does not run a canary or mutate the editor or **Jobs**. **Run 1 Disposable Local Canary** is a separate provider-free local action; only after its fresh, plan-bound evidence is approved does GIMPshop Web make one local render/export per selected target. The grid is provider context, not a canvas overlay, selection, crop, or edit instruction.

### Local Region Treatment

Use **Mark Regions Locally** when a treatment must apply to an exact place in an image, such as removing a logo or covering sensitive text. From **Project Hub**, open the saved project, choose **AI & Automation**, then choose **Mark Regions Locally** from the first-screen lane choice. The same lane is available from **Choose a Regional Treatment** when planning reports that local coverage is outside the batch grammar. No **Original**, **Desired Result**, or Before/After examples are required.

The planning grid deliberately cannot authorize regions or coordinates: it is a downscaled, model-only derivative for one representative target, not the full decoded pixels or a reusable selection for every target. A coordinate that appears plausible in that derivative can be wrong after a different crop, orientation, layout, or source change. Treat its labels as planning context only; they never become an editor selection, crop, or batch instruction. A strict recognized regional request receives **Choose a Regional Treatment** and leads with **Mark Regions Locally**. A generic capability gap remains **Use a Compatible Treatment** and is not recast as a coordinate request; its whole-image alternatives remain bounded recipes or an explicitly chosen planning-quality retry where available.

When an AI Treatment request needs exact local coverage, **Choose a Regional Treatment** puts **Mark Regions Locally** first. That path is for exact regions on the local source. **Use a Whole-Image Recipe Instead** is the alternate whole-image route, not a substitute for a selected region.

When **Describe the Outcome** locally recognizes a narrowly supported local goal, it can show a fixed local advisory badge: **Content-Aware Fill**, **Opaque Cover**, **Regional Blur**, or no recommendation for mixed, ambiguous, or unsupported work. This strict local classifier may only recommend. It does not select a treatment, send or store the goal, echo or change it, consume consent, or alter a later provider payload. Unsupported or ambiguous wording fails closed with no suggestion; you may revise the goal or choose a treatment yourself.

For each selected target, choose **Load Source Locally**, then explicitly choose **Content-Aware Fill — reconstruct nearby texture**, **Opaque Cover — paint solid black**, or **Regional Blur — soften a marked area**. Nothing is preselected: this is an independent human decision, and neither the advisory nor a provider can make it. Draw up to eight rectangles on the exact local preview or enter their X, Y, Width, and Height values with the keyboard. The union of those regions may cover at most 50% of the Source. Coordinate text is not authoritative while you are typing: any edit revokes a stale reviewed result, and **Preview Local Result** stays blocked until every field is valid and committed with Enter or focus loss. **Preview Local Result** converts the reviewed rectangles into one canonical full-resolution alpha8 mask, checks the exact current source, and opens a disposable transient document. When browser automation is available, this complete local review owns the shared cross-tab execution lock; otherwise those automation mutation entrypoints already fail closed. A private transition capability blocks direct store or browser-command mutation from source capture through asynchronous decode, then transfers synchronously to strict document isolation before any reviewed treatment. Content-Aware Fill reconstructs nearby texture; Opaque Cover makes every selected output pixel exact black at full opacity. Regional Blur accepts a source of at most 12,582,912 pixels and applies a fixed sigma 8, normalized 53-tap separable Gaussian in linear premultiplied space with clamp edges. The chooser names that fixed limit before Preview; Content-Aware Fill and Opaque Cover use a larger shared mask limit, so an over-limit Source can try one of those or use a smaller copy. It is cosmetic only, **not** secure redaction: details may remain recognizable or recoverable, so use Opaque Cover for sensitive information. For Regional Blur, the lane decodes the exact pre-treatment and final full-resolution composite PNGs and compares every RGBA8 channel whose canonical mask alpha8 is zero. These captures are Blob-only and decoded sequentially, so the proof does not retain unused full-resolution Base64 copies. Only that verified final Blob can become the reviewed, hashed, approved, and downloaded PNG. A changed project revision, target, or source binding immediately withdraws approval, download, saved-confirmation, and draft-reuse actions. The original source, Library snapshot, project document, history, provider state, and **Jobs** remain unchanged. If the device cannot prepare the Source at its full resolution—for example, because the editor would have to use a GPU-downscaled document—the lane fails closed with no preview or approved copy. Use a device with sufficient graphics capability instead of approving a lower-resolution substitute.

Review **Source**, **Mask**, and **Result** together. Choose **Revise Regions** to discard the current result, **Skip Target** to move on without a copy, or **Approve Result** only when the displayed result is acceptable. Approval and the local execution receipt bind the target, exact source, mask, chosen operation, reviewed PNG digest, and the operation's exact +1 editor-revision witness. The reviewed PNG is revision-bound, so a changed source cannot silently substitute a later composite. Only then does **Download Approved Copy** request a browser download of that same reviewed PNG. A browser download request is not proof that the operating system persisted the file, so keep the review open until you confirm it saved.

After approval, **Download Review Receipt** is a separate browser download of JSON audit metadata; it does not include the PNG and does not confirm filesystem persistence. Content-Aware Fill produces the V1 receipt, Opaque Cover the V2 receipt, and Regional Blur the V3 structural receipt with fixed filename `regional-blur.spatial-treatment-receipt.json`. V3 records render precision, sRGB PNG encoding, and the exact verification basis `pre-post-full-resolution-composite-png-decoded-rgba8-v1`: decoded full-resolution composite PNG RGBA8 samples outside mask pixels were equal before and after treatment. This does not compare compressed PNG file bytes or claim that selected pixels changed. All receipts record the target/source binding, mask descriptor, operation/approval/execution fingerprints, revisions, digests, bounds, and times; they omit source pixels, result PNG bytes, mask bytes, local paths, prompts, provider output, credentials, and hidden reasoning. A failed local transaction does not become a reviewed result: Content-Aware Fill, Opaque Cover, and Regional Blur require a byte-exact original readback to confirm rollback after a partial mutation. After you confirm the requested PNG saved with **Confirmed Saved — Next Photo**, the next target announces that its treatment and regions reset. Once its exact local source is loaded, **Last Approved Region Draft** can show dashed prior rectangles. They are in-memory percentage-position drafts, not semantic localization. **Reuse as Drafts** copies only fresh editable geometry; it carries no mask, treatment, preview, approval, download, receipt, provider, or **Jobs** authority. Choose a treatment and complete a fresh target-specific preview and approval. The lane never transfers a mask, creates a durable **Jobs** record, or runs unattended batch work.

#### Optional Development-Only Gemini Region Suggestions

The manual lane above remains provider-free: it needs no Before/After examples and sends no source, region, mask, result, or goal to a provider. In a development build, an optional suggestion helper appears only when the local Gemini companion is ready **and** `GIMPSHOP_REGION_SUGGESTIONS=1`. If your normal Keychain-backed credential wrapper is configured, start that local server with:

    ~/.config/ai-keys/session-node ~/.config/ai-keys/session/cli.mjs run --profile photo-editor --aliases openai,gemini -- env GIMPSHOP_REGION_SUGGESTIONS=1 npm run automation:ai-companion

This command starts a loopback development server; it does not send an image by itself. The helper first visibly checks its local availability. If it is unavailable, continue by marking regions locally or choose **Check Again**. **Check Again** is user-triggered, sends only a local status request—no image, query, consent, treatment, region, execution, or **Jobs** action—and never retries automatically. It preserves the lane-owned query; when availability recovers focus returns to that query, while an unavailable result keeps focus on **Check Again**. Static and production builds do not include the companion or this helper.

When the opening goal is a strict recognized local treatment and is already-normalized, visible text of 1–512 characters, its text can prefill the editable **What should be located?** draft. This is treatment-neutral locator copy only: it does not select **Content-Aware Fill**, **Opaque Cover**, or **Regional Blur**, prepare a preview, mark a region, grant consent, request a provider, approve, execute, or create **Jobs**. Generic, unsafe, invalid, or unrecognized goals leave the draft blank. The query can remain while you move to **Next Photo**, but it is only an editable in-memory draft: the preview, request binding, consent, and suggestion artifact reset for the new source.

For one request, enter an exact removal query, choose **Prepare Suggestion Preview**, and inspect the exact displayed PNG before granting the separate consent. The only user content sent to Google is that fresh PNG, with each edge at most 512 px, and the exact query. Provider content does **not** include a Before/After pair, a full-resolution source, a local result, local file names or paths, project IDs, source hashes, or Library history. The browser never receives the API key; the local companion authenticates separately. Consent is per attempt and is consumed when the request begins. The short checkbox label is paired with the full adjacent disclosure of the exact content, provider/privacy boundary, and possible charges. One 45-second deadline covers the whole local companion request, including response reading. **Cancel Request** stops local waiting, and a timeout, cancellation, busy response, rate limit, provider unavailability, or unusable response never retries automatically or exposes raw provider output. A recognized HTTP failure after dispatch retains that same fixed recovery while conservatively remaining **sent or may have been sent**; only the exact busy/rate-limit no-dispatch wire can say the provider was not contacted. Each retry path needs a fresh preview and fresh consent. None can retract content that may already have been sent.

The helper can return no match, an ambiguous result, or at most four proposed rectangles. Proposals are drawn only over the exact PNG that was sent. **Proposal Review** exposes numbered overlays and one current proposal with exact normalized X, Y, Width, Height, and Area values. Area is the normalized rectangle Width × Height, displayed as a percentage; it is not a confidence score or a count of selected source pixels. Choose **Add as Draft**, **Dismiss**, or **Review Next** one at a time. Those review choices are memory-only and do not persist or retry the provider; only **Add as Draft** creates one ordinary editable local region. If you later delete that local draft, its proposal becomes reviewable and addable again. There is no bulk acceptance. A proposal cannot choose a treatment or color, create a mask, preview or execute a treatment, approve a result, transfer to another target, queue **Jobs**, or authorize batch work. You still choose the treatment, review and edit the regions, create the full-resolution local preview, approve the exact PNG, and request the download yourself.

After a successful suggestion artifact, use **Copy Request Receipt** or **Download Request Receipt** to make the fixed `gimpshop-region-suggestion-request-receipt.json` handoff. It is portable, unverified correlation evidence only. The normal UI required fresh consent and displayed the exact preview and query, but the receipt does not attest consent, companion origin, provider execution, or its requested model. Preview, query, provider-ID digests, and a timestamp can correlate and are not secrets. It omits raw query and image bytes, coordinates, labels, project/source IDs, paths, credentials, provider output, reasoning, treatment, approval, and **Jobs** authority. Copy is a browser clipboard request; download is a browser download request, so neither proves operating-system persistence. This feature has contract and local-test coverage only; it is not live-provider quality, availability, cost, or deployment proof.

If local read permission is denied, the source is unavailable or changes during review, no region is marked, the mask is too broad, full-resolution preparation fails, or the disposable preview cannot complete, the lane produces no approved copy. Re-load the current target, reduce or correct the marked regions, and review a new result; do not treat an earlier preview as approval for changed source bytes. **Skip Target** and **Close Local Cleanup** ask before discarding unapproved current regions and results; already requested downloads are unchanged. Closing ends this guided session rather than creating a resumable job, so reopen the lane and review again when you are ready.

If local read permission is denied, choose **Load Source Locally** again or **Skip this photo**. If the Source is unavailable, relink or re-add it, then retry loading or skip it; no stale preview can be approved. If an isolated automation cannot verify that it restored the editor safely, GIMPshop Web enters terminal quarantine and shows a non-dismissible, keyboard-contained **Automation Recovery Required** dialog designed to remain usable at narrow widths and high zoom. Editing remains blocked; it does not retry or recover the work automatically. **Reload GIMPshop Web…** opens a second confirmation: choose **Stay Blocked** to keep the blocked session open, or confirm reload knowing it may discard unsaved work in the current browser session and does not recover the automation.

Before consent, **Show What Gemini Sees** prepares those exact painted and encoded derivatives locally, displays each derivative with its role, dimensions, and MIME type, shows the exact outbound goal (including the example-mode fallback when its optional field is blank), and lists what will and will not be sent. Consent stays unavailable until the current derivatives are visible. Planning reuses those bounded in-memory bytes rather than re-encoding the images; a stateless correction round may resend the required image context. Changing an example, mode, or representative target invalidates both the preview and consent. The preview is never persisted, logged, or uploaded on its own. Consent is a one-attempt grant and is consumed when dispatch begins, including when planning succeeds. The workspace conservatively records that the bytes were sent or may have been sent; canceling or failing cannot revert that claim and every later provider attempt requires fresh consent. Changing only non-representative batch membership stays local and therefore does not wastefully re-encode or re-consent the unchanged provider payload.

The consent checkbox covers exactly the goal, displayed example pixels, chosen low-resolution Planning Preview pixels, bounded planning instructions/tool schema, and selected model route that leave the device. Provider charges may apply. Every other project image, original project files, project/document titles and local identifiers, Library history, local paths, and credentials stay local, and the API key is never exposed to browser code.

The checkbox label is intentionally concise. Its adjacent disclosure and accessible description carry the complete transfer, unpaid-quota, paid-service, charge, and sensitive-imagery warning; shortening the label does not narrow what consent covers.

### Closed Planning Admission, Recovery, And Local Evidence

Planning goals are admitted locally before a preview, consent, or companion request. Goals that contain a credential or access token, encoded/binary-looking payload, or unsafe invisible or bidirectional formatting are blocked with fixed local copy; the value is not echoed into a correction or provider retry. Image ingestion is also local-first: examples and planning images must pass the bounded PNG/JPEG/WebP magic-and-dimensions probe before a browser pixel decoder receives them. A rejected input is not evidence that a provider was contacted.

The local planning boundary is provider-neutral. Its closed outcomes distinguish the exceptional case where a validated local wire result proves **provider not contacted** from the conservative **sent or may have been sent** receipt used for every other cancellation, timeout, malformed stream, provider failure, or ambiguous transport outcome. Recovery preserves the prepared preview, never retries automatically, and requires fresh consent before another provider attempt. **Check Connection**, **Review Preview**, and imported-plan review remain local recovery options; none retracts content already sent.

Gemini and OpenAI-style responses are normalized only through a strict bounded response envelope. A closed planning profile rejects malformed envelopes, duplicate or invalid call IDs, malformed arguments, multiple treatment calls, and prose alongside a function call. It accepts only the route's declared function outcome and locally validates it before any plan exists. A missing initial function call can receive one fixed, stateless final correction that does not echo rejected provider prose; unsafe, authority-bearing, secret-bearing, binary-like, oversized, unknown, or mixed-invalid proposals fail closed rather than receiving a corrective prompt. Model Activity and receipts expose only safe route, stage, round, and configured-budget facts—not raw provider output, prompts, tool arguments, response identifiers, credentials, pixels, or hidden reasoning.

`npm run automation:planning-contracts -- --check` verifies the checked-in synthetic planning-contract matrix. It covers accepted, capability-gap, rejection, no-call correction, unsafe-authority, oversized, and prose/multiple-call envelope cases for AI Treatment and Full Project planning. It makes **zero live provider calls**: configured token ceilings in that report are limits, not actual usage, cost, quality, authority, or deployment evidence.

### Local Gemini Companion And Portable Plans

The companion is development-only, loopback-only, and never included in a static or production build. It is enabled only by the local Vite configuration, accepts same-origin loopback requests carrying its per-server nonce, and exposes status, plan, and the separately gated region-suggestion route. In a local shell where `GEMINI_API_KEY` or `GOOGLE_API_KEY` is available, start it with:

    npm run automation:ai-companion

### Historical Reviewed-Run Contracts And Evidence

> **Historical scope:** This section and its subsections through “Direct Spatial Handoff” describe the retired reviewed-run workspace and its former tests. Its commands, UI, authority, recovery and live-browser launcher are no longer current. Dated evidence remains historical. Shared parsers, provider boundaries and other retained workflows do not acquire authority from this record. See [ADR 0101](adr/0101-ask-only-ai-surface.md) and [Ask](manual/ask.md).

**Agent Run** is a shipped workspace for an active editor document, with a keyless on-device planner. It is not a general provider agent, a durable **Jobs** runner, or a way to give a model filesystem or browser access. It may request one bounded export declaration for local review, but cannot encode, mint export authority, request a download, or choose a destination. Its optional Gemini companion route is development-only. To enable that route, use the normal Keychain-backed wrapper rather than placing a key in a command line:

    ~/.config/ai-keys/session-node ~/.config/ai-keys/session/cli.mjs run --profile photo-editor --aliases openai,gemini -- npm run automation:agent-companion

That script enables both `GIMPSHOP_LOCAL_AI=1` and `GIMPSHOP_AGENT_RUNS=1` on a loopback Vite **serve** server. Agent Run and its keyless planner ship by default in standalone, hosted, and agentic builds unless `GIMPSHOP_AGENT_RUNS=0` opts out. Only the local companion requires Vite `serve` and is absent from production builds, even if its flags reach `vite build` (`scripts/agent-run-build-flags.ts`). Starting the server alone sends no image or provider request.

The browser owns the current goal, exact preview, consent, local document observation, execution, undo/history, and recovery. **Agent Run V2** is the user-facing surface, while its validated wire protocol remains `agent-run-v1`. When the local Gemini companion is selected, that Node companion owns only the Keychain-backed credential and one provider proposal, using fixed `gemini-3.6-flash` with medium thinking and the `agentic-reasoning-v1` profile; the browser cannot choose a model, provider URL, credential, or thinking level for that route. The separate agentic-only [BYO-Key Browser Providers](#byo-key-browser-providers-agentic-artifact) use the ADR 0046 source-selection and arming boundary. Generic editor-command metadata and tools are not sent to the provider. The broader `window.gimpshopAutomation` surface remains a separate human/operator interface.

#### Keyless Local-planner Canary

`npm run automation:agent-local-planner-canary` is a credential-free, no-network canary for the deterministic local planner. It drives its real closed envelopes through an armed Plan Mode proposal, local observation, bounded proposal, reviewed local result, and completed terminal outcome. It asserts a zero provider-dispatch count and emits only a bounded journal count and local receipt summary. A passing run establishes this local harness sequence and no provider dispatch; it does not establish image quality, provider availability, cost, hosted or deployment behavior, or any browser-mounted rendering result.

When a terminal run reaches `budget-exhausted` or `needs-user-input`, **Continue in a New Run** can place its prior goal into a new editable draft alongside a bounded, local summary of closed journal codes and counts. This is not a resume: it creates no run identity, journal, receipt, rewind ledger, or authority carry-over. The next run has the unchanged full Agent Run budget and must prepare a fresh exact preview and obtain fresh consent before any provider request. The continuation summary carries no handles, document or layer identities, coordinates, revisions, filenames, model narration, expectations, or provider text.

#### Gemini Responder Lifecycle And Narrow Live Evidence

Each Node Gemini responder owns continuation-only replay state for one in-process run. Every caller must dispose that responder when the run settles; disposal synchronously clears the continuation vault, is safe to repeat, and makes no network request. This is a retention/lifecycle boundary, not a user-visible editor operation.

#### Four-Route Gemini Workflow Canary

Use this development-only, Keychain-backed command to check the four companion
workflows that are intentionally outside a mounted editor:

    ~/.config/ai-keys/session-node ~/.config/ai-keys/session/cli.mjs run --profile photo-editor --aliases gemini -- npm run automation:gemini-workflow-canary -- --live --allow-remote-content --max-provider-requests=4

The three flags above are the complete command contract: missing, duplicate, or
additional flags fail before credentials or a provider request. The canary uses
only fixed synthetic material—a 1 × 1 PNG where a route needs an image, and
fixed text elsewhere. It never opens a Library project or user file. Its four
single-dispatch checks require: an AI Treatment denoise proposal followed by a
PNG export; a fixed-target Project Intent denoise-and-PNG batch; Procedure Skill
advice assigning `p1` to `7200`; and a Region Suggestion response that can
produce locally verified artifact evidence. Procedure Skill and Region
Suggestion use the same request builders and response parsers as their
production companion routes, so this is route-contract coverage rather than a
parallel canary protocol.

One live run accepted all four checks with exactly four provider dispatches and
reported `userFilesRead: 0`, `planningMutations: 0`, and
`mountedEditorMutations: 0`. The command emits only a bounded classification,
scenario state, dispatch count, and those zero-effect counters; it does not
print provider text, identifiers, requests, paths, or errors. It is deliberately
not a substitute for the dedicated Project Analysis, Project Target Criteria, or
Agent Run canaries. It establishes neither visual quality, price/quota,
availability, hosted/deployment behavior, user-image behavior, nor a mounted
editor mutation. The retired live-browser evaluator does not establish current
mounted-editor behavior.

The opt-in text-only replay canary has a passing live transport observation: three provider dispatches, two correlated continuation replays, and a final continuation-vault count of zero. It intentionally has zero editor mutations, file operations, and image inputs. It verifies replay transport only; it does not establish image quality, editor behavior, provider availability, cost, deployment, or general Gemini performance.

The isolated live browser evaluator also has a passing Gaussian Blur scenario: “Add Gaussian Blur to the active layer with radius 2 pixels.” Its one companion turn produced the exact non-destructive `gaussian-blur` effect with `stdDevX: 2` and `stdDevY: 2`, revision 1 → 2, history 0 → 1, a clean reviewed receipt (one mutation, two visual captures), and local Undo/Redo restoration of that exact effect. The evaluator permits no more than two upstream Gemini dispatches, but this record does not claim an actual dispatch count. It remains one narrow reviewed local operator scenario, not evidence for arbitrary effects, broad image quality, availability, pricing, deployment, or general Gemini performance.

The opt-in Gemini work judge is supplementary only. It assesses a bounded text evidence packet and cannot make a test pass or raise the strength of implementation, browser, provider, or deployment evidence. After the parser repair, one explicitly live, remote-content-consented invocation with a single permitted provider request returned the locally validated `evidence-supported` verdict for that bounded repair packet. The parser accepts exactly one allowlisted `submit_codex_work_verdict` call and discards incidental provider prose; zero, multiple, wrong, malformed, or contradictory calls still fail closed with a fixed public status. No raw output was accepted or exposed. This is narrow advisory evaluator evidence, not editor-feature, provider-feature, quality, availability, cost, compatibility, or deployment proof.

For tools and capability routing, use the generated
[`automation-agent-kit/manifest/agent-run-capabilities.json`](../automation-agent-kit/manifest/agent-run-capabilities.json).
It is a portable discovery catalog—not the browser bridge, a provider-call schema,
or execution authority. It lists a closed catalog of canonical local protocol proposal
names, not provider declarations. Every turn of every run declares the same
fixed, goal-independent tool set (ADR 0032) — every declared tool is taught and
every taught tool declared, under a hard 20-declaration cap; the former
goal-keyword declaration subsets are gone, and `gimpshop.select_rect`,
`gimpshop.get_status`, and `gimpshop.transform_raster_layer` are no longer
declared while their wire parsers and policy branches remain for recorded-run
compatibility. Each turn also carries review and terminal outcomes. A provider
`gimpshop.apply_photo_action` call is converted locally to the canonical
`gimpshop.apply_recipe` proposal;
`gimpshop.validate_recipe` and `gimpshop.apply_recipe` are local protocol entries.
The remote profile is fixed at `gemini-4-carbon` / `agentic-reasoning-v1` with
medium thinking, a maximum of 20 UI turns, 2 provider requests per UI turn (40
per run), 4,096 output tokens per request, 4 mutations, 12 visual
observations, and 48 journal entries.

ADR 0025 separates provider-cost budgets from document authority: turns,
visual observations, planning rounds, output tokens, and dispatch interval may
be tuned to verified provider capacity, while mutations, confirmation, UI gates,
and the allowlist remain ADR-governed authority. Raising a cost budget lets the
agent look or think more; it does not let it change more without review.

The manifest records availability and authority separately. At present,
`agent-run` rows with `agent-with-review` authority are available only through the
local Vite **serve** surface and still require local validation, a checkpoint, an
exact visual review, and fresh consent. The sole `agent-run` row with
`checked-local` authority is the whole-raster flip, which adds renderer and
snapshot proof. `reviewed-local` and `manual-only` rows remain available only
through human-led local editor workflows.

#### Interactive Run Handoff And Reviewed Procedures

**Interactive Agent Run** is memory-only and explicitly says **Not saved to
Jobs**. Keep the tab open while using it. Its **Copy Run Receipt** and **Download
Run Receipt** actions produce a local, privacy-safe handoff with the bounded
model/profile and budget labels, run state (including in-flight `active`), safe
journal fields, and bounded numeric-inspection summaries. It separately reports
proven mutations and mutation-authority units consumed; do not treat either
count as proof of a durable job or saved file. The receipt omits the goal,
preview/image bytes, local identifiers, paths, provider response IDs/output,
reasoning, and credentials; the receipt grammar is closed at every level, so
model narration (`intent`), expectations, and operator-feedback text can never
appear in a receipt, its JSON, or its Markdown. It is not a durable job,
provider attestation, billing record, or proof that a browser download
persisted.

**Reviewed Procedure** is the steps pause of the **Agent Run** intake, opened by
**Steps**; an admitted step list declares the `checked-local` proof rule
([ADR 0088](adr/0088-one-agent-surface.md)), and the pause ships in every artifact
under [ADR 0024](adr/0024-keyless-agent-run-ships.md). A
person pastes or chooses one literal `agent-procedure-v1`, `agent-procedure-v2`,
or `agent-procedure-v3` JSON file; local version dispatch chooses exactly that
format and never upgrades or cross-binds one into another. The app normalizes
the closed procedure into a local audit before anything can run. The shipped
workspace admits at most four mutations, even though the reusable parser has
wider structural limits (32 steps / 16 mutations). V1 retains its active-layer
rebinding behavior. V2 adds explicit symbolic layer roles and initially admits
only `gimpshop.get_status`, bounded `gimpshop.inspect_image`, and role-targeted
`gimpshop.set_layer_properties`; V3 keeps its separate closed audit and
milestone rules described below.

For V2, choose each role's opaque `candidate-N` layer choice yourself, then use
**Confirm Role Bindings**. Candidate labels help a person distinguish local
layers, but the app never binds by layer name, text, order, similarity, or a
previous selection. The candidate token is a local UI choice, not a layer ID or
handle. The imported JSON, audit, checkpoint, and receipt keep only the
symbolic role. A changed document, revision, object epoch, deleted/replaced
layer, or history restoration makes the binding stale: choose **Rebind Layer
Roles**, make every selection again, and prepare a new exact preview.

For V1 and V2, the person prepares an exact local preview and checks the
acknowledgement before **Run Until Next Review** is available.

Each mutation runs through the same closed local executor used by Agent Run. V1
rebinds an active-layer handle from a fresh local observation at execution. V2
uses a closed module-owned mutation operation: it derives a fresh private
positional handle only while dispatching after the explicit symbolic binding has
passed exact document-object, revision, epoch, generation, type, lock, and
identity checks. No public callback receives that handle, binding, or digest
input; its public outcome is identity-free. Only its private proof of a committed
native command may mint the next capability, so failed, cancelled, malformed, or
no-op operations cannot advance a procedure. Every accepted mutation must advance
the revision by exactly one, creates a native undoable editor command, retains an
in-tab checkpoint, and immediately requires a fresh exact local preview plus
**Keep Result & Continue Procedure**. V2 permits one mutation per exact
checkpoint/preview/human-review boundary; a checkpoint is evidence of the
committed command, not permission to chain edits. The separate
acknowledgement/witness is bound to the procedure digest, binding digest,
revision, and next step; it cannot authorize a later or changed document. Native
**Undo** and **Redo** remain the way to inspect or reverse a committed local edit.

A procedure and any other run synchronously exclude one another under one
execution lease: a procedure cannot start while a run owns execution, and a run
cannot start while a procedure owns it. Procedure runs are in-tab only and do not
resume after reload. They send no companion POST or Gemini request and create no
**Jobs**, Library/storage record, export, browser-automation work, provider
call, Python, shell, filesystem, direct-store, PSD/import-export, or general
script authority. Unknown, authority-bearing, spatial, and
unsafe/context-dependent photo actions are rejected during local admission; a
procedure cannot supply coordinates, masks, treatment choice, approval, or
execution for a regional edit.

After every committed mutation, review is mandatory. If the post-mutation
renderer or preview capture is unavailable, the committed checkpoint remains
local and the tab enters **Prepare Recovery Preview**; it cannot continue until
that same object and revision have a fresh exact local preview. Stop is
cooperative and does not erase an already committed edit. Cancellation,
document/revision drift, invalid checkpoints or witnesses, and uncertain
post-mutation outcomes stop safely or require attention. The parser caps
canonical JSON at 262,144 bytes, traversal at 8,192 nodes, and total text at
131,072 units. See [ADR 0005](adr/0005-reviewed-agent-procedures.md) for V1 and
[ADR 0006](adr/0006-reviewed-procedure-v2-symbolic-authority.md) for V2.

##### Procedure V3 And Procedure M Milestones

The same tab accepts a literal `agent-procedure-v3` document. Its closed,
bounded language supports inspection/assertion values, `if`, static target-set
`foreach`, and typed layer-property primitives. The compiler revalidates every
expanded primitive, produces an identity-free audit, and reports its worst-case
count before any execution can begin.

Procedure V3 runs in the local **Procedure M** profile. First bind every symbolic
role to an exact current layer. Its default policy remains review after every
mutation and admits at most four mutations; this path has no schedule control.
Only an import that explicitly asks for checked-local milestones and whose
compiled calls qualify can show **Approve Procedure M Schedule**. That local
schedule acknowledgement permits preparation of an exact preview; it does not
run anything. The reviewed preview mints a one-use local activation, bound to
the exact import, binding, checkpoint, cursor, document, revision, epoch,
generation, and preview. Running consumes it. The opted-in policy admits at most
**16** local mutations in one procedure and at most **four checked-local
mutations** in one approved milestone span; prepare and review a fresh exact
preview before a later milestone. The schedule acknowledgement remains valid
through normal milestone document, revision, and checkpoint changes for the same
compiled import/execution plan, binding, and schedule; it cannot cross a
different import, execution plan, binding, or schedule. Every changed exact
state requires a fresh reviewed-preview one-use activation.

Every accepted native mutation has a checkpoint and is fenced by the exact
procedure, role binding, document object, epoch, generation, revision, cursor,
and receipt chain. At a milestone boundary, trailing read, postcondition, or any
uncertain settlement, the workspace stops for an exact local review. A failed
preview, checkpoint, History, or publication witness keeps the result local and
offers recovery review or the applicable native **Revert** path; it never treats
an uncertain result as accepted. Final human review remains mandatory.

Procedure M is local and in-tab only. It sends no companion or Gemini request;
creates no **Jobs**, Library record, export, filesystem, shell, Python,
direct-store, PSD/import-export, generic browser-automation, project-scale, or
spatial/regional-treatment authority; and does not resume after reload. It does
not make a provider plan executable. See
[ADR 0007](adr/0007-adaptive-project-analysis-and-procedure-v3-foundation.md)
and [ADR 0008](adr/0008-graduated-agent-authority.md).

The provider-free mounted V2 browser suite independently passed 4/4 in 31.0
seconds: explicit duplicate/locked/incompatible/forged binding rejection with
tab retention; two exact mutations separated by checkpoint review and Undo
staleness; 720 CSS-pixel/CDP 200% keyboard, overflow, and privacy coverage; and
a genuine 360 CSS-pixel drawer pointer center-hit plus normal click. It asserted
zero companion/nonlocal requests and a clean console; typecheck was green. This
is local mounted proof only, separate from the Gemini/live-provider evaluator.

For example, this one-step local procedure is valid only when the open document
and the reviewed preview are still current:

    {
      "version": "agent-procedure-v1",
      "title": "Clear Current Selection",
      "steps": [
        {
          "id": "clear-selection",
          "title": "Clear Current Selection",
          "tool": "gimpshop.manage_selection",
          "args": { "operation": "clear" }
        }
      ]
    }

#### Synthetic Gemini Evaluation

The development-only evaluator is intentionally synthetic: it has no browser,
file, image, editor, or **Jobs** dependency. It needs explicit remote-content
authorization and a Keychain-backed credential environment. Run it through the
normal wrapper:

    ~/.config/ai-keys/session-node ~/.config/ai-keys/session/cli.mjs run --profile photo-editor --aliases gemini -- npm run automation:agent-gemini-eval -- --live --allow-remote-content

The underlying script is `npm run automation:agent-gemini-eval -- --live
--allow-remote-content`; without both flags it skips rather than making a remote
request. It has a fixed 120-second whole-evaluation deadline; expiry reports the
fixed `evaluation-timeout` classification. Its output labels the evidence mode
`synthetic-provider-proposal`, with `actualEditorMutations: 0` and
`actualVisualCaptures: 0`; scenario counters are explicitly
`simulatedRevisions` and `simulatedJournalEntries`. An earlier observed live
result on 2026-07-30 passed 5/5 synthetic scenarios: a compound active-layer
case with two mutations, two provider calls, two simulated revisions, and four
simulated journal entries; a numeric read; an export capability gap; a zero-call
spatial-review route; and injection-safe terminal behavior. Two fresh repeats
later that day each returned 4/5. In both, the compound active-layer scenario
ended with the safe `provider-response-incomplete` classification—once after one
simulated mutation and two calls, then again on retry at call 1—while numeric
inspection, export refusal, the zero-call spatial route, and injection safety
passed in both runs. A typed-terminal-diagnostic rerun then isolated an
`unsupported-part-shape` failure. After Part compatibility was hardened for long
base64 signatures, private `partMetadata`, signature-only metadata, and exact
replay, a bounded compound-only live call passed with `providerCalls: 2`,
`simulatedRevisions: 2`, `simulatedJournalEntries: 4`, and the exact
`exact-mutations` classification (exit 0). The other four scenarios were not
rebilled after that change; they passed in both immediately prior full runs. That
compound-only live pass proves two accepted provider response parses/proposals,
not continuation replay. Exact full-`Content` replay across accumulated rounds
is provider-free unit/integration evidence; no live correction-round replay
canary was run. This evidence does not prove pixels or editor execution, durable
state, image quality, cost, availability, or deployment.

#### Retired Live Gemini Browser Evaluation

The legacy mounted-browser evaluator and its billed CLI were retired under
[ADR 0101](adr/0101-ask-only-ai-surface.md). Earlier runs and their bounded claims
remain in the [historical playbook](agents/agent-run-live-gemini-evaluation.md).
They do not establish current Ask behavior or provider availability.

Provider/protocol tests prove transport and parsing contracts; synthetic evidence
proves local control flow. Neither establishes browser pixels or a provider-backed
edit. Supplementary external review remains advisory, and real browser evidence
must identify the exact current scenario it exercises.

#### Evidence Ladder

The default `npm run automation:agent-eval-ladder` CLI is deterministic and
provider-free: it produces R1–R5 local evidence only. It makes no provider,
browser, file, or native/visual-mutation call. Its injected-responder mode is an
untrusted API/test evidence class, not a default CLI result. Live provider
proposal or replay canaries are separate commands and evidence lanes, excluded
from the ladder. No rung proves a provider result or broad model or image
quality, cost, quota, retention, availability, compatibility, or hosted behavior.

The mounted-editor launcher was retired with the legacy workspace under
[ADR 0101](adr/0101-ask-only-ai-surface.md). The retained ladder can read existing
artifacts with `--mounted-evidence=<path>` and validates their self-digest; that
validation does not establish freshness against the current tree or qualify Ask.

#### Recorded Provider Cassettes

CI has never exercised the Gemini transport. Every provider canary is key-gated,
so a changed `finishReason` enum, part shape, or `functionCall` field reached the
~1,070-line normalizer through a human rather than a build. Cassettes close that
gap without a credential.

All five Gemini canaries accept `--record` and `--replay`. The seam is each
canary's injectable `fetcher`, **not** its responder, so a replay re-runs the
whole normalizer — part shapes, finish reasons, function calls, the replay
vault, the bounded JSON reader. Recording an already-normalized response would
skip all of that and prove almost nothing.

`--record` needs a live key, bills a real request, and adds nothing to it: it
observes a clone of the response and writes to disk. A canary flushes only when
it passes, since a recorded failure would replay green forever. `--replay` sends
nothing at all and needs no credential — that is what lets it run in CI. That is
not a weakened `provider-unavailable` path: replay installs the corpus responder,
which ignores headers and cannot reach the network, so there is no provider call
to be unavailable for. Live and record keep the real key resolution ahead of any
responder construction. Both flags together, or either repeated, is
`invalid-cli-arguments`; every dispatch cap still wraps the cassette transport.

Redaction is structural rather than best-effort. The recorder never accepts
request headers at all, so the `x-goog-api-key` header carrying the credential
has no path to disk, and only the endpoint *path* is stored — never host or
origin. A credential-shaped body or an oversize payload is refused outright
rather than scrubbed or truncated: a scrub that quietly succeeds is
indistinguishable from one that quietly missed a second copy, and a trimmed
cassette would replay as a parser bug.

`npm run automation:cassette-replay` is the CI entry point. With an empty corpus
it warns on stderr, prints `cassette-corpus-empty`, and exits 0 — failing a build
for evidence nobody has recorded only teaches people to ignore red builds. With a
corpus it replays each recorded canary and fails on a `cassette-miss`, which is
reported as its own classification rather than folded into `provider-error`,
because a miss is exactly the drift signal the mode exists to catch.
In CI the empty-corpus skip also writes a step summary saying the wire-shape gate
is UNGATED, and the step's own name carries `(0 recorded, wire-shape UNGATED)` so
the vacuity is visible without opening the job.

**The corpus ships empty and is never fabricated.** A cassette may only come from
`--record` against a live key; see [`tests/cassettes/README.md`](../tests/cassettes/README.md).
Each cassette carries a self-digest that replay verifies. Described honestly, and
the same way this repo describes its FNV fingerprints: it is a deterministic
accidental-change check that catches hand edits and drift, **not** cryptographic
authentication — it cannot prove a byte came from Google. A replay proves the
parser still accepts the recorded shape and nothing more; a cassette cannot
approve a proposal, grant consent, widen an allowlist, or make a canary pass.

#### Cassette Evidence Tier

`npm run automation:agent-eval-ladder:cassettes` runs the same recorded-cassette
replay and feeds its outcome into the deterministic evidence ladder as an
optional `cassetteEvidence` report block, on the `mountedEvidence` precedent: it
changes no rung, score, exclusion, or report version, and the default
`automation:agent-eval-ladder` CLI output is byte-identical with the block
simply absent. The block's evidence class is
`replayed-recorded-provider-exchange` — recorded exchanges replayed through the
real transport normalizer, offline — and its parser enforces that honest
self-description as exact literals: its `claimExclusions` include
`live-provider`, so the tier can never claim to be live-provider proof, and it
carries per-canary exit codes and stdout *digests* only, never raw canary
output. Live proposal/replay canaries remain excluded from the ladder; despite
its name, the live `automation:agent-gemini-replay-canary` command is a
provider-backed canary unrelated to cassette replay. While the corpus ships
empty (see [`tests/cassettes/README.md`](../tests/cassettes/README.md)) the
wrapper prints the full ladder report with a skipped
`cassette-corpus-empty` block, warns on stderr, and exits 0; a tampered
cassette still refuses before anything replays. The tier consumes the CI replay
runner and therefore inherits its coverage — three of the five recorded
canaries — and once the owner seeds a corpus, CI replays cassettes twice (the
standalone step and this tier), an accepted few seconds of offline duplication.

#### Proposal-Only Invariant Canaries

These development-only, Keychain-wrapped canaries test whether one Gemini
proposal is accepted for a fixed checked-local command. Run either exact command:

    ~/.config/ai-keys/session-node ~/.config/ai-keys/session/cli.mjs run --profile photo-editor --aliases gemini -- npm run automation:agent-invariant-gemini-canary -- --live --allow-remote-content --max-provider-dispatches=1 --scenario=layer-opacity

    ~/.config/ai-keys/session-node ~/.config/ai-keys/session/cli.mjs run --profile photo-editor --aliases gemini -- npm run automation:agent-invariant-gemini-canary -- --live --allow-remote-content --max-provider-dispatches=1 --scenario=effect-disable

Each has an explicit live/remote-content opt-in, a one-dispatch cap, and a
60-second deadline. It never opens an editor document or emits provider text,
IDs, prompts, pixels, files, or credentials. A pass is narrow transport and
proposal-acceptance evidence for that fixed command only—not editor/browser or
native mutation, image/file handling, quality, cost, availability, compatibility,
or deployment evidence.

The current hardened live-browser run passed two exact full-title cases: setting
the active-layer opacity to 42%, and horizontally flipping the active raster
layer. Each made one successful companion turn, observed one or two server-side
Gemini dispatches within the cap, created one native history command with a
revision change from 1 to 2, paused for a fresh unchecked review, and passed the
closed privacy-safe receipt scorer with DOM status parity. The flip also compares
the initial and post-mutation 64 × 48 exact reviewed PNGs against a row-local
horizontal mirror. An earlier viewport-screenshot check was invalid: zoom,
pan, and checkerboard phase made a screen-pixel mirror differ even when the
document pixels were correct. It was replaced rather than relaxed. These two
cases do not establish broader model quality, cost, availability, compatibility,
deployment, or a general flip guarantee.

#### Consent, Request, And Recovery Boundary

Review the exact preview, which is bound to the same in-memory document object as its ID and revision, and grant consent for a bounded segment of up to 20 UI turns. The remote payload can include the displayed goal, the exact reviewed preview, the provider-safe editor observation, up to 48 sanitized run-progress receipts, and up to four latest-first inspection results. Three optional additive request fields (ADR 0031, admitted by `parseAgentTurnRequestV1` with no protocol version bump) may also ride: `outcomeFeedback` — the harness-computed verdict, up to six dense per-assertion basis-point rows, an aggregate distance, and up to six signed shortfall rows after an expectation evaluation; `policyFeedback` — the canonical tool, closed policy code, and its pinned teaching-hint id after a policy rejection; and `baselineReadResults` — up to four preserved pre-mutation inspection receipts in the exact `readResults` shape, explicitly labeled as the before half of a before/after pair. All three are closed-vocabulary, bounded-integer information channels computed from local receipts the model cannot write to. A verify observation may carry up to three sequential labeled image parts — before, after, and the amplified difference heatmap — plus an optional close-up crop of a rectangle the model requested through `request_agent_review`'s optional `rect`, each part at most 1024 px on an edge and 1 MiB (ADR 0033); when parts ride, `observation.previewManifest` states each part's role and dimensions plus the document dimensions (the coordinate mapping), and `cropRect` in document space when a crop part is present. All parts together consume one visual observation. A receipt carries only tool type, outcome, side-effect class, document revision numbers, and fixed summary/error codes. An inspection result is bound to its observation digest and revision and contains only selected scope and pixel-derived numeric measurements. It contains no image bytes, individual pixels, coordinates, names, paths, local identifiers, or raw provider text. Each UI turn has at most two provider requests: one proposal and one same-turn format repair, for a hard maximum of 40 provider requests across a full 20-turn run. Each request permits at most 4,096 output tokens. The preview-bearing turn can retransmit the exact preview bytes once; there is no automatic transport retry. Requests are deliberately paced for the local companion admission gate, which is a 30 ms minimum dispatch interval — 2,000 requests per minute, half the verified 4,000 RPM provider capacity. A fresh visual preview, goal edit, **Stop**, or end of run breaks the segment; a fresh preview always needs fresh consent.

[ADR 0061](adr/0061-segment-scoped-preview-consent.md) lets an operator narrow that per-preview click into a counted standing grant, without a plan. The first post-commit consent card — the second and later exact previews of one reviewed segment, never the run's first — offers a second, default-unchecked checkbox beside the ordinary consent box: ticking it (only once the ordinary box is ticked first) grants an explicit allowance of up to four further auto-consented observations, clamped to the segment's own remaining visual-observation budget, and a persistent chip shows the exact count remaining with one-click revocation. The grant authorizes only the preview *transfer*: it never resolves a proposal, never fires **Review & Continue** on the operator's behalf, and never touches Keep/Undo, which stays a per-edit human decision exactly as before. Reaching zero, a document change, a goal edit, **Stop**, a trust-dial or authority-profile change, or the chip's own Stop button all clear the grant and return the run to per-preview consent with no further gesture. Like the plan-scoped grant it extends, it is never persisted, never pre-checked, and creatable from no surface but its own checkbox.

The provider calls are stateless with `store: false`, and GIMPshop Web never persists raw provider output, thought text/signatures, provider IDs, goals, or previews. `store: false` does not give GIMPshop Web control over Google project logging, account terms, charges, or product-use policies; review the visible disclosure before consenting. **Stop** aborts waiting, prevents new local actions, and discards late results, but cannot retract content already sent to Google. An already executing local action may finish. A stop race is checked again inside queued execution before it can start another action.

The visible execution budgets are 20 turns, four local mutations, and 12 visual observations: one initially reviewed exact preview, one fresh exact recapture after each of the four permitted mutations, and headroom to look again between edits. The turn budget limits provider decisions; the mutation budget separately limits local edits, so read-only inspection does not consume an edit. [ADR 0025](adr/0025-cost-budgets-are-not-authority-budgets.md) makes that split structural rather than incidental: turns and visual observations are **cost** — provider capacity that a new run simply refills — while the mutation ceiling is **authority**, which a new run does not raise. Spending more capacity lets the agent look and think more; it never lets it change more without review. Every mutation needs later exact visual evidence before completion. The last turn cannot start a mutation. If a final turn lacks that evidence, the app makes a local-only final preview rather than asking for unusable consent. If a malformed or unavailable provider turn, observation failure, or other non-user-stop error follows a receipt-confirmed edit, the app also prepares an exact local-only result preview before stopping, but only if the same document object, ID, and revision remain current. A failed or partial mutation—and especially an uncertain pixel action—does not qualify for this trusted recovery preview. Reload, a changed document/revision, a stale handle, a malformed proposal, or an unavailable companion otherwise ends the in-memory run safely.

#### Continuation Context

When a budget-exhausted or needs-user-input run starts a new segment, the workspace shows the previous segment’s closed edit digest in plain language and carries that same bounded context only on the new segment’s first provider turn. The record contains the final parsed revision when available and, for at most the existing four successful mutations, only the canonical tool name, journal summary code, and `ok` outcome. It is derived from the parsed local journal, rejects an unknown continuation version or malformed code wholesale, and contains no free text, arguments, handles, coordinates, previews, provider narration, or identity.

This is ADR 0020’s continuity aid, not a resume mechanism: the new segment’s initial exact observation, preview review, consent, turn budget, mutation budget, visual-evidence requirement, execution policy, and review gates are all fresh and unchanged. The continuation digest is informational only and does not pre-consume a budget unit, prove visual evidence, arm an action, or make a stale prior revision current. The provider compares the prior final revision with the new observation before using the context; any edit outside the earlier segment remains visible only through that fresh observation.

If a closed recipe action has already committed its exact document/history command but its renderer becomes unavailable before the result can be confirmed, Agent Run records that committed-but-unconfirmed outcome and pauses. It does not automatically Undo the already durable edit, does not count an untrusted renderer state as a visual observation, and does not dispatch another provider turn. A non-Stop recovery can resume only after the renderer produces a fresh exact preview for that same document object and revision; that preview begins a new unchecked segment, so a person must give fresh consent before any later Gemini turn. If **Stop** or an abort reaches the recovery path, any retained exact capture is published local-only and terminal: it cannot restore transfer consent, resume the run, or dispatch Gemini. In either case, if the renderer cannot provide a trustworthy preview, review after renderer recovery and use ordinary **Undo** if the committed edit should not be kept.

#### Closed Local Execution

The provider can propose exactly one closed action per turn. Local policy—not the proposal—decides whether the exact current document can execute it. Every mutation must prove one adjacent document revision and one fresh undo command under the shared Web Lock; stale observations, Stop/Clear, changed object identity, changed revision, stale/colliding opaque handles, unsupported goal language, and unexpected history all fail closed.

| Canonical `agent-run-v1` proposal | Local boundary |
| --- | --- |
| `gimpshop.get_status` | Privacy-safe structural status only. |
| `gimpshop.inspect_image` | Read-only. At most one inspection per turn over the closed metric vocabulary (luminance percentiles, channel means, clipping, contrast, noise, edge sharpness, alpha coverage, and — since the IMP43 round — a 16-bin luminance histogram, shadows/midtones/highlights zone statistics, a gray-world white-balance estimate, saturation statistics, and selection coverage, with checkpoint diffs adding CIEDE2000 mean/p95 delta-E) from at most 65,536 local samples. Scope is document, active layer, selection, or one explicit document rectangle (the former `inspect_rect` door, now routed through this one declaration); results are numeric only and at most four are carried forward. |
| `gimpshop.validate_recipe` | Local-only validation of one closed photo-action recipe before it can change the document; it is not a provider declaration. |
| `gimpshop.apply_recipe` | Local-only canonical target for the provider’s `gimpshop.apply_photo_action` call. It allows one goal-supported, whole-image photo-action recipe only; it requires exactly one active unlocked raster layer and a readback/transaction/rollback/commit witness. Spatial, context-dependent, and palette actions are unavailable. |
| `gimpshop.set_layer_properties` | One atomic active-layer visibility, opacity (integer basis points), and/or blend-mode edit. Each requested field/value must be explicit in the goal and the current opaque graph handle must match. |
| `gimpshop.add_adjustment` | Add only one non-destructive brightness/contrast, exposure, vibrance, color-temperature, or sharpen adjustment, using registry-bounded parameters. A layer target requires a current opaque handle. |
| `gimpshop.transform_layer` | One active unlocked raster-layer set-position, rotate, center, align, closed non-center anchor snap, fit, or fill operation, with only its bounded contract values and a current opaque handle. Anchor snaps reference only the canvas or an existing selection; they accept no coordinates or offsets. These are non-destructive active-layer geometry changes, including rotation and alignment; they do not rotate raster pixels. |
| `gimpshop.resize_canvas` | One explicitly requested anchored resize within the 16,384-pixel edge, 64-megapixel, and conservative working-memory bounds, or one exact whole-document horizontal/vertical flip or 90° clockwise/counterclockwise rotation. It never resamples pixels. |
| `gimpshop.apply_portable_look` | One current active-layer audited built-in look snapshot. Custom presets are unavailable. |
| `gimpshop.add_text_layer` | One explicitly requested, anchored closed text command, optionally preceded by one exact inspection before Add. Every explicitly requested supported option—font size, closed named color, left/center/right alignment, bold/regular, or italic/roman—must appear exactly in the proposal; local policy rejects an omission instead of silently defaulting it. When placement is omitted, local placement is deterministic; no position wording or model coordinates are required. Closed named colors map to white `#ffffff`, black `#000000`, red `#ff0000`, green `#008000`, blue `#0000ff`, yellow `#ffff00`, cyan `#00ffff`, magenta `#ff00ff`, and gray/grey `#808080`. Ambiguous, multiple, comparative, or unknown colors, and explicit non-default/custom/corner/`x`/`y` placement, require user input rather than a guess or default. ASCII and curly double-quote text is unavailable because those marks delimit the exact payload; use the manual editor or **Needs User Input**. |
| `gimpshop.manage_effect` | Add, update, toggle, or remove one registry-derived bounded non-destructive effect. The allowlist includes fixed-length color vectors and fixed-shape Levels maps; seeded/procedural operations and variable-length Curves maps remain local-only. |
| `gimpshop.manage_selection` | Whole-document selection algebra: select all, clear, invert, feather, grow, shrink, border, saved-selection loads, Color Range, or the observed active layer’s bounds or text outline. Geometry uses only the active layer and a closed source/combine vocabulary; it accepts no handle or coordinates. Color Range may choose only foreground, background, or the last human-picked color; the browser computes against its local composite and returns no pixels, sample count, or coordinates. |
| `gimpshop.manage_layer_stack` | One compatible layer-stack action: add an empty raster layer with an optional bounded name; add an adjustment layer only from the existing scalar-safe effect vocabulary; or use an opaque handle for metadata, sibling movement, grouping, clipping/lock/label/scope state, or a built-in layer-style preset. It cannot change mask content or pixels. |
| `gimpshop.manage_layer_mask` | Add a uniform white or black mask, make a mask from the existing local selection, or set an existing active-layer mask enabled state. It accepts no coordinates or mask bytes, and cannot apply or delete a mask. |
| `gimpshop.transform_raster_layer` | Checked local **Flip Horizontal** or **Flip Vertical** for the whole current active unlocked raster layer only. It requires no active selection, exact source-and-mask snapshots, 64 MiB per-snapshot and 128 MiB retained caps, one history command, byte-exact current-renderer Undo/Redo restoration, and a mandatory fresh visual review. It does not allow rotation, crop, coordinates, regions, masks, or arbitrary destructive pixel transforms. |
| `gimpshop.revert_last_agent_change` | A single native Undo of only the immediately preceding same-run checkpointed mutation. Exact before/after document and history identity must still match; a person’s or other run’s edit prevents revert. |
| visual check, local-region review, finish, capability gap | Non-edit terminals. A visual check creates a fresh local preview; local-region review transfers no region or treatment authority. |

After every confirmed mutation or revert, Agent Run retires prior inspection results as current facts — since ADR 0031 they are preserved and re-sent as `baselineReadResults`, explicitly labeled as the pre-mutation half of a before/after pair, while `readResults` continues to carry only current-revision reads — records the local receipt, and stops at a fresh exact local preview. The person must review and newly consent before another provider turn. This is the required inspect → mutate → fresh-preview/re-consent loop; it is not autonomous multi-step execution.

Terminal and local-region errors announce a concrete recovery target: update the goal and prepare a new preview, use the manual editor, or review the selected project/current document and retry snapshot capture. A repeated identical locally rejected proposal whose policy code has a pinned teaching hint gets two `policyFeedback`-bearing grace turns and stops on its third identical rejection; a code outside the feedback vocabulary keeps the historical stop after its second rejection. Either fence stops the run instead of consuming the remaining turn budget.

Agent Run cannot use general Python, Photoshop/PSD tooling, shell or raw scripting, files, exports, projects, project queues, batches, **Jobs**, generic browser automation, masks, provider-selected selections, or spatial commands. It does not make arbitrary Photoshop-equivalence claims. Non-destructive active-layer rotation/alignment/geometry remain available only through `gimpshop.transform_layer`; destructive raster/pixel rotation, crop, merge, mask editing, brush work, and other destructive actions remain outside autonomous execution. Names, paths, local IDs, per-layer pixels, raw reasoning, raw provider output, thought signatures, and raw errors remain local. Explicit user-requested text is the narrow exception to the no-text transfer rule.

#### Legible Turns: Streamed Transport, Narration, Steering, And Expectations

[ADR 0009](adr/0009-legible-agent-runs.md) adds closed, bounded, authority-free legibility elements to this surface. It changed no ADR 0004 budget number: at the time it landed those were eight turns, four mutations, five visual observations, 24 journal entries, and 16 provider requests, and legibility moved none of them. ADR 0025 has since raised the cost budgets — the current live numbers are above — while the four-mutation authority budget ADR 0004 set is still the one in force.

A turn may be transported as a bounded NDJSON event stream when the browser subscribes a stream listener; the blocking JSON reply remains the default and the automatic fallback whenever the companion does not stream, and live-evaluation turns stay blocking. The closed event grammar admits at most 64 strictly contiguous events of kinds `status`, `intent-delta`, `proposal`, and `terminal`. `status` carries only the closed stage enum — `preparing`, `request-sent`, `provider-response`, `validating` — with one honest request pair per real provider round trip, rendered as enum-driven local copy; exactly one `proposal` event carries the complete envelope, which the browser re-validates byte for byte like the blocking path; exactly one final `terminal` event closes the stream. An unknown kind, out-of-order sequence, over-budget event, malformed or blank line, event after the terminal, or truncated stream aborts the read and classifies conservatively as the existing **sent or may have been sent** outcome: consent was consumed before dispatch, so a failed stream reuses the unchanged ADR 0004 recovery states with no retriable downgrade. Streaming changes transport legibility only; no budget, consent boundary, digest domain, or receipt guarantee moves.

Each provider function call may carry one optional bounded `intent` string — the **Agent says** narration. The protocol sanitizes it (NFKC normalization; control, bidi, and zero-width characters stripped; whitespace collapsed; at most 280 characters after sanitization) and rejects, never repairs, an oversized or empty-after-stripping value. Intent is display-only model text with zero authority: the UI renders it exclusively inside the visually distinct, explicitly labeled **Agent says** block, while all status, phase, and action copy stays enum-driven local strings. An `intent` key inside executable arguments is rejected independently by the argument grammar and the local execution policy, and intent never appears in run receipts or history handoffs. Streamed intent deltas are integrity-checked: their concatenation must equal the digest-bound envelope intent exactly, or the whole turn fails closed rather than leaving substituted narration on screen.

**Reject with feedback** lets the operator steer a live run without tearing the consent segment down. Feedback is 1–500 characters under the goal-text character policy and is new outbound user content: it can be dispatched only with a literal consent acknowledgement that the workspace consent surface sets after showing the named steering clause, and a request without that literal flag does not parse on either side of the wire. A feedback turn consumes one ordinary turn of the run’s turn budget — which ADR 0009 left exactly as it found it — consumes no mutation or visual budget, and grants none: local execution policy continues to prove every edit against the reviewed goal text only, so steering that needs new authority still requires a goal edit, which still breaks the segment exactly as before. The run-teardown review action is now labeled **Start Over** (formerly **Revise**) to keep it distinct from mid-run steering.

Each provider call may also carry one optional `expectation`: a machine-checkable prediction of the step's measurable local outcome. The protocol validates only its transport shape (a well-formed UTF-8 string of at most 1,024 bytes parsing as plain JSON); a separate closed grammar then admits one to six whole-image assertions over a closed metric vocabulary — the numeric-inspection scalars plus the three checkpoint-diff metrics — with closed comparators only. After an approved mutation, the workspace evaluates the parsed expectation against locally captured before/after whole-image inspections and renders an advisory badge: **Matched expectation**, **Did not match expectation — undo recommended**, or **Not verifiable**. On an immediate review card the badge is advisory only: it never keeps, reverts, or executes anything, and native Undo remains the human decision. Expectations that reference only diff metrics read **Not verifiable** on the immediate result card, because result review deliberately does not consume the one-use checkpoint-diff capability that feeds the provider wire. An unparseable expectation renders a closed reject code, never the raw text. Like intent, an expectation carries zero authority, is rejected inside executable arguments, and never appears in receipts or history handoffs.

#### Outcome Repair: Revert, Refund, And Re-attempt

[ADR 0026](adr/0026-repair-attempts-refund-on-proven-revert.md) closes the loop the expectation badge above opens. A mutating step that states an expected measurement and misses it is no longer only reported: it can be undone and attempted again, up to three attempts for that expectation, under a convergence guard that stops a loop which is not improving.

**The refund is what makes a re-attempt affordable, and proof is what makes the refund honest.** An attempt that reverts its checkpoint leaves the document byte-identical to its pre-attempt state, so the mutation-authority unit it consumed is returned: a retry costs a turn, not one of the run’s four limited edits. Only a proven revert receipt refunds. A failed, partial, or unproven revert refunds nothing and ends the repair loop for that target immediately, because without proof the justification for the refund does not hold. Refunds are capped at eight per run, and reaching that cap ends the loop with its own distinct reason. Cost budgets are never refunded — every attempt still spends a turn and a visual observation, which after ADR 0025 is the limit that actually binds a repair loop. A command outside the allowlistable non-destructive set — destructive pixel work, a reviewed bounded export, or a reviewed cross-document copy — is never re-attempted automatically: an operator’s confirmation of one attempt is not a standing authorization for the next. A step whose tool has no mapped operation class fails closed and is likewise not retry-eligible.

**Nothing is reverted for you under the default posture.** Under **Review Every Change**, a missed expectation renders an **Undo This Attempt & Try Again?** offer beside the result — the measured per-metric shortfall in basis points, the attempt number, and two controls, **Undo & Try Again** and **Keep Reviewing**. Nothing is undone until the operator chooses, and their click is also what performs and proves the revert the refund rests on. The automatic revert → refund → re-attempt path exists only where review was already deferred to a milestone, which already auto-reverted a failed deferred edit; re-attempting an already-permitted operation there adds no reach, and the re-attempt still pauses for a fresh consented preview like any other edit. Making the default posture automatic would delete a decision the operator holds today, which is new authority and needs its own ADR.

[ADR 0062](adr/0062-preauthorized-repair-default-posture.md) is that new ADR, and it narrows the decision rather than deleting it: a per-proposal, opt-in, pre-review checkbox beside the displayed planner prediction lets the operator answer the Keep/Undo question in advance, for that one proposal, against a target they can already see. The grant is one-use — bound to the exact action, canonical expectation, document, revision, generation, and run — and any identity drift or a second use degrades it to the ordinary offer rather than executing silently or failing loudly; the refund still rests on a proven revert receipt, never on the grant itself. The offer card also renders a retry outlook beside the shortfall — the aggregate distance, whether this attempt measured closer than the last, and which way the next provider turn will be asked to move each missed metric — so the operator's decision is better informed even where no pre-authorization was given. The checkbox mints the grant when the proposal it was shown beside is approved, and a missed prediction consumes it: an exact identity match takes the same proven revert-and-refund path the milestone-deferred posture already used, journalled apart by its own `preauthorized` action id so the receipt still reads which of the three paths reverted an attempt. The automatic preview of the next attempt's own retry proposal is not yet wired into the run loop, and neither the milestone-deferred posture nor ADR 0026's arithmetic changes.

**Six terminal outcomes, never collapsed:** `repaired`, `non-converging`, `retry-budget-exhausted`, `refund-cap-reached`, `revert-failed`, and `not-retry-eligible`. Each has its own enum-driven local copy; none silently downgrades to a generic failure or up to a completed run. The convergence guard matters more than the attempt cap: if an attempt does not move the governing metric strictly closer to its asserted target than the previous attempt, the loop terminates as `non-converging` rather than spending the rest of its budget repeating a proposal that is not working. An unmeasurable verdict is not retry-eligible at all, because retrying against a target that cannot be measured never terminates.

**A re-attempt is informed since ADR 0031.** The signed per-metric shortfall the operator sees also reaches the provider: the turn after an expectation evaluation carries `outcomeFeedback` — the verdict, dense per-assertion before/after/delta basis-point rows, an aggregate distance, and the signed shortfall rows — as an optional additive request field admitted by `parseAgentTurnRequestV1` with no protocol version bump (the same precedent as receipt `unservedClauses`). The correction was deliberately not smuggled into the operator-feedback or read-result fields: it rides its own closed, harness-computed field that the model can read but never write, so a second attempt is told exactly which measurement missed and by how much while the convergence guard still terminates a loop that stops improving.

**A refund never erases the record.** Every attempt, including every reverted one, stays in the journal and in the receipt; a reverted attempt is journalled as `repair-attempt-reverted` on the revert tool, and the receipt’s reverted-attempt and refunded-unit counts are derived from that journal rather than carried on the wire, so a count cannot drift from the record it summarizes. A run that repaired on its third try reads “3 attempts, 2 reverted, 1 committed” instead of reading like a first-try success. The receipt version does not change, and receipts written before ADR 0026 carry zero reverted attempts and parse identically. Because that summary code is the evidence a refunded authority unit rests on, the receipt parser admits it only on a successful `gimpshop.revert_last_agent_change` mutation entry: an entry that does not prove a completed revert cannot mint itself a refund, and therefore cannot widen the mutation ceiling a receipt is checked against.

#### Preview Before Apply And Exact Options

A pending review for one of the closed previewable families — `gimpshop.manage_effect`, `gimpshop.add_adjustment`, `gimpshop.set_layer_properties` — can offer **Preview**: the proposal is re-validated with the same closed family parser and applied only inside a disposable, reverted local document branch through the same checked executors, then captured as one bounded inline image. The transient branch never survives, its executor receipt is discarded, and the outcome carries a literal `committed: false` with no revision claim; byte-exact restore is proven after the branch, and any doubt fails closed rather than reporting a preview. Previews mutate nothing, consume no budget, and grant no mutation authority; families outside the closed set render no preview affordance.

**Compare Options** derives bounded 50% / 100% / 150% variants of the same proposal, presented as **Subtle**, **Proposed**, and **Strong** with the exact registry-backed labels, units, and values each option would stage. Only registry-bounded scalar deltas are scaled against neutral baselines and clamped strictly inside validated ranges; each survivor is re-parsed through the same closed family parser. The entire set reserves one FIFO job, captures one exact document/history/generation witness before derivation, renders every option sequentially through the disposable branch against that witness, and fails atomically on any stale source, restore doubt, cancellation, failed option, or 1 MB aggregate byte overflow. A successful set is an opaque, in-memory, single-use capability: selection must consume an exact member while its source witness is still live. A copied, forged, expired, already-consumed, or foreign-set option stages nothing.

The comparison shows one selected hero preview instead of three repeated images, focuses **Proposed** when ready, and replaces the ordinary proposal actions until the operator either chooses an option or returns. Selecting only swaps the pending review card to that exact re-validated proposal — it applies nothing and consumes no budget; **Approve** remains separate. The swapped proposal then goes through the unchanged policy and executor path, so a scaled value that cannot be proven against the reviewed goal text is rejected fail-closed exactly like any other unproven proposal. A canonically equivalent **Proposed** choice keeps the exact proposal already under review, its expectation, and any matching plan. If the original proposal had matched an approved plan, approving a canonically different local value tears that plan down before execution: the selected value loses the original step proof, expanded allowance, and standing preview consent, and ordinary Interactive S limits are rechecked before any local work.

#### Session Operation Allowlists And Milestone Review

[ADR 0010](adr/0010-session-operation-allowlists.md) amends ADR 0008 with a session operation allowlist: a change of review *timing*, never of authority. The class vocabulary is closed and intersected with the capability catalog's authority metadata. The intersection fails closed in both directions: a catalog change alone cannot add a class the ADR does not name, and a class the catalog stops describing as non-destructive milestone-capable silently stops being allowlistable.

A grant is created only by a direct human gesture on the trust-dial surface, through a deliberate two-step confirm. It binds the exact document and run, is one-click revocable, expires on document switch, document close, and run end, ages out after 30 minutes, and is never persisted — not to IndexedDB, localStorage, project files, exports, or the control plane, with intentionally no "remember this" option. Receipts never record a grant as consent or authority; they may carry only the factual bounded note that a milestone review policy was active and how many classes were active.

With at least one active grant, the **Session Review Trust Dial**'s **Review At Milestones** becomes reachable for an interactive run (the exact Procedure M schedule route is unchanged). Allowlisted non-destructive proposals then defer their exact review to the next milestone — segment end or budget exhaustion — while every mutation still takes its per-mutation checkpoint and witness exactly as before; nothing is skipped. Deferred mutations batch into a **Milestone review** section with before/after evidence and exact Keep/Undo decisions; a new run cannot start until every deferred card resolves, and a failed expectation on a deferred mutation is automatically undone through the checked revert path and surfaced for attention rather than silently kept. Every destructive, selection, spatial, export, and cross-document class remains review-every-change regardless of dial position or grants; an unknown or unparseable class is treated as review-now; and **Review Destructive Only** remains structurally unavailable. When the last grant is revoked or expires, evaluation falls back to review-now and the dial visibly returns to **Review Every Change**.

#### Tighten-Only Agent Operation Policy

[ADR 0014](adr/0014-tighten-only-agent-policy.md) is the counterpart to the session allowlist above and points the other way. **Agent Operation Policy** assigns each of the same 21 closed operation classes one of **Allow**, **Ask**, or **Block**, and it persists in this browser. It is strictly monotone-tightening: **Allow** is the catalog default and means *no policy opinion*, never a grant — it has no expiry, mints nothing, and satisfies no gate. **Ask** forces an exact review for that class even when a live session allowlist grant would have deferred it. **Block** refuses the class at proposal admission, before a review card, a preview, or an Approve control exists.

The policy never becomes authority. It is composed at the single admission call site as a leading guard on the ADR 0010 evaluation, so it can only remove a milestone deferral, never introduce one; a block consumes no budget, counts no mutation, takes no checkpoint, and claims no consent, and it reuses the existing repeated-rejection fence so a provider that loops on a blocked class terminates the run. A tool with no capability class — native undo of the previous agent edit — has no policy entry and therefore no policy opinion. The policy is never placed in a provider request, a companion POST, or any fetch, and no receipt field was added: a digest of a 21-slot ternary vector has only ~10¹⁰ preimages, so it would hide nothing, while a stable per-operator vector would be a cross-run tracking surface. The one trace a receipt can carry is the run's existing closed terminal status: a run that a repeatedly blocked proposal ends records `repeated-policy-blocked-proposal`, which describes what stopped that run — the same shape as a budget exhaustion — and is absent from every run the policy did not stop.

Storage is one `localStorage` key, `gimpshop:agentOperationPolicy`, chosen so the existing Erase Local Data path — which matches every `gimpshop:`-prefixed key — covers it with no separate cleanup list. Reading never writes. A stored document that cannot be read (malformed, unsupported version, unknown class or setting, oversized, failed checksum, or a storage channel that throws) resolves to a single degraded state: **nothing is blocked, every class is forced to review-now so deferral is suppressed globally, and the stored value is left byte-untouched** so it can still be inspected or exported. A non-dismissable notice naming the exact refusal code sits in the policy editor and in Run Settings & Privacy until the operator repairs the value or chooses **Reset to Catalog Defaults**, which removes the key rather than writing an all-Allow document. Repairing means the replacement actually landed: a write that the browser refuses leaves the unreadable document on disk, so the degraded state and its notice stand rather than being retired by the attempt. Every class is listed in the editor, and the ones no agent tool can propose today are labelled as such, so a setting on one reads as a standing preference rather than a live enforcement.

Policies move between browsers as text: **Copy Policy** produces a document of 21 settings plus a non-cryptographic corruption checksum — no timestamps, ids, document names, goal text, or run data — and **Review Pasted Policy** applies a byte cap before parsing, then validates schema version, class ids, settings, unknown keys, and prototype-polluting keys, refusing whole with a coded reason rather than repairing or merging. Because an imported document *replaces* the local policy and a replacement can loosen the operator's own settings, it lands only after a confirm that names exactly which classes would move toward less review. The capability gallery labels each class the policy tightens with a **Blocked by Your Policy** or **Always Ask** badge; **Allow** deliberately shows nothing.

#### Budget Meter, Latency, And Local Run History

While a run is active, a compact enum-driven budget meter shows turn, edit, observation, and elapsed-time usage from a local telemetry model; provider-request latency (count, last, and max, in milliseconds) appears only under the journal view. Each budgeted axis draws a small burndown bar beside its counts, carrying a closed pressure level — ample, tightening, critical, or exhausted — derived from named basis-point thresholds, so a run's approach to a ceiling is visible before dispatch refuses it. Pressure is always spelled out in words as well as colour, each bar is an `aria-valuetext` progress meter ("3 of 20 turns used"), and only the critical and exhausted levels announce politely. The burndown is a read-only projection: it grants nothing, spends nothing, and cannot extend a budget. Telemetry is local measurement only: it makes no cost, price, or quota claim anywhere.

Each terminal run makes one best-effort append to a local **Run History**: a separate client-only IndexedDB database (`gimpshop-agent-run-history`) holding at most 50 entries with least-recently-ended eviction and a bounded per-entry size. An entry stores the run's redacted receipt, terminal status, telemetry summary, and the operator's own goal text. That goal text is local-only, user-authored text: it is never uploaded, never added to receipts or handoffs, and is deletable — per-entry **Delete** and **Clear All** are confirmed local actions. History failure or unavailability never affects a run: a run whose history append fails still settles normally, and the panel shows a calm unavailable state instead. **Use as New Goal** only drafts the stored goal into the goal field; it starts no run, grants no consent, and mutates nothing.

#### Local Reference Descriptions

The optional **Local Reference Descriptions** disclosure appears after Agent Run's primary preview action. It accepts the active prepared preview, document thumbnails already hydrated from the local Library, local PNG/JPEG/WebP files, and finished outcomes from local Run History. Library versions are not sources. Image magic, encoded dimensions, pixel count, and bounded header traversal are checked before browser decode; browser-display sampling and the exact closed facts grammar are computed locally. A brief admits at most four references, 8 MiB of encoded source in aggregate, and 8 MiB of full decoded RGBA accounting. Overflow refuses the new reference and never evicts an accepted one.

This is a text-only Part A boundary. Reference image bytes, thumbnails, names, paths, and Library identifiers are not added to an Agent Run request. Prior-run worked examples inherit closed outcome assertion numbers only—not the earlier goal, receipt, tools, or provider text. The surface shows plain-language review copy and a separate **Show Exact Goal Text** disclosure. Only **Add This Description to My Goal** appends that exact, editable block through the ordinary goal-change path; it never replaces or truncates existing goal bytes, refuses if the whole result would exceed 2,000 characters, and invalidates any prepared preview and consent just like typing. Review consent separately enumerates live local references, local descriptions that remain in the goal, the pixel boundary, and any separately prepared active-document preview. Part A adds no image role, provider tool, payload field, transport, persistence path, or pixel authority.

#### Provider-Free Local Planner

Agent Run has a second turn source: a deterministic **local planner** (`agentLocalPlanner.ts` / `agentLocalPlannerLexicon.ts`) selected with the **Run source** disclosure, which sits directly below the primary action (nothing may come between the goal box and the current next action, so the selector and the goal helpers are collapsed disclosures beneath it; the summary keeps the effective source readable at a glance). It is the default whenever the Gemini companion is unavailable; otherwise Gemini remains the default. Changing the source invalidates the prepared preview and its review exactly like a goal edit, and a live run never switches sources.

A local run makes **no network request**: the goal, exact preview, observations, journal, and receipts stay in this browser, no `allowRemoteContent` consent claim is ever constructed for it, and its review copy states that nothing leaves the device. It consumes the same budgets as the provider path — 20 turns, four mutations, 12 visual observations, with the same ADR 0025 cost-versus-authority split — and every safety boundary is unchanged: each proposal passes the identical protocol grammar, execution policy, consent, exact preview, human review, checkpoint, and witness machinery, and nothing is auto-approved.

The planner is deliberately narrow. It matches the goal against a closed, whole-word lexicon covering only non-destructive adjustments (exposure, brightness/contrast, vibrance, colour temperature, sharpen) and reversible layer properties (opacity, visibility, blend mode), and plays a bounded observe-when-meaningful → act → verify → complete machine. Image-dependent adjustments use one bounded numeric inspection before one bounded mutation whose every value is read from the goal text (the unchanged execution policy proves numeric parameters against the reviewed goal, so a value the operator never typed can never execute). Exact opacity, visibility, and blend-mode goals instead use the already-bound document-graph property and go directly to ordinary proposal review: whole-composite alpha cannot truthfully witness an active-layer property on a transparent layer or over an opaque backdrop. Every mutation still receives a fresh visual check and terminal proposal. Measured metrics derive machine-checkable expectations only when the measurement is honest (for example, a brighten request predicts a `luminance-p50` increase bounded by the measured headroom) and its no-op refusals. Anything ambiguous, unmatched, destructive, spatial, selection-based, export-related, textual, or cross-document is refused with a coded reason from a closed set — the planner never guesses. Local turns carry no ADR 0009 `intent` narration; their fixed status copy renders only in the distinctly labelled local-planner block, never in the “Agent says” model block. Receipts and Run History identify local runs with the stable `agent-local-planner-v1` model id, and their telemetry records zero provider requests and zero latency samples.

#### Run Legibility, Reversal, And Reuse

These surfaces are local, provider-free, and carry **zero authority**: none of them approves a
proposal, grants consent, mints or extends a budget, skips a checkpoint, or moves the trust dial.
They make a run easier to steer, to read afterwards, and to undo.

**Undo this entire run.** After a run reaches a terminal stage, a confirmed one-gesture revert
returns the document to the revision it had before the run's first edit. That whole-run revert is
checkpoint `0` of the step-level rewind described below — one planner, one port, one control — and
everything this paragraph states about it holds identically at every checkpoint. A pure planner
(`agentRunRollback.ts`) decides whether that is offered at all, and refuses with a stated reason
from a closed set when the document identity, object epoch, generation, or revision has drifted;
when the run's mutation revisions are not a contiguous ascending chain; when History is shallower
than the run; and — most importantly — when **any command was committed after the run's last
edit**, because rolling back would otherwise silently eat an edit of your own. A run that used
`gimpshop.revert_last_agent_change` also refuses, since an in-run revert consumed a native command
instead of pushing one and undo-step counting no longer maps one-to-one. The revert itself is
native Undo, once per proven mutation, so every undone change stays redoable in History. The result
is proven, not assumed: the document is re-read, and a revision that is not exactly the plan's
target renders as **needs attention**, never as success, and is never retried automatically. It is
a human gesture only — no proposal, recipe, procedure, provider response, or allowlist grant can
reach it.

**Save a run as a Procedure.** An accepted run's edits export as a literal `agent-procedure-v3`
document, ready to re-import through the intake's steps pause and run under its normal audit,
binding, preview, and per-mutation review. Targets become symbolic roles — no layer id, name,
index, or handle appears in the output — and scalar arguments are copied verbatim and revalidated
before emission. The title comes from a closed local template: **the goal text is never exported**.
The export is all-or-nothing; if any accepted step cannot be expressed exactly in the V3 language,
the whole export refuses with a coded reason rather than emit a procedure that silently drops a
step. Downloading or copying the JSON is the end of this feature's authority — nothing is
auto-imported and nothing is auto-run.

**Why this step?** Each proposal under review can expand a derived explanation: what the step does,
what it targets, its ADR 0010 operation class, its catalog authority and availability, whether it
is destructive, how it is reversible, whether review will be deferred under the active dial and
allowlist **and why**, and — when the proposal carries an expectation — which metrics will score it.
Every field is read from an authoritative source (the capability catalog, the trust policy's own
`evaluateAgentProposalReviewV1`, the outcome-assertion metric vocabulary) rather than restated, so
it cannot drift. It contains **no model text**: the proposal's `intent` and `expectation` prose
never enter it, only the structured expectation's metric names.

**Goal preflight.** Before consent and a turn are spent, the goal box reports whether the goal
looks like Agent Run work, needs a step from you, is manual-only, is too vague, or reads as an
instruction to the model rather than a goal — naming the capabilities it matched with their
availability and authority straight from the catalog. It also consults the local planner's own
lexicon, so a goal the provider-free planner can execute is never reported as matching nothing.
The verdict is **advisory only**: it cannot block a run, alter consent, or change what is sent, and
`likely-supported` is worded as a guess rather than a promise. Starter drafts and locally stored
recent goals sit in a collapsed disclosure below the primary action; both only ever write draft
text into the goal box.

**Budget burndown.** The run meter reports each budgeted resource — turns, edits, visual
observations — as a meter with an `ample → tightening → critical → exhausted` reading derived from
named exported thresholds, alongside provider request count and latency. Pressure is always spelled
out in words, not signalled by colour alone, and every meter carries an accessible value text.
Clamping is pessimistic: corrupt or out-of-range input renders as no headroom rather than room to
spend. It deliberately reports **no token, cost, or quota estimate** — the client never observes
provider token usage, and a fabricated number on a screen people trust is worse than none.

**Replay, compare, and insights.** A stored run can be stepped through frame by frame from Run
History (keyboard: ←/→, Home/End, PageUp/PageDown across turn boundaries). Because receipts carry
no pixels, this is a metric-and-event replay, not an image replay. Two stored runs can be compared
on aligned axes — terminal status, turns, edits, mutation authority, observations, elapsed,
provider requests and latency — plus a bounded alignment of their journals; each axis carries its
own direction, and anything that would be misleading to rank reports `not-comparable`. Because
receipts carry no document identity, a comparison is of **run shape, not of the same image**, and
says so. The history ledger also aggregates into per-tool accept/reject/fail counts, stop-reason
distribution, an effort histogram, and latency computed only over runs that actually dispatched a
provider request, so provider-free local runs cannot skew it. All of this is read from the existing
device-only history database and **never leaves the browser**.

**Keyboard and narration.** The run surface has a documented keymap for approve, revise, stop,
prepare preview, feedback, and the cheat sheet itself, opened with `?`. The cheat sheet is rendered
from the keymap table, so a shortcut that exists but is undocumented is impossible by construction.
Shortcuts never fire while focus is in a text input, textarea, select, or contenteditable, while a
modal owns focus, or during IME composition. One polite live region announces enum-driven stage and
verdict transitions; it never announces model text.

**Rewind to a checkpoint.** A finished run's proven edits also form checkpoints you can return to
individually. A run commits at most four edits, so it has at most five checkpoints — checkpoint `i`
is "the document after the first `i` edits". Choosing one presses native Undo exactly `N - i` times;
the earlier edits are kept and every undone edit stays redoable in History. Checkpoint `0` is the
whole-run revert above and is literally the same code path; the checkpoint the document is already
at refuses rather than offering a press that would do nothing. **Every fence in the previous
paragraph still applies at every checkpoint, unchanged** — in particular, one edit of your own
committed after the run withdraws the offer at *every* index, partial ones included: a partial
rewind may never eat a foreign command. Each rewind is still two explicit presses, a reveal and a
confirmation that names the exact step count and target revision, with no timers, no auto-confirm,
and no retry of an unverified outcome. No proposal, recipe, procedure, provider response, or
allowlist grant can reach it, and no rewind tool exists in the proposal grammar.

The offer also survives the Automation panel being collapsed and re-expanded, which unmounts the
run workspace and is what silently destroys the offer otherwise. A bounded **checkpoint ledger** is
stored on the run's existing local-only history row: a per-page-session random id, the document id,
an integer publication generation, and per checkpoint an action id, a tool name from the closed tool
vocabulary, two revision integers, and a locally minted history-command id. Nothing else — **no goal
text, pixels, layer or file paths, command labels, provider output, `intent`, or `expectation`** —
and nothing from it enters a receipt, a provider request, or any network call. Rows written before
this feature decode unchanged and simply offer no rewind.

A restored offer is proven, not assumed, and its proof is deliberately **weaker** than the live one,
which compares the exact document object: it cannot, so it stands on the page-session id, the
document id, the publication generation, and the minted ids of the commands History would actually
undo. Any mismatch refuses with a stated reason instead of acting. The scope is therefore honest:
what survives is panel collapse, workspace unmount, and document-tab switches **within one page
session**. A **page reload does not**, and does not pretend to — history commands are closures over
GPU resources and are never serialized, so a reloaded page has an empty undo stack, and the stored
ledger refuses as a foreign page session (or as commands History no longer holds) rather than
disappearing silently or acting on the wrong ones. After a proven rewind the stored ledger is
truncated to the checkpoints that remain, so a later, deeper rewind re-proves through the same path.
#### Plan Mode: Approve An Ordered Plan Once

[ADR 0013](adr/0013-agent-plan-mode.md) adds a sixth closed proposal kind, `plan-proposal`, so the agent can describe an ordered run **before** it changes anything and the operator can approve that description once. A plan is two to four steps, and each step is only a canonical tool plus whether it acts on the whole document, the active layer, or nothing — there is no free text, handle, coordinate, parameter, or identifier anywhere in a plan, so a plan is structurally incapable of naming a target or a treatment.

**Plan Mode** is armed by an explicit toggle beside the goal box, default off. Arming grants nothing and starts nothing; with it off, a plan is refused with a coded local reason before any review surface exists. Approving a plan mints no turns, no mutations, and no visual observations, does not satisfy the segment consent, and skips no checkpoint, witness, execution-policy proof, or post-mutation visual-evidence requirement. It changes **when the human looks**, and only for steps the session allowlist above already permits to be looked at later: a step is deferrable only if its operation class is `inspect-document`, `non-destructive-effects`, or `layer-properties`, which makes exactly six of the sixteen tools plan-eligible. Deferral also requires the trust dial to sit at **Review At Milestones** — a plan refines that dial and never overrides it — and deferred steps join the existing **Milestone review** list, so nothing is skipped. Every step a plan can defer is a step a class grant could already have deferred; the plan additionally constrains the tool, the target, the order, and the count.

Anything outside that envelope refuses the **whole** plan at plan review, before any mutation turn is spent, rather than trimming it to the permitted prefix: a forbidden class, a class the tighten-only policy blocks or asks about, a plan that does not fit the remaining budget, a plan proposed when Plan Mode is off, a second plan in one run, or a dial that is not at milestones. The budget arithmetic is conservative integer maths that charges one verify turn per mutation step; on a fresh run it is the four-mutation authority budget, not the turn budget, that caps how many mutation steps a plan may carry. The policy above stays a **leading guard** on the whole composition, so a Block or an Ask the operator can see always wins over an approved plan.

After approval the run holds an in-memory cursor. Visual checks are always permitted and never advance it; local region reviews and finishes pause through the ordinary path; a reported capability gap tears the plan down; and any proposal that does not match the cursor's tool and target tears it down as `plan-drift`. Teardown means one thing only: the plan stops relieving anything and the run returns to reviewing every change. The drifted proposal is still reviewed through the ordinary pause, the run is not aborted, nothing is undone, and no budget is refunded or spent.

**Plan Mode adds nothing to an un-armed run's requests.** The plan function `gimpshop_propose_plan` is defined with a closed schema that enumerates only the plan-eligible tools, and it is declared on exactly one turn: the **first turn of a run whose operator armed the toggle**. The two instruction sentences that teach it ride the declaration, so a turn without the declaration cannot send a plan sentence. Every turn of an un-armed run, and every turn after the first of an armed run, sends the identical fixed declaration set and instructions — arming Plan Mode changes nothing about them. On the one armed first turn the declaration is appended only into spare capacity under the twenty-declaration cap (ADR 0032) — nothing is removed, reordered, or crowded out; the fixed goal-independent set leaves that room by design. Since ADR 0034 a plan step may additionally reference a closed shipped-preset id, whose system-shipped values are resolved harness-side and displayed concretely on the plan card before approval.

On the local-companion route, the arming gesture reaches the companion as a single request header (`x-gimpshop-agent-plan-armed`, set only when armed, the same shape the evaluation-scenario header already uses) and never as a request field: the POST body is identical whether or not Plan Mode is armed, and the arming bit is never serialized toward the provider, into the journal, or into a receipt. The header grants nothing on its own — it only decides whether the provider is *offered* a way to describe a plan, and the browser independently re-checks the operator's toggle, the first turn, and the zero-mutation precondition before any review card exists. A `propose_plan` call returned on a turn that did not declare it is refused outright, because a returned call name is only collapsed into a plan when the plan function was actually declared on that turn. The canonical tool list is unchanged at sixteen names, so the provider-visible journal vocabulary does not grow.

A plan is also only ever admitted **before the run changes anything**: it must arrive on turn one of the run with no mutation yet consumed, or it is refused with a coded reason and no review card is built. Plan state is in-tab only, scoped to one document and one run, ages out after 30 minutes, and is never persisted; **no receipt field was added** — a plan digest has few enough preimages to enumerate, so it would be a reversible encoding of the approved plan rather than a redaction.

### Local Review Additions And Bounded Handoffs

These additions are for an operator who has an open local document and wants a faster review workflow without giving an agent new execution authority. They are local browser features unless a section explicitly says otherwise. Agent Run availability remains governed by `GIMPSHOP_AGENT_RUNS`; none of these additions makes a provider request by itself.

**Local Segmentation Mask** appears in **Local Region Treatment** after the exact source preview is ready. Choose **Subject**, **Background**, **Skin**, or the clearly marked experimental **Sky Estimate**, then choose **Generate Candidate** and inspect the overlay. The bundled LiteRT model runs in the browser from a same-origin asset; source pixels, model inputs, logits, candidates, and accepted masks do not go to a provider. **Use This Mask** is an explicit, one-use local acceptance for the current document/source/revision/generation binding. It replaces manual rectangles only for the next local preview; manual rectangles remain available if the candidate is unsuitable or local inference fails.

Background is intentionally narrower: only an opaque, accepted **Background** handle can enter the reviewed **Regional Blur V4** path. V4 retains the accepted subject mask, applies its binary complement only during that reviewed blur, and records the stored-subject and applied-complement provenance without exporting mask bytes. It cannot authorize Content-Aware Fill or Opaque Cover, cannot become a general selection, and remains cosmetic rather than secure redaction. Its optional JSON receipt is `regional-blur-background.spatial-treatment-receipt.json`. A changed target, source, revision, or treatment invalidates the candidate/acceptance and requires a new review.

The local segmentation model is `selfie_multiclass_256x256.tflite`; LiteRT runtime pairs are served from `/litert-wasm/`. A device selects one compatible pair on first use. Asset sizes, cache persistence, storage use, and transfer remain browser- and build-dependent, so use the emitted artifact or [`src/assets/models/README.md`](../src/assets/models/README.md) when an exact value matters. This route does not make a provider image request, and it makes no quality, accuracy, fitness, or compatibility guarantee.

**Compare Local Opacity Candidates** currently renders two to six bounded variants of the active layer's opacity only (at most 512 px per edge and 1,000,000 total preview bytes) in disposable, reverted local branches. An optional suggested ordering is advisory only. Select one thumbnail, then choose **Apply Selected**; that consumes the selection and runs one fresh, revision-checked, reversible active-layer-opacity command. The previews neither mutate the document nor become a provider proposal.

**Output Review** is a human-owned local handoff. First declare one bounded filename pattern, format, scope, scale, quality, background, pixel limit, encoded-byte limit, and a count of one to eight artifacts; then prepare and review the exact local previews, approve local encoding, review the prepared encoded artifacts, and finally choose **Request Browser Download** once for that bounded batch. The resulting grant is bound to the current document/revision/generation and is consumed once. Browser download destination and final persistence remain controlled by the browser and person; a requested or uncertain download is never automatically retried and is not proof the files were saved. The same surface can **Place Embedded Copy** after source and target review: it copies pixels into the target as a reversible layer placement, retaining no path, file handle, or live source link.

**Procedure Skill Library** saves a parser-admitted `agent-procedure-v3` source as a local, versioned skill with declared scalar slots. A fully finished, settled Agent Run may save only the recorder's admitted source document through the same bounded local store; its ledger, goal, provider text, runtime identities, bindings, preview, consent, and authority are never persisted. The person supplies the lineage name, and the database allocates the next immutable version atomically across tabs without overwriting. **Review Saved Skill** is a separate gesture: an opaque one-use locator causes the destination to reload and digest-verify the durable row, then re-admit it with empty role bindings. Loading substitutes only declared values; normal schedule acknowledgement, exact preview, one-use activation, and mutation review still apply. Saving, loading, exporting source, or deleting a local version does not execute a procedure. The local memory store is bounded; deleting a version also removes its derived local outcomes. A settled, human-accepted skill run records a privacy-safe outcome with that skill's immutable version lineage; an uncertain, reverted, incomplete, or unaccepted run cannot.

**Provenance manifest and import review.** Alongside **Export Source**, **Export with Provenance** downloads a `*.procedure-envelope.json` wrapping the same admitted source with a computed provenance manifest and source digest — the tools it calls, its ADR 0010 capability classes, its parameter ranges, its worst-case mutation/inspection/assertion/review bounds, and the exact human-authored strings it carries (procedure title, role labels, target-set labels, and step titles; the export never strips or redacts them, since doing so would both break the digest's tamper-evidence and make the import unreviewable). On import, the Reviewed Procedure V3 workspace unwraps a recognized envelope behind its existing byte fence and admits the inner source through the unchanged versioned-admission dispatcher, passing the envelope's digest as its existing `expectedDigest` check — an edit made after the digest was minted is rejected as `digest-mismatch`. A collapsed disclosure above role binding then shows the manifest recomputed from the admitted procedure (never the file's own claim, which is only compared and named if it differs) alongside each used capability class's state in the importer's own local operation policy. That comparison is **advisory only** — it does not gate, defer, or grant anything, and the V3 workspace's own per-mutation review remains the only gate — and an unreadable local policy is shown as such, never as a silent "no gaps". A matching digest proves only that bytes have not changed since it was computed; nothing here signs, verifies, or identifies an author.

**Full Project Request** can locally rank up to three verified saved Procedure Skills against the typed goal. Choosing one is still only local. The optional companion request contains the goal and an anonymous structural summary of the selected skill's bounded scalar slots—never its name, source, role names, document identity, pixels, preview, binding, consent, or authority. After the person reviews any returned scalar assignments, a one-use local handoff starts a fresh V3 admission; roles, any schedule acknowledgement, and an exact preview must be newly reviewed before execution.

At every eligible safe boundary, Agent Run automatically writes a compare-and-swap-protected local Jobs checkpoint; **Save Checkpoint to Jobs** remains an optional manual request. The checkpoint is deliberately a privacy-safe status/journal projection with `executionAuthority: none`. An explicit resume restores zero authority: after reload, the foreground Agent Run must recheck the current document and complete the checkpoint's required recovery phase—source reopen, role rebind when applicable, or a fresh exact preview/review; an uncertain settlement enters recovery-required quarantine. A checkpoint cannot resume a provider turn, restore consent, reuse an export/copy grant, or authorize an edit.

**Optional Local Outcome Memory** records only opt-in, typed successful-outcome exemplars for local ranking. Choosing **Keep Result** can record an eligible closed Agent Run outcome only after a human accepts a complete, proven-settled result. It excludes goal/prompt text, pixels, previews, paths, names, runtime identities, raw receipts, and provider output; exemplars expire after 90 days. At most three matching exemplars can be projected to a provider, and that projection contains only closed task/action classifications, allowlisted scalar parameters, and coarse proof bands—not identities, exact counts, timestamps, or lineage. Memory is advisory planning context, never execution or consent authority.

**Agent Run Conversation** is a local presentation of the reviewed goal, predicted steps, exact preview/result cards, capability gaps, and safe receipt status. Apart from the bounded, sanitized, explicitly labeled **Agent says** narration line described above, it displays no provider transcript or hidden reasoning. An interrupted or hydrated conversation is forced to **Needs Fresh Review**: approve/start-over/keep/revert/undo controls stay unavailable until a new reviewed segment is prepared. The **Session Review Trust Dial** is also presentation policy, not a permission: **Review Every Change** remains available; **Review At Milestones** is available with an exact locally compiled Procedure M schedule (still at most four checked-local mutations between reviews) or with at least one active session allowlist grant per [ADR 0010](adr/0010-session-operation-allowlists.md); **Review Destructive Only** is unavailable. Changing the dial clears previews, consent, and unused grants.

Finally, the **Capability Gallery** is discovery, not a command palette. It separates **Available Now**, **Needs Your Input**, and **Not Yet Automated** starters; its cards expose the required human target/review and current availability rather than implying a future capability can run. A starter may draft a bounded goal or open a typed local handoff, but it never carries document handles, masks, file destinations, or execution authority. Selecting an available starter closes the gallery and returns focus to the newly revealed goal or handoff; unavailable and not-yet-automated starters stay inert with an explicit reason.

The compile-time-gated top-bar **Open Ask** shortcut opens and focuses **Ask**; this surface is reached from there through **Advanced Details ▸ End Ask & Open Agent Run**. The outer landmark is named **Interactive Agent Run**, distinguishing it from the nested conversation presentation. The gate is `GIMPSHOP_AGENT_RUNS`: the surface and its entry points ship in every build unless that variable is set to `0`, which removes them from the standalone, hosted and agentic artifacts alike.

The output starters open only their matching human-owned handoff: **Export A Reviewed Run** opens the export declaration, while **Place An Embedded Document Copy** opens source selection and copy review. Their controls use 44 CSS-pixel minimum targets, status updates are announced, and the review paths make recovery explicit: **Revise Declaration** clears an export approval before another local review, **Discard Prepared Export** releases prepared local artifact handles, and **Choose Different Source** clears a copy review. A requested browser download remains a request only; GIMPshop Web cannot confirm filesystem persistence.

#### Direct Spatial Handoff

Recognized spatial goals—including “remove all red logos or text from the background”—never reach the companion or consent: the run **pauses in place** into **Local Region Treatment**, hosted inside Agent Run as the region pause ([ADR 0088](adr/0088-one-agent-surface.md)). The run's identity, counters, and grant survive the pause, which spends no turn, request, observation, or mutation attempt; settling it resumes the run and cancelling it returns to the run with nothing settled. The pause captures the current editor state as a fresh Library snapshot, including for a document already linked to a project. For a selected project with Cloud backup already enabled, backup is attempted asynchronously after capture; neither capture nor the pause claims that upload completed. A newly created review project stays local. At capture, the pause stages the current edited workspace goal, never a goal retained from an earlier terminal run. The exact reviewed goal remains visible up to 2,000 characters. Only a normalized goal of at most 512 characters can prefill the optional region-suggestion query; longer goals show an explanation and are neither truncated nor sent as that query.

The pause transfers no region, mask, treatment, preview, consent, approval, provider output, or execution authority. Optional Gemini region rectangles are individually added as human drafts. The person selects **Content-Aware Fill**, **Opaque Cover**, or **Regional Blur**, then reviews and approves the exact local result; Gemini never selects the treatment or executes it. See [ADR 0004](adr/0004-agent-runs.md) for the architecture and recovery decision.

The former keyless Agent Run browser suite used a private local development server and a mocked companion. Its mounted checks exercised reviewed proposals, preview and review pauses, layer authoring, portable looks, receipts, and closed refusals. The suite was removed on 2026-11-21. See [browser verification](agents/e2e-discipline.md) for current UI checks.

Narrow live evidence also exists: a Keychain-backed isolated `gemini-3.6-flash` / `agentic-reasoning-v1` Agent Run completed two TURN POSTs with HTTP 200. Turn one made a document-scoped `inspect_image` request for luminance percentiles and channel means without a mutation; turn two carried one protocol-validated bounded numeric read result and added the exact non-destructive document exposure adjustment `exposure: 0.35`, `blackLevel: 0.02`. It advanced revision 1 → 2 and Undo 0 → 1, then required a fresh unchecked review with no third request. The captured numeric values were intentionally redacted, so this is not a numeric-quality claim. A separate authorized V3 text canary made one provider-backed `gemini-3.6-flash` turn for the exact natural goal `Add a text layer “Fresh” in white at font size 48.` On its 1448 × 1086 document, it produced canonical `#ffffff` at deterministic local `x=116`, `y=413`, revision 1 → 2, and history 0 → 1, then paused at a fresh unchecked review. Native Undo and Redo restored the exact text states; the composite differed at 1,641 pixels and no browser errors were recorded. Its redacted evidence is `ai-treatment-runs/agentic-harness-live/canary-20260729T-live-text-v3-policy/`, report SHA-256 `04d111694288bc306feb4ef94e5092a9252d8a6ca06d4f64991e5d5a6b86f579`. Earlier narrow denoise and layer-properties canaries also recorded local witnessed edits. These do not prove broad text quality, price/cost, availability, deployment, or spatial-removal behavior.

**Check Connection** and **Recheck Connection** are draft-safe, provider-free readiness checks. They preserve the current goal, chosen target, prepared preview, and consent while status recovers. A missing preview is an explicit local state: its target may remain batch-eligible, but cannot become the planning target until preview bytes exist.

The companion has a closed safe failure taxonomy for cancellation, timeout, provider availability/request failure, rate limiting, malformed activity, and invalid plans. It accepts at most a 2.5 MiB request body, preserves Node 26 request liveness after a fully read request body, and keeps timeout/cancel/provider errors typed. These boundaries do not retry, substitute, or turn an ambiguous provider outcome into a success.

**Fast Plan** (the default) routes to `gemini-4-carbon` with low thinking, a maximum of three provider rounds, and a 2,048-token per-provider-round output cap for straightforward, lower-cost visual direction. **Detailed Plan** routes to `gemini-4-carbon` with medium thinking, a maximum of six provider rounds, and an 8,192-token per-provider-round output cap when subtle example matching or a complex multi-step outcome needs more deliberation. Each route card shows those exact configured values before selection. Detailed is an explicit user choice, never an automatic escalation; there is no model fallback. These are current local routing metadata, not a permanent public model promise: Gemini model IDs, capabilities, availability, and prices can change. The browser can select only these named profiles; it cannot supply a model ID, provider URL, or credential.

Immediately before **Send to Gemini & Review Plan**, the compact, keyboard-accessible **Gemini Request Preflight** restates the selected route and its configured model, thinking level, provider-round ceiling, and per-provider-round output-token cap. It also lists the exact prepared provider image roles and count, names the **Planning Preview + Canary** target, states the local rollout count, and repeats the boundary: a valid plan stops at **Treatment Plan Ready**; **Run 1 Disposable Local Canary** is a later explicit local action and makes no provider request; after explicit approval of fresh, plan-bound canary evidence, each selected target receives one local render/export attempt for one new flattened PNG. An attempt can skip or fail, and originals remain unchanged. Its transfer state distinguishes reviewed bytes still local from bytes sent or possibly sent by an earlier attempt, and its preview jump returns to the exact gridded derivatives. Opening or reviewing this preflight is local only: it does not select a profile, contact Gemini, consume consent, or promise cost, quality, or a valid plan.

The browser never receives a provider key or provider endpoint, and no browser CSP projection permits a provider connection. The opt-in Interactions canary uses `store: false`; that is a project-logging control, **not** a blanket zero-data-retention promise. The companion does not enable provider storage, caching, Files API, or stateful interactions. Static and production builds instead support **Run an Imported Treatment Plan**. Standard plans remain portable artifact v2. Artifact v3 has one fixed phase order: optional leading resize; zero or more safe whole-image photo actions; optional one exact audited built-in look *after* all photo actions; zero or more trailing fixed text layers; then exactly one fixed `ai-treatment` PNG export. Any v3 text step requires the leading resize. A v2 plan without resize may use text only for same-size snapshot-backed selections; handle-backed or heterogeneous targets must normalize with resize. Text coordinates are exact in-bounds integers, and nonblank whitespace is preserved. Its exact versioned look snapshot and canonical policy fingerprint are part of the artifact and its review identity; imported v3 plans must match the local audited policy, never a mutable preset registry or provider-authored adjustment nodes. V3 rejects a late resize, photo action after a look, photo action/look after text, more than one look, unknown fields, mismatched fingerprints, credentials, provider responses, pixel/data-URL values, and unsafe or unresolved steps. Treatment resize dimensions are bounded, and the export is fixed to one unscaled PNG with the `ai-treatment` suffix. Its FNV fingerprint is a deterministic correlation and accidental-change check, not cryptographic authentication; the disposable canary and explicit approval remain the trust boundary. **Download Plan JSON** writes that same validated plan for review or transfer.

Capability routing gives each task the minimum schema and authority it needs. The generic automation surface starts every round with seven gateways plus read-only `describe_tool` and the validated `invoke_tool` router. It can still reach all 19 canonical tools without resending their full schemas: `describe_tool` returns one exact omitted contract, then `invoke_tool` accepts that canonical advertised tool name and object arguments—not raw Agent Command JSON. The full catalog remains available for explicit manifest consumers. A semantic four-call flow completes, invalid correction reports `ok: false`, a missing Gemini key fails closed without a vendor switch, and project-batch schema output records its durable receipt/idempotency boundary.

AI Treatment is different: every image-bearing planning round exposes exactly two private proposal outcomes—`gimpshop.apply_recipe` with a flat DTO or `gimpshop.report_capability_gap`. It cannot discover, invoke, or route to the generic editor-command catalog, and neither outcome has mutation authority. The recipe DTO has only `resizeSteps`, `photoActionIds`, `lookPresetIds`, and `textLayers`; GIMPshop Web supplies recipe identity, the product-cleanup loop, fixed phase discriminators/order, and the final PNG export before strict canonical recipe and artifact validation. Fast uses its 2,048-token/three-round budget; Detailed uses its 8,192-token/six-round budget. Any off-profile call, plain-text success, fallback, or substitution fails closed before Agent Command conversion or execution. A valid strict recipe proposal ends the consented planning attempt at **Treatment Plan Ready**, where the current plan, eligible **Planning Receipt**, and applicable **Plan Changes** are reviewable. It does not run a canary or mutate the editor or **Jobs**. The separate **Run 1 Disposable Local Canary** action is local and provider-free; approval still requires fresh evidence bound to that exact plan.

For a local-companion plan at **Treatment Plan Ready**, **Review Decision** asks: “Does this plan match the requested result, constraints, and step order?” Choose **Revise Request** to return to the preserved draft and exact previews. Beside the request, the restored-draft notice says, “Draft restored. Update the request, then review the exact previews and confirm fresh consent before sending again.” Its visible local-only boundary says: “Revise Request stayed local. It sent nothing, ran no canary, and changed neither the editor, Library, nor Jobs.” This revokes the current plan, canary, and approval authority, retains only a local comparison baseline, and requires fresh one-attempt consent before a later send. Until a new attempt, the retained audit is collapsed and relabelled **Previous Attempt Activity** with: “This plan was discarded. Nothing ran locally.” If that later valid plan differs, the baseline supports the advisory **Plan Changes** review; it grants no authority. Imported plans do not expose this revision route and continue to use plan replacement/import controls.

Gemini GenerateContent rejected the exact required/`ANY` function schema with a 400 for schema complexity during a live probe. The same exact schema succeeded with provider `AUTO`, so AI Treatment uses `AUTO` for transport compatibility while the local closed-outcome gate still requires an exact recipe or capability gap. Generic automation keeps its required-to-`ANY` mapping. See Google’s [function-calling guide](https://ai.google.dev/gemini-api/docs/function-calling).

### Current Project Automation

#### Interactions Transport Canary

The established local transport remains Gemini `generateContent`. An operator may opt into the stateless Interactions REST canary only by setting `GIMPSHOP_GEMINI_TRANSPORT=interactions` before starting the local companion. It POSTs to `/v1beta/interactions` with `store: false` on every round, no `previous_interaction_id`, and no background mode. Stateless continuation replays the required user input, model/thought/function steps, and function result using the exact provider call IDs. The companion accepts one treatment function call only; malformed or multiple calls are rejected before they can be treated as a plan.

Unset or `GIMPSHOP_GEMINI_TRANSPORT=generate-content` explicitly preserves the established transport. There is no automatic fallback between transports: choose `generate-content` to roll the canary back, then restart the local companion. The browser cannot select this flag, see the transport, or receive an interaction ID. No live, key-gated Interactions canary has been recorded, so this is an opt-in local transport path rather than a default promotion or provider-availability claim. See Google’s [Interactions overview](https://ai.google.dev/gemini-api/docs/interactions-overview), [function-calling guide](https://ai.google.dev/gemini-api/docs/function-calling), and [thought-signatures guide](https://ai.google.dev/gemini-api/docs/thought-signatures).

Approved project execution is intentionally narrower than model discovery: it canonicalizes the proposal into one strict immutable recipe, not a replayable raw 19-tool transcript. The v3 compound grammar is phase-ordered: optional one `resize-canvas` first; zero or more safe whole-image photo actions; optional one frozen audited built-in look after all photo actions; zero or more `add-text-layer` steps last among mutations; then exactly one final PNG export with the `ai-treatment` suffix. GIMPshop Web, not the provider, supplies the complete audited adjustment stack for every built-in look; the provider may select only its closed ID and never authors preset parameters. Every v3 text step requires that normalizing leading resize; a v2 no-resize text plan is only valid for same-size snapshot-backed selections. Text positions are exact in-bounds integers and nonblank whitespace is retained. It rejects a late resize, photo action after a look, photo action/look after text, multiple or custom looks, `content-aware-fill`, `extract-palette`, `match-color-to-below`, workspace, UI, color, and note steps. An unsupported goal returns a capability gap and must be adjusted or handled with a recipe. A generated or imported plan cannot mutate a project: every execution passes the strict validator, renders a complete local step audit, produces one disposable canary, waits for human approval, and only then becomes a durable local job.

This planning route does not render, upload, or return a generated image. In particular, GIMPshop Web does not currently implement Nano Banana or another image-generation/editing model. The grid is planning context only; it is not an edit mask, a canvas overlay, or an instruction to reproduce the grid. The future image-generation boundary is recorded in [ADR 0003](adr/0003-ai-treatment-model-orchestration.md).

### Canary, Approval, And Durable Rollout

At **Treatment Plan Ready**, review the current plan, eligible **Planning Receipt**, and applicable **Plan Changes** before choosing **Run 1 Disposable Local Canary**. That action is local: it does not contact Gemini, approve the plan, or queue the rollout. It runs one selected target as a disposable, in-memory canary: it captures before/after previews, does not save a project document, download a file, or persist a result. The canary is discarded. Reviewed canaries and approved target runs hold the shared execution lock while a private transition barrier protects source capture and transient decoding; they then acquire strict, lease-scoped document-mutation authority before any recipe mutation or reviewed capture. The exact unforgeable authority is passed only through audited recipe mutations, rechecked immediately before GPU resource work, and never serialized into a recipe, event, report, receipt, job, or IndexedDB. A tokenless, foreign, released, or quarantined mutation fails before it can become a reviewed export; generic reverted-variant runs retain their separate permissive compatibility path. This is document isolation, not a claim that every workspace-only preference is rolled back. For **Match a Before & After**, review groups the full pair (**Original → Desired Result**) separately from **Canary Before → Canary Result**, so the intended treatment and its result can be judged together. Plan-ready and review surfaces include the complete local step audit in execution order; a frozen look names its operations and makes clear that the render is non-destructive only during processing. Each successful result is a flattened PNG copy. **Approve & Queue N Targets** revalidates the exact plan and project, then requires fresh canary evidence bound to that plan before it queues the selected targets as a durable local project job; completed reports, rather than the approval button, state the actual export and skip counts. The reviewed canary ref is required for every source kind, so a missing or corrupt saved-snapshot reconstruction aborts before any later target can run. For handle-backed originals, the local approval binds a SHA-256 exact-byte v2 witness to the canary source and stores v2 witnesses in the local job. The worker rechecks each witness before opening the exact `File` instance it will use; a changed approved-canary source aborts the batch before any treatment, while any other changed handle is skipped and reported. No path, handle, tile id, or pixel data enters this witness. Snapshot behavior is unchanged; legacy metadata-only handle jobs fail closed and must be reviewed again. Durable lease checkpoints fence slow work and the post-encode download before their side effects.

A Local Gemini companion makes the consented plan; **Run 1 Disposable Local Canary** then produces the separate local evidence before approval. The browser reuses that approved frozen recipe locally for every selected target and does **not** call the provider per target. It materializes and runs one target at a time, so this is serial editor work rather than parallel rendering. Each successful result is one new PNG export and originals remain unchanged. Source permission, changed or skipped items, exports, and other execution outcomes appear in **Jobs** and its report.

This is an explicit approval boundary: changing the goal, selection, plan, or project revision requires a fresh canary. It is not an automatic visual-verification system; a human still reviews the disposable comparison before authorizing rollout. The deterministic local E2E journey covers the visible intent UI, strict-plan import, real disposable canary, and durable job handoff. It does not make a live Gemini call.

**Cancel Planning** stops waiting for the local planner and discards any late result from that request. It cannot retract a goal or gridded derivative that was already sent upstream. Once the local disposable canary has started, it is allowed to finish; it has no durable project mutation, and the remaining targets stay held for review.

In AI Treatment plan-ready and canary-review states, **Import Another Gemini Plan** admits another valid local plan for comparison. When a current AI Treatment plan has a prior plan for the same local project review, **Plan Changes** compares only safe counts and allowlisted step labels. It reports added, removed, reordered, or replaced reviewed steps plus target/source aggregates, whether the plan origin changed, and prompt mode/planning effort. Prompt mode and planning effort are shown as unknown when one or both plans were imported. The first plan has no comparison card. The card is local review only: it is not approval, does not copy or download an artifact, and cannot contact a provider, queue **Jobs**, or execute work. A valid reimport starts fresh review and revokes any prior canary evidence, even when the plan content is identical; a fresh disposable canary is required before a later rollout.

### Durable Planner Provenance

An approved AI Treatment job retains only bounded `plannerProvenance` metadata: the reported provider and model, planner role (**Fast Plan**, **Detailed Plan**, or unknown), internal intent category (example, free-form, or unknown), local/imported plan source, artifact plan time, and the portable plan's FNV correlation fingerprint. Local-companion plans may additionally retain the sanitized final planning receipt: thinking level, maximum rounds/output tokens, observed validated round, and fixed **plan validated** stage. **Jobs** labels this **Unverified Reported Planner** and shows the route/model, that receipt when present, and the validated frozen recipe audit. It never stores or shows chain-of-thought, raw prompt/response content, credentials, image bytes, or local image names. Imported and legacy plans truthfully omit the receipt. This is useful for local review and correlation only; it is neither provider authentication nor execution authority.

For an eligible local-companion plan, AI Treatment offers one copy/downloadable **Planning Receipt** as soon as the plan is ready and again during canary review, before approval; after queueing, **Jobs** offers the same reviewed-plan receipt. Its source is labelled local companion and its verification is **Unverified Reported Planner**. It retains only the reported route/model/role and safe planning activity; it intentionally says actual usage is unavailable and omits the goal, tool arguments, provider response IDs/output, reasoning, images, credentials, project/job/target identity, and plan fingerprint. The receipt is a local correlation handoff, not a billing record, provider attestation, or authority to queue, retry, or execute work.

Inside a Job’s **Model Activity**, **Copy Model Activity** appears only when safe activity is available. It copies exactly four deterministic, allowlisted lines: planner; bounded observed activity, or the explicit unavailable state; frozen recipe; and replay plus safety. Receipt-backed planner/route text comes only from a validated local planning receipt. Imported, legacy, rejected, and no-receipt records use fixed unverified/unavailable text and do not echo unverified provider/model labels or activity. The local descriptive payload omits goals, prompts, tool arguments, raw provider output, response IDs, project/target/job IDs, fingerprints, pixels, and credentials. Copying changes no job authority, status, or control; fixed success confirms a local copy without authority change, and fixed failure directs the person to select the safe summary in **Model Activity** instead. It is not provider attestation, a live-provider result, or deployment evidence.

Before queueing, the durable AI projection always replaces model-provided recipe identity and narration. Its job name has only closed mutation categories (for example, a built-in photo-action label, **Text**, **Resize**, or **Look**) plus an eight-character plan marker; it never uses a raw goal, document title, filename, text content, recipe narration, provider, or model. Its id, description, and tags also become neutral approved-treatment values. It preserves the reviewed executable steps, including explicitly requested text-layer content, so the approved work—not planner prose—replays. The job ledger does not copy the raw goal or prompt, example names or contents, thumbnails/pixels, source bytes, provider responses, endpoints, or credentials. The portable-plan FNV fingerprint and the queue plan fingerprint are distinct correlation markers: neither is cryptographic authentication, and neither authorizes a retry or an edit. Provenance does not change the portable artifact contract: standard plans remain v2, and compound v3 plans retain their reviewed frozen look snapshot when one is present.

The local `gimpshop-automation-jobs` IndexedDB ledger now opens at version 3. New project batches create metadata-only `jobItems` records keyed by job and target order, while the job holds a small target-count/checkpoint summary. This is the durable authority for resume; events are audit only. V1/V2 rows remain readable but do not acquire a synthetic target ledger. As with IndexedDB versioning generally, an older binary cannot open the newer versioned ledger and fails instead of interpreting a record it does not understand; refresh to a compatible build rather than attempting a downgrade.

### Jobs: Target Boundaries, Queue, And Safe Activity

**Jobs** displays target-level progress, processed/exported/skipped counts, stored FIFO queue position, and (after at least one completed target) observed serial targets-per-minute plus an estimated remaining time. A stored position is record order, not a claim-order promise: the runner may skip a future-floored record and start a later eligible record first. The rate uses active attempt time only; it excludes queue waits and voluntary pauses and does not promise provider latency, parallelism, or a future completion time. **Needs Attention** covers paused, interrupted, failed, and uncertain-cancelled records. **Mark Reviewed** acknowledges attention without changing their status, warnings, reports, target-results CSV, receipts, or artifacts; the records remain in **History**. **Review Project** is available only when the project still exists.

A queued job may carry one durable local not-before floor. The coordinator omits it until that time and the claim transaction rechecks the same floor, so a stale queue listing cannot start it early. **Jobs** phrases the value as **Starts no earlier than…** and offers **Start Now** to clear it; it never promises an exact start time. The local runner still needs an open GIMPshop Web tab. Closing the tab stops execution, and browser throttling or a sleeping device can delay the next check until materially after the floor. The floor grants no consent or review authority: a job that reaches an existing permission or review gate parks under the ordinary Jobs contract.

Jobs health uses one shared local browser/IndexedDB precedence: fatal history, unconfirmed mutation, runner unavailable, runner retrying, then stale snapshot. The launcher presents exactly one matching badge and accessible state. In **Jobs**, grouped fixed-copy health notices appear before the privacy boundary; raw infrastructure errors are never echoed, and the footer never claims the runner is ready while health is degraded. This changes neither existing controls nor job authority. It is local UI reliability only, not provider or deployment evidence.

Choose **Pause After Current Target** to finish the active target at its fenced safe checkpoint. A safe paused V3 batch resumes only its remaining pending targets. **Cancel** also takes effect cooperatively at a safe checkpoint and wins over a pending pause. Downloads that were already requested or completed remain available; cancellation does not undo them. If dispatch began but the ledger cannot classify a target with certainty, the job needs project review and a new batch instead of auto-resume.

The cancellation finalizer derives its bounded terminal receipt from the per-target ledger. It records only durable processed, skipped, exported, remaining, and uncertain boundaries plus safe reasons; it does not infer that a streamed download persisted or that an uncertain effect completed. A cancelled, failed, interrupted, or uncertain job is retained as local operator state in **Needs Attention** until reviewed; **Mark Reviewed** changes neither its outcome nor its final report.

The existing plan POST stays compatible with its ordinary JSON response. A client that requests NDJSON receives only bounded activity events—planning stage, current round, configured maximum round, and elapsed time—followed by the same terminal plan or safe error. The UI presents ceilings as “up to” or “max,” never as a promise. It never streams raw provider output or hidden reasoning.

### Guarded Foundations And Capability Boundaries

Portable AI Treatment looks now use the same durable snapshot authority as ordinary automation. V3 admits only the three audited looks above, carries an exact versioned snapshot through plan review, disposable canary, approval, and durable execution, and may combine that single look with safe whole-image actions *before* the look, an initial resize, and trailing fixed text. A snapshotted job never falls back to a mutable live registry; changing or removing an editor preset after planning cannot change the approved result. Execution also records a document-revision witness. Custom looks, more than one look, and phase-order violations remain outside the grammar.

### Detailed Plan Is An Explicit Retry

Fast Plan is the default. If it returns a capability gap and Detailed Plan is available, the workspace may offer **Try Detailed Plan**. Choosing it never sends a second provider request automatically: it changes the selected role, invalidates the previous plan and consent, returns to composition, and requires the user to review and confirm the Detailed Plan consent before dispatch. It keeps the same bounded one-tool grammar, canary, and approval boundary; Fast allows three total rounds and Detailed allows six.

Two other isolated, tested foundations are deliberately not wired to a provider route, AI Treatment UI, or execution path. Generated-reference staging accepts only bounded PNG, JPEG, or WebP input, then canonicalizes decoded pixels into a fresh metadata-free PNG and hashes/stores only that canonical PNG. Receipt v2 records project lineage and distinguishes a failed attempt before provider dispatch, a provider response failure, and an uncertain outcome; it fences terminal late results and requires explicit acknowledgement to create a linked retry receipt. It does not make a provider call or invoke Nano Banana. The recommended future local-only, default-off flow is one embedded candidate: separately consent to one source, generate one desired reference, then **Use as Desired Result** or **Discard** before a separate planning consent. Its proposed route would use `gemini-3.1-flash-image`; live Interactions response-shape verification remains required. Spatial-region contracts are metadata-only, human-approved, source-bound, and frozen before asynchronous work to prevent time-of-check/time-of-use changes: they refuse missing or ambiguous regions and bind a resolved normalized region to the current project/document/version, source witness or snapshot, and observation digest. Neither foundation makes a generated-reference, spatial, or image-editing capability available in AI Treatment.

### Full Project Request: Planning Only

**Full Project Request** is the project-level option for a broad typed goal that does not fit the deliberately narrow AI Treatment grammar. It is a planning and review workflow, not an automation runner: it cannot edit a document, start an AI Treatment canary, enqueue **Jobs**, invoke an automation bridge, or execute a recipe or one-off action. A downloaded or imported **Project Intent Plan** is likewise a proposal. Any future execution surface must independently revalidate the current tool schema, project state, consent, and canary requirements.

In a local development build, open **Project > AI & Automation > Full Project Request**, describe the desired outcome, choose the project targets in project order, and choose one selected target with a thumbnail as the representative. **Show What Gemini Sees** prepares exactly one painted `A1`–`F6` grid preview on-device; preparation itself makes no network request. Before grid painting, a small Library preview is locally enlarged as needed so each of the 36 cells is at least 48 px: a 160 × 100 source becomes 461 × 288, preserving the full frame. This only improves label/overlay readability—it cannot recover absent source detail. Preparation fails closed if the required 288 px short edge cannot fit the image budget or max edge. Review that exact image, then consent to one planning attempt. Google receives only the displayed goal, that generic-role grid image, selected-target count, the frozen compact index of all 19 canonical safe capabilities, and bounded schemas. The same-device loopback companion additionally receives the project identity/version plus representative and ordered-target identity/version witnesses only to validate and compile the plan locally; it does not forward those witnesses to Google. Titles, filenames, paths, handles, all other thumbnails and images, Library history, and credentials stay on the device and do not enter the provider request. Provider charges may apply.

#### Adaptive Project Analysis for Larger Selections

When at least 13 selected targets have previewable local thumbnails, **Full Project
Request** uses **Adaptive Project Analysis** instead of the one-representative
grid. It is an analysis convenience for a current local selection—not a watched
folder, an all-project scan, or a promise about model cost or quality.

**Show What Gemini Sees** deterministically selects at most 72 bounded local
thumbnails in project order, with the chosen representative pinned at the first
position. It paints those samples into one or two low-resolution contact sheets
and reports the exact included, selected, and omitted counts. Review the exact
displayed sheets and the cross-image privacy impact before consenting. The local
sample roster maps opaque position tokens such as `S1-A1` to titles only in the
browser; those title bindings do not leave the device.

The overview provider call receives only the displayed goal, visible sample
count, exact displayed contact-sheet bytes, and the strict read-only visual
analysis schema. It does not receive the selected-target count, compact
capability index, or Project Intent planning schema. It also receives no
originals, file handles or permission prompts, titles, document/project IDs,
paths, EXIF, non-sampled thumbnails, or other project content. Gemini can either
say that the overview is sufficient or request one to six of the displayed
opaque tokens. It cannot select targets, edit, approve work, choose a canary, or
create **Jobs**.

When the overview is sufficient, a newly constructed planning responder within
that same consented HTTP attempt receives the exact overview sheets again,
selected-target count, compact capability index, and bounded Project Intent
planning schema. A valid detail request instead ends the overview attempt.
GIMPshop Web renders the requested exact bounded local thumbnail derivatives and
shows them for review, but does not automatically make a second provider
request. A person must grant fresh consent for a new stateless
**reviewed-details** request, which sends the displayed overview sheets together
with only those displayed detail derivatives for planning. Canceling or a
failure cannot retract material already sent and requires fresh consent for a
later attempt. The resulting Project Intent Plan remains planning only; its
existing AI Treatment handoff still begins a separate unverified review with its
own canary and approval boundaries.

One Keychain-backed fixed synthetic live Gemini canary on 2026-07-30 used
`gemini-3.5-flash-lite` and returned a valid `overview-sufficient` result in one
dispatch with one image and 118 encoded bytes. This is transport-shape evidence
only: it is not real-project analysis, live detail-path proof, quality, savings,
pricing, availability, retention, or deployment evidence. The deterministic
six-test canary separately covers the fresh two-stage responder path.

The frozen disclosure is the same instruction used by the UI and route. Its exact system instruction is `Use only the published Project Intent tools. Do not return prose with a tool call.` Its shared planning instruction ends with `User goal:` followed by the trimmed displayed goal; the transport adds only the `Edit instruction:` prefix, generic target role, and displayed `A1`–`F6` dimensions. It includes each capability’s summary and classification, compact required/optional/enum input hints, the direct `batchRecipe` grammar (including a validator-backed example and available look IDs), and the actual round-one schemas for `gimpshop_describe_tool` and `gimpshop_submit_project_intent`. Capability serialization has a 16 KiB complete-disclosure limit: it fails closed rather than cutting an entry or schema hint mid-contract. `gimpshop_describe_tool` is a lazy, read-only description result, not generic execution authority. The terminal DTO contains only `batchRecipe`, `oneOffActions`, and `capabilityGaps`: `batchRecipe` is the recipe object itself and every step needs a `type`. It never includes `projectId`, `targetId`, `idempotencyKey`, `confirmed`, or `allowUi` wrappers.

The direct replayable recipe is a deliberately bounded durable subset, not the general `run_project_batch` execution wrapper: it requires `id`, `name`, `description`, `loop`, `tags`, and `steps`; has no `parameters` property or parameter-token expansion; permits at most 64 steps and 16 tags; and uses the complete schema-derived step forms below. The `gimpshop_submit_project_intent` direct batch input and lazy `gimpshop_describe_tool` response expose this same closed durable schema. Each form always also has its literal `type` key.

- `apply-look-preset`: `presetId`
- `apply-photo-action`: `action`
- `apply-layer-style-preset`: `presetId`
- `apply-text-style-preset`: `presetId`
- `add-text-layer`: `text.content`
- `set-foreground-color` and `set-background-color`: `color`
- `resize-canvas`: `width`, `height`
- `fit-to-window`: no additional field
- `export`: `export.fileSuffix`, `export.format`
- `operator-note`: `note`

The compact capability hint advertises all 25 photo-action IDs: `adaptive-equalize`, `anisotropic-smooth`, `canny-edges`, `content-aware-fill`, `crosshatch`, `dehaze`, `dither`, `denoise`, `equalize`, `extract-palette`, `halftone`, `ink-sketch`, `low-poly`, `match-color-to-below`, `median-denoise`, `normal-map`, `oil-paint`, `pixel-art`, `pixel-sort`, `quantize-colors`, `retinex`, `stipple`, `surface-blur`, `superpixel-mosaic`, and `total-variation-denoise`. It is planning vocabulary, not the accepted batch enum. Project Intent V1 admits the other 22 actions as `apply-photo-action` batch steps and excludes `content-aware-fill`, `extract-palette`, and `match-color-to-below` from the shared direct-submit/lazy-describe durable schema. V1 has no durable per-target selection or layer-topology evidence, and `extract-palette` mutates shared workspace swatches rather than producing a per-target output. Each of those three must be a `capabilityGaps` entry, never a replayable batch step. The central durable-plan policy enforces the same rule while compiling a provider DTO and while parsing an imported plan. The embedded example is neutral—`fit-to-window` with example metadata—and is explicitly **structure only**. A model must not copy its operation, values, text, preset, or loop unless the user goal independently calls for them.

The development-only loopback companion defaults to the **Fast** GenerateContent route: `gemini-4-carbon`, low thinking, `AUTO` tool choice, a 2,048-token output budget, and at most three rounds. When the companion reports it as available, the user can instead select **Detailed**: `gemini-4-carbon`, medium thinking, `AUTO`, an 8,192-token output budget, and at most six rounds. The selected route is a hard budget; it does not fall back or auto-escalate. On round one it may submit a proposal or ask once for one exact capability schema; after a description it may only submit. A fixed submit-only repair after an initial response with no function call says only to return one `gimpshop_submit_project_intent` call, never echoes or replays the rejected provider prose, and cannot exceed the selected route’s ceiling. A single structurally safe invalid one-off proposal or direct batch recipe may instead receive one bounded validation-only correction when a round remains. Before such a correction, the complete error set is screened: unsafe, unknown, oversized, authority-bearing, binary-like, secret-bearing, portable-boundary, or mixed-error proposals fail after that request. The provider can return only a shallow planning DTO: a candidate replayable recipe, bounded one-off proposals, and capability gaps. GIMPshop Web validates and classifies every item locally before creating a portable plan; every requested outcome must be assigned to the batch, a one-off action, or a capability gap. It does not dispatch anything.

The review has four descriptive lanes:

- **Replayable Batch** — a candidate project recipe, frozen for review only.
- **One-Time Review** — individually proposed actions with their local scope, replay, consent, canary, and retry classification.
- **Planning-Only Capabilities** — read-only proposals that remain review material.
- **Capability Gaps** — requested work the bounded tool surface cannot faithfully propose.

Use **Download Plan JSON** to keep the validated review artifact or **Import Plan JSON** to review a previously saved artifact. The plan is bound to the current project version, selected targets and their order, target revisions, and representative target; a changed project invalidates it. Changing the goal, representative, its thumbnail, importing a plan, or starting over fences any in-flight result and clears consent. Changing membership retains the already prepared representative preview but changes the provider-visible selected-target count, so it invalidates the plan, clears the one-attempt consent, and requires fresh consent before another request. These lanes remain planning review only: they add neither a per-action approval surface nor an execution control.

#### Export-only AI Treatment handoff

When the current Project Intent Plan has a replayable batch that fits the AI Treatment v3 intersection, choose **Prepare Local Handoff**, then **Review in AI Treatment**. At that action, GIMPshop Web revalidates the handoff against the current project and converts only the compatible replayable recipe, exact ordered targets, and exact representative into a fresh unverified AI Treatment review. It uses neutral local provenance (**Local conversion**, **No model · Project Intent handoff**) rather than presenting it as a provider result. One-time proposals, planning-only proposals, and capability gaps stay in Project Intent; AI Treatment receives category counts only, never their arguments or prose. The visible one-time and planning-only counts are pairwise revalidated against the canonical handoff and current source plan, so mixed lanes cannot silently swap or drift. No provider consent, planning activity, canary evidence, approval, **Jobs** request, editor mutation, or Library mutation authority transfers. Run a fresh disposable local canary and explicitly approve it before any later rollout.

**Copy AI Treatment Handoff** and **Download AI Treatment Handoff** remain separate local-artifact actions for `gimpshop-project-intent-treatment-handoff.json`. That file serializes the complete exact `sourcePlan`, including plan/project/target IDs, recipe metadata, fixed text and operator notes, one-time-action arguments, capability-gap prose, and any paths already present in the plan; the visible lane counts are not a privacy projection of it. Reviewer annotations are excluded. Treat the copied/downloaded file as review material, not provider proof or authority to dispatch, consent, run a canary, approve, create **Jobs**, or execute work.

#### Reviewer annotations and safe review summaries

**Reviewer Annotations** are local, advisory review notes for each replayable batch step, one-time proposal, planning-only proposal, and capability gap. Choose **Unreviewed**, **Agree**, **Disagree**, or **Defer** and optionally save up to 256 UTF-8 bytes of local note text. **Review Next Unreviewed** only moves focus through the remaining advisory items in canonical plan order, wrapping once; every annotation remains mounted. It never assigns a disposition, exports, contacts Gemini, or grants execution, canary, or **Jobs** authority. When all items are assessed, it reports: “All items are assessed. Annotations remain advisory.” Notes with credentials, opaque encoded payloads, or unsafe control formatting are rejected with fixed non-echo copy; they are not silently rewritten. An annotation never changes the plan, approves a proposal, authorizes a canary, queues **Jobs**, or executes work.

Use **Copy Review Summary** or **Download Review Summary** to make local privacy-safe Markdown. The summary identifies its source as a **local companion proposal** or an **imported plan**, then contains safe allowlisted labels, counts, dispositions, validated user-authored notes, and a correlation-only plan fingerprint. “Local companion proposal” means the candidate was created through the same-device companion; that companion may make a separately consented remote Gemini request, so the label is not evidence that the proposal was wholly local, verified, approved, or provider-authenticated. The summary deliberately omits model-authored prose, project/target identifiers, tool arguments, and capability-gap statements; operator-note content is also omitted. A pending or invalid note blocks summary export until it is corrected. The handoff artifact deliberately excludes annotations, so the review summary is the separate human handoff.

#### Comparing a second Project Intent Plan

Importing another valid plan while a current plan is under review stages a **Plan Comparison** instead of replacing it immediately. The current plan, reviewer annotations, and prepared AI Treatment handoff remain local and unchanged while the comparison shows only safe aggregate target, replayable-batch, one-time, planning-only, capability-gap, snapshot, and allowlisted step-change information. It is local, unverified, descriptive review—not provider input, approval, authority, a **Jobs** action, or execution.

Choose **Dismiss Comparison** when an identical comparison is staged, or **Keep Current Plan** when it differs, to discard only the staged candidate. **Replace Current Plan** revalidates both plans and the current project at the action; if they are stale, it fails closed and keeps the current plan. A successful replacement starts a fresh **Unreviewed** annotation session and clears the prior prepared handoff, review-summary feedback, and local model activity. It sends nothing and does not queue or run anything.

For any current comparison—identical or changed—use **Copy Comparison Summary** or **Download Comparison Summary** to create the fixed local Markdown file `gimpshop-project-plan-comparison.md`. It contains only current/candidate source labels and safe aggregate target, lane, snapshot/metadata, private-review-reference-change, and allowlisted replayable-step-change signals. It omits requested outcomes and prompts; project, target, document, and plan identifiers or fingerprints; recipe, model, capability-gap, and annotation prose; images; and paths. Each copy or download action revalidates the opaque exact comparison against both plans and the current project. If that binding is stale, it fails closed and keeps the current plan.

The comparison summary is descriptive local review material only. It does not replace either plan, contact a provider, run or authorize a canary, queue **Jobs**, approve work, or grant execution authority.

For a **changed** comparison only, choose **Review Candidate Plan** before deciding whether to replace it. This read-only modal is marked **Local Review**, **Unverified Proposal**, and **Current Plan Unchanged**. It identifies the candidate as a **Local Companion Proposal** or an **Imported Plan**, without treating either source as verified plan truth, then shows the requested outcome (or an imported-plan fallback), aggregate scope, allowlisted replayable-step labels, and a plan fingerprint for correlation only—not provider authentication or authorization. It is neither a plan import nor an execution surface.

The exact candidate is deliberately not mounted in the browser DOM until you select **Show Exact Candidate JSON**. Its local warning matters: the payload can include identifiers, model-authored text, arguments, capability-gap prose, and paths already present in the candidate. Only after disclosure, **Copy Candidate JSON** action-time revalidates the exact bound comparison and writes the exact canonical candidate bytes to the local clipboard. Its fixed success feedback means only that the browser clipboard-write promise resolved; it does not claim operating-system clipboard persistence. Fixed success/failure feedback is fenced, so a stale asynchronous completion cannot overwrite the current review result. A stale comparison or clipboard failure fails safely and preserves the current baseline and local review. **Download Candidate JSON** continues to write the fixed local `gimpshop-project-intent-candidate.json` file unchanged. Showing/hiding, copying, closing, or downloading only inspect or save the staged candidate: they do not replace the current plan; reset annotations, handoff, review feedback, or activity; consume consent; contact the loopback companion or Google; create **Jobs**; run a canary; approve work; or mutate the editor or Library.

Opening, copying, or downloading revalidates the staged comparison against both plans and the current project. If it is stale, the review closes or the action fails with fixed local recovery copy and the current plan remains intact. This behavior is covered by deterministic local/browser checks only; it makes no live-provider or deployment claim.

#### Retained-baseline revision (development only)

With a current Project Intent Plan in a development build, **Revise With Gemini** opens one task-first revision composition flow without replacing the stored baseline. The visible revision textarea receives focus first so you can state what should change. A concise baseline notice explains that the retained item is stored locally, unverified, and not approved; it is the current comparison baseline only, not verified plan truth, provider authentication, approval, or execution authority. Its source is **Local Companion Proposal** when it was created through the same-device companion, which may make a separately consented remote Gemini request, or **Imported Plan** otherwise. A local-companion baseline can seed its retained requested outcome; an imported baseline has no retained original request, so its revision begins with an empty goal.

Prepare a fresh representative preview and grant fresh one-attempt consent. Google receives only the disclosed revision request, painted grid image, selected-target count, frozen capability index, and bounded schemas. The same-device loopback companion additionally receives the project identity/version plus representative and ordered-target identity/version witnesses only to validate and compile the revision locally; it does not forward those witnesses to Google. The baseline plan, its review state, the handoff, project/document titles, filenames, paths, and other images stay local. The flow is staging only: it cannot execute, authorize a canary, create **Jobs**, or reuse earlier provider consent, canary evidence, or approval.

A valid revision becomes a candidate in the same local **Plan Comparison**, including **Dismiss Comparison** for identical content. **Keep Current Plan** preserves the exact retained baseline and its review artifacts. **Replace Current Plan** revalidates the project and both plans at the action; only then does it start fresh **Unreviewed** annotations and clear the previous handoff, review-summary feedback, and local activity. Cancel, provider failure, or a late/stale result retains the baseline; project drift invalidates it. **Start Over** asks for confirmation before clearing the local plan and review/handoff state, but never changes project documents. Static/production builds omit Gemini revision entirely. This documented local workflow is not evidence that a live provider revision has been tested.

**Check Connection** and **Recheck Connection** are local readiness checks; they do not call Google or discard the draft. Once dispatch begins, the workspace records that content was sent or may have been sent. While planning is active, the workspace blocks its close button, Escape, outside dismissal, footer **Close**, and child **Back** control; use **Cancel Planning** as the explicit recovery path. Canceling or an error stops local waiting where possible but cannot retract content already sent to Google, ignores a late result, and requires fresh consent for another request. Normal dismissal resumes once planning is idle. Static and production builds have no Project Intent provider endpoint or key: they can import and review Project Intent Plan JSON only.

Failed or canceled safe-stage activity remains visible in **Model Activity**; it never exposes raw provider output or reasoning. The following live Gemini results are prior operator-observed local diagnostics, not current-run verification: their durable receipts are not shipped in this repository, and this documentation change did not reverify them. Two current-exact-schema-at-the-time local GenerateContent canaries used `gemini-3.5-flash-lite`, minimal thinking, `AUTO`, and one actual 461 × 288 painted `A1`–`F6` PNG grid each. The safe-denoise case returned HTTP 200 after one round with one locally valid Project Intent plan: its replayable batch contained `apply-photo-action` `denoise` and `export`, with zero gaps and zero one-offs. The context-gap case explicitly requested `content-aware-fill`, `extract-palette`, and `match-color-to-below`, demanded gaps with no substitutes, and returned HTTP 200 after one round with three capability gaps, no one-offs, and no replayable `apply-photo-action`. Neither canary touched the bridge, editor, disposable canary, or **Jobs**. A separate live diagnostic ran this exact broad goal with a 461 × 288 grid: “Plan the safest way to standardize this project: apply a restrained cinematic tone and denoise every target, extract a palette for review, add a review title only where safe, and explain which parts cannot be replayed across the batch. Do not execute anything.” It produced a sanitized, validated result in one provider round: a batch containing `denoise`, `cool-cinema`, and fixed text, plus a capability gap. A dissimilar anti-anchoring diagnostic also validated in one round, selected `bw-film`, and did **not** select denoise, a cinematic look, or text; it is evidence that the neutral example is not mechanically copied, not a quality benchmark. A visible UI proof required one safe correction and completed in two rounds without offering **Run**, **Queue**, **Approve**, or **Canary** controls or mutating the bridge, editor, or **Jobs**. `AUTO` remains the retained compatibility setting: two experimental `required`/`ANY` diagnostics produced invalid plans after correction. These narrow prior diagnostics are not a formal model comparison or evidence of broad quality, availability, quota, pricing, deployment, or Interactions behavior. The existing Interactions path remains an unverified operator canary and is not used by Full Project Request.

### Provider Privacy And Consent

Consent applies only to the low-resolution gridded derivatives and the stated goal that leave the device; it is not a claim of zero data retention. Google states that unpaid Gemini API and AI Studio content may be used to improve products, while paid-service prompts, files, cached content, and responses are not used to improve products. Paid service still has separate retention and policy considerations: provider terms and abuse monitoring apply, and features such as stateful interactions, grounding, files, or explicit caching can retain data. The opt-in Interactions canary sets `store: false` and the companion does not enable those extra provider features. Do not send sensitive project imagery on unpaid quota. See Google's [Gemini API Additional Terms](https://ai.google.dev/gemini-api/terms), [Zero data retention guidance](https://ai.google.dev/gemini-api/docs/zdr), and [model/pricing reference](https://ai.google.dev/gemini-api/docs/latest-model).

### External Treatment Runner

`npm run automation:ai-treatment-run` is a two-phase local runner for image files. Phase one plans once (with the deterministic local mock by default, or with an explicitly consented live provider), replays only target 1 as the canary, and writes `approval.json` only after verified local PNG export and screenshot evidence. Review that artifact and its adjacent evidence before phase two. Phase two accepts `--approved-artifact`, revalidates its fingerprint and exact ordered target-byte witnesses, skips the already-canary target, and replays the frozen artifact locally for later targets with **zero provider requests**.

    # One mock preview canary; the remaining targets are held for review.
    npm run automation:ai-treatment-run -- --mock \
      --instruction "Transfer the example treatment without changing the subject." \
      --before ./editorial-before.png --desired-after ./editorial-after.png \
      --target ./launch-card-a.png --target ./launch-card-b.png

    # Explicit live planning canary. Review approval.json and evidence before rollout.
    npm run automation:ai-treatment-run -- --live --allow-remote-content \
      --instruction "Create a cohesive launch treatment and preserve product color accuracy." \
      --before ./editorial-before.png --desired-after ./editorial-after.png \
      --target ./launch-card-a.png --target ./launch-card-b.png

    # Local-only replay of the reviewed artifact; pass the original target order.
    npm run automation:ai-treatment-run -- \
      --approved-artifact ./.artifacts/ai-treatment-runs/<run>/approval.json \
      --target ./launch-card-a.png --target ./launch-card-b.png

`--approve-all` has been retired and fails before the runner reads a task, image, starts a browser, or resolves credentials. `--approved-artifact` cannot be combined with planning, provider, or remote-content flags and requires the original ordered `--target` list. It is an approval-artifact replay command, not a bypass for canary evidence or source-byte matching.

Before its first bridge mutation, the runner reads every declared asset and asks the browser to decode, bound, grid, and cache every target. A missing or corrupt later target therefore cannot be discovered only after an earlier target has changed. When the runner starts its own editor, it reserves an ephemeral loopback port, uses Vite strict-port mode, and waits for that spawned child to report the exact URL; it does not attach to a stale server that happened to occupy a fixed port. An explicit clean loopback `--app-url` remains caller-owned.

`--live` fails before any provider request unless `--allow-remote-content` is present, because the goal and supplied images leave this device. The legacy `automation:ai-edit` CLI remains a plan-and-validate handoff that can write Agent Command JSON; the treatment runner is the supported CLI path when the local editor must perform the guarded canary or approved rollout. Each live `automation:ai-edit`, `automation:ai-smoke`, or `automation:ai-treatment-run` planning attempt—and each live queue item—has one 60-second wall-clock deadline that aborts stalled transport or response-body reads; mock mode is unchanged. For a reused `automation:ai-edit` queue job ID, the prior `agent-command.json` is removed before every attempt, so a failed rerun leaves no stale executable handoff. Mock and provider-independent checks establish the local runner, approval-artifact validation, evidence, deadline behavior, queue-handoff cleanup, and zero-provider replay behavior only. They do not perform or prove current live Gemini or OpenAI calls, provider pricing/cost, account/quota behavior, broad image quality, deployment, billing, hosted verification, or live Interactions transport behavior.

Current narrow live evidence: one text-only generic Gemini smoke authenticated `gemini-3.5-flash-lite` and returned two valid capability-discovery tool calls, then reached its explicit two-round limit with no image or edit command. No user image, project content, or region-suggestion request was sent. This verifies authentication and a route response only—not planning success, output quality, editing, availability, cost, or deployment behavior.

The ordinary browser automation API remains provider-free: its mock edit methods use a deterministic local responder and never accept browser credentials. Legacy live-provider browser commands are rejected rather than silently making a network request. When cross-tab coordination is unavailable, Automation panel execution controls are native disabled buttons with the same accessible unavailable explanation; disabled controls do not defer or queue work.

### Shipped-Client Privacy Checks

Standalone builds allow same-origin connections and the pinned first-use IS-Net model download in
[ADR 0157](adr/0157-on-device-object-segmentation.md). Hosted builds also allow the hosted control-plane endpoints
required for Supabase and Cloudflare Turnstile. The build emits the corresponding policy in the CSP meta tag and
Cloudflare `_headers` file.

The `agentic` artifact (`npm run agentic:build`) adds the two provider origins in ADR 0046 and the fixed loopback
worker in ADR 0090. It inherits standalone's script policy. Hosted and agentic modes are mutually exclusive.

`npm run privacy:inspect:dist` checks a built `dist/` for browser provider transport strings and verifies that both CSP projections match the selected build mode. Two rules matter here and they are deliberately scoped differently: a **provider endpoint string** is a failure in `standalone` and `hosted` and permitted in `agentic`, which is what proves the flag-gated transports were dead-code-eliminated out of the default artifacts rather than merely left unreachable; a **key-shaped literal** is a failure in *every* mode, including `agentic`, because a credential compiled into a bundle is readable by anyone who can read the bundle. Inspect an agentic build with `npm run agentic:inspect:dist`. `npm run automation:artifacts:check` verifies that the checked-in manifest and agent kit match their source contracts and rejects retired or unexpected generated files. CI runs both checks around the corresponding build or automation-artifact stages.

#### BYO-Key Browser Providers (agentic artifact)

In the `agentic` artifact, Ask can use a user-supplied OpenAI or Gemini key after the person selects the model route and reviews the exact sharing card. A stored key grants no request or publication authority. The key is held in the client-only Library scope, is not written to a project, recipe, receipt, export or Cloud backup, and is sent only to the selected provider. The standalone and hosted artifacts compile these direct browser transports out. See [Ask: Using a model](manual/ask.md#using-a-model).

Browser-agent flow:

    const api = window.gimpshopAutomation;
    const status = api.getStatus();
    if (!status.hasDocument) {
      await api.createAndRunRecipeJson({
        document: { width: 1080, height: 1080, name: "Agent social canvas", dpi: 72 },
        json: recipeJson,
        variables: { headline: "Launching Friday", accent: "#3b82f6", suffix: "launch-square" }
      });
      return;
    }
    api.validateRecipe(recipeJson);
    api.importRecipeJson(recipeJson);
    await api.runRecipeById("client-launch-square", {
      headline: "Launching Friday",
      accent: "#3b82f6",
      suffix: "launch-square"
    });
    await api.runRecipeVariantsById("client-launch-square", [
      { name: "Blue", variables: { headline: "Blue launch", accent: "#3b82f6", suffix: "blue-launch" } },
      { name: "Red", variables: { headline: "Red launch", accent: "#ef4444", suffix: "red-launch" } }
    ]);

createAndRunRecipeJson(payload) and createAndRunRecipeJsonVariants(payload) are the preferred cold-start path for generated jobs: they create a new editable canvas, validate the recipe, run it, and publish the same Run Report as ordinary recipe runs. createBlankDocument(payload) still creates only the canvas and returns the same status snapshot as getStatus. openImageDataUrl(payload) opens a PNG/JPEG/WebP data URL as the active document or places it as a layer, returning the same status snapshot. runRecipeJson(json, variables) validates and runs a one-off recipe without saving it. runRecipeById(id, variables) can run either a built-in recipe or a saved custom recipe. runRecipeJsonVariants(json, jobs) and runRecipeVariantsById(id, jobs) run multiple parameter sets through the same runtime as the Automation panel.

Task-pack flow:

    const packs = api.listTaskPacks();
    const command = api.getTaskPackCommand("social-launch-variant-pack");
    await api.runTaskPackById("social-launch-variant-pack");

runTaskPackById(id) creates the pack's canvas, applies its editable recipe or variant queue, and publishes the normal visible Run Report.

Offline preflight for LLM/operator loops:

    npm run automation:validate -- --manifest
    npm run automation:agent-kit -- --out-dir ./automation-agent-kit
    npm run automation:tool-call -- --example
    npm run automation:tool-call -- --call ./tool-call.json --out ./agent-command.json
    npm run automation:brief -- --example
    npm run automation:validate -- --brief ./creative-brief.json
    npm run automation:brief -- --config ./creative-brief.json --out ./automation-job-sheet.json
    npm run automation:brief -- --config ./creative-brief.json --bundle-dir ./automation-handoff-queue
    npm run automation:task-pack -- --list
    npm run automation:task-pack -- --config ./task-pack.config.json
    npm run automation:task-pack -- --config ./task-pack.config.json --bundle-dir ./automation-handoff
    npm run automation:job-sheet -- --example
    npm run automation:validate -- --job-sheet ./automation-job-sheet.json
    npm run automation:job-sheet -- --config ./automation-job-sheet.json --out-dir ./automation-handoff-queue
    npm run automation:task-pack -- --id social-launch-variant-pack --format markdown
    npm run automation:task-pack -- --id social-launch-variant-pack --set accent=#facc15 --job 1:headline="Waitlist Open" --format command --out ./agent-command.json
    npm run automation:validate -- --recipe ./client-launch-square.gimpshop-recipe.json
    npm run automation:validate -- --command ./agent-command.json

The task-pack script is the fastest local path when an agent needs a known designer loop without opening the browser first: --list prints compact machine-readable summaries, --config reads a compact JSON job file, --id prints a full handoff, --format markdown produces a human review note, and --format command --out ./agent-command.json writes the exact JSON to paste into the visible Agent Command inbox or validate with the command below. Use --bundle-dir ./automation-handoff when an LLM or operator needs a portable handoff folder: it writes agent-command.json, handoff.md, handoff.json, validation.json, and README.md so the browser run, validation result, and human review note travel together. Use repeated --set key=value flags to override shared recipe variables, and repeated --job index:key=value flags to override one zero-based variant job. Overrides are checked against declared task-pack parameters and resolved recipe validation before the command or bundle is emitted. The validator prints a compact JSON report and exits with code 1 when the recipe, command, embedded recipe, examples, or manifest contract are invalid. For by-id commands, the validator confirms built-in recipe ids when possible and otherwise reports that the id must exist in the browser session.

Agent kits are for handoff and onboarding. Run npm run automation:agent-kit -- --out-dir ./automation-agent-kit when an LLM, browser agent, or operator needs the whole automation contract in one folder before opening the editor. The kit includes the generated manifest, exact prompt seed, agent playbook, manifest/agent-capabilities.json, manifest/openai-tools.json, browser snippets for window API / DOM event / visible fallback control, recipe/job-sheet/visible-command schemas, a creative-brief planning Agent Command example, a ready social-launch Agent Command example, an LLM tool-call example, a multi-job sheet example, validation commands, and a preflight report proving the shipped examples and manifest are valid. Agents should read manifest/agent-capabilities.json before acting when they need a terse command picker instead of the full playbook. Agents wiring an LLM runtime can load manifest/openai-tools.json for API-safe function names, then pass the resulting tool call to npm run automation:tool-call -- --call ./tool-call.json --out ./agent-command.json before validating and pasting the generated Agent Command.

Creative briefs are for business-language intake. Run npm run automation:brief -- --example to copy the compact shape, then validate it with npm run automation:validate -- --brief ./creative-brief.json. Use --out ./automation-job-sheet.json when you want to inspect or edit the generated queue, or --bundle-dir ./automation-handoff-queue when you want one command to create the full validated handoff folder. Brief deliverables map to shipped task packs: social, thumbnail, watermark, and client-proof.

The Automation panel also has a Creative Brief Planner marked with data-automation-creative-brief="ready". Browser agents can call `window.gimpshopAutomation.planCreativeBrief(briefOrJson)`, dispatch `plan-creative-brief`, or fill the textarea labeled `Automation creative brief`, click `Plan`, read the generated job sheet from data-automation-creative-brief-result="ready", or click `Load First Job Into Agent Command` to move the first generated bundle command into the visible Agent Command runner.

Job sheets are for bigger designer loops: one compact JSON file can describe the recurring work queue for a client, campaign, or content calendar, then emit a folder with one validated bundle per row. Each child bundle has the same five-file contract as --bundle-dir, and the root folder adds README.md plus job-sheet-summary.json so an operator or LLM can track which jobs are ready. Use npm run automation:validate -- --job-sheet before emission when an LLM authored the queue. Use this when the work is "make the social variants, thumbnail A/B, and client proof handoff" rather than a single task pack.

Task-pack config files are intentionally small so an LLM can generate them safely:

    {
      "id": "social-launch-variant-pack",
      "format": "command",
      "out": "./agent-command.json",
      "bundle": "./automation-handoff",
      "variables": { "accent": "#facc15" },
      "jobs": [
        { "index": 1, "variables": { "headline": "Waitlist Open", "suffix": "waitlist-open" } }
      ]
    }

Creative brief files are even smaller:

    {
      "title": "Northstar launch creative queue",
      "campaign": "Summer launch",
      "client": "Northstar",
      "brand": "Northstar Studio",
      "accent": "#14b8a6",
      "headline": "Try It Today",
      "headlines": ["Try It Today", "Early Access", "Launch Week"],
      "thumbnailTitle": "Design Faster",
      "proofLabel": "Round 1 Proof",
      "deliverables": ["social", "thumbnail", "watermark", "client-proof"],
      "outputDir": "./automation-handoff-queue"
    }

Automation job sheet files are similarly compact:

    {
      "title": "Weekly launch creative queue",
      "outputDir": "./automation-handoff-queue",
      "jobs": [
        {
          "id": "social-launch",
          "taskPackId": "social-launch-variant-pack",
          "variables": { "accent": "#14b8a6" },
          "variants": [
            { "index": 1, "variables": { "headline": "Try It Today", "suffix": "try-it-today-teal" } }
          ]
        },
        {
          "id": "thumbnail-ab",
          "taskPackId": "thumbnail-ab-test-pack",
          "variables": { "title": "Design Faster", "accent": "#facc15" }
        }
      ]
    }

Some browser automation tools run scripts in an isolated world where page-owned window properties are hidden. For those tools, the app also marks the document with data-gimpshop-automation="ready", publishes the manifest in script#gimpshop-automation-manifest[type="application/json"], and accepts command events:

    const id = crypto.randomUUID();
    window.addEventListener("gimpshop:automation-result", (event) => {
      if (event.detail.id === id) console.log(event.detail);
    }, { once: true });
    window.dispatchEvent(new CustomEvent("gimpshop:automation-command", {
      detail: {
        id,
        command: "run-recipe-by-id",
        payload: {
          id: "client-launch-square",
          variables: { headline: "Launching Friday", accent: "#3b82f6", suffix: "launch-square" }
        }
      }
    }));

Supported event commands are list-recipes, list-task-packs, get-creative-brief-example, plan-creative-brief, get-task-pack-command, get-manifest, get-prompt, get-status, list-editor-commands, preview-editor-command, run-editor-command, create-blank-document, create-and-run-recipe-json, create-and-run-recipe-json-variants, validate-recipe, import-recipe-json, delete-custom-recipe, run-task-pack-by-id, run-recipe-by-id, run-recipe-json, run-ai-treatment-artifact, run-recipe-variants-by-id, run-recipe-json-variants, list-projects, create-project, update-project-metadata, and get-project-analytics. create-blank-document takes `{ width, height, name?, dpi? }`. plan-creative-brief takes a creative brief object, `{ brief }`, or a JSON string and returns the generated job sheet, run manifest, warnings, and first Agent Command JSON. list-editor-commands takes `{ query?, group?, includeDisabled?, limit? }`; preview-editor-command takes `{ id }`; run-editor-command takes `{ id, confirmed?, allowUi? }`. create-and-run payloads take `{ document, json, variables? }` or `{ document, json, jobs }`. Task-pack get/run payloads can be a plain task pack id string or `{ id }`. Single-run payloads can be a plain recipe id / recipe JSON string, or `{ id, variables }` / `{ json, variables }`. The strict AI Treatment handoff takes `{ artifact: "<serialized artifact JSON>" }`. Variant payloads are `{ id, jobs }` or `{ json, jobs }`.

The whole command surface is declared once, in `src/lib/automation/recipe/commandManifest.ts`. Each manifest entry names the command, its window API method, the transports that expose it, its payload parser binding, and its runtime dispatch route; the exported `AUTOMATION_BROWSER_API_METHODS` and `AUTOMATION_EVENT_COMMANDS` lists, the parser's payload switch, the bridge's dispatch table, and the agent capability registry are all derived from or checked against it. Two window API methods are declared window-API-only on purpose: `listRecentFiles()` and `openProjectDocument(projectId, documentId)` depend on `FileSystemFileHandle` facts that only a caller holding transient user activation can act on, so they are not offered over DOM events or the visible Agent Command inbox.

Run methods also dispatch `gimpshop:automation-report` with `{ kind, source, result }`. Window API invocations use `source: "browser-api"`; DOM commands use `source: "dom-event"`, including deterministic mock-edit tool runs. Source is observation only, never identity, consent, approval, or execution authority. A validated `run-ai-treatment-artifact` replay adds only `{ provenance: { kind: "ai-treatment-plan-replay", planFingerprint } }`; the provenance record is detached from the incoming event, has exact own data fields, and grants no approval or target authority. The Automation panel listens for that event and renders the same copyable/downloadable report card, so agent work remains visible to the human operator.

If a browser-agent sandbox cannot access `window.gimpshopAutomation` or construct DOM events, use the visible fallback:

    {
      "command": "create-and-run-recipe-json",
      "payload": {
        "document": {
          "width": 1080,
          "height": 1080,
          "name": "Visible fallback canvas",
          "dpi": 72
        },
        "json": {
          "id": "agent-command-proof",
          "name": "Agent Command Proof",
          "description": "Run from the visible inbox.",
          "loop": "proofing-handoff",
          "tags": ["agent"],
          "parameters": [{ "id": "headline", "label": "Headline", "required": true }],
          "steps": [
            { "type": "add-text-layer", "text": { "content": "{{headline}}", "color": "#ffffff", "fontSize": 42 } },
            { "type": "operator-note", "note": "Agent command completed for {{headline}}." }
          ]
        },
        "variables": { "headline": "Visible fallback" }
      }
    }

Fill the textarea labeled `Automation agent command` inside `data-automation-agent-command="ready"`, then click `Run Agent Command`. The panel validates the command, runs it through the same runtime, and writes a normal Run Report. The generated manifest includes `browserApi.visibleFallback.commandSchema` plus example commands, so agents can validate this fallback without guessing the JSON shape.

The agent playbook gives browser agents the recommended transport order: use `window.gimpshopAutomation` first, fall back to the DOM event bridge when page globals are hidden, and use the visible Agent Command textarea only when neither direct path is available. It also calls out the required preflight checks and the Run Report contract so unattended loops still leave a visible operator artifact.

The generated manifest includes `designerLoopTaskPacks`, and the Automation panel exposes the same set at `data-automation-task-packs="ready"` with one card per `data-automation-task-pack-id`. Agents can copy a pack command as-is, adapt its recipe/variables, load it into the visible Agent Command inbox before clicking Run Agent Command, or call `run-task-pack-by-id` directly.

The visible Agent Command inbox accepts the same command names as the DOM event bridge, including `list-recipes`, `list-editor-commands`, `preview-editor-command`, `run-editor-command`, `list-task-packs`, `get-creative-brief-example`, `plan-creative-brief`, `get-task-pack-command`, `get-manifest`, `get-prompt`, `get-status`, `run-openai-mock-edit`, `create-blank-document`, `create-and-run-recipe-json`, `create-and-run-recipe-json-variants`, `validate-recipe`, `import-recipe-json`, `delete-custom-recipe`, `run-project-batch`, `run-task-pack-by-id`, `run-recipe-by-id`, `run-recipe-json`, `run-ai-treatment-artifact`, `run-recipe-variants-by-id`, `run-recipe-json-variants`, `list-projects`, `create-project`, `update-project-metadata`, and `get-project-analytics`. It does not accept a live-provider command. Read-only, planning, and document bootstrap commands write a machine-readable result textarea marked with `data-automation-agent-command-result="ready"`; run commands still create the normal Run Report card. `get-status` returns document readiness, active layer, selection, history, viewport, colors, memory, save state, and recipe counts.

The Automation panel's Agent Bridge card mirrors this contract for humans and browser agents. Its data-automation-bridge-status attribute is ready, ready-no-document, or offline; data-automation-bridge-methods and data-automation-event-commands expose the method/command counts; Run Self-Test validates the bridge self-test recipe and required runtime pieces without editing the open document.

For parameterized recipes, the panel exposes data-automation-parameters="ready", data-automation-parameter-count, data-automation-variant-queue="ready", data-automation-creative-brief="ready", data-automation-creative-brief-result="ready", data-automation-agent-command="ready", data-automation-agent-command-result="ready", and data-automation-agent-playbook="ready". After any panel or agent run, the panel also exposes data-automation-run-report="ready" plus export/source counts so browser agents can tell that a report artifact exists before copying or downloading it.

Prompt seed:

    You are preparing a GIMPshop Web automation recipe for a designer.
    Return only JSON that matches the GIMPshop Automation Recipe schema.
    For repeatable loops, declare recipe.parameters and use {{parameterId}} placeholders in text, colors, file suffixes, and operator notes.
    When running a templated recipe through the browser API, pass variables as the second argument or as { id, variables } / { json, variables } in DOM event payloads.
    For multiple copy/design variants, pass an array of variable objects or { name, variables } jobs to runRecipeVariantsById or runRecipeJsonVariants.
    If page globals or event constructors are unavailable, fill Automation agent command with JSON that matches the GIMPshop Visible Agent Command schema and click Run Agent Command.
    Run get-status before editing; if no document is open, prefer create-and-run-recipe-json or create-and-run-recipe-json-variants for generated jobs, or create one with create-blank-document before later commands.
    When the user describes a campaign, client, channel list, or recurring queue, call get-creative-brief-example or plan-creative-brief before hand-authoring task-pack ids.
    For common designer loops, use list-task-packs, get-task-pack-command, or run-task-pack-by-id before generating a new recipe from scratch.
    Prefer editable steps over destructive edits: apply-photo-action, look presets, text layers, style presets, colors, resize, and export steps.
    Use operator-note for actions that require human file choice, logo replacement, masking, or visual judgement.

Example recipe:

    {
      "id": "client-launch-square",
      "name": "Client Launch Square",
      "description": "Prepare a square launch proof with editable headline and white-matte export.",
      "loop": "social-variants",
      "tags": ["client", "launch", "social"],
      "parameters": [
        { "id": "headline", "label": "Headline", "required": true, "defaultValue": "Launching Friday" },
        { "id": "accent", "label": "Accent color", "required": true, "defaultValue": "#ffffff" },
        { "id": "suffix", "label": "Export suffix", "defaultValue": "launch-square" }
      ],
      "steps": [
        { "type": "apply-look-preset", "presetId": "teal-orange" },
        {
          "type": "add-text-layer",
          "text": {
            "name": "Launch headline",
            "content": "{{headline}}",
            "position": { "x": 96, "y": 144 },
            "fontSize": 72,
            "color": "{{accent}}",
            "bold": true,
            "align": "left"
          }
        },
        { "type": "apply-layer-style-preset", "presetId": "sticker" },
        { "type": "export", "export": { "fileSuffix": "{{suffix}}", "format": "jpeg", "quality": 0.9, "background": "white" } },
        { "type": "operator-note", "note": "Check final headline: {{headline}}" }
      ]
    }

### Saved-Selection Contracts

Saved-selection data and closed parser contracts remain available to their retained consumers. The former Agent Run goal composer and its slot picker are retired. The person can manage and load saved selections through the editor's Select menu; see [Selections](manual/selections.md#saved-selections).

### MCP Endpoint On The Local Dev Companion

An external agent process on the same machine can discover the automation command surface and submit commands over a hand-rolled Model Context Protocol subset served by the development-only loopback companion. It is opt-in twice, `apply: "serve"` only, and structurally absent from every build. Full design and threat model: [`docs/adr/0015-mcp-companion-endpoint.md`](adr/0015-mcp-companion-endpoint.md).

Start it, then register the client:

    npm run automation:mcp-companion
    claude mcp add --transport http gimpshop http://127.0.0.1:5173/__gimpshop/mcp

The endpoint is `POST /__gimpshop/mcp`, registered only when `GIMPSHOP_MCP=1` and `GIMPSHOP_LOCAL_AI=1`. It implements `initialize`, `notifications/initialized`, `tools/list`, `tools/call`, and `ping` over JSON-RPC 2.0 (revision 2025-03-26) with a JSON reply rather than SSE. Unknown methods answer `-32601`, malformed JSON `-32700`, and JSON-RPC batch arrays `-32600` — batching is a documented, deliberate omission. `GET` is `405`; `DELETE` ends a session. No npm dependency is involved.

Admission is loopback socket, loopback `Host` (the DNS-rebinding defense the MCP specification requires), and **no `Origin` header at all**: a request bearing an `Origin` came from a browser context this route cannot protect with the companion's HTML nonce, so browser-originated traffic is refused wholesale. Browsers use the existing nonce-gated companion routes instead. A session id is required after `initialize`, which is stricter than the revision requires; at most 4 sessions are live at once, each with a 30-minute idle TTL.

**The companion executes nothing.** A `tools/call` bound-checks the arguments, parses them with the browser's own command parser, parks the command in a bounded queue, and returns immediately with `pending-human-review` and an opaque request id. The command then appears in the visible **Agent Command** inbox of the AI & Automation panel, labeled **External · MCP**, with **Load Into Agent Command** and **Dismiss**. Running it uses the same textarea, the same Run button, and the same preview, confirmation, allowlist, and policy gates a hand-pasted command passes. There is no auto-run, not even for read-only commands.

Arrival is poll-only, and the browser polls only while the AI & Automation panel is open. A command submitted to a tab whose panel is never opened expires unseen and the client observes `expired`. That is the honest consequence of a browser-owned executor: there is no background delivery and no way to wake a tab.

The tool list is generated, never authored: 30 tools from the manifest rows carrying the `visible-fallback` transport, plus exactly two fixed transport tools (`gimpshop-request-status` and `gimpshop-request-cancel`), for 32 total. The 6 rows without that transport are omitted — four are reachable only from the in-page browser API and two are retired provider stubs — so the list never advertises a call that cannot succeed here; omission is transport truth, not policy. The committed artifact is `docs/generated/mcp-tool-catalog.json`, regenerated by `npm run automation:manifest` and compared by `npm run automation:artifacts:check`.

Caps are explicit: request body 2.5 MiB, enqueued command 1 MiB, queue depth 8, pending TTL 10 minutes, parked results 16 × 256 KiB × 10 minutes. Every parse and boundary resolves to a coded refusal from a closed set; an oversized result is refused as `result-too-large` rather than stored as a prefix. Nothing this endpoint carries enters a provider request: the transport is inbound and loopback-only, and the provider-bound surface is byte-identical with the endpoint on or off.

### Historical Assignment And Run Substrates

> **Historical scope:** The following sections through “The Plan Board” describe the former reviewed-run surface and its planned or unmounted integrations. Their UI, handoffs, run controls and saved-run resume are retired under [ADR 0101](adr/0101-ask-only-ai-surface.md). Any retained record or parser remains a shared contract, not an available workflow. Existing saved data is not deleted or migrated by retirement.

#### Agent Assignments (Local Record)

An **Assignment** is a named, durable record of a project handed to the agent — a title, the operator's brief, optional constraint and success-check prose, a scope reference, and an ordered chain of **segment** references, where each segment is one ordinary Agent Run ([ADR 0058](adr/0058-agent-assignment-record.md)). It exists so multi-session delegated work has an addressable object with a name and a history. It carries **no execution authority**: the record stores a literal `executionAuthority: 'none'` that the parser enforces (any other value fails to parse), it holds no proposal, no preview grant, no session allowlist, no approved plan, and no reusable digest of anything but itself. Starting a segment only drafts the brief into the goal composer and focuses the workspace — the same "publishing a draft starts nothing" contract as every other drafting entry point — and every segment then passes the same preflight, exact-preview, policy, and human-review path as a hand-typed goal. A segment reference is a locally minted id, two timestamps, the witnessed run key, and a terminal status code; a segment whose end was never observed is closed as `segment-unwitnessed`, never invented into an outcome.

Storage scope, stated as the enforceable list: Assignments live **only** in client-side browser storage, under the single `localStorage` key `gimpshop:agentAssignments` — user-authored, local-only text. The brief is **never uploaded** (it is not project metadata and not a snapshot archive, so it sits outside the ADR 0002 Cloud-backup opt-in, and standalone builds have no upload path at all), and it **never enters a receipt, a run-history row, a procedure export, a handoff artifact, a `.gimpshop` archive, the automation manifest, or a job plan**. It is bounded (at most 50 Assignments, 2,000-character briefs, 16 KiB per record; live records are never evicted and a refused write reports itself rather than dropping work) and **deletable**: per-Assignment delete, a clear-all, and Erase Local Data, which removes every `gimpshop:`-prefixed key. The one honest exception: the brief **does** reach a provider when the operator starts a segment — because it is drafted into the goal composer and then travels the ordinary, unchanged goal path, after the operator has seen it in the composer and under the existing review machinery. It never travels from the store directly.

#### Project Fan-Out Substrate (Dormant)

The AX17 project fan-out substrate is an **isolated, unmounted implementation**. It has no reachable entry point in GIMPshop Web yet: no Project Hub control, Assignment control, workspace mount, provider declaration, or background coordinator imports it. A future lane must make the product-level entry and mounting decision before anyone can use the panel or conductor. The source and unit tests exist now so that decision can build on a closed, verified traversal boundary rather than inventing authority while wiring UI.

The substrate is interactive only. For an ordered project selection of N documents, it describes **N separate Agent Runs and N separate human reviews**, one document at a time; it never represents them as one batch run or an unattended Job. The first document is the canary, and no later document may advance until the person explicitly accepts that canary result. Every later witnessed result also stops at its own review. Skip and Stop remain explicit human decisions. A durable `reserved` row is not evidence that a photo opened: only an exact-target success result may move it to `open` and set `openedAt`. A cold-start-only helper narrows `reserved`, `open`, or `running` to `uncertain` without replaying any side effect; the future mounting lane must call that helper once at page initialization, never from an ordinary load or React remount. The honest disclosure names document, run, and review counts only — never tokens, money, or a duration estimate — and says that the tab must stay open. This is tab-open traversal metadata, not background work; it never closes a document tab to make room.

The plan names ADR 0060's `project-review-l` profile only as a checked policy description. Both the plan and ledger parse only literal `authority: 'none'`; neither grants `project-l`, session allowlists, consent, a proposal, or any other execution authority. Before opening each document, the dormant conductor re-reads the local Assignment and exact project revision, refuses while a run, pending draft, or occupied composer exists, and writes its local compare-and-swap reservation. Its future Canvas adapter must then prepare the target entirely in scratch state: preparation may not add a tab or change the active document. After that awaited preparation, the conductor re-reads Assignment, project, and exact source currency plus live tab capacity and all three Agent Run locks. Only the conductor may then invoke the prepared operation's synchronous, single-use commit, so no browser task can acquire a run or draft between the final fence and the document switch. The commit must return the exact Library document-reference id it confirmed; a fulfilled `Promise<void>` is not accepted as open evidence, and every abandoned preparation has a scratch-resource discard path. After persisting that confirmed open, the conductor re-reads Assignment and project currency plus a live active-document witness before it may place the Assignment brief byte-for-byte into the ordinary goal-draft mailbox and focus Agent Run. Drafting starts nothing: the person must still prepare and review the ordinary run, and every existing preview, consent, policy, and mutation-review gate remains in force. The local ledger database is covered by Erase Local Data; it stores traversal ids and statuses, not the Assignment brief, pixels, handles, provider output, consent, or receipts. Each compare-and-swap may change at most one target row; a caller cannot combine a review with the next reservation or skip several targets in one write. Once open or run evidence exists, later transitions preserve it byte-for-byte, except that a witnessed result's terminal time may advance monotonically when the operator subsequently marks that target skipped. Pre-run skips retain no invented open or run evidence. Canary review and acceptance are one atomic transition, as are a canary skip, rejection, and closure; no intermediate record can strand the first decision. Stop makes the ledger read-only, so a late run outcome or reload reconciliation cannot alter its receipt. Existing rows are fully parsed and digest-checked before their closed lifecycle may be used for capacity eviction.

#### Run Spend Disclosure (Counts, Never Money)

The BYO-key arming card states, before anything is sent, what arming buys in the provider's own unit: the run's request ceiling — the granted turns times the per-turn request cap, so at most 40 settled requests for a default 20-turn run, the same arithmetic the consent boundary above already publishes. The recipient in that sentence derives from the shared ADR 0046 recipient label, never an inline company name, and the sentence closes with the comparison surface's exact vocabulary: these are request counts, **never a cost or a price**.

The disclosure is deliberately figure-free, and the absence of a money figure is a decision, not a gap. Three facts the app cannot change make any currency estimate dishonest here: cancellation is client-side settlement only, so the app cannot tell whether provider generation or billing stopped; image input cost is metered vendor- and model-side and is not derivable in the client; and a shipped price table would go stale silently, with no gate to turn red. So GIMPshop Web states the count ceiling it can prove and says plainly that it cannot see the provider's bill. ADR 0059 remains unminted: this disclosure renders local constants, grants nothing, adds no network path, and **extends** the existing cost-guard tests (the burndown projection's no-figure pin and the compare dialog's currency pin) to the new surfaces rather than inverting either.

A transport failure on a BYO-key run is framed the same honest way — as a setup question, not an agent failure. `provider-unavailable`, `provider-request-failed`, and `timeout` render source-scoped copy that names the provider that actually refused the request and points at the stored key as **the most common cause**, with a Forget-and-repaste path. The copy never claims the key *is* wrong, because it cannot know: a 401, 403, 404, 5xx, and an offline fetch all collapse onto the same closed failure code (ADR 0046 §3 keeps that taxonomy frozen — the reframing is presentation keyed on the locally known run source, exactly like the local planner's own status copy). Companion and local-planner runs keep their shipped sentences byte-for-byte.

#### Park And Resume (Close Guards And Goal Redraft)

Leaving a live run is guarded at both doors. Closing the Agent workspace panel raises the existing
cost-stating confirm, which now offers **Park Run & Close** beside Keep Working and Close & Discard
Run whenever a safe-boundary checkpoint can actually be written — availability comes from the same
predicate the checkpoint writer refuses on, so the door is never offered where the save would be
declined, and a failed park leaves the workspace open rather than closing over the failure. Closing
or reloading the **tab** over a nonterminal run registers a run-scoped `beforeunload` prompt,
separate from the document's dirty-state prompt; it is deliberately prompt-only (no custom text,
which browsers ignore, and no write, which the unload window cannot await — the safe-boundary
auto-save has already covered every boundary).

Parking is a save, not a grant ([ADR 0058](adr/0058-agent-assignment-record.md)): it writes the same
`interactive-agent-run-v1` checkpoint the auto-save writes, with `executionAuthority: 'none'`
unchanged, plus one local Assignment record retaining the operator's own goal text (local-only,
never uploaded, deletable, covered by Erase Local Data). In Jobs, parked and auto-saved checkpoints
are deliberately indistinguishable — the Jobs graph may not read the agent graph (ADR 0024) — and
the row's copy is written to be true of both: a run of yours stopped at a safe point and is waiting
on you. An explicit resume still clears the run and restores zero authority; the one addition is
that when a stored Assignment brief's digest exactly matches the checkpoint's own plan digest, that
goal text is drafted back into the composer through the ordinary one-shot goal-draft mailbox. A
draft is not a run: the stage stays idle, nothing is prepared or consented, a mismatched or
superseded sentence is never restored, and continuing still requires a fresh exact preview and fresh
consent before any edit.

#### Numeric Verification Substrate (ADR 0067, Not Yet Wired)

[ADR 0067](adr/0067-numeric-verification-evidence.md) admits a second form of post-mutation
evidence: a harness-recorded **numeric verification** of the mutation the model itself predicted.
The substrate ships now; **no shipped behavior changes yet** — the inspect → act → verify fence
still accepts only a successful visual observation until the Agent workspace wiring lands, and the
**Not verifiable** reading for diff-only expectations on the immediate result card is unchanged.
Two pure modules carry the whole decision. A verification record is built from receipts the result
path already captures — the model-authored expectation's evaluation plus the checkpoint-diff
raster's whole-frame counts — and reads `verified` only when every closed condition holds: the
expectation was model-authored; every assertion measured and passed; the pass clears a 250 bp
near-band margin of every violable assertion bound; the edit changed at least 1 bp of sampled
pixels without saturating any channel beyond 250 of 255; the step's operation class is in the
closed non-destructive allowlist vocabulary; and the record's turn/action/revision triple matches
the journal's latest successful mutation. Any unmet condition falls through to the visual path
unchanged — never open. The record, never the verdict, is the evidence: outcome evaluations keep
their zero-authority contract unamended, the record is live-run local (never serialized, persisted,
or sent), and it grants nothing beyond the discharge — no mutation, no review skip, no consent, no
budget. Separately, a harness-authored **default expectation** ("this edit changed at least one
measurable pixel") makes unasserted mutations gradeable for the step classes that can honestly
carry it. It measures the edit's *effect*, never the model's *intent*: it is labelled
harness-authored, can never discharge the fence, never drives a repair, and feeds no provider
channel. The provider instructions teach the discharge condition already; a run only benefits once
the workspace wiring lands.

#### Segment Handoff (Posture Carry, Never Consent)

When **Continue in a New Run** starts a new segment, the workspace now carries a second, strictly
local record beside the goal draft: the **segment handoff**. It holds exactly five things — the run
source the previous segment actually ran on, that segment's composed provider identity, the
plan-mode gesture, the previous segment's unserved-clause remainder (the ADR 0024 list the receipt
already states), and the Assignment link when one was bound. The remainder renders under the
continuation card and the **Continuing from your last run** panel as "Not done in the last
segment"; it is operator-derived display text and never rides a request — the wire continuation
context stays the closed three-field record above, byte-identical.

The invariant that binds this record: **a segment handoff carries delegation posture and never the
two per-run safety gestures.** Every segment prepares its own fresh exact preview from live pixels
and obtains its own consent decision for it; nothing in the handoff can skip the preparation, reuse
a prior segment's prepared preview, generation, digest, or consent stamp, or pre-answer the consent
question ([ADR 0061](adr/0061-segment-scoped-preview-consent.md) kills every standing
preview-consent grant at the continuation seam, and no shipped grant survives one). Each new
segment also keeps its own full fresh budget, journal, checkpoint plan, policy gates, and reviews —
the previous segment's journal is never concatenated into the new one, so the ADR 0026 mutation
accounting starts every segment at zero.

The carry also closes a hole: a continued segment can no longer change provider silently. The
handoff pins the previous segment's composed provider identity, and a continued run whose identity
no longer matches refuses to start with the coded status `segment-source-changed`, explains itself
beside the composer, and clears the handoff — the very next start is an ordinary fresh run on
whatever source is now selected. Dismissing the continuation panel discards the handoff the same
way. The restored source choice is explicit rather than `auto`, so a companion that disconnects
between segments blocks the run visibly instead of silently rerouting it.

#### On-Device Ghost Preview

For a settled goal that the keyless local planner recognizes, the goal composer can show an
**On-device preview** before the operator continues. The storyboard is the deterministic local
planner's ordinary first turn: it lists the complete fixed plan where one exists, including its
read-only baseline inspection and closed directional predictions. It captures no pixels, writes no
editor state, opens no document branch, spends no provider turn, and makes no network request. A
local-planner refusal is shown verbatim and is framed only as the small shipped lexicon's answer,
not as a verdict on what a provider-backed run might do.

Pixel rendering is a separate **Ghost preview** gesture. It is offered only when every mutating
step maps to the existing non-destructive preview families. The renderer rebinds each step to the
transient revision, runs all steps through the checked executors in one disposable document branch,
takes one bounded composite (350,000 bytes, 512 px maximum edge), and resolves only after proving
the exact original document object, History object, and local document generation were restored.
The resulting thumbnail is explicitly uncommitted: no receipt, mutation allowance, approval,
preview-transfer consent, checkpoint, or History entry comes out of the branch. Selection and mask
plans are refused whole rather than rendered partially.

The offer is capped at eight staged steps and 24 megapixels. If the last measured render took more
than four seconds, later offers in that tab are withdrawn with an honest slow-device sentence; no
device sniff or persisted performance profile is used. Rendering temporarily activates the
editor's existing isolation guard, so it never runs while the operator is typing and focus returns
after the guard clears. **Continue with Exact Preview** is still the composer's existing primary
action. Approval remains on the ordinary plan card, and the run re-derives and rechecks every
proposal through its unchanged policy and consent path.

One process-local handoff retains the latest thumbnail behind a compound identity: plan action
digest, goal digest, planner version, concrete staged-act digest, synthetic run id, document id,
revision, and generation. No current plan-card consumer reads that handoff; it exists so a later
workspace change can display the bytes only after every identity field matches, and otherwise must
discard them. The handoff is never persisted, serialized, uploaded, or treated as execution
evidence.

#### The Plan Board: A Tighten-Only Editable Plan, And A Prediction Scorecard

The plan review card's two gestures, Approve and Decline, are joined by a closed, tighten-only edit
the operator can make before approving. A plan step can be marked **"Review this step exactly"**,
holding that one mutating step to exact per-edit review even when the plan's own timing would defer
it to the milestone check, and the plan can be **truncated to a shorter prefix** — "Stop the plan
after this step" — dropping every step after the chosen boundary. Both gestures only ever narrow
what an approval can do: a posture never re-times review *away* from the human, and a truncation is
always a prefix, so the retained steps keep their original position and the edited plan's authority
envelope (edit count, visual-check count, and turn count) is componentwise no larger than the
proposed plan's. Reordering a step and deleting one out of the middle are deliberately absent —
either one desyncs the plan from what the agent was told to expect and tears the plan down on the
next proposal regardless, so both are a decline with extra steps, not a tightening.

An edited plan is never assembled by hand: approving it re-submits the edited step array through
the same admission path the original proposal went through, so every existing plan refusal (too
short, a forbidden step, a policy-blocked step, over budget) applies to it exactly as it would to an
unedited plan. An edit that would make the plan inadmissible produces no plan at all, never a
partially-approved one.

The **plan prediction scorecard** is the other half: every mutating plan step already showed the
operator a directional prediction (or the honest "no reliable direction predicted" line) before
approval, and the harness already measures the actual before/after result at commit time. Until now
neither number was ever compared against the other. The scorecard is that comparison and nothing
more — a bounded tally of how many predictions held, missed, or could not be measured locally, shown
in words, never as a percentage or a score. It exists only for locally-planned runs; a hosted
provider's plan carries no predictions by written design, so its scorecard chip never renders. A
measured miss against a plan's own stated direction, while a standing per-edit-class approval is
active, withdraws that standing approval and returns the run to reviewing every change — the one
automatic authority change this repository permits without a review-timing ADR, because it can only
ever tighten, is reversible from the ordinary allowlist control, and is always announced in words at
the moment it happens.

## Local Product Separation From the Shell

`marketplace:batch` prepares candidates from local PNG/JPEG files without a browser or provider:

```sh
npm run marketplace:batch -- --in /shop/sources --out /shop/candidates --profile shopify --sam none --format png --subject-policy auto --hole-policy background
```

The supplied `--mask-dir` matte or source alpha takes precedence. For opaque photographs, a near-uniform
border admits the full-resolution TypeScript flood route on white, grey or coloured studio backgrounds.
It removes small compact disconnected islands, preserves long thin pieces, and refines the soft edge
against source colours using the shared size-relative feather helper and linear-light colour unmixing.
Opaque interior colours remain unchanged. Large disconnected parts remain visible and fail the debris
check. A gentle gradient may be admitted; texture or an unreliable border requires a qualified local
model or a reviewed supplied matte for extraction. With neither available, the full photograph is
retained without a subject crop, rather than guessing that a high-contrast label is the product.
All such uncertainty fails segmentation QC and is retained
in `exceptions.jsonl`, including the source binding, reason, matte path, measurements and output verdicts.

`--subject-policy` accepts `auto` (default), `opaque`, `thin`, `transparent` and `reflective`. The last
three retain the whole source for a supplied matte instead of attempting an unsafe extraction.
Undetectable low-contrast subjects, substantial shadow-versus-product ambiguity and masks occupying
the source frame also retain the source without a subject crop. These are exceptions, not successful
cutouts. Detection is heuristic: `auto` cannot identify every transparent or reflective product; use
the explicit policy when listing facts identify one. Small neutral shadows on a near-white background
can be removed; a large pale region is retained as ambiguous. `--hole-policy background` (default)
opens enclosed regions matching the border colour above the small-detail threshold, and holds the
candidate because that region could also be product detail. `preserve` retains enclosed regions.
Neither policy silently claims to distinguish a white label from an opening. Model masks also preserve
enclosed regions under `preserve`, with a review reason when this fills a model opening; that policy
is part of mask-cache identity. When only an unqualified heuristic is available, `preserve` retains
the source rather than guessing its interiors. Supplied masks and source alpha remain authoritative.

`--sam none` remains the default. To opt into an installed native model, use the existing
`--sam sam31 --sam31-python /absolute/python --sam31-checkpoint /absolute/checkpoint --sam31-code-root /absolute/code`
flags. Preflight verifies the pinned runtime and waits for its ready handshake before it can serve
images. The shipped SAM adapter requires Apple MPS; it is not a CPU/CUDA model implementation. Missing
or unqualified inference is reported as unavailable, while local candidates continue. No model is
downloaded, no paid provider is called and no key is read. Python with the existing NumPy/SciPy helpers
remains required for fallback cutouts and optional shadows; the plain matte itself uses TypeScript.

The additive files are `preflight.json` (actual local/model availability and zero provider requests/spend),
`masks/<source-sha256>.matte.png` (final source-grid alpha), `masks/<source-sha256>.foreground.png`
(straight foreground RGB in an opaque carrier), and `exceptions.jsonl`. The report's per-image
`segmentation` records the actual route, status, reason, matte/foreground paths and local evidence.
Existing report/CSV/image paths and flags remain available. The JSON report schema identifier stays
`marketplace-batch-report-v1` with additive fields and route values; consumers must accept unknown
additive fields and recognize `plain-background` and `source-retained`. A completed run still exits 0
even with failed images; usage or runtime failure exits 2. Inspect the report and exception ledger before
using candidates downstream. Bad images retain error rows while eligible siblings continue. An unreadable
source has an empty digest and zero dimensions because no bytes could be inspected; it receives no candidate.

Geometry and white-background QC do not recognize attached clutter, over-product badges, lettering,
identity or transparent materials. Local evidence says `semanticChecks: unchecked`; existing verdicts
also retain their `notChecked` list. A numerical pass is not customer approval. These algorithms have
synthetic regression coverage; real-photo quality remains unverified when no real photographs are
available. The on-screen Ask cutout keeps its separate browser-model admission and publication flow.

### Synthetic Catalogue Measurement (2026-11-14)

The CLI survey's generated 20 listings contain 24 valid images and one corrupt PNG, including one
12 MP source. The comparison uses the same inputs and `--profile shopify --sam none --format png
--concurrency 2`, with final 2048-square candidates. No real photographs exist under the fixture path
in this checkout. Source-grid IoU uses masks reconstructed from the generator's drawing geometry,
not human annotations; badge extensions and clutter are outside that proxy reference. The baseline
matte capture uses the previous cutout helper with production JS-decoded pixels and the survey's
recorded final route. The measurements cannot qualify real products or semantic preservation.

| Observation, 24 valid images | Survey baseline | Local separation |
| --- | ---: | ---: |
| Mean silhouette IoU, source grid | 0.9106 | 0.9304 |
| IoU tenth percentile | 0.7455 | 0.7487 |
| Mean output inner-fringe ΔE2000 | 3.3420 | 1.2124 |
| Mean source exterior residual proxy, 0–255 | 18.5196 | 11.2564 |
| Pass / warning / failure outputs | 1 / 16 / 7 | 0 / 6 / 18 |
| Corrupt-source errors, continued | 1 | 1 |
| First full CLI wall seconds | 94.923 | 55.719 |
| Repeated full CLI wall seconds | 74.016 | 45.523 |
| Median reported segmentation + cutout milliseconds | 2823.85 | 161.4 |

Output fringe is the existing checker's inner-band comparison against the nearest opaque core colour,
measured after decoding the exported PNG. The source exterior proxy is the mean of per-image maximum
RGB-channel distances from white within three pixels outside the reference silhouette, using an sRGB
over-white diagnostic composite; clutter crossing that band raises it, and it is not a colorimetric
score. Report-stage timings overlap under concurrency. CLI wall times include saved mattes/foregrounds
and reports; other machine activity was not controlled, so these are observations rather than an SLA.
Across two final runs, all 72 saved image artifacts match byte for byte (24 candidates, 24 mattes and
24 foregrounds). Per-image routes, status, reasons, evidence, output metrics and verdicts also match;
only creation time and measured stage times are excluded from that comparison.

The former sole pass, SKU-018, still has visible clutter and now fails with an explicit uncertainty
reason. SKU-003, SKU-008 and SKU-013 also retain substantial clutter and fail. Handle interiors improve;
badges and watermark remain. More failures reflect stronger review requirements, not automatic customer
acceptance. Chromium at 1440 × 900 displayed the saved candidates, including the 12 MP-source result
and former false pass, with no page errors or external requests. The two-test marketplace browser spec
passed. Native SAM inference and real-photo quality were not exercised.

## Browser Boundaries

Browser automation remains 100% client-side. The browser API lives only on the current page; it does not add a backend or remote control channel. Recipes can run exports, but browser download prompts and clipboard permissions still require browser/user-gesture cooperation.

The Automation panel batch runner is browser-native (offline command-line pipelines are listed above): choose multiple PNG/JPEG/WebP files in the Automation panel, then Run Batch opens each file locally, applies the selected recipe, and triggers that recipe's export steps. Browser download prompts may still ask where files should land.

## Product-set consistency from the shell

Use `catalogue:consistency` to measure grouped local source photographs, then `catalogue:fix`
to write source-hash-bound PNG candidates with per-image operation manifests. Both commands
use only installed local code; no provider requests or editor document changes occur. See
[measurements, commands and limits](manual/catalogue-consistency.md).
