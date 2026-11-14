# Documentation Screenshots

These are the canonical product captures used by the task-shaped manual, root README, User Guide,
and Architecture guide. They document deterministic product states rather than isolated marketing
crops. `scripts/docs-screenshot-manifest.ts` is the source of truth for the canonical file set and
its manual homes. Refresh the set with `npm run docs:screenshots`; validate references,
dimensions, alt text, and file budgets with `npm run docs:check`.

## Capture Contract

- Chromium, dark color scheme, animations disabled, and a clean browser profile.
- Set **Show Ask when a photo opens** explicitly off for this atlas, so opening fixture photos
  preserves each state's intended layout. The Ask state opens Ask with the top-bar button.
- 1600 × 900 CSS-pixel layout at device scale 0.8, producing 1280 × 720 JPEG files.
- Editor-state captures use the bundled **Layered sample project** at canvas zoom 47%. Most select
  **Editable headline text**; the non-destructive-adjustment state deliberately selects **Base
  gradient plate**, the layer that receives the asserted effect.
- The Project Hub capture uses the clean-profile **Start** section before any document is opened.
- The Ask capture opens `samples/scene.png` through the ordinary Open input. This keeps its
  whole-photo example independent of the layered sample's Inspector demonstration. Supported
  opaque layer stacks can also receive on-device whole-photo drafts.
- Project Detail uses three bundled sample images. The fixture uses no credentials, user files, or hosted state.

- No transient toast, tooltip, busy state, browser error, or horizontal viewport overflow.
- Lowercase kebab-case filenames and a 500 KB maximum per image.
- Every state is captured to Playwright's output directory first. The canonical files are promoted only after every
  manifest state and browser-error assertion passes. Promotion snapshots the previous files and restores them after a reported
  copy failure, so a late scenario never touches the canonical set and a handled promotion failure does not leave a subset.
- Export waits for a decoded, encoded preview and checks readiness before and after each capture; a stable loading frame is rejected.
- A frame is written only after two consecutive whole-window captures are byte-identical. This complements DOM/font
  settling by proving that the current WebGL frame reached the page compositor.

> **`docs:check` does not test the capture.** It validates the image files, their references,
> dimensions, alt text, byte budgets, and the canonical-state table below, and passes just as happily
> on months-old screenshots. The refresh script itself was broken for weeks and nothing noticed.
> **Run the refresh, not just the check** — and if the refresh fails, fix the spec rather than
> shipping stale images.

The wider logical viewport keeps the complete Pro dock visible while retaining a compact 16:9 documentation asset.
Do not replace these with crops: each image should show the editor state and the surrounding chrome honestly.

## Canonical States

| File | Required state |
| --- | --- |
| `project-hub.jpg` | Clean-profile Start section, Essentials mode, with the primary start actions and layered-sample shortcut visible. |
| `essentials-workspace.jpg` | Essentials mode, Focus Dock on Layers, contextual next-action strip visible. |
| `command-center.jpg` | Same Essentials document with the outcome-first command center open on its contextual next-action cards. |
| `preferences.jpg` | Same Essentials document with Preferences open, including workspace, appearance, and workspace controls. |
| `pro-workspace.jpg` | Same document and zoom in Pro mode, widened split dock with Layers selected, its active row in view, and Inspector visible. |
| `non-destructive-adjustment.jpg` | Pro Inspector after one real Brightness-Contrast node is added to Base gradient plate at Brightness 0.1 and Contrast 0.1; the scenario proves a canvas-pixel delta, native Undo/Redo, and exact pixel restoration before resetting. |
| `export-for-web.jpg` | Pro mode, **File > Export for Web** in its full form, PNG, Grid preview, **Layer** scope, transparent 474 × 152 source capture. |
| `pixel-provenance.jpg` | Read-only inspection of a fixed layered-sample texel, with real GPU checkpoint tables visible and no revision/history change. |
| `history-scrubber.jpg` | Two real edits in History while the earlier opacity state is visually scrubbed; the current revision and undo stack remain unchanged. The visible enlargement blur records the current 112 px preview-cache behavior. |
| `project-detail.jpg` | Local **Scene Study** project read top to bottom from its header: three bundled images dropped on the project, the import result and the reject's saved result, a rating, a pick and a reject in frame. The saved blue colour is checked in Project options → Color Label, then the menu closes for the capture. The panel is taller than this viewport, so the **Notes** disclosure sits below the fold; it is asserted open and its saved value asserted, not shown. |
| `ask-checked-draft.jpg` | Ask on `samples/scene.png` after a warmer on-device draft settles: the reply and composer beside the photo; Strength, Before, Discard and enabled Keep on the photo bar; More Options closed. Revision, History and effect count remain unchanged, and the scenario observes no request to a non-app origin. The initial Ask screen is retained separately in the test output. |

## What the Atlas Proves

Each image is paired with semantic browser assertions for the state named above. Those checks establish that the
required controls and data were present, read-only views did not mutate revision/history, and the page had no browser
errors or horizontal viewport overflow at capture time. The images remain illustrations, not substitutes for keyboard,
screen-reader, persistence-failure, cross-browser, or short-phone tests. A caption must not claim behavior that is not
visible in the image or asserted by its capture scenario.

The whole-window composition is intentional: it also exposes collisions, weak hierarchy, misleading copy, and control
density that a cropped dialog shot would hide. Findings are recorded in the IMP31R deviation log when they require
product-code work outside this docs-and-scripts lane; this file remains the capture contract and state manifest.

### Live provider evidence is a different class

Real-provider screenshots never enter this canonical directory. They are dated observations generated only from the
fixed synthetic Agent Run fixture, after explicit live and remote-content admission, and live under
[`docs/evidence/live-gemini/`](../evidence/live-gemini/). Their opt-in capture path preserves the default live suite's
artifact-free posture and adds a visible-text leak scan, exact source selection, proposal-before-approval assertion,
native mutation witness, and Ledger receipt. See the
[live Gemini evaluation playbook](../agents/agent-run-live-gemini-evaluation.md) and
[evidence ledger](../evidence/agent-run-live-gemini-ledger.md).

Do not replace a deterministic atlas image with a live-provider observation. A model-backed frame can document one
dated evaluation result; it cannot become a reproducible product-state contract.

Refresh the set whenever the Project Hub, command center, Preferences, workspace toggle, Focus Dock,
Pro dock, sample document, adjustment Inspector, canvas action strip, Export for Web, provenance,
Ask, History, or Project Detail layout changes materially. After capture, inspect
every manifest image at full resolution and run:

```bash
npm run docs:check
git diff -- docs/screenshots
git diff --check
```

The social preview is maintained separately as `public/og-image.svg`. Run `npm run docs:og-image` after changing its
copy or design; `public/og-image.jpg` is the generated 1200 × 630 asset consumed by Open Graph and Twitter metadata.
