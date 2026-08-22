# 3. Bounded local model orchestration for AI Treatment and Project Intent planning

- **Status:** Accepted
- **Date:** 2026-07-27
- **Deciders:** GIMPshop Web maintainers
- **Scope:** Optional development-only AI Treatment and Project Intent planning. This ADR does not
  add a hosted relay, a browser provider transport, or image generation/editing.
  The editor remains offline-first and its default/static builds retain no upload
  path. See `AGENTS.md` and [AUTOMATION.md](../AUTOMATION.md).

## Context

AI Treatment has two first-class ways to express a desired outcome:

- **Match a Before & After** supplies an Original and Desired Result. The task is to
  infer transferable adjustments—not to copy the example's subject, composition,
  or pixels into a project image. Each distinct role may use an uploaded example
  or a previewable thumbnail from the current project.
- **Describe the Outcome** supplies an open-ended instruction which must be compiled
  into the same reviewable treatment form.

Both are deliberately broader than a safe editor command. Project images and
example imagery are untrusted input: visible text or pixels can contain prompt
injection, and a model can suggest an operation that is unsuitable for a
non-destructive, local-first editor. The model therefore cannot be an execution
authority. Example files are also probed before browser decoding: a bounded
PNG/JPEG/WebP header parser verifies encoded magic and rejects malformed images,
either edge over 16,384 px, or more than 64 million declared pixels.

A project image used as either teaching role is a holdout, not a target. The
roles must name different previewable project documents. Before planning, the
workspace removes every project teaching reference from the rollout target set;
that derived set is the only source for the Planning Preview + Canary picker,
provider `selectedProjectRefIds`, approval, and the durable Jobs submission.
The UI reports `N project teaching images · M rollout targets`; two project
teaching roles normally reduce the selected rollout by two. Uploaded teaching
examples have no project reference and therefore do not remove a target. If the
derived rollout set is empty, planning and canary generation fail closed rather
than allowing an example image to become a target.

The workspace deliberately separates the work chosen for the batch from the one
target chosen to make planning reviewable. The user selects an eligible rollout
**Planning Preview + Canary** from the selected targets. It alone drives provider
planning, consent/review, the disposable canary, and its source witness. Local
previews may show document titles and filenames, but provider-bound image labels
are generic—**Original example**, **Desired result example**, and **Planning
target**—and filenames/titles do not leave the device.

Before consent, the browser must render the exact painted and encoded derivatives
and exact effective goal that a planning request would carry. This includes the
displayed example-mode fallback when the optional goal is blank. Consent remains
unavailable until those current bytes are visible, and the request reuses the
frozen in-memory derivatives rather than re-encoding them. A mode, example, or
representative-target change invalidates both the preview and consent. Preparing
the preview is a local canvas operation; it does not call the companion or
provider, persist bytes, or make the grid an editor coordinate system. Consent is
one-attempt authority and is cleared as dispatch begins. Dispatch marks the
current bytes as sent or possibly sent before the request begins; success,
cancellation, and ambiguous failure all require fresh consent for another provider
attempt. Non-representative batch membership remains a later local approval
concern, so changing it does not re-encode an unchanged provider preview.
The consent labels are concise, but their adjacent disclosure and accessible
description carry the complete transfer, unpaid-quota, paid-service, charge, and
sensitive-imagery boundary; the shorter label does not narrow consent.

## Decision

### Unbounded intent, bounded execution grammar

GIMPshop Web accepts unbounded human intent, then narrows **AI Treatment** to a
bounded, locally validated execution grammar. Its planner may propose one strict
portable recipe; it may not mutate an editor, queue a job, write an export, or
replay a raw provider/tool transcript. **Send to Gemini & Review Plan** makes one
consented provider planning attempt; a valid result is validated and stops at
**Treatment Plan Ready**, with the current plan, eligible **Planning Receipt**, and
applicable **Plan Changes** available for review. It performs no canary, editor, or
Jobs mutation. **Run 1 Disposable Local Canary** is a separate explicit local action:
it does not contact Gemini, approve the plan, or queue the rollout. Its fresh
evidence must remain bound to the exact plan before explicit human approval can
create a durable local job. Project Intent
is explicitly outside that canary/job lifecycle: it remains planning and review
material unless a later, separate execution decision is made.

For local-companion plans, plan-ready also offers a local **Review Decision**:
“Does this plan match the requested result, constraints, and step order?” **Revise
Request** restores the preserved draft and exact previews, then reports: “Draft
restored. Update the request, then review the exact previews and confirm fresh
consent before sending again.” It sends nothing, runs nothing, and mutates neither
the editor, Library, nor Jobs. It revokes the current plan, disposable-canary, and
approval authority; only the local comparison baseline remains, so a later valid
plan can present advisory **Plan Changes**. A new provider attempt still needs fresh
one-attempt consent. Imported plans deliberately do not use this route: they retain
the replacement/import controls rather than inventing a preserved companion draft.

The current v3 grammar is one phase-ordered compound treatment: an optional single
leading resize; zero or more reviewed whole-layer photo actions; an optional one
audited whole-image **Vivid**, **Matte Fade**, or **Sepia** look after every photo
action; zero or more trailing fixed text layers; and one final new-file PNG export.
Every v3 fixed-text plan needs that normalizing leading resize. A v2 no-resize text
plan is valid only for same-size snapshot-backed selections; handle-backed or
heterogeneous text plans must resize first. Text coordinates are exact in-bounds
integers and nonblank whitespace remains content. The grammar rejects a late or
repeated resize, a photo action after a look, photo action/look after text, more
than one look, custom looks, and any phase inversion. GIMPshop Web binds a look ID to a
complete versioned policy snapshot, rather than accepting provider-authored
adjustment parameters or consulting a mutable live preset registry. Imported
treatment resize dimensions are bounded and export settings are fixed to the
unscaled `ai-treatment` PNG. On heterogeneous target canvases, resize must
establish one shared canvas before a fixed-position text step. The grammar rejects
workspace/UI/preset/note work and unavailable image-manipulation operations. A goal
outside that grammar returns a capability gap rather than an improvised workaround.

Planning may be cancelled from the workspace. Cancellation stops browser waiting,
aborts the local request where possible, and ignores a late result; it cannot
retract goal text or gridded image derivatives already sent to the provider. A
canary that has already begun is allowed to finish because it is local and
disposable; it does not authorize or start the remaining durable batch.

### Local companion boundary

The optional companion is a Vite development-server route, enabled only by the
explicit local configuration. It is loopback-only, same-origin, nonce-bound, and
has a closed request/route/profile allowlist. The browser receives neither a
provider credential nor a provider endpoint; static and production builds ship
neither the companion endpoint nor a CSP provider connection. The companion sends
only the consented goal, optional example pixels, and the chosen target’s
low-resolution, 6×6-gridded derivative. Fast Plan and Detailed Plan send no other
selected batch target. It does not send original project files, Library history,
credentials, document titles, or filenames.

The saved-project launcher is **AI & Automation**. It exposes four distinct first
screen lanes—AI Treatment, planning-only Full Project Request, local region
treatment, and reusable recipe—and states that the choice itself edits and queues
nothing. This labels distinct authority boundaries rather than treating them as
interchangeable model actions.

Current planner profiles are deliberately product roles rather than user-supplied
model strings:

| Role | Current local route | Intended use |
|---|---|---|
| **Fast Plan** | `gemini-3.5-flash-lite`, minimal thinking, at most 2 rounds, 1,024 output tokens | Default, lower-cost plan for straightforward direction. |
| **Detailed Plan** | `gemini-3.6-flash`, medium thinking, at most 3 rounds, 4,096 output tokens | Explicit-only, more deliberate planning for subtle example matching or complex multi-step goals. |

These IDs are current routing metadata, not hard product promises. Google can
change model availability, model contracts, price, and deprecation schedules; the
local companion owns the closed mapping and the browser receives only named roles.

### Closed admission, response, and recovery contract

The browser screens a planning goal before it can produce a preview, consent
state, or provider request. Credential/access-token strings, opaque or
binary-looking payloads, and unsafe invisible or bidirectional formatting receive
a fixed local rejection. The rejected value must not be echoed into a correction
or retry. PNG, JPEG, and WebP examples also pass a bounded magic-and-dimensions
probe before pixel decoding; local rejection is not evidence of provider
dispatch.

Planning failure is deliberately provider-neutral. Only an exact validated local
wire result can say **provider not contacted**. All other cancellation, timeout,
malformed-stream, provider, and transport failures are recorded as **sent or may
have been sent**. The recovery policy preserves the prepared preview, never
retries automatically, and requires fresh consent before another provider
attempt. Connection checking, preview review, and imported-plan review are local
recovery actions; none retracts content that might already have left the device.
For Optional Region Suggestions, a recognized HTTP failure after dispatch retains
the same fixed typed recovery but is still **sent or may have been sent**; provider
detail remains private and consent has already been consumed. Only the exact
busy/rate-limit no-dispatch wire can establish **provider not contacted**.

Provider adapters normalize Gemini and OpenAI-style responses through one strict,
bounded envelope. Closed profiles reject malformed envelopes, malformed arguments,
invalid or duplicate call IDs, multiple treatment calls, and prose alongside a
function call. They accept only the declared structured outcome and validate it
locally before a portable plan exists. An initial response with no function call
may receive one fixed stateless final correction; it never echoes the rejected
provider prose. Unsafe, authority-bearing, secret-bearing, binary-like,
oversized, unknown, or mixed-invalid proposals fail closed instead of receiving a
correction. Activity and durable receipts retain only safe stage/round/profile
facts, never prompt text, tool arguments, provider output/identifiers, pixels,
credentials, or hidden reasoning.

`npm run automation:planning-contracts -- --check` verifies the checked-in,
synthetic local contract matrix for AI Treatment and Full Project planning. It
covers accepted, capability-gap, no-call correction, malformed/prose/multiple-call
envelope, unsafe-authority, and oversize outcomes. It makes no live provider call;
its configured output-token ceilings are limits, not usage, cost, quality, or
authority evidence.

Capability routing gives each task the smallest authority and schema it needs. The
generic automation surface starts every round with seven common gateways plus
read-only `describe_tool` and the validated `invoke_tool` router. That compact
nine-definition surface can still reach all 19 canonical tools: the model first
asks `describe_tool` for one omitted typed contract, then calls `invoke_tool` with
that canonical name and object arguments. It does not resend the whole catalog.
AI Treatment instead receives exactly two private proposal outcomes on every round:
`gimpshop.apply_recipe` or `gimpshop.report_capability_gap`. It cannot discover,
invoke, or route to the generic editor-command catalog; an off-profile call fails
before conversion or execution. The recipe outcome contains only the flat
`resizeSteps`, `photoActionIds`, `lookPresetIds`, and `textLayers` DTO. GIMPshop
Web supplies recipe identity, the product-cleanup loop, phase discriminators and
order, plus the fixed PNG export, then strictly validates the canonical recipe and
artifact. A valid recipe or exact capability gap ends planning; plain-text success,
fallback, or substitution cannot become a plan. Planning normally takes one provider
round. Fast Plan has at most **two total rounds** (one correction); Detailed Plan
has at most **three** (two corrections). There is no response-driven escalation,
model fallback, or provider retry route. A stateless correction may resend required
image context, but does not add storage, caching, or stateful interactions. A valid
recipe stops the planning attempt at **Treatment Plan Ready**; it does not start a
canary. Neither outcome is execution authority: the separately generated canary and
human approval still require fresh evidence bound to the exact plan.

The exact required/`ANY` function schema was live-probed on GenerateContent and
rejected with a 400 for schema complexity. The same exact schema succeeded with
provider `AUTO`, so AI Treatment uses `AUTO` as a transport-compatibility setting
while its local closed-outcome gate still requires an exact recipe or capability
gap. Generic automation retains its required-to-`ANY` mapping. See Google’s
[function-calling guide](https://ai.google.dev/gemini-api/docs/function-calling).

The opt-in Interactions canary sets `store: false`. This is a privacy control,
not a claim of zero retention or a substitute for provider terms.
Consent specifically covers the goal, optional example pixels, and selected
low-resolution Planning Preview pixels that are sent through the local API key;
provider charges may apply. Originals and Library history remain local and the
key is never exposed to browser code.
Google says unpaid Gemini API/AI Studio content may be used to improve products;
paid-service prompts, files, cached content, and responses are not used to improve
products. Paid use can still involve limited abuse monitoring, and provider
features such as stateful interaction storage, grounding, Files API, or explicit
caching have their own retention behavior. The companion does not enable those
features. Sensitive project imagery must not be sent on unpaid quota.

### Stateless Interactions transport canary

The default local transport remains Gemini `generateContent`. The local companion
also contains an operator-controlled Interactions REST canary: setting
`GIMPSHOP_GEMINI_TRANSPORT=interactions` before local startup chooses it, while
an unset value or `GIMPSHOP_GEMINI_TRANSPORT=generate-content` preserves or
restores the established route. There is no automatic fallback between the two.
The browser cannot choose or observe this flag.

The canary POSTs to `/v1beta/interactions` with `store: false` on every round;
it omits `previous_interaction_id` and background mode. Because it is stateless,
each continuation replays the required user input, model/thought/function steps,
and function result using the exact provider function-call IDs. The local adapter
validates a single treatment function call and rejects malformed or multiple calls
before plan conversion. No live, key-gated Interactions canary has been recorded:
this is an opt-in local path, not a default promotion or a claim of provider
availability.

### Durable, reported planner provenance

After an AI Treatment canary is approved, the durable local job may retain only
bounded `plannerProvenance`: reported provider/model, Fast/Detailed/unknown role,
teach/goal/unknown intent, local/imported source, artifact creation time, and the
portable plan's FNV correlation fingerprint. Jobs render this as **Unverified
Reported Planner**, and complete or partial report summaries use the same wording.
This is review/correlation metadata, not provider authentication, evidence that a
model performed work, or execution authority. Generic and legacy jobs omit it.

For an eligible local-companion plan, the same **Planning Receipt** is available
to copy or download in AI Treatment as soon as the plan is ready and during canary
review, before approval; after queueing, **Jobs** also offers it for that reviewed
plan. It remains a local correlation handoff, not a billing record, provider
attestation, or authority to queue, retry, or execute work.

The durable projection always neutralizes model-provided recipe identity and
narration. A queue name contains only closed mutation categories (built-in
photo-action label, **Text**, **Resize**, or **Look**) and an eight-character
plan marker; it cannot use raw goal/prompt text, document title, filename,
recipe narration, provider/model data, or executable text. The id, description,
and tags are replaced with approved-treatment values. It preserves reviewed,
explicitly requested executable text steps so the approved treatment can run
without carrying creative planner prose. The ledger must never copy a raw goal or
prompt, example name/content, thumbnail/pixel/source bytes, provider response,
endpoint, or credential. The portable plan fingerprint
and the queue plan fingerprint are distinct correlation markers; neither
authenticates a provider response, authorizes an edit, or makes an uncertain run
retry-safe. Provenance does not alter the portable artifact contract: standard
plans remain v2, while the audited portable-look branch is v3.

The local `gimpshop-automation-jobs` IndexedDB database is version 3. Its
`jobItems` store is a metadata-only, `[jobId, ordinal]` per-target ledger for new
project batches. The job record keeps only a small summary (completed, skipped,
exports, next/active ordinal, and resume safety); events remain audit evidence,
not checkpoint authority. Version-1 and version-2 rows remain readable but do not
gain a fabricated target ledger. An older binary cannot open the newer versioned
ledger and must fail rather than interpret unknown records; use a compatible build
rather than attempting a downgrade.

### Durable serial batch control and activity

After one reviewed plan and one disposable local canary, the browser replays the
frozen recipe locally across every selected target. It makes **no provider call per
target**. The editor materializes and runs exactly one target at a time, commits
that item to `jobItems`, then moves to the next; this is deliberately serial
browser execution, not parallel rendering.

**Pause After Current Target** is cooperative. A pause request lets the active
target reach a fenced safe checkpoint, then pauses before the next target. A
safe paused V3 job resumes only its remaining pending targets. **Cancel** has
precedence over pause and also stops at a cooperative checkpoint; already
requested/completed downloads are not revoked. If a target was dispatched but
cannot be durably classified, its job becomes uncertain and must be reviewed in
the project and started as a new batch rather than auto-resumed.

A durable **Resume** transition is written only from inside a successfully acquired
Web Lock. The presence of a Web Locks-shaped API does not establish that a tab
acquired the lock; if acquisition fails, this tab leaves the paused job unchanged
and disables Resume with tab-scoped recovery copy.

Jobs use the per-target ledger for target progress and keep queued work in FIFO
order. Their rate and ETA are explicitly observed attempt-time estimates: queue
waiting and voluntary pauses are excluded, and neither number claims provider
latency, parallelism, or a performance guarantee. **Model Activity** is a safe
audit only: reported route/model and the validated frozen recipe. A completed
local-companion plan may also retain a sanitized receipt of thinking level,
maximum rounds/output tokens, observed validated round, and the fixed
`plan-validated` stage. Imported and legacy plans omit it. It never stores or
displays hidden reasoning, raw prompt/response content, credentials, image bytes,
or local image names.

The existing planning POST remains JSON-compatible. Clients that opt into NDJSON
receive only bounded activity events (stage, current round, maximum round, and
elapsed time) followed by the same terminal plan/error result; activity streaming
does not expose provider output or reasoning. UI ceilings are rendered as “up to”
or “max,” never as a completion guarantee.

For the generic Node CLIs, each explicit live `automation:ai-edit`,
`automation:ai-smoke`, or `automation:ai-treatment-run` planning attempt,
including each queue item where applicable, has one 60-second
wall-clock deadline. It aborts a stalled transport and races stalled response-body
reads; deterministic mock mode is unchanged.

Connection checks are provider-free and draft-safe: goal, target, preview, and
consent survive readiness recovery. A missing local preview leaves a selected target
batch-eligible but ineligible as the planning target until preview bytes exist.
**Needs Attention** records may be **Mark Reviewed** without changing their status,
warnings, reports, target-results CSV, receipts, or artifacts; they remain in
**History**. **Review Project** is shown only when the project exists.

### Image-generation boundary: deferred, not implicit

There is **no Nano Banana implementation** and no `/render` operation in this
release. A planner model produces metadata-only recipe proposals; it never returns
or transforms project pixels. Image-borne prompt injection remains untrusted input
at this boundary.

Only an isolated generated-reference receipt v2 foundation exists today. It keeps
project lineage and distinguishes failure before provider dispatch, response
failure, and an uncertain outcome. Late results are terminally fenced; recovery
requires explicit acknowledgement to create a linked retry receipt. It makes no
provider call and has no provider/UI/editor integration.

If a future local companion adds an image-generation/editing model—planned around
`gemini-3.1-flash-image`, currently marketed by Google as Nano Banana—it must be
designed as a separate, zero-tool rendering capability. It may not inherit
planning or editor authority. The proposed user flow is one embedded candidate:
separately consent to one source, generate one desired reference, then choose
**Use as Desired Result** or **Discard** before a separate planning consent. It
must be local-only and default-off. Live Interactions image response-shape
verification remains a prerequisite. Before implementation, it requires all of
the following:

- a separate, explicit consent for each pristine source whose bytes could be sent;
- a closed capability allowlist plus multipart, request-byte, source-pixel,
  output-pixel, response-byte, and cost bounds;
- device-local staging that decodes approved bounded input pixels, writes a fresh
  metadata-free PNG, and SHA-256 hashes/imports that canonical PNG—not the
  provider’s original encoding, a re-read, or a provider-selected source;
- generated-asset provenance that identifies it as an external generated result,
  separate from the local original and its recipe plan;
- fencing for uncertain external side effects: no automatic retry after an unknown
  provider outcome, and an explicit review/recovery path instead;
- no raw provider prompt or pixels in the portable plan or the local job ledger.

The planner grid remains planner-only and must not be sent to a future rendering
model unless a later design explicitly justifies it. A hosted relay would broaden
the data boundary and is prohibited by this ADR; it requires a later ADR plus
explicit privacy and `AGENTS.md` changes before implementation.

### Isolated foundations, not capability expansion

Portable AI Treatment v3 now uses the same durable snapshot authority as ordinary
automation. Its exact audited Vivid, Matte Fade, or Sepia snapshot is carried from
the artifact through canary, approval, and durable execution; the runtime never
falls back to a mutable live registry for a snapshotted job. GIMPshop Web supplies
the audited nodes, labels, and fingerprints—provider input may select only an
allowlisted ID. The compound grammar can combine that one frozen look after safe
photo actions, an initial resize, and trailing fixed text. It remains
intentionally narrow: custom looks, more than one look, and phase-order violations
are not supported.

One narrow `run-ai-treatment-artifact` replay bridge crosses the window, DOM, and
visible-inbox transports. It accepts only serialized artifacts, revalidates their
fingerprint and closed grammar, and has no model-facing function-tool definition;
it produces an **AI Treatment Plan Replay** report and cannot substitute for
planning, canary review, or approval. It does not establish review, approval,
project revision, or target identity. The external runner's approval preflight is
the only command-line path that may make approval claims, after it validates its
canary evidence and exact ordered target witnesses.

### Full Project Request: bounded planning without execution

**Full Project Request** extends the same unbounded-intent boundary to a whole
project without connecting that intent to an execution surface. A person may type
a broad project goal, select eligible documents in project order, and choose one
selected thumbnail as a representative. The representative is prepared locally as
one `A1`–`F6` painted grid image. A small Library preview is enlarged before
painting so every cell is at least 48 px: 160 × 100 becomes 461 × 288, with the
entire frame retained. This makes the overlay readable, not the source more
detailed; preparation fails closed when the required 288 px short edge cannot fit
the image budget or max edge. It is the only project image that can be sent to
Google for this planning route; names, filenames, paths, handles, other thumbnails,
and other project images stay local.

After explicit one-attempt consent, Google receives the typed goal, generic-role
representative grid image, selected target count, frozen compact capability index,
compact required/optional/enum hints, direct validator-backed `batchRecipe` grammar
(including available look IDs), and actual round-one gateway schemas. The same-device
development-only loopback companion additionally receives the project
identity/version plus representative and ordered-target identity/version witnesses
only to validate and compile the local plan; it does not forward those witnesses to
Google. The provider sees the capabilities of all 19 canonical tools as a compact
index, not an unrestricted editor surface. The UI and route share the same
instruction. It may return a terminal bounded DTO immediately or use one lazy,
read-only description result for an on-demand schema; that result is not generic
execution authority. The companion defaults to the Fast GenerateContent route:
`gemini-3.5-flash-lite`, minimal thinking, `AUTO`, a 1,024-token output budget, and
no more than two rounds. When the companion reports it as available, the user can
select Detailed: `gemini-3.6-flash`, medium thinking, `AUTO`, a 4,096-token output
budget, and no more than three rounds. The selected route is a hard budget, with no
fallback or automatic escalation.
The shared UI/route system instruction is exactly `Use only the published Project
Intent tools. Do not return prose with a tool call.` The shared planning
instruction ends with `User goal:` plus the trimmed displayed goal; the transport
adds only `Edit instruction:` and generic grid context. Capability serialization
fails closed when the complete disclosure would exceed 16 KiB, rather than
truncating a schema hint. The DTO has only direct `batchRecipe`, bounded one-off actions, and
capability gaps: every recipe step requires `type`, and it excludes `projectId`,
`targetId`, `idempotencyKey`, `confirmed`, and `allowUi` execution wrappers. The
browser/companion validates it against local contracts and independently binds the
project, ordered targets, revisions, and representative before emitting
`ProjectIntentPlanV1`.

That artifact has four review lanes: a **Replayable Batch**, **One-Time Review**
actions, **Planning-Only Capabilities**, and **Capability Gaps**. Every one-off
action carries a conservative local classification for scope, replay, consent,
canary, and retry. Every distinct requested outcome must land in the batch, a
one-off proposal, or a capability gap. The replayable recipe is a direct durable
subset: it has no `parameters` property or parameter-token expansion, permits at
most 64 steps and 16 tags, and exposes every schema-derived step form. The direct
submit input and lazy description share that same closed durable schema. Its compact
hint lists all 25 canonical action IDs, but V1 admits only 22 as batch steps.
`content-aware-fill`, `match-color-to-below`, and `extract-palette` are mandatory
capability gaps: V1 has no durable per-target selection or layer-topology evidence,
and palette extraction mutates shared workspace swatches instead of producing a
per-target result. The central policy rejects those actions while compiling a
provider DTO and while parsing an imported plan. Its validator-backed example is neutral and structure-only;
it must never semantically anchor the plan. One structurally safe invalid one-off
or direct batch proposal may receive exactly one bounded validation-only
correction when another round remains, but only after its full error set passes
security screening. Unsafe, unknown, oversized, authority-bearing, secret,
binary-like, portable-boundary, and mixed-error proposals fail after that request.
If the first round contains no function call, the selected route may use a fixed
submit-only instruction in a remaining round; it does not replay rejected provider
prose or exceed the selected route’s ceiling.
Its detached arguments reject execution authority, secrets, provider transcripts,
pixel data, and binary-like payloads. The plan is importable
and downloadable, but it grants no authority to invoke a browser automation bridge,
edit a document, run a canary, enqueue a durable Job, or execute any tool. A future
dispatcher must independently revalidate current schema, project state, consent,
and canary requirements.

The representative or project can change while planning. Goal, representative,
thumbnail, import, start-over, and project-content changes abort/fence active work,
clear the plan and consent, and reject late results. A membership-only change keeps
the unchanged image local but invalidates the plan because its ordered target scope
changed. Dispatch records content as sent or possibly sent before provider work;
cancellation or failure cannot retract content already sent and requires fresh
consent for another request. Static and production builds have no Project Intent
provider route or key; they can import/review a valid plan and use the same local
review exports, but cannot dispatch it.

These lanes and the retained draft are review material only. A compatible
replayable batch may be serialized as the fixed
`gimpshop-project-intent-treatment-handoff.json` artifact for copy or download.
That artifact serializes the complete exact `sourcePlan`: plan/project/target IDs,
recipe metadata, fixed text and operator notes, one-time-action arguments,
capability-gap prose, and any paths already present in the plan. Workspace lane
counts are UI-only; they are not serialized and the artifact is not a privacy-safe
projection. Before showing the AI Treatment destination, the local review pairwise
revalidates the mixed one-time and planning-only counts against both the canonical
handoff and the current source plan. Those counts remain descriptive only and
never transfer arguments, consent, canary, approval, Jobs, or execution authority.

**Review in AI Treatment** is a separate, local in-memory conversion, not a
dispatcher. At the action boundary it reparses the canonical handoff and revalidates
the current project. Only the compatible replayable recipe, exact ordered targets,
and exact representative enter a new AI Treatment review, under neutral local
conversion provenance. One-time proposals, planning-only proposals, and capability
gaps remain in Project Intent; the destination receives category counts only, never
their arguments or prose. The conversion carries no provider request/proof,
provider consent, planning activity, canary evidence, approval, **Jobs** request,
editor mutation, or Library mutation authority. Reviewer annotations are excluded.
The new review still requires a fresh disposable canary and explicit approval before
any later rollout. This ADR still does not add a per-action approval decision
surface or dispatcher; either would need a separate decision and the same
current-state, schema, consent, and canary checks.

Reviewer annotations remain component-local advisory state. Each replayable step,
one-time proposal, planning-only proposal, and capability gap can be marked
**Unreviewed**, **Agree**, **Disagree**, or **Defer**, with at most 256 UTF-8 bytes
of note text. Unsafe notes are rejected with fixed non-echo copy rather than
sanitized or sent. The optional Markdown review summary includes only safe
allowlisted labels, counts, dispositions, validated user-authored notes, and a
correlation-only plan fingerprint; it omits model-authored prose, project/target
identifiers, tool arguments, capability-gap statements, and operator-note content.
An annotation or summary does not mutate the plan, approve a proposal, authorize a
canary, queue a job, or execute work. Its source is explicitly a **local companion
proposal** or **imported plan**. The former identifies the same-device planning
route, which may make a separately consented remote Gemini request; it is not a
wholly local, verified, approved, or provider-authenticated plan.

Importing a second valid Project Intent Plan stages a local descriptive comparison
against the current plan. The current plan, annotations, and prepared handoff
remain intact while the comparison exposes only safe aggregate target, lane,
snapshot, and allowlisted step-change data. **Dismiss Comparison** dismisses an
identical candidate; **Keep Current Plan** dismisses a changed candidate; and
**Replace Current Plan** revalidates both plans and the current project at the
action, then starts a fresh Unreviewed annotation session and clears the prior
handoff, review feedback, and local model activity. The comparison has no provider,
consent, **Jobs**, approval, or execution authority.

Any current identical or changed comparison may produce a privacy-safe local
Markdown comparison summary through **Copy Comparison Summary** or **Download
Comparison Summary**. Its fixed name is `gimpshop-project-plan-comparison.md`.
The export contains only current/candidate source labels and safe aggregate target,
lane, snapshot/metadata, private-review-reference-change, and allowlisted
replayable-step-change signals. It omits requested outcomes/prompts; identifiers
and fingerprints; recipe, model, capability-gap, and annotation prose; images; and
paths. The action revalidates the opaque exact comparison against the current
plans and project; stale state fails closed and retains the current plan. The
summary is descriptive only: it neither replaces a plan nor contacts a provider,
runs or authorizes a canary, queues **Jobs**, approves work, or grants execution
authority.

Only a changed comparison exposes **Review Candidate Plan**. This is a separate
read-only local inspection modal, visibly labeled **Local Review**, **Unverified
Proposal**, and **Current Plan Unchanged**. It identifies its source as **Local Companion Proposal** or
**Imported Plan**, without treating either as verified plan truth, then renders
safe outcome/scope information, allowlisted replayable-step labels, and a
correlation-only fingerprint. The fingerprint is neither provider authentication
nor authorization; the imported source uses a fixed outcome fallback instead of
echoing a retained request.

The candidate's canonical JSON is intentionally absent from the rendered browser
tree until an explicit **Show Exact Candidate JSON** action. The disclosure warns
that its local content can include IDs, model-authored text, arguments,
capability-gap prose, and paths already present in the plan. Only after that
disclosure, **Copy Candidate JSON** action-time revalidates the exact bound
comparison and writes the canonical candidate bytes to the local clipboard. Its
fixed success feedback means that the browser clipboard-write promise resolved,
not that the operating system persisted the clipboard. Fixed success/failure
feedback is fenced against stale asynchronous completion; stale state or a
clipboard failure preserves the current baseline and local review. **Download
Candidate JSON** continues to save the fixed
`gimpshop-project-intent-candidate.json` local artifact. Reveal, copy, close, and
download remain inspection/export actions: they do not replace the baseline; reset
annotations, handoff, review feedback, or activity; consume consent; contact the
companion or Google; create **Jobs**; run a canary; approve work; or mutate editor
or Library state. Opening, copying, and downloading revalidate the comparison at
the action; stale state closes or fails with fixed local recovery copy and
preserves the current plan. These assertions are deterministic local/browser
evidence only and do not claim live-provider behavior or deployment.

In a development build, **Revise With Gemini** is a retained-baseline revision
flow for the current Project Intent Plan. It does not replace that stored baseline
while the user prepares a revised proposal. The task-first revision screen puts the
visible textarea in focus and gives concise baseline context: the current item is
stored locally, unverified, and not approved. It is the current comparison
baseline only, not verified plan truth, provider authentication, approval, or
execution authority. The source label is **Local Companion Proposal**
when the proposal was created through the same-device companion, which may make a
separately consented remote Gemini request, otherwise **Imported Plan**. A
local-companion baseline can seed its retained requested
outcome; an imported baseline has no retained original request and starts with an
empty revision goal.

Revision requires a fresh local representative preview and fresh one-attempt
consent. Google receives only the disclosed revision request, painted grid image,
selected-target count, frozen capability index, and bounded schemas. The same-device
loopback companion additionally receives the project identity/version plus
representative and ordered-target identity/version witnesses only to validate and
compile the revision locally; it does not forward those witnesses to Google. The
baseline plan, review state, annotations/notes, handoff, review summary, and baseline
activity never reach Google; project/document titles, filenames, paths, and every
other image also remain local. Revision has no provider, job, execution, canary, or
approval authority beyond staging a candidate for the existing local comparison.

A valid revision enters that same **Plan Comparison**, including **Dismiss
Comparison** for identical content. **Keep Current Plan** preserves the exact
retained baseline. **Replace Current Plan** action-time revalidates both plans and
the project, then starts fresh Unreviewed annotations and clears the old local
handoff, review-summary feedback, and activity. Cancellation, failure, late/stale
results preserve the baseline; project drift invalidates it. **Start Over** requires
confirmation before clearing local plan/review/handoff state but never changes a
project document. Static and production builds omit Gemini revision. This decision
records local state and disclosure contracts only; it does not claim a live provider
revision was tested.

Safe stage activity remains visible after failure or cancellation, but the UI
never displays raw provider output or reasoning. The following live Gemini
results are prior operator-observed local diagnostics; their durable receipts are
not shipped in this repository and this current documentation run did not
reverify them. Two live current-schema-at-the-time
GenerateContent canaries each used `gemini-3.5-flash-lite`, minimal thinking,
`AUTO`, and an actual 461 × 288 `A1`–`F6` PNG grid. The safe-denoise case returned
HTTP 200 in one round with a locally valid replayable batch containing only
`apply-photo-action` `denoise` and `export`, with zero gaps and zero one-offs. The
context-gap case explicitly requested `content-aware-fill`, `extract-palette`, and
`match-color-to-below`, demanded gaps with no substitutes, and returned HTTP 200
in one round with three gaps, no one-offs, and no replayable photo action. Neither
case touched an editor, bridge, disposable canary, or durable **Jobs**. A separate
live diagnostic used the broad standardization goal and 461 × 288 grid, produced a
sanitized validated result in one provider round with `denoise`, `cool-cinema`,
fixed text, and a capability gap, and did not execute anything. A dissimilar
anti-anchoring diagnostic also validated in one round, selected `bw-film`, and
selected neither denoise, a cinematic look, nor text. A visible UI proof used one
safe correction across two rounds and exposed no **Run**, **Queue**, **Approve**,
or **Canary** control or editor, bridge, or **Jobs** mutation. `AUTO` remains the
compatibility setting because two experimental `required`/`ANY` diagnostics yielded
invalid plans after correction; this is not a formal model comparison. These
limited diagnostics are not evidence of broad quality, availability, quota,
pricing, deployment, or Interactions behavior. The existing Interactions option
remains an unverified operator canary and is not used by this route.

### Explicit Detailed retry

Fast Plan remains the default. A Fast capability gap may offer **Try Detailed
Plan** when that named profile is available, but it never escalates or dispatches
automatically. Choosing it clears the current plan and consent, returns the user
to composition, and requires a fresh Detailed Plan consent before sending the same
bounded planning context. Its result remains a proposal under the same one-tool,
canary, and approval constraints; Fast has at most two rounds and Detailed has at
most three.

AI Treatment also retains a local **Plan Changes** review between the current and
prior plan for the same project witness. In plan-ready and canary review, **Import
Another Gemini Plan** is the local entry point for another valid plan. The comparison
reports safe aggregate target/source counts, allowlisted step labels, whether the
origin changed, and prompt mode and planning effort. Prompt mode and planning effort
are **unknown** when one or both plans were imported. The first plan has no comparison
card. Even an identical valid reimport starts fresh review, revokes prior canary
evidence, and requires a fresh disposable canary before any later approval. This
comparison is neither approval nor a transferable artifact: it has no copy/download
surface and cannot call a provider, queue **Jobs**, or execute a treatment.

Generated-reference storage remains isolated from provider routing, the AI
Treatment UI, and execution. It only admits bounded PNG/JPEG/WebP input,
canonicalizes decoded pixels into a fresh metadata-free PNG, and hashes/stores only
the canonical PNG. It fails closed when a trusted decoder/canvas canonicalizer is
unavailable. Its complete ordered request bindings and candidate provenance
preserve duplicate sources; integrity fingerprints are rechecked operationally,
and live candidates retain their receipt/request/provider correlation.

**Mark Regions Locally** is a separate, human-operated spatial lane—not a planner
or batch authority. The person chooses one treatment for each source; no treatment
is preselected and no advisory or provider may choose, execute, approve, queue, or
transfer it. A strict local classifier may recommend Content-Aware Fill, Opaque
Cover, or Regional Blur, but recommendation changes neither consent nor provider
payload. The lane freezes an authored, reviewed, full-resolution alpha8 mask from
at most eight rectangles with at most 50% union coverage, then binds it to the
current project/document/version and source witness or snapshot before asynchronous
work. It refuses missing, ambiguous, changed-source, or over-broad regions.

Regional Blur is deliberately a bounded cosmetic treatment: on a source of at
most 12,582,912 pixels it applies fixed sigma 8, normalized 53-tap separable
Gaussian filtering in linear premultiplied space with clamp edges. **Amended
2026-08-21:** the source bound was raised from 8,388,608 to 12,582,912 pixels to
admit the standard 4:3 12 MP phone family; measured CPU-loop timings and
source-audited CPU/GPU resource accounting support this bounded step, while sibling
Content-Aware Fill and Opaque Cover use the larger shared 16,777,216-pixel mask
ceiling rather than a treatment-specific source bound. This amendment widens the
resource ceiling only; authority, consent, mask-coverage, revision-witness, and
outside-mask integrity invariants are unchanged.
It is **not** a
secure-redaction or recovery-resistance claim; details may remain recognizable or
recoverable, so sensitive information uses Opaque Cover. The transient local
preview proves Regional Blur's output bytes outside the reviewed mask are
unchanged. Each successful treatment captures an exact +1 revision witness and
binds the reviewed PNG to that revision before explicit approval/download. Its
pixel-free V3 structural receipt uses the fixed
`regional-blur.spatial-treatment-receipt.json` filename and records render
precision, sRGB PNG encoding, and outside-mask verification evidence. Content-Aware
Fill, Opaque Cover, and Regional Blur require byte-exact original readback proof
before a failed partial mutation can be accepted as rolled back. This lane does not
mutate the original, Library snapshot, history, provider state, or **Jobs**, and
does not add provider routing, Nano Banana, generated references, or spatial batch
execution to AI Treatment.

### External runner: canary artifact before local rollout

The supported external runner has two distinct phases. Phase one plans once,
replays only the first target locally as a canary, and writes `approval.json` only
after local screenshot and PNG-export evidence verify. Phase two accepts
`--approved-artifact`, revalidates that artifact's fingerprint and exact ordered
target-byte witnesses, skips the canary target, and replays the frozen artifact for
later targets with zero provider requests. `--approve-all` is retired: it fails
before files, browser state, or credentials are read. The replacement command
requires the original ordered target list and cannot be mixed with planning,
provider, or remote-content flags. This separates explicit review of the canary
artifact from a later local replay; it is not a shortcut around evidence or source
matching.

## Consequences

**Positive**

- A natural-language or example-driven request stays useful without becoming an
  unbounded set of editor powers.
- Human review occurs after a real, local canary and before a durable job, while
  originals remain unchanged and exports are new files.
- The key, provider endpoint, raw provider output, and source pixels remain out
  of browser bundles, plan artifacts, and job ledgers.
- Model routing can evolve without turning a model alias into a lasting product
  compatibility promise.

**Negative / deferred**

- The local companion is intentionally unavailable in static and production
  builds; users there import a validated plan instead.
- Two narrow local synthetic GenerateContent runs are recorded: Fast Plan
  (`gemini-3.5-flash-lite`) and Detailed Plan (`gemini-3.6-flash`) each accepted one
  image-bearing 160×100 WebP target, produced a locally validated treatment and
  visually inspected disposable canary, then completed a durable local job with 1
  processed, 1 exported, and 0 skipped. The Fast path also exercised Copy Report
  Summary and target-results CSV handoffs. This does not establish provider
  availability beyond those calls, account/quota behavior, pricing/cost, broad
  performance, heterogeneous real-photo quality, deployment/hosted behavior, or
  live Interactions transport behavior.
- This decision does not add generated raster assets, image-to-image editing,
  Files API use, context caching, a hosted relay, or a claim of zero data
  retention.
- Current documentation checks and synthetic/mock verification do not perform
  live Gemini or OpenAI calls, deployment, billing, or hosted verification. They
  establish local contract and artifact behavior only; live-provider results,
  account/quota behavior, pricing, production deployment, and hosted behavior
  require their own explicitly authorized checks.
- One current text-only generic Gemini smoke authenticated
  `gemini-3.5-flash-lite` and returned two valid capability-discovery tool calls,
  then reached the explicit two-round limit with no image or edit command. It sent
  no user image, project content, or region-suggestion request. That is evidence
  of authentication and route response only—not planning success, quality,
  editing, availability, cost, or deployment behavior.

## References

- `AGENTS.md` — offline-first, upload, secret, hosted-control-plane, and
  client-side image-engine guardrails.
- [docs/AUTOMATION.md](../AUTOMATION.md) — operator workflow, consent, plan,
  canary, durable-job, and privacy boundaries.
- [Google: latest Gemini models](https://ai.google.dev/gemini-api/docs/latest-model) —
  current `gemini-3.5-flash-lite` and `gemini-3.6-flash` routing context.
- [Google: Nano Banana image generation](https://ai.google.dev/gemini-api/docs/image-generation) —
  current image-model naming and capabilities; not an implemented GIMPshop feature.
- [Google: Interactions overview](https://ai.google.dev/gemini-api/docs/interactions-overview),
  [function calling](https://ai.google.dev/gemini-api/docs/function-calling), and
  [thought signatures](https://ai.google.dev/gemini-api/docs/thought-signatures) —
  stateless Interactions request/replay and function-call context for the opt-in
  local transport canary.
- [Google: Gemini API Additional Terms](https://ai.google.dev/gemini-api/terms) and
  [zero data retention guidance](https://ai.google.dev/gemini-api/docs/zdr) —
  unpaid/paid data-use language and retention caveats.
