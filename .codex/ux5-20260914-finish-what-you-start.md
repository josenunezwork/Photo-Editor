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

## Outcome

All nine lanes shipped the items they were briefed, with 42 dated deviations recorded
below. Root merged them serially in the order this spec set, with zero conflicts, applied
the cross-lane edits three lanes had to leave to a file they did not own, ran the
six-point browser contradiction hunt, fixed what that hunt found, and landed the round on
`main`.

### The cross-lane edits root applied

Three lanes finished a chain that was inert until one line moved in a sibling's file, and
each said so rather than reaching across the boundary:

- `MenuBar.tsx` dropped the refusal reporter on the way to `saveProject`. A function of
  fewer parameters is assignable, so the whole chain type-checked while staying dead, and
  every Save Project As refusal fell back to the generic sentence — including a file the
  browser had already downloaded. R5-I found it; R5-C owned the file.
- The cheat sheet's Enter row named a crop and a transform. `useCanvasInteraction`
  commits a pen path on Enter too, and the Esc row one line below already said so. R5-I
  found it; R5-B owned the file. Verified against the handler before the row moved, and
  the manual's mirrored row moved with it.
- Save Selection's load and delete modes had no name field, so `initialFocusRef` fell
  through to `undefined` and Radix went back to the header close button. R5-H could not
  reach it because `Select` forwarded no ref. It grows a named `triggerRef` instead of
  `forwardRef`: the component renders Radix's `Root`, which emits no DOM, so a forwarded
  root ref would attach to nothing.

Root also swept three defect classes the lanes reported but could not finish, rather than
fixing only the lines they cited:

- **A Smart Object called a raster layer**, in three more surfaces whose whole job is to
  say what you are acting on — the status bar's active-layer readout, the Properties
  header, and the Rename Layer dialog. Rename was not a one-line substitution: its
  parameter could not see `smartObject`, and its only caller declared the same narrow
  type, so both widened.
- **Sentences that name only the Alt key.** R5-D shipped the pointer route and
  single-sourced its refusals; four sentences outside that lane still named the chord
  alone — the clone hint, the heal hint and both guide pills. The fragment now lives in a
  leaf module, because three surfaces need it across two layers that may not import each
  other, and hanging it off either shell module puts `toolStatus` and `toolHints` in an
  import cycle that leaves `SHORTCUTS` undefined at module-evaluation time.
- **Dialog actions below the floor**, eight of them, found by the hunt and described
  under *Browser findings* below.


### Verification evidence

Final executable source `1787251d` on Node 24.20.0, run once on the frozen merged tree with
no competing jobs and every lane worktree retired.

| Gate step | Result |
| --- | --- |
| `npm run verify` | exit 0 |
| `npx vitest run --no-file-parallelism` | 18,411 passed, 32 skipped, 1,464 files, 488.74 s |
| `npm run test:e2e` | 166 passed, 3.6 min |
| `npm run test:e2e:agent-run` | 253 passed, 7.0 min |
| `vite-node scripts/check-bundle-budget.ts` | exit 0 |

Bundle, against budget: entry 206.15/340, boot 535.56/700, install-precached
1102.24/1126, Agent Run on demand 628.85/642, non-Agent on demand 346.08/351 kB gzip.
Shape guard, WASM path/hash allowlist and install-precache inspection all clean. Nine
lanes of user-facing work cost 1.10 kB on the entry chunk against round 4's close.

The two browser suites were run sequentially, never concurrently. One earlier gate run was
stopped deliberately and is not counted: its unit step failed a single assertion caused by
this round's own handover, recorded as a root deviation below. Logs, lane reports and hunt
transcripts: `/private/tmp/photo-ux5-evidence-20260914/`.

Delivery is local on `main`; no push or deployment was requested or performed.

### Browser findings

The spec named six things to hunt in a browser on the merged tree. All six were run;
one of them found live defects.

1. **The Clone Stamp's pointer route against the crop controls.** On a touch context at
   1024 × 768 the Clone Stamp is usable with no keyboard at all: **Set source** reports
   `aria-pressed="true"`, a tap on the canvas produces *Clone source set* and releases
   the toggle back to `false`, and the following drag paints with no refusal. The crop
   bar's **Apply crop** and **Cancel crop** both measure 44 × 44. The guide pill reads
   `Alt-click or Set source · Fixed source · Layer sample · 48 px · …`.
2. **A multi-file export stopped mid-batch.** Six sizes queued, submit reads *Export 6
   files*, the batch reports *Encoding 5 of 6…* while the header close button is
   disabled, **Stop** is present at 44 px, and after pressing it the dialog stays open
   and reports *Saved 5 of 6 files.* The page fired exactly five download events. The
   count it claims is the count it wrote.
3. **The Layers panel with R5-E's eye state live.** Hiding the group *Live design stack*
   adds the **Group off** token to exactly the four rows inside it and to no other row.
   R5-G's Channels sentence could not be reached in the browser — the panel is not a tab
   or a Window-menu entry in this layout — and stands on its jsdom guards, which fail on
   the old copy.
4. **Ask's close control and Autopilot's return, at two viewports.** At 1280 × 720 and at
   a 560 px-high viewport the header renders exactly one escape, **Show Editor Panels**,
   at 44 px. The duplicate is gone.
5. **Every geometry command's toast naming itself.** All seven operations were driven —
   four through the automation bridge, Canvas Size and Image Size through their dialogs,
   Crop through the tool and its commit control — and each produced its own sentence:
   *Rotate 90° CW applied.*, *Rotate 90° CCW applied.*, *Flip Horizontal applied.*,
   *Flip Vertical applied.*, *Canvas size applied.*, *Scale image applied.*, *Crop
   applied.* The generic sentence appeared in no run and is nowhere in the DOM.
   `aria-busy` on `#canvas-workspace` reads `false` at rest with one empty live region
   present, flips to `true` with the announcement *Equalize…* during the job, and returns
   to `false`.
6. **The 44 px floor against the dialogs R5-H did not own — this is the one that found
   defects.** Eight dialog actions still carried the pre-R5-H rule: six had the
   width-only form the lane's own item 1 was about, and two had a hard 32 px with no
   floor at all. They were Export for Web's **Stop** / **Cancel** and its **Export**
   submit, Preferences' **Reset Workspace**, **Reset Colors** and **Done**, Save Project
   As's **Cancel** and **Save**, and the empty-state action in Open Recent, which is the
   only way out of that dialog when it has nothing to list. The first is the round's own
   thesis control: R5-C made a multi-file export stoppable, and on a tablet the button
   that stops it was 32 px. Measured after the fix in both directions — every action
   44 px on a coarse pointer at 1024 × 768, every action still 32 px on a fine pointer at
   1280 × 720, so desktop density did not move.

One trap from that fix is worth recording, because the type checker cannot catch it. The
height rule is a template interpolation, and six of the eight sites were plain
double-quoted `className` attributes. Substituting into one type-checks clean and ships
the literal text `${DIALOG_ACTION_HEIGHT_CLASS}` as a class name. The browser measurement
is what caught it; every measurement in point 6 was taken again after the conversion.

Zero page errors in every hunt context.

### Carried forward

Reported and deliberately not built this round, each with the reason it was left:

- **The Move / Transform guide pill still calls a Smart Object a raster layer.** It reads
  a narrowed `GeometryGuideLayer` whose `type` is `'adjustment' | 'group' | 'raster'` and
  which carries no `smartObject`, so *Move raster* and *Locked raster layer* reach a
  placed document. Fixing it means widening the projection and threading the field from
  the caller, and it moves pinned guide text — wider than the round's item, which scoped
  itself to what the Layers panel names.
- **Selector controls below the floor on a coarse pointer.** Preferences' theme toggle
  measures 28 px and its accent swatches 24 px; Export for Web's scope and format
  toggles are 28 px. These are `ToggleGroup` and swatch families, not dialog actions, and
  the same primitives carry Tool Options, where the compact density is deliberate. Raising
  them is a control-family decision, not an integration edit.
- **Dialog text inputs at 32 px** — New Layer, New Group, Duplicate Layer, and Export for
  Web's file-name field. R5-H's brief scoped item 1 to the actions, and the changelog
  promise named the actions only.
- **`ASK_COPY.close` and the `onClose` branch in `AskHeader`.** Dead at runtime now that
  nothing passes `onClose`, but two fail-closed guards assert the button is *not* rendered
  in the real host, and both name the constant. Deleting it would delete the guards.
- **R5-F's "every terminal outcome leaves at least one enabled control" case** for
  `AutopilotPanel`, and **R5-G's consolidation of the new Channels sentences into
  `channelsPanelCopy.ts`** — each a file outside the reporting lane's ownership.
- **R5-H's coarse-pointer size bump on the saved-colour Remove badge.** The lane checked,
  as instructed, and reported that it collides with the `grid-cols-8 gap-1` swatch grid.
  The visibility half shipped; the size half needs the grid to change with it.
- **Still open from round 4:** guide-snap feedback, transform hover feedback, the 8/9 px
  type sweep and the rule that would hold it, the hub's search and count overstatements,
  and the three Layers items dropped for lane capacity.

One unattributed observation, recorded rather than filed: during the geometry hunt the
status readout's retained-memory figure climbed from 84 MB to 590 MB across repeated
whole-image rotations, flips and resizes in a single session. Undo snapshots of a whole
document plausibly account for it, nothing this round touched that path, and it was not
measured against a baseline — so it is a thing to look at, not a finding.

## Implementation DEVIATION records (2026-09-14)

Each lane recorded its dated deviations in its report; they are reproduced verbatim so the
spec stays the historical record the playbook requires. Root's own deviations from the
spec's integration instructions are recorded last.


### Lane R5-A — worktree-wf_e6a6a413-d9a-1 @ e2ddf7d1

> **DEVIATION (implementation, 2026-09-14): the brief's prescribed test query for item 2
> cannot pass even on fixed source.** The brief specified `getByRole('status', { name:
> /Loading hosted workspace access/ })`. `role="status"` is not a name-from-content
> role, so the element's accessible name is the empty string and the `name` option
> matches nothing — the assertion would fail after the fix as well as before it.
> Implemented the equivalent that does work and still honours `aria-hidden`:
> `expect(screen.getByRole('status').textContent).toBe('Loading hosted workspace
> access.')`, with `queryByRole('status')` for the disappearance case. The role query is
> what carries the guard (it excludes aria-hidden subtrees); only the name-vs-
> textContent mechanism differs. Mutation receipt confirms it goes red when the
> attribute is restored.

> **DEVIATION (implementation, 2026-09-14): item 4's rail fix is slightly wider than the
> letter of the brief, by one branch.** The brief said to point the disabled later-stage
> rail buttons at the brand-error id "under the same condition". Those buttons
> previously carried `aria-describedby` only while a reference admission was pending, so
> they were silent for BOTH brief blockers, not just the brand one. Rather than describe
> brand errors and keep the four-required-fields case silent, the rail now reuses the
> same selector Continue uses (`briefBlockerDescriptionId`), which resolves to the brand
> sentence when `brand.error !== null` and to the existing four-field sentence
> otherwise. No new copy, no new id, one shared expression — but it is one branch more
> than the brief asked for, recorded here so the integration owner sees it.

> **DEVIATION (implementation, 2026-09-14): both Creative Studio description ids are
> stage-scoped, so the rail stays silent on the References stage.** Both explanatory
> paragraphs (`creative-studio-brand-error` and `creative-studio-brief-requirements`)
> are rendered by the Brief body only. `briefBlockerDescriptionId` therefore returns
> `undefined` when `stage !== 'brief'`, because pointing `aria-describedby` at an
> element that is not in the document is a dangling reference, not an explanation.
> Consequence: a user sitting on the References stage with a malformed brand draft still
> sees the later-stage rail disabled with no stated reason. This matches the boundary
> the shipped code already accepted for Continue (`stage === 'brief' && !briefReady`),
> so nothing regressed — but the defect class is not fully closed on that one stage, and
> closing it would need a persistent refusal paragraph outside the Brief body, which is
> beyond this item.


### Lane R5-B — worktree-wf_e6a6a413-d9a-2 @ 9f7999d9

> **DEVIATION (implementation, 2026-09-14): item 3's prescribed placement is wrong for
> two of the five values — the phrase must LEAD, not trail.** The brief says to "append
> the spelled-out phrase as the LAST tokens of each value (so joinCommandKeywords's
> first-occurrence de-dup leaves the three words contiguous)". That reasoning only holds
> when the value carries no earlier duplicate of the phrase's words. `'hue-saturation'`
> already held standalone `hue` and `saturation`, and `desaturate` already held
> standalone `black` and `white`, so `joinCommandKeywords`' `[...new Set(parts)]` strips
> those words out of the appended phrase and leaves a bare `and` behind —
> `mergeCommandKeywords('Hue-Saturation')` would not contain `hue and saturation` at
> all, while the raw table would. The phrase therefore leads each value (its redundant
> standalone tokens removed), except `desaturate`, where it deliberately trails so the
> command actually named Black & White outranks it for the query that spells it out.
> Proven by mutation: restoring the brief's literal appended form for `'hue-saturation'`
> turns the contiguity case red while the raw-table case stays green — which is why the
> pin asserts `mergeCommandKeywords`, not `commandAliasKeywords` alone.

> **DEVIATION (implementation, 2026-09-14): commandAliases.test.ts was appended to,
> never edited.** The Method section says `commandAliases.test.ts` "must pass without
> being edited", while item 3 instructs adding an alias table to that same file (which
> is also in this lane's positive ownership). Reconciled by appending one new
> `describe('spelled-out joiner phrases')` at the end and leaving every pre-existing
> assertion byte-identical; nothing was weakened or deleted. All 68 cases pass.
> `MenuBar.commandCatalogPin.test.tsx`, `MenuBar.memoDeps.test.ts`,
> `MenuBar.paletteAliases.test.tsx` and `MenuBar.commandPaletteBoundary.test.ts` were
> run unedited and pass.

> **DEVIATION (implementation, 2026-09-14): the item-2 guard is expressed as one
> predicate rather than an inline `commandModifier` expression.** The brief prescribes
> `if ((isEditableTarget(event.target) && !(commandModifier &&
> isGridNavigationBoundary(event.target))) || …)` with a local `commandModifier`.
> Hoisting that local above the guard would have left a dead alias beside the existing
> `const command = event.metaKey || event.ctrlKey` three lines below it. Instead a
> module-private `commandChordSurvivesBoundary(event)` folds the modifier test into the
> boundary test and is used at BOTH sites (the keydown guard and
> `isCommandPaletteShortcut`), so the two can never drift. Semantics are identical to
> the brief's form; `isGridNavigationBoundary` is exported exactly as specified.

> **DEVIATION (implementation, 2026-09-14): the e2e canary is a NEW spec file, which is
> outside this lane's literal positive ownership.** The lane brief carries `needsE2E:
> True` and the reviewer names a browser canary for item 2, but `tests/e2e` appears in
> neither the positive nor the negative ownership list. Rather than edit any spec a
> sibling may own, a new file with a lane-unique name was created: `tests/e2e/layer-row-
> chords.editor-canary.spec.ts`. It cannot collide with a sibling's spec. The identical
> assertion is also reported in handoverAssertions so root can instead fold it into
> `tests/e2e/editor-canary.spec.ts` and delete the new file if it prefers one fewer
> spec.

> **DEVIATION (implementation, 2026-09-14): the commit trailer is `Co-Authored-By:
> Claude Opus 5 <noreply@anthropic.com>`, not the brief's `Claude Fable 5.1`.** The
> session's standing attribution instruction explicitly supersedes earlier attribution
> guidance for every commit created from that point, and it names Opus 5. All four
> commits carry the Opus 5 trailer. If root wants the round uniform on the brief's
> string, the four commits can be amended during integration — no content depends on it.


### Lane R5-C — worktree-wf_e6a6a413-d9a-3 @ c22fec2b

> **DEVIATION (implementation, 2026-09-14): f8-1's premise is false — the twenty-one
> commands do not say only "unavailable".** The brief cites dropdownMeta.ts:20 (`label +
> ', unavailable'`) and commandPalette.ts:142 as the surfaces that go silent, but
> neither is reached: MenuBar.tsx's menus memo ends with a dispatcher (now :3409-3422)
> that maps every disabled item carrying an `onSelect` and no `disabledReason` through
> `paletteDisabledReason(menu.label, menuCommandTitle(item))`. Verified against the
> committed `MenuBar.menuTreePin.json`, which records the resolved reason for every row
> on four surfaces: Feather…/Grow…/Shrink…/Border… read 'Make a selection first' with a
> document and 'Open or create a document first' without; the three Add-mask rows read
> 'Select a layer first' / 'Active layer already has a mask' / 'Make a selection first';
> All/None/Invert read 'Open or create a document first'; Enable/Disable, Apply and
> Delete Layer Mask read 'Add a layer mask first'; the four Text-to-Selection rows read
> 'Select an editable text layer first'; Content-Aware Fill and Smooth Fill read 'Select
> a raster layer first'. Nineteen of the twenty-one already ship an accurate sentence.
> TWO were answered wrongly and are what shipped instead: (1) **Luminosity** is gated on
> `activeLayer?.type !== 'raster'` but matches no branch, so the Select-menu catch-all
> answered 'Open or create a document first' — pinned as exactly that on the `pro-with-
> document` surface, i.e. a false sentence with a document already open (G6). (2) **Mask
> to Selection** is the one row in the Masks submenu whose title says "Mask" without
> "Layer Mask", so it missed the mask branch and fell to the Layer-menu generic
> 'Unavailable in the current document state' while its three siblings said 'Add a layer
> mask first'. Adding nineteen literal reasons would have duplicated a working
> dispatcher and created the drift rule 2 exists to prevent, so it was not done; a class
> guard was added instead.

> **DEVIATION (implementation, 2026-09-14): the `maskItem` rewrite is a truthfulness
> fix, not a wiring fix.** `canAddLayerMask`/`canAddLayerMaskFromSelection` were already
> byte-equivalent to `layerMaskCreateOptions`' `disabled` flags, and for the three
> surfaces the pin captures the reasons already matched. The one real divergence is
> branch ORDER: with a layer that already has a mask AND no selection,
> `paletteDisabledReason` returns 'Make a selection first' (the selection branch is
> checked first) while `layerMaskCreateOptions` returns 'Active layer already has a
> mask' — the blocker a selection cannot clear, and what the Layers panel shows. Reading
> the shared function removes that divergence; the two now-dead predicates and their
> memo dependency-array entries were removed with it.

> **DEVIATION (implementation, 2026-09-14): f8-2's pre-transform
> `!sourceSelection.bounds` guard is an equivalent mutant and was removed.** The spec's
> fix returns 'empty' when the derived selection has no bounds. Implemented first as two
> checks per action (before and after `sourceSelectionToDocument`); deleting BOTH pre-
> transform guards left all 281 editorStore cases green, because
> `sourceSelectionToDocument` already returns a bounds-less selection for a bounds-less
> source. An unprovable guard is dead defensive code, so each action keeps exactly one
> check, after the transform — which also catches the case the pre-check never could: a
> mask WITH coverage on a layer mapped entirely off the canvas (pinned as its own case).
> Cost: one document-sized Float32Array allocated on the refusal path.

> **DEVIATION (implementation, 2026-09-14): the fifth `onSubmit` argument is required,
> so five existing assertions in ExportDialog.test.tsx were widened.**
> `toHaveBeenCalledWith` is exact on arity, so the five 4-argument `onSubmit` assertions
> (the width-draft, canonical-target, metadata, 16-bit and scope cases) each gained a
> `submitControls()` matcher — `expect.objectContaining({ onProgress:
> expect.any(Function), signal: expect.objectContaining({ aborted: expect.any(Boolean)
> }) })`. Nothing else in those cases moved; every asserted target, scope, metadata and
> bit depth is byte-identical.

> **DEVIATION (implementation, 2026-09-14): f4's `'Open a document first.'` was worse
> than described — it was unconditional.** The brief calls it a fourth spelling of a
> settled sentence. It was also set as a plain property rather than inside a `disabled`
> branch, so the row carried it even when Close Document was enabled; it shows up in the
> rendered tree on the `pro-with-document` surface. Deleting the line fixes both the
> spelling and the stale attachment, because the dispatcher only supplies a reason when
> the row is actually disabled.

> **DEVIATION (implementation, 2026-09-14): the class guard on disabled reasons found
> seven more offenders than f8-1 and f4 name.** Sweeping every menu on two surfaces
> (with and without a document) for a disabled command whose reason is missing or ends
> in a period turned up the whole Smart Object submenu: 'Select a layer first.', 'This
> layer is already a Smart Object.', 'Text and shape layers already re-draw from their
> own contents.', 'Only raster layers can become Smart Objects.', 'This layer is
> locked.', 'The selected layer is not a Smart Object.', 'This tab is not editing Smart
> Object contents.'. All seven had their terminal period removed (the first also aligned
> to the canonical `layerReason` spelling). No label or predicate moved;
> `useDocumentIO.ts`'s identically-worded thrown Errors are complete toast sentences and
> were left alone (and are not this lane's file).

> **DEVIATION (implementation, 2026-09-14): `ExportBatchControls` is declared in
> `src/ui/dialogs/exportBatchCopy.ts`, not in `ExportDialog.tsx`.** MenuBar needs to
> name the type but must not pull the lazy ExportDialog chunk into the entry graph. The
> copy module is imported by MenuBar with `import type`, which esbuild/Rollup erase; the
> bundle gate's shape guard is clean and the entry chunk moved from 205.05 to 204.91 kB
> gzip.


### Lane R5-D — worktree-wf_e6a6a413-d9a-4 @ f0330896

> **DEVIATION (implementation, 2026-09-14): item 2 needed one line in
> `src/model/EditorValueTypes.ts`, which is outside my positive ownership list.** The
> brief directs me to “add a `cloneSourceArmed: boolean` tool option in
> src/state/slices/workspaceSlice.ts”, but `toolOptions` is typed as `ToolOptionsState`,
> which is declared in `src/model/EditorValueTypes.ts` — the slice can only carry the
> default, not the field. That file is NOT in my forbidden list, and I checked every
> sibling brief's ownership section before editing: no lane in round 5 claims it
> (R5-B/C/G claim `toolRegistry.ts`, R5-E claims `Document.ts` and `Layer.ts`). The
> change is additive and seven lines: `cloneSourceArmed: boolean;` plus its doc comment,
> inserted after `cloneSampleMerged`. Root should still diff it as an out-of-lane edit.

> **DEVIATION (implementation, 2026-09-14): the Set source toggle reaches 40 px on a
> coarse pointer, not the 44 px the reviewer named.** The Tool Options bar is
> `h-optionsbar`, and `--optionsbar-h` is 40 px with `overflow-hidden`; a 44 px child is
> clipped. Reaching 44 px would require changing a theme token or `tailwind.config.js`,
> both of which I am forbidden to touch, and the round spec says explicitly that a lane
> which thinks it needs a token has a defect in its plan. I used this repository's own
> shipped coarse-pointer idiom instead — `[@media(pointer:coarse)]:h-10
> [@media(pointer:coarse)]:min-w-10`, the exact form already in ProjectDetail.tsx,
> ProjectCard.tsx and CullMode.tsx — which is a real 40 px target and the tallest the
> bar can hold. That clears the defect the rule actually names (“a 32 px action on a
> coarse pointer”: the control would otherwise be 28 px) without inventing a mechanism
> that competes with lane R5-H's dialog work. The test asserts the coarse class and
> states the 40 px reason in a comment.

> **DEVIATION (implementation, 2026-09-14): item 2 required repairing
> `src/ui/canvas/hooks/spotHealBoundedWiring.test.ts`, an existing test outside my
> positive ownership list.** That guard reads `useCanvasInteraction.ts` as text and
> asserted `toContain('For healing brushes above 32 px, Alt-click to set a checked
> source.')` — it quoted the very sentence item 2 rewrites, which is also the anti-
> pattern AGENTS §Copy conventions forbids (“tests import those copy constants… they
> never quote the sentence”). Rewriting the string turned it red. I did not weaken it:
> it now pins `toolOptionsBarCopy.healCheckedSourceRefusal` in the source slice AND
> asserts the constant still contains '32 px' and still names the Set source control,
> which is strictly stronger than the old single substring. The file sits in
> `src/ui/canvas/hooks/`, the directory of a file I own, and no sibling brief mentions
> it.

> **DEVIATION (implementation, 2026-09-14): no item was dropped and no cited evidence
> was false.** Spec-then-falsify found every line reference in the brief accurate
> against this checkout: `cancelActiveMutationForTouchGesture` at :4250, the
> `event.pointerType === 'touch'` gate at :4386, `beginPaint`'s unconditional
> `strokeRef.current` assignment at :2423, the shared `begin` at :418, `matchesIdentity`
> at :376, the sole `cloneSourceRef.current = docPoint` at :4580 (verified with the
> brief's own grep: two other hits are `= null`), `cloneSourceRefusalCopy` at :232
> raised at :665, both heal refusals, both Tool Options pills at :795/:801,
> `pickerTarget` at :1058-1073, the trigger at :1891 and the three tip buttons at
> :1903/:1906/:1913, and the `aria-pressed` precedent at :1517. The reviewer's repriced
> count of thirteen exact-name assertions is also correct: ten in
> ToolOptionsBar.test.tsx (all fixed here) and three in Playwright specs I do not own
> (handed over).


### Lane R5-E — worktree-wf_e6a6a413-d9a-5 @ 3c11b61d

> **DEVIATION (implementation, 2026-09-14): `layerTypeLabel` was private, not
> exported.** The lane brief's item 1 says to "DELETE the private
> layerStackLayerTypeLabel duplicate in favour of the exported layerTypeLabel".
> `layerTypeLabel` at `src/lib/layer/layerMeta.ts:498` was declared `function
> layerTypeLabel(...)` with no `export` — it had no callers outside its own module.
> Built what the code needed: the function is now exported (with a comment recording why
> the second ladder existed and was deleted), and `layerStackSummary.ts` imports it.
> Everything else in the item stands as written.

> **DEVIATION (implementation, 2026-09-14): the footer's Add Layer accessible NAME was
> deliberately left unchanged; only the tooltip names the destination.** The brief says
> to give "the footer's Add Layer tooltip its destination". The aria-label `Add raster
> layer` is cited by `docs/manual/layers.md:183` and by two Playwright specs this lane
> does not own (`tests/e2e/editor-canary.spec.ts:1287`, `tests/e2e/responsive-
> canary.spec.ts:284`), and the lane rule is to keep every accessible name a test or the
> manual cites unless the item says otherwise. So `layerPanelFooterActionMeta('add-
> layer', …)` returns `ariaLabel: 'Add raster layer'` in both the root and the inside-a-
> group case, and only the tooltip changes to `Add a new raster layer inside <group
> name>`. A screen-reader user learns the destination from the row that now exists and
> from the selected-layer strip, not from the button label.

> **DEVIATION (implementation, 2026-09-14): the panel-level pin for f9-2 is the
> treegrid's roving TAB STOP, not `focusLayerRow`.** The brief says `focusLayerRow`
> (`LayersPanel.tsx:1192`) "silently finds nothing". Verified: `focusLayerRow` is only
> called from the row-selection path (`selectLayer`, :1189) and from keyboard navigation
> — the footer's Add Layer button never calls it, and focus correctly stays on the
> button after a click. The real reachability defect is one line up: `focusableLayerId =
> activeLayerId && visibleLayerIds.includes(activeLayerId)` (`LayersPanel.tsx:976`)
> resolves to null when the new active layer has no row, so EVERY row falls to
> `tabIndex={-1}` and the whole treegrid loses its tab stop. The regression test asserts
> that after Add Layer into a collapsed group the added row carries `tabindex="0"` and
> that exactly one row in the list does — which is red on the old code and is a stronger
> claim than a focus assertion would have been.

> **DEVIATION (implementation, 2026-09-14): two further copies of the layer-type ladder
> are out of this lane's ownership and still mislabel a Smart Object.** Item 1 names the
> row tooltip, the stack summary and the search index. A post-fix sweep for `'Raster
> layer'` in non-test source found two more ladders: `src/lib/shell/statusBar.ts:40`
> (`layerKindLabel`, feeding the status bar's `Active layer: … · Raster layer`) and
> `src/ui/panels/PropertiesPanel.tsx:718`. Neither file is in this lane's positive
> ownership list — `PropertiesPanel.tsx` belongs to lane R5-H — so neither was touched.
> A third, `renameLayerSetupSummary` at `src/lib/layer/layerMeta.ts:362`, IS in this
> lane's file but was deliberately left: its parameter is `Pick<Layer, 'name' |
> 'type'>`, its sole caller `src/ui/dialogs/RenameLayerDialog.tsx:20` declares the same
> narrow prop type (so widening it requires editing a file this lane does not own), its
> ladder also mislabels text and vector layers, and it names a dialog rather than the
> Layers panel. Reported instead of built.


### Lane R5-F — worktree-wf_e6a6a413-d9a-6 @ 1b8a83b3

> **DEVIATION (implementation, 2026-09-14): F6-1 — `ASK_COPY.close` and the `onClose ?
> …` branch at AskHeader.tsx:82 are retained, not deleted.** The brief's condition
> ("delete only if AskHeader.tsx:82 is its last reader — it is today") is satisfied for
> the constant, and `askCopy.ts` is in this lane's ownership. But the deletion does not
> stop there: removing the render branch requires removing `onClose` from
> `AskHeaderProps`' `Pick<>`, and `AskExperience.tsx:94` forwards `onClose={onClose}`
> into `AskHeader`. That is an excess-property type error, and `AskExperience.tsx` and
> `askPresentationTypes.ts` are not in this lane's file list. The brief's own
> instruction — drop the host binding "so the optional prop stays available for a host
> that really does close" — also requires the header to keep rendering it, or the prop
> is available in the type and dead in fact. The shipped defect is fully removed at the
> host (the product now renders no "Close Ask" anywhere), and both branches are pinned:
> `CreativePartnerWorkspaceHost.test.tsx` asserts the shipped host offers exactly one
> escape and no Close Ask, and `AskHeader.test.tsx` asserts a supplied `onClose` yields
> a distinct control that calls it and not `onShowEditorPanels`.

> **DEVIATION (implementation, 2026-09-14): F6-2 — the reviewer's
> AutopilotPanel.test.tsx case was written in AgentWorkspaceShell.test.tsx instead.**
> The brief names `src/ui/automation/agentRun/autopilot/AutopilotPanel.test.tsx` for
> "every terminal outcome, INCLUDING { outcome: 'uncertain', outputAvailable: false },
> leaves at least one enabled control reachable in the mounted shell", but that file is
> not in this lane's positive ownership list and its directory is not an owned
> directory. The assertion is in the file that owns the fix: with the posture in which
> `AutopilotPanel` renders its empty action row, the shell header offers an enabled
> `Agent Run` return, it is disabled under `liveRunGuard`, and it occupies the Autopilot
> entry's seat rather than adding a control. `AutopilotPanel.test.tsx` is untouched (not
> in the lane diff) and passes 10/10, so `:98`'s 'never offers an uncertain retry' is
> byte-unchanged as required.

> **DEVIATION (implementation, 2026-09-14): F6-3 — AgentRunHeaderControls.test.tsx:246
> was left byte-unchanged instead of extended; a new `AgentRunModeSwitcher` describe
> block was added beside it.** The brief asks to "extend :246 to assert the reason is
> VISIBLE", but :246 renders the local `tabs()` helper — `AgentRunModeTabList` + two
> `AgentRunModeTab`s composed in the test file — which never renders the `<p>` at all;
> it only asserts the `aria-describedby` attribute on markup it builds itself. Extending
> it would have meant asserting against test-authored markup rather than against
> `AgentRunModeSwitcher.tsx`, which is where the defect lives. Its byte-unchanged
> survival is itself evidence: on the mutant (the original sr-only-inside-tablist
> markup) the pre-existing guard stayed green while both new cases went red, which is
> exactly why the defect shipped past it. The brief's second instruction — "Add an
> AgentRunModeSwitcher case; the file has no test of its own today" — is satisfied in
> full. Diff stat on that test file: 63 insertions, 0 deletions.

> **DEVIATION (evidence, 2026-09-14): F6-2 — "the seat the entry uses" is the second
> control in the header row, not the first.** The brief and my first draft comment
> described the Autopilot entry at AgentWorkspaceShell.tsx:611 as the header's opening
> seat. The row actually opens with the shared Ask/Autopilot switch
> (`CREATIVE_PARTNER_HOST_COPY.openPilot` / `AUTOPILOT_COPY.openWorkspace`, the `mr-
> auto` button), and the Autopilot entry is the first control of the `surface ===
> 'legacy'` group. The return was placed in the Autopilot entry's own seat as intended;
> commit 1b8a83b3 corrects the code comment so it does not state a false position. The
> control-count guard pins the full ordered set in both postures: reviewed = [Try Ask,
> Autopilot, Ledger, Close the Agent workspace]; autopilot = [Try Ask, Agent Run, Close
> the Agent workspace].


### Lane R5-G — worktree-wf_e6a6a413-d9a-7 @ aa7d82a8

> **DEVIATION (implementation, 2026-09-14): one `channel-restricted` family cannot name
> both sides; two positive families ship instead.** The brief specified a single
> `channel-restricted` ToolFamily and told the panel to derive its sentence from
> `toolsInFamily('channel-restricted')` while 'naming BOTH sides', with the reviewer's
> test requiring that 'the sentence names Gradient as unrestricted'. Those two
> requirements are not jointly satisfiable from one family: the complement of `channel-
> restricted` over `TOOL_IDS` is move, transform, the selection family, text, pen,
> directSelect, shape, picker, zoom and hand as well — tools that write no raster pixels
> at all — so the unrestricted list would have had to be hand-written in a UI file,
> which is exactly the hazard the judge flagged and which
> `toolRegistry.contract.test.ts` exists to fail. Deriving it as `union(paint-dab,
> quick-mask-paused) \ channel-restricted` happens to yield the right six today, but
> only by coincidence between two families that exist for unrelated reasons, and nothing
> would catch that coincidence breaking. Shipped instead: `channel-restricted` and
> `channel-unrestricted`, each a positive statement about which write path the tool
> uses, each pinned verbatim in FAMILY_PINS, plus a new registry invariant ('splits
> every raster-writing tool into exactly one channel family') that proves the two are
> disjoint and together cover exactly `paint-dab ∪ quick-mask-paused`. The panel reads
> both.

> **DEVIATION (implementation, 2026-09-14): ToneWidgets.tsx did not already import
> Tooltip.** The brief said of the Histogram strip, 'Give the strip's label a Tooltip
> (the panel already imports one)'. Verified false: before this change
> `src/ui/panels/properties/ToneWidgets.tsx:14` imported exactly `{ Select, ToggleGroup
> } from '@/ui/primitives'`. `Tooltip` was added to that same named import — no new
> module specifier, and `Tooltip` already resides in the panels chunk — so the
> correction is a one-word edit, not a new dependency. Recorded because the brief also
> called this item 'byte-neutral', and it is not quite: see the bundle lines (entry
> +0.02 kB, non-Agent on-demand +0.02 kB gzip).

> **DEVIATION (implementation, 2026-09-14): 'unconditional' overstates
> channelsMeta.ts:109.** The brief's evidence line reads 'channelsMeta.ts:105-110 —
> verified verbatim: the unconditional "Strokes write X only."'. The line number is
> exactly right (`return \`Strokes write ${list} only.\`` is channelsMeta.ts:109), but
> the sentence is the 1-to-2-channel branch of `channelTargetSummary`; the 3-channel and
> 0-channel cases return 'Strokes write every colour channel.' and 'No colour channel is
> selected, so strokes write nothing.' respectively. Immaterial to the fix — the over-
> claim lived entirely in ChannelsPanel.tsx:70-75, and the brief correctly directed that
> `channelTargetSummary` be left alone — but recorded so the premise is not carried
> forward as fact.

> **DEVIATION (implementation, 2026-09-14): the new Channels copy lives in a new sibling
> module, not in channelsPanelCopy.ts.** `src/ui/panels/channelsPanelCopy.ts` is not on
> this lane's positive ownership list and is not a new file, so the sentences went into
> `src/ui/panels/channelRestrictionCopy.ts` under the same directory. The split has an
> honest reading — the new module *derives* its copy from `@/model/toolRegistry` where
> the old one holds a static precondition string — but it is a lane-boundary artefact,
> and folding the two is a safe post-integration tidy: no sibling lane touches
> src/ui/panels.


### Lane R5-H — worktree-wf_e6a6a413-d9a-8 @ 3ae01be4

> **DEVIATION (implementation, 2026-09-14): the brief says "ten of the nineteen are a
> pure import swap"; twelve are.** Comparing each site byte-for-byte against the
> constants, the exact matches are PropertiesPanel 1502/1509/1563/1570/1619/1626,
> HistoryPanel 944/951, RecentFilesDialog 235, EditorHandoffFallbackDialog 39,
> ProjectArchiveResultDialog 78 and ProjectRejectRemovalResultDialog 29 — the last two
> were classed as "different fill" sites but only :87 of ProjectArchiveResultDialog
> carries the solid action fill; :78 is the canon Cancel, and
> ProjectRejectRemovalResultDialog's single Close is the canon Cancel too. All twelve
> take the constants; the remaining seven keep their local classes and swap only the
> height token, exactly as prescribed.

> **DEVIATION (implementation, 2026-09-14): CloseDocumentDialog takes
> DIALOG_ACTION_HEIGHT_CLASS instead of gaining a fourth inline copy of the height
> pair.** The brief said to append `[@media(pointer:coarse)]:min-h-11` to the three
> inline literals at :39/:48/:57. The rendered classes are identical either way —
> CloseDocumentDialog.test.tsx's min-h-11 / md:min-h-8 / whitespace-nowrap assertions
> pass unchanged and were not edited — but a literal that already drifted once is
> exactly what item 1 exists to stop, so the three sites now read the constant.

> **DEVIATION (implementation, 2026-09-14): the outcome derivation normalizes rather
> than comparing `name.trim()`.** The brief says "when `name.trim()` matches an entry".
> `saveActiveSelection` compares `normalizeSavedSelectionName(name)`, which also
> collapses inner whitespace and truncates to MAX_SAVED_SELECTION_NAME_LENGTH, so a raw-
> trim comparison would let the form promise a new slot while the store replaced an old
> one — typing "Left eye" against a stored "Left eye" is the case.
> `savedSelectionSaveOutcome` normalizes, and the slots suite pins that exact case (it
> is the mutation that reddens when the derivation is downgraded to a raw trim).

> **DEVIATION (implementation, 2026-09-14): Save mode also stops rendering the stray
> "Stored selection" readout.** Not one of the item's three bounded edits, but it is the
> same defect class and it became actively confusing beside the new list. Save mode has
> no Source control; `selectedId` there is only whatever the reset effect seeded from
> `savedSelections[0]`, so the readout named a row the user never picked and, once the
> typed name collided with that same row, would have printed the slot line twice. It is
> now gated to load and delete modes, where a Source picker actually chooses it.

> **DEVIATION (implementation, 2026-09-14): the coarse-pointer clause at
> ProjectDetail.tsx:1063/1072 is spelled `h-11`, not `min-h-11`, and that is safe
> here.** The brief's own "always min-h, never h" warning applies where two clauses set
> the same property and their emitted order decides the winner. I compiled a Tailwind
> 3.4.19 probe containing `h-11 sm:h-9 [@media(pointer:coarse)]:h-11` and `min-h-11
> md:min-h-8 [@media(pointer:coarse)]:min-h-11` and read the output: arbitrary variants
> are emitted after the breakpoint variants in both cases, so the coarse clause is last
> and wins. `h-11` also matches the four coarse bumps ProjectDetail already ships at
> :1006/:1027/:1438/:1456. DIALOG_ACTION_HEIGHT_CLASS stays `min-h` throughout, as
> instructed.


### Lane R5-I — worktree-wf_e6a6a413-d9a-9 @ cd3977dc

> **DEVIATION (implementation, 2026-09-14): item 5's claim that `MenuBar.tsx:4123` and
> `keymap.ts:643` "stay byte-identical" is only half true, and the half that matters is
> false.** `keymap.ts:643` (`void actions?.saveProject();`) is genuinely unchanged.
> `MenuBar.tsx:4123` is not a call to `saveProject` — it is the `onSubmit` prop of
> `SaveProjectAsDialog`, spelled `onSubmit={async () => actions ?
> actions.saveProject(saveAsName) : false}`. The dialog never holds `saveProject`; it
> holds this zero-arity lambda. Widening `onSubmit` to `(onRefusal) => Promise<boolean>`
> typechecks against that lambda (fewer parameters are assignable), so nothing breaks —
> but the lambda discards the reporter the dialog passes, so no reason can reach the
> dialog until MenuBar forwards it. I built the full chain I own (useDocumentIO →
> CanvasActionsContext → CanvasView → SaveProjectAsDialog) and pinned both ends with
> tests; the single connecting edit in MenuBar.tsx is reported as a blocker rather than
> made, since lane R5-C owns that file.

> **DEVIATION (implementation, 2026-09-14): item 3's hoisted live region cannot go where
> the brief implies, because a test the brief requires to pass unchanged counts the
> regions there.** `transientDocumentPreviewWiring.contract.test.ts:211-216` slices
> CanvasView between `id="canvas-guide-instructions"` and the first following `<canvas`
> and asserts exactly five `aria-live=` occurrences. Mounting the busy region inside
> that block would make it six. The region is therefore rendered immediately after the
> busy overlay's `) : null}` — still an unconditional direct child of `#canvas-
> workspace`, still empty at rest, and outside the counted block. The five-channel test
> passes unedited (44 tests green).

> **DEVIATION (implementation, 2026-09-14): item 3's prescribed Cancel `aria-label`
> expression (`: 'Cancel ' + cancellableBusyWork.label`) would have inlined a user-
> facing sentence at a render site, against the AGENTS.md copy convention ("User-facing
> sentences live in a copy module … Tests import those copy constants or template
> functions; they never quote the sentence").** I added
> `src/ui/canvas/busyOverlayCopy.ts` with `cancelBusyWorkLabel(label)` and
> `busyWorkAnnouncement(label)` and used them at both render sites. The conditional
> shape the brief specified is preserved (`… === contentAwareScaleBusyLabel ?
> contentAwareScaleCancelLabel : cancelBusyWorkLabel(cancellableBusyWork.label)`), so
> `contentAwareScaleCancelLabel` remains referenced in CanvasView and
> `CanvasView.deferredPixelWork.contract.test.ts:179` passes unedited. The redundancy
> the two arms create is closed by a new assertion that
> `cancelBusyWorkLabel(contentAwareScaleBusyLabel) === contentAwareScaleCancelLabel`, so
> the specialised constant cannot drift from the general rule.

> **DEVIATION (implementation, 2026-09-14): item 3's conditional instruction about the
> e2e screenshot mask resolves to "no change", because the mask never matched the busy
> pill.** The mask is `#canvas-workspace > div > [aria-live="polite"][role="status"]`
> (tests/e2e/rf2-geometry.editor-canary.spec.ts:58 and tests/e2e/helpers.ts:245). The
> busy pill's status span sits at `#canvas-workspace > div > div > span`, one level
> deeper than that child combinator reaches, so removing its `role`/`aria-live` changes
> no match. The new region is a direct `span` child of `#canvas-workspace` (not a
> `div`), is `sr-only`, and is empty at rest, so it contributes no pixels. No mask list
> was edited, and none needs to be.

> **DEVIATION (implementation, 2026-09-14): item 1's named test
> `src/ui/canvas/geometryEditCopy.test.ts` did not exist.** The brief lists it under
> "Tests named by the reviewer" as if it were an existing file to extend; there was no
> geometry copy test in the repo at all (only `manualDocumentGeometryHistory.test.ts`,
> which pins transaction structure, not copy, and which passes unedited). I created it.
> Relatedly, the brief's item-1 shape for `scale-image` implies a `resample` field; the
> real `DocumentGeometryOperation` (src/lib/document/documentGeometry.ts:16) spells the
> optional field `sampling`. No behavioural impact — neither field is read by the copy —
> but the test fixtures use the real shape.

> **DEVIATION (implementation, 2026-09-14): every cited line number for items 3 and 4
> had drifted by 13-15 lines; every cited premise held.** Observed on the spec commit:
> the busy overlay opens at CanvasView.tsx:10427 (brief said 10412), its status span at
> 10430 (10415), the two conditioned Cancel attributes at 10442-10443 (10427-10429), and
> the inline-text strip at 9928 (9926). `id="canvas-workspace"` is at 9750 as cited, on
> a `<section>` whose attribute list starts at 9732. Items 1, 2 and 5 line numbers were
> exact. Recorded so a later reader does not mistake the drift for a changed file.

### Root — integration

> **DEVIATION (integration, 2026-09-14): the spec's merge order was followed exactly and
> produced zero conflicts, but three chains were inert on arrival.** Each ended in a line
> that lived in a sibling's single-writer file — two of them R5-I's, one R5-H's — and each
> lane reported it rather than reaching across. The pattern is worth naming for the next
> round's briefs: when a lane's item spans a file boundary, the brief should assign the
> far-side line to the owning lane explicitly, as this round's ORCHESTRATOR NOTE did for
> R5-B's keymap row — the two that had no such note are the two that shipped dead.

> **DEVIATION (integration, 2026-09-14): the contradiction hunt found eight live defects,
> which is not what a hunt is normally for.** Points 1 through 5 confirmed the lanes' work.
> Point 6 — the 44 px floor against dialogs R5-H did not own — found six actions still
> carrying the width-only rule the lane's own item 1 was about, and two with no floor at
> all, including the Stop button for R5-C's stoppable export. They were fixed at
> integration rather than deferred, because the class and its fix were already shipped and
> single-sourced by R5-H; only these call sites had not been pointed at it.

> **DEVIATION (integration, 2026-09-14): forwarding R5-I's refusal reporter broke a unit
> test, and the repair strengthened it.** `MenuBar.lazyDialogs.test.tsx` asserted
> `toHaveBeenCalledWith('Retained draft')` — the name alone. Adding the reporter made the
> call two arguments. The assertion now asks for both, with `expect.any(Function)`, which
> is what would have caught the original defect: a function of fewer parameters is
> assignable, so MenuBar's omission type-checked and this test passed throughout while the
> whole refusal chain was dead. Mutation-proven against the one-argument form.

> **DEVIATION (integration, 2026-09-14): three defect classes were swept rather than
> patched at their citations.** R5-E named two more Smart Object ladders and root found a
> third; R5-D named one Alt-only sentence and root found four; R5-H named nineteen dialog
> actions and the hunt found eight more. In each case the lane's report was a sample of the
> class, not the population — the standing lesson from GR1, applied three times in one
> integration.
