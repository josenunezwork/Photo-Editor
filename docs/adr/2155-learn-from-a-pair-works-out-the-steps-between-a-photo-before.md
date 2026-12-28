# ADR 2155 — Learn From a Pair works out the steps between a photo before and after its edit

- Status: accepted, 2026-12-27
- Decided by: the owner, who asked for it as "show it one finished photo, and it works out the steps"

## What was decided

**Filter ▸ Color ▸ Learn From a Pair…** takes one photo before and after an edit. It works out at most six of the app's own adjustments that
lead from one to the other, shows them with their values, and lays them on the open photo as one step of History. They can be saved as a Look,
and given to the other photos of a project through Give This Edit.

- The two photos are laid on each other first, so a slight crop or turn does not count as an edit.
- Places that were painted, replaced or taken away are left out of the reading and named in a sentence. No step pretends to do them.
- The steps are found by trying the same functions that draw the adjustments, not by a model. Fewer steps win when they do as well.

## What a program may do

`editor.image.learn-from-pair` takes the places of two open photos in the row of tabs, `before` and `after`, and nothing else. It is one
ordinary, reversible edit of the open photo, so it needs no confirmation. It opens no file and reads no photo that is not open.

## What stays as it was

Nothing is sent, downloaded or paid for: it all happens in a worker on the device. Nothing new is kept, except a Look when a person saves one.
