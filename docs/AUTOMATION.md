# Automation and LLM Tooling

GIMPshop Web's automation layer is built around recipes: small JSON documents that describe repeatable designer loops using existing editor capabilities. Recipes prefer editable actions such as photo actions, look presets, text layers, style presets, colors, canvas sizing, and export settings.

## Designer Loops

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

The live editor command registry extends that compact recipe surface to menus, tools, tool options, look presets, layer-style presets, and text-style presets. An agent should call `listEditorCommands({ query?, group?, includeDisabled?, limit? })`, inspect one semantic id with `previewEditorCommand({ id })`, and then call `runEditorCommand({ id, confirmed?, allowUi? })`. Those semantic ids also back command-palette recents and favorites, so inserting a new menu item cannot silently retarget a saved command. Destructive and external commands require explicit confirmation; commands that open a dialog require `allowUi` and still leave the human in control of the dialog. Execution awaits promise-returning editor work and rejects explicit no-op receipts, so a following export cannot race ahead of a deferred photo action. Results distinguish `completed`, synchronous `invoked`, and `opened-ui`; generic receipts and before/after status participate in OpenAI mutation proof, while read-only tool loops remain unverified instead of receiving a false success badge. The view-only `editor.view.toggle-before-after-compare` command can show the on-canvas Before-effects split without confirmation and reports its state under `effectComparison`; it never counts as document mutation proof. Save, export, compositor snapshots, and status document facts remain canonical After while that inspection view is open.

Recipes can also declare parameters and use `{{parameterId}}` placeholders in string fields such as text content, text layer names, colors, export suffixes, and operator notes. The Automation panel shows a Job Parameters JSON editor for templated recipes, and the runtime records the resolved values in the Run Report. For social, thumbnail, product, and client-proof loops, the Variant Queue editor can run the same templated recipe across multiple parameter sets and produce one multi-variant report.

## Recipe Contract

The TypeScript source of truth is src/lib/automation/recipes.ts.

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

## LLM Use

LLMs should generate JSON that matches AUTOMATION_RECIPE_SCHEMA and call the equivalent of gimpshop.validate_recipe before asking a browser session to run it.

The editor exposes the same artifacts in three places:

- Browser automation API: window.gimpshopAutomation exposes listRecipes, listTaskPacks, getTaskPackCommand, getCreativeBriefExample, planCreativeBrief, getManifest, getPrompt, getStatus, runOpenAiEdit, runOpenAiMockSmoke, runOpenAiMockSourceImageSmoke, createBlankDocument, openImageDataUrl, createAndRunRecipeJson, createAndRunRecipeJsonVariants, validateRecipe, importRecipeJson, deleteCustomRecipe, runTaskPackById, runRecipeById, runRecipeJson, runRecipeVariantsById, and runRecipeJsonVariants for browser agents. The document bootstrap method accepts width, height, optional name, and optional dpi; the image bootstrap method accepts a PNG/JPEG/WebP data URL plus optional name/mode and opens it through the normal image decoder; the OpenAI edit method accepts an instruction plus optional document/sourceImage/model/maxRounds/includeImageContext fields, can open the source image before the provider call, and uses the session-stored key; the OpenAI mock-smoke method needs no key and runs the same bridge path with a deterministic mocked Responses payload; the OpenAI mock source-image smoke also opens an embedded PNG through the normal decoder before the mocked edit run, proving file import, instruction handoff, and source-image report wiring without a provider key; the create-and-run methods combine a document payload with generated recipe JSON; creative-brief methods return an example brief or plan a brief into a job sheet, run manifest, and first Agent Command without mutating pixels; task-pack methods list the shipped designer loops, return their exact Agent Command JSON, or create the pack canvas and run it by id; the single-run methods accept an optional variables object; the variant methods accept a jobs array.
- Automation panel: copy/download the selected .gimpshop-recipe.json, import generated recipe JSON, plan creative briefs into job sheets, run saved custom recipes, paste bridge-compatible JSON into Agent Command, copy/download run reports, and check Agent Bridge readiness with Run Self-Test.
- Designer Loop Packs: load or copy ready Agent Command JSON for common designer loops without hand-authoring a command payload.
- Agent Capability Map: the generated manifest and agent kit include agentCapabilities / manifest/agent-capabilities.json, a compact table of every browser command, supported transports, input shape, side effect, document requirement, Run Report expectation, and validation command.
- Edit menu / command palette: Copy Automation Recipe Pack, Copy LLM Automation Prompt, Download Automation Recipe Pack.
- Agent playbook: the Automation panel can copy or download a Markdown playbook for browser agents, and the generated manifest includes the same content at `agentPlaybook.content`.
- Local scripts: npm run automation:manifest writes docs/generated/gimpshop-automation-tools.json, including the prompt, schemas, recipes, designer loop task packs, capability map, API-safe function tool definitions, tool-call adapter, tool manifest, agent playbook, local creative-brief planner, local task-pack index, local job-sheet schema/index, agent-kit command, and local validation command. npm run automation:agent-kit writes a portable folder with the manifest, prompt, playbook, machine-readable capability map, manifest/openai-tools.json, browser transport snippets, schemas, creative brief plus Agent Command examples, an OpenAI AI Edit Agent Command example, an LLM tool-call example, validation commands, and preflight report for LLM/browser-agent onboarding. npm run automation:tool-call converts LLM function-call JSON into visible Agent Command JSON and accepts both API-safe names like gimpshop_plan_creative_brief and canonical names like gimpshop.plan_creative_brief. npm run automation:openai-smoke runs the OpenAI harness smoke path in safe mock mode, can attach a local PNG/JPEG/WebP with --image, or, with --live and OPENAI_API_KEY, can call the real OpenAI Responses API. npm run automation:openai-edit can run in deterministic --mock mode, uses OPENAI_API_KEY for live planning, turns an arbitrary instruction plus optional local image into validated Agent Command JSON without asking the browser to call OpenAI directly, or writes a browser-owned OpenAI command with --browser-command-out so the app opens the embedded image and calls OpenAI from the session key. npm run automation:brief turns a compact creative brief into a job sheet or a full validated bundle queue. npm run automation:task-pack lists packs, inspects one pack, or emits ready Agent Command JSON. npm run automation:job-sheet reads a compact queue file and emits one validated handoff bundle per designer-loop job. npm run automation:validate validates generated recipes, Agent Command JSON, job sheets, creative briefs, or the shipped manifest contract before a browser session runs anything.

## OpenAI AI Edit Harness

Browser agents should run the OpenAI preflight status before live provider calls. It returns capabilities plus a recommended next action, so mock proof, source-image edit readiness, current-image edit readiness, and live provider readiness stay distinct without exposing secret material.

In Pro, the Automation panel includes an AI Edit block marked with `data-automation-openai-harness="ready"`.
Switch to Pro when a human needs the panel; browser APIs and Agent Command transports remain active in Essentials.
It is a client-side OpenAI Responses API harness: paste an OpenAI API key for the current browser session, choose a model, enter a natural-language edit instruction, optionally choose a PNG/JPEG/WebP source image in the AI Edit block, and click Run AI Edit. The direct picker is exposed through `data-automation-openai-source-file` and `data-automation-openai-source-file-name`; the last run's source-image label is exposed through `data-automation-openai-run-source-image-name`; and the Markdown report includes a `Source image` line so browser agents can prove which file was used. The default model is `gpt-5-mini`; override it only when the target key/account supports another Responses API model. The key is stored only in `sessionStorage` under `gimpshop:openaiAutomationApiKey`; the model name is stored in `localStorage` under `gimpshop:openaiAutomationModel`.

The harness lives in `src/lib/automation/openaiHarness.ts`, with browser-specific run helpers in `src/lib/automation/openaiBrowser.ts`. It sends the existing API-safe function tool definitions to OpenAI, strips internal manifest metadata before the request, sets `store: false` on Responses requests, parses `function_call` response items, converts them through `automationToolCallToAgentCommand`, then dispatches the validated Agent Command through the browser event bridge. For simple single-operation edits, the tool set includes `gimpshop_apply_photo_action`; for compound edits, the model can still call recipe tools that include `apply-photo-action`, look presets, text layers, export steps, and operator notes. When a document is open, the browser helper attempts a compositor snapshot first and falls back to a DOM canvas capture before attaching a downsampled PNG as a Responses `input_image` data URL, so the model can use visual context while still producing editable GIMPshop commands. The panel shows a compact run summary in `data-automation-openai-harness-result="ready"`, mirrors the last executed command into the existing Agent Command textarea, exposes verification state through `data-automation-openai-mock-verification` plus `data-automation-openai-live-verification`, and can copy or download a Markdown AI Edit report through `data-automation-openai-report-copy="ready"` and `data-automation-openai-report-download="ready"`. Browser run summaries, smoke JSON, and `automation:openai-edit` CLI reports include `mutationProofs`, with applied step counts, document/export evidence, and validation status for each OpenAI tool call. Successful panel reports also include a `Run Metadata` JSON block with response ids, tool names, rounds, command count, tool-call count, and image-context source so browser agents can parse audit data without scraping prose. The generated Markdown is also exposed at `data-automation-openai-report-text="ready"` so browser-agent smoke tests can verify the handoff content without relying on clipboard readback.

`npm run automation:openai-edit -- --mock --instruction-file ./edit-instructions.txt` uses a deterministic mocked Responses payload that picks a supported photo action from instruction keywords, so long instruction prompts, image-context plumbing, command output, and mutation-proof report fields can be verified without a provider key before rerunning live with `OPENAI_API_KEY`. If `maxRounds` is exhausted after a tool call, the CLI exits nonzero and marks the report as failed, but still writes the partial Agent Command JSON and `mutationProofs` so the user can inspect the edit intent instead of losing it. The checked-in examples `docs/generated/openai-automation-edit-mock-report.json` and `docs/generated/openai-automation-edit-agent-command.json` show the expected no-key CLI output shape; `docs/generated/openai-browser-mock-edit-visible-command-report.json` records the generated mock Agent Command passing through the visible browser panel path.

The same harness is exposed to browser agents as `window.gimpshopAutomation.runOpenAiEdit({ instruction, document?, sourceImage?, model?, maxRounds?, includeImageContext? })`, `window.gimpshopAutomation.runOpenAiMockEdit({ instruction, document?, sourceImage?, model?, maxRounds?, includeImageContext? })`, `window.gimpshopAutomation.openImageDataUrl({ dataUrl, name?, mode? })`, `window.gimpshopAutomation.runOpenAiLiveSmoke()`, `window.gimpshopAutomation.runOpenAiMockSmoke()`, `window.gimpshopAutomation.runOpenAiMockSourceImageSmoke()`, the DOM event commands `run-openai-edit` / `run-openai-mock-edit` / `open-image-data-url`, and the visible Agent Command inbox commands `{ "command": "run-openai-edit", "payload": { "sourceImage": { "dataUrl": "data:image/png;base64,...", "name": "source.png" }, "instruction": "..." } }` and `{ "command": "run-openai-mock-edit", "payload": { "instruction": "Remove haze from this foggy product photo." } }`. The generated `browser/openai-mock-run-ai-edit.js` and `browser/openai-run-ai-edit.js` snippets read `window.GIMPSHOP_OPENAI_EDIT_SOURCE_IMAGE` when present, or a full `window.GIMPSHOP_OPENAI_EDIT_PAYLOAD` override. The mock-run snippet defaults to an embedded `openai-mock-source.png`, uses deterministic instruction keyword routing, verifies the source-image name in the report, and never reads a provider key; the live-run snippet calls OpenAI with the session key already pasted into the AI Edit panel. The optional `sourceImage` payload opens a PNG, JPEG, or WebP data URL through the normal image decoder before the instruction run receives the canvas snapshot, and its sanitized filename is carried into the run event/report as `sourceImageName`. The optional `document` payload is still useful for blank-canvas cold-start runs, or as a target canvas when `sourceImage.mode` is `place`. Do not put API keys in Agent Command JSON; the live command reads the key already pasted into the AI Edit session field, the mock command never reads a provider key, and secret-bearing OpenAI edit commands are rejected. Successful browser API runs emit `gimpshop:openai-automation-run`, which the AI Edit panel consumes to update the run summary, Mock/Live badge, executed instruction, snapshot label, run source-image label, and `data-automation-openai-report-text="ready"` report. If `maxRounds` is exhausted after one or more tool calls, the harness reports the run as incomplete rather than silently marking success; inspect the current document or rerun with a higher `maxRounds`.

Failed live attempts also create a Markdown AI Edit report instead of only showing a toast. The report root exposes `data-automation-openai-report-status="failed"`, keeps copy/download controls available, includes a `Failure Details` section, and redacts OpenAI-style API keys or bearer tokens before the text is written into `data-automation-openai-report-text="ready"`. Rejected provider transports are reported as Responses API reachability failures with network/CORS/endpoint/model guidance, while HTTP responses still include their status/body text.

The AI Edit block also includes a no-key `Mock Run` control exposed as `data-automation-openai-mock-edit="ready"`, a no-key `Mock Smoke` control exposed as `data-automation-openai-mock-smoke="ready"`, a no-key `Mock Image` control exposed as `data-automation-openai-mock-source-smoke="ready"`, and a key-backed `Live Smoke` control exposed as `data-automation-openai-live-smoke="ready"`. Mock Run and the visible `run-openai-mock-edit` Agent Command use the current typed or payload instruction and optional selected/source image, pick a deterministic supported photo action from instruction keywords, dispatch the returned `gimpshop_apply_photo_action` command through the browser bridge, and write the same report as the live harness without making a network request. Mock smoke creates a tiny document when needed, attaches any available canvas snapshot, runs the same browser helper with a deterministic mocked Responses fetcher, and writes the same run summary to `data-automation-openai-harness-result="ready"`. Mock Image first opens an embedded PNG named `openai-mock-source.png`, then runs the same mocked edit path and requires the panel/report to expose that source image name. Live smoke uses the session OpenAI key and the same deterministic denoise instruction against the real Responses API, then marks Live verified only after the OpenAI tool call validates and runs through the editor bridge. Passing Mock Run or `run-openai-mock-edit` proves arbitrary instruction handoff plus editor mutation without a provider key; passing mock smoke proves the local harness and editor mutation path; passing Mock Image additionally proves the browser source-image import and source-image report path; passing live smoke proves the provider path for the pasted key/model. The compact Mock/Live strip is status only: Mock becomes verified after a deterministic mock run/smoke passes, while Live becomes verified only after a key-backed OpenAI run succeeds.

Provider smoke:

    npm run automation:openai-smoke -- --mock
    npm run automation:openai-smoke -- --mock --image ./sample.png
    OPENAI_API_KEY=... npm run automation:openai-smoke -- --live --action denoise
    OPENAI_API_KEY=... npm run automation:openai-edit -- --image ./sample.png --instruction "Denoise this image" --out ./openai-edit-report.json --command-out ./openai-edit-agent-command.json
    npm run automation:openai-edit -- --image ./sample.png --instruction "Denoise this image" --browser-command-out ./browser-openai-edit-command.json
    npm run automation:openai-edit -- --mock --queue ./openai-edit-queue.json --out-dir ./openai-edit-runs

Mock mode never makes a network request; it proves the harness loop, tool-call conversion, and expected image-action command shape. Add `--image ./sample.png` when a CLI smoke should include real image context in the outgoing Responses `input_image` payload; the JSON report then includes `imageContextIncluded` and `imageContextLabel`. Live mode calls OpenAI and fails unless the model returns a tool call that validates to the expected `apply-photo-action` command. Use `npm run automation:openai-edit` when a local agent should send arbitrary instructions to OpenAI and receive pasteable Agent Command JSON without depending on browser CORS; add `--command-out ./openai-edit-agent-command.json` to write the first validated command as a standalone browser-ready file. Use `--browser-command-out ./browser-openai-edit-command.json` when the browser should own the provider call: the generated command embeds the source image data URL when `--image` is present, otherwise includes a blank 1080px document fallback, then calls OpenAI using the session key already pasted into the AI Edit panel. Use `--queue ./openai-edit-queue.json --out-dir ./openai-edit-runs` for repeatable instruction batches; the queue format is `{ "mock": true, "jobs": [{ "id": "dehaze-product", "instruction": "Remove haze.", "image": "./sample.png" }] }`, and each job folder receives `report.json`, the first replayable `agent-command.json` when one exists, plus a root `queue-summary.json`. For arbitrary no-key browser proof, validate and paste `automation-agent-kit/examples/openai-mock-edit-agent-command.json`, click `Mock Run` in the AI Edit block, or set `window.GIMPSHOP_OPENAI_EDIT_INSTRUCTION` / `window.GIMPSHOP_OPENAI_EDIT_PAYLOAD` and run `automation-agent-kit/browser/openai-mock-run-ai-edit.js`; all three use the real page bridge with deterministic instruction routing, while the generated snippet and example open `openai-mock-source.png` by default and verify the source-image report line. For fixed browser-level proof without a real key, click `Mock Smoke` or run `automation-agent-kit/browser/openai-mock-ai-edit-smoke.js`; both verify the editor applies the `denoise` photo action. For no-key browser proof with an actual source image, click `Mock Image` or run `automation-agent-kit/browser/openai-mock-source-image-ai-edit-smoke.js`; both open `openai-mock-source.png`, run the mocked edit, and verify the panel report carries the source image name. For browser-level provider proof with a real key, paste the key into the AI Edit session field and click `Live Smoke`, or run `automation-agent-kit/browser/openai-live-ai-edit-smoke.js`; the generated panel report source becomes `live-smoke` and the Live badge becomes verified only on success. For live arbitrary instruction handoff, set `window.GIMPSHOP_OPENAI_EDIT_INSTRUCTION` or `window.GIMPSHOP_OPENAI_EDIT_PAYLOAD` and run `automation-agent-kit/browser/openai-run-ai-edit.js`. Pair a passing live report with `automation-agent-kit/examples/photo-action-agent-command.json` in the browser when you need a full provider-plus-editor completion audit.

There is still no backend. This matches the project contract, but it also means production deployments should not hard-code shared API keys in source or public environment variables. For local use, paste a personal OpenAI key into the panel session field. For hosted use, add a user-owned key flow or an external secret-preserving proxy before broad distribution.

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

Supported event commands are list-recipes, list-task-packs, get-creative-brief-example, plan-creative-brief, get-task-pack-command, get-manifest, get-prompt, get-status, list-editor-commands, preview-editor-command, run-editor-command, create-blank-document, create-and-run-recipe-json, create-and-run-recipe-json-variants, validate-recipe, import-recipe-json, delete-custom-recipe, run-task-pack-by-id, run-recipe-by-id, run-recipe-json, run-recipe-variants-by-id, and run-recipe-json-variants. create-blank-document takes `{ width, height, name?, dpi? }`. plan-creative-brief takes a creative brief object, `{ brief }`, or a JSON string and returns the generated job sheet, run manifest, warnings, and first Agent Command JSON. list-editor-commands takes `{ query?, group?, includeDisabled?, limit? }`; preview-editor-command takes `{ id }`; run-editor-command takes `{ id, confirmed?, allowUi? }`. create-and-run payloads take `{ document, json, variables? }` or `{ document, json, jobs }`. Task-pack get/run payloads can be a plain task pack id string or `{ id }`. Single-run payloads can be a plain recipe id / recipe JSON string, or `{ id, variables }` / `{ json, variables }`. Variant payloads are `{ id, jobs }` or `{ json, jobs }`.

Run methods also dispatch `gimpshop:automation-report` with `{ kind, source, result }`. The Automation panel listens for that event and renders the same copyable/downloadable report card, so agent work remains visible to the human operator.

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

The visible Agent Command inbox accepts the same command names as the DOM event bridge: `list-recipes`, `list-task-packs`, `get-creative-brief-example`, `plan-creative-brief`, `get-task-pack-command`, `get-manifest`, `get-prompt`, `get-status`, `run-openai-mock-edit`, `run-openai-edit`, `create-blank-document`, `create-and-run-recipe-json`, `create-and-run-recipe-json-variants`, `validate-recipe`, `import-recipe-json`, `delete-custom-recipe`, `run-task-pack-by-id`, `run-recipe-by-id`, `run-recipe-json`, `run-recipe-variants-by-id`, and `run-recipe-json-variants`. Read-only, planning, and document bootstrap commands write a machine-readable result textarea marked with `data-automation-agent-command-result="ready"`; run commands still create the normal Run Report card. `get-status` returns document readiness, active layer, selection, history, viewport, colors, memory, save state, and recipe counts.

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

## Browser Boundaries

Automation remains 100% client-side. The browser API lives only on the current page; it does not add a backend or remote control channel. Recipes can run exports, but browser download prompts and clipboard permissions still require browser/user-gesture cooperation.

The current batch runner is browser-native: choose multiple PNG/JPEG/WebP files in the Automation panel, then Run Batch opens each file locally, applies the selected recipe, and triggers that recipe's export steps. Browser download prompts may still ask where files should land.
