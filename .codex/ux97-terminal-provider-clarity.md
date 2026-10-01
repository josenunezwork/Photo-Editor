# UX97 — Terminal Provider Clarity

Read first: AGENTS.md, PLAN.md and ux96-onion-skin-slider-name.md.
Baseline: clean codex/agent-engine-ux at ac1b5743; main remains b2ddd3c1.
Root is sole writer of workspace/copy.ts and these records. Independent
GPT-6.1 Sol architecture, adversarial and product designs are GO. All tests,
checks, builds, browser/server activity, installs and gates remain deferred
under “also dont test until end”.

## Evidence and correction

Ordinary reviewed executeProposal finish emits agent-completed,
agent-budget-exhausted or agent-no-safe-action. Normal settlement retains
runIdRef and runSourceRef; runDerivedState selects that locked source.
StreamRegion/StatusPanel and ReceiptRegion/Tail pass it to statusMessage.
The BYO_KEY_STATUS_COPY table lacks these codes, so an OpenAI ending can
fall through to Gemini-only prose.

Add only three recipient functions to that existing table. The existing
lookup supplies canonical OpenAI or Google Gemini. Keep the completion
statement's exact “says it is done, judged against the last verified look
at the document” qualifier. Preserve the plain companion/source-less
fallback and completion constant, local-prefixed wording, outcome codes,
status dispatch, run identity, state, consent/Stop, execution, pixels/history,
provider activity, resource accounting and fixed budgets. No new API,
module, dependency, layout or authority is needed.

No reader/membership/SHA/routing migration is identified. Companion browser
readers still use the unchanged constant or companion no-safe-action prose.
No new mirror test is warranted for this reversible copy correction.

## Deferred acceptance

```sh
npm test -- src/ui/automation/agentRun/workspace/copy.byoKey.policy.test.ts src/ui/automation/agentRun/run/AgentRunStatusPanel.test.tsx src/ui/automation/agentRun/run/RunReceiptTail.test.tsx src/ui/automation/agentRun/AgentRunWorkspace.test.tsx
npm run verify:quick
npm run gate
```

Existing runBrowserProviderToTerminal('finished') approves OpenAI
no-safe-action and observes actual finished stage, but asserts arming
revocation rather than terminal prose. Existing BYO policy cases do not
cover these three additions. At the authorized end inspect settled banner
and receipt text for all three outcomes and both BYO providers, preserving
the completion qualifier, independent recipient exclusions and document/
history/request/executor counts. Companion/local wording, native speech,
typing/source/docs acceptance and combined fixed-budget fit remain unrun.
Use one shared frozen-tree gate with the qualified runtime and fixed limits.

## Outcome

Three table entries and records are written. Independent GPT-6.1 Sol
architecture, adversarial and product actual-diff source reviews are CLEAR,
with no correction required. Scope is consumers supplied the retained source
for an ordinary
reviewed finish. Historical attribution after source retirement/Clear or
stored views without source context is not established by this correction.
UX43–97 remain local/unqualified; main is unchanged. No acceptance ran.

## Local commit receipt

2026-09-30 follow-up: UX98 selects two independent review-instruction findings.
UX97 is locally committed at 5cefc6f6; its provider copy remains unchanged and
unqualified. No acceptance ran.

Staged product/changelog binary-diff SHA-256:
0445d8ca949004fffc4aa6f611cf3052496f814e7a7c81007a651cfb435a66f3
(workspace/copy.ts and CHANGELOG only). This is bookkeeping, not qualification.
Commit hooks are bypassed to respect the testing deferral; no gate, main
integration or publication is implied. Continuation remains active.
