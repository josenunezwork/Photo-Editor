# Draft ADR: a deleted look goes to Recently deleted

Status: draft (lane mb-s17-c, 2026-12-22). Decided by the lane under the owner's delegation of product choices; the
integrator numbers it. Narrows "delete by hand" in
[ADR 0303](0303-draft-adr-twelve-versions-of-a-look-never-dropped-while-in.md) to single versions.

## Context

Deleting a saved look removed all of its version rows at once. A look can represent real work, and a deleted project
already goes to Recently deleted and stays until the person removes it.

## Decision

1. **Delete moves the look.** One transaction puts the look's version rows, untouched, into one new row of the existing
   `imageMethods` store, removes the originals and renews the project's save fence. All versions go or none. If the look
   holds a version the person was not asked about, nothing is deleted.
2. **The new row** is `{ id, projectId, deletedAt, rows }`, with `id` =
   `["image-method-deleted", projectId, methodId, deletionId]`. Its key is a row family of its own, so no reader of saved
   looks sees it: a deleted look is not listed and cannot be run, scheduled or used by a watched folder.
3. **Restore** adds the same rows back and removes the deleted row. It refuses, and writes nothing, when a look with that
   id is saved now, when the project already has 20 looks, or when this build cannot list one of the rows (one such row
   would make every saved look of the project unreadable).
4. **Nothing expires**, exactly as for deleted projects. The person removes a deleted look with Delete Permanently.
5. **Bound:** 20 deleted looks per project (`MAX_DELETED_LOOKS`), each with at most 12 versions, so never more than a full
   list of saved looks. At the bound Delete refuses; an older deleted look is never dropped to make room.
6. Permanent project deletion, Forget for a project and the full clear of creative data remove deleted looks too.

## Consequences

- No migration and no database version change: the store and its key path are unchanged and existing rows are not
  rewritten. A build from before this change ignores the new rows. If such a build permanently deletes the project, it
  leaves those rows behind; the current build removes them at its next start (`removeDeletedLooksWithoutProject`). If
  such a build forgets a project's saved context, its deleted looks stay listed until the person removes them.
- Deleting one version of a look that has others is still final, and says so.
- Nothing leaves the device.
