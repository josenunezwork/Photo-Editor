# ADR 0158 — Save Writes a Project Photo Back to Its Project

Status: Accepted. Decided by the planning session under the owner's delegation on 2026-11-18.

## Decision

For a document that was opened from a project photo, Cmd/Ctrl+S, File → Save and the save-state
chip's primary action save a new version of that photo into the project. They use the existing
guarded project save: the photo's own stored head is compared inside the write transaction, the
previous head stays in the version list, and a save that would overwrite a change this tab has
not seen is refused with "This photo changed in another tab." and the choices Reload Latest and
Save as New Version. A save with nothing to save writes nothing and says the photo is already
saved; it never converts a file-backed photo to a stored snapshot.

Writing a `.gimpshop` file is a separate, named action, Save a Copy as File…. It becomes the
primary action only when the photo or its project no longer exists.

A document that is not linked to a project saves exactly as before (ADR 0036).

## What does not change

The command id `editor.file.save-project` is unchanged. Through the automation bridge it still
runs the archive writer, for linked and unlinked documents alike, so command-line callers see no
change; the project save for automation remains `save-version`. The automation manual says so.

## Why

Before this decision the obvious save wrote a file to disk and left the project untouched, while
the status chip read "Unsaved in project" and its dialog sent the person to Ask or Photo Details
to save. A person editing a project photo expects Save to update the project.

## Consequences

Each save of a changed project photo uses one of the photo's version slots; a full shelf refuses
and evicts nothing. Every route that commits a new head for the open document records one save
receipt after the transaction completes, so the chip and the leave prompts agree with what is
stored.
