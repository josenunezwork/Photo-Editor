# UX257 — Broader Editor Workflows

## Read first and current status

Read AGENTS.md, PLAN.md, docs/agents/spec-authoring.md, UX255/256 and relevant subsystem specs.
Starting integration commit is `437c32bbd65c98cd7770d79a0248f714e9beee71` on
`codex/agent-engine-ux`. Qualified published main remains `94eb32eaf2e58707d911c5d3901d878ed872cf7e`.
UX255 and UX256 are implemented and source-reviewed locally; all their deferred acceptance and
reader obligations remain. Preserve those workflows instead of counting them again.

The owner requests broad, substantial and tasteful improvement with normal/default-service
GPT-6.1 Sol and GPT-6 Astra only. Each app-bundled CLI leaf sets service_tier="default" and may
not delegate. No priority-only collaboration routes, Luna/Terra or global settings changes.

All tests, checks, scanners, type/lint/docs tooling, builds, browsers, smoke runs, installs,
new or edited test material and landing gates remain deferred until explicit owner authorization.
Ordinary Git metadata/diffs, source reads/searches and independent source review are allowed.
Source review cannot qualify runtime behavior or publication. Commits disable hooks for that
invocation. Keep main unchanged and all new work local.

## Ownership and selection

Eight read-only discovery lanes inspect independent portions of the combined baseline:

- A: document navigation and recovery beyond Finder and Navigator view memory.
- B: organizing and locating layers/groups beyond drag, move, ungroup and mask review.
- C: text editing and Properties workflows beyond effect enablement, presets and Curves.
- D: Project Hub/Library photo organization, groups, culling and discovery.
- E: native project save/copy and file-state recovery beyond recent raster/layered export work.
- F: selection and Color workflows beyond saved-selection safety and palette intake.
- G: Agent Run plan/proposal/repair and durable continuation, preserving grants and Stop.
- H: Ask regional directions, demonstrations, comparisons and retained preferences.

Discovery returns concrete source evidence, a coherent user workflow, exact candidate files,
native boundaries, retained resources/capture estimates and deferred acceptance. It may decline
when no worthwhile package fits. No automatic implementation grant follows discovery. Avoid
cosmetic churn, redundant investigation and generic lifecycle frameworks without a concrete need.

Root owns this spec, PLAN/index, manuals, CHANGELOG, ADR pricing, Git and serial integration.
Accepted writers own one returned isolated checkout and explicit file set. They preserve all other
work and return ownership before review/integration. Use independent source review scaled to risk,
consolidated documentation and one combined source review after serial integration. Corrections
receive bounded review without reopening unchanged packages.

Preserve exact pixels/algorithms, native Undo and resource accounting, user data, accessibility,
consent, Stop revocation, provider/Cloud boundaries and native mutation authority. Optional UI stays
within existing lazy/on-demand boundaries. Approved size budgets remain unchanged: installed
1220 kB, Agent standalone/hosted 675 kB, Agentic 710 kB, entry 340 kB, boot 700 kB and non-Agent
356/357 kB. Actual emitted costs and formal capture counts are unmeasured while testing is deferred.

## Accepted packages

### D — Project photo discovery and review sets

Source evidence: ProjectDetail keeps one mutually exclusive DocumentCullFilter; its visible set is
filterDocumentsByCull followed by sort. Existing local capture metadata supports camera/date display
but no filtering; IMP17 records the date-filter omission. UX252 already owns Select Shown, retained
hidden selections, Cull Selected and exact selected actions. Complete a project-local discovery
workflow using those existing paths, without persistent subgroups or another batch coordinator.

Own ProjectDetail discovery/projection/visible-set/reveal regions and detailModel affected copy
helpers, plus new projectPhotoQueryModel.ts, useProjectPhotoQuery.ts, ProjectPhotoFilterBar.tsx and
projectPhotoQueryCopy.ts under ui/projects. Title query, independent flag/rating, camera and inclusive
local-day From/To criteria compose into one visible set. Keep compact disclosure and current sorting.
Missing camera choice remains an explicit empty scope; invalid/inverted dates do not broaden results.
Unknown capture facts stay explicit. Unrated/unflagged are metadata states, not proof of review.

The same projection drives grid, counts, Select Shown, ordinary Cull and Export Shown. Selected
actions still include retained hidden IDs. Reveal Hidden clears all criteria but retains sort;
Hub hits clear obstructing criteria only when needed. Empty results cannot call openCull with an
empty list (native interprets it as all). Remove Rejects remains visibly whole-project; narrowed
removal uses existing Select Shown then exact Remove Selected confirmation. No native selection,
Cull, Library store/DB, ingest/parser, save/export executor, sync, automation or canvas edits.

Estimated cost: one scalar query state/disclosure Boolean, optional focus ref; title capped at 512
UTF-16 units; transient O(N) references and K≤N camera choices, no pixel/file/handle/Blob copies.
Filtering O(N × text comparison), native sort O(N log N), facets O(K log K). No new subscriptions,
observers, timers or persistence. Hook/component estimates 6–10/8–12 captures; parent 4–8 added
bindings, not an ADR0068 protected file. Estimated 3–5 kB gzip remains unmeasured within lazy detail.
Deferred: compound/missing/stale criteria, local day/DST, project and Hub reveal, retained selection,
empty Cull, whole-project removal disclosure, IME/focus/speech/layout, readers/types and size.
Existing ProjectDetail interactions, detailModel, Hub/search and Library canary readers must be
reconciled only at authorized closeout. Root manuals: Project Hub, accessibility, architecture.

### G — Tailor ordinary Agent Run plans before approval

Source evidence: DecisionRegion mounts PlanReviewCard without its existing edit bindings; pending
review resolves only approve/decline and Workspace accepts original admission. UX27 explicitly
records AX26 controls as inert pending integration. Existing prefix/posture algebra validates
tightening, while card allowance/staging and the current OR-composed deferral need consistent
integration. Complete ordinary reviewed local/provider plans only; Instant and Autopilot unchanged.

Own AgentRunWorkspace pending review/admission/composed timing/reset bindings only; workspace/types;
run/AgentRunDecisionRegion; plan/PlanReviewCard, PlanStepBoard, planPostureFilter and relevant plan
copy functions; new plan/agentPlanReviewCandidate.ts, useAgentPlanReviewCandidate.ts and
agentPlanReviewCandidateCopy.ts as needed. One candidate uses existing edit algebra and native
admission, retained prefix and aligned preset resolutions, preserving original context/timestamp.
Candidate allowance, exact-review choices, staging and both approval surfaces describe and consume
that candidate once. Failed edits remain inspectable and refuse; never silently approve the whole
proposal. Controls say Approve through this step without promising the entire run ends there.

Selected exact review vetoes every ordinary mutation-deferral relief path, including a session
allowlist, bound to the accepted run/action using the pre-advance cursor. Preserve Block/Ask,
preset pins, drift teardown, checkpoint/proof/budget accounting. Scope edits retire old Canvas Reply
and strength release before staging the admitted prefix through the existing owner. Consent stays
explicit for the final reviewed candidate. No new preview resource or pixel-processing path.

Retain immutable postures only for that plan and exact proven repair-cursor restoration in the
same run. Clear, Stop, fresh preparation/run/continuation retire ownership. No grant/edit record
enters persistence, history/receipt recovery, provider payloads or Jobs. Do not modify native plan
algebra, execution engine, store, provider, repair ledger or persistence without returning a concrete
blocking discovery to root. This exposes existing tightening semantics, not broader authority;
Instant plan editing remains outside the package under ADR0070.

Estimated metadata is O(8) under the existing plan limit: one candidate/original pair and approved
posture record, at most one added ref beside existing pending ownership. No new global listener,
polling/timer, images, Blobs, URLs, checkpoints or retained History commands. Satellite estimates
6–10 edit/resolve and 4–7 retirement captures; protected Workspace run closure gains roughly 2–4
bindings and bridge 4–8. Report actual manual seam pricing for ADR0068 before integration; no scanner.
Estimated Agent-on-demand bytes 2–5 kB gzip are unmeasured, not budget headroom. Deferred: prefix and
allowance, exact-review despite allowlist, both one-use approvals, preview/strength retirement,
Stop/drift, repair/refund/cursor, fresh continuation, unchanged Instant/Autopilot, native resources/
Undo/pixels, accessibility and size. Existing plan/step/posture/workspace/repair/train/preset/staging/
region/consent/source-shape readers stay unchanged until testing is authorized. Root manuals: Agent
Run, architecture, accessibility; record AX26 integration scope without rewriting historical claims.

## Deferred closeout

When the owner authorizes testing, reconcile the specifically identified existing readers without
weakening assertions, freeze the combined UX255 onward tree and run the shared repository gate and
required native/artifact acceptance. Keep typing, source contracts, unit/browser results, real
focus/IME/speech, persistence/reentry/failure behavior, native pixel/Undo/resource correctness,
bundle limits and publication evidence distinct. No source-only receipt substitutes for that gate.
