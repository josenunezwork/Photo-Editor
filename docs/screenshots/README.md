# Documentation Screenshots

These are the canonical product captures used by the root README, User Guide, and Architecture guide. Refresh them
with `npm run docs:screenshots`; validate references, dimensions, alt text, and file budgets with `npm run docs:check`.

## Capture Contract

- Chromium, dark color scheme, animations disabled, and a clean browser profile.
- 1600 × 900 CSS-pixel layout at device scale 0.8, producing 1280 × 720 JPEG files.
- The bundled **Layered sample project**, canvas zoom 47%, and **Editable headline text** selected.
- No transient toast, tooltip, busy state, browser error, or horizontal viewport overflow.
- Lowercase kebab-case filenames and a 500 KB maximum per image.

The wider logical viewport keeps the complete Pro dock visible while retaining a compact 16:9 documentation asset.
Do not replace these with crops: each image should show the editor state and the surrounding chrome honestly.

## Canonical States

| File | Required state |
| --- | --- |
| `essentials-workspace.jpg` | Essentials mode, Focus Dock on Layers, contextual next-action strip visible. |
| `pro-workspace.jpg` | Same document and zoom in Pro mode, widened split layer/history and Inspector dock visible. |
| `export-for-web.jpg` | Pro mode, **File > Export for Web**, PNG, Grid preview, **Layer** scope, transparent 476 × 152 source capture. |

> **`docs:check` does not test the capture.** It validates the image FILES — references, dimensions,
> alt text, byte budgets — and passes just as happily on months-old screenshots. The refresh script
> itself was broken for weeks and nothing noticed: its Export-for-Web locator still spelled the
> ellipsis as three ASCII dots after the menus migrated to the Unicode `…` that
> `check-ui-contract` rule 2 requires, so `npm run docs:screenshots` timed out every time while
> `npm run docs:check` stayed green. **Run the refresh, not just the check** — and if the refresh
> fails, fix the spec rather than shipping the stale images.

Refresh the set whenever the workspace toggle, Focus Dock, Pro dock, sample document, canvas action strip, or Export
for Web layout changes materially. After capture, inspect all three images at full resolution and run:

```bash
npm run docs:check
git diff --check
```

The social preview is maintained separately as `public/og-image.svg`. Run `npm run docs:og-image` after changing its
copy or design; `public/og-image.jpg` is the generated 1200 × 630 asset consumed by Open Graph and Twitter metadata.
