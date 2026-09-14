# UI round 5 — finish what you start, or say why you cannot (2026-09-14)

## Read first

Read `AGENTS.md`, `PLAN.md`, `docs/agents/spec-authoring.md` and
`docs/agents/e2e-discipline.md`. The four preceding rounds are
`ux-20260912-editor-experience.md`, `ux2-20260912-workflow-clarity.md`,
`ux3-20260913-editor-chrome.md` and `ux4-20260914-name-the-thing.md`; read round 4's
Outcome before assuming any premise holds. ADR 0068 governs the seven large files: edits
inside them are fine, decomposition is never a goal.

## Baseline and request

The owner asked to keep improving the interface in a loop. The checkout starts clean on
`main` at `d355324d`, with round 4 landed and its gate green. Delivery is local; no push
or deployment is requested.

## Ground truth from the orchestrator's runtime tour

Measured on 2026-09-14 in the running app, Pro at 1280 × 720 with the bundled layered
sample — computed styles and observed behaviour, not source reading.

1. **The shipped scale.** Type: 12 px on 948 nodes, 11 px on 294, 10 px on 74, 9 px on 2,
   13 px on 1 — the last two are outliers, not steps. Padding: 8, 4, 12, 6, 10, then 22 px
   on four nodes, off the rhythm. Radius: 6 px on 274 nodes, 9999 px on 10, 2 px on 4.
   Seventy-five distinct rendered heights across the chrome.
2. **Motion is already coherent and is not a defect to hunt**: exactly one transition
   duration in use (0.15 s, 272 nodes) and exactly one named animation mounted. No lane
   proposes motion work.
3. **Progress is absent for sub-second work.** `editor.image.equalize` took 369 ms, during
   which the DOM mutated twice and no node ever carried `aria-busy`, `role="progressbar"`
   or any busy marker.
4. **Preferences** is 696 px tall in a 720 px viewport, holds 23 controls, and contains
   zero `<section>` elements — its groups are visual only.
5. **Zero page errors** across the tour.

Ten read-only Opus reviewers then surveyed progress and cancellation, the shipped scale,
the gated surfaces, the keyboard, touch and pen input, the Ask surfaces, colour
management, selections and layers each as a whole workflow, and re-screened round 4's
drops. They returned 63 proposals; a designer-judge screened and bucketed the survivors.

## Design brief (binding on every lane)


**Round 5: finish what you start, or say why you cannot — and never build a door that
opens one way.**  Rounds 3 and 4 fixed what the chrome *says* ("the chrome must not
lie"; "name the thing you are acting on"). Ten reviewers converged on something the
naming rounds could not reach: gestures the product **accepts but will not let the user
complete, stop, or understand**. A multi-file export closes every exit for forty seconds
and reports "Encoding…" with no count. Autopilot replaces the whole reviewed workspace
and renders no return; its uncertain outcome renders zero controls. "Close Ask" is a
second copy of the button beside it and closes nothing. The Clone Stamp on a tablet is a
tool that can never do anything, and each of its three refusals names a key the hardware
does not have. Twenty-one selection and mask commands grey out saying only "unavailable"
while their reasons sit computed one file away. Mask to Selection can replace your
selection with nothing and say nothing. Add Layer drops the new layer into a collapsed
group where no row exists to show it. A palm landing mid-stroke orphans the first
stroke's pixels beyond Undo. Shift+[ has been published in three documents and has never
once fired.  Three rules for every lane:  1. **Every accepted gesture has an ending the
user can reach.** If work takes longer than a moment, it says where it is and offers a
stop at the boundary where stopping is honest — the file, not the pixel. If a surface
can be entered, it renders its own exit in the seat the entry used. If a terminal state
offers no action, that is a bug in the *surface*, not a policy to preserve. 2. **A
refusal is an answer, not an absence.** A greyed control, a no-op press and a silent
wipe are all the same failure: the code knows the reason and throws it away. Reuse the
reason that already ships (`layerMaskCreateOptions`, `paletteDisabledReason`,
`geometryEditHistoryLabel`, `ASK_REFUSAL_COPY`) rather than inventing a second sentence
that can drift. 3. **A control must be reachable by the hand the device has.** A
keyboard-only gesture with no pointer route, a pointer-only reveal with no touch route,
a 32 px action on a coarse pointer, and a chord that the physical key never emits are
one defect class: the affordance exists in the design and not on the device.  G2 is
settled — one duration, one animation. **No lane proposes motion work.** G6 is binding:
a sentence that is false, a control that cannot be reached or read, a promise the code
does not keep, or a state with no way out. Taste does not ship this round.


## Coordination and constraints

Each lane runs in its own isolated worktree with cloned dependencies and the file ownership
below. Root owns this spec, its index, `CHANGELOG.md`, `docs/manual/*`, `PLAN.md`, serial
integration, the landing gate and browser verification.

1. Preserve what rounds 1–4 shipped unless a verified problem requires a bounded correction.
2. Retain theme tokens and every copy convention in `AGENTS.md`. No lane needs a token this
   round; a lane that thinks it does has a defect in its plan and must stop and report.
3. Keep document, history and resource semantics, command ids, consent and execution gates
   unchanged. Presentation grants no file, provider or agent authority. The Ask and
   Autopilot lane is bounded by ADR 0087 and the Creative Partner specs: consent, authority
   and execution fences are not its to change.
4. Do not alter image algorithms, dependency versions, npm scripts, lazy routing or bundle
   limits. Headroom at the round's base: install-precache 1099.55/1126 kB gzip, boot
   534.02/700, entry 205.05/340, non-Agent on demand 346.02/351.
5. One writer per checkout. `CanvasView.tsx` has exactly one writer — lane R5-I — and every
   other lane carries it in `forbiddenFiles`.
6. Lanes run scoped Vitest, scoped ESLint and `npm run typecheck`; they do not run
   Playwright. New browser specs are listed with `--list` and executed by root.
7. Root integrates serially, hunts cross-lane contradictions in a browser, then freezes
   executable source for the shared final checks.

## Selected implementation


### Lane R5-A — Gated surfaces tell the truth: hosted, Preferences, Studio (M)

Four independent single-file edits on the surfaces a user meets before the editor exists
(hosted boot, hosted error, Preferences, Creative Studio Brief). None of these files is
touched by any other lane, all four are S, and three are pure additive ARIA/markup with
no state change. Highest-value item in the round by a margin: a user who has just paid
Stripe and hits an access error is never told the payment went through.

- f3-hosted-error-drops-the-payment-notice: A paid-up user who hits an access error is
never told the payment went through.
- f3-hosted-gate-pending-announcement-is-aria-hidden: The hosted boot screen's only
announcement sits inside an aria-hidden container.
- f3-preferences-groups-are-visual-only: Preferences' four groups exist only as styled
text (ground truth G4).
- f3-studio-continue-blames-the-wrong-field: Creative Studio's Continue blames four
complete fields when the brand draft is the blocker.

Owns: `src/ui/hosted/HostedAccessGateImpl.tsx`, `src/ui/hosted/HostedAccessGate.tsx`,
`src/ui/hosted/HostedAccessGateImpl.test.tsx`,
`src/ui/hosted/HostedAccessGate.test.tsx`, `src/ui/dialogs/PreferencesDialog.tsx`,
`src/ui/dialogs/PreferencesDialog.actionTargets.test.tsx` and 2 more.

### Lane R5-B — Keys that were published but never fired (M)

Three defects that all live in two pure, heavily-tested library files
(src/lib/shell/keymap.ts, src/lib/command/commandAliases.ts) with no UI file between
them. Two are dead published bindings — a chord the physical key never emits, and a
plain-English query that ranks the wrong command first. The third is the highest-
frequency keyboard defect in the survey: clicking a layer row disarms Cmd+Z, Cmd+K and
Cmd+S until you click the canvas. No other lane writes either file.

- f4-hardness-keys-dead: Shift+[ and Shift+] never reach the hardness handler — three
documents publish a dead binding.
- f4-layers-row-focus-kills-global-chords: Clicking a layer row disarms Cmd+Z, Cmd+K and
every tool key until you click away.
- f4-and-joiner-queries-find-nothing: Typing “black and white” ranks Set Readable
Background first and never surfaces Black & White.

Owns: `src/lib/shell/keymap.ts`, `src/lib/shell/keymap.test.ts`,
`src/lib/command/commandAliases.ts`, `src/lib/command/commandAliases.test.ts`,
`src/lib/command/commandPalette.test.ts`.

### Lane R5-C — The menu bar answers: export you can stop, commands that say why, selections that are not wiped in silence (L)

Everything here needs src/ui/layout/MenuBar.tsx, the round's hardest single-writer
constraint, so it is one lane by necessity rather than topic. It is also the lane with
the round's highest-value item: a multi-file export closes every exit for up to forty
seconds and gives a flat 'Encoding…'. Four items share MenuBar.tsx, ExportDialog.tsx and
editorStore.ts. This is the one L lane; if the round is tight, the Cmd+V rider is the
first thing to cut.

- f1-export-batch-trap: A multi-file Export for Web cannot be stopped, shows no per-file
progress, and hides how many files were written.
- f8-1-grey-selection-commands-say-nothing: Twenty-one selection and mask commands go
grey saying only “unavailable”.
- f8-2-mask-to-selection-and-luminosity-fail-in-silence: Mask to Selection and
Luminosity can replace your selection with nothing and say nothing.
- f4-menubar-hardcoded-shortcut-and-reason: A Mac-only “Cmd+V” and a stray “Open a
document first.” bypass their shared sources.
- f7-deep-color-tooltip-breaks-adr-0017: The 16-bit TIFF tooltip claims the precision
ADR 0017 forbids claiming.

Owns: `src/ui/layout/MenuBar.tsx`, `src/ui/layout/MenuBar.test.tsx`,
`src/ui/layout/MenuBar.menuTreePin.test.tsx`,
`src/ui/layout/MenuBar.exportBatch.test.tsx`, `src/ui/dialogs/ExportDialog.tsx`,
`src/ui/dialogs/ExportDialog.test.tsx` and 5 more.

### Lane R5-D — The hand the device has: pointer sessions and the Clone Stamp on touch (L)

Two defects in the pointer layer, one of which is the only data-loss finding in the
survey. Both need src/ui/canvas/hooks/useCanvasInteraction.ts, which ADR 0068 protects
from decomposition but not from bounded edits; neither touches CanvasView.tsx. This lane
also claims ToolOptionsBar.tsx (single-writer) for the Clone control, which is why the
brush-tip and pill-vocabulary carry-forwards were dropped this round.

- F5-2: A second pointer landing mid-stroke orphans the first stroke's pixels and leaks
its backup.
- F5-1: Clone Stamp cannot be used without a keyboard, and its refusal names a key the
device does not have.
- e7-brush-tip-picker-a11y: The brush-tip picker never says which tip is chosen — not to
its own name, not to the list.

Owns: `src/ui/canvas/hooks/useCanvasInteraction.ts`,
`src/ui/canvas/hooks/useCanvasInteraction.secondPointer.test.ts`,
`src/ui/canvas/hooks/useCanvasInteraction.refusalHints.test.tsx`,
`src/ui/layout/ToolOptionsBar.tsx`, `src/ui/layout/ToolOptionsBar.test.tsx`,
`src/ui/layout/toolOptionsBarCopy.ts` and 2 more.

### Lane R5-E — The Layers panel says what a layer is and where it went (L)

Three defects in the layer model's naming and destination handling, all sharing
src/lib/layer/layerMeta.ts, so they cannot be split. Together they close the panel's
three blind spots: a shipping layer kind that has no name, a destination that swallows
what you put in it, and a control whose promise the compositor does not keep. This lane
owns LayersPanel.tsx; f4-layers-row-focus-kills-global-chords (lane R5-B) fixes the same
panel's keyboard behaviour WITHOUT touching this file — verify that at merge.

- f9-1-smart-object-has-no-name-in-the-stack: A Smart Object layer is called “Raster
layer” everywhere the Layers panel names it.
- f9-2-collapsed-group-swallows-the-new-layer: Add Layer and a drop “inside” put the
layer into a closed group, where no row exists to show it.
- f9-3-the-eye-is-open-on-a-layer-nothing-can-see: A layer inside a hidden or zero-
opacity group shows an open eye and a Hide tooltip for pixels that are not on screen.

Owns: `src/lib/layer/layerMeta.ts`, `src/lib/layer/layerMeta.test.ts`,
`src/lib/layer/layerStackSummary.ts`, `src/lib/layer/layerStackSummary.test.ts`,
`src/model/Document.ts`, `src/model/Document.test.ts` and 6 more.

### Lane R5-F — Ask and Autopilot: a real exit, a visible reason (M)

Four defects in the agent workspaces, each in a different file, three of them S. The two
headline items are the round's clearest one-way doors: a control named for ending Ask
that ends nothing, and an Autopilot posture with no return whose uncertain outcome
renders zero controls. No agent authority, consent model or command id moves; every
change is presentation or an existing store call.

- F6-1: “Close Ask” does not close Ask — it is a second copy of the button beside it.
- F6-2: Autopilot is a one-way door, and its uncertain outcome renders zero controls.
- F6-3: The sentence explaining a greyed-out automation mode is delivered to nobody.
- F6-4: Ask's short-viewport compaction hides the one sentence that says why Involvement
is locked.

Owns: `src/ui/automation/agentRun/creative/partner/AskHeader.tsx`,
`src/ui/automation/agentRun/creative/partner/AskHeader.test.tsx`,
`src/ui/automation/agentRun/creative/partner/askCopy.ts`,
`src/ui/automation/agentRun/creative/partner/host/CreativePartnerWorkspaceHost.tsx`, `sr
c/ui/automation/agentRun/creative/partner/host/CreativePartnerWorkspaceHost.test.tsx`,
`src/ui/automation/agentRun/creative/partner/AskInvolvementControl.tsx` and 5 more.

### Lane R5-G — Measurements name their scope: Channels and the Histogram (M)

Two untruthful claims on the panels a retoucher opens precisely because they want a
guarantee. Both are copy plus one registry membership; neither touches the engine. Small
lane, deliberately, because the first item's correctness depends on a tool-family
derivation that must not be hand-written — round 4's gate failure on a hand-written tool
set is the precedent.

- f7-channel-restriction-overclaim: Channels says every stroke is restricted; six raster
tools write all three channels anyway.
- f7-histogram-never-names-its-source: The Inspector Histogram never says it measures
one layer, not the image.

Owns: `src/model/toolRegistry.ts`, `src/model/toolRegistry.test.ts`,
`src/model/toolRegistry.contract.test.ts`, `src/ui/panels/ChannelsPanel.tsx`,
`src/ui/panels/ChannelsPanel.test.tsx`, `src/ui/panels/properties/ToneWidgets.tsx` and 1
more.

### Lane R5-H — The 44 px floor reaches every dialog action, and keys on the pointer (M)

One merged item and two riders, all about a control a hand can actually hit. The
CHANGELOG states, for the whole product, that dialog actions are at least 44 px below
768 px; the shipped constants that implement it are imported by NOTHING outside their
own test, so nineteen actions across seven files are still a hard 32 px, and the rule
keys on viewport width — which a tablet in landscape defeats. This lane owns
PropertiesPanel.tsx and the dialog primitives; it must not touch the panels' non-dialog
chrome.

- f2-dialog-actions-32px-on-phone + F5-6: Nineteen dialog actions are still 32 px on a
phone, and the floor is keyed to viewport width so a tablet loses it.
- F5-5: “Remove saved color” is invisible and 14 px on a coarse pointer.
- f8-3-save-selection-overwrites-in-silence: Save Selection… can destroy a stored
selection without saying so, and opens on the close button.

Owns: `src/ui/primitives/dialogLayout.tsx`, `src/ui/primitives/dialogLayout.test.ts`,
`src/ui/dialogs/dialogActionTargets.test.tsx`,
`src/ui/dialogs/dialogNameInputs.test.tsx`, `src/ui/dialogs/CloseDocumentDialog.tsx`,
`src/ui/dialogs/RecentFilesDialog.tsx` and 13 more.

### Lane R5-I — CanvasView: name the edit, announce the wait, and let a finger finish a crop (L)

Seven verified defects were dropped by the judge for one reason only: this round gave
CanvasView.tsx no writer. ADR 0068 forbids DECOMPOSING that file, never editing it, and
a single dedicated lane has no conflict to avoid — every other lane lists it as
forbidden. Round 4 ran exactly this lane and it merged clean. Two of the seven stay
deferred: the geometry busy signal needs a runtime measurement no lane can take, and the
guide-snap feedback needs useCanvasInteraction.ts, which lane R5-D owns.

- f1-geometry-names-the-thing: Crop, Rotate, Flip, Scale Image and Canvas Size all
report themselves as “Geometry change applied.”.
- F5-4: The only touch-reachable exit from a crop is a 28 px button.
- f1-busy-overlay-assistive: The canvas busy overlay is invisible to assistive
technology and to any harness: its live region is mounted already populated and nothing
carries aria-busy.
- E6-6 + E6-8: The inline text editor tells every user to press ⌘Enter, and the cheat
sheet never says what commits a path.
- E4-4: A refused save says nothing, and Save Project As calls a downloaded file "not
saved".

Owns: `src/ui/canvas/CanvasView.tsx`, `src/ui/canvas/geometryEditCopy.ts`,
`src/ui/canvas/geometryEditCopy.test.ts`, `src/ui/canvas/textEditCopy.ts`,
`src/ui/canvas/textEditCopy.test.ts`, `src/ui/canvas/hooks/useDocumentIO.ts` and 4 more.

### Integration order and the contradiction hunt

Merge serially: R5-G and R5-B first (they change registry and keymap facts other lanes
read), then R5-A, R5-E, R5-F, R5-D, R5-I, R5-H, and R5-C last, since it owns both
`MenuBar.tsx` and `editorStore.ts` and will absorb the most drift. Run `npm run
typecheck` and the merged lanes' focused tests between merges.

Then hunt in a browser: (1) the Clone Stamp's new pointer route against lane R5-I's crop
controls, since both change what a finger can finish; (2) a multi-file export stopped
mid-batch, confirming the count it reports matches the files on disk; (3) the Layers
panel after adding a layer to a collapsed group, with lane R5-E's eye state and lane
R5-G's channel claim both live; (4) Ask's close control and Autopilot's return path, at
1280 × 720 and at a short viewport; (5) every geometry command's toast naming itself;
(6) the 44 px floor on a coarse pointer against the dialogs lane R5-H did not own.


## Verification

On the integrated source run Node 24 `npm run verify`,
`npx vitest run --no-file-parallelism`, then the default and Agent Run Playwright suites
sequentially with `--workers=2`, then `vite-node scripts/check-bundle-budget.ts` against a
Node 24 build. Retire every lane worktree before the gate: `npm run verify` is plain
`eslint .`, and a worktree left on disk is now ignored by config but still costs a full
tree walk. Record exact totals, skips, exits, revisions, browser observations, scope
exclusions and remaining qualification limits. Evidence logs belong under
`/private/tmp/photo-ux5-evidence-20260914/`.
