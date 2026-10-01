# UX143 — Proposal Preview Approval Guidance

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md,
cr1-canvas-reply.md and cr3-the-handle.md.
Date: 2026-10-01. Source baseline: clean 4c4b664c98bd4c0fe8b7a3d42c6337e9eb40266a
in agent-engine-ux. Primary main remains b2ddd3c1. Owner says “also dont test
until end”. Source evidence establishes reachable paths, not runtime qualification.
Root owns records, commits and serial integration; one writer per checkout.


## Source evidence and goal

AgentRunDecisionRegion at 762 mounts PreviewControls before ConversationThread
at 830; the latter owns Approve at 87 through the exact proposal resolver.
Provider seats lack the local canvas reply/strength replacement. Completed
provider Preview caption at ProposalPreviewControls:117 says “Approving above”
although Approve follows below. Independent UX, reader and product designs are GO.

## Ownership and suggested design

The sole isolated builder implements after UX142, owning
src/ui/automation/agentRun/proposal/ProposalPreviewControls.tsx and
src/ui/automation/agentRun/workspace/copy.ts.
Add AGENT_PROPOSAL_PREVIEW_APPROVAL_COPY beside the preview-alt copy in section 7:
“Choose Approve in the proposal review to apply this edit.”
Replace only the directional caption suffix and make its mechanism comment
position independent. Retain explicit prefix, dimension span/nowrap, punctuation,
image predicate, reassurance, controls/order/callbacks and exact approval identity.
This is a bounded caption deviation from historical CR1/CR3 prose; retain those
records. No authority, state, focus, Stop, Undo, consent, transport, accounting,
limits or dependency change. Falsify and record justified deviations.

One mandatory existing reader migration is authorized:
src/ui/automation/agentRun/proposal/ProposalPreviewControls.test.tsx imports the
constant and interpolates it into the existing caption assertion. Preserve all
dimension/wrapping assertions; no new case/assertion/fixture or execution now.
Root owns records/commits. Source rollback only; no durable-data impact.

## Deferred acceptance

`npm test -- src/ui/automation/agentRun/proposal/ProposalPreviewControls.test.tsx src/ui/automation/agentRun/AgentRunWorkspace.test.tsx`
and `npm run test:e2e:agent-run -- legible-runs-and-looks.agent-run.browser.spec.ts`
are deferred. Witness named Approve, exact pending proposal, uncommitted preview
with no committed history/revision change, original approval resolver and native
reading/keyboard/wrapping. Typing, source/docs and emitted fit remain unrun.
At the owner-authorized end, freeze the combined tree and run one shared gate:
`npm run gate`, covering typecheck, build, Vitest, both Playwright suites,
automation:check, automation:artifacts:check and docs:check. Relevant focused
commands below are also deferred; their inclusion does not authorize execution.
All tests/checks/scanners/type/lint/docs/build/browser/server/smoke/installs/gates
remain unrun. No new cases, assertions or fixtures now. Record source outcomes,
changed files, reader migrations, deviations and unrun witnesses honestly.
Local/unqualified; keep main unchanged until the authorized shared gate passes.

## Implementation outcome

The sole isolated builder adds the section-7 approval constant and replaces the
caption's directional suffix with it; the mechanism comment becomes position
independent. Dimension/nowrap, prefix/punctuation, image predicate, controls,
focus and exact approval resolver remain unchanged. The one existing caption
expectation imports the constant with all original assertions/case retained.
Independent actual-source and matching product/reader reviews are CLEAR.
Root restores the existing caption-line indentation after writer return.
No design deviation beyond the predeclared CR1/CR3 caption correction.
Root commits locally with hooks bypassed and imports isolated 78624150 as
695b0f191 after UX142's 61ac1c6c, without further conflict. Original isolated
commits remain retained.
Every executable/native/typing/closure/fit criterion stays unrun; main unchanged.
