# Automation, recipes, and batches

This chapter covers the repeatable, deterministic side of GIMPshop Web: **recipes** (small JSON
documents describing a designer loop), the **Automation panel** that runs them, **task packs** and
**creative briefs** that generate them, **parameters** and **variant queues** that vary them, **run
reports** that record what happened, and **project batch automation** with its durable **Activity**
ledger, pause, cancel, and recovery.

Recipes are validated locally and execute the same editor actions you can drive by hand. Their exports use the ordinary browser download path. No recipe step contacts a model provider, and this recipe surface accepts no provider key. A recipe cannot enable Cloud backup or use its project upload authority. See [Ask](ask.md) for its separate model and image-engine sharing choices.

On a project grid, **Project options ▸ Apply Recorded Steps…** opens the local recipe runner.
Use **Looks…** on the project page to review samples and save a look for a set.

---

## Use a saved project look from the command line

Save a look through **Looks…** first. Put each command below in its own JSON file.
Use the same loopback origin and Chromium profile that hold your project, and choose a new output
directory for each call. For example, to list looks from a local development server:

```sh
npm run automation:project -- --url http://127.0.0.1:38100 --profile ./catalogue-profile --command list.json --out ./list-receipt
```

The CLI prints JSON with `command`, `elapsedMs`, `result` and `filesWritten` and saves the same
receipt in the output directory. The examples show the `result` value. Get project and photo IDs
with `list-projects` or `list-project-documents`.

**List saved looks** with `list.json`. Each look includes its versions, settings and compatibility.
Coverage counts each eligible photo once across the look's versions.

```json
{"command":"list-project-looks","payload":{"projectId":"p"}}
```

```json
{"projectId":"p","looks":[{"methodId":"studio","name":"Studio","versions":[{"version":1,"name":"Studio","compatible":true,"settings":{"width":800,"height":800,"background":"#ffffff","shadow":"keep","tone":{"mode":"preserve"},"margin":0.15,"anchorClipped":false,"subjectPrompt":null,"parameters":{"margin":0.15}}}],"coverage":{"kept":0,"ready":0,"needsCheck":0,"noLookYet":3,"preparing":0}}]}
```

**Prepare a look** with `run.json`. Omit `version` for the latest saved version and `documentIds`
for all eligible photos. One job accepts up to 256 photos. An earlier editor version prompts you to
try the look on samples again. Unreadable sources are returned by ID if at least one photo can run.

```json
{"command":"run-project-look","payload":{"projectId":"p","methodId":"studio","version":1,"documentIds":["a","b"]}}
```

```json
{"projectId":"p","methodId":"studio","version":1,"jobId":"job-1","unreadableDocumentIds":[]}
```

The receipt identifies the queued job. The standalone CLI keeps its browser open while the job is
queued or running, for up to 900 seconds (15 minutes) after printing the receipt. Use
`--timeout-seconds SECONDS` to set a different wait. Timeout and Ctrl+C leave the job in **Activity**
without requesting pause or cancellation. Closing the CLI browser can interrupt a job it was
running. Reopen **Activity** to see its state and resume it.

The job prepares separate results on this device. To keep any of them, open **Activity → Review Results**
and choose **Keep** in the editor. On a cold cache, preparing a look may fetch the on-device object
model once from Hugging Face (`huggingface.co`, via `us.aws.cdn.hf.co`), the same download the
editor uses. The run otherwise makes no external network request. The command-line path skips the
paired local SAM worker, so an engine-written look that names a product can give different results
when run in the editor. On-device checks also cannot see a very pale near-white detached object (such
as RGB 245 on white) outside the product or an approved mark crop; inspect results before keeping.

| `run-project-look` exit code | Outcome |
| --- | --- |
| 0 | The job finished and prepared at least one result. Read results for any photos that need a check. |
| 1 | CLI usage or infrastructure error. |
| 2 | The job paused, was interrupted, failed, was canceled or finished without preparing any results. |
| 3 | The run was refused before queueing, for example because the look came from an earlier editor version, the selection exceeded 256 photos or none could be read. |
| 124 | The wait timed out. |
| 130 | Ctrl+C stopped the wait. |

These exit codes apply to `run-project-look`. Run `npx vite-node scripts/automation-project.ts --help`
for the CLI arguments and all four saved look commands.

**Read results** with `results.json`. Include `jobId` to inspect the run you just started, or omit
it for coverage across matching jobs. You can scope the read to one version. Coverage across jobs
prefers a kept or ready result over an unsuccessful attempt. Photos outside the selected run still
appear as `no-look-yet`.

```json
{"command":"get-project-look-results","payload":{"projectId":"p","methodId":"studio","jobId":"job-1"}}
```

```json
{"projectId":"p","methodId":"studio","coverage":{"kept":0,"ready":1,"needsCheck":1,"noLookYet":1,"preparing":0},"photos":[{"documentId":"a","state":"ready","reason":null,"jobId":"job-1","version":1},{"documentId":"b","state":"needs-check","reason":"This photo could not be read on the device.","jobId":"job-1","version":1},{"documentId":"c","state":"no-look-yet","reason":null}]}
```

**Read stored measurements** with `measurements.json`. Dimensions and shape come from the project
photo. `plainBackground: true` means an existing measurement found usable plain-background
evidence for this saved source. `null` means the finding is unknown. The command reads metadata
without decoding a photo or updating the measurement cache.

```json
{"command":"list-project-photo-measurements","payload":{"projectId":"p"}}
```

```json
{"projectId":"p","photos":[{"documentId":"a","width":1000,"height":1000,"shape":"square","plainBackground":true},{"documentId":"b","width":320,"height":320,"shape":"square","plainBackground":null},{"documentId":"c","width":800,"height":600,"shape":"landscape","plainBackground":null}]}
```

## Optional General Image Task

The image engine is an optional, local-worker path for a broader request such as
“replace this old logo with the supplied new one,” a targeted repair, an exact composition,
or a constrained visual correction. It is a first programmable task loop, not a recipe,
a filesystem batch runner, or a promise that every image request can be completed without
review. The default offline, browser-only editor does not load or connect to this worker.

The task entry is available only in the separately built `agentic` artifact. It needs all
of the following before it can start:

1. A local Linux Docker-compatible runtime reachable through a Unix socket, with the fixed
   General Image worker image built locally. The generated program runs in a fresh, non-root,
   networkless, read-only container; it cannot read host files, open network connections,
   install packages, or publish into the editor.
2. An app served from the `agentic` build on a loopback origin. The worker is paired to that
   exact origin and rejects other origins, hosts, and pairing tokens.
3. An `OPENAI_API_KEY` supplied to the local worker by the operator's normal secret-management
   setup. Do not place a key in a command, a project, or a browser field. The worker reports
   unavailable until a configured text-model provider is ready.

For a local development setup using Docker's default Unix socket and Vite's default loopback
origin, first build the fixed worker image and start the `agentic` app:

```sh
docker --host unix:///var/run/docker.sock build --tag gimpshop/general-image-worker:1 runtime/general-image-worker
npm run agentic:build
VITE_AGENTIC_BUILD=true npm run dev -- --host 127.0.0.1
```

With the key already injected into the worker process environment, start the paired worker in a
separate terminal:

```sh
npm run automation:image-worker -- --docker-socket /var/run/docker.sock --origin http://127.0.0.1:5173
```

Once those flags are right for your machine, save them and stop typing them:

```sh
npm run engine -- --save-settings --docker-socket /var/run/docker.sock --origin http://127.0.0.1:5173
npm run engine
```

A later save changes only the settings it names, and `--unset` takes one out:

```sh
npm run engine -- --save-settings --model-concurrency 2 --unset origin
```

When a save names another planner or critic provider, the old provider's program, model and effort settings go too,
unless the same command sets them again; the command lists what it removed. A name the engine does not know, or a name
without a value, saves nothing and ends with exit code 64. The settings are in `~/.config/gimpshop/engine.json`, and the
file as it was before the last change is beside it as `engine.json.previous`.

`npm run engine` first checks the container runtime, the sandbox image, the named helpers, the segmentation paths,
the planner and the image service, and reports when missing image-service credentials leave local editing available.
`npm run engine:doctor` runs only that check. The normal engine offers OpenAI with a $0.50 per-image reservation,
or $1.50 when Gemini is selected. Override the provider or ceiling in the settings, or set
`--image-provider none` to turn the service off. When no image is saved, the engine uses the installed worker image and
offers its named helpers (`recolor_to_target`, `add_contact_shadow` and the rest) to the planner's programs. It first
checks that the image holds the packages they need; an image built before those packages were added runs without the
helpers, and the check says so. To run a particular image with them, save
`--docker-image <toolkit image> --qualified-python-tools installed`. Each start reads the image's id from the container
runtime, writes the qualification to an owner-only temporary file, prints the image id it offers the helpers for, and
removes the file when the engine stops. The raw `automation:image-worker` script still needs an explicit
qualification file.

#### Add the local fill model

Removals can also fill the gap with a model that runs in the sandbox on your computer (Big LaMa). It is not part of the
image above. To add it, run:

```sh
npm run engine:setup-fill
```

The command first says what it downloads: about 204 MB for the model, from huggingface.co, and about 150 MB more for
the sandbox's Python image and packages the first time. The finished image takes about 1.5 GB in the container runtime.
Add `-- --dry-run` to see this without downloading anything. The command uses your saved Docker socket;
`-- --docker-socket <path>` names another. Restart the engine afterwards: it picks the new image by itself, and
`npm run engine:doctor` shows which image it uses. The engine never downloads the model on its own.

The worker prints a loopback pairing address with a one-session token. Paste that whole address
into the task panel; it is held only in the browser session. If the app is served at a different
loopback origin, pass that exact origin to `--origin`. If the Docker runtime uses another local
Unix socket, pass that absolute socket path to `--docker-socket`. The worker refuses a remote
Docker endpoint.

The raw worker takes an explicit per-image allowance, for example:

```sh
npm run automation:image-worker -- --docker-socket /var/run/docker.sock --origin http://127.0.0.1:5173 --image-cost-micros 500000
```

That value reserves **$0.50 per image-service call**. The provider’s reported usage determines
the actual charge. The task panel defaults to **Let the image service edit this photo** when the
service is available and shows the recipient and task allowance before you submit. Change that
choice in the task panel or **Preferences**. Text-model requests have a separate allowance.
Generation requests begin only after your explicit Send or **Start**. Pairing checks the model
catalog once per worker session without sharing task images.

### Optional macOS runtime with Colima

A separate Colima profile can provide the local Linux runtime without mounting host folders or
changing your default Docker context:

```sh
colima start gimpshop-image-agent --cpu 4 --memory 4 --disk 20 --mount none --activate=false --ssh-agent=false --ssh-config=false --port-forwarder none
docker --host "unix://$HOME/.colima/gimpshop-image-agent/docker.sock" build --tag gimpshop/general-image-worker:1 runtime/general-image-worker
npm run automation:image-worker -- --docker-socket "$HOME/.colima/gimpshop-image-agent/docker.sock" --origin http://127.0.0.1:5173
```

Start the app and supply the worker's key as described above. Stop the worker before stopping the
VM with `colima stop gimpshop-image-agent`. The initial macOS qualification used this profile;
other operating systems and runtime configurations need their own qualification.

### Run a request

1. Open the link printed by `npm run engine` to open Ask connected to that engine. Alternatively,
   open **Ask**, choose **Image Engine…** and then **Connect Image Engine** when a running engine is found.
   You can also paste the pairing address the engine prints. Connecting does not share images.
2. Describe the change in Ask. The first engine send card shows the photo, named provider and
   spending limit. Choose **Send with photo** or **Send only words to the planner** to
   capture the current photo and start. See [General Image Editing](general-image-editing.md).
3. For references, a mask or selection settings, choose **Full setup** before sending.
   In full setup, choose **Use Current Photo** to capture the composite before **Start**.
   **Add Reference** and **Add Mask** attach inputs; **Edit Area** sets the current selection's use. Transparent mask pixels are protected; nontransparent pixels may change. The mask must
   contain both protected and editable pixels.
4. Read **Sharing and Allowance** alongside the models it names for each stage: familiar planning, method development and repair, routine review, and
   expert review. New or unqualified method examples and every set’s first photo use the expert review
   model for decisive review; explicitly ambiguous routine review may also receive expert review. The separate model allowance defaults to $1.50 for the assignment and can be changed before Start. Independent tasks can overlap their model requests; each task still orders its dependent work. Previously generated code may return to the same model
   provider for debugging even when visual evidence sharing is off; local findings and images
   remain withheld in that mode. Select **Share previews of your photo with the model provider** to
   share source/reference/result previews, requested close-ups and local program findings with
   the displayed provider. Whole previews have a maximum 512-pixel edge; each requested close-up
   preserves the original pixels in an admitted rectangle up to 512 × 512 px. Optional image-service
   sharing is a separate switch and sends the approved source, mask and edit prompt to that service.
5. In the full setup, choose **Start**. The planner can ask for clarification, inspect admitted image regions,
   run a bounded Python experiment that produces findings or a result, or use an enabled image
   service. Safe program diagnostics can guide repair. The browser measures results independently;
   when visual evidence is shared, a separate reviewing model can inspect and review them. **Stop**
   revokes the task and asks the worker to cancel its active container.
6. Compare the source and selected result, read its checks and the review's reasons, and send a correction in ordinary language if needed. A result the model review accepted enables
   **Keep**. Without visual evidence, the result is explicitly unreviewed.
   You can still choose **Keep** when the model review is unavailable or disagrees, provided browser
   checks pass. Keep cannot override protected-pixel, stale-source or stopped-task checks.
7. Review the visible requirement ledger alongside the result. The planner can split a request
   into up to six requirements; the independent model review checks the complete request and every
   requirement. Model and human attribution are shown separately. A kept result is historical
   evidence; later edits can reopen requirements that are no longer satisfied.
8. **Keep** installs one new raster layer in one Undoable transaction. When every changed pixel
   is opaque, the layer contains just those changes and preserves all existing layer visibility.
   Changes to transparency use a full replacement layer and hide the existing roots in the same
   transaction. Undo restores the preceding image and visibility; Redo reapplies that step.
   An unchanged result creates no layer. A stale source, failed resource installation, Stop,
   or uncertain publication never silently retries.
9. After Keep, Stop, or expiry, choose **Continue Request** with a follow-up direction, or
   **Continue With Remaining Requirements**. This explicitly captures the current photo and starts
   a fresh bounded task, retaining the requirements, references, admitted program and directions.
   Each kept step has its own Undo/Redo command. The sharing choices and total image-service
   allowance stay fixed. An external edit reopens current completion claims; with a retained mask,
   changed or unverified continuity requires a new task and a freshly reviewed mask.
10. **New Request** clears the in-memory request and checks the retained pairing address again; your
    words stay in the request box. It asks first (**Start New Request**) only when something would be
    lost: a result that passed its checks and is not kept, a queued direction, or a result whose
    publication is uncertain. After a failure, **Try Again** sends the same request with the same photo
    and choices. Kept layers and Undo history remain in the document. An assignment exists only in the open session; it is not saved across a reload.

### Steer and inspect ongoing work

The task owns the Ask workspace while open, with one direction field and persistent controls.
Setup collapses after Start; **Show Setup** reveals the fixed assets, provider and sharing choices.
The photo stays visible while the first plan is prepared. The task status is in the header;
activity beside the photo shows an actual request in flight and its elapsed time, plus the
remaining task time. **Usage and pace** reveals request, experiment, inspection and
result counts. Finished or stopped tasks retain this record without a running countdown.
The selected result’s verdict and summary sit directly below the comparison. Earlier-direction
and unreviewed results keep their explicit review labels. **Review basis**, after progress and
before result selection, opens browser checks, measurements and **Inspect Full Resolution**.
The selector changes which result is reviewed and kept. Image-service figures show reserved allowance, not an invoice or text-model cost;
the cost field has a separate description identifying the total allowance and per-call reserve.

- **Pause** lets the current operation settle, then holds before the next planner
  request, model review of a result, or image-service reservation. **Cancel Pause** withdraws a
  pending hold. **Resume** continues the same task. The twenty-minute task limit keeps running
  while held; holding never renews time, requests or spending.
- **First accepted result** ends the run at the first current model acceptance.
  **All requirements** keeps working on remaining requirements inside the same task and
  limits, retaining an accepted result as a working reference. **Keep Going** requests
  that continuation explicitly when work and time remain. Neither choice keeps a layer
  automatically. Every newer result must independently support its own requirement claims.
- Attempts remain inspectable locally. Their bounded feedback includes historical verdicts and
  attempted requirements, and reaches the planner only when visual-evidence sharing is enabled.
  These are records of work tried, not proof that the current requirements are satisfied. The
  counter tracks attempts since the last accepted verdict in this task, or since task start.
  Steering retains that history; pending and unreviewed results are unknown. With sharing off,
  unchanged output stops locally.
- A clarification question appears before image comparison. Choose an offered answer or enter
  your own in **Answer**. Keyboard focus moves to a new question when you are not typing or
  working in another dialog. Answering continues the same task within its existing limits.
- Open **Details**, then **Usage and pace**, to adjust pace or inspect usage and attempts. During an active task, remaining time and any current request stay visible. The caption above the image names the result that Keep will use. Result cards identify the accepted working result separately from your selected alternative.
- **Each result** holds before model review so you can inspect the result first.
  It has not yet been reviewed by the model. Resume requests review; **Keep** may
  publish a result that passes the browser's checks under your explicit review.
- **Send** queues ordinary-language steering while work runs. When a direction is still
  queued, **Replace Queued Direction** submits its replacement, and **Withdraw** removes an undelivered direction. A queued
  direction must be resolved before Keep. New intent invalidates older model acceptance;
  the activity distinguishes queued directions from directions actually sent to the provider.
  From a result, a direction can start work immediately; its announcement distinguishes this
  from queuing. Neither announcement claims that the requested image change is complete.
  A direction refused at the task deadline or after all model calls are used stays in the composer,
  and its announcement names that reason. After expiry, **Continue Request** explicitly starts a
  new bounded task with that draft and clears the refusal.
- **Side by Side**, **Swipe**, **Toggle** and **Changes** compare the source with the selected
  result. **Protected Area** shows the admitted mask's protected pixels. These overlays
  show locations, not a judgment of image quality. **Inspect Full Resolution** supports Fit
  and 1:1 review of exact local pixels.
- Requirement states describe current evidence. Kept-step previews and the timestamped activity
  retain historical outcomes. A refused continuation or unavailable worker displays its cause
  and the next available action. **Stop** revokes the task; it is different from Hold.

Mid-task directions use the same paired model provider and existing sharing choices. Local
comparison images, step previews, hold state and activity timestamps are not additional uploads.

### Limits and current boundary

Each source, reference, or mask asset is limited to 4,194,304 pixels; a task admits at most seven
input assets. One source-sized intermediate is reserved within the eight-asset, 8,388,608-pixel
execution limit. Later local methods can use that previous result at full resolution, including
an image-service result, while preservation checks still compare against the original source.
An assignment admits at most eight tasks, each with at most eight experiments, 24 text-model calls,
six retained results, four inspection requests with up to two close-ups each, a 30-second experiment deadline, and a 20-minute overall deadline.
The assignment therefore permits at most 192 text-model requests, subject to its
separate model allowance. Each request reserves its disclosed route ceiling; a validated
completed receipt can reduce that reservation to its conservative token-preflight bound.
Unknown or aborted calls retain the ceiling. Model request details show the actual model,
route and reported usage estimate. Continue preserves assignment spend, and changes to
the disclosed routing policy require a new Start. These charges remain separate from
the image-service allowance. Image-service requests reserve their maximum cost before
dispatch. Failed, aborted or unknown outcomes retain that reservation, and Continue receives only
the original allowance remaining. Review time for an unkept result still counts toward
its task deadline. Answering a question or correcting a result does not reset that deadline.
The local generated program is limited to 32,768 characters and receives only the approved image
bytes through the worker protocol. One malformed or incomplete model response may be repaired per
logical turn within the same call and time limits. Transport uncertainty and image-service failures
are never automatically retried. Browser and worker must both use `general-image-v13`; update and restart an older worker, then pair again.

To inspect the frozen qualification plan without starting a container or contacting a provider:

```sh
npm run automation:image-worker:qualify-task -- --mode dry-run
```

The `--mode mock --docker-socket /path/to/docker.sock` arm exercises the real controller, HTTP
service, provider adapter and isolated Python worker with deterministic model responses. It checks
six frozen fixtures spanning supplied-art placement, background repair and selective color/alpha,
plus a separately digested compound assignment with two explicitly kept steps. These deterministic
responses prove execution and containment mechanics; they do not establish live model quality.
Live mode additionally requires `--allow-live`, an environment key, `--max-calls` and
`--max-cost-micros`. It reserves a conservative model-call allowance before every dispatch; uncertain
calls retain their reservation. The receipt distinguishes measured token-cost estimates from an invoice.
Image-service calls are disabled in this first live qualification arm.

The task loop provides one-image investigation, result repair, review, reusable
project methods and reversible native publication. **Edit a Collection** applies a saved method to
selected photos; arbitrary native-tool execution remains outside this loop. ADR 0096 adds
closed masked-adjustment, cutout, text-behind-subject and layer-transform compositions.
Mocked and local-container
checks establish protocol and confinement behavior; they do not establish paid provider quality,
actual provider cost, or success on every visual task.

---

### Methods Created by the Agent

For project methods, the first plan separates visible image requirements from
local method-test and reuse obligations. The model review judges the image against
the full request and visible criteria; it does not receive method code or
execution history. The editor derives method proof from actual checked trials.
A method for one part of the task can be saved while other requirements remain
open. Distinct-input reuse needs the same artifact, prior verified source
evidence and a fresh accepted result. Replaying the same source does not prove
that a method transferred to a different input.

The agent can turn a repeatable technique into a bounded method, test its exact
version, and apply it again with fresh parameters and image bindings. Methods
can contain sandboxed Python, an existing editable native composition, or a bounded
image-service prompt recipe. A normal
one-off edit can use the existing tools directly.

Open **Methods Used** to inspect purpose, applicability, exclusions, guidance,
parameters and trial status. **Latest trial passed review** means the current trial passed local
checks and reviewed requirements; it does not guarantee another image. A new or
unqualified method example goes directly to the expert review model for decisive
review, without first buying a duplicate routine review. An accepted expert example qualifies
that exact method version for the current goal, visual requirements and user
directions, and, for an image recipe, the disclosed provider, model and adapter
context. Correcting the intent changes that scope. A changed version, scope or
service context needs a fresh qualification. Explicit human visual acceptance is
recorded as a distinct basis, not as an expert verdict.

A qualified method may use the routine review model for a fresh compatible reuse in the
same scope and context; each result still receives its own review. An accepted
example is evidence about that example, not a general guarantee. Stronger review
uses the existing task and aggregate allowances and call caps; it adds no spend
authority. Stop, protection and native Keep still apply.

For reuse after this assignment, choose a real Library project in **Project for
saved methods** before Start. After a successful reviewed trial, use **Save Method
to Project**. This optional action saves the immutable definition and a small local
evidence summary, without pixels or live task authority. It does not upload the
method or silently save every result. An unsaved task can still use job methods.
Older saved definitions and evidence remain available, but missing qualification
is unknown. After a fresh expert-accepted or explicitly human-accepted example,
choose **Save Method to Project** to refresh the same immutable version's evidence.
New qualification evidence uses a v3 record digest. If rolling back, use a reader
that understands these records; the Library database version remains 7.

After choosing a project, **Let the agent choose project methods** includes up
to eight latest saved versions, suggested using the request and available assets,
for the next task. Expand the names to inspect
that collection, or use **Choose specific methods** to restrict it. Start freezes
the included versions: descriptions reach the planner, while executable content
is supplied only when it requests a method. Later library changes cannot expand
that task. Inclusion is a suggestion to try a method, and every use is checked. Delete
removes a saved version; project Delete, Forget and Erase Local Data remove the
corresponding records and revoke pending saves. The local library holds up to
twenty methods with three versions each per project.

An image-service recipe contains literal instructions and typed parameter
references. It uses only the image provider already disclosed for the task;
the recipe cannot change recipients or grant sharing. Some recipes require a
fresh object region, while others use the task's allowed area. Changing the
provider, model or image-processing adapter requires a fresh successful check.
An explicit Save can refresh that qualification without changing the recipe.
Prior acceptance never replaces review of the new result.

The agent can retry the same method with corrected parameters or masks after
a failed trial. Identical failed inputs are refused. Eight selected methods
and eight created versions have separate capacity, and retiring a version does
not renew its allowance. Remaining tool capacity informs the planner. A plan
may include one checked first region or method-load action. A predeclared
geometric fallback can follow an actual empty text segmentation without another
model turn; failures, Stop and exhausted limits never trigger that fallback.

## Where automation lives

| Surface | What it is | How to open it |
| --- | --- | --- |
| **Automation** panel | The recipe workbench: recipe picker, parameters, variant queue, single run, batch, and (behind a disclosure) every developer/agent integration | Pro right dock, **Adjust and tools** group, between **Adjust** and **Scopes** |
| **Apply Recorded Steps** | Reviews sources, recipe, variables, and steps, then queues a durable local job | Open a saved project in Project Hub (**Cmd/Ctrl+Shift+P**) and choose **Project options ▸ Apply Recorded Steps…** |
| **Activity** | The durable local ledger for queued project work — progress, controls, receipts, and reports | **Activity** beside the canvas controls (an icon alone when nothing is running), **Activity** in the Hub while work is running or has stopped, **Project options ▸ Project Activity…**, or **View Activity** after queueing |

### Opening the Automation panel

- **Window ▸ Panels ▸ Automation** (in Pro, ticked while the panel is in the dock, open or folded; choosing it hides or shows the panel).
- The Search Commands entry **Focus Automation Panel** focuses its current destination (it is not in the Window menu). **Open Ask** opens Ask directly.

- In Search Commands (**Cmd/Ctrl+K**) the two items are titled **Show Automation Panel** / **Hide Automation Panel** (aliased as **Toggle Automation Panel**) and **Focus Automation Panel**.

The panel header carries a **badge** with the number of recipes currently available (built-ins plus
your saved custom recipes). Its tooltip reads, for example, *5 automation recipes for repeat design
loops*. The panel starts collapsed, and its collapsed/expanded state persists with the rest of the
Pro panel layout.

### Essentials versus Pro

The Automation panel is genuinely Pro-only. In the Essentials workspace **Window ▸ Panels** shows
**Automation in Pro** (registered in Search Commands as **Open Automation Panel in Pro
Workspace**; **Focus Automation Panel in Pro Workspace** is also reachable from Search Commands).
Choosing either switches the workspace and announces *Pro workspace on, for the Automation
panel*. Use the top-bar workspace control, **Search Commands (Cmd+K) → Use Essentials Workspace**, or Preferences to
switch back.

What Essentials hides is the *panel*, not the machinery. `window.gimpshopAutomation`, the DOM event
bridge, the editor-command registry, menu commands, and command-palette commands stay mounted in
both workspaces, and a recipe behaves identically in either. Pro is a presentation mode, never extra
authority.

---

From the automation bridge, `runEditorCommand({ id: 'editor.file.save-project', confirmed: true })` writes a `.gimpshop` archive using the open document’s file destination.
In the editor, **File ▸ Save** and **Cmd/Ctrl+S** save a version to the project for a linked photo, and automation can use `saveDocumentVersion` (CLI `save-version`) to version an open snapshot-backed project photo.

## What a recipe is

A recipe is a JSON object with an `id`, `name`, `description`, a `loop` kind, `tags`, an ordered
list of `steps`, and optional `parameters`. The TypeScript source of truth is
`src/lib/automation/recipe/recipes.ts`; the machine-readable schema is `AUTOMATION_RECIPE_SCHEMA`,
downloadable from the panel.

`loop` must be one of five designer-loop kinds: `social-variants`, `product-cleanup`,
`thumbnail-cover`, `watermark-branding`, `proofing-handoff`.

### The eleven step types

| Step `type` | What it does | Required fields |
| --- | --- | --- |
| `apply-photo-action` | Runs one published photo action through the normal editor action | `action` (see the list below) |
| `apply-look-preset` | Applies a look preset by id | `presetId` |
| `apply-layer-style-preset` | Applies a layer-style preset by id | `presetId` |
| `apply-text-style-preset` | Applies a text-style preset by id | `presetId` |
| `add-text-layer` | Adds an editable text layer | `text.content`; optional `name`, `position.x/y`, `fontSize`, `color`, `bold`, `italic`, `align` |
| `set-foreground-color` | Sets the foreground swatch | `color` (6-digit hex) |
| `set-background-color` | Sets the background swatch | `color` (6-digit hex) |
| `resize-canvas` | Resizes the canvas | `width`, `height`; optional `anchor` |
| `fit-to-window` | Fits the document to the viewport | — |
| `export` | Exports the composite through the browser download path | `export.fileSuffix`, `export.format`; optional `scale`, `quality`, `background` |
| `operator-note` | Shows an informational toast and records the text in the run report | `note` |

Field limits enforced by validation:

- `text.fontSize` must be a finite number between **6 and 2000**, as in the editor.
- `text.position.x` / `.y` must be finite pixel coordinates between **0 and 16383**.
- `text.align` must be `left`, `center`, or `right`.
- `export.format` must be `png`, `jpeg`, or `webp`.
- `export.background` must be `transparent`, `white`, or `black`.
- `export.scale` must be a positive number; `export.quality` must be greater than 0 and at most 1.
- `resize-canvas` `anchor` must be one of `top-left`, `top`, `top-right`, `left`, `center`,
  `right`, `bottom-left`, `bottom`, `bottom-right`.
- Colors must match `#rrggbb` — or be a `{{token}}` that resolves to one at run time.
- Unknown keys are rejected, not ignored: `add-text-layer` accepts only `type` and `text`, and
  `text` accepts only the fields listed above.

### Why `operator-note` exists

Some steps in a real designer loop need a human: replacing a placeholder logo, judging a mask,
choosing a crop, getting client sign-off. `operator-note` preserves those instructions in the
recipe and in the run report instead of pretending the loop is fully unattended. Notes are counted
separately from editable steps in the panel's stats line and in every report.

### Photo actions

`apply-photo-action` accepts exactly these 25 ids:

`adaptive-equalize`, `anisotropic-smooth`, `canny-edges`, `content-aware-fill`, `crosshatch`,
`dehaze`, `dither`, `denoise`, `equalize`, `extract-palette`, `halftone`, `ink-sketch`, `low-poly`,
`match-color-to-below`, `median-denoise`, `normal-map`, `oil-paint`, `pixel-art`, `pixel-sort`,
`quantize-colors`, `retinex`, `stipple`, `surface-blur`, `superpixel-mosaic`,
`total-variation-denoise`.

Three of them — **Content-Aware Fill**, **Match Color To Below**, and **Extract Palette** — are
rejected by *project batch* automation specifically, because a durable job has no per-target
selection, layer topology, or workspace evidence to depend on. See
[Project batch automation](#project-batch-automation-queue-to-activity).

### The stats line

Under the recipe picker the panel shows four counts, for example
`4 editable / 2 export / 1 notes / 3 params`. "Editable" is every step that is neither an export nor
a note — the steps that leave something adjustable in the document.

**Review Recipe Steps** is a disclosure below the description that lists every step in order with
its human label, for example *Apply photo action: Denoise* or *Export social-square as JPEG*.

---

## The five built-in designer loops

| Recipe (`id`) | What it does |
| --- | --- |
| **Social Pack Starter** (`social-pack-starter`) | Crops the photo to a centered square as large as its shorter side, then the `vivid` look, your headline in dark letters with the white `sticker` layer style, a square JPEG (`social-square`, white background) and a 2× transparent PNG (`social-retina`) |
| **Product Cleanup White BG** (`product-cleanup-white-bg`) | Cuts out the product on this device, a cropping note, then a `marketplace-white` JPEG and a `transparent-source` PNG |
| **Thumbnail Cover System** (`thumbnail-cover-system`) | `vivid` look, your title in white letters with the dark `outline` layer style, then a `thumbnail` JPEG on black |
| **Brand Watermark Export** (`brand-watermark-export`) | Your brand name in the corner with the `sticker` layer style, a `client-proof` JPEG, and a note to replace the placeholder with the real logo |
| **Proof Sheet Handoff** (`proof-sheet-handoff`) | `matte-fade` look, fit to window, a half-scale `proof` WebP, and a note to copy the Editor Handoff Pack |

Three of them ask for their words under **Fill In**: a headline, a title or a brand name. Each starts with an
example you can replace. A built-in sizes and places its text to suit each photo, and shrinks a long line so
it fits. A recipe of your own, or a copy whose text size or position you change, keeps the exact pixels you give it.
The built-ins can also be copied as JSON or used as a starting shape for a custom recipe. More templated versions
live in the [task packs](#designer-loop-packs-task-packs).

---

## How do I run a recipe on the open document?

1. Open or create a document. Every recipe run needs one.
2. Open the **Automation** panel and choose a recipe from the **Recipe** select. Custom recipes are
   listed after the built-ins with a ` (Custom)` suffix.
3. Expand **Review Recipe Steps** and read what it will do.
4. If the recipe declares parameters, fill in the **Run Parameters** editor (next section).
5. Choose **Run**. The button reads **Running** while the run is in flight.

On success you get a toast — *Ran Social Pack Starter* — and a **Run Report** card appears in the
panel. Export steps request ordinary browser downloads named
`<document name>-<suffix>.<extension>`; a `jpeg` step produces a `.jpg` file. When a step omits
them, quality defaults to `0.92` and scale to `1`.

The **Run** button is disabled when there is no document, while another run is in flight, or when
cross-tab coordination is unavailable.

---

## Parameters and templated recipes

A recipe can declare parameters and reference them as `{{parameterId}}` inside any string field —
text content, layer names, colors, export suffixes, operator notes:

```json
{
  "parameters": [
    { "id": "headline", "label": "Headline", "required": true, "defaultValue": "Launching Friday" },
    { "id": "accent", "label": "Accent color", "required": true, "defaultValue": "#3b82f6" },
    { "id": "suffix", "label": "Export suffix", "defaultValue": "launch-square" }
  ]
}
```

Parameter ids must start with a letter and use letters, numbers, dots, underscores, or dashes, and
must be unique within the recipe.

### The Run Parameters editor

When the selected recipe declares parameters, the panel shows a **Run Parameters** card whose
subtitle lists the ids. The textarea is seeded with a JSON object mapping every parameter id to its
`defaultValue` (or an empty string). Values may be strings, numbers, or booleans; non-scalar values
are refused with *Parameter "x" must be a string, number, or boolean.*

### How values resolve

1. Declared `defaultValue`s are applied first.
2. Your supplied variables override them; numbers and booleans are converted to text.
3. Every `{{token}}` found anywhere in the recipe, and every `required` parameter, must have a
   non-empty value. A missing one throws **Missing automation parameters: accent, headline** before
   the document is touched.
4. The fully substituted recipe is validated **again**. A templated color that resolves to something
   that is not a 6-digit hex fails with *Resolved automation recipe is invalid:* followed by the
   specific field error.
5. The resolved values are recorded in the run report under **Parameters**.

Because substitution happens before the first edit, a parameter mistake never leaves a
half-processed document.

---

## Variant queues: one recipe, many parameter sets

When a recipe declares parameters, the panel adds a **Run Multiple Variants** disclosure
("Run one recipe across multiple parameter sets"). Its textarea is seeded with two named variants
built from the recipe defaults.

Entries may use either form, and both may be mixed in one queue:

```json
[
  { "headline": "Launch A", "accent": "#3b82f6", "suffix": "launch-a" },
  { "name": "Launch B", "variables": { "headline": "Launch B", "accent": "#ef4444", "suffix": "launch-b" } }
]
```

Choose **Run Variants**. Each entry runs the same recipe against the current document in order, and
the whole queue produces one multi-variant report whose header counts variants rather than steps.
The success toast reads *Ran 3 variants for Social Pack Starter*.

The queue must be a JSON array with at least one entry. An empty array is refused inline with
**Add at least one variant.** and the toast *Add at least one variant before running a queue.*

---

## Batch across files you pick

The **Batch** card runs one recipe over several image files without adding them to a project.

1. Choose **Choose** and select one or more PNG, JPEG, or WebP files. The card subtitle updates from
   *No source files* to, for example, *12 source files*.
2. Choose **Run Batch**.

Each file is opened into its own isolated transient document, the recipe runs against it, and the
document is torn down before the next file — your open document is not used as scratch space. The
toast reports *Ran Social Pack Starter on 12 files*, and the batch report lists each file with its
step and export counts.

**Run Batch** is disabled with no files selected, while a run is in flight, or when cross-tab
coordination is unavailable.

---

## Project batch automation (queue to Activity)

A project batch does not run in front of you — it **queues an immutable local run** that a
durable runner executes one target at a time. There are two entry points to the same contract.

### From the Automation panel (Pro)

1. In the **Batch** card, switch the source toggle from **Picked files** to **Project documents**.
   (The toggle is Pro-only; Essentials always uses picked files.)
2. Choose a project from the **Batch project** select. Each option shows its document count.
3. Read the note: *Project runs continue locally. Follow them in Activity. Snapshot documents run as flattened PNGs;
   file-handle documents re-open losslessly.*
4. Choose **Queue Project Batch**.

The toast reads *Queued “Product Cleanup White BG” for Autumn Catalog. Open Activity to track it.* — or
*Already queued …* when the request deduplicated against an identical earlier one.

### From Apply Recorded Steps on the project grid

Open a saved project from Project Hub and choose **Project options ▸ Apply Recorded Steps…**. A photo selection
sets the starting photos. With no selection, the dialog lists the whole project:

1. **Steps**: your own saved steps, newest first, then the built-in ones, with every step listed below.
2. **Fill In**: one labeled field per value the steps ask for; required ones are marked with `*`.
3. **Photos**: untick any photo to leave it out. A photo that can't be opened here is unticked and says why.
   When the steps export, a line says how many files each photo also downloads.

Choose **Apply to N Photos** in the footer. The **Run Added** screen shows how many photos are done.
Choose **View Activity** for status and results, or **Apply Other Steps** to set up another run.

A photo whose selected layer is locked or can't take the steps, or that already has one of the
changes, is skipped with that reason and the run goes on. Steps that also export files stop the run
instead, because a file may already have downloaded.

### What a receipt means, and what it does not

A receipt means **the request was durably stored**. It is not a claim that a document has been
edited or that a file reached your disk. Progress, results, and the final report live in **Activity**.

### What a project batch will not run

Recipes containing `content-aware-fill`, `match-color-to-below`, or `extract-palette` are refused
before queueing with a single stable message:

> Content-Aware Fill, Match Color To Below and Extract Palette need a choice made on each photo, so
> steps with them can’t run on many photos. Choose other steps.

Other refusals you may meet at this boundary:

- *Choose steps first.*
- *Choose at least one photo.*
- *Some photos you selected are no longer in this project. Choose the photos again.*
- *None of these photos can be opened on this device. Open one and save it to this project first.*

---

## Activity: progress, pause, stop, and reports

The floating **Activity** launcher opens the **Activity** dialog — *Progress and results saved on this
device.* Its accessible name changes with state, for example *Open activity,
2 active* or *Open activity, 1 needs you*.

In the Project Hub, **Activity** shows current or stopped work and offers **Open Project** and
**Review Results** when available. The project itself shows what is waiting for review.

The bottom of the dialog says *Activity is saved on this device.* **Learn more** adds:

> Activity stores recipe settings, progress, and report and export details on this device. Original and
> exported photo files and provider credentials stay outside this history. Keep secrets out of recipe
> names, notes, and variables.

With no runs yet, the dialog says **No activity yet** and *Looks you run and photos you export appear here.* **Open Projects** takes you back to the Hub.

### Sections and summary

Runs are grouped into **Needs You**, **Running**, **Queued**, **Paused**, and **History**, and
a summary row counts *N running*, *N queued*, *N need you*.

**History** is ordered by when each run ended. Runs of the same Look or recorded steps on the same
project fold under the newest one: open **4 earlier runs** to see them. A search field appears once
History is longer than a few rows; Escape clears it, and a second Escape closes Activity.

### Controls on a job row

| Control | When it appears | What it does |
| --- | --- | --- |
| **Pause** | Job is queued | Pauses before work starts |
| **Start Now** | A queued job has a future start floor | Removes that floor so the queued job can start as soon as the local runner admits it |
| **Set Earliest Start…** / **Change Earliest Start…** | An ordinary project-batch job is queued | Reviews a fixed earliest-start timestamp before saving it |
| **Pause After This Photo** | Job is running | Lets the active photo finish at a safe checkpoint; reads **Pausing After This Photo…** once requested |
| **Resume** | Job is eligible to resume | Resumes only the remaining pending targets |
| **Stop** | Job can still be stopped | Stops cooperatively at a checkpoint; reads **Stopping…** while pending |
| **Open Project** / **Review Results** | The project is available | Opens the project; **Review Results** appears for a look |
| **Review Recovery Checkpoint** | Interactive checkpoint jobs, including interrupted and acknowledged records | Inspect recorded operation outcomes and recovery requirements without starting work |
| **Acknowledge Alert** | Job needs attention | Clears this warning only; status, results, and artifacts do not change. |
| **Copy Report Summary** / **Download Report Summary** | Job succeeded, failed, was interrupted, or was canceled | Copies or downloads the bounded report |
| **Download Results CSV** | Project-batch jobs | One line per photo; reads **Preparing Results…** while it builds |
| **Review Results** | Ordinary project-batch jobs, including those with no processed photos | Inspect captured names, original order, outcomes, reasons and browser download-request counts |
| **Pin** / **Unpin** | Always | Saves the returned retention choice and keeps its outcome visible |

Pause, Resume, Start Now, Earliest Start, Pin, Cancel and Acknowledge Alert retain their latest result in the dialog when a job changes section,
disappears from a filter or loses that control. A returned result describes the saved request;
it does not promise that the runner has started or finished. Other eligible jobs remain usable,
and Cancel keeps its independent checkpoint behavior, including while another control or read is
pending. Its retained result distinguishes a recorded request, a returned canceled record and a
request recorded after the job already finished. None proves which request caused the saved state.

If a control’s result is unconfirmed, **Check Saved State** performs one explicit local read and
shows the saved status, pending control, pin, start floor and alert acknowledgement marker/time.
It also states whether that captured record still needs attention. Acknowledgement describes the
returned record; it does not certify the job's results or make uncertain work safe. The read preserves earlier uncertainty:
the read does not prove which request caused the state and does not repeat the control. Closing Activity
retires this feedback while an admitted write can still finish. No automatic retry or polling runs.

**Review Recovery Checkpoint** reads a captured checkpoint only when opened or explicitly refreshed.
It shows the recorded time, counters, chronological journal and **All** / **Needs Review**
filters. An uncertain mutation names its recorded operation and asks you to inspect the document and
History. Settlement receipts can include reversals; they do not count edits still present in your
document. The checkpoint contains no document locator or image, so it cannot identify your current
document for you.

Recorded requirements describe the saved checkpoint. The retired reviewed-run workspace cannot resume it. **Refresh Checkpoint** rereads its saved state; an unsuccessful refresh can leave an older capture visible. Review Results and Recovery Review open one at a time.

**Delete Recovery Checkpoint…** opens a second confirmation for the exact reviewed record.
**Delete This Checkpoint** deletes its local recovery checkpoint and job history, preserving document
edits and native Undo. This deletion cannot be undone. A changed record is refused and must be
refreshed and reviewed again. The review retains the actual deleted, already absent, changed,
corrupt or unconfirmed result while Activity refreshes; an unconfirmed result asks for inspection before
another attempt. Deletion grants no recovery or execution authority.

While a control is pending the row states it plainly: *Stopping after this photo.* or
*Pausing after this photo.*

A queued job with a future start floor displays **Starts no earlier than <time>.** **Start Now**
removes only that scheduling floor; the normal local coordination, lease, and runner checks still
decide when work begins. Keep a GIMPshop Web tab open for local runs: closing the tab
stops it, and a background-throttled tab or a sleeping device can resume its checks later than the
displayed floor. Scheduling never supplies consent — work that needs permission or review stays
parked for you.

**Set Earliest Start…** opens an inline review for ordinary queued project batches. Enter a whole
number of minutes from 1 through 10,080, or choose a preset. Opening or explicitly changing the
draft resolves a fixed local date/time with its UTC offset. It does not slide forward during
rendering or Save. If that time passes before submission, revise the draft. Opening this review
does not pause or reserve the job. A native claim that arrives first can refuse the save; an
unobserved writer in another tab can change the floor. Saved feedback names the returned timestamp
and explains if it has already passed. **Check Saved State** observes an uncertain result without
retrying it. Closing the review cannot cancel an admitted write, and job Cancel remains independent.

A status such as **0 ready · 5 need permission** means the browser needs local read access to those
five on-device File sources when the explicit test or batch starts. It is not provider consent and
grants no provider access to the originals; missing or revoked sources are skipped with a reason.
After a successful **Resume**, Activity retains **Resume saved** even if the row has already moved.
It announces the returned result once and moves focus to the same job in its new section when
your current navigation still permits that handoff. The saved request and the row’s current runner
status remain separate facts. Stop remains available while Resume is pending. **Stop** does not revoke downloads already requested or completed.

### Review each photo

**Review Results** reads one consistent snapshot of the local job and its photo records.
Choose **All** or **Needs Review** and page through up to fifty rows at a time. Missing, unreadable
or mismatched evidence stays visibly unavailable; it is never treated as a successful or skipped
photo. The review remains open when the job moves between sections.

If the job changes, the review explains that its snapshot is older. **Refresh** replaces it only
when you choose. Downloading CSV from the review uses exactly that captured snapshot. Download
counts describe browser requests, not files confirmed on disk. Reviewing results grants no retry,
resume or edit authority.

**Find and Filter** adds search over captured names and reasons, literal outcome filters, and a
separate **Photo #** locator, which follows the original batch order. Captured names/reasons may be shortened; this does not
search full source filenames or the current Library. Original photo order and fifty-row pages
remain. The matching count includes every page. Download the matching CSV to use those captured
criteria, or keep using the whole-snapshot CSV.

An explicit same-job refresh preserves search/filter choices and anchors to the first visible
original photo where possible. If it no longer matches, the review announces the neighboring page
or empty result. A failed refresh keeps the previous capture. Closing the review or opening another
job clears the investigation. If the optional tools cannot load, basic review remains available.

### Inspecting run history

For a project batch, choose **Inspect Run History** to read its retained attempts and current
execution phases. An interrupted attempt can mean a requested pause. Current phases describe the
captured job state; they do not reconstruct the phases of earlier attempts.

**Load Recorded Events** explicitly reads the sampled event record. Events can be sparse, unreadable
or omitted, and their capture is separate from the job read. They are not assigned to attempts when
no such identity was stored. **Refresh** rereads the job and only reloads events if you already
requested them; a failed part keeps its prior capture with failure feedback.

Inspection performs no Resume, retry, cancellation or export. **Close** returns to the
existing controls. The record does not certify that Resume is safe or that downloads reached disk.

### Health badges

If local Activity health needs attention, one shared precedence decides what you see: fatal history,
then an unconfirmed mutation, then runner unavailable, then runner retrying, then a stale snapshot.
The launcher shows exactly one matching badge and accessible state; inside **Activity**, grouped fixed
guidance appears before the privacy boundary without echoing raw infrastructure errors, and the
footer never claims the runner is ready while health is degraded. Your controls and job authority do
not change.

### Model Activity and Batch Treatment Scope

When a job carries safe **Model Activity**, **Copy Model Activity** inside that section copies four
deterministic lines: the planner, the bounded observed activity (or an unavailable notice), the
frozen recipe, and replay/safety. Receipt-backed planner and route text comes only from a validated
local planning receipt; imported, legacy, rejected, and no-receipt records use fixed
unverified/unavailable text instead of echoing unverified provider or model labels. The copy leaves
out goals, prompts, tool arguments, raw output, response ids, project/target/job ids, fingerprints,
pixels, and credentials, and it cannot change job authority, status, or controls.

A job queued from the retired AI Treatment **Batch Treatment Scope** may also carry that scope as
provenance. Each time you open Activity it reads one fresh local Library snapshot solely to revalidate
the scope for display — **Batch Treatment Scope · Checking…** while pending, then a redacted summary
(selected count, rule types, representative position) with title-rule text redacted and document
ids, names, paths, and the criteria fingerprint hidden. A failed read, missing project, version
drift, or criteria drift shows **Batch Treatment Scope · Unavailable** with no stale details; older
jobs that never stored a scope show nothing. For a scope-bearing job, **Technical Details** also
hides the dedupe key, plan fingerprint, and unverified planner fingerprint, and the visible name is
a plain recipe name. This display-only check never changes the frozen attachments, reviewed recipe,
or any execution authority; see [AI & Automation](ai-and-automation.md#batch-treatment-the-guided-path).

### Cross-tab coordination is required

Browser execution needs the **Web Locks API**, and the durable **Resume** transition is written only
from inside a successfully acquired lock. If this tab's runner cannot obtain that lock, **Resume**
is disabled with an explanation scoped to *this* tab — it deliberately does not claim anything about
another tab's runner. When coordination is unavailable altogether, automation execution controls
throughout the app become disabled with:

> Automation is unavailable because this browser session cannot coordinate edits across tabs. Use a
> current browser over HTTPS or localhost, or continue editing manually.

The app fails closed here rather than substituting a weaker in-page lock.

Immediate notifications between tabs are optional. When that channel is unavailable, Activity keeps
its existing periodic discovery; another tab's changes may take longer to appear. A notification
failure does not replay a job, rewrite its result or turn a successful lease renewal into lease loss.
Database failures and actual coordination loss still use the interruption rules below.

### Interruption and recovery

A batch checkpoints one target at a time. If a run stops without completing, the row says so
directly — *This run stopped before completion. Its effects are not confirmed and it will not
restart automatically.* — or names the step it stopped during. **Nothing is replayed automatically**
after a failure, cancellation, lease loss, or interruption: review the project and submit a new
batch. The one exception is bookkeeping — if every target already reached its success checkpoint and
only report recording was interrupted, Activity rebuilds that report from the persisted ledger without
reopening a source or re-running a target.

Unreadable job records are skipped rather than allowed to poison the rest of the history, and the
dialog says how many.

### What a completed report tells you

Settled, processed, skipped, and exported counts, plus FIFO ordering and — once enough work has completed —
observed throughput and an estimated remaining time. Those estimates use attempt time and exclude
queue and pause time; they are observations, not a performance promise. Exported bytes are
deliberately not retained, and a browser download *request* is not proof that your operating system
saved the file. The retained-artifacts disclosure pages through all retained metadata rows in groups
of 50; Activity never retains the output file bytes.

---

## Designer Loop Packs (task packs)

Task packs sit one level above recipes: each bundles a canvas preset, a generated templated recipe,
variables or a variant queue, and the exact Agent Command JSON. They are in the **Developer & Agent
Integrations** disclosure, under **Designer Loop Packs** with the subtitle *N ready agent commands*.

| Pack | Task | Canvas | Runs |
| --- | --- | --- | --- |
| **Social Launch Variants** (`social-launch-variant-pack`) | Turn one campaign brief into square social proofs across several headline and accent variants | 1080 × 1080 | 3 |
| **Thumbnail A/B Test** (`thumbnail-ab-test-pack`) | Produce multiple editable YouTube or course-cover thumbnails from one title concept | 1280 × 720 | 2 |
| **Brand Watermark Proof** (`brand-watermark-proof-pack`) | Create a reusable client proof with editable watermark text and export settings already attached | 1200 × 1200 | 1 |
| **Client Proof Handoff** (`client-proof-handoff-pack`) | Prepare a review-ready proof canvas with clear review labels and a predictable export name | 1600 × 1000 | 1 |

Each card has three buttons:

- **Run** — creates the pack's document and runs its recipe (or variant queue) immediately. Because
  the pack creates its own canvas, this works with no document open.
- **Load** — pastes the pack's Agent Command JSON into the **Agent Command** box so you can inspect
  or edit it before running.
- **Copy** — copies that same JSON to the clipboard.

Packs also carry handoff checks (for example *Open at small size and check whether the title still
reads.*) in their data. Those travel with `listTaskPacks()` and `get-task-pack-command`; the panel
card itself shows the title, task, and job count.

---

## Creative Brief Planner

A creative brief is the shortest path from "what the client asked for" to a validated queue. The
**Creative Brief Planner** card ("Plan client or campaign intake into a validated job sheet"), also
inside the **Developer & Agent Integrations** disclosure, takes a brief object and plans it into a
**job sheet** — one task-pack job per deliverable.

Recognized fields: `title` (the only required one), `description`, `campaign`, `client`, `brand`,
`headline`, `headlines`, `thumbnailTitle`, `proofLabel`, `accent` (6-digit hex), `outputDir`, and
`deliverables`.

`deliverables` accepts `social`, `thumbnail`, `watermark`, and `client-proof`, plus a set of
aliases: `socials`, `reel`, `reels`, and `shorts` map to social; `thumbnails` and `youtube` map to
thumbnail; `brand`, `brand-proof`, and `watermark-proof` map to watermark; `proof`, `client proof`,
and `handoff` map to client-proof. Omitting `deliverables` plans `social`, `thumbnail`, and
`client-proof`.

Buttons:

| Button | Effect |
| --- | --- |
| **Example** | Loads the built-in example brief (a "Northstar launch creative queue") |
| **Plan** | Validates and plans; the summary and job sheet appear below |
| **Copy Sheet** | Copies the planned job sheet JSON |
| **Download** | Saves a `.automation-job-sheet.json` file named from the sheet title (falling back to `automation-job-sheet.json`) |
| **Load First Run Into Agent Command** | Puts the first bundle's `agent-command.json` into the Agent Command box |

After planning, a summary line reads for example `4 runs / 4 bundles / 1 warning`, and the planned
sheet appears in a read-only textarea.

Two behaviors worth knowing:

- The social job uses at most the first three headlines. A longer list plans anyway and warns:
  *Social Launch Variants uses the first 3 headlines; split extra headlines into another brief.*
- `outputDir` must be a relative folder name; a leading `/` or a `..` segment is rejected.

---

## Custom recipes: importing your own JSON

The **Import Recipe** card — inside the **Developer & Agent Integrations** disclosure — accepts a
complete recipe JSON document. Its subtitle counts what you have saved (*No custom recipes* or
*3 custom recipes*).

1. Paste the JSON.
2. Choose **Validate and Save**.

On success the recipe is saved locally, selected in the picker, and the textarea clears; the toast
names it. Validation failures list up to three errors inline, each naming the exact path — for
example `steps[2].export.format must be png, jpeg, or webp.` or
`parameters[0].id must use letters, numbers, dots, underscores, or dashes and start with a letter.`

Saving normalizes the id to lowercase with safe characters, and appends `-2`, `-3`, … if that id is
already taken, so importing the same recipe twice never overwrites the first copy. Recipes are
stored under the browser local-storage key `gimpshop:customAutomationRecipes`; anything unparseable
there is dropped on load rather than breaking the panel. Custom recipes appear beside the built-ins
in the panel, in **Run Recipe**, and to agents.

To delete one, select it and use the trash button beside the recipe name (**Delete custom recipe**).
Built-ins have no delete button.

---

## Run reports

Every successful run, batch, variant queue, task pack, Agent Command run, and plan replay publishes
a **Run Report** into the panel. Runs triggered through `window.gimpshopAutomation` publish the same
report, so a browser agent and a human see identical evidence.

The card shows the report title (for example *Social Pack Starter Run*), a counts line
`1 source / 2 export / 1 notes`, **Copy Report** and **Download** buttons, and the Markdown itself
in a read-only textarea.

Report contents by kind:

| Kind | Header lines | Sections |
| --- | --- | --- |
| Run | Recipe id, Document, Steps, Exports, Notes | Steps, Parameters, Exports, Operator Notes |
| Batch | Recipe id, Source files, Exports, Notes | Files (per file: steps and exports), Parameters, Exports, Operator Notes |
| Variants | Recipe id, Variants, Exports, Notes | Variants (per variant: steps and exports), Parameters (grouped per variant), Exports, Operator Notes (prefixed with the variant name) |

Downloads are named from the recipe id plus the run kind, for example
`social-pack-starter-run-report.md`, `-batch-report.md`, `-variants-report.md`,
`-agent-command-run-report.md`, or `-task-pack-run-report.md`.

In the run and batch reports, sections that would be empty are omitted — a recipe with no
parameters has no **Parameters** section. The variants report is the exception: it always writes a
**Parameters** heading, with one sub-heading per variant.

---

## Agent Command, the bridge, and handoff files

The human **Ungroup Layer** command opens an impact review. Generic editor-command callers must
allow UI input to use that menu route. The review adds no headless bypass or wider grant.

Everything in this section lives inside the **Developer & Agent Integrations** disclosure at the
bottom of the panel.

### Agent Command

A textarea ("Paste a bridge-compatible command JSON and run it visibly") plus **Run Agent Command**.
It is seeded with a working example. Parse and validation failures list up to three errors; results
appear in a read-only result box below.

Commands the visible inbox accepts include `list-recipes`, `list-task-packs`, `get-manifest`,
`get-prompt`, `get-status`, `list-editor-commands`, `preview-editor-command`, `run-editor-command`,
`get-creative-brief-example`, `plan-creative-brief`, `get-task-pack-command`, `create-blank-document`,
`open-image-data-url`, `validate-recipe`, `import-recipe-json`, `delete-custom-recipe`,
`run-recipe-by-id`, `run-recipe-json`, `run-recipe-variants-by-id`, `run-recipe-json-variants`,
`create-and-run-recipe-json`, `create-and-run-recipe-json-variants`, `run-task-pack-by-id`,
`run-project-batch`, `run-openai-mock-edit`, `run-ai-treatment-artifact`, `list-projects`,
`create-project`, `update-project-metadata`, and `get-project-analytics`.

Most of these commands run with no document at all: every read-only, planning, recipe-library, and
Library-project command answers immediately, and `create-blank-document`, `open-image-data-url`,
`create-and-run-recipe-json`, `create-and-run-recipe-json-variants`, `run-task-pack-by-id`, and
`run-openai-mock-edit` create or open their own document. Only the commands that edit or queue
against the *current* document need one open — `run-recipe-by-id`, `run-recipe-json`,
`run-recipe-variants-by-id`, `run-recipe-json-variants`, `run-ai-treatment-artifact`, and
`run-project-batch` — and without one they are refused with *Open or create a document before
running an agent command.*

Two commands parse only to fail predictably. `get-openai-edit-status` and `run-openai-edit` return:

> Browser provider commands were removed. Use deterministic mock automation or the external Node CLI
> handoff.

`run-project-batch` pasted here is deliberately kept query-only — it never triggers a native file
permission prompt — and reports *Queued project run <id>. Open Activity to track progress and
results.*

### External · MCP arrivals (local development only)

When the app is served with the MCP companion enabled (`npm run automation:mcp-companion`, i.e.
`GIMPSHOP_LOCAL_AI=1 GIMPSHOP_MCP=1` under Vite `serve`), an **External · MCP** block can appear
above the Agent Command box:

> Submitted by an external agent on this device. Nothing runs until you load and run it

Each arrival shows its command name and remaining time, with **Load Into Agent Command** and
**Dismiss**. An arrival is only ever text on screen: it goes through the same Run button, parser, and
gates as anything you paste yourself, and editing the text detaches it from the arrival. Polling
happens only while the panel is mounted — a command nobody opens the panel for expires unseen, by
design. This block is absent from static and hosted builds.

### Agent Bridge health and self-test

The **Agent Bridge** card shows a status chip (`ready`, `ready-no-document`, or `offline`), a
summary line, and five checks:

| Check | Passes when |
| --- | --- |
| **Recipe library** | At least five built-ins are present; detail reads *5 built-ins, 2 custom* |
| **Window API** | The installed `window.gimpshopAutomation` methods match the manifest by identity — a renamed method fails even though the count is unchanged |
| **Event gateway** | The accepted DOM commands match the manifest by identity |
| **Runtime** | Canvas actions are registered (*Canvas actions are still mounting* until then) |
| **Document** | A document is open (optional; *Open or create a document to run edit/export steps*) |

**Run Self-Test** validates a no-op self-test recipe and re-checks the required items. It reports
one of three things: *Self-test passed: N methods, M commands, K recipes.*, *Self-test recipe failed
validation.*, or *Self-test needs …* naming the failing checks (for example *Self-test needs Window
API, Runtime.*).

### Copy and download targets

| Action | Produces |
| --- | --- |
| **Copy recipe JSON** | The selected recipe as JSON |
| **Download recipe JSON** | `<recipe-id>.gimpshop-recipe.json` |
| **Download LLM tool manifest** | `gimpshop-llm-tools.json` |
| **Download agent playbook** | `gimpshop-automation-agent-playbook.md` |
| **Copy AI Prompt** | The LLM prompt followed by the full tool manifest |
| **Copy Agent Playbook** | The Markdown playbook |

Three menu items (Pro menu; Search Commands in Essentials) cover the same ground without opening the panel.
**Edit ▸ Share Details ▸ Copy Recipes** and
**Edit ▸ Share Details ▸ Download Recipes** (registered in Search Commands as **Copy Automation
Recipe Pack** and **Download Automation Recipe Pack**) produce one bundle —
`{ recipes, toolManifest }`, every built-in plus every custom recipe together with the LLM tool
manifest — copied to the clipboard or saved as `gimpshop-automation-recipes.json`.
**Edit ▸ Share Details ▸ Copy AI Prompt** (Search Commands: **Copy LLM Automation Prompt**) is the
same artifact as the panel's **Copy AI Prompt**. In Search Commands these match on
`recipes`, `batch`, `designer loop`, `manifest`, `agent`, and `bridge`.

At the very bottom of the panel a read-only textarea shows the selected recipe rendered as Markdown
(title, description, id, loop, the step counts, the tag list, then the numbered steps) — convenient
to paste into a brief or a ticket.

### Function-tool names

LLM callers use canonical tool names such as `gimpshop.validate_recipe`, `gimpshop.apply_recipe`,
`gimpshop.apply_recipe_with_variables`, `gimpshop.apply_recipe_variant_queue`,
`gimpshop.apply_photo_action`, `gimpshop.create_and_apply_recipe`, `gimpshop.run_task_pack`,
`gimpshop.plan_creative_brief`, `gimpshop.run_project_batch`, and the editor-command trio
`gimpshop.list_editor_commands` / `gimpshop.preview_editor_command` / `gimpshop.run_editor_command`.
The recommended sequence is: generate JSON matching `AUTOMATION_RECIPE_SCHEMA`, call the equivalent
of `gimpshop.validate_recipe`, then ask a browser session to run it.

For project batches, all five ingress points — the **Run Recipe** dialog,
`window.gimpshopAutomation.runProjectBatch()`, the DOM event bridge, the visible Agent Command
inbox, and `gimpshop.run_project_batch` — produce the same durable job contract. Each needs a
project that already exists in this browser's Library plus a valid recipe. An idempotency key is a
retry key for the *identical* request; it is never a way to mutate a queued plan. Keys must be 8–96
letters, numbers, underscores, or hyphens.

---

## AI Edit: deterministic local mock only

The **AI Edit** card is labeled *Deterministic local image-edit automation*, and its verification
row reads **Provider: External only**. There is no browser provider transport and no field that
accepts a key.

Three buttons run a deterministic local responder through the ordinary bridge:

- **Mock Run** — maps your typed instruction to a supported editor action.
- **Mock Smoke** — a fixed denoise instruction on a small generated canvas, to verify the local
  browser bridge.
- **Mock Image** — the same smoke test after opening a small built-in source image, to verify the
  local source-image import path.

None of the three makes a provider request, accepts a provider credential, or sends your canvas,
source image, or project files anywhere. Ask's optional model sharing does not change these mock controls. Browser agents reach the same proof through
`window.gimpshopAutomation.runOpenAiMockEdit(...)`, by pasting
`automation-agent-kit/examples/openai-mock-edit-agent-command.json` into Agent Command, or with a
visible `run-openai-mock-edit` command.

You may attach a source image with **Choose** (the row otherwise reads *Source: Current document*)
and clear it with the trash button. After a run you get a result summary, plus **Copy Report** and
**Download Report** (`openai-ai-edit-mock-report.md`).

What this proves is local routing and editor mutation — not a model response and not a provider
integration. The card's **External LLM Handoff** note states the boundary:

> Copy or download the manifest and prompt, then run the Node CLI. It defaults to deterministic mock
> mode; live use requires `--live --allow-remote-content` and defaults to Gemini from your local
> Keychain helper.

Live planning is a separate Node CLI concern, outside the browser: `npm run automation:ai-edit`,
`automation:ai-smoke`, and `automation:ai-treatment-run`, described in
[Automation and LLM Tooling](../AUTOMATION.md#llm-use). The CLI defaults to Gemini and requires
`GEMINI_API_KEY` (or the `GOOGLE_API_KEY` alias); missing Gemini credentials fail closed.
`--provider openai` chooses OpenAI explicitly and then requires `OPENAI_API_KEY`. Every live run also
requires `--live` and `--allow-remote-content`; that explicit command sends the instruction and any
optional image context to the selected provider, then writes validated Agent Command JSON for you
to review before running it in the editor. Each live planning attempt has one 60-second
whole-attempt deadline that aborts stalled transport or body reads (mock mode is unchanged), and
rerunning a reusable `automation:ai-edit` queue job id removes its old `agent-command.json` before
the new attempt, so a failed rerun never leaves an executable handoff from the prior one. A valid
CLI plan is not proof that the browser applied it.

---

## Honest boundaries

| Thing | Boundary |
| --- | --- |
| Automation panel | Pro workspace only. The bridge, editor-command registry, DOM events, and `window.gimpshopAutomation` stay mounted in Essentials |
| **Open Ask** button in the panel | Compiled in unless `GIMPSHOP_AGENT_RUNS=0` is set, so it is present in ordinary production builds as well as local `serve`. The optional companion stays local-development-only; the separate `agentic` artifact can offer operator-selected BYO-key sources. Opening Ask does **not** switch the workspace to Pro |
| **External · MCP** inbox | Local development only (`GIMPSHOP_LOCAL_AI=1 GIMPSHOP_MCP=1` under Vite `serve`); tree-shaken out of static and hosted builds |
| Project batches | Require the Web Locks API; unavailable rather than degraded without it |
| Content-Aware Fill / Match Color To Below / Extract Palette | Usable in single and picked-file runs; refused in project batches |
| Activity storage | Metadata only — reviewed recipe snapshot, lifecycle, attempts, step status, permission and skip outcomes, export metadata, bounded report summary. Never source bytes, output bytes, raw provider responses, or credentials |
| Exports | Browser download *requests*. Neither a receipt nor a completed request proves the file reached your filesystem |
| Automatic replay | Deliberately unsupported for a possibly side-effecting project batch after a crash, lease loss, pause, cancellation, or interruption |
| Background workers | Not shipped. Server-side or background project-batch workers are proposed, not promised |

`docs/CAPABILITY_MATRIX.md` is authoritative if this table and it ever disagree.

---

## What can go wrong

**"Open or create a document before running an automation recipe."**
The Run button needs a document. Task packs do not — they create their own canvas. The same
sentence appears as a runtime error if a recipe reaches the runtime with no document. Run Variants
needs a document too, but says so in its own words: *Open or create a document before running
automation variants.*

**"Run parameters need valid JSON before running."** / **"Variant queue needs valid JSON before
running."**
The editors are strict JSON. Inline errors name the problem, up to three at a time — for example
*Parameters must be a JSON object.*, *Variant queue must be a JSON array.*, or
`variants[1].variables must be an object.`

**"Missing automation parameters: accent, headline"**
A `required` parameter, or a `{{token}}` used somewhere in the recipe, has no non-empty value.
Nothing was edited. Fill the values and run again.

**"Resolved automation recipe is invalid:" followed by field errors**
Substitution produced something the schema rejects — most often a color parameter that did not
resolve to `#rrggbb`. Again, nothing was edited.

**"Recipe JSON needs fixes before it can be saved."**
Import validation failed. Read the listed paths; they point at the exact offending field.

**"Choose batch source images before running a batch."** / **"Choose a project before running a
project batch."** / **"This project has no documents to batch."**
The corresponding source has not been chosen, or the chosen project is empty.

**"None of these photos can be opened on this device. Open one and save it to this project first."**
Every photo is still in the cloud, on another device, or linked from a folder.

**"Content-Aware Fill, Match Color To Below and Extract Palette need a choice made on each photo…"**
Swap the step for a context-free photo action, or use the reviewed local region treatment for
spatial work.

**"Automation is unavailable because this browser session cannot coordinate edits across tabs. Use a
current browser over HTTPS or localhost, or continue editing manually."**
The Web Locks API is missing or the context is insecure. Every execution control becomes a disabled
native control with this text as its accessible explanation. The app does not fall back to a weaker
in-page lock.

**Resume is disabled on an otherwise eligible job**
This tab's runner could not obtain the Web Lock. The explanation is scoped to this tab and says
nothing about other tabs — another tab may still be able to resume.

**"This run stopped before completion. Its effects are not confirmed and it will not restart
automatically."**
A crash, lease loss, or interruption left a target in an unknown state. Review the project, then
submit a new batch. If a specific step was in flight the message names it instead.

**"Agent command JSON needs fixes before it can run."**
The pasted command did not parse or did not match a known command shape. Unknown commands are
rejected before any payload is read.

**"Browser provider commands were removed. Use deterministic mock automation or the external Node
CLI handoff."**
You pasted `run-openai-edit` or `get-openai-edit-status`. Use the Mock buttons, or the external Node
CLI.

**Bridge status shows `offline`, or Self-Test reports "Self-test needs …"**
One of the required checks failed. *Canvas actions are still mounting* usually resolves itself
within a moment of load; a Window API or Event gateway mismatch means the installed surface no
longer matches the manifest and names exactly which entries are missing or undeclared.

**"Automation Recovery Required"**
An isolated automation run could not verify that it restored your editor session. This is a terminal
quarantine: a non-dismissible, keyboard-contained dialog blocks editing, and there is no automatic
retry. **Reload GIMPshop Web…** opens a second confirmation; **Stay Blocked** leaves the session
blocked. Reloading may discard unsaved browser-session work and does not recover the automation.

**A recipe ran but the exported file is not where you expected**
Exports are browser download requests. Check your browser's download destination and any "ask where
to save" setting. Activity reports *browser download requests initiated*, which is a truthful count of
requests, not of saved files.

---

## Related chapters and references

- `docs/AUTOMATION.md` — the full automation and LLM tooling reference, including the recipe
  contract, structured command parameters, the project-batch/durable-jobs contract, and the
  [LLM Use](../AUTOMATION.md#llm-use) section for the external Node CLI.
- `docs/CAPABILITY_MATRIX.md` — the authoritative boundary of what is shipped, gated, and not
  promised.
- `src/lib/automation/recipe/recipes.ts` — the TypeScript source of truth for the recipe schema,
  built-in recipes, and task packs.
