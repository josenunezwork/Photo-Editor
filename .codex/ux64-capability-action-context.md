# UX64 — Capability Action Context

Read AGENTS.md, PLAN.md and UX61/63 first. Start from clean local 0046d6dc
in the attached agent-engine-ux worktree. Root is the sole writer; independent
GPT-6.1 Sol architecture, product and adversarial reviewers are read-only.
The owner says not to test until the end. Defer all tests, quick/type/lint/docs
checks, builds, browsers, servers, smoke, installs and gates. Keep qualified
published main b2ddd3c1 unchanged. This is a local, unqualified candidate.

## Source evidence and suggested correction

AgentCapabilityBrowser renders many cards for an empty query. CapabilityCard
names its button Use Example, while StarterCard repeats Use This Capability,
Open Local Handoff or disabled Not Yet Automated. Their visible h3 titles are
not associated with those action names. Existing descriptions explain context
but do not identify the action in a control list. The workspace mounts this
browser and consumes its bounded draft or handoff; selection carries no edit
authority. These are source findings, not a browser reproduction.

Suggested design: add one unconditional useId in each private card component,
used only for a new title ID and an unstyled span around its existing action
words. Name the button with aria-labelledby in action-then-title order. Keep
visible words, classes, icons and order unchanged. Keep existing description
and reason IDs and aria-describedby associations exactly unchanged; the current
fixture pins one description pair. Card-local IDs isolate the new names across
instances without embedding arbitrary titles or item identifiers in those IDs.
Record deviations here after source design.

Preserve native disabled decisions, local connection guidance, canDraftGoal,
exact selection parsers and callbacks, search/filter grouping, focus/close
handoff and policy states. Add no new copy, state, effect, event, helper,
module, port, resource or authority. Disabled Not Yet Automated remains inert.
Do not rename headings or use descriptions as executable metadata. Existing
fixed description/group IDs remain outside this naming slice.

## Ownership and deferred acceptance

Root owns only the card naming markup, existing readers in
AgentCapabilityBrowser.test.ts, AgentRunWorkspace.test.tsx and
tests/e2e/agent-run.browser.spec.ts, plus changelog, this spec/index and PLAN.
The component is outside ADR 0068's seven large files. Migrate exact short-name
unit readers and anchor browser action prefixes so a title alone cannot match
an action. Use full catalog/starter context in current focused selection
readers while preserving exact emitted selection, zero-authority, disabled and
handoff assertions. Add no new fixture for this reversible ARIA change; all
current acceptance remains prepared and unrun.

At the authorized end inspect native names, visible label first, correct full
title, descriptions/reasons, unavailable controls, multiple-instance ID
isolation and search/filter replacement. Observe keyboard, announcements,
speech activation, compact layout and existing modal-close focus. Run relevant
capability/workspace/browser acceptance and npm run verify:quick, then one
npm run gate on the combined frozen tree under the qualified runtime with
unchanged bundle limits. Typing, native behavior and emitted fit remain
unverified. Report actual-diff source review and staged source fingerprint.

## Retained work

The Review plan pace label remains retained by UX61/63 for later selection.
No change to pace, grant policy or other intake surfaces belongs to this slice.

## Source design reconciliation and local candidate

Architecture confirms that existing catalog prefixes suffice for today's one
production browser, whose view partitions each item into one card. Product
design accepts that option. Root chooses the suggested per-card useId for the
new title/action references, matching UX63 and isolating new names through the
exported reusable Contents seam. Existing description/group IDs stay fixed;
this slice does not claim they become safe across duplicate browser instances.
This is a naming choice, not a new production host or authority requirement.

Both card components now name their action from its existing visible words,
then their own unchanged h3. Every description/reason association, disabled
predicate, selection callback, catalog key, search/filter and close/handoff
path is untouched. The disabled starter branch uses the same inert markup.

Three existing fixture files migrate action names. Current focused unit
readers use full names derived from the frozen catalog/starter records for
tone drafting, offline text examples and blocked goal replacement, target/
export handoffs, and document-free Jobs discovery. Other readers anchor the
visible verb followed by context. Their exact selection flags/routes, disabled,
provider/execution and handoff-focus assertions remain. No new fixture is
added; all readers remain unrun.

## Source review and deferred qualification

Independent GPT-6.1 Sol architecture, product and adversarial reviews of the
actual diff are CLEAR. Each inspected action/title pairs, unconditional IDs,
description pins, disabled policy, reader migration and unchanged selection/
handoff boundaries. No necessary correction was found. This is source
clearance, not native acceptance or emitted-fit evidence.

No tests, checks, builds, browsers, servers, smoke, installs or gates ran.
The local commit bypasses hooks under the owner's testing deferral. Native
computed names/descriptions, announcements, all label branches, disabled
exposure, search/filter replacement, new-ID isolation, compact span layout,
keyboard/touch and handoff focus, typing, source guards and combined bundle
fit remain unverified. Existing fixed description/group IDs retain their
current scope. The unchanged budget must pass at the authorized end before
this candidate can land. Qualified published main stays unchanged.

Product, migrated fixtures and changelog staged diff SHA-256:
850e30e20689b6200fec3470dda8bdd67a69b99fa0379f188701aa4f25440924.

## Follow-up selection

UX65 selects the retained plan pace label finding as a separate local copy
candidate. It leaves capability naming and handoff behavior unchanged and
remains unqualified.
