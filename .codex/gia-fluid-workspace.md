# GIA — Fluid Image Workspace

## READ FIRST

Read AGENTS.md, CLAUDE.md, PLAN.md, docs/agents/spec-authoring.md,
docs/agents/automation-contracts.md, docs/agents/bundle-audit.md and
 docs/agents/e2e-discipline.md. Prior qualified boundaries live in
 gia-adaptive-guidance.md and gia-repair-continuity.md.

## Baseline and continuing authorization

The owner requests an ongoing Fable-plan/Codex-implementation loop until stopped,
prioritizing a tasteful, dynamic, less form-like UI. Main is tracked-clean at
73fbac4dd335bc2ea8a6f038cdfdf961430740b9 with untracked .artifacts preserved.
Root alone writes the attached general-image-agent checkout, now on
codex/image-fluid-workspace. Each implementation lane has its own clean worktree
and physical node_modules. Preserve existing branches. Use Node 24.19.0.

The current-chat heartbeat is refine-image-agent-autonomy-and-ux. It resumes current
work hourly without concurrent rounds. The older paused automation in another chat
remains untouched. Stop means stop new work, preserve a safe handoff and pause this
heartbeat. No push/deployment, live app-provider canary or credential repair is included.

Agentic Agent baseline is 784,987 / 785,000 bytes; standalone Agent 735,000 and
non-Agent 510,000/511,000 limits remain fixed. No cap, routing, dependency, feature
removal or authority workaround is admitted. Fable estimates are not measurements.

Fable 5.1 planned read-only through the absolute Claude CLI, Read/Glob/Grep only,
plan permissions, hooks disabled, empty strict MCP and no persistence/Chrome.
The successful 78-turn receipt took 473,417 ms. Its prompt, plan and receipt are in
primary .artifacts/retained/general-image-fluid-20261026/fable/. An initial shell-selected
CLI rejected --effort before making a request; the verified absolute executable succeeded.

## Evidence and accepted design

The existing setup renders three numbered sections; its source is only a 40px asset
thumbnail after explicit capture. TaskPanel renders a comparison only when a candidate
exists. Progress follows comparison and candidate cards, while phone hides the header
phase. Terminal Progress still says it is waiting and shows a clock. Independent UX and
source reviews confirm these seams. Six fresh before captures and geometry receipts
cover initial and paired/captured intake at 390×844, 720×400 and 1280×800 in baseline-ui/.
They use the prior built artifact with its index hash and current clean source recorded,
not a new build-parity claim. No model/image endpoint was called.

1. Photo-led intake: explicit capture in a clear empty stage, a real source preview after
   capture, compact attachments, then the same labeled goal textarea and pace. Remove
   numbered steps and excess box framing. Pairing remains explicit. Put actual worker/
   recipient information adjacent to readable 12px primary consent copy. Preserve all
   sharing toggles, cost fields, bounds, disclosures, disabled states and error handling.
   The running setup summary is a quiet expandable record; expanded summary remains
   locked and shows original intake truthfully, without a second active hero stage.
2. Persistent task stage: use task-present ? view.source : intake source. A missing task
   source never falls back to an old intake. Before a real candidate, show the task source;
   never fabricate candidate=source. Keep existing unkeyed CompareView across candidate
   changes. Preview-only geometry preserves aspect ratio and bounds height using
   clamp(96px, 34svh, 360px); native 1:1 and native fit geometry stay unchanged. Expose
   data-general-image-stage=empty|source|candidate for honest browser observations.
3. Live status: visible header phase on every viewport, one Progress instance near the
   stage, factual active request/elapsed and fixed deadline, existing held-point meaning.
   No waiting sentence without an active request; terminal published/stopped/expired/failed
   state has no request line or ticking time-left. Keep usage/pace/history disclosure
   available in terminal states. One semantic polite region; timer remains non-live.
4. Review: identity of the selected candidate above the image and an accessible description
   from Keep to that identity. Keep distinct current-acceptance, incumbent, Outcome and
   publication predicates unchanged. Put decision actions before the stable direction form;
   keep Stop reachable in every existing applicable state. Question Answer/Stop remains
   compact. Do not key the form/input by phase, task revision or question. Preserve draft,
   both caret ends, IME, queued direction and focus/currentness guards.
5. Quiet records: remove unnecessary boxes and decorative icons from timeline/findings and
   setup summary. Keep all records, existing eight-entry disclosure and timestamps. No
   new chronological narrative, automatic scrolling, synthetic thinking or progress gauge.

> **DEVIATION (planning, 2026-10-26):** Fable promises all consent fields visible without
> scrolling on desktop and Keep/Stop/New Task in one phone row. These are hypotheses,
> not permission to shrink targets or hide disclosures. Preserve readable reachable controls;
> wrapping and body scrolling are valid when necessary. The short-view acceptance checks
> useful image/control geometry, reachable slider and persistent footer rather than forcing
> every caption and control into an impossible fixed height. Browser evidence decides.

> **DEVIATION (planning, 2026-10-26):** Keep the existing eight-entry timeline disclosure;
> do not change it to four merely to match the mock hierarchy. Preserve stable Header,
> Host, Panel, CompareView and direction-form lifetimes. The task-source fallback is explicit
> rather than nullish. Root remaps ownership so Setup and Progress can share pace markup
> without parallel writes to either file. New UI-only keepDescriptionId is optional and
> carries no controller/wire authority. No spatial steering or ADR0094 work is admitted.

## Ownership and integration

| Lane | Sole-owned paths under src/ui/automation/agentRun/generalImage unless noted |
| --- | --- |
| Intake/status | GeneralImageSetup.tsx and test; GeneralImageProgress.tsx and test; generalImageSetupCopy.ts; optional GeneralImagePaceControl.tsx and its focused test |
| Image column | GeneralImageTaskPanel.tsx and test; GeneralImageCompareView.tsx and test; GeneralImageActivityTimeline.tsx and focused test; generalImageCopy.ts and test |
| Decisions | GeneralImageActionBar.tsx and test; generalImageActionCopy.ts |
| Browser proof | tests/e2e/general-image.agent-run.agentic.browser.spec.ts only |
| Root | spec/index/PLAN/changelog/manual, optional keepDescriptionId UI prop, serial integration, byte adjustments and full qualification |

All lanes are not alone and must not revert sibling work. No child fan-out. Root alone
integrates. Intake and column own different copy modules; no lane edits the shared UI prop
contract after root's initial commit. Shared setup props may be deduplicated in Column,
retaining BOTH existing mount sites and explicit edit pace={pace}/locked=false versus
summary pace={view.pace}/locked={locked}. Do not introduce a nested component function.
One browser/heavy job at a time; no source edits during a frozen gate.

## Acceptance and qualification

- Unit proof for terminal versus held/request status, shared pace/locked configuration,
  source versus candidate presentation/current task source, selected Keep description,
  comparison state across selection and all action predicates. Retain prior stale-focus,
  draft/caret/IME and sharing tests. Tests import copy constants.
- Real browser before/after at the three viewports: explicit capture, pairing, no unconsented
  requests, recipients/sharing/cost reachability, early source stage with deferred planner,
  source-to-candidate transition, selected identity/Keep, all five comparison modes and native
  1:1 review, short geometry, keyboard controls and reduced motion. Do not disable animation
  to capture proof. Existing native pixel/Undo/Redo, Stop, question and held coverage remains.
- Mutation proof: remove clamp, remove selected description binding, hide Stop in ready,
  restore terminal waiting/clock. Each relevant assertion fails; restore exact source bytes.
- Lanes run verify:quick plus focused owned suites before scoped commits. Root measures actual
  agentic aggregate and official check, never sums estimates. UI cleanup savings are hypotheses.
- Frozen root: npm install && npm run gate, dedicated built-agentic suite, both artifact privacy
  inspections, development boot. No OCI rerun is required for presentation-only changes; any
  controller/worker alteration would reopen that requirement. No live model quality claim.
- Record first failures, final source/hash evidence, limitations and actual bytes. Locally
  fast-forward main only when qualified. Preserve the known primary .artifacts lint-snapshot
  issue separately from application checks; never delete evidence or change guards to hide it.

## Implementation and qualification

The round is qualified on `d1db997bb32aa0d838fa52e7f57188dc0d9b10f6`.
Product implementation is unchanged from `d55d382f6`; the final qualification commit
adds the new shared Pace control to the literal source-pin collision test inventory.
The retained `qualified-source-manifest.json` binds all 21 changed source/test files,
six unchanged critical boundaries and the built Agentic index. Local landing status and
the eventual documentation commit are recorded in `qualification.json` under primary
`.artifacts/retained/general-image-fluid-20261026/`.

Implemented: photo-led explicit capture; compact assets; task source visible before a real
candidate; proportional, height-bounded preview; aligned Swipe image and slider; visible
phone phase; factual active request and fixed deadline; no ticking/request strip in any
terminal phase; selected identity tied to Keep; and decision controls above the same stable
direction field. Shared pace markup and setup props preserve the existing mount sites,
locked summary and intake-versus-running pace. All eight default activity records remain.
Mask-protection meaning is shown once beside capture. Only unused comparison measurement
props/defaults and dead copy were removed: actual candidate measurements and checks remain.

| Check | Result |
| --- | --- |
| Frozen `npm install && npm run gate` | GREEN, 17m31s on Node 24.19.0 |
| Complete unit corpus | 1,625 files; 20,824 passed; 32 existing skips |
| Editor / Agent Run browser suites | 212 / 282 passed |
| UI census | All five layout contexts passed |
| Dedicated built-Agentic suite | 15/15 passed, 50.3s; source `d55d382f6` |
| Mutation sensitivity | 55-test baseline; six mutants killed; exact source restoration |
| Agentic Agent aggregate | 785,000 / 785,000 gzip bytes, +13 from baseline |
| Standalone Agent aggregate | 718,515 / 735,000 gzip bytes |
| Privacy / development boot | Both artifacts pass; native 1600 × 1000 document, no browser errors |
| Independent source / UX review | No actionable source finding or blocking UX finding |

The official Agentic budget passes exactly, with zero headroom. No cap, routing or dependency
change is included. Subsequent UI work must recover space before it grows this aggregate.
The new Pace control has the existing `agent-image-task` winner and shadowed `agent-run`
pin; the test retains complete collision equality and unexpected-collision rejection.

Six corrected baseline captures and 12 final intake/sharing/cost captures cover 1280×800,
390×844 and 720×400, with real scroll positions and natural animation/font settlement.
The full cost field and allowance/service recipient disclosure are inside the body in all
three supplemental cost captures. Their mocked worker makes only one metadata status GET;
no Start, model, experiment or image-service request occurs, and native history stays empty.
Final task/review screenshots additionally cover source, candidate, clarification, held,
terminal and native-resolution presentation. Screen-reader output is not separately
qualified. These fixtures prove UI and native workflow behavior, not live model quality.

### First failures and retained corrections

- The first built-Agentic run at `38652acdd` passed 14/15. Held-with-queued-direction at
  720×400 left a 153px body against the existing 160px floor. Header/footer spacing was
  reduced while preserving 44px controls; the unchanged assertion now passes.
- Initial Agentic aggregate checks reported 785.25, 785.19 and 785.12 kB. Shared pace,
  common setup props, preview geometry and unused presentation plumbing recover the size.
  The final actual aggregate and official guard pass; estimates were never acceptance proof.
- The first full gate passed 20,823 tests but failed the newly added Pace file's missing
  collision-inventory entry. The exact literal entry was added without production routing
  changes; 43 focused checks and independent review passed before the full green rerun.
- Baseline capture initially mocked protocol v1 instead of required v3. Those unavailable-
  worker images remain in `baseline-ui/first-protocol-mismatch/`; corrected captures bind
  the same fixture, source and prior built index. That baseline is not a rebuilt-parity claim.
- The initial Playwright `--list` used the default config and found no matching tests.
  The explicit Agentic config lists and runs all 15; no routing rule was weakened.
- The first final capture driver used an exact cost-label locator that omitted the label's
  nested disclosure. Its two incomplete images remain in `after-ui/first-driver-attempt/`.
  The repaired driver reaches the actual associated number input. Initial disclosure
  captures partly clipped that field; supplemental captures reach its real label and prove
  the entire input and explanation are within the body. A 0.046875px fractional clip from
  normal scrolling is retained in `first-cost-detail-attempt/`; centering the same label
  resolves it without resetting the intake scroll or relaxing the geometry assertion.

Raw first failures, final logs, source hashes, browser evidence, mutation restoration and
review summaries remain in the retained packet. No archived mutation source tree was added.
The existing primary `.artifacts` lint-snapshot issue remains separate from source checks.
No OCI rerun is needed for this UI-only round: worker, controller, native publication and
source/mask admission are unchanged. The owner-deferred live canary stays deferred.

The current-chat hourly heartbeat continues the Fable-plan/Codex-implementation loop.
Next bounded refinements may remove redundant adjacent separators and shorten the cost
field's accessible label by associating its explanation through `aria-describedby`.
They require the next plan and qualification; they are not claimed as implemented here.
No push or deployment is included. Stop still ends new work and pauses this heartbeat.
