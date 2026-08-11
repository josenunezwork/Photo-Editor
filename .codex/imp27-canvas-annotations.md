# IMP27 — Canvas-anchored annotations

## Read first

Binding, in order:

1. `AGENTS.md` — stack, architecture, directory layout, design tokens, guardrails.
2. `CLAUDE.md` — working agreement.
3. `PLAN.md` — improvement-phase status and the bundle-budget gate.
4. `docs/ARCHITECTURE.md` — model, state, rendering, UI, file IO map.
5. `docs/USER_GUIDE.md` — the sections you will extend.

## The feature

Notes pinned to document coordinates. The operator drops a note at a point on the image, types
text, and the note stays anchored to that point through zoom, pan, and window resize. Notes are
document metadata for review and client handoff — they are **not image content** and never appear
in exported pixels.

## The model this follows

`src/model/Guide.ts` is the precedent and it is a close one. A guide is document-level,
coordinate-anchored, non-pixel metadata that persists in the archive, participates in undo, and
renders as a canvas overlay. An annotation is a guide with two coordinates and a string.

Follow the guide's path through the entire stack rather than inventing a parallel one:

- `src/model/Guide.ts` → add `src/model/Annotation.ts`
- `Document.guides: Guide[]` (`src/model/Document.ts:16`) → add `Document.annotations: Annotation[]`
- `src/state/slices/guideSlice.ts` → add `src/state/slices/annotationSlice.ts`
- guide persistence in `src/lib/project/gimpshop.ts` → annotation persistence alongside it

Read `guideSlice.ts` and the guide branches of `gimpshop.ts` first and mirror their structure,
naming, and test style.

## Shape

    /** A document-space pinned note. Coordinates are in image pixels, not screen space. */
    export interface Annotation {
      id: string;
      x: number;
      y: number;
      text: string;
      createdAt: number;
    }

Keep it this minimal. Resist adding author, colour, category, or threading — none are needed for
the feature and each one is a persistence-format commitment that is hard to withdraw later.

`createDocument` defaults `annotations` to `[]`, exactly as it defaults `guides`.

## Hard constraints

**Do NOT bump `PROJECT_VERSION`.** `src/lib/project/gimpshop.ts:36` sets it to `1`, and line 405
rejects any archive whose version differs. Bumping it makes every existing `.gimpshop` archive
unreadable. The file already documents the correct approach at line 518: *"Additive optional field,
parsed with a default of 'absent' and NO version bump."* Follow that pattern exactly.

Required round-trip properties, each with a test:
- An archive written before this change loads with `annotations: []` and no error.
- A document with zero annotations serializes byte-identically to how it serialized before this
  change. Line 89 of `gimpshop.ts` shows this exact property already being maintained for
  selections — match it.
- A document with annotations round-trips through save and load with coordinates and text intact.

**Annotations must never reach exported pixels.** This is the invariant most likely to be broken
quietly, because there are several paths out of the renderer. Audit and exclude every one:
export, flatten, "save flattened snapshot", composite snapshot capture
(`src/ui/canvas/boundedCompositeSnapshot.ts`), the history thumbnails added in IMP26, and the agent
observation preview path. Add an explicit test for each path proving annotation overlays are absent
from produced pixels. If you find a path this spec did not name, cover it too and say so.

**Undo/redo.** Creating, moving, editing, and deleting an annotation are document mutations and must
be history commands with the same reversibility guarantees as guide operations. Editing text should
coalesce sensibly — typing a 40-character note must not produce 40 undo entries. State the
coalescing rule you chose.

**Rendering.** Add an overlay in `src/ui/canvas/CanvasView.tsx` following the `RulerOverlay`
precedent at line 1235: an absolutely positioned, z-indexed overlay driven by the existing
`viewport: { zoom, panX, panY }` transform used throughout the file. Requirements:
- Pins stay **constant screen size** at every zoom level while remaining anchored to their document
  coordinate. A pin that scales with zoom becomes unusable at 800%.
- Pins must be interactive (click to open, drag to move), so the overlay cannot be blanket
  `pointer-events-none` the way `RulerOverlay` is. Scope pointer events to the pins themselves so
  the surrounding canvas keeps receiving tool input. Verify that painting and selection still work
  with annotations present and the overlay visible.
- A note whose anchor is scrolled outside the viewport must not render a floating orphan.
- Respect `prefers-reduced-motion` for any open/close transition.

**Accessibility.** Pins must be reachable and operable by keyboard, not hover-and-click only. Each
pin needs an accessible name including its text. Follow the focus-ring and `min-h-11` touch-target
idioms already used across `src/ui`.

**Visibility toggle.** A view command to show/hide all annotations, registered the same way other
view commands are (see the `editor.view.*` family). Hiding is a view state, not a document
mutation — it must not create a history entry or mark the document dirty.

## Entry point

Add the interaction the way the codebase already adds tool-like affordances — check
`src/lib/toolbarNav.ts`, `src/lib/keymap.ts`, `src/lib/contextualActionBar.ts`, and the command
registry, and follow whichever pattern fits. It must be reachable from the command palette. Pick a
keyboard shortcut only if an uncontested one exists; do not displace an existing binding.

## Out of scope — do NOT do these

- **PSD and OpenRaster interop.** `guides` appear in `src/lib/project/photoshop.ts` and
  `openRaster.ts`. Annotations are `.gimpshop`-only for now. Do not touch those importers/exporters.
- **Rendering annotations into a proof export.** A "burn notes into a client proof" mode is a
  plausible future feature and is explicitly not this task. The invariant for now is absolute:
  annotations never reach exported pixels.
- **Agent access.** Do not add annotation commands to `src/lib/automation/`, the editor command
  registry's agent-facing surface, or the MCP tool catalog. This is a human-only feature in this
  milestone.
- Author/colour/threading fields on the model.
- Any change to bundle-budget constants or the WASM allowlist gate.

## Docs

- `docs/USER_GUIDE.md` — document creating, editing, moving, deleting, hiding, and the fact that
  notes never appear in exports.
- `docs/ARCHITECTURE.md` — add annotations where guides are described.
- `PLAN.md` — an IMP27 entry with acceptance criteria and resulting status.

## Verification

    npm run typecheck
    npm run build
    npx vitest run

Report actual output. `scripts/agent-run-gemini-canary.test.ts` has one **known pre-existing
failure** unrelated to this work (empty replay corpus exits 0 where the test expects 2). It fails at
baseline. Leave it untouched and do not count it.

Acceptance criteria:

1. Typecheck and build clean; suite green except the one known pre-existing canary failure.
2. `PROJECT_VERSION` unchanged; pre-existing archives load; zero-annotation documents serialize
   byte-identically to before.
3. A test per export/flatten/snapshot/thumbnail/agent-preview path proving annotations are absent
   from produced pixels.
4. Add/move/edit/delete are undoable; text editing coalesces.
5. Pins hold constant screen size across zoom and stay anchored under pan.
6. Canvas tool input still works with the overlay present.
7. Keyboard reachable with accessible names.
8. Visibility toggle creates no history entry and does not dirty the document.
9. Bundle measured before and after, both reported, no budget constant changed.

## Final report

State every file changed and why; the text-edit coalescing rule; every pixel-producing path you
audited for annotation leakage and how each is covered; before/after bundle numbers; and anything
in this spec that turned out to be wrong about the existing code.

The tree has uncommitted IMP25 and IMP26 work. Do not revert, stash, amend, or commit it, and do
not commit your own work.
