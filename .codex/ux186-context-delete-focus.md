# UX186 — Context Delete Focus

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md and
ux168-confirmed-context-draft-consumption.md. Date: 2026-10-01. Engine baseline
92ca0c88f8e820beef58b882f34899885a5d2cfd; qualified main b2ddd3c1 stays fixed.
All executable acceptance and new test material remain owner-deferred.

## Evidence and goal

ContextRecordCard (:41) invokes canonical Delete through the Adapter (:499).
Native verified deletion waits for the IndexedDB transaction, refreshes inventory
and finishes busy before its Boolean promise resolves (projectContextController
write/delete). The keyed card then disappears. A keyboard-focused Delete has no
replacement destination; Ask's heading focus reacts to body/presentation changes,
not removal of this card. Browser focus loss is inferred from DOM removal, not
observed natively. The goal is one guarded handoff to existing Refresh Context
after acknowledged removal, as far as committed presentation permits.

Independent architecture, adversarial/readers and matching UX discovery support
the revised three-product design. This revisits the deliberately unimplemented
future design recorded after UX185, reducing four new refs to three by reusing
the existing exact committed draftLifetimeRef. Native timing/fit remains unmeasured.

## Ownership and suggested contract

Sole GPT-6.1 Sol writer owns these three products in the isolated intake checkout,
on a fresh branch from the final indexed engine SHA supplied by root:
src/ui/automation/agentRun/creative/partner/context/contextPresentationTypes.ts,
ContextRecordCard.tsx and ProjectContextWorkspaceAdapter.tsx. AskContextPanel
already forwards the callback type and is not owned. Root owns engine records and
the disjoint UX187 Jobs source. Explicit writer return precedes actual independent
architecture/adversarial/readers/matching UX review and serial local integration.
Final indexed three-role confirmations must be recorded before source assignment.

1. Add a presentation-only optional second onDelete argument containing the exact
   HTMLButtonElement trigger and literal detail 0. Only enabled detail-zero activation
   whose trigger owns document.activeElement supplies it. Pointer/unfocused paths
   retain exactly onDelete(dependency), not a second undefined argument. Retain no
   React event; detail zero does not claim trusted native input.
2. Add root/Refresh/request refs and one harmless completion render tick. Reuse the
   exact existing draftLifetimeRef token without changing its effect/dependencies
   or retireDraftRequests. Before each Delete retire any older focus request. Capture
   controller, construction-bound project ID, committed lifetime, root/document,
   trigger and dependency scalars before the single canonical call. Claim requires
   connected visible root and enabled focused trigger within it. Invalid/missing
   activation still invokes identical durable Delete.
3. After existing lifetime layout setup, one listener layout effect captures its
   exact token, root/document and window, dependent on controller/projectId. Bind
   document focusin/pointerdown/keydown/wheel capture, visibilitychange and window
   blur. Newer connected non-body/non-html focus, later gestures, document hide or
   window blur retire permanently. Initiating events precede creation in click.
   Cleanup clears only requests carrying that exact lifetime before unbinding.
4. Literal true may mark only the exact still-pending current request ready and
   increment the tick. False/rejection clears only that request. Retired completions
   cannot reinsert it; no focus or form writes in promise continuation.
5. A second layout effect runs every commit. Retire pending or ready requests first
   on lifetime/controller/project/root/document mismatch, disconnected/hidden/inert/
   aria-hidden ancestry, absent root client rects or inactive document. Otherwise
   pending survives ordinary busy/inventory commits. Once ready, consume the slot
   BEFORE final checks. Require controller.getSnapshot() === rendered state, matching
   state.project.id and ready inventory.projectId, busy false, and no inventory record
   with captured record.id AND payload.kind, regardless of revision. Require detached
   origin, same-root/document visible connected enabled Refresh, fresh body/null focus.
   Any ready failure permanently declines. Ordinary focus() once invokes no action,
   allows scrolling to reveal its target and makes no trailing request write/retry.
6. Current Host body/presentation rebuilds slots.context; Hub/Zen active changes pass
   through Shell → Host; Mount/SelectedProject/Adapter remain unmemoized. Legacy
   unmounts/disposes; passive inert/aria-hidden is paired with synchronous Frame hidden.
   Every actual native hide commits through Adapter and permanently retires requests.
   No observer/new foreground prop/polling. Independent ancestor mutation or future
   memoization requires renewed review; do not claim arbitrary visibility coverage.
7. Preserve UX183 Inspect feedback reset, controlled/standalone drafts, canonical
   delete/revision/preview/inclusion rules, consent, Stop, Undo, providers, resources,
   accounting and limits. No new control/copy/schema/persistence/API authority/import
   edge. Private optional UI callback typing is the sole contract extension.
8. No tests/readers/config/scripts edits or new cases/assertions/fixtures. No tests,
   checks/scanners/diff-check/type/lint/docs/build/browser/server/install/gates. A
   falsified premise or required migration stops writer and returns ownership; root
   records dated DEVIATION before corrective reliance and obtains renewed review.

Suggested implementation can vary only with recorded evidence. Cost: three new
refs (four used including existing lifetime), one tick, two layouts, six bindings;
estimated 90–130 added lines, emitted cost unmeasured. Existing unfocused Card reader
AskContextPanel.test.tsx:48 retains exact one-argument expectation; no mandatory
migration identified. Rollback removes presentation handoff without data repair.

## Deferred acceptance and report

Unwritten/unrun: native keyboard/assistive activation and pointer fallback, disabled
origin focus loss, held true/false/rejected Delete, ready committed inventory, same
kind/id replacement, offscreen scrolling, newer focus/gesture then removal, hidden
→ shown, document/window loss, controller/project replacement, unmount/Strict replay,
reentry from focus, typing/speech/layout and emitted/type compatibility. Canonical
preview destruction/preservation and all earlier draft witnesses remain deferred.
Owner-authorized shared frozen end gate includes typecheck/build/vitest/both
Playwright suites/automation/artifact/docs and current AGENTS requirements.

Report complete diff/cost, indexed and actual dispositions, deviations/migrations,
exact branch/commit and writer return, unchanged data/lifetime behavior and unrun
native witnesses. This is local source completion, never qualification/publication.

## Final indexed design review

Indexed 1dc3058f receives adversarial/readers and matching UX GO; architecture GO
identifies one missing prerequisite filename. Root corrects only that reference in
f244430d, then receives corrected final architecture GO. Mechanism is unchanged;
no mandatory reader migration or factual implementation deviation. All three final
confirmations are recorded before isolated writer assignment.

## Returned source and review correction

Sole Sol-6.1 writer explicitly returns isolated ownership at 09ca0126 with only
three products +107/−6. Root reads the full diff. Architecture/adversarial/readers/
matching UX first actual review requires one implementation correction: focusin
must not exempt the original connected trigger. The initiating focus precedes claim;
any later connected non-body/non-html focus retires it. Root records this before
removing that exemption and its unused request local. No indexed factual premise
is falsified or authority expanded; the original contract remains unchanged.

Actual refinement retains only copied id/kind for the absence predicate, while the
full dependency reaches unchanged canonical revision/digest validation. Exact-slot
completion is protected by synchronous lifetime/listener cleanup plus every-commit
incoming scope fences; no additional completion framework is required. No mandatory
reader migration. Corrected actual source review precedes local source commit.

## Corrected actual source checkpoint

Root removes only the listener exemption and unused local. Corrected frozen delta
is three products +106/−6 (Card +7/−1, Adapter +98/−4, types +1/−1).
Independent architecture/adversarial/readers/matching UX corrected-source reviews
are CLEAR without further correction or mandatory migration. Three refs, reused
unchanged lifetime, tick, two layouts/six bindings, visibility predicate and one-use
Refresh focus match the indexed contract. Exact-slot completion is protected by
synchronous cleanup; ready consumption checks fresh snapshot and kind/id absence.
No new control/copy/storage/authority/resource limit. Root records/commits locally;
all native/type/emitted/shared qualification above remains owner-deferred.
