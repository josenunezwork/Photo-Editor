# ADR draft (freefirst): Ask shows a free tool before the paid way, and the windows only a person opens

- Status: accepted (decided by lane freefirst under the owner's delegation of product decisions)
- Date: 2026-12-28

Ask may show a button for a window that only a person opens: a collage, a calendar, a film, the same photo in another size.
The person's press opens the window; nothing opens, runs or is saved before it, and commands that act at once (Save All) stay out.
Programs and models gain nothing: `EditorCommandRegistry`, which they read, still leaves out every `humanOnly` command.
Ask takes these windows from the person's own list (`personCommands`, `opensWindow`) and runs none of them by itself.
Where a free tool comes close to a wish, it stands before the engine's Send card, which opens from a button below it. A press of
Send that starts at once with remembered settings still does, and what is sent and paid does not change.
