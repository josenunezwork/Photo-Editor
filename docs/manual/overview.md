# Overview and first run

Use this chapter to get from an empty browser tab to an editable project. You need a current desktop browser with WebGL2 available; the editor reports a rendering problem if the required graphics capability is unavailable.

## Start editing

1. Open the **Project Hub**. Choose **New Canvas** for a blank document or **Open File** for an image or project.
2. Pick a tool from the toolbar, then use the **Tool Options** bar for that tool’s settings.
3. For an adjustable colour or tonal change, use an effect from **Image** or **Filter**. The selected layer’s Inspector holds the effect stack.
4. Save with **File ▸ Save Project** (`Cmd/Ctrl+S`). Export is a separate command.

[![Essentials workspace with the Focus Dock and contextual next-action strip](../screenshots/essentials-workspace.jpg)](../screenshots/essentials-workspace.jpg)

## The two workspaces

**Essentials** keeps the next useful controls close to the canvas. **Pro** exposes the familiar docked panels, including Layers, Properties, History, Color, and Navigator. Change the workspace from **View** or **Preferences**. Neither mode changes document pixels or the file format.

The **Project Hub** is a library and launch surface. The editor opens documents in tabs; the hub remains available through **Window ▸ Project Hub** (`Cmd/Ctrl+Shift+P`).

## Find any command

Open the command palette with `Cmd/Ctrl+K`, type a command name, and press Enter. Commands that need a document or an eligible layer explain why they are unavailable. The full keyboard map is in [Shortcuts and the command palette](shortcuts-and-command-palette.md).

## Keep work editable

Layers, masks, adjustment stacks, text, vectors, guides, and selection information belong to the working document where the selected format supports them. Save a `.gimpshop` project before closing the tab. A flattened export does not become a substitute for that project.

## Common problems

- If a command is disabled, open or create a document, then select an appropriate layer or make a selection as the command requests.
- If you cannot see a docked panel, use **Window ▸ Panels**, switch to Pro, or reset the workspace from **Window ▸ Reset Workspace**.
- If imported pixels look different from the source, inspect the document colour settings and embedded-profile notice in [Colour, profiles, and scopes](color-management.md).

Continue with [Common workflows](common-workflows.md) for short routes through common work, or [Documents and files](documents-and-files.md) for file-format decisions.
