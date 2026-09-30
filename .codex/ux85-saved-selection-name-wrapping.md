# UX85 — Saved Selection Name Wrapping

Read AGENTS.md, PLAN.md, UX84 and docs/agents/spec-authoring.md first.
Start at clean fef0708c in the attached agent-engine-ux worktree. Root is
the sole writer; GPT-6.1 Sol specialists independently review source.
The owner defers tests until the end: run no tests, quick/type/lint/docs/
source checks, builds, browsers/servers/smoke, installs or gates. Keep qualified
main b2ddd3c1 unchanged and this resumed candidate local/unqualified.

## Evidence and goal

UX84 retains a saved-selection name containment finding. Fresh source review
confirms Save Selection reaches saveActiveSelection and name normalization,
which permits an unbroken 64-character name. GoalComposer subscribes to the
current document's saved selections. A settled canonical slot goal renders
the exact current name, selection summary and policy guidance in its AX14
binding row. The row has typography only; its existing min-w-0 parent allows
shrinking but supplies no breaks inside the name. Such a token can exceed a
narrow column. This is source evidence, not native reproduction.

Let the complete current name wrap within the advisory column. Independent
GPT-6.1 Sol architecture, product and adversarial designs are GO.

## Suggested design, constraints and ownership

Add only the existing [overflow-wrap:anywhere] utility to the binding list
item. It supplies emergency breaks and reduces grid min-content width.
Record justified deviations here.

1. Preserve admitted names, curly quotes, selection summaries, guidance,
   order, keys, data attributes and bound/empty/unproven/absent branches.
2. Preserve normalization and name/count/resource bounds, the current-document
   subscription, delete/renumber updates, settled-goal debounce and run policy.
3. Preserve other classes, structure, conditional height, live-region ownership,
   controls, focus, preparation and consent. Add no wrapper, hook or handler.
4. Preserve data/Undo, Stop, provider/recipient boundaries, resource accounting,
   lazy residency and fixed limits. Add no dependency, module or authority.
5. Root owns GoalComposer.tsx, CHANGELOG, this spec/index, UX84's follow-up
   disposition and appended PLAN. Model/store/parser/callers and all fixtures
   remain inspected seams. Specialists own no edits.

## Deferred acceptance and report

No affected class/source/SHA/name reader is identified. Preserve existing
AX14 real-store park/readout cases for current names, delete/renumber, empty
slots, unproven goals and no named slot, unchanged and unrun. Add no fixture
or class-mirror test for this reversible style fix. At the authorized end,
save a selection with a valid 64-character unbroken name and inspect real
intake at narrow widths and zoom. Full name, quotes, summary and guidance
must remain readable within the column. Check short names, multiple slots,
live updates, goal editing/clearing, keyboard/focus/speech and preparation.

```sh
npm test -- src/ui/automation/agentRun/workspace/GoalComposer.test.tsx src/lib/automation/agent/selection/agentRegionBriefBinding.test.ts src/ui/automation/agentRun/run/AgentRunIntakeRegion.test.tsx
npm run verify:quick
npm run gate
```

Use UX42's qualified runtime and one shared gate on the frozen combined tree.
The gate owns full verify/build/unit/default and Agent Run browser/census/
budget acceptance. Native containment, utility emission, typing/source/docs
and combined emitted fit remain unknown; prior Agent Run headroom was 0.29 kB.
Increase no budget. Record actual-diff reviews, unchanged readers, unrun
acceptance and staged product/changelog fingerprint. Commit locally with hooks
bypassed under the owner's deferral; UX43–85 remain local/unqualified.

## Local implementation and source review

The sole product change adds [overflow-wrap:anywhere] to the existing binding
list item. Complete current names, quotes, summaries, guidance, keys, state
attributes/branches, other classes, structure, live subscription/renumbering,
debounce, live-region ownership, focus and callbacks remain unchanged.
Normalization, name/resource bounds, policy and execution are untouched.

Independent GPT-6.1 Sol architecture, product/accessibility and adversarial
actual-diff source reviews are CLEAR. No reader migration or design deviation
is needed. UX84's retained finding is selected; its continuation product
remains unchanged. Root alone changes the owned source/changelog and records.
Existing AX14 semantic fixtures remain unchanged and unrun.

No test, quick/type/lint/docs/source check, build, browser/server/smoke,
install or gate ran. Native near-cap name containment at narrow widths/zoom,
vertical scrolling, multiple slots, live updates, goal editing/clearing,
keyboard/actions, focus visibility, speech, utility emission, typing/source/
docs and fixed combined emitted fit remain unverified. Commit locally with
hooks bypassed under the owner's deferral; qualified main b2ddd3c1 stays
unchanged. UX43–85 remain local/unqualified until one authorized shared gate
passes on the frozen combined tree.

Staged product/changelog binary-diff SHA-256:
`3ddb1557d88bd938da6d19c08a35caa6aec9b8eeda94e32a45e7e3f04e0fbbb1`

The fingerprint covers GoalComposer.tsx and CHANGELOG only; records are
excluded. It identifies this reviewed local slice, not qualification.
