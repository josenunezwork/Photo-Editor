# General image agent — problem solving, experiments and verified results

**Design baseline:** 2026-10-24, clean `main` at `3534c6bd1`.
**Status:** first programmable vertical slice implemented and locally qualified on 2026-10-25;
live-provider quality and the broader collection/reuse program remain open.

## Read first

Read `AGENTS.md`, `PLAN.md`, `docs/agents/spec-authoring.md`,
`docs/agents/automation-contracts.md`, and the current architecture before implementing.
This program is the response to the owner's request for an engine that can accomplish
broad image tasks as intelligently as the supplied catalogue-editing playbook. Logo
replacement is one acceptance case, not the product scope.

The owner selected both of these directions in this conversation:

1. Native editor tools plus optional image-generation and inpainting services, with
   sharing and cost shown.
2. A browser editor plus an optional sandboxed local worker for custom image-processing
   code.

Those selections authorize the architectural direction. This document does not change
the running application's grants, install a worker, enable a provider, or authorize
unattended spending. Before implementation, the decisions below must define the new
runtime boundaries explicitly. Historical plans do not supply those missing contracts.

## The product requirement

A person states an outcome, supplies relevant material, and can delegate the method.
The engine understands the task, investigates the images, chooses or invents a method,
tries it, inspects evidence, repairs failures, and produces an editable result with an
honest account of what is complete. Follow-up instructions continue the same assignment.

It must handle unfamiliar combinations of work without requiring a new English phrase
handler or a new product feature for each request. Generality comes from model reasoning,
composable native operations, bounded generated image-processing programs, and optional
image services. Supported data, runtime resources and permissions still bound execution;
the product must explain an actual limitation instead of promising literal universality.

Representative outcomes include retouching, restoration, selective corrections, precise
asset placement, image composition, catalogue preparation, layout variations, background
repair, and consistent edits across a collection. The first release must demonstrate
several distinct task families through the same engine.

## Reference evidence and its limits

The owner supplied `/Users/josenunez/Downloads/07_ai_photo_editor_playbook.md`, titled
“Logo-swap playbook: what we did, and how an AI photo editor app should do it.” It describes
a large catalogue workflow with detection, masks, grouping, deterministic repairs,
external candidates, review, promotion and rollback. Its delivery counts, model names,
prices and quality results are the document's historical claims, not independently
verified results of this repository.

Generalize the method, not the project-specific constants:

| Observed practice in the playbook | General engine requirement |
|---|---|
| Inventory and hash before processing | Exact source identity, byte-based reuse, explicit input lineage |
| Investigate small missed badges | Multiple hypotheses, negative-case census, uncertainty tracking |
| Separate mask and protected content | Explicit editable extent and locally checked preservation |
| Try white fill, texture continuation, targeted fixes and AI | Choose methods by expected quality, cost and available evidence |
| Write new repair scripts for new defect classes | Synthesize and test custom methods in a real sandbox |
| Reuse matching local areas | Cache computations by their actual dependencies; verify each recipient |
| Check the most different member of a group | Test representative and adversarial cases before broad rollout |
| Measure unchanged output and misplaced artwork | Independent no-op, geometry, source and preservation checks |
| Independent reviewers challenge candidate scores | Separate candidate generation from quality assessment |
| Keep originals, candidates, backups and logs | Detached work, reversible publication, resumable provenance |

The playbook's crops, thresholds, logo offsets, MD5 choice, review-sheet layout and
specific repair algorithms are examples. None becomes a universal default. Human review
grids and model image inputs have different requirements; retain the existing labeled
sequential preview protocol for provider observations unless a measured change justifies
an amendment. Never ask an image model to redraw supplied artwork when exact asset
placement can preserve it.

## What exists now

These are current source findings, not new runtime validation:

| Foundation or gap | Current source |
|---|---|
| Typed proposals, native execution, checkpoints and rejection evidence | `agentRunProtocol.ts`, `agentExecutionPolicy.ts`, `local/agentLocalToolExecution.ts`, `execution/agentExactResourceCommand.ts` |
| Fixed provider tools and real visual feedback already exist | `agentProviderTurn.ts`, `agentProviderDeclarationBudget.ts`; 17 fixed declarations, with a reviewed plan declaration when eligible |
| Autopilot already permits bounded model-chosen parameters | `agentProviderAutopilotSystemInstructionsV1`, `trust/agentAutopilotCallDomain.ts`, ADR 0087 |
| A persistent Ask experience and clause assessments already exist | `creative/partner/host/CreativePartnerWorkspaceHost.tsx`, `creativePartner/assignmentTypes.ts` |
| Public Ask still interprets a small photographic vocabulary | `creativePartner/intentCompiler.ts`; semantic subjects need targets, replacement/removal routes to guided work |
| Source replacement exists manually | `useDocumentIO.ts:replaceLayerContents`, ADR 0045; picker-driven Place/Replace remain manual-only |
| Model-selected spatial mutation remains excluded | ADRs 0087 and 0088; observation rectangles do not authorize treatment masks |
| Image-generation/editing transport is absent | `docs/AUTOMATION.md`, AI Treatment provider-planning section |
| Existing local companion is a development relay | ADR 0015; it cannot silently become the production compute service |
| Existing compute workers demonstrate narrow buffer boundaries | `wholeLayerFilterWorkerProtocol.ts`, `wholeLayerFilterWorkerHost.ts`; these are not sandboxes for arbitrary code |

Do not reimplement fixed tool declarations, posture-aware prompting or visual observations
as though they were missing. Do not extend the seven-treatment Creative Partner graph
into unrestricted execution authority. Reuse its useful task/evidence concepts beside a
new general task coordinator and preserve the existing execution kernel.

## One task, four cooperating parts

### 1. Task coordinator and shared working record

Keep one conversation beside the canvas. The working record contains:

- The user's original request, explicit constraints, reasonable assumptions, and required
  outcomes. Each outcome retains its own evidence and unresolved state.
- Approved source images and assets, immutable digests and role bindings; display names
  are labels, while identity comes from the actual resource.
- A dependency graph of work, candidate branches, experiments, observations and decisions.
- Shared allowances for time, compute, provider requests, candidate count, storage and
  spending. Delegation spends the same task allowances.
- Current source/revision, cancellation generation and publication receipts.

The model can propose or revise a plan from observations. The coordinator admits typed
work units and prevents cycles, duplicate work, stale inputs and runaway retries. The
task graph describes work; it never grants itself permission. Persisted state is inert
on recovery and cannot revive a live grant.

Ask only for missing information that materially changes the result: an absent source
asset, an ambiguous object, a required brand standard or an external allowance. Do not
ask the person to name tools, filters or every routine parameter. Input pauses retain
the request, source bindings, completed work and remaining requirements.

### 2. Agent roles and method selection

Use a coordinator with specialist roles when they improve the task:

- An investigator inspects source material and proposes targets or scene hypotheses.
- A method designer chooses native tools or writes a bounded experimental program.
- Candidate workers test independent approaches on detached copies.
- A critic receives the acceptance criteria, originals, candidates and measured changes;
  it evaluates quality independently of the candidate author's success claim.
- A production coordinator reuses proven work, schedules batches and gathers outcomes.

Roles are dynamically assigned, not a mandatory fixed team per image. Parallelize
independent reads and candidate generation; serialize publication into one document.
Every specialist returns artifacts, evidence and uncertainty. A narrative saying “done”
cannot mark an outcome complete.

Method choice weighs quality, preservation, latency and cost. Native deterministic work
is often the best first attempt, but a clearly unsuitable cheap method need not run just
to satisfy a ladder. Try alternatives on a small representative set, measure results,
and escalate when the evidence supports it. Do not launch every model or every method
for every image.

### 3. Execution: native tools, local experiments and optional image services

**Native operations.** The existing browser executor remains the only authority over
the live document and native history. Extend its typed resource-backed operations for
approved assets, target masks and candidate publication. Prefer native layers, masks,
effects and transforms when they express the change editably.

**Local programmable worker.** Generated code runs over a bounded snapshot of approved
assets in isolated scratch storage. It may inspect pixels, measure geometry, implement
an algorithm and produce candidate images, masks or measurements. It cannot directly
read the user's broader filesystem, reach the network, obtain provider keys, mutate the
open document, decide its own budget, or publish/export a result.

The production worker needs a real OS/container/VM isolation boundary and adversarial
tests. A Node Worker, Python subprocess, timeout, AST filter, or restricted import list
alone is not that boundary. Select and verify the packaging/isolation mechanism in the
worker milestone; do not quietly require an installed container runtime or weaken the
sandbox to avoid an installation decision. Browser-only use remains supported when the
optional worker is absent.

Use a pinned runtime with an approved image library set, CPU/memory/time/output limits,
process-tree cancellation, read-only staged inputs and bounded writable scratch. Runtime
package installation and arbitrary shell commands are outside generated-program work.
The worker can propose an artifact; it cannot mint the native capability to install it.

**Image services.** A separate broker sends exactly the disclosed image/crop/reference
payload to the selected recipient under a task allowance. Custom code cannot access
this broker or its credentials directly. Record estimated maximum cost before dispatch,
reserve allowance atomically across workers, and reconcile available billed usage.
Unknown pricing is not a zero estimate. Cancellation after dispatch does not imply a
refund or that remote work stopped. Never automatically retry an ambiguous billed call.

Generated pixels are untrusted candidates. Validate size, format, decode limits, identity
and mapping before local use. Reintegrate through the same native boundary as local
worker candidates. Service/model/pricing selection requires current official evidence
and representative quality tests; the playbook's historical names and rates are not
the implementation configuration.

### 4. Evidence and native publication

The browser independently verifies candidate admission, source freshness, declared
extent, resource limits and output mapping. For a local repair, composite only within
the accepted mask and compare the original pixel representation outside it. Keep exact
pre-encoding preservation separate from lossy-export tolerance; JPEG noise must not
excuse a mutation of protected source pixels.

Worker-supplied scores are advisory until independently recomputed or checked. Use
task-specific checks: no-op detection, asset identity, transform geometry, alpha,
dimensions, mask containment, contrast where relevant, and required metadata. Semantic
checks address plausibility, missing content, invented structures and visual quality.
They remain evidence with uncertainty; a critic's vote is not mathematical proof.

Publish only a selected, checked candidate through native history with exact resource
ownership, cancellation/currentness checks and a commit witness. Preserve the original,
support Undo/Redo, and quarantine uncertain commits. A successful edit call alone does
not establish that the user's complete task is satisfied.

## Reuse, scale and learning

Cache by actual source bytes, relevant context/crop, mask, asset, algorithm/model version,
parameters and output representation. Matching filenames or similar thumbnails never
prove equivalent inputs. Similarity clusters suggest candidate reuse and review groups;
they do not transfer authority or automatically establish semantic suitability.

Test both representative and most-different members before fan-out. Every recipient
still receives source-currentness, resource and preservation checks. Split a cluster
when evidence contradicts its shared-method assumption. Keep no-detection cases in the
census instead of silently dropping them.

Batch execution streams inputs with bounded memory and storage. It records each item as
pending, attempted, verified, needs-review, failed or published, and records why. Recovery
resumes only proven unfinished work after renewed admission, without silently repeating
paid generation or overwriting originals. Export and filesystem destinations remain a
separate explicit scope from preparing editable results.

Successful methods can become reusable skills: inputs, assumptions, method/program,
version, test evidence, limitations and acceptance criteria. Revalidate them on new data.
A saved skill carries no live capability, spending allowance or hidden user preference.

## One user journey

1. Describe the result and attach images, assets or references in the existing Ask entry.
2. See the engine's short understanding, supplied inputs and any material missing choice.
3. Delegate routine decisions at the chosen pace; see factual progress and Stop.
4. Inspect an editable result, before/after, completed requirements and uncertain parts.
5. Correct it in ordinary language, continue remaining work, or apply a proven method to
   an explicitly chosen collection.

The UI should not require choosing an internal coordinator, agent role or script. The
engine may show an experiment's reason when useful, but routine implementation details
stay out of the main flow. Preserve keyboard access, IME handling, focus continuity,
accessible status announcements and the unsent draft.

## Architecture decision schedule

Root assigns the following numbers to this program after reconciling existing program
schedules at the baseline. OAS-B's 0089 was explicitly declined and remains reserved;
0047–0055 and the other recorded gaps also remain unavailable. The numbers below are
reservations, not accepted ADRs. Check for sibling claims again before minting records.

| Symbol | Reserved ADR | Required decision |
|---|---|---|
| GIA-A | 0090 | Optional production compute worker, pairing, real sandbox and artifact protocol |
| GIA-B | 0091 | General task assets, semantic target resources and native candidate publication |
| GIA-C | 0092 | External image services, exact payload disclosure and shared spend accounting |
| GIA-D | 0093 | Task orchestration, bounded delegation, input pauses and recovery |
| GIA-E | 0094 | Collection scope, verified reuse and explicit output delivery |
| GIA-F | 0095 | Fixed native SAM inference and reviewed ordinary object selections |
| GIA-G | 0096 | Task-bound autonomous regions, masked native compositions and qualified SAM capabilities |

GIA-A must explicitly address the current no-general-backend/runtime rule and ADR 0015;
the proposed worker is an optional local compute service, not the hosted control plane
or a promotion of the development relay. GIA-B/GIA-D must name any amendments to ADRs
0087/0088's spatial and task envelopes. GIA-C extends the current planning/provider
boundary for pixel generation. File access and collection publication require GIA-E.
Keep the default editor's offline behavior and the existing hosted control-plane scope.
GIA-A/GIA-C must specify eligible build artifacts, local pairing, and how the existing
per-project upload opt-in rules apply; no transport is implicitly enabled in standalone.

## Implementation program and ownership

This is a proposed delivery sequence, not completed code. Use separate worktrees for
writers, one owner per shared contract, serial integration and a frozen combined gate.
Each milestone gets a bounded indexed spec with current evidence before work begins.

| Milestone | User-visible result and completion criterion | Owned boundaries |
|---|---|---|
| GIA0: task-quality baseline and decisions | A diverse fixture set and explicit task/authority contracts; no capability claim from source inspection | Root owns program/ADR schedules; verifier owns fixtures and measurement design |
| GIA1: complete programmable experiment loop | From one prompt and approved inputs, agents devise a method, run bounded code, inspect a candidate, revise when necessary and publish through native Undo; demonstrate at least three different task families through the same path | Worker owner owns isolation/protocol; native owner owns resource admission/publication; engine owner owns task runner; UI owner owns existing-entry integration |
| GIA2: semantic targets and hybrid editing | Object/region tasks combine native tools, generated local methods and optional external candidates, with explicit protections and exact payload/cost disclosure | Target/resource, provider-broker and native owners; shared schema changes integrate serially |
| GIA3: independent specialists and correction | Parallel experiments, separate critics, meaningful input pauses and contextual follow-ups work under one shared budget; remaining clauses continue honestly | Coordinator/quality owners; one owner for task state and journal |
| GIA4: collection production and reusable methods | Representative trials, verified caching, streaming fan-out, resumable item outcomes and explicit reversible delivery | Data/job owner; separate verifier for lineage, duplicate-charge and rollback faults |

GIA1 is a complete engine slice, not a logo recipe or an unattached worker demo. Candidate
tasks should exercise different reasoning: repair a simple damaged background while
protecting the subject; compose exact supplied artwork into an editable image; normalize
a small set of inconsistent source images to explicit visual constraints. Their fixtures
and expected checks must be chosen before tuning prompts. If the source graph cannot
support a case yet, report it and keep that outcome unclaimed.

Do not ship dormant eager infrastructure ahead of its consumer. Worker and provider
packages remain optional and on demand. Do not raise existing budgets merely to make an
unintegrated lane fit. Broader autonomous runs require a proportionate restore/undo net
before their mutation ceilings increase.

## Acceptance and measurement

Use ordinary-language prompts, paraphrases and held-out images across restoration,
selective correction, composition, branding, text/layout, product preparation and batch
consistency. Include absent assets, ambiguous targets, no-op tasks, difficult texture,
alpha, large inputs, scene differences within a similarity group, malicious image text,
and unsupported requests. Do not test generality only on the demonstration examples.

Record per task: completion by requirement, native invariants, independent visual
judgment, user interventions, latency, compute/provider cost, recovery success and any
unverified claim. Keep mechanical correctness, semantic quality and user acceptance
separate. Define release thresholds prospectively after measuring the baseline, before
evaluating a candidate; do not invent a success percentage in this architecture document.

Required adversarial evidence includes sandbox escape attempts, external-network denial,
host-file denial, resource exhaustion, malicious output, stale source/resource handles,
Stop at every asynchronous boundary, worker loss, reload, quota failure, missing outputs,
cross-task confusion, duplicate callbacks and ambiguous paid requests. The critic cannot
edit its grading inputs or promote its own success claim.

Implementation checks follow the repository contract: `npm run verify:quick` per coherent
change; focused native GPU and public-browser task cases; protocol/manifest/parity and
privacy checks; then `npm install` and `npm run gate` once on the combined frozen tree.
Run additional worker isolation and lifecycle tests on each supported platform. Mocked
providers establish orchestration behavior only. Live-provider quality and actual cost
require separately recorded evidence under an explicit allowance.

## Design record for this conversation

- Reviewed the supplied playbook and current source with independent engine, capability,
  UX and architecture readers.
- Confirmed that existing visual feedback, fixed declarations and Autopilot parameter
  selection are already implemented; they are foundations, not new deliverables.
- Recorded the owner's two architecture choices and the requirement for general method
  invention, evidence-driven iteration and independent review.
- No application code, runtime permission, provider call, worker installation or pixel
  mutation is included in this design record. Implementation and release remain open.

### Design verification

Independent read-only review found no actionable design defects and checked the stated
source boundaries and ADR reservations. `npm run docs:check` and `git diff --check`
passed. `npm run verify:quick` passed on Node 26.3.0: application/scripts typechecks and
cached lint passed; changed-file Vitest selected no tests for this documentation-only
change. No browser, sandbox, live-provider, task-quality or full landing-gate result is
claimed.

## Implementation status — 2026-10-25

GIA-A through GIA-D now have a first integrated programmable vertical slice: an agentic-only
browser client pairs with an optional local loopback worker; the worker runs an admitted Python
program in a fresh constrained OCI container; a closed planner/critic loop makes bounded
experiments, asks a clarification, or proposes an explicitly enabled image-service request; and
the browser independently measures candidates before one reversible native publication. The task
panel shows the selected assets, preview sharing, image-service recipient and allowance, activity,
candidate comparison, correction, Stop and Keep.

The slice is intentionally narrower than the full product requirement. It does not yet implement
collection execution, verified reuse, resumable item delivery, a reusable method library, or
general native-tool composition in the new loop. The evidence below qualifies the integrated
source, native browser flow and one local OCI runtime. It does not establish live-provider quality,
live billing, every-task generality or cross-platform isolation.


The subsequent investigation/feedback milestone is separately qualified at `ddaa1ce46`;
its [receipt](gia-feedback-investigation.md#qualified-feedback-milestone--2026-10-25) records
observation-only experiments, safe diagnostics, exact crops, independent critique and
explicit human review. Live-provider quality remains unproven.

## Local qualification

Qualified implementation: `aacd7302f5341c6f0be1c3f602dcc1d90afaad39`, using Node **24.19.0**.
The integration checkout was clean and frozen throughout the final gate. Documentation closeout
changes do not change the qualified executable source. No push or deployment was performed.

| Evidence | Result |
| --- | --- |
| `E2E_PORT_BASE=38300 npm run gate` | `GATE_RESULT=GREEN`, 23m41s |
| Verify: types, lint, documentation, policy checks and production build | PASS, 1m39s |
| Complete unit/process corpus | 1,611 files; 20,610 passed, 32 existing skips; 5m31s |
| Default editor browser suite | 212 passed; 4m53s |
| Agent Run browser suite | 282 passed; 9m45s |
| UI census | All five desktop/tablet/touch/phone/short-window viewports passed; 1m51s |
| Bundle, shape, WASM and install-precache gates | PASS with unchanged budgets; 1s |
| Built-agentic General Image Task browser spec | 2 passed; 39.7s |
| Actual local OCI worker qualifier | PASS: three pixel methods, confinement inspection, EROFS control, Stop/removal and next-job recovery |
| Agentic client privacy inspection | PASS against the built `dist-agentic` artifact |

The final standalone bundle measured 270.72 kB gzip for entry, 632.32 kB boot, 1436.19 kB
install-precache, 717.47 kB on-demand Agent Run and 487.19 kB other on-demand code. Shape and
approved WASM/hash guards remained intact. The full gate log is retained locally at
`/private/tmp/gia-gate-qualified.log`.

The built browser command was:

```sh
npm run test:e2e:agent-run:agentic -- tests/e2e/general-image.agent-run.agentic.browser.spec.ts
```

It uses mocked worker/provider replies with the real production UI, GPU capture and native
history. It proves planner/critic repair sequencing, explicit Keep, transparent output within one
byte of native readback, exact Undo/Redo restoration, rejection of a valid late result after Stop,
keyboard traversal and visible file-control focus, and selected-candidate/status semantics. It is
not a live-model quality result or a native screen-reader audit.

The actual worker command was:

```sh
npm run automation:image-worker:qualify -- /Users/josenunez/.colima/gimpshop-image-agent/docker.sock
```

Three deterministic programs exercised recoloring, transparent removal and reference placement
through the same container path. The qualifier inspects effective container restrictions, compares
writable-root and read-only-root behavior as the same non-root user, verifies the tmpfs, starts and
stops a running infinite program, confirms removal and then executes another healthy job. Network
evidence is effective no-network configuration plus interface/route inspection, not an external
connectivity experiment. The trusted host/daemon assumption remains. The isolated Colima profile
has no host mounts; its image is retained and its VM was stopped after qualification.

The worker log is `/private/tmp/gia-oci-final.log`; built-browser and privacy logs are
`/private/tmp/gia-browser-a11y.log` and `/private/tmp/gia-privacy-final.log`. No paid provider call,
live image-service edit or billing verification was performed. Collection execution, reusable
methods and general native-tool composition remain separate program work.

### Baseline tooltip repair

The first full gate stopped at the existing successful-PNG-delivery tooltip browser assertion.
The same focused command was run on the implementation and a clean throwaway `a520cebde` baseline,
using the same Node version, port band and default browser configuration:

```sh
E2E_PORT_BASE=38300 npm run test:e2e -- tests/e2e/workflow-closeout.editor-canary.spec.ts --grep 'successful PNG delivery'
```

The implementation failed (27.3s test duration). Baseline run one passed (16.3s test / 18.7s suite),
and baseline run two reproduced the failure (25.6s test duration). Failed-run output did not record
a suite wall total. The fixed focused run passed (19.4s test / 21.4s suite), and the final full
editor suite also passed the case. Thus baseline reproduction is **yes**; this was a latent
reopen race, not a reason to skip the assertion.

The trace showed a hover arriving 65ms into the tooltip's 100ms exit animation. Its mounted Radix
content retained a listener that closed the same tooltip when it reopened. Removing only the exit
animation unmounts that listener promptly while retaining entrance animation, button identity and
keyboard focus transfer. No test delay, retry or assertion was weakened.
