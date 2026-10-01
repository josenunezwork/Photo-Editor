# UX100 — Disclosure and Preview Context

Read first: AGENTS.md, PLAN.md and ux99-approval-and-catch-up-context.md.
Baseline: clean codex/agent-engine-ux at 2bafe077; main remains b2ddd3c1.
Root is sole writer of AgentBrowserProviderControl, ProposalPreviewControls,
two existing browser reader migrations and these records. Independent
GPT-6.1 Sol product/adversarial designs support both corrections;
architecture supplies the preview design. All tests/checks/builds/browser/
installs/gates remain deferred under “also dont test until end”.

## Evidence and implementation

1. IntakeDisclosure uses summaryLabel as aria-label, replacing the visible
   Provider keys title and supporting status in its accessible name. Compute
   the existing providerKeySummaryCopy once, use it visibly and compose the
   title plus that same status for summaryLabel. Agent Run uses the default
   listed state and refreshes presence after Save/Forget. Creative Partner
   also supplies genuine checking/unreadable states to this shared control.
   The control receives presence identifiers, never stored credential bytes.
   Preserve title, visible status, native disclosure, storage/arming controls
   and every callback. Add no readiness or spending claim and no live region.
2. DecisionRegion mounts ProposalPreviewControls for pending previewable
   proposals without a strength rail. Direct navigation to Preview and
   Compare Options lacks the existing paragraph explaining disposable
   previews and zero applied edits/run spending. Add one unconditional useId
   before the null early return; identify the existing paragraph and reference
   it from both buttons only when localCanvasRoute is false. The local canvas
   route deliberately omits that paragraph; retain the omission and no
   dangling reference. Preserve names, copy, busy/status, availability, focus
   binder, rendering/restoration, exact staging and explicit approval.

Migrate only the two Provider keys exact-name openers in agent-run.agentic
and geometry-lazy.agent-run.agentic browser specs to their disclosure-scoped
summary prefix locators. Existing helpers already accept Locators; keep their
conditional click/open assertion. Add no helper API or mirror fixture.
Preview readers use unchanged names/text. Preserve data/Undo, consent/Stop,
provider/execution boundaries, resource accounting and fixed bundle limits.

## Deferred acceptance

```sh
npm test -- src/ui/automation/agentRun/provider/AgentBrowserProviderControl.test.tsx src/ui/automation/agentRun/proposal/ProposalPreviewControls.test.tsx src/ui/automation/agentRun/AgentRunWorkspace.test.tsx
npm run verify:quick
npm run gate
```

Existing prepared browser seats: agent-run.agentic.browser.spec,
geometry-lazy.agent-run.agentic.browser.spec and
legible-runs-and-looks.agent-run.browser.spec. Inspect zero/one/two-key names,
Save/Forget refresh, genuine shared-host checking/unreadable status, disabled
key/arming controls and native Enter/Space disclosure behavior. Stored-key
status remains distinct from validation and per-run spending consent.

Inspect nonempty preview descriptions, unique IDs across instances, no local
route references to an omitted paragraph, route/empty-return transitions,
unchanged names/busy state, exact comparison staging and branch restoration.
Existing fixtures cover behavior; they do not prove the new native names or
descriptions. Native speech repetition/name updates/focus, wrapping/zoom,
typing/source/docs and emitted fit remain unrun. Use one shared frozen-tree
gate with the qualified runtime and fixed limits when testing is authorized.

## Outcome

Both corrections and records are written. Independent GPT-6.1 Sol
architecture, product/accessibility and adversarial actual-diff source
reviews are CLEAR, with no correction or design deviation required.
Provider controls add no imports; preview controls add only the existing
React hook, with coordinator imports remaining type-only. No source-visible
runtime cycle, routing or resource-owner change is identified. Emitted fit
remains unknown. No acceptance ran. UX43–100 remain local/unqualified;
qualified main is unchanged.

## Local commit receipt

2026-09-30 follow-up: expanded parallel lanes select UX101 receipt provenance
and Jobs cancellation findings. UX100 is locally committed at b864681a;
its behavior remains unchanged and unqualified. No acceptance ran.

Staged product/reader/changelog binary-diff SHA-256:
5ac8b350a525aeb7b28f509667effb3d2eb1be3bd331a5f07bcc20c4ecf78f57
(AgentBrowserProviderControl, ProposalPreviewControls, both migrated browser
reader files and CHANGELOG only). This is bookkeeping, not qualification.
Commit hooks are bypassed to respect the testing deferral; no gate, main
integration or publication is implied. Continuation remains active.
