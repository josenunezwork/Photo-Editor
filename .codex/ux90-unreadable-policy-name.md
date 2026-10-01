# UX90 — Unreadable Policy Name

Read AGENTS.md, PLAN.md, UX89 and docs/agents/spec-authoring.md first.
Start at clean a87a19bb in the attached agent-engine-ux worktree. Root is the
sole writer; independent GPT-6.1 Sol specialists read source. The owner defers
testing until the end: run no tests, quick/type/lint/docs/source checks,
builds, browsers/servers/smoke, installs or gates. Keep qualified main b2ddd3c1
unchanged and this resumed round local/unqualified.

## Evidence and goal

UX89 retains the policy opener mismatch. AgentRunReferenceDisclosures gives
its Agent Operation Policy button an ariaLabel naming tightened counts even
while its visible detail says “Unreadable · reviewing everything”. The shared
AgentRunHeaderDisclosure applies that aria-label, so the visible warning is
absent from its accessible name. This is source evidence, not observed speech.

loadAgentOperationPolicyV1 reaches unreadable through unavailable/throwing
storage or malformed stored policy without writing it. useAgentOperationPolicy
deliberately projects catalog-default counts while preserving the unreadable
resolution and ref. Workspace passes both that summary and the unreadable
flag. The count name can therefore report zero tightened classes while the
policy evaluator independently requires review for every class.

Make the opener's unreadable name carry the existing visible warning. Preserve
ready names, visible text, editor handoff and all policy authority.

## Suggested design, constraints and ownership

Extract the exact visible warning to AGENT_OPERATION_POLICY_UNREADABLE_DETAIL_COPY
beside the existing degraded-policy copy in workspace/copy.ts. Import it in
AgentRunWorkspaceHeader; use it for the unreadable detail and condition the
name to `Agent Operation Policy: ${constant}` only when unreadable. Retain the
ready count expression verbatim. Record justified deviations here.

1. Preserve the visible warning/title, all ready names/details/counts, classes,
   markup, order, touch targets, popup/expanded attributes and direct callback.
2. Add no state, hook, effect, alert, focus scheduling or shared disclosure API.
   Keep warning words in one copy source and preserve the existing name prefix.
3. Leave projection defaults, resolution/ref, storage, failed-write guards,
   policy evaluation, consent/Stop, data/Undo, provider/recipient, resource
   accounting and fixed limits unchanged. The name is presentation only.
4. Root owns run/AgentRunWorkspaceHeader.tsx, workspace/copy.ts, the existing
   Workspace failed-repair case, CHANGELOG, this spec/index, appended PLAN and
   UX89's retained-finding disposition. The hook, policy/storage/evaluator,
   production mount, primitive and other readers stay unchanged.

## Readers and prepared acceptance

Independent GPT-6.1 Sol architecture, adversarial and product designs are GO.
Four baseline Workspace readers use /^Agent Operation Policy:/; preserve that
prefix. The selected case gains the exact name; the other three retain their
prefix queries.
The generic HeaderControls fixture supplies its own ready label. Region
membership observes mount/order. No exact unreadable-name, source/SHA, class,
copy-table or chunk-pin migration is identified. No source move, command,
dependency or authority is introduced.

Extend the existing corrupt-policy/failed-repair Workspace case. Import the
warning constant and query the actual opener by its full computed unreadable
name before opening; require exact visible warning, dialog popup and collapsed
semantics, with no provider turn or local execution from render/query. Keep
real corrupt storage, policy hook, opening gesture, failing write, unreadable
notices and unchanged-storage assertions. Close through the existing Escape
path and require the same connected opener's full name/warning and collapsed
state to remain, with zero execution. Add no case, fixture file, dependency or
style assertion. Its provider/executor seams are mocked; it is a mounted
production presentation witness, not native speech or runtime qualification.
Existing ready controls, hook reset/projection and policy evaluation fixtures
remain unchanged and unrun. The ready name expression remains source-identical.

```sh
npm test -- src/ui/automation/agentRun/AgentRunWorkspace.test.tsx src/ui/automation/agentRun/run/AgentRunWorkspaceHeader.test.tsx src/ui/automation/agentRun/run/AgentRunHeaderControls.test.tsx src/ui/automation/agentRun/hooks/useAgentOperationPolicy.test.ts
npm run verify:quick
npm run gate
```

At the authorized end, inspect focused unreadable/ready name transitions,
native announcement/punctuation/verbosity, Tab/Shift+Tab and Enter/Space,
modal Escape/focus return, actual failed/successful repair/reset, retained
storage, touch/narrow/zoom and focus visibility. Use UX42's qualified runtime
and one shared gate on the frozen combined tree, covering verify/build/unit/
default and Agent Run browser/census/budgets. Prior Agent Run headroom was
0.29 kB; combined emitted fit remains unknown. Increase no budget. Record
source reviews, unrun acceptance and product/changelog staged fingerprint;
commit locally with hooks bypassed under the owner's deferral.

## Limits

This does not change policy defaults, repair behavior or execution admission.
Native speech, dialog/focus behavior, actual repair/reset, typing/source/docs
and fixed emitted fit remain unverified. UX43–90 remain local/unqualified.
UX89's separate automatic source fallback prose finding remains for fresh
evidence review; no source-selector change is included.

## Implemented outcome and source review

One copy constant preserves the exact warning and supplies both the visible
unreadable detail and its accessible name. The ready count expression remains
source-identical. The prefix, props, names/details in ready state, markup,
classes, order, popup/expanded semantics, direct opener and focus stay intact.
The copy module is already reachable through GoalComposer and Workspace;
no new lazy entry or dependency is added. Policy resolution/ref/defaults,
storage/evaluation, failed-write guards, data/Undo, consent/Stop, provider/
resource boundaries and fixed limits stay unchanged. No design deviation or
source/SHA/chunk migration is needed.

The existing Workspace failed-repair case gains an actual computed-role
query for the full warning name and a scoped exact visible warning query,
popup/collapsed semantics and zero provider/local execution before its
gesture. Real corrupt storage still drives the actual hook and production
mount. The original opening, failed write, unreadable notices and untouched
storage assertions remain. Escape uses the actual policy editor/shared Radix
dialog dismissal seam, after which the fixture requires the same connected
opener, full warning name/detail, collapsed state and zero execution. It
adds no case, fixture file, dependency or style assertion. Provider/executor
ports remain mocked; native speech/focus is not asserted.

Independent GPT-6.1 Sol architecture, adversarial and product/accessibility
actual-diff source reviews are CLEAR, with no product or fixture correction.
An architecture record refinement is applied: four baseline prefix queries
become this exact-name case plus three unchanged prefix queries. Other name,
region-placement and copy section-map readers remain compatible. All reviews
read source and change no files. This is source clearance, not qualification.
UX89's selected retained finding is documented; its product is unchanged.

All prepared and retained acceptance stays unrun. Native unreadable/ready name
updates, speech/punctuation/verbosity, keyboard activation and modal focus
return, actual failed/successful repair/reset and storage, touch/narrow/zoom,
typing/source/docs and fixed combined emitted fit remain unverified.
Qualified main stays b2ddd3c1; UX43–90 stay local/unqualified. No test, check,
build, browser, install or gate ran. Automatic source fallback prose remains
outside this slice for fresh evidence review.

## Local commit receipt

Staged product/changelog binary-diff SHA-256:
887951f8ef926bed3c63fa2d153a0b07afa707e3f9b8cfac00dd32ad3df373da
(run/AgentRunWorkspaceHeader.tsx, workspace/copy.ts and CHANGELOG.md only;
prepared fixture and planning records excluded). This is bookkeeping, not
qualification. Commit with hooks bypassed for this invocation under the
owner's deferral.

> **Follow-up disposition (2026-09-30):** UX91 selects the retained automatic
> source prose as a bounded clarity change. Fresh review confirms that the old
> conditional sentence correctly describes unlocked defaulting; current
> readiness can change independently of a live run's retained source. UX91
> mirrors the displayed source label and preserves selection, locking and
> detailed provider copy. UX90's policy product remains unchanged. Both slices
> remain local/unqualified with all acceptance deferred.
