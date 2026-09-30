# UX75 — Shortcuts Focus Return

Read AGENTS.md, PLAN.md, UX73–74 and the spec-authoring playbook first.
Start from clean 29927e55 in the attached agent-engine-ux worktree. Root is
the sole writer; independent GPT-6.1 Sol specialists read source only.
The owner says not to test until the end. Defer all tests, quick/type/lint/
docs checks, builds, browsers, servers, smoke, installs and gates. Keep
qualified main b2ddd3c1 unchanged; this resumed candidate remains local.

## Source evidence and goal

AgentRunShortcutsDialog captures an opener and schedules local frame
restoration on controlled close or unmount. That callback checks only
target.isConnected before focusing it. Its existing shared Dialog also
captures/restores focus through useDialogFocusRestore, whose frame reads
fresh activeElement and preserves another connected focus owner. The local
callback defeats that guard after a newer user focus choice or reopening.
This is source-supported scheduling evidence, not native reproduction.

Use the shared Dialog as the sheet's sole restoration owner. Preserve normal
opener/Alt+K-origin return when focus is abandoned, and preserve a newer
connected control or positively focused reopened modal.

## Suggested design and ownership

Remove the complete sheet-local restoration block: restoreRef, openRef,
restoreFocus, layout effect and unmount effect. Reduce its React import
to useMemo. Retain the existing Dialog props, live rows, conditional lazy
host, keyboard hook and callbacks. Shared Dialog already captures before
passive autofocus, restores controlled close and conditional unmount,
preserves StrictMode capture, guards current focus and supplies the existing
canvas fallback when the origin disappears. No new focus API or timer.

Root owns run/AgentRunShortcutsDialog.tsx, meaningful acceptance additions
in its existing fixture and AgentRunAuxiliaryRegions.test.tsx, CHANGELOG,
this spec/index, UX73 follow-up status and appended PLAN. Shared Dialog,
useDialogFocusRestore, the host/hook and Workspace remain source evidence
only. The product edit stays outside ADR 0068's seven large files.

1. Preserve native Close/Escape and controlled onOpenChange ownership.
   Keep both resident open-to-closed and actual conditional-unmount paths.
2. Preserve focus that a newer connected control claims before the frame.
   Positively focused reopened modal content is a claimant too. Shared
   guard-based suppression is not frame cancellation or generation fencing;
   no obsolete-frame retirement guarantee is introduced.
3. Retain shared mount-time capture after cold import and its existing menu
   opener policy. This slice does not store original-gesture attribution.
   Native cold-loading and competing remembered-opener behavior remain
   deferred acceptance, not new guarantees.
4. Preserve normal origin return, disconnected-origin canvas fallback,
   StrictMode behavior, preventScroll and native focus-ring styling. No
   programmatic execution, consent, queued action or new live announcement.
5. Preserve names, row/chord availability, modal/typing gates, lazy routing,
   data/Undo, Stop revocation, providers, resources and fixed bundle limits.

## Readers and deferred acceptance

Source inventory names the existing eleven renderer cases, six real host/
hook/conditional-sheet cases, shared Dialog focus fixture and keyboard-hook
acceptance. No exact-name/class/source SHA, touch-consent or current live
evaluator migration is indicated. Help-menu shortcuts refer to a separate
editor dialog. Keep existing readers and public props unchanged.

Prepare held animation-frame acceptance through actual Dialog rendering.
For resident controlled close, establish modal focus, close, select a newer
field and release pending restore callbacks; preserve the field. Through
the real Auxiliary host and keyboard hook, prepare newer-field preservation
after Close under ordinary and StrictMode mounts, Alt+K/Escape preservation,
dropped-focus opener recovery, close/reopen with a different origin before
releasing old callbacks, and disconnected-origin canvas recovery. Witness
pending frames and positive modal/current-control focus. Spy on old-origin
focus during replacement to catch attempted theft even if the modal trap
subsequently corrects it. Use normal recovery and existing outside Alt+P
as positive controls; assert help interactions call no run handler.

Keep fixtures prepared and unrun. Held callbacks exercise the scheduling
boundary in a DOM fixture; they do not prove native frame order, animations,
traps or cold lazy import. Do not add frame-count/removed-symbol assertions.

At the authorized end, run affected renderer/host/shared-focus/keyboard
acceptance, verify:quick and one frozen combined-tree gate under the qualified
runtime and unchanged budgets. Inspect Close/Escape, Tab immediately after
closing, rapid reopening, touch, workspace removal, cold loading with focus
retained or moved, speech, narrow layout and zoom. No native or emitted-fit
qualification is claimed; UX42 retained only 0.29 kB Agent Run headroom.

Record actual-diff source review, prepared unrun acceptance, changed files
and staged product/changelog fingerprint. Commit locally with hooks bypassed
under the owner's testing deferral. Record justified deviations here;
UX43–75 remain unqualified until the authorized end gate passes.

## Local implementation and source review

AgentRunShortcutsDialog removes the complete local capture/restore block
and retains useMemo and its existing Dialog rendering. Shared Dialog is
the sole restoration owner. No shared primitive, host, keyboard hook,
Workspace, public prop, name, row, chord or authority seam changes.

Seven new cases are prepared and unrun: one resident controlled-close
case and six actual Auxiliary host cases, including ordinary/StrictMode
Close, Alt+K/Escape, positive opener recovery, reopening from a different
origin and disconnected-origin canvas recovery. Each establishes actual
modal focus and pending restoration; replacement cases establish the new
focus claimant and spy on the old origin. Reopening releases only the
old batch before verifying the replacement's later return. Existing
no-run-handler assertions and the outside Alt+P positive control remain.
The renderer and host now contain twelve cases each, all unrun here.

Independent GPT-6.1 Sol architecture, product/accessibility and adversarial
actual-diff source reviews are CLEAR; no necessary correction is found.
This is source clearance only. No test, type/lint/docs/source check,
build, browser, server, smoke, install or landing gate ran. Native frame
order, modal traps, StrictMode scheduling, cold loading, remembered-opener
competition, touch/speech, narrow/zoomed layout and combined emitted fit
remain unverified. Current-focus guarding does not cancel obsolete frames
or add original-gesture attribution. No design deviation is introduced.

Root owns the product file, two fixture additions and CHANGELOG; records
are this spec, its index, UX73 follow-up and appended PLAN. Commit locally
with hooks bypassed under the owner's testing deferral. Qualified main
b2ddd3c1 stays unchanged; UX43–75 remain local/unqualified.

Staged product/changelog binary-diff SHA-256:
`b3c09aee8755d1ba204a1553d0364491b1cef0bdfb6ab27f8777baa75f60f6c2`

The fingerprint covers AgentRunShortcutsDialog.tsx and CHANGELOG only;
fixtures and records are excluded. It identifies this reviewed local
slice and supplies no qualification evidence.
