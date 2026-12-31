# Local SAM Selection and Image Tasks

The optional SAM selector runs only through the paired image worker in an
agentic build. It never uploads pixels and does not enable provider calls.
SAM 3.1 is the only segmentation model ([ADR 0098](adr/0098-sam-3-1-only-segmenter.md)):
it serves the editor's object selection, every image-task region, method
preparation and the marketplace batch.

On this Mac, the evaluated environment and the trained `facebook/sam3.1`
checkpoint are already installed in `~/Projects/sam-mac-evaluation-20261031`.
Start the agentic editor in one terminal:

```sh
VITE_AGENTIC_BUILD=true npm run dev -- --host 127.0.0.1 --port 5173 --strictPort
```

Start the worker in a second terminal, using the evaluated runtime:

```sh
npm run automation:image-worker -- --origin http://127.0.0.1:5173 \
  --sam31-python ~/Projects/sam-mac-evaluation-20261031/.venv/bin/python \
  --sam31-checkpoint ~/Projects/sam-mac-evaluation-20261031/weights/sam3.1_multiplex.pt \
  --sam31-code-root ~/Projects/sam-mac-evaluation-20261031/muggled_sam
```

All three arguments are required together. They are operator-owned
configuration; neither a browser request nor a model proposal may supply paths or
download weights, and the weights stay outside the application repository and web
build. The worker verifies the checkpoint SHA-256, the text vocabulary and all
Python source bytes from the pinned MuggledSAM revision before it reports ready.
Readiness also waits for the model to load, which takes a few seconds. It requires
Apple MPS; it does not silently use CPU. Keep the printed pairing URI private and
enter it only into the paired local editor session.

The SAM 2.1 flags `--sam-python`, `--sam-checkpoint` and `--sam-code-root` were
removed. Passing one stops the worker with a sentence naming the `--sam31-*`
replacement.

Open an image, then choose **Select → Select Object…**. Paste that pairing address
and choose **Check Local SAM**. Mark foreground or choose **Draw Box** and click two
opposite corners. Background points exclude unwanted areas. **Enter Coordinates**
provides equivalent keyboard controls. Choose **Generate Preview**, compare the
available candidates, and choose **Use Selection**. Undo/Redo includes the accepted
selection. Nothing is applied while previewing.

The first request on an image can take a second or two while the image is encoded.
Documents are limited to 4,194,304 pixels and 8,192 pixels per side, with at most
16 foreground and background points. The model can select an object part instead
of the whole object; a box and additional foreground/background points can help.
Each candidate's score is the model's own predicted mask quality rather than
ground-truth accuracy. Before any mask leaves the worker, for selection and for
task regions alike, isolated specks and enclosed pinholes smaller than
`max(24, 0.2 %)` of the largest part are removed; a mask that this would change by
more than 5 % is returned as the model produced it. Scores are not changed.

For image tasks only, a box may also carry the object's name. The worker then
asks SAM 3.1 by that name too and, when its box mask disagrees with the named
detections inside the box (IoU below 0.85), returns those detections instead,
marked as coming from the name. A region whose boundary is scattered (boundary
length per square root of area above 30) is marked unreliable. A text request
keeps up to twelve detections; when there are more than four, the first region
returned is their union. The editor's own Select Object dialog is unchanged.

`GET /v1/sam/status` reports metadata only: the protocol `sam-selection-v1`, the
model `sam3.1-multiplex`, its checkpoint digest and whether it is ready.
`POST /v1/sam/segment` accepts a closed, bounded `sam-selection-v1` request with
only source RGBA bytes and normalized point/rectangle prompts, and answers with
masks that carry a score and its kind. Missing dependencies, changed weights, or a
child failure report unavailable; restart the worker after correcting the local
setup.

Cancel aborts pending requests. If cancellation kills an active native computation,
the worker must be restarted before more SAM requests; it does not silently create
another process after failure. Because one SAM 3.1 process serves both object
selection and image tasks, a stopped process stops both until the worker restarts.
Close or source changes discard pending candidates.

This manual path creates an ordinary editor selection for subsequent native edits.
The task integration below also lets the planner request source-bound object masks.
Both paths leave the bundled offline LiteRT selector and the generated-Python
container runtime unchanged.

The implementation uses MuggledSAM revision
`a004ffc72bde75a8a4d64573e2add06e934f40a4` with Python 3.12 and the tested PyTorch 2.13
environment. The exact checkpoint is `sam3.1_multiplex.pt` (3,502,755,717 bytes),
SHA-256 `0567debeec80ba4ac6369540c6c248025283cb3ff2b92827509e57e2b3541cb6`.
It supports text discovery and geometric point/box prompting. The observed
public-truck tests establish those runtime paths, not accuracy on every image.
Exemplar-only masks were unreliable in visual review, so that mode and video
tracking are not advertised by the production adapter. Each native child retains
at most one image embedding; new sources replace it, and repeated point prompts on
one image reuse it. The fixed runner and its data-only protocol are governed by
[ADR 0095](adr/0095-fixed-native-sam-selection.md) as amended by
[ADR 0098](adr/0098-sam-3-1-only-segmenter.md).

The Python desk of the command line finds things by their names with the same model. It takes the setup of the Mac app's
`desktop.json`, or else `sam31-python`, `sam31-checkpoint` and `sam31-code-root` in the engine's settings
(`~/.config/gimpshop/engine.json`). Without either, `cg.find` and `cg.cutout` raise `cg.NoFinder` where a thing is named.

## Selecting the planner recipient

The default planner and critic is agy Gemini 4 Hydrogen at low effort (`agy-cli`, no key read).
OpenAI is selected with `--planner-provider openai`; the optional fixed Gemini API route
is selected before pairing with `--planner-provider gemini`. Keys come from the
photo-editor key profile (see [Where keys come from](#where-keys-come-from)); never
put a key in arguments or project files.
Routine planning and criticism use Flash — latest, while repair and expert review
use Argon — latest, resolved against known pricing and the available catalog.
Readiness stops when a model or price is unknown or the reviewed schedule expires.
A failed call never changes recipients.

To select Gemini for both roles, add `--planner-provider gemini --image-provider
gemini --image-cost-micros 1500000` to the worker command. To use OpenAI image
edits with any planner, select `--image-provider openai` and provide an image
cost ceiling in micro-dollars with `--image-cost-micros`. The OpenAI Images
API uses the photo-editor `openai` key. Without an image-cost flag, optional image services
stay off. The editor shows the model and image recipients and their separate
task allowances. After changing the planner recipient, pair again and start
a new task.

`--planner-provider` is the one switch between a metered API and a signed-in
local CLI for planner and critic turns:

| Value | Who answers | Credential |
|---|---|---|
| `openai` (default) | OpenAI Responses API | The photo-editor `openai` key (see below) |
| `gemini` | Gemini API | The photo-editor `gemini` key (see below) |
| `codex-cli` | The local Codex CLI | None read; the CLI uses its own sign-in |
| `claude-cli` | The local Claude CLI | None read; needs `--planner-executable <absolute path>` |

`--planner-executable` also overrides the default Codex path. With a CLI planner,
`--routine-model` names the model for every route; without it each CLI keeps its
route defaults. On macOS the Claude CLI is accepted when macOS confirms that
Anthropic signed it and it is version 2.1.340 or newer, so its updates need no
step here. Everywhere else, and for Codex, the adapter verifies the executable
against a pinned size and checksum and refuses any other build. After such a CLI
update the worker prints what it found; to approve that build for one worker run, pass
`--planner-executable-profile <bytes>:<sha256>` for `claude-cli`, or
`<bytes>:<sha256>:<version line>` for `codex-cli` (the exact `--version` output,
for example `codex-cli 0.163.0`). The check itself is unchanged; only the expected
value moves to launch time. The adapters were written against Claude CLI 2.1.314
and Codex CLI 0.162.1. A newer Claude that answers in an unknown form is refused
with that reason and is not asked again.

### Where keys come from

Only the API planners and the paid image service read a key; a CLI planner signs in
on its own. Without `--credential-source`, the worker reads the keys from the
`photo-editor` login-session cache whenever that cache's client is installed and
speaks the cache-only protocol (`ready-only-v1`), and never falls back to
inherited environment keys: a shell that sourced your own key wrapper's loader, or a
command started through your own key wrapper, holds the stale `shared`
profile's keys. When no such client is installed, or a `NODE_DEBUG`,
`NODE_DEBUG_NATIVE` or `NODE_OPTIONS` variable is set, the default is the
environment. `npm run engine` (and `npm run engine:doctor`) therefore start the
engine through the key session's wrapper whenever it is installed:

```bash
<your own key wrapper> run \
  --profile photo-editor --aliases openai,gemini -- vite-node scripts/generalImageWorker/engine.ts -- …
```

That wrapper removes inherited `OPENAI_API_KEY`, `GEMINI_API_KEY` and
`GOOGLE_API_KEY` before adding the photo-editor ones. Where no key session is
installed the engine starts directly; `GIMPSHOP_ENGINE_KEYS=ambient npm run engine`
keeps your own environment instead. `--credential-source
environment` (or `"credential-source": "environment"` in the engine settings file)
always uses the environment; `--credential-source photo-editor-session` always
uses the cache and refuses to start a keyed provider when the cache cannot answer.

## Trying one task from the command line

`npm run automation:image-worker:live-task` runs a single real task without the editor: the production controller and
worker service in one process, the real sandbox, and the planner the launcher flags select. It writes the delivered
image and a receipt of every program, measurement and refusal to `--out`.

```bash
npm run automation:image-worker:live-task -- --allow-live --planner-provider codex-cli \
  --image /absolute/photo.png --goal "Add a soft contact shadow under the product." --out /absolute/run \
  --toolkit-image gimpshop/general-image-worker:experimental-toolkit-v1 \
  --sam31-python <python> --sam31-checkpoint <weights> --sam31-code-root <code>
```

`--allow-live` is required because a real model is called; a CLI planner costs nothing metered. `--toolkit-image` is
what makes the named Python helpers available, and the three `--sam31-*` flags add segmentation. Start the container
runtime first. Set `GENERAL_IMAGE_WORKER_DEBUG=1` to have the worker name the cause of a generic failure on stderr.

## Using masks in an image task

The optional image recipient can be selected at worker launch. For Gemini, make
the photo-editor `openai` and `gemini` keys available as described in
[Where keys come from](#where-keys-come-from), then add
`--image-provider gemini --image-cost-micros 1500000` to the worker command.
Keys remain in Node; do not put them in a command argument or pairing address.
The editor shows the recipient, resolved model and per-call reservation before
you enable image services and set an allowance. The $1.50 reservation covers
conservative full-model limits and is not an invoice or expected edit price.
The worker checks the current model catalog once per session and refuses an
unreviewed model or price. It never changes image providers after a failed call.
Billing, authentication and unavailable-model failures block further image calls
for that task; correct the setup and start a new task to retry. Dispatched failures
retain their reservation. A Gemini image request remains blocked after HTTP 402.
Two watercolor V11 edits were independently judged usable. A separate four-photo
set run produced two ready results, one needing repair and one unresolved after
Stop. Independent blind review judged both ready results usable. This limited
evidence does not establish reliable quality across a set.

The initial Gemini adapter supports unscaled images that fit a documented 1K
canonical canvas. It rejects unsupported dimensions and unexpected image output.
It sends only the task source and optional effective mask, restores protected
pixels and source alpha, and returns a candidate for fresh review and Keep.
Material-reference attachments are not forwarded by this adapter.

Open Ask, choose **General Image Task**, and pair with the local worker. The worker
also needs the existing planner-provider configuration and isolated compute runtime
for generated local experiments; native SAM readiness alone does not configure an
LLM or a container runtime. See the [image-task manual](manual/automation-recipes.md)
for provider sharing, allowances, runtime setup and **Edit a Collection**. A
collection does not carry SAM regions from one image to another.

Familiar method planning and use run on **Terra — latest**. Novel method
development and checked repair use **Sol — latest**, including the initial
planning turn when no established method is selected. Independent ordinary
criticism uses **Luna — latest**. A new or unqualified method example goes
directly to **Sol — latest** for decisive review; every new collection's trial photo
also gets Sol review, even for a previously qualified method. Compatible fresh
reuse in the same method, goal, visual requirements, directions and service context
can use Luna review. Corrected intent or changed context needs fresh qualification.
Human acceptance is recorded separately from expert review, and no example guarantees
success on another image. Strong review remains within the existing allowances and
call caps. An explicitly ambiguous routine result can receive one independent Sol
review; a negative verdict leads to repair.
The worker resolves each available model family once per session; concrete IDs
and the fixed policy appear before Start. Unknown pricing or unavailable models
produce an explicit refusal. Optional image editing remains **Sunburst — latest**
and is separately enabled.

The model allowance defaults to **$1.50 per assignment**, editable before Start and
separate from optional image services. Task usage shows per-route reservations
and provider usage estimates; these are not invoices. Continue receives the
remaining assignment allowance. New directions do not renew spend or deadlines.

Independent tasks can overlap model requests. The worker defaults to four model
requests at once. Development and repair calls share each task's existing 24 total model-call
ceiling; the default repair allowance is also 24, so it does not impose an earlier
route-specific stop. The model allowance and Stop remain binding.
Operators can configure concurrency and a tighter repair allowance when starting the worker:

```sh
npm run automation:image-worker -- --model-concurrency 8 --model-repair-calls 12
```

Concurrency can be 1–8 and the repair-call allowance 1–24. Up to two independent
image-service edits can run at once, separately from the single local compute slot.
Same-task dependencies, local generated-code execution and fixed native SAM inference remain ordered.
These settings do not grant additional sharing or native publication authority.
Current model IDs are executable settings rather than permanent preferences.

Choose how the current selection should apply: **Edit inside it**, **Protect it**,
or **Use whole image**, then capture the current photo. The source and selection
are captured together. Changing that choice requires a new capture. With no active
selection, the task uses the whole image and says so. Imported mask assets retain
the same convention: transparent pixels are protected.

Describe the result. For example:

- “Make the truck brighter and soften the background.”
- “Change the background, keeping the product and label untouched.”
- “Put ALPINE behind the person's head and shoulders as editable text.”
- “Extract the subject onto its own editable layer.”
- “Isolate the product on transparency and center it at half size.”
- “Find every red chair before changing their color.”

The planner can segment, inspect local overlays, refine prompts and combine masks.
A point or box prompt returns alternatives for one object; a text query returns
detected instances. These are different meanings, and a high model score does not
prove the intended object was selected. Empty text detections are normal no-match
results. Capped results report when additional detections exist.

Raw object masks stay separate from the original permitted area. Every targeted
local or image-service edit intersects its region with that area. Native text
composition uses the subject as an occluder, then checks the rendered result against
the original protection. Isolated framing puts a transformed cutout on transparency;
it does not invent the background hidden behind the original object.

Task-created masked adjustments use their captured mask independently of the live
editor selection. This setting survives Undo/Redo and saving a native project;
projects containing it use format version 6 so older readers cannot silently apply
different selection behavior. Other adjustments retain their existing behavior.
When a result is ready, the task panel reveals its comparison and folds the
intermediate region previews into an **Inspect** disclosure showing the region count.

Mask previews remain visible locally when external visual sharing is off. Only
the existing sharing choice permits overlays, crops or findings to reach the model
provider. Optional image editing still requires its disclosed allowance. Keep
publishes the exact reviewed candidate; native compositions retain editable layers
and one reversible history entry. Stop, source changes and newer directions retire
affected region and staging resources.

Manual SAM accepts up to 4,194,304 source pixels. The original source plus an input
mask and reserved candidate must fit the task's 8,388,608-pixel admission limit,
so capturing an explicit selection as an input mask currently lowers that route to
about 2.8 MP. Derived masks and staged compositions have separate finite resource
limits; a large or exhausted task refuses rather than silently weakening protection.
The task protocol is `general-image-v13`; update and restart an older worker, then pair again.

Native compositions use the same bounded repair loop as raster candidates. A
revision request can produce a new candidate while the best accepted result is
retained. Released native candidates remain comparison previews and cannot be
kept. The planner's one-time plan is removed from its available response grammar
after admission; repair does not renew the task's call, experiment or time limits.

For masked adjustments and region-targeted raster edits, the independent critic
can receive browser-measured changes inside and outside the effective region,
plus signed, alpha-weighted sRGB luminance change against black. Sharing follows the existing evidence choice.
These numbers verify where pixels changed, not whether SAM chose the right object.
Text that has no visible glyph coverage is refused before native staging so the
planner can revise its layout. Visible coverage alone does not prove legibility.

For a background blur that must exclude a foreground subject from sampling, the
planner can use a region-targeted isolated experiment with normalized,
alpha-weighted convolution in linear light. This yields an editable raster result.
The ordinary native Gaussian remains available as a live adjustment and samples
across mask boundaries; its output mask alone does not prevent foreground halos.

The autonomous region and composition contract is [ADR 0096](adr/0096-task-bound-sam-regions.md).
