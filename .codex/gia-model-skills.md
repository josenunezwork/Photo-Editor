# Model-Created Image Skills

## Read first and ownership

Read AGENTS.md, PLAN.md, docs/agents/automation-contracts.md,
docs/agents/e2e-discipline.md and docs/agents/bundle-audit.md first.
Owner-authorized on 2026-10-31. Baseline main is
`d210cf394cac2b494843ae5e936cc815ee60aa46`; tracked clean, unrelated
`.artifacts/` retained. Integration branch is `codex/general-image-skills` in
`/private/tmp/photo-editor-skill-engine`. No push or deployment is authorized.
Root owns this spec, ADR amendments, integration, PLAN and qualification.
Each implementation lane has a separate checkout and exclusive file ownership.

## Why and goal

General Image v6 exposes single-use experiment programs and retains only one
previous program. It has no method artifact, test ledger or reusable library.
The matched 500-image rebrand evaluation found Sol's developed method passed
377 proxy checks versus Terra's 273, but both failed all synthetic occlusions;
this motivates dynamic method ownership and applicability checks, not a general
quality claim. The existing reviewed ProcedureSkill schema is human-reviewed
V3 native grammar and must not become a container for arbitrary Python.

Implement reachable model-created, tested and reused skills for diverse image
work. A skill is an immutable bounded method with applicability, parameters and
actual trial evidence. Sol — latest develops unfamiliar methods; Terra — latest
applies familiar methods; Luna — latest provides routine independent review;
Sol — latest handles explicitly inconclusive independent review. The browser
owns state, routes, evidence, cancellation, spend and publication. Ordinary
single edits can use existing operations without creating a skill.

## Contract

The visual-proof baseline uses general-image-v8; [reusable generative methods](gia-generative-methods.md) advances the current implementation to general-image-v9 while preserving saved V1 definitions and their digests. [Visual and host method proof](gia-method-proof.md) amends the original v7 design below after the retained real trial.

1. V7 is a strict peer boundary. Add a separate `methodTypes` and `methodProtocol`
   family alongside existing General Image contracts. Never parse Markdown as
   execution authority or load host paths, packages, tools or shell commands.
2. A definition contains schema, name, purpose, appliesWhen, excludes, bounded
   typed scalar parameters, named reference slots and a Python program or closed native-composition artifact.
   Browser assigns immutable identity/version/content digest. Parameter values
   are JSON context in the existing OCI program input, never code interpolation.
   Native artifacts use only ADR 0096 composition kinds with enumerated scalar
   bindings, a fixed stored region placeholder and a fresh invocation region.
   Final plans pass the existing composition parser; no arbitrary property paths.
   Source, mask and named reference bindings are resolved from this task only.
3. Proposals are method-create (definition plus invocation), method-use (id,
   digest and fresh invocation), method-retire (id,digest,reason), and bounded
   method-load when progressive disclosure requires the selected artifact.
   Creating automatically tests the exact version once. No model can claim a
   tested state. New versions have distinct immutable content identities.
4. Host-owned trial evidence binds method/content and invocation digests,
   task/intent/source/reference/mask/candidate digests and actual outcome.
   Accepted means local invariants plus current independent visual acceptance
   or explicit human review; a model report is never proof. Revise/reject,
   failed execution, no-change and stale intent remain visible failures.
5. Reuse always creates and reviews a fresh current-task candidate. A previous
   successful trial narrows retrieval but never proves a new image correct.
   Task-scoped region handles, consent, authority, bindings and pixels never
   persist in method definitions. Region use requires a fresh current handle.
6. At most eight assignment methods, sixteen trials per method, eight scalar
   parameters and four named references, with existing program bound retained.
   Catalog metadata is bounded and separate from source; selected source only
   is disclosed when needed. Critics never receive method code, author notes,
   trial history, planner journal or model-routing reasons.
7. Job methods are automatic within the admitted assignment. Save to Project
   is an explicit UI operation after a successful reviewed trial; saved records
   remain device-local and project-scoped. Use a separate record/database from
   reviewed V3 procedure skills. Verify digests on reload, bound storage, allow
   deletion, and require project identity rather than substituting document ID.
   No automatic global promotion or Cloud backup. A new Start explicitly binds a project and freezes up to eight latest saved
   versions, one per method, under the disclosed default “Let the agent choose
   project methods.” A restrictive checklist remains optional. Only catalog
   metadata is sent initially; model-requested method-load discloses selected
   executable content. Later library changes do not enter the grant.
8. Routes bind routine Terra, repair/development Sol, critic Luna and
   expert-critic Sol in the immutable priced policy and exact receipts. Initial
   unconstrained planning may start on Sol; admitted proven methods use Terra.
   Typed failures may route method repair directly to Sol. Models cannot name
   or select identities. Catalog resolves latest once per family/worker session;
   unknown price/model is unavailable, never an older fallback.
9. Critique adds explicit uncertain with a closed reason. Allow at most one
   independent Sol second review of the same candidate/intent after uncertain;
   absent pixels require inspection or human review, never guessing. A negative
   verdict is not a reason to seek acceptance from another reviewer.
10. Existing source/protection, exact native currentness, Stop/epoch, sharing,
    deadlines/calls/allowances, no-op/repeat, independent critic, Keep, history
    and image-service consent controls remain authoritative. Parallelism is for
    independent work, never dependent task turns or overlapping compute.

## Implementation lanes

- Contract owner: `src/lib/automation/generalImage/{types,protocol,modelRouting}`
  and new method contracts/parsers/helpers/tests. Coordinate exact exported
  interfaces before consumers. Root integrates contract first.
- Worker owner: `scripts/generalImageWorker/` provider schema/instructions,
  four-route policy/prices, service binding, OCI parameter transport and tests.
- Runtime/library owner: `src/automationRuntime/generalImage/`, new local method
  library persistence module outside old reviewed memory, controller APIs and
  tests. Do not edit UI or shared contracts owned by the contract lane.
- UI owner: `src/ui/automation/agentRun/generalImage/` and necessary narrow canvas
  host props; method activity/status, explicit project save/load/delete and tests.
  New source UI stays lazy and uses copy modules/design tokens.

Each lane reports outcome, files/symbols, exact checks and unresolved risks;
record factual design deviations here. No lane edits PLAN or a sibling's files.

## Acceptance and evaluation

Focused tests prove strict method/route admission, immutable digest/version,
parameter/reference binding, corrupt/quota storage, stale source/intent/Stop,
actual trial transitions, repair, reuse with fresh review, critic independence
and single uncertainty escalation, explicit retention and negative activation.
Run Node 24.20.0 `npm run verify:quick` before each coherent commit. Freeze the
combined tree for `npm install && npm run gate`, then built-agentic/browser and
privacy checks. Browser suites run serially, with no source edits during runs.
Any bundle increase needs measured attribution and a finite justified fence.

Use a new prospective bounded live API ledger, separate from the closed logo
benchmark. Test actual edited outputs in varied tasks: object recolor with SAM,
background/edge treatment, layout/text composition, and applying one tested
method to a different image. Include an ordinary edit that should not make a
skill and an unsuitable reuse that must remain unverified or fail. Retain
actual routes/requests/receipts/costs, skill creation/test/reuse evidence,
source/masks/output and visual review. Compare local invariants separately from
semantic quality. No result count is a substitute for inspecting the images.
Report unsupported cases and provider/quality limits honestly.


> **DEVIATION (implementation, 2026-10-31):** The initial Python-only
> description did not cover Astra's recommended reusable editable compositions.
> Definitions also admit the existing ADR 0096 closed composition grammar with
> fixed enumerated parameter fields and fresh task region binding. The actual
> Ask host exposes an explicitly attached context project, not the initially
> reported `handoffProjectId`; the UI verifies that project still exists.

> **DEVIATION (implementation, 2026-10-31):** Requiring an unrelated Ask
> assignment to consume project context would obstruct direct method reuse.
> An optional explicit Library project selector also binds the methods library
> before Start; capture its incarnation and Forget epoch with the task, so
> changing projects cannot redirect an existing result's save.

> **DEVIATION (implementation, 2026-10-31):** Astra's final product review
> found that mandatory per-method checkboxes obstruct autonomous reuse. Explicit
> project selection plus disclosed Start now freezes the bounded eligible
> collection by exact digests; manual restriction remains optional. Saving
> remains explicit, and loaded code and every trial keep existing fences.

## Initial qualification and measured bytes

Node 24.20.0 per-commit verification passed 10,114 relevant cases, followed by
177 cases for automatic project admission. The built-agentic method workflow
passed create, uncertain routine review, independent expert review, Keep, exact
artifact reuse with a fresh invocation/task, and native Undo/Redo. These mocked
browser results are separate from real image quality. Actual OCI qualification
passed typed parameter/reference transport, confinement, cancellation and recovery.

The first paid recolor task received an unavailable SAM response and produced
no mask or candidate. Two subsequent inspection crops exceeded the shared 512-pixel edge
limit, which the provider schema did not advertise. Both calls returned complete
HTTP 200 envelopes; the parser correctly rejected them. A pre-dispatch activity
label incorrectly described the failed region attempt as an update; the retained
HTTP evidence, not that label, establishes the failed native attempt. Provider instructions
and schema now state the existing bound. Three generations remain in the fixed
campaign ledger; this failed trial is retained rather than described as success.

The measured Agentic Agent aggregate is 810,008 bytes against a finite 812,000
ceiling; see [the written attribution](../docs/plan/18-bundle-fence-history.md#12-tested-image-methods-and-project-reuse--2026-10-31).
The full landing gate and varied actual-image campaign remain pending.

The native failure was a second protocol mismatch: General Image admitted a
194-character text prompt, while the fixed SAM 3.1 adapter permits 120. The
region parser and provider schema now share the browser-safe 120-character
limit, tested against the native constant. Native code, checkpoint and runtime
remain unchanged. Direct trusted MPS inference of the concise concept “truck”
returned a mask; the verbose include/exclude paragraph returned no matches.
Planner guidance now requests concise visual concepts and uses geometric or
mask operations for spatial constraints. Activity labels distinguish a requested
region/composition from actual retained results, including zero matches.

## Owner-directed efficiency implementation

The owner prioritizes implementation and bounded parallel specialist work, with
cumulative API ceilings of $100 for OpenAI and $50 for Gemini. Prior campaign
calls, failures and reservations remain retained; no historical spending resets.
These evaluation ceilings do not change a user's per-task image-service grant.

Astra's review and the real recolor trial identify two avoidable recovery loops.
A validated, unretired method may receive another fresh trial after a failed
trial when parameters, source or masks change. Invocable does not mean tested:
exact repeated failed invocations are refused, and saving and method proof still
require current independent acceptance. Eight selected methods and eight
cumulatively created versions have separate capacities; retirement restores
neither creation capacity nor trial allowance. Catalog metadata remains bounded
at sixteen, with executable content disclosed progressively.

Region dispatches reserve task-wide capacity before execution, including errors,
malformed results and zero matches. Steering clears source-bound handles without
renewing the eight-call quota. Planners receive remaining region operations and
method creations; exhausted proposal kinds are removed from the response schema.
Critics receive neither planning budget. Remote catalog status does not occupy
the local compute slot needed for SAM or OCI work.

Project retrieval ranks latest versions locally using the request and known
asset/capability hints before the eight-method cutoff. The preview and Start use
the same captured retrieval context. Ranking is advisory and does not establish
applicability, override manual choices or replace a fresh invocation and review.
Method cards show purpose, applicability and readable latest-review criteria.

The same owner-directed pass admits a fixed optional Gemini image backend in
the Node worker. OpenAI retains planner/critic routing. Exact image-service
identity is bound into task admission and requests, without automatic recipient
fallback. The adapter uses a currently catalog-resolved, known-priced efficient
image model, stateless requests without tools, bounded response handling and a
conservative full-model reservation. Its first scope pads an unscaled source
into a supported canonical 1K canvas, checks exact returned dimensions, crops
that mapping and restores source alpha and protected bytes. Larger images need
a separately qualified resampling path. Only source and an explicit effective
mask are sent; material-reference recipes and reusable generative artifacts are
outside this narrow adapter. One meaningful texture/material task qualifies the
seam; broad quality certification is not inferred.

The first actual Gemini request returned HTTP 400 because the live endpoint
accepts JPEG output, while a guide example advertised PNG. Both the first call
and one exact diagnostic remain fully reserved in the separate Gemini ledger.
The adapter now requests JPEG and uses fixed reviewed Node worker decoding,
bounded before and after decode, with pinned jpeg-js and no inherited secrets.
This format correction needs a fresh real image result; mocked tests alone do
not establish provider availability or visual quality.

## PSD source order correction from external fixtures

A local external PSD trial exposed a sibling-order defect in the existing codec:
ag-psd children and native layer arrays are both bottom-to-top, but import and
export reverse both root and nested siblings. In the masks fixture, a full-canvas
color fill is consequently above the content and hides it. Correct only those two
sibling loops, with independently authored import and export order assertions,
nested groups and clipping adjacency. Paired roundtrip proof alone is insufficient
because two inversions can cancel. Preserve all unsupported-feature warnings,
pixel/color/mask behavior and active-layer fallback logic. Previously saved native
documents retain their authoritative order; no automatic migration is safe.

No dependency, format, authority or new codec feature is introduced. Keep original
external-fixture receipts and white captures, then independently inspect a fresh
post-fix render, editable history and clipping structure. The unknown-license PSDs
remain local evaluation inputs outside the repository and provider requests.
