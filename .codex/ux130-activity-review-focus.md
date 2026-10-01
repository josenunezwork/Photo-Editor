# UX130 — Activity Review Focus

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md and
ux129-jobs-resume-evidence.md. Date: 2026-10-01.
Baseline: 74b63da4 in attached agent-intake-clarity, branch
codex/ux130-activity-review-focus. UX129 precedes this slice. UX128 has a
separate sole writer in agent-engine-ux; root integrates serially after source
review. Qualified main remains b2ddd3c1. Owner says “also dont test until end”.

## Evidence and bounded goal

ActivityPanel renders each section under a separate keyed parent. Runtime
render/evaluation settlement moves the same assignment key from Current Work
to Parked Work, or Needs Attention, while its exact Open Review target remains
enabled. ActivityCard therefore remounts its focused button. AskExperience
focus work handles body/presentation changes, not this same-route settlement.
The detached focused button is source evidence; native focus destination and
keyboard continuation have not been observed.

Retain keyboard continuity for this demonstrated Open Review transition while
preserving existing grouped sections, headings, order, visible copy, accessible
names, targets and Stop behavior. Do not treat completion as permission to focus.
Independent product discovery and architecture source design are GO.

## Ownership and suggested mechanism

One builder owns only:

- src/ui/automation/agentRun/creative/partner/activity/ActivityPanel.tsx
- src/ui/automation/agentRun/creative/partner/activity/ActivityCard.tsx

No host/runtime/projection change or required reader migration is identified.
Direct standalone Card callers may omit the private optional handoff channel.
Root owns records. No new cases/fixtures/assertions during testing deferral.

Suggested design; falsify its ordering through source reads and report deviations:

1. Panel owns one stable private ref with a live flag and nullable one-use
   request. No state, timer, frame, delayed replay or persistent button registry.
2. Card owns its Open Review button ref and layout effect. Departing cleanup
   captures only an enabled button that actually owns ownerDocument.activeElement.
   Record exact card key, review kind/id, origin, old section and original button.
3. Matching replacement Card layout setup supplies its actual button only for
   the same semantic target/origin and a different section. Compare scalar
   fields rather than freshly allocated review-object identity.
4. Surviving Panel runs an unconditional layout effect after child setups. Take
   and clear the request first. Require disconnected old origin, connected
   enabled matching replacement, no hidden/inert/aria-hidden ancestor, visible
   document and hasFocus(). Fresh active focus must be null, body or disconnected;
   every other connected owner wins. Focus synchronously with preventScroll.
5. Panel's mount-only layout cleanup marks the owner inactive and clears its
   request before descendant cleanup. Child cleanup respects that flag. Reject
   StrictMode replay with a still-connected origin, immutable same-section
   updates and unmatched requests; never retry on later app/window return.

The installed React 18 commit source supports Card layout destruction before
its descendant ref/DOM removal, new Card setup before Panel layout setup, and
whole-Panel cleanup before descendants. Parent update cleanup is too late to
capture old focus, so capture stays in Card. These are source assumptions to
preserve and later witness in native interaction, not runtime qualification.

Protect unrelated fields/buttons/modals, deliberate body navigation, window
focus, hidden navigation, removal/disabled review and unmount. Preserve exact
handlers, zero implicit action callbacks, grouping/copy/44px controls,
consent/Stop, resource accounting and fixed limits. No execution authority,
document/history, provider, storage or schema change. Rollback is source only.

## Deferred acceptance

```sh
npm test -- src/ui/automation/agentRun/creative/partner/activity/ActivityPanel.test.tsx src/ui/automation/agentRun/creative/partner/AskExperience.test.tsx
npm run verify:quick
npm run gate
```

At authorized end, prepare meaningful focused Open Review witnesses through
real held render/evaluation settlement: same key/target, distinct replacement
button, recovered focus, no action callbacks, and subsequent exact activation.
Exercise competing connected focus, deliberate body departure, unrelated card
movement, missing/changed target, disabled replacement, hidden/inert state,
unmount/StrictMode, document blur/hidden and no replay upon return. A jsdom
foreground stub proves only the guard contract. Native Tab order, scroll/focus
visibility, screen-reader response, typing/source/docs and fit remain unqualified.

No tests/checks/scanners/builds/browser/server/installs/gates now. Independent
actual-source architecture, adversarial, product/accessibility and reader review
precedes a coherent local commit. Main stays unchanged until an authorized shared
gate passes on the combined frozen tree; no publication in this resumed round.

## Outcome

One builder implements Panel/Card and returns ownership. Root corrects request
mutability and mount setup rearming, then accepts the architecture review's
Card-only StrictMode replay finding: replacement setup first discards its exact
connected-origin request, even when the surviving Panel is not replayed.
This prevents replay from retaining an old focus request for later regrouping
after deliberate body departure. The source delta adds 42 lines and removes
seven in two products. No reader migration, new cases/assertions/fixtures.

Final independent GPT-6.1 Sol architecture, adversarial, product/accessibility
and reader actual-source reviews are CLEAR on the amended tree. Grouping,
heading hierarchy, copy/names/descriptions, exact callbacks and Stop remain.
Native focus/removal, Card-only replay, later body departure, foreground and
keyboard acceptance are still unwritten/unrun, along with typing and fit.
This slice remains local/unqualified. Root serially imports source commit
96570816 into agent-engine-ux as 1f06b393a after UX128's fcfed31b and UX129's
f697a9d9. The product and shared records merge without further conflicts.
Main is unchanged and no publication occurs.

## Local commit receipt

Staged product/changelog binary-diff SHA-256:
bdb3489fbfe67fc90ba6280918d566420a39d313de0f8561679350b836fe05d5
(Panel, Card and CHANGELOG only). This is bookkeeping, not qualification.
Hooks are bypassed under the owner's testing deferral.
