# GIMPshop Web manual

This manual explains how to use the editor that is in this repository. It is written for people editing images, not for contributors changing the application. Menu labels are shown in **Title Case**; `Cmd` means `Ctrl` outside macOS.

## Start with the outcome you need

| If you want to… | Read |
| --- | --- |
| Open an image, make a first edit, and save it | [Overview and first run](overview.md), then [Documents and files](documents-and-files.md) |
| Navigate a large image or set guides | [Canvas navigation and view](canvas-and-view.md) |
| Keep an edit adjustable | [Non-destructive adjustments](adjustments.md) |
| Build a composite or use a mask | [Layers, groups, and masks](layers.md) and [Selections and masks](selections.md) |
| Retouch, paint, or fill pixels | [Painting, filling, and retouching](painting.md) |
| Add type, a path, or a shape | [Text and vector layers](text-and-vector.md) |
| Resize, crop, or transform content | [Transform, crop, and image operations](transform-and-crop.md) |
| Choose colour, inspect a profile, or read scopes | [Colour, profiles, and scopes](color-management.md) |
| Undo, compare prior work, or keep a named point | [History, undo, and the visual scrubber](history-and-undo.md) |
| Export a flattened delivery file | [Saving, exporting, and delivery](saving-and-export.md) |
| Work by keyboard or find a command | [Shortcuts and the command palette](shortcuts-and-command-palette.md) |
| Change the workspace, copy a handoff, or inspect notifications | [Preferences, the action bar, and handoff](preferences-and-shell.md) |
| Organize several documents locally | [The Project Hub](project-hub.md) |
| Use the editor with a keyboard or screen reader | [Using GIMPshop Web with assistive technology](accessibility.md) |

The editor’s optional agent and hosted workflows have their own chapters: [Ask](ask.md), [Agent Run](agent-run.md), [AI & Automation](ai-and-automation.md), [Automation recipes](automation-recipes.md), [Reviewed procedures](reviewed-procedures.md), [Pixel Provenance Inspector](provenance-inspector.md), [Hosted access](hosted-access.md), and [Performance and privacy](performance-and-privacy.md).

## A reliable first session

1. Open the **Project Hub** and choose **New Canvas** or **Open File**.
2. Make a small reversible edit, such as adding an adjustment from **Image** or **Filter**.
3. Save an editable project with **File ▸ Save Project** (`Cmd/Ctrl+S`).
4. Use **File ▸ Export for Web…** (`Shift+Cmd/Ctrl+E`) when you need a delivery file.

An editable project and an export have different purposes. A `.gimpshop` project keeps the editor’s document data; PNG, JPEG, WebP, AVIF, TIFF, BMP, and PDF exports are flattened output. Interchange formats have their own limits; read [Documents and files](documents-and-files.md#formats-and-interchange) before relying on one.

## Product boundaries

GIMPshop Web edits in the browser. The default application keeps project data on the device. The optional hosted and agentic builds can add network-facing workflows, but those are separate build and consent boundaries; this manual does not treat them as part of ordinary local editing. See [Hosted access](hosted-access.md) and [Performance and privacy](performance-and-privacy.md) before using them.

## Related references

- [Capability matrix](../CAPABILITY_MATRIX.md) is the current shipped, gated, and not-promised boundary.
- [Glossary](../GLOSSARY.md) defines product and automation terms.
- [Architecture](../ARCHITECTURE.md) and [Automation reference](../AUTOMATION.md) are contributor documents.
- [Documentation index](../README.md) routes all project documentation.
