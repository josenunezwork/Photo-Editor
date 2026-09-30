# UX73 — Shortcuts Opener Residency

Read AGENTS.md, PLAN.md, UX71–72 and the spec-authoring playbook first.
Start from clean 804d837f in the attached agent-engine-ux worktree. Root is
the sole writer; independent GPT-6.1 Sol source specialists are read-only.
The owner says not to test until the end. Defer all tests, quick/type/lint/
docs checks, builds, browsers, servers, smoke, installs and gates. Keep
qualified main b2ddd3c1 unchanged; this resumed candidate stays local.

## Source evidence and goal

The workspace always mounts AgentRunAuxiliaryRegions. That region mounts
the lazy AgentRunShortcutsDialog only when keyboard.shortcutsOpen is true,
but the dialog contains the only visible Keyboard Shortcuts opener.
The closed workspace therefore omits the button needed to discover its
keyboard help. Alt+K can open the sheet, whose hidden content documents
that chord. The direct dialog fixture always mounts the closed renderer
and conceals this production residency failure.

Make the existing opener available from the normal closed workspace and
keep the actual help sheet lazy. Preserve shortcut authority and focus
policy. Architecture, product and adversarial source design support the
bounded move; actual-diff review follows implementation.

## Suggested design and ownership

Move the existing button and Keyboard icon import into AuxiliaryRegions,
immediately before its existing conditional sheet. Bind expanded state and
the click to keyboard.shortcutsOpen/setShortcutsOpen. Remove the duplicate
button/icon from the dialog and update its ownership comment. Keep the
unchanged opener words/name and sheet title in the existing workspace copy
module beside shortcut copy; use those constants in affected readers.

Root owns run/AgentRunAuxiliaryRegions.tsx, run/AgentRunShortcutsDialog.tsx,
workspace/copy.ts, the existing dialog fixture, a co-located AuxiliaryRegions
fixture, CHANGELOG.md, this spec/index, UX71's follow-up status and appended
PLAN. No source move or other writer is authorized. Workspace is source
evidence only; these changes are outside ADR 0068's seven large files.

1. Preserve the button's complete visible label, accessible name, haspopup,
   expanded state, type, icon, classes and 44px minimum height. Opening only
   changes sheet state. No prepare, approval, consent, Stop or queued action.
2. Preserve the conditional lazy import and deferred surface. Keep groups,
   platform, keymap, resolver/typing/modal guards and close callback intact.
   Do not statically import the sheet renderer into the persistent host.
3. Preserve the sheet's existing focus capture/restoration. It captures the
   active control when the lazy sheet commits, before modal autofocus.
   If focus changes during a cold load, that newer control is captured.
   No original-gesture attribution or new focus API is implied.
4. The sheet's local unguarded frame restore overlaps the shared guarded
   Dialog restore. Preserve that existing policy here; retiring obsolete
   focus frames requires a separate bounded design and acceptance.
5. Preserve data/Undo, consent, Stop revocation, provider boundaries,
   resources, narration and fixed bundle limits. The icon becomes reachable
   with the normal Agent Run host; current emitted fit is unknown.

## Readers and deferred acceptance

The current exact opener readers are in the dialog fixture. Its renderer
cases should use an explicit external fixture opener, leaving row count,
platform/spoken chords, availability, complete description and both focus
restoration paths intact. Move residency/state assertions to a fixture
using actual AuxiliaryRegions, its conditional real lazy sheet and actual
useAgentRunKeyboard, with the workspace DOM boundary and handler spies.
Keep controlled dialog close-callback coverage. No source/class/SHA or
touch-consent pin migration is indicated by the bounded source inventory.

Prepare closed-host presence/no-sheet, pointer/Enter/Space open, positive
modal focus, Escape/Close removal, stable opener/expanded state and reopening.
Prepare Alt+K from another control and refusal from a text field. Assert
opening/closing/modal shortcut presses call no run handler; use an available ordinary
shortcut afterward as a positive control for the real resolver. Keep fixtures
prepared and unrun. No mocked dialog substitutes for the focus path.

At the authorized end, run affected dialog/host/hook acceptance and inspect
native pointer/touch/key activation, modal focus/return and spoken state.
Inspect cold loading with focus retained or moved before import resolution;
record mount-time attribution and the existing close-frame limitation. Inspect
narrow placement/zoom, then verify:quick and one shared frozen-tree gate under
the qualified runtime and fixed limits. UX42 retained only 0.29 kB Agent Run
headroom; no current emitted or native qualification is claimed.

Record actual-diff source reviews, migrated/prepared unrun acceptance,
changed files and staged product/changelog fingerprint. Commit locally with
hooks bypassed under the owner's testing deferral. Qualified main stays
unchanged until the authorized combined end gate passes. Record justified
implementation deviations here.

## Local implementation and source review

The root implements the existing opener in AuxiliaryRegions before its
unchanged conditional sheet and removes the renderer's duplicate control.
Three unchanged strings live in the existing workspace copy module. The
sheet's rows, close callback, conditional import, focus effects and keymap
remain unchanged. No implementation deviation is required.

Six actual-host/hook/lazy-sheet cases are prepared: closed presence,
click/Enter/Space activation, Alt+K from another control and text-field
refusal followed by an explicit gesture. Activation cases witness modal
focus, retained opener identity, expanded state, closing and reopening.
Modal Alt+P refusal precedes an available outside Alt+P invocation, so the
prepared resolver witness has a positive control. Eleven renderer cases
retain row/platform/availability and restoration coverage with an explicit
external fixture opener; controlled close remains host-owned. All are unrun.

Independent GPT-6.1 Sol architecture, product and adversarial actual-diff
source reviews are CLEAR. They report no additional reader migration or
necessary correction. This supplies source clearance only. No cold-import
hold fixture is added; native focus, pointer/touch/key activation, spoken
state, cold loading, overlapping restores, narrow/zoomed placement, typing,
source/docs guards and fixed emitted fit remain unverified. No tests,
checks, builds, browsers, installs or gates run. UX43–73 remain local and
unqualified; qualified main b2ddd3c1 stays unchanged. The local commit
bypasses hooks under the owner's testing deferral.

Staged product/changelog binary-diff SHA-256:
`450511adf0dd31aa83ed5df9863e5dd7f32064f5028209c2106daacdfc892387`.
The fingerprint covers the three product files and CHANGELOG only; fixtures
and records are excluded. It identifies the reviewed local slice, not
qualification evidence.

## Follow-up selection

UX75 selects the overlapping close-frame restore as a separate bounded
source candidate: retire the sheet-local owner and retain shared Dialog's
current-focus guard. Its acceptance remains unrun and its candidate is
local/unqualified; UX73's opener residency and cold mount-time attribution
remain intact.
