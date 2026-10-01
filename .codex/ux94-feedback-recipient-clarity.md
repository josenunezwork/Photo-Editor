# UX94 — Feedback Recipient Clarity

Read first: AGENTS.md, PLAN.md, ux92-retained-provider-source-label.md and
ux93-wipe-slider-axis.md. Serial baseline: clean codex/agent-engine-ux at
1fcfb254; qualified main remains b2ddd3c1. Root is sole writer. Independent
GPT-6.1 Sol architecture, adversarial and product designs are GO. All tests,
checks, builds, browser activity, installs and gates remain deferred under
the owner's “also dont test until end”.

## Evidence and bounded design

AgentConversationThread's proposal feedback and StreamRegion's provider
consent detail name Gemini. DecisionRegion offers feedback on all nonlocal
sources; an OpenAI run's next feedback-bearing request uses its retained
runBrowserTransportRef. runDerivedState keeps activeRunSource while the run
is live. Current source choice/readiness must not relabel that recipient.

Use two templates in the existing workspace/copy module. DecisionRegion
supplies the existing recipient helper's active-source label through one
optional presentation prop to Thread. A missing/empty label uses “this
run’s provider”; it never supplies a false vendor or changes availability.
StreamRegion supplies its existing derived providerRecipientLabel to the
provider consent-detail template. Local detail and its branch are unchanged.
Keep typed feedback sharing, one turn, expiry, fresh consent and no edit/
region/treatment/UI authority explicit. Keep the description ID, actions,
focus, callbacks and all execution/consent/Stop/budget/provider fences.

operator-feedback-turn is recorded after staging text and before the next
dispatch. Its neutral sentence says feedback is ready and that continuing
uses one turn; it claims neither delivery nor a completed debit. Change only
the existing table value. No Workspace/core, transport, grant, timing,
resource, data, Undo or dependency change is needed. Fixed limits remain
binding; combined emitted fit is unknown.

Root owns Thread, DecisionRegion, StreamRegion and copy.ts; their existing
Thread/Workspace/recipient-copy fixtures; the manual, CHANGELOG, PLAN,
indexed spec and UX93 disposition. Specialists read only.

## Reader migration and prepared acceptance

Replace providerRecipientCopy's explicit legacy-debt quarantine with the
same existing case's template-owner and active-label wiring assertions.
Extend its existing OpenAI sentence list with both templates. Migrate the
old fixed-Gemini Thread query to imported OpenAI template plus independent
recipient checks; migrate Workspace's companion disclosure query to the
imported Google Gemini template. Existing status readers import STATUS_COPY,
so the stable key carries the revised sentence. Update the manual's quoted
Gemini-only feedback disclosure. Membership, touch, actions, live evaluator
SHA and source routing are unchanged; no required pin migration identified.

Prepare one new mounted Workspace case in its existing fixture. Select and
arm OpenAI with its stored-key port, consent to the exact preview, require
the OpenAI consent detail before dispatch and OpenAI proposal disclosure.
Send actual typed feedback through the reviewed handler; hold turn two at
the same bound port. Require positive first/second turn entry, same nonempty
run ID, exact text and consent acknowledgement, one transport resolution,
two ordinary turn counts, no companion call or edit, original document and
unchanged Undo count. Release to another reviewed proposal and Stop; finally
always releases the held promise. This is a prepared witness, not a run.

Transport, key availability, snapshots/digest and execution ports in the
fixture are simulated. Workspace, consent/feedback handling, binding grant,
request assembly and store are real. No real provider, pixels or native
accessibility/timing qualification is claimed. Existing companion feedback,
malformed refusal, local absence, Stop and browser feedback acceptance remain
relevant. Net one case in an existing file; no new fixture file.

## Deferred acceptance

```sh
npm test -- src/ui/automation/agentRun/AgentConversationThread.test.tsx src/ui/automation/agentRun/provider/providerRecipientCopy.test.ts src/ui/automation/agentRun/AgentRunWorkspace.test.tsx src/ui/automation/agentRun/run/runDerivedState.test.ts src/ui/automation/agentRun/workspace/copy.byoKey.policy.test.ts
npm run verify:quick
npm run gate
```

At the authorized end inspect native OpenAI and Gemini consent/feedback
speech, current/retained source behavior, keyboard/focus, narrow wrapping,
description association and truthful pre-dispatch status. Confirm exact
provider dispatch, Stop revocation, turn/mutation accounting and no render
side effects. One shared gate on the frozen combined tree and qualified
Node runtime must pass without changing budgets before landing.

## Outcome

Product, reader migrations, prepared acceptance and records are written.
Independent GPT-6.1 Sol architecture, adversarial and product/accessibility
actual-diff source reviews are CLEAR. No design deviation or reviewer
correction was required. All changed owners already import the copy module;
no new module or heavy graph is introduced. No tests/checks/builds/browser/
installs/gates ran. Native/provider timing, typing/source/docs and
combined emitted fit remain unverified. UX43–94 remain local/unqualified;
qualified main stays unchanged. The latent allowed_operator_feedback copy
still names Gemini; the successful handler does not display it. Keep that
unused table entry separate from the live feedback interaction correction.

## Local commit receipt

2026-09-30 follow-up: UX95 links the existing feedback disclosure to its
textarea with an instance-local description ID. UX94's copy and provider
wiring remain unchanged; its prepared acceptance remains unrun.

Staged product/manual/changelog binary-diff SHA-256:
9e781af6ff87af46e5cd0369bce58a01779eedcf33e750d79e997d8ea26a8840
(Thread, DecisionRegion, StreamRegion, copy.ts, manual and CHANGELOG only;
prepared fixtures/planning excluded). This is bookkeeping, not qualification.
Commit hooks are bypassed under the owner's testing deferral.
