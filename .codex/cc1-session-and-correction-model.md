# CC1 — Session and Correction Model

Program: [Creative Continuity](north-star-creative-continuity.md). Its wave schedule, shared ownership and central release gate govern this spec.

Status: implementation draft; no authority granted by this document. Baseline inspected: `f69f12b6`, `/private/tmp/creative-session-plans`. Proposed paths below are NEW unless stated otherwise.

## READ FIRST and merge order

Read `AGENTS.md`, `PLAN.md`, `docs/agents/spec-authoring.md`, `docs/agents/automation-contracts.md`, CC0 and its symbolic **CC-A** contract decision, then CC2/CC4/CC5/CC9 interfaces. Falsify this document against the implementation checkout before editing. Record discrepancies here as dated `> **DEVIATION (implementation, YYYY-MM-DD): …**` blocks with source evidence and the replacement design.

CC0 freezes CC-A before CC1 publishes its shared schema. CC1 schema packet merges first. Reducer and compiler packets then run in separate worktrees against that schema; CC2 region proof and CC4 rendering work may proceed independently through the frozen ports. CC9 integrates only verified packets. Root owns integration, plan indexes, global documentation, and final acceptance. No two writers share a checkout.

## Why and outcome

An Assignment already owns brief, constraints, success checks and run correlation, but its brief/scope freeze after a segment and its record grants no execution authority (`src/lib/automation/agent/delegation/agentAssignmentRecord.ts:92-108`). A conversation is a presentation projection (`run/agentConversation.ts:1-5`); continuation carries no arguments or handles (`run/agentRunContinuation.ts:35-47`). These shapes cannot bind “less here” to a particular proposed effect.

Current region treatment is explicitly duplicate → reviewed mask → adjustment, costing **three** history commands (`local/agentSelectionScopedAdjustmentPlan.ts:47-82`). Repeatedly invoking that composition would stack edits; it does not establish coherent single-action undo. Preview derivation already builds an inert prospective document (`review/agentPlanPreviewDocument.ts:9-29`). Reuse that separation.

Deliver ephemeral creative state attached to an existing Assignment ID for one document, one accepted region and its complement. The integrated first slice is: show a supported tone candidate; request “less here, keep outside”; revise the candidate's owned node without stacking; explicitly Keep; undo that accepted change coherently. CC1 delivers typed state and closed correction intents. Rendering, region proof, and checked mutation belong to sibling owners. If the graph cannot safely express this, report the precise unmet contract instead of adding a second task system or relaxing a gate.

## Constraints and CC-A boundary

1. Session state is in memory only: `durability: 'ephemeral'`, `executionAuthority: 'none'`. Attach to Assignment identity without editing its durable schema. CC6 owns persistence later. Reload creates a fresh runtime session; no restored candidate, binding or grant is executable.
2. CC-A must decide the exact new correction scope, accepted-region/complement semantics, owned-node update rule, explicit Keep, history grouping and resource rollback contract. Use this symbolic decision; never invent an ADR number. Shared type publication does not authorize execution.
3. The first correction is Color Temperature only, with tint fixed at zero under CC-A. Exposure belongs to later explicitly accepted catalog extensions; changing the first demonstration requires a coordinated program deviation before schema freeze. Cold-entry eligibility is one opaque, unlocked, normal-blend raster. CC1 parses “less”/“more” into the closed correction-intent vocabulary; **CC4 alone** owns numeric mapping, baseline math, parameter replacement and candidate Document derivation. CC2 owns admission/proof, never an alternate numeric mapper or builder. A correction targets the existing candidate-owned node. After the initial candidate composition, two successive corrections must update that same owned upper effect, without inserting additional duplicates, masks or adjustment nodes. CC2 is validating a candidate representation consisting of an opaque full base with globally proposed treatment plus a masked corrected duplicate; CC4 owns its derivation. This representation is a hypothesis until its feather/composite proof passes, not permission to add compositor behavior.
4. Freeze `referenceCandidateId` to the original whole-photo audition for the first-cut correction chain. Corrections and Keep advance the current parent candidate; neither changes that reference to the masked pair. The outside region preserves the frozen whole-photo treatment, including across successive corrections. CC2 defines complement/feather support; CC4/CC9 prove preservation against the reference and parent as applicable. CC1 cannot declare pixel equality from metadata. A new reference requires an explicit new reviewed chain, outside this cut.
5. Existing user nodes are never adopted by name or ordinal. Ownership comes from CC4’s locally produced node mapping, recorded by CC1 and promoted only through CC9’s witnessed publication; missing, replaced or manually edited nodes invalidate that mapping. No silent rebinding after source change.
6. No provider transport, React, store writes, clocks, random IDs, canvas resources, storage, history manipulation or effect registry expansion in the reducer. Inject IDs/sequences at trusted boundaries. Use existing shared guards; no local record-guard clones.
7. CC-A approval remains distinct from provider/image-sharing authority. Model text and candidate records are inert. CC5 uses reviewed transport permissions; CC9 alone calls acceptance.

## Ownership and new modules

CC1 owns only:

- `src/lib/automation/agent/creative/creativeSessionTypes.ts`: **all canonical shared CC interfaces, unions, event envelopes, port request/result types and opaque correlation token types**. Siblings request additions here; no duplicate competing schemas.
- `creativeSessionValidation.ts`: envelope bounds, exact-key validators and state-independent invariants. CC2 alone owns validation of region geometry/resources/proofs.
- `creativeSessionReducer.ts`: deterministic transitions, generation/sequence matching, invalidation and ownership bookkeeping.
- `creativeInitialIntentCompiler.ts` and co-located tests: parse an enumerated initial warmth request into the CC-A-approved `cc-warm-evening-v1` intent; no mask or existing owned effect is required. Pin admitted phrases including the summer-evening demonstration; unsupported phrases retain text and offer the existing route rather than pretending they were understood.
- `creativeCorrectionCompiler.ts`: runtime-neutral parsing of the closed correction phrase/intent vocabulary plus semantic-ownership validation, yielding a closed correction intent only. No numeric strength mapping, baseline math, parameter replacement, derived Document or execution.
- Co-located `.test.ts` files for these modules.

Files belong under the NEW directory above. Existing Assignment, protocol, workspace, Canvas, execution, history, copy, manifest and build configuration files are read-only to CC1. Root/CC9 own integration edits; any new editor command requires the parity decision and manifest workflow, never an incidental CC1 change. Keep production consumers on demand; unused substrate must not add boot bytes.

## Frozen contract and suggested design

Suggested design; deviate with evidence in this spec. Export these canonical families before downstream implementation:

- `CreativeSessionIdentity`: session ID, Assignment ID, document ID, monotonic runtime generation. `CreativeSourceStamp`: document revision, host generation and local snapshot token. Snapshot token correlates a host-owned exact object; it is not proof or authority.
- `CreativeIntentRevision`: monotonic intent revision, predecessor, user instruction and closed preservation constraints. Hard constraints have structured types; subjective prose remains unverified preference.
- `CreativeRegionBindingRef`: CC2-issued binding ID/version, source stamp, region/complement role and proof correlation. No raw selection bytes, arbitrary provider coordinates or executable resource handle.
- `CreativeCandidateIdentity`: candidate ID, advancing parent candidate ID, frozen `referenceCandidateId`, request sequence, intent revision and source stamp. A late result must match **every** applicable field.
- `CreativeSemanticEditOwnership`: semantic edit ID, tone op, region-binding version, candidate-owned node identity and last witnessed node fingerprint. Numeric treatment state belongs to CC4’s derivation data; CC1 neither computes nor substitutes its values. Candidate ownership and committed ownership are distinct statuses; only CC9's witnessed result promotes the latter.
- `CreativeCorrectionPatch`: parent identity, frozen reference identity, semantic edit ID, region role and the CC-A-frozen closed direction/degree vocabulary (for example `less`/`more` with explicitly enumerated qualifiers). Compiler output is intent plus validated ownership/dependency references only; CC4 resolves its numeric meaning. It has no parameter replacements, numeric edit values, `execute` callback, token or inferred grant.
- `CreativeSessionEvent` and `CreativeSessionState`: draft, computing, preview-ready, accepting, kept, stale, stopped or recovery-required; source/intent invalidation and correlated publication results are explicit events.

Ports: **CC2 → CC1** provides validated region-binding references plus invalidation events; CC1 treats proof tokens as opaque. **CC1 → CC4** supplies candidate identity, frozen reference identity, closed correction intent and validated ownership/dependency references; CC4 alone returns numeric mapping, derived candidate/render evidence and locally produced node mapping with the same identity. CC2 provides admission/proof only; neither CC1 nor CC2 duplicates this mapping/derivation. **CC5 → CC1** supplies untrusted proposal/correction data with request correlation; CC1 validates the envelope and refuses unsupported edits. **CC1 ↔ CC9** exchanges state events, an inert selected-candidate descriptor and witnessed acceptance outcome. CC9 retains exact source objects, displayed-frame leases, lock/liveness proofs and checkpoint objects outside the reducer. CC6 may later define durable projections, never by serializing this live state wholesale.

Manual edits/source replacement increment host generation and invalidate candidate acceptance. Retain the user's intent as draft; fresh observation and binding review are required. No automatic merge/rebase in this cut. Stop invalidates pending sequences and withdraws acceptance eligibility. If publication already occurred, record it honestly; Stop does not relabel it cancelled. An uncertain acceptance enters recovery-required and cannot retry. A witnessed Keep advances the committed source stamp and current parent through CC9, preserving semantic identity only after its owned-node mapping is verified. It leaves `referenceCandidateId` frozen. After the first Keep, CC9 may admit the known, witnessed owned two-layer shape rather than requiring cold-entry one-layer eligibility again. Any extra/replaced layer, changed owned node or unproven resource invalidates that continuation; never accept an arbitrary two-layer document by shape alone.

## Parallel implementation packets

**CC1-A, schema freeze (serial):** publish types, enumerated bounds, refusal vocabulary, example fixtures and compile-only port contracts agreed with CC2/CC4/CC5/CC9. Include an initial request with no region or owned effect, its single-temperature candidate handoff, reference selection and unsupported-initial-phrase fallback. Freeze before writers split. No downstream owner edits shared types independently.

**CC1-B, reducer/validation:** sole owner of validation/reducer/tests. Prove transition/correlation/Stop/manual-edit invariants with deterministic traces. May run in parallel with CC1-C after CC1-A.

**CC1-C, initial/correction compiler:** sole owner of both compiler modules/tests. Initial intent goes to CC4’s mask-free initial builder, then CC9 displays/witnesses it. CC1 records explicit selection of that audition as the frozen reference before regional correction. A composite default-planner result is not automatically eligible. Use frozen contracts; parse supported correction phrases or structured intents and validate semantic target/op/provenance ownership. Return a closed intent referencing the same owned upper node, advancing parent and frozen reference; refuse mismatches or ambiguous unsupported language. No numeric mapping, baseline math, parameter replacement, geometry or Document derivation. CC4 is the sole owner of those numeric/candidate responsibilities. Report required CC4 adapters.

Integrate B and C, then run independent review and lane checks. Schema changes discovered mid-flight go back through CC1-A; notify all dependent owners before resuming.

## Acceptance and evidence

Required lane commands after implementation: `npx vitest run src/lib/automation/agent/creative/creativeSessionValidation.test.ts src/lib/automation/agent/creative/creativeSessionReducer.test.ts src/lib/automation/agent/creative/creativeInitialIntentCompiler.test.ts src/lib/automation/agent/creative/creativeCorrectionCompiler.test.ts --no-file-parallelism`, `npm run typecheck`, `npm run lint` (zero warnings/errors), `git diff --check`.

Meaningful cases: out-of-order response; same revision with new host generation; replaced parent candidate; revised intent; missing/replaced owned node; manual edit before preview or before Keep; Stop during computation and while acceptance is queued; success arriving after Stop; uncertain publication; unsupported correction qualifier/direction and unexpected numeric payload; region-binding version change; two corrections and a Keep preserve the frozen reference while parent advances; node ownership IDs remain stable; CC9-issued known-pair continuation differs from arbitrary two-layer input; rejected inputs leave state untouched. No test may pretend correlation tokens prove rendering or authority.

CC9's integrated real-browser gate must exercise photo → whole-photo audition without region setup → accepted region → correction submission selecting the displayed frozen reference → less here preserving outside → explicit Keep → second correction on the known owned pair → explicit Keep → Undo/Redo; verify outside support via CC2/CC4's defined pixel evidence, exact history cost promised by CC-A, no duplicate effect growth, frozen original reference across both corrections/Keeps, and no changes before each Keep. CC1 does not claim that browser result from reducer tests.

Root runs the central CC8/CC9 release-candidate gate once on quiet integrated source: `npm run verify:full`, plus only affected artifact checks scheduled by CC8. Full serial coverage satisfies the ordinary unit gate. Follow `docs/agents/e2e-discipline.md`; reproduce failures against baseline before attribution.

## Closing report and deviations

Report schema version/ports frozen; actual bounds; files/commits; source assumptions falsified; commands, counts and failures; correction-node count before/after; unresolved CC-A decisions; downstream adapters outstanding; and evidence separating pure-model completion from integrated pixel/history acceptance. Root updates indexes and PLAN. Do not mark the user workflow complete while CC2/CC4/CC9 proof remains pending.

DEVIATIONS: none yet; implementation agents append dated findings here.
