# UX253 — Workflow Recovery and Reuse

## Read first and status

Read AGENTS.md, PLAN.md, docs/agents/spec-authoring.md, UX251, UX252 and the relevant
subsystem records before editing. Baseline: clean `4de75e3bd15e49315f683d8e067c15fc635e984f`
in `/Users/josenunez/.codex/worktrees/agent-engine-ux/Photo Editor`, branch
`codex/agent-engine-ux`. Main remains `b2ddd3c18cad99ff3353c9f11f2af382e8aff411`.
2026-10-03: parallel source discovery and package design; no product grant until its contract below.

The owner continues broad, substantial, tasteful improvements with many Astra/Sol Fast agents.
Configured routes are GPT-6.1 Sol and GPT-6 Astra with priority/Fast; configuration is not individual
request telemetry. Tests, quick/type/lint/docs/whitespace checks, scanners, builds, browser/smoke
work, dependency installs, new test material and landing gates remain explicitly deferred until
the owner authorizes the end. No main integration, fetch, push or deployment. Git mutations disable
hooks. Source review is not executable qualification; all inherited reader/native/emitted debt stays.

## Coordination and boundaries

Root owns contracts, records, manuals, ADR pricing, Git and serial integration. One whole-checkout
writer per package; other agents may read it. Writers preserve others' changes and return explicit
whole-checkout ownership. Independent actual-source review follows implementation; one combined
review follows the frozen combined tree. No repeated approval rounds for unchanged plans.

Seven independent discovery lanes cover reusable effects, native Save outcomes, checkpoint recovery,
Library version recovery, saved selections, durable-job recovery and Ask local references. Reuse the
seven clean isolated checkouts on `codex/ux253-*` branches from the baseline; preserve prior branches.
Old claims are refreshed: UX243/247 already repaired reference refusal ownership, UX246 already
surfaces unsuccessful version restoration, and UX240 already explains stale Recent fallback.
Those old defects are not new implementation work.

Preserve exact pixel algorithms and native resource/Undo accounting; consent, Stop and provider
boundaries; per-project Cloud opt-in; accessibility, copy modules, lazy boundaries and fixed budgets.
No generic execution, silent retries, schema expansion, timer polling or duplicate operation authority.
Record real capture/import/retention costs and factual premise changes here. No new test material.

## Deferred acceptance

When authorized, repair existing readers without weakening their invariants, then freeze the combined
tree for the shared `npm run gate` per AGENTS (typing, lint, full unit corpus, browser suites, automation,
documentation, census and fixed bundle budgets). Native focus/speech/IME, persistence and outcome
failure paths, Undo/resource disposal, and lazy/retained-memory behavior need their existing relevant
acceptance paths. Nothing in this source-only round establishes runtime, emitted or publication proof.

## Package contracts

Concrete source evidence, exact product ownership, proposed behavior, costs and reader debt follow as
discoveries settle. Root may correct a disproved premise without granting an unsupported package.

### A — Save outcome continuity

Evidence: useDocumentIO.saveProject completes writeFileHandle or calls downloadBlob before Recents,
recent capture, savepoint and notification publication. An observer or cleanup failure then returns
false; SaveProjectAsDialog offers Download Copy again although delivery may already have occurred.
downloadBlob can throw after anchor.click. MRU localStorage errors are already caught, so quota is
not the motivating defect. UX209/245 refusal/cleanup semantics and UX251 admission remain binding.

Sole writer owns seven products: src/lib/project/projectSaveOutcome.ts (new type-only metadata),
src/ui/canvas/hooks/useDocumentIO.ts, src/ui/canvas/CanvasActionsContext.tsx,
src/ui/canvas/CanvasView.tsx, src/ui/layout/MenuBar.tsx,
src/ui/dialogs/SaveProjectAsDialog.tsx and SaveProjectAsDialog.copy.ts. Checkout agent-export-workflow,
branch codex/ux253-save. No other lane owns these products; native source/codec math stays unchanged.

Keep Promise<boolean> conservative, especially Save and Close. Add an optional observational terminal
callback after existing cleanup/in-flight retirement. A frozen receipt contains captured filename,
delivery (download-requested, download-unconfirmed, on-disk), editor completion (complete/needs-review)
and optional existing refusal reason; no document/handle/archive/resource. Latch unconfirmed before
download helper, requested only after return, on-disk only after writeFileHandle resolves including
close. Emit once; callback exceptions cannot change native result. Do not fake successful delivery
after a rejected close, or claim that publication failures necessarily left the document unsaved.

Save As keeps pre-delivery name/error retry. Any delivery reaches a readable terminal receipt with
captured name, browser-arrival caveat, exact secondary reason and Done/Return to Editor. Repeating
Download Copy requires a new explicit visit; no implicit retry. Preserve unlink disclosure and
pending dismissal refusal. Own visit/submission synchronously; obsolete callbacks cannot overwrite
a reopened dialog. Retire presentation without pretending to cancel admitted Save. Use stable focus
seats and event-owned terminal handoff; no asynchronous focus theft.

Cost: bounded metadata and request refs/state, no additional Blob/archive, timer/listener/persistence,
codec import or authority. Type-only bridge stays erased; existing lazy dialog graph remains.
Root prices actual CanvasView/MenuBar/native captures in ADR0068 before import. Existing save IDs
stay manual-only. Reader debt: SaveProjectAsDialog, MenuBar.lazyDialogs, useDocumentIO Boolean and
cleanup/refusal readers, CanvasActions/adapter signatures; retain exact native handle/close fences.
Root updates saving-and-export, documents-and-files and Unreleased. Post-dispatch throw, cleanup
failure, stale visit, duplicate submit, native focus/speech and emitted acceptance all remain deferred.

### B — Interactive Recovery Review in Jobs

Evidence: saveInteractiveCheckpoint retains at most 48 redacted journal records and settlement
evidence within 48 KiB. Interrupted Jobs rows expose only generic recovery advice and cannot open
Agent Run. Existing loadInteractiveRunJob already reads a validated job/checkpoint pair coherently.

Sole writer owns src/ui/automation/jobs/AutomationJobsDialog.tsx and four new siblings:
useInteractiveRunCheckpointReview.ts, InteractiveRunCheckpointReview.tsx,
interactiveRunCheckpointReview.ts and interactiveRunCheckpointReviewCopy.ts. Checkout
agent-intake-clarity, branch codex/ux253-jobs. No schema/loader/writer/bridge/Workspace/native changes.

Add explicit Review Recovery Checkpoint for interactive rows including interrupted/acknowledged.
Parent-owned single review loads only on demand; expose captured time, recorded counters, chronological
journal, All/Needs Review, uncertain operation, recorded reload prerequisites, Refresh and existing
eligible recovery handoff. Proven mutations are receipt counts, never edits kept; omit the misleading
external-effect headline. No goal/pixels/document locator exist; invent no live-source correspondence.

Retain bounded scalar projection plus jobId/updatedAt/digest, not native job/resource objects. Fence
settlements by exact visit/session/request/job. Close/replace/refresh retires publication; the existing
non-abortable native read may finish. Row reparenting is valid. Refresh can keep older capture labelled
honestly; missing/corrupt is unavailable. Timestamp drift marks stale but absence is no freshness proof.
Target Results and Recovery Review are mutually exclusive. DOM connection serves focus only.

Review handoff rereads and requires exact reviewed digest, eligible paused status and no recovery/
quarantine evidence before existing digest/foreground bridge. Changed checkpoint requires explicit
refresh. Existing row handoff remains. No Retry/Resume/automatic read/new authority. Small operation
copy mapping avoids importing protocol/catalog/Agent Run UI merely for labels.

Cost: two native reads and existing validation per explicit load; one compact projection, transient
old/new during refresh, small request refs/state, no timers/new subscriptions/resources/persistence.
Target component <=8 ports where honest; actual costs recorded later. Root updates automation-recipes
and architecture/Unreleased. Debt: Jobs recovery, focus, dependency/artifact readers; native digest/schema
readers remain exact. Held reads, digest drift, unavailable records, modal exclusivity, focus/speech
and emitted fit remain unrun.
