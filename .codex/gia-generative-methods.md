# Reusable Generative Methods and Fewer Planning Turns

## Authority, baseline and outcome

The owner authorizes eight hours of autonomous implementation, public image/PSD
fixtures and parallel specialist work, from 2026-11-01 06:44 UTC until 14:44 UTC.
Cumulative API ceilings are $100 OpenAI and $50 Gemini, including prior calls.
Keep historical and uncertain charges; no push or deployment is authorized.

Historical baseline: `3b94ac9fc22f02efd36015e2b8a553ee15bce320`. V8 used
`/private/tmp/photo-editor-skill-engine`; that temporary checkout is no longer
the integration entry point. V9 integrated at `/private/tmp/photo-editor-gia-v9`.
Current integration and results are in [Model-Created Image Skills](gia-model-skills.md).
Each writer uses a separate checkout; preserve unrelated main `.artifacts/`.
Read AGENTS.md, PLAN.md, ADRs 0093/0096 and `gia-model-skills.md` first.

Implement Astra's three priorities: reusable generative prompt recipes, one
checked first action after plan admission, and an explicitly proposed geometric
fallback after a valid empty text segmentation. No generic execution, new
recipient, export, Cloud backup or automatic publication authority is implied.

## Generative artifact and compatibility

Peer protocol becomes `general-image-v9`; older peers require update/re-pair.
Existing Python/native method V1 definitions retain their exact bytes and digest
domain. Image-service methods use V2 with artifact `{kind:'image-service',
target:'task-allowed-area'|'region-required',promptParts}`. Parts are bounded
literal text or declared scalar-parameter references: one to 32 parts and at
most 4,000 rendered characters. Deterministic concatenation has no evaluation
or expression language. Unknown parameters and empty/oversized prompts fail
before image reservation. Reference slots/bindings must be empty initially;
current adapters transmit only source and optional effective mask.

Task-allowed-area inherits original protection and may narrow to a fresh region.
Region-required requires a current handle. The recipe chooses no provider,
model, endpoint, credential or fee. An image descriptor's `executionRevision`
comes from a reviewed Node adapter constant, never CLI/environment/model data.
Hash provider, model and revision into `serviceContextDigest`, excluding cost,
task and credentials. Full priced descriptors remain pinned for admission.

Service requests carry method execution. The worker independently verifies
definition/invocation digests, rendered prompt, target region and context before
reserving a call. It issues a method receipt after execution; the browser checks
content/invocation/context digests before attaching a candidate to a host trial.
Neither method receipt nor history goes to a critic. Current independent visual
acceptance and pixel invariants remain mandatory.

Distinct-source generative reuse needs the same artifact and service context.
Changed/missing context permits fresh qualification, not inherited reuse proof.
Python/native evidence keeps its old rules. Persistence carries context through
evidence hashes and storage-issued WeakMap identity; old evidence without the
field retains its old hash formula. Explicit Save after a successful fresh trial
may refresh the latest bound evidence of the same immutable recipe. Recheck
task, intent, source, context and project liveness at commit. Multi-context
project history is outside this slice.

## Checked actions and routing

A plan's optional `initialAction` is one region proposal or method-load, with no
requirement IDs, recursive plan or action sequence. Admit the typed ledger first,
then run the ordinary current-intent/Stop/deadline/quota path.

A text segment may include `zeroMatchFallback`: an explicitly chosen advertised
geometric model and normalized points/box, inheriting the exact source. Run only
after a valid empty instances result: matched/returned zero, no regions, hasMore
false. Transport errors, malformed/partial results, stale intent, Stop, expiry
or exhausted quota never trigger it. Reserve and retain both real attempts;
never invent coordinates or infer acceptance from a nonempty mask.

Expose remaining model calls with region/authoring capacity. Catalog presence
is a cheap-start hint. Bounded routine triage with no selected execution path,
or repeated localization failure, reaches a substantive Sol turn. Useful region
operations are not failures. Preserve independent Luna review and the single
Sol uncertainty escalation.

## Exclusive lanes and verification

- Contracts: shared types/parsers, method V1/V2/rendering/context helpers and
  focused tests; freeze exports before consumers.
- Worker: provider/schema, methodExecution/service checks and adapter revisions.
- Runtime/library: sole controller integrator, method trials, persistence/tests.
- UI: method prompt inspector/copy and truthful context/requalification states.
- Root: ADR/specs, unrelated wire fixture migration, measured fences, integration
  and final gates. Every writer preserves others and reports exact evidence.

Use Node 24, per-commit quick checks, frozen serial browser suites and the full
combined gate. Prove old digest/evidence compatibility, wrong prompt/context
refusal before charging, missing/forged receipt, stale/Stop/steering, explicit
evidence refresh, changed-context testing versus reuse, first-action admission
and fallback quota boundaries. Inspect one worthwhile material method and its
fresh different-image reuse plus an edge/text task and irrelevant-method case.
Keep receipts, pixels, routes, time and cost separate from visual judgment.

A later small cohort workflow needs its own source/publication contract; it is
not implied here. Freeze new features by 13:10 UTC so final qualification and
handoff fit 14:44 UTC. Downloaded fixture quantity is not a quality claim.
