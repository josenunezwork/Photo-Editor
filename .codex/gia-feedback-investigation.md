# General image investigation and feedback repair

## Read first and baseline

Read AGENTS.md, CLAUDE.md, PLAN.md, docs/agents/automation-contracts.md,
docs/agents/e2e-discipline.md and north-star-general-image-agent.md first.
Clean baseline 97bdb5bf419d56c95d3c14fce7da14c009a4973c, 2026-10-25.
The owner authorized the Fable-review follow-up sequence. This is its first dependency
milestone; native layered editing and collection/reuse remain subsequent milestones.
Root integrates in codex/general-image-agent; main remains unchanged until qualification.

## Evidence and goal

Program diagnostics and reports disappear before the next planning turn; a critic can
accept without images. Browser checks, explicit Keep, preserved originals and Undo/Redo
already work. Repair the investigation loop, add detailed read-only inspection and
qualify the real HTTP/OCI chain. Mock programs never establish model intelligence.

## Frozen shared contract

1. Protocol general-image-v2, with explicit update-required V1 pairing refusal. Preserve
   the existing narrow GeneralImageExperimentResult pixel-success record for image
   services. Add ProgramReport {summary,measurements} and ExperimentOutcome union:
   {kind:'candidate',pixels,report} | {kind:'observation',report} |
   {kind:'refused',diagnostic}. The experiment port returns Outcome. Observation creates
   no candidate and consumes one experiment. Python edit returns the existing pixel
   shape or {kind:'observation',summary,measurements}; the supervisor wraps the result.
2. Report limits: summary 4000 chars; 32 measurements; existing 80-character key grammar;
   finite absolute values<=1e12. Show locally. Forward to planner only with sharePreviews
   true at Start. Never send author reports/program/prior verdicts to critic.
3. Diagnostic fields: stage compile|execute|result|runtime; code syntax-error|
   import-unavailable|program-error|invalid-result|deadline|resource-limit|
   runtime-unavailable; exceptionClass SyntaxError|ImportError|ModuleNotFoundError|
   NameError|TypeError|ValueError|IndexError|KeyError|MemoryError|OverflowError|other|null;
   programLine positive generated-code line|null. No arbitrary exception text, raw
   stdout/stderr, traceback paths or provider bodies. Parse valid structured refusals
   on expected nonzero exit; malformed nonzero output remains a generic refusal.
4. Proposal adds {kind:'inspect',views:[{assetId,rect:{x,y,width,height}}]} for planner
   or critic. At most 2 views, integer positive rect<=512x512 fully within admitted
   source/reference/current candidate; 4 inspection requests/task. Requires sharing.
   No mask discovery, clipping invalid rectangles, new assets or mutation authority.
   Crop helper emits straight-alpha1:1 PNG and optional preview crop metadata
   {x,y,width,height,sourceWidth,sourceHeight}; whole previews omit crop.
5. Model request adds required shareEvidence:boolean, remainingInspections:number,
   observations:readonly {sequence:number,report?:ProgramReport,diagnostic?:Diagnostic}[],
   userDirections:readonly string[]. Observations<=maxHistory, exactly one report or
   diagnostic. Reports require shareEvidence. Critic observations/journal always empty;
   feedback contains independent browser checks and userDirections holds only direct
   user input, with the associated clarification question when needed. Each bound
   direction permits two 4000-character fields plus 64 characters of formatting. A required previousProgram:string|null carries the last provider-generated
   program (up to 32768 characters) back to the same paired planner provider with or
   without visual evidence sharing, as explicitly authorized by the owner on 2026-10-25.
   It is null for critics and parser-enforced. Task restart clears the program; model
   requests reject redirects. Images and local findings retain their sharing gate. This prevents the 6000-character feedback
   cap from truncating repair context. Planner-only question context binds short answers. Planner journal must never leak local reports with sharing disabled.
6. Keep budgets unchanged, adding maxInspections 4/maxInspectionViews 2/
   maxModelRepairsPerTurn 1. All inspection/repaired continuations reserve an existing
   model call and retain the overall deadline. Typed GeneralImageModelTurnError reason:
   output-incomplete|invalid-json|invalid-proposal|wrong-role|provider-refused.
   HTTP record {code:'model-turn-refused',reason}; no provider raw text. Only the first
   four are repairable once per logical turn. No transport/Stop/expiry/image-call retry.
7. Candidate review adds unreviewed; add hardChecks:'passed'|'failed'. No images means
   skip critic and show unreviewed. keep(review?:'human') allows an explicit human
   review action for unreviewed/negative candidates only if hard checks pass; default
   keep requires model acceptance. Hard mask/currentness/resource/Stop/deadline and
   uncertainty gates remain. Deadline revocation uses the explicit expired phase so
   review/correction controls cannot offer an action after authority ends. One explicit
   publication transaction only.
8. UI discloses previews, requested close-ups and program findings together. Show local
   diagnostics/findings and review basis. Under [ADR 0107](../docs/adr/0107-engine-result-is-keepable-on-arrival.md),
   **Keep This Result** is the one label for both human and model-reviewed results and is offered during review.
   Human Keep cancels ongoing work before checked publication; model review remains advice.
   Never represent human selection as model verification.

## Ownership and integration

- Contract/worker: src/lib/automation/generalImage/**; scripts/generalImageWorker/
  service.ts,dockerRunner.ts,qualifyDocker.ts and corresponding tests;
  runtime/general-image-worker/**. Own typed errors in new errors.ts.
- Loop/UI: src/automationRuntime/generalImage/** and src/ui/automation/agentRun/
  generalImage/**. Own controller, projections, accounting, UI/copy/tests.
- Provider: scripts/generalImageWorker/provider.ts and provider.test.ts only.
  Complete prompts, role schemas and structured incomplete/refusal handling; retain
  defaults verified against official documentation. No paid calls in this lane.
- Qualification: new scripts/generalImageWorker/qualification/** and full-chain script.
  Freeze fixtures first; real controller/client/service/provider-adapter/OCI with a
  deterministic Responses-shaped mock, then a separately admitted live transport.
- Root: ADR/spec/index/PLAN/changelog/manual/package metadata and existing public e2e.
  One writer per checkout; lane changes integrate serially. Do not edit siblings or
  revert others. Return bounded patches if a shared-contract dependency prevents a
  green coherent lane commit; root commits after integrated verify:quick.

## Prospective qualification

Freeze three families, development and held-out variant each, before prompt tuning:
exact supplied-art placement; masked background repair; selective color/alpha. Synthetic
source/reference/mask/oracle bytes are deterministic. Dimensions/protected pixels/artwork
geometry/alpha must match exactly. Mechanical-arm RGB/alpha oracle error is zero. Live
runs report measured error and unmet criteria rather than treating critic votes as oracle.
Receipts include hashes, role/crop/diagnostic sequence, counters, elapsed time and cleanup.

Full-chain mechanical proof must cover failed program and diagnostic-informed repair,
observation-only localization feeding a later program, crop inspection, critic revision,
Stop and explicit publication. Real UI/GPU/history gets a separate browser proof.
A live arm replaces only provider fetch and uses the same frozen fixtures and fixed
request/deadline ceilings under an explicit allowance. Missing credentials never become
a reason to claim mocked intelligence or silently spend on another provider.

## Verification and continuation

Node 24.19.0 exists at /Users/josenunez/.npm/_npx/09ae5d3560c7b1f2/node_modules/node/bin.
Focused tests plus meaningful mutation controls for diagnostic loss, report egress,
blind critic, crop admission and protected Keep. verify:quick before coherent commit.
Then built-agentic browser, actual OCI/full-chain and privacy checks; npm install and
one combined frozen npm run gate on quiet ground, plus dev boot. Reproduce failures
against baseline before blame. No gate/budget weakening, push or deployment.

Subsequent authorized work extends ADR0091 for closed exact-previewed native layers,
transforms, masks and adjustments. After diverse single-image quality, reserved GIA-E/
ADR0094 governs collection manifests, per-target binding, verified reuse and delivery.
Do not mark those milestones complete from this feedback implementation.


## Qualified feedback milestone — 2026-10-25

Executable source: `ddaa1ce4663c61e343fdbd86a21967ed178a3393`, from baseline
`97bdb5bf419d56c95d3c14fce7da14c009a4973c`, on Node **24.19.0**. The final
integration tree was clean and frozen throughout qualification. `npm install`
completed without changing the lockfile. This receipt is documentation-only.

| Evidence | Result |
| --- | --- |
| `npm run gate` | **GREEN**, 17m21s; all six stages passed |
| Complete unit corpus | 1,616 files; 20,644 passed; 32 existing skips |
| Standard / Agent Run browser suites | 212 / 282 passed |
| UI census | All five viewport contexts passed |
| Bundle and runtime budgets | Existing size, shape, precache and WASM limits passed unchanged |
| Built image-task browser suite | 4 passed in 27.8s on the final source |
| Artifact privacy inspection | Standalone and agentic policies passed separately |
| Development boot | HTTP 200; Project Hub New Document control visible; no page errors |
| Actual OCI qualifier | Candidate and observation outputs, bounded compile/execute/result diagnostics, confinement, EROFS control, Stop/removal and recovery passed |
| Full-chain mechanical harness | All six frozen fixtures passed exact byte oracles; explicit human Keep and active-container Stop passed |

The built browser scenarios exercise real native publication and Undo/Redo, late-result
Stop, findings and exact crops, critic repair and explicit human review. They mock the
worker HTTP routes. The full-chain harness separately runs the production controller,
client, HTTP service, provider adapter and real OCI runtime, with deterministic provider
responses and a canvas stub. These are complementary proofs, not a single live
browser-to-container-to-GPU run. The mock programs contain the expected output bytes;
their zero-error results establish mechanics, not model intelligence.

The frozen fixture manifest is
`9461464f08efc0bd44c285920d6794b33e27cf8b209f97c1f3a7f82acbc6b332`.
The qualified OCI image is
`sha256:56e44c811de72bcd77a1c1d726f2aa3e907ff0f1e3301638cd4c42e931bc0e4e`.
Task containers were absent after the run; the dedicated Colima profile was stopped
and Docker context remained `default`. Raw logs, machine-readable receipts and local
review screenshots are retained in the primary checkout under
`.artifacts/test-results/general-image-feedback-20261025/`.

Independent security, behavior and UX reviews found no remaining material blocker for
this milestone. Mutation controls removed diagnostic retention, critic independence,
crop bounds, protected-pixel Keep admission, report-sharing admission and strict
structured output individually; the corresponding checks failed and source was restored.

The first gate identified a named generic viewer container; it now has an explicit
keyboard-focusable region role and a covering assertion. The second gate identified
two missing entries in the exact lazy-chunk collision inventory. The focused inventory
check passed 43/43 on clean baseline in 402ms, failed 42/43 on the implementation before
the correction, and passed 43/43 after the two literal additions in 476ms. No routing,
guard or budget was weakened. The final full gate above supersedes both failed attempts.

### Remaining evidence and continuation

No paid live model or image-service request was made. The prepared synthetic placement
canary remains pending the owner's explicit allowance and credential setup: at most
six requests, USD 0.70 maximum reserve, image edits disabled. It covers one development
fixture and cannot establish diverse task-family quality by itself. Actual model billing,
image-service quality, cross-platform isolation, browser-only general planning, native
layered composition and collection/reuse remain open. The current product discloses
model request count; it does not yet give a text-model dollar estimate.

Previous generated code is resent to the planner only with evidence sharing enabled.
Automatic approval review rejected enabling that resend while sharing is disabled
because it widens the provider payload beyond the gated boundary. The safer gate stays
in place pending the owner's explicit choice. Critic input excludes author reports,
journal and previous program in every mode.

The read-only native-composition handoff recommends an append-only closed layer graph,
exact native preview and private preparation ticket, checked mask upload/readback and
one native history transaction. Reuse generic compositor/executor primitives and only
neutral mask-conversion arithmetic; do not fabricate Creative Partner accepted-region
records or reuse its authority-bearing tickets. Preserve original layers and resources.
Keep checks the live task, while committed Undo/Redo owns independent retained bytes and
resolves the current renderer bridge after task disposal or renderer recovery. Amend
ADRs 0091/0093 before implementing that new proposal grammar; ADR 0094 remains reserved
for collections after varied single-image live quality is established.


## Authorized code resend and live canary — 2026-10-25

The owner explicitly selected “Allow same-provider code resend” and authorized the
prepared synthetic gpt-5-mini canary through the existing local key setup, at most
six requests and USD 0.70 total allowance, image services disabled. These choices
supersede the pending-approval statements in the dated receipt above.

The implementation removes only the visual-sharing condition from the planner's
previousProgram field. The prior method still comes only from an admitted planner
experiment, remains bounded, resets on Start and cannot reach the critic. Both
loopback and provider requests reject redirects. Copy discloses this code-only resend.
Regression coverage checks withheld image/report sentinels, full code retention,
new-task reset, stopped late proposals, critic exclusion and the real HTTP boundary.

The first live attempt at qualified source b26213bbf made one model dispatch, reserved
116384 USD micro and returned no usage or candidate. A separate non-generating model
availability request returned HTTP 401 / invalid_api_key from the same key setup.
The owner then explicitly selected “Defer the live canary.” No further provider
requests are authorized by this continuation. The task container is absent and the
dedicated Colima profile is stopped. Future live receipts record HTTP status and
allowlisted error identifiers without provider messages, bodies, keys or input echoes.
The initial unknown-usage reserve remains consumed, not an observed bill. Two external
requests count against the original six-request limit: one generation attempt and one
non-generating credential check. Any separately authorized continuation must retain
that accounting and the remaining USD 0.583616 reserve; the allowance is not reset.


## Qualified code-resend follow-up — 2026-10-25

Executable source `45cab3651a2322eff3b924dbf7566d8d3b67bf09` passes the frozen Node
24.19.0 release gate in 17m15s: 1,616 unit files with 20,648 passing tests and 32
existing skips, 212 standard browser cases, 282 Agent Run browser cases, all five
UI-census contexts, and unchanged bundle, shape, WASM and precache limits. The four
built image-task browser cases pass separately in 27.8s. Both standalone and agentic
artifacts pass privacy inspection. Development boot returns HTTP 200, shows the
New Document entry and reports no page errors.

Focused regressions cover same-provider code resend with visual sharing disabled,
full bounded code retention, task reset, late stopped proposals, critic exclusion and
the real loopback HTTP boundary. Mutation controls remove redirect rejection, restore
the obsolete visual-sharing gate and admit arbitrary provider error identifiers one
at a time; each corresponding assertion fails and the source is restored. Independent
security review finds no remaining actionable issue. No guard or budget is weakened.

The code-resend follow-up has no live-provider quality evidence. The earlier canary
belongs to source `b26213bbf` and remains owner-deferred after credential rejection.
Its raw `criteria-unmet` label is a harness termination result, not a measured image
quality failure: no candidate or oracle exists. The conservative reserve is not a bill.
The built browser cases use mocked worker HTTP and real native publication; the earlier
actual OCI/full-chain receipts retain their original source and scope. No new claim of
an integrated live browser-to-container-to-GPU run is made.

Logs and a hash-indexed machine-readable receipt are retained in the primary checkout
under `.artifacts/test-results/general-image-feedback-20261025/code-resend/`.
The separate `live-authorized/continuation-status.json` retains the owner deferral and
original allowance accounting. Local integration is authorized; push and deployment
are not part of this closeout.
