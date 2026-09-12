# History, undo, and the visual scrubber

History lets you return an open document to an earlier recorded state. Use it while editing; save a project as well when the work matters.

## Undo and redo

Choose **Edit ▸ Undo** (`Cmd/Ctrl+Z`) or **Edit ▸ Redo** (`Shift+Cmd/Ctrl+Z`). The menu names the available action when it can. Undo and redo affect the active document only. A new edit after returning to an earlier state changes the available redo path.

## Use the History panel

Open the History panel in the Pro workspace. Select a state to move the document there. Search and filters help with a long sequence; the panel’s status describes when no history item matches. Use named snapshots for states you expect to revisit.

[![Pro History panel previewing an earlier opacity state as a visibly soft enlarged canvas preview](../screenshots/history-scrubber.jpg)](../screenshots/history-scrubber.jpg)

## Preview without committing a move

The visual scrubber previews a history point so you can compare it with the current result before navigating. The preview is an aid to decision making; it does not save a file or make a separate export.

## Limits

History consumes memory and can be trimmed. A snapshot can disappear when its supporting history is no longer available. Closing a document, clearing history, browser storage pressure, and an unsaved crash change what can be recovered. The panel cannot recreate a state that was never recorded or saved.

For a durable milestone, save a project file. For an explanation of a visible pixel, use [Pixel Provenance Inspector](provenance-inspector.md).
