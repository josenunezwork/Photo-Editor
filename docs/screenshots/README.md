# Documentation Screenshots

These are the canonical product captures used by the task-shaped manual, root README, User Guide,
and Architecture guide. They document deterministic product states rather than isolated marketing
crops. `scripts/docs-screenshot-manifest.ts` is the source of truth for the canonical file set and
its manual homes. Refresh the set with `npm run docs:screenshots`; validate references,
dimensions, alt text, and file budgets with `npm run docs:check`.

## Capture Contract

- Chromium, dark color scheme, animations disabled, and a clean browser profile.
- 1600 × 900 CSS-pixel layout at device scale 0.8, producing 1280 × 720 JPEG files.
- Editor-state captures use the bundled **Layered sample project** at canvas zoom 47%. Most select
  **Editable headline text**; the non-destructive-adjustment state deliberately selects **Base
  gradient plate**, the layer that receives the asserted effect.
- The Project Hub capture uses the clean-profile **Start** section before any document is opened.
- The Ask capture is the one editor state that does **not** use the layered sample project. Ask's
  assignment compiler admits a one- or two-layer identity raster stack, so the sample project's
  seven layers and editable text layer are refused by contract; that state opens the bundled
  `samples/scene.png` through the ordinary Open input instead, at the fit zoom the app chooses.
- Project Detail uses three bundled sample images. Agent Run uses its shipped, keyless local planner: its first frame
  stops before acknowledgement, and its second checks the local-only acknowledgement but stops at exact proposal
  review before approving the proposed edit. The scenario observes every HTTP request from opening the workspace through both captures
  and requires zero requests to non-app origins. Neither fixture uses credentials, user files, or hosted state.
- No transient toast, tooltip, busy state, browser error, or horizontal viewport overflow.
- Lowercase kebab-case filenames and a 500 KB maximum per image.
- Every state is captured to Playwright's output directory first. The canonical files are promoted only after every
  manifest state and browser-error assertion passes. Promotion snapshots the previous files and restores them after a reported
  copy failure, so a late scenario never touches the canonical set and a handled promotion failure does not leave a subset.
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
| `export-for-web.jpg` | Pro mode, **File > Export for Web**, PNG, Grid preview, **Layer** scope, transparent 474 × 152 source capture. |
| `pixel-provenance.jpg` | Read-only inspection of a fixed layered-sample texel, with real GPU checkpoint tables visible and no revision/history change. |
| `agent-run-local-preview.jpg` | 640 px-wide Agent workspace; keyless local planner with a goal and exact preview prepared; the no-network acknowledgement remains unchecked, no edit has run, and the scenario observed no request to a non-app origin. |
| `agent-run-local-proposal-review.jpg` | The same 640 px-wide keyless run after a reviewed local read-only check, stopped on its Brightness-Contrast proposal decision with the goal, predicted effect, Approve, and Start Over visible; the exact review region is asserted at 0.1/0.1, revision and History remain unchanged, and no request reached a non-app origin. |
| `history-scrubber.jpg` | Two real edits in History while the earlier opacity state is visually scrubbed; the current revision and undo stack remain unchanged. The visible enlargement blur records the current 112 px preview-cache behavior. |
| `project-detail.jpg` | Local **Scene Study** project read top to bottom from its header: three bundled images, a color tag, a rating, a pick, a reject and the **Notes** disclosure header all in frame. Since `4595648b` added the **Continue This Project** band the panel is taller than this viewport, so the notes text itself sits below the fold; the disclosure is asserted open and its saved value asserted, not shown. |
| `ask-checked-draft.jpg` | Ask beside the canvas on the bundled `samples/scene.png` photo after one whole-photo request settled on the keyless on-device route: the **Ask Draft Preview** label over the canvas, the **Checked Draft** stage line, the **Work With Me** involvement mode, the draft's own review actions, and an enabled **Keep** with its "one editable change … undo it in History" reason. The conversation transcript — including the asserted **Working Understanding** interpretation — is compressed out of frame at this viewport. Nothing is kept: the status bar still reads **No unsaved changes**, revision, History and the effect count are unchanged, and the scenario observed no request to a non-app origin. |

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
Ask, Agent Run review, History, or Project Detail layout changes materially. After capture, inspect
every manifest image at full resolution and run:

```bash
npm run docs:check
git diff -- docs/screenshots
git diff --check
```

The social preview is maintained separately as `public/og-image.svg`. Run `npm run docs:og-image` after changing its
copy or design; `public/og-image.jpg` is the generated 1200 × 630 asset consumed by Open Graph and Twitter metadata.
