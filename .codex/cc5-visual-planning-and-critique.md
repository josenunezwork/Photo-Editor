# CC5 — Visual planning and comparative critique

Program: [Creative Continuity](north-star-creative-continuity.md). Its wave schedule, shared ownership and central release gate govern this spec.

Status: Typed visual planning and separately reviewed comparative critique are implemented and mounted in the agentic artifact. Two actual artifact browser scenarios pass with intercepted provider responses. Human preference and live-model quality remain unmeasured; the frozen full-wave gate passed at `e1469779`. Final artifact evidence and delivery limits are recorded in the program closeout.

> **DEVIATION (implementation, 2026-09-06):** Implementation is now authorized across all waves; source work starts at `811cc8c4` in isolated `codex/cc-planner`. Candidate/provider runtime still waits for CC1/CC4's accepted schema and CC9 image admission. Independent offline evidence accounting proceeds first. The 12-case JSON is an explicitly unfilled controlled-replay manifest, not fabricated visual outputs or approved image uploads. Its report always distinguishes recorded rubric scores from verified live quality. No live provider calls have run; existing transport baseline: 112 tests passed in 3 files (2.42 s).

## Implementation handoff — 2026-09-06

CC5's owned source packets are implemented against CC1 schema/parser commits `787c869f`, `fee68434`, `fd0dc198`, `f5ef372b`, `486c9191`, `c1e9d7f3` and accepted ADR 0077 plus comparative-review addendum. No existing transport/policy/workspace or executor files were edited. The new modules remain unmounted; this is source/API readiness, not delivered visual-planning or demonstrated model quality.

- Fixed prompt exports: `CREATIVE_PLANNER_INSTRUCTIONS_V1`, `CREATIVE_PLANNER_CRITIQUE_INSTRUCTIONS_V1` from `creativePlanner/creativePlannerPrompt.ts`. The first returns only candidate grammar; inability is absence of a candidate reply tool, not an undeclared refusal field. Review is a separate explicit turn.
- `createCreativePlannerHostV1` owns the request generation, controller, provider admission, and identity-safe cleanup. It directly calls the provider adapter using its host-local signal and currentness witness. Ports are CC1's `CreativePlanningPortV1 & CreativeCritiquePortV1`; the CC9 facade unwraps canonical successful replies and throws closed transport failures. Currentness must witness the live source, request, candidate/reference/region, and exact image admission. The host retires superseded work and returns canonical inert results; it has no renderer/executor callbacks.
- Adapter snapshots through CC1's strict request parsers, rejects mutation of the input envelope after dispatch, and checks the live predicate before and after its one request. Cancellation settles even if the provider ignores the signal; it adds no retry. Initial requests require capacity/catalog for two structurally different template choices and exactly one current image. Correction requires the selected candidate plus at most its explicitly admitted reference. Comparative review accepts exactly one reference and one candidate image; nothing captures additional images.
- `admitCreativePlannerCandidatesV1` uses CC1's parser/ranges. Two same-template strengths are insufficient for the initial two-strategy promise. Different template IDs prove only structural alternatives, never rendered distinctness. CC4/CC9 own numerical mapping, actual rendering, preservation and selection.
- `evaluateCreativePlannerCritiqueV1(request, reply, before, after, diff, isCurrent)` is asynchronous and loads the existing numerical evaluator with a literal dynamic import. The live predicate must cover the supplied measurement captures as well as candidate admission. It projects measurements and advisory judgments separately, marks absent evidence unverifiable, and retires both channels when stale. It returns no action or acceptance handle.

Owned commits: preparation `319eeb82`; prompts `9f88871a`, `10fca0ab`; adapter/admission `4206c195`; host ownership consolidation; critique `0181b403`, followed by the lazy-evaluator handoff amendment. Imported dependencies must not be replayed twice during root integration.

Packet evidence: 28 targeted tests across 5 files; targeted ESLint and typecheck clean before the final async evaluator amendment, repeated for that amendment. The network-free CLI reports `replay-only`, 0 recorded/successful cases out of 12, and `liveQualityVerified: false`. No pixels or credentials were read or sent for benchmark evaluation. No full suite or browser/server run was launched.

Root integration requirements: index `scripts/cc5-creative-planner-eval.ts` in `scripts/README.md`; register the literal dynamic consumer `creativePlannerCritique.ts` and its test in the existing `agentEditCritic.test.ts` closed reference allowlist, with a dynamic-only import assertion. The targeted existing critic file currently reports exactly one allowlist failure (18 other tests pass), as expected before that root-owned reviewable extension. No pin was weakened in this lane. CC9 mounts the actual renderer/provider facade and CC8/CC9 own the real-click journey; no fabricated browser fixture is presented as product reachability. Real model output, reviewed fixture image scope and human preference evidence remain unmeasured.

## READ FIRST and entry gate

Read `AGENTS.md`, `PLAN.md`, `docs/agents/spec-authoring.md`, `docs/agents/automation-contracts.md`, and `docs/agents/e2e-discipline.md`. Then read the merged CC0 decision record and CC1/CC4/CC9 specs. Treat every source claim here as a hypothesis; record dated DEVIATION blocks here when falsified.

Merge order: CC0's symbolic **CC-B** decision → CC1 shared contracts and CC4 closed candidate/instrument catalog → CC9 provider-policy/integration seam → CC5 implementation and verification. Rebase each worktree onto the accepted predecessor. CC-B must explicitly settle model-authored bounded candidate values, proposal/admission versus execution, and the existing consent/egress mapping. Do not choose an ADR number or implement around an unresolved decision. CC1 owns shared types; no competing CC5 session/request/candidate DTOs. CC9 owns existing workspace, provider turn policy, transport integration, tool declarations, and source pins.

## Evidence and goal

The reachable Studio controller creates exactly three system presets (`src/automationRuntime/creativeStudioArtifactController.ts:389–405`) and passes `critiques: []` (`:466`). `CreativeStudioRoot.tsx:471–472` offers review/approval rather than correction. `designCouncilBoard.ts:382` contains a provider council, but mounting it alone would not demonstrate taste. Agent edit critics explicitly measure pixel statistics rather than photographic merit (`src/lib/automation/agent/agentEditCritic.ts:45–50`). Current provider instructions restrict inferred parameters and text placement (`agentProviderTurn.ts:117–131`). CC9 must reconcile those instructions with CC-B; CC5 cannot bypass them.

Goal: on one photo, offer **two meaningfully different interpretations of the actual request**, render both through existing checked preview infrastructure, and successfully revise the selected interpretation from one visual correction while preserving pinned intent. Report actual success rates and capability gaps; never substitute preset output while labeling it model-authored. General design assets, typography/layout composition, campaign adaptation, exports, and persistent taste learning are deferred.

## Required behavior and authority

1. CC5 proposes inert bounded candidates through CC1 types and CC4 catalog only. No command strings, scripts, arbitrary JSON operation arrays, generic callbacks, coordinates granting selection, or direct editor-store writes. A schema-constrained proposal is not approval. Existing checked executor, review, rollback, revision witnesses, and undo remain authoritative.
2. Local mode remains available and honestly labeled. No provider call is triggered by opening the session, rendering local variants, entering correction text, or opting into Cloud backup. Existing provider selection/key handling is reused; no credential persistence, new provider, or direct vendor fetch is introduced here.
3. Before dispatch, consume CC9's admitted request with exact provider, consent scope, image manifest, byte/dimension limits, and budget. The **initial visual input is only the admitted current-document preview** plus request text, permitted document facts, and catalog definitions. Metadata-only consent means no visual-planning call claiming to see the photo. No Library/reference attachments, hidden layers, source files, external URLs, masks, or full-resolution originals are added.
4. Existing image roles are `current`, `before`, `after`, `diff`, `crop` (`agentRunProtocol.ts:136`); serialization caps parts at four (`agentProviderTurn.ts:660–690`). A role or capacity is not permission. For comparative critique, CC-B/CC9 must admit exactly the source-before and candidate-after captures for one named isolated preview at a time, with provenance, dimensions, and candidate digest. No multi-candidate collage or invented role. If existing consent cannot cover these captures, omit comparative image dispatch and report the capability gap until the approved mapping exists. A correction uses only the admitted selected-preview image and, if expressly covered, its source-before image. No automatic crops, diff images, extra views, or reference images.
5. Bind each response to session generation, request/correction digest, source revision, candidate revision, pinned-property digest, catalog version, and admission identity using CC1 fields. Check before dispatch and before accepting/rendering. On cancellation, replacement, consent revocation, changed pins, or stale source, discard the response; never restore a cancelled candidate or resume a run automatically.
6. Unknown instruments, out-of-bounds values, unsupported local regions, missing required evidence, malformed replies, timeout, or refusal produce typed failures. Preserve the last valid local preview and the correction text. Explicitly offer the existing local path/manual edit; no silent provider switch, larger budget, parameter repair, or preset substitution. CC9 owns retry policy; CC5 adds no hidden retries.

## Suggested design — deviate with evidence

The `creativePlanner` host consumes an injected CC9 provider port and CC1 session events. It requests two interpretations with different visual strategies, not different adjectives; parses them against CC4; asks the existing preview owner to render; and returns candidate handles to the shared session. Example: “Make the room feel intimate without losing the food” can prioritize peripheral tonal restraint or warmer light with restrained saturation. Unsupported region-specific work is refused or reduced only after a clear user choice, never approximated with a whole-image effect.

The correction “Keep that atmosphere, but the plate is too orange” must preserve the chosen direction and protected properties. Success requires a supported bounded revision that reduces the reported problem without changing pinned properties; otherwise explain the missing instrument. Do not overpromise this example before CC4 capability admission.

Comparative critique returns two separate categories: **measured defects**, naming metric/capture/evidence and thresholds; and **goal judgments**, naming request clause, observed visual tradeoff, uncertainty, and a suggested supported revision. An LLM statement is never a measured fact; “warmth may obscure the food's natural color” is a judgment. No universal beauty score or automatic keep/undo. Store no image bytes or raw provider text in durable receipts unless CC1 explicitly permits it.

## Independent file ownership and waves

Each worker uses its own worktree; it is not alone and must preserve sibling changes. Paths below are NEW and exclusive. New shared contracts remain CC1-owned even if implementation discovers missing fields.

**A — provider adapter, after dependency contracts freeze:**
- `src/lib/automation/agent/creativePlanner/creativePlannerProviderAdapter.ts`
- `src/lib/automation/agent/creativePlanner/creativePlannerProviderAdapter.test.ts`
- `src/lib/automation/agent/creativePlanner/creativePlannerPrompt.ts`
- `src/lib/automation/agent/creativePlanner/creativePlannerPrompt.test.ts`

Consumes the injected CC9 port; constructs only the approved request grammar. Proves exact image projection and zero dispatch before admission.

**B — candidate consumption/host ownership, parallel with A:**
- `src/ui/automation/agentRun/creative/planner/creativePlannerHost.ts`
- `src/ui/automation/agentRun/creative/planner/creativePlannerHost.test.ts`
- `src/lib/automation/agent/creativePlanner/creativePlannerCandidateAdmission.ts`
- `src/lib/automation/agent/creativePlanner/creativePlannerCandidateAdmission.test.ts`

Consumes CC1/CC4 rather than owning their schemas. Covers correlation, stale responses, pin preservation, refusal, and preview handoff. No existing runtime/workspace edit; supply CC9 an integration patch description with exported signatures.

**C — critique and evaluation, parallel after contract freeze; integrates after A/B:**
- `src/lib/automation/agent/creativePlanner/creativePlannerCritique.ts`
- `src/lib/automation/agent/creativePlanner/creativePlannerCritique.test.ts`
- `src/lib/automation/agent/creativePlanner/creativePlannerBenchmark.ts`
- `src/lib/automation/agent/creativePlanner/creativePlannerBenchmark.test.ts`
- `tests/fixtures/creative-planner/cc5-cases.json`
- `tests/e2e/cc5-visual-correction.agent-run.browser.spec.ts`
- `scripts/cc5-creative-planner-eval.ts`

Use declared existing licensed fixtures or newly approved synthetic fixtures. Orchestrator owns script/docs indexes, changelog, PLAN, spec registration, and any new package-script alias; existing scripts stay unchanged. CC9 serially lands all existing-file integration and transport-policy tests, then CC5 browser verification runs. No dormant eager imports or budget increases.

## Verification and release acceptance

Run baseline before edits and keep command/commit/time/log evidence. Investigate baseline failures per `verify-baseline.md`; never weaken a guard. Focused commands after implementation:

```sh
npx vitest run src/lib/automation/agent/creativePlanner src/ui/automation/agentRun/creative/planner/creativePlannerHost.test.ts --no-file-parallelism
npx vitest run src/lib/automation/provider/agentBrowserProviderTurn.test.ts src/lib/automation/provider/hostedAgentTransport.test.ts src/lib/automation/agent/agentProviderTurn.test.ts --no-file-parallelism
npm run test:e2e:agent-run -- tests/e2e/cc5-visual-correction.agent-run.browser.spec.ts --project=chromium-agent-run
npx vite-node scripts/cc5-creative-planner-eval.ts -- --replay tests/fixtures/creative-planner/cc5-cases.json
```

CC9 alone runs `npm run verify:full` as the central integrated gate. It includes typecheck, lint, build, automation/artifact/docs checks, coverage, both Playwright suites, privacy and bundle checks. Run serialized on a quiet checkout. The evaluator's proposed `--replay` interface must be implemented as network-free with no key access; fabricated fixture responses test plumbing only.

Exercise CC9's existing browser and companion/hosted transport seams with controlled responders: exact admitted image parts, credential absence, denied/revoked consent, cancellation, timeout, source change, malformed/out-of-range candidate, unsupported instrument, and correction pin drift. Real-click browser proof must demonstrate two renders, selection, correction, comparison, acceptance and undo, with stale replies unable to change the canvas.

Creative-quality gate uses **real model outputs** on 12 declared single-photo cases, two interpretations each and one correction each; blinded pairwise human review compares current local presets. Predeclare goal-fidelity, meaningful distinctness, correction success, pinned-property preservation, and technical-defect rubrics. Require at least 10/12 cases with two meaningfully distinct interpretations and successful correction, all machine-checkable pins preserved, zero unauthorized egress, and no severe introduced technical defects. Report every failure, reviewer disagreement, provider/model/version, request count, latency and cost. Thresholds are a product release gate, not proof of general taste.

Live provider runs incur cost and send the exact approved fixtures; the current planning request does not authorize them. Record live evidence as pending until separately authorized. Deterministic transport/evaluator tests may finish without claiming creative readiness. Close with commands, actual counts, accepted deviations, owned files, transport coverage, reachability evidence, and remaining quality/authorization gaps.


> **DECISION (execution, 2026-09-06):** Accepted ADR 0077 separates scalar-only candidate generation from an explicit single-turn Review Result grammar with up to four bounded advisory clause judgments. The existing transport and exact before/after consent remain mandatory. Implement both request kinds through CC1 canonical contracts and CC9 admission; local numerical evidence is never supplied by an LLM assertion.
