# Keep refuses a draft made before the look was changed

Status: draft (lane ps-m1-stale-keep), 2026-12-17. Decided by the lane under delegated product authority.

## Earlier behaviour

Keep compared a draft's look version with the newest saved version of the same look only when either version had
added parts (bound capability steps). When neither had any, a draft made before the person changed and saved the
look was still ready, and Keep published it. Changing a look's background from white to grey and saving left every
white draft keepable.

## Decision

1. Keep answers `stale-look` for a draft whose look version is older than the newest saved version of the same look
   in the same project, when that newer version has a different content digest. No publication, journal entry or
   History command is written for it. The draft is not deleted; using the look again makes a new one.
2. A rename alone is not a change. A saved version's content digest covers the look's name, and a hand-built look
   also copies the name into its recipe's name, so a rename is a newer version with another digest. Keep digests
   the newer definition with the older names put back; if that equals the draft's digest, the draft stays keepable.
   Any other difference refuses.
3. The refusal applies on both Keep routes: before publication, and again when a prepared Keep that waited behind
   another reaches its turn (the saved look may change while it waits).
   Known window, accepted: a photo kept by hand, or in Keep All when the lookahead could not be prepared, is checked
   once, before its photo lock and its full-size render. A look saved during that render does not refuse that photo.
   Closing it needs a second saved-look read per photo, which Keep's timing budget does not allow; the next photo is
   checked against the new look.
4. Keep All from the project page returns how many drafts were refused because the look changed (`earlierLook`)
   and how many because the editor no longer runs their look version (`editorUpdated`), next to how many were kept,
   and accepts an only-these set of ready photos. Keep names the cause of every `stale-look` to its caller
   (`editor-updated`, `look-changed`, `look-unreadable`); the outcome itself stays one value, so every existing
   caller still refuses.
5. A re-proof after an editor update is not a change the person made. Re-proving saves a successor whose content
   differs (rebound step digests, filled-in defaults), but re-proof is offered only for a version the installed editor
   no longer runs, and Keep's catalog check refuses drafts of that version first, as it did before this decision. So
   those drafts are counted as `editorUpdated`, never as made before the person changed the look. Exempting re-proof
   normalisation from the content comparison was rejected: it would change nothing for those drafts, and normalising
   parameter defaults would also hide a margin the person changed.
6. A draft whose own look version was deleted while an older version of the look is still saved is kept. Refusing
   needs a newer saved version with other content, and here nothing newer exists: the person deleted a version rather
   than saving a different look, and the draft still shows what Keep would write. Refusing would leave drafts no
   action except a new run could make keepable, for a change the person never made to the look.
7. The same rule is readable for a whole run without keeping anything (`projectMethodRunLookRefusal`), so the page
   can leave out of its ready count, and out of the full-size pass, drafts Keep would refuse. It reads the saved looks
   once per run and writes nothing; Keep still checks each photo itself.

## Why

A kept photo could otherwise differ from the look the person now sees under that look's name, with nothing saying so.

## Unchanged

- Photos already kept stay kept, and their Undo works as before. Keep Again of a photo that was kept and then undone
  is a new Keep: once the look has changed since its draft was made, it is refused like any other such draft, and the
  Undo stays as it was.
- The refusal when an added part changed (`methodCapabilityBindingsSuperseded`) keeps its meaning and callers.
- A saved look that cannot be read still refuses. A look no longer saved at all is not refused by this rule.
- A newer version with identical content, or a saved version older than the draft's, is not refused.
- No result's pixels change; Keep reads the saved looks once per photo as before and adds only a comparison.

## Not decided here

- Until the copy owner adds a sentence for a changed look, one photo refused in Review or by hand shows the existing
  `stale-look` sentence, which speaks of an earlier version of the editor and does not say to use the look again.
  Keep already names the cause (`onStaleLook`), so the caller can choose that sentence when the cause is
  `look-changed` and keep today's sentence for `editor-updated`.
- The hub's "Look out of date" status follows the saved look's own stale flag, not this rule.
- A draft made by deliberately running an older saved version (Run again on an earlier version in the look's list)
  is refused whenever a newer version with other content is saved, even one saved before the run. The rule cannot
  tell "changed after the run" from "chosen older on purpose": a saved look version carries no save time, and a run
  does not record which version was newest when it started. The same was already true of the added-part rule. A fix
  needs one of those two facts stored, which is a stored-format change for the look library's owner.
