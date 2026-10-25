# General image investigation and feedback repair

## Read first and baseline

Read AGENTS.md, CLAUDE.md, PLAN.md, docs/agents/automation-contracts.md,
docs/agents/e2e-discipline.md and north-star-general-image-agent.md first.
Clean baseline97bdb5bf419d56c95d3c14fce7da14c009a4973c, 2026-10-25.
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
2. Report limits: summary4000 chars;32 measurements; existing80-character key grammar;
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
   or critic. At most2 views, integer positive rect<=512x512 fully within admitted
   source/reference/current candidate;4 inspection requests/task. Requires sharing.
   No mask discovery, clipping invalid rectangles, new assets or mutation authority.
   Crop helper emits straight-alpha1:1 PNG and optional preview crop metadata
   {x,y,width,height,sourceWidth,sourceHeight}; whole previews omit crop.
5. Model request adds required shareEvidence:boolean, remainingInspections:number,
   observations:readonly {sequence:number,report?:ProgramReport,diagnostic?:Diagnostic}[],
   userDirections:readonly string[]. Observations<=maxHistory, exactly one report or
   diagnostic. Reports require shareEvidence. Critic observations/journal always empty;
   feedback contains independent browser checks and userDirections holds only direct
   user input, with the associated clarification question when needed. Each bound
   direction permits two4000-character fields plus64 characters of formatting. A required previousProgram:string|null carries the last provider-generated
   program (up to32768 characters) back to that planner only with evidence sharing; it
   is null for critics and parser-enforced. Same-provider code resend while sharing is
   disabled remains pending the explicit owner choice after automatic approval review
   rejected that edit. The implementation uses the stricter sharing-gated alternative. This prevents the6000-character feedback
   cap from truncating repair context. Planner-only question context binds short answers. Planner journal must never leak local reports with sharing disabled.
6. Keep budgets unchanged, adding maxInspections4/maxInspectionViews2/
   maxModelRepairsPerTurn1. All inspection/repaired continuations reserve an existing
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
   diagnostics/findings and review basis. Human action is explicitly labeled Keep After
   My Review. Never represent human selection as model verification.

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

Node24.19.0 exists at /Users/josenunez/.npm/_npx/09ae5d3560c7b1f2/node_modules/node/bin.
Focused tests plus meaningful mutation controls for diagnostic loss, report egress,
blind critic, crop admission and protected Keep. verify:quick before coherent commit.
Then built-agentic browser, actual OCI/full-chain and privacy checks; npm install and
one combined frozen npm run gate on quiet ground, plus dev boot. Reproduce failures
against baseline before blame. No gate/budget weakening, push or deployment.

Subsequent authorized work extends ADR0091 for closed exact-previewed native layers,
transforms, masks and adjustments. After diverse single-image quality, reserved GIA-E/
ADR0094 governs collection manifests, per-target binding, verified reuse and delivery.
Do not mark those milestones complete from this feedback implementation.
