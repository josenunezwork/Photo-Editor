# UX77 — Capability Dismissal Focus

Read AGENTS.md, PLAN.md, UX75–76 and the spec-authoring playbook first.
Start at clean b0fbdc97 in the attached agent-engine-ux worktree. Root is
the sole writer; GPT-6.1 Sol specialists review source only. The owner says
not to test until the end. Defer tests, quick/type/lint/docs/source checks,
builds, browsers, servers, smoke, installs and gates. Keep qualified main
b2ddd3c1 unchanged; this resumed candidate remains local/unqualified.

## Source evidence and goal

WorkspaceOverlays schedules a named capabilityBrowserButton focus request
after the capability browser closes without a selection. The actual browser
already renders shared Dialog, which schedules guarded unmount restoration.
The parent's focus registry protects typing and open nested layers, but
allows a handoff from ordinary buttons, radios and checkboxes. A newer
nontext focus choice after Close/Escape can therefore be overwritten by
the parent's callback even when the shared restore preserves it.

This is source-supported scheduling evidence, not native reproduction.
Give shared Dialog sole ownership of ordinary, unselected dismissal return.
Preserve a newer connected claimant and normal origin/canvas recovery.

## Suggested design and ownership

Remove only the !handoff named-return branch in
run/AgentRunWorkspaceOverlays.tsx. Correct the adjacent comment to state
that shared Dialog owns ordinary dismissal and an external route keeps its
chosen focus. Preserve the existing afterFrame thunk, delayed handoff-ref
read/clear, goalInput request, candidateGenerateButton request, stepsHost
request and external null result exactly. No new timer, hook, ref, focus
API, global primitive or generation fence.

Root owns that product file, a co-located actual-host focus fixture,
CHANGELOG, this spec/index, UX76 follow-up disposition and appended PLAN.
Workspace, capability browser, Dialog and focus registry remain inspected
seams only. The product edit is outside ADR 0068's seven large files.
Record any justified deviation here.

1. Preserve all selection-before-close routing: goal drafting, candidate,
   procedure/Steps and external Jobs. The ref still reads and clears inside
   the scheduled callback; this slice does not retire older selection frames.
2. Preserve ordinary return when focus is abandoned and current connected
   focus guarding. A positively focused reopened modal is a claimant.
   Do not claim close-frame cancellation or generation retirement.
3. Retain shared mount-time cold capture, remembered-menu-opener policy,
   disconnected-origin canvas fallback, StrictMode and preventScroll.
   Original-gesture attribution and competing menu/cold timing remain limits.
   Ordinary dismissal adopts shared preventScroll restoration without the
   removed registry request's implied nearest scroll. Native return-focus
   visibility after resizing/zoom remains deferred; do not claim scroll parity.
4. Preserve names, routes, lazy residency, touch targets, keyboard gates,
   data/Undo, consent/Stop, provider/resource boundaries and fixed limits.
   Discovery and navigation supply no execution or approval authority.

## Readers and deferred acceptance

Current Workspace capability cases cover goal drafting, candidate focus,
Output Assembly and Jobs. Browser acceptance observes selection before
close. stepsFromThePrompt pins the procedure route and stepsHost handoff.
Shared focus-hook/registry readers cover guards and restoration. Preserve
those seats and strings; bounded discovery indicates no name/class/SHA
migration for this deletion.

Prepare held-frame acceptance through actual conditional Overlays, its lazy
CapabilityBrowser, shared Dialog and real useFocusHandoffs/default scheduler.
Fixture children register presentation targets; this is not full Workspace
or editor execution proof. Honor browser opening-frame cancellation with
unique IDs and working cancelAnimationFrame; settle opening callbacks first.

Witness modal focus and pending close callbacks, then choose a newer nontext
control after Close/Escape and release callbacks. Spy on the old origin's
focus to detect attempted theft. A textbox alone would pass the baseline.
Include abandoned-focus normal recovery, different-origin reopening with
old callbacks held until the new modal owns focus, later own-origin return
and disconnected-origin canvas recovery. Retain meaningful actual enabled
selection controls and unchanged Workspace route readers. Dismissal invokes
no drafting, route, policy or candidate callback.

All prepared fixtures remain unrun. At the authorized end, run affected
Overlays/browser/Workspace/route/shared-focus acceptance and verify:quick,
then one shared frozen-tree gate under the qualified runtime and fixed
limits. Inspect native Close/Escape, immediate Tab/new-control choice,
rapid reopening, selection destinations, touch, cold loading/menu competition,
workspace removal, speech, narrow layout and zoom. No native timing, typing,
source/docs or emitted-fit result is claimed. UX42 had 0.29 kB Agent Run
headroom; current combined fit remains unknown.

Record exact source reviews, prepared unrun cases, changed paths and staged
product/changelog fingerprint. Commit locally with hooks bypassed under
the owner's deferral. UX43–77 remain unqualified until the authorized end
gate passes. UX76's separate strength-rail focus finding remains unselected.

## Local implementation and source review

The product removes only the unselected named-return branch and corrects
its adjacent comment. Delayed selection-ref read/clear, goal/candidate/
procedure requests and external null remain intact. Shared Dialog owns
ordinary dismissal. Its preventScroll policy has no implied nearest scroll;
native return-focus visibility remains deferred as source review identifies.

Six actual Overlays/browser/Dialog/registry cases are prepared and unrun:
Close with a newer button, Escape with a newer radio, body-to-origin recovery,
different-origin reopening and later own return, disconnected-origin canvas
recovery, and the real enabled candidate starter's route/session/focus
handoff. Unique held-frame IDs honor cancellation. Opening callbacks settle
before close assertions; reopening settles only its new opening batch before
releasing old callbacks. Modal/search, pending-frame, nontext claimant and
old-origin focus-spy witnesses are present. Dismissal checks every supplied
draft/route/policy/candidate callback stays untouched. Registered fixture
targets supply presentation proof only; full Workspace/editor proof is unrun.

Independent GPT-6.1 Sol architecture, product/accessibility and adversarial
actual-diff source reviews are CLEAR. No reader migration or necessary
correction is found. Existing selected-route and procedure source readers
remain unchanged. Shared primitives, browser, registry and Workspace have
no product diff. No design deviation is introduced; the scroll-policy
difference is explicitly admitted above.

Root owns WorkspaceOverlays.tsx, its new focus fixture and CHANGELOG;
records are this spec/index, UX76 follow-up and appended PLAN. No test,
quick/type/lint/docs/source check, build, browser, server, smoke, install or
gate ran. Native timing/traps/visibility, touch/speech, cold/menu behavior,
StrictMode, full route acceptance and fixed combined emitted fit remain
unverified. Commit locally with hooks bypassed under the owner's deferral;
main b2ddd3c1 stays unchanged and UX43–77 remain local/unqualified.

Staged product/changelog binary-diff SHA-256:
`4d180390bd7014694b4f5d8571632c76f237ad279f99d736b2f5899fca727948`

The fingerprint covers WorkspaceOverlays.tsx and CHANGELOG only; the
fixture and records are excluded. It identifies this reviewed local slice,
not qualification evidence.
