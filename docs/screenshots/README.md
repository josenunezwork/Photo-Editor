# Documentation Screenshots

These are the canonical product captures used by the task-shaped manual, root README, User Guide, and Architecture
guide. They are an evidence atlas of real, deterministic product states—not a gallery of isolated marketing crops.
Refresh them with `npm run docs:screenshots`; validate references, dimensions, alt text, and file budgets with
`npm run docs:check`.

## Capture Contract

- Chromium, dark color scheme, animations disabled, and a clean browser profile.
- 1600 × 900 CSS-pixel layout at device scale 0.8, producing 1280 × 720 JPEG files.
- Editor-state captures use the bundled **Layered sample project**, canvas zoom 47%, and **Editable headline text** selected.
- The Project Hub capture uses the clean-profile **Start** section before any document is opened.
- Project Detail uses three bundled sample images. Agent Run uses its shipped, keyless local planner and stops before
  acknowledgement; the scenario observes every HTTP request from opening the workspace through capture and requires
  zero requests to non-app origins. Neither fixture uses credentials, user files, or hosted state.
- No transient toast, tooltip, busy state, browser error, or horizontal viewport overflow.
- Lowercase kebab-case filenames and a 500 KB maximum per image.
- Every state is captured to Playwright's output directory first. The canonical files are promoted only after all ten
  scenarios and browser-error assertions pass, so a late scenario failure cannot partially refresh this directory.

The wider logical viewport keeps the complete Pro dock visible while retaining a compact 16:9 documentation asset.
Do not replace these with crops: each image should show the editor state and the surrounding chrome honestly.

## Canonical States

| File | Required state |
| --- | --- |
| `project-hub.jpg` | Clean-profile Start section, Essentials mode, with the primary start actions and layered-sample shortcut visible. |
| `essentials-workspace.jpg` | Essentials mode, Focus Dock on Layers, contextual next-action strip visible. |
| `command-center.jpg` | Same Essentials document with the outcome-first command center open on its contextual next-action cards. |
| `preferences.jpg` | Same Essentials document with Preferences open, including workspace, appearance, and workspace controls. |
| `pro-workspace.jpg` | Same document and zoom in Pro mode, widened split dock with Layers selected, its active row in view, and Inspector visible; History shares the upper group but is not selected in this frame. |
| `export-for-web.jpg` | Pro mode, **File > Export for Web**, PNG, Grid preview, **Layer** scope, transparent 476 × 152 source capture. |
| `pixel-provenance.jpg` | Read-only inspection of a fixed layered-sample texel, with real GPU checkpoint tables visible and no revision/history change. |
| `agent-run-local-preview.jpg` | Keyless local planner with a goal and exact preview prepared; the no-network acknowledgement remains unchecked, no edit has run, and the scenario observed no request to a non-app origin. |
| `history-scrubber.jpg` | Two real edits in History while the earlier opacity state is visually scrubbed; the current revision and undo stack remain unchanged. The visible enlargement blur records the current 112 px preview-cache limitation tracked by IMP31. |
| `project-detail.jpg` | Local **Scene Study** project containing three bundled images, notes, a color tag, a rating, a pick, and a reject. |

## What the Atlas Proves

Each image is paired with semantic browser assertions for the state named above. Those checks establish that the
required controls and data were present, read-only views did not mutate revision/history, and the page had no browser
errors or horizontal viewport overflow at capture time. The images remain illustrations, not substitutes for keyboard,
screen-reader, persistence-failure, cross-browser, or short-phone tests. A caption must not claim behavior that is not
visible in the image or asserted by its capture scenario.

The whole-window composition is intentional: it also exposes collisions, weak hierarchy, misleading copy, and control
density that a cropped dialog shot would hide. Improvement findings discovered while maintaining this atlas are tracked
in `.codex/imp31-detail-refinement.md`; this file remains the capture contract and state manifest.

Refresh the set whenever the Project Hub, command center, Preferences, workspace toggle, Focus Dock, Pro dock,
sample document, canvas action strip, Export for Web, provenance, Agent Run review, History, or Project Detail layout
changes materially. After capture, inspect all ten images at full resolution and run:

```bash
npm run docs:check
git diff -- docs/screenshots
git diff --check
```

The social preview is maintained separately as `public/og-image.svg`. Run `npm run docs:og-image` after changing its
copy or design; `public/og-image.jpg` is the generated 1200 × 630 asset consumed by Open Graph and Twitter metadata.
