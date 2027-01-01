# ADR draft — The Python desk's store has a size, and lets the oldest answers go

Decided by the lane that built it, 31 December 2026.

**Why.** The store keeps what costly calls gave, so that the same call costs nothing the next time. It only grew.

**What may now happen.**
- Over 2 GB the answers whose last use is longest ago are deleted, without a question, down to 1.6 GB. The numbers stand in one place (`STORE_SIZE` in `desktop/scripts/pydesk/deskStore.ts`).
  All that lies there can be worked out again from the photo.
- A store looks how large it is at its first save and then after each 100 MB it kept. No save waits for that, and a desk that closes does. Between two looks a store may be over its size, by 100 MB for each process that saves.
- An answer is one file now, `<print>.answer`. What was kept before is read as it is, and goes by the same rule. A damaged answer is deleted when it is read, and worked out again.

**What still may not happen.**
- An answer that an open desk has read or kept is not deleted, in whatever process that desk is. So a store in which all is in use stays over its size until a desk closes.
- Nothing is deleted in that folder but the names the store itself gives. The finder's masks, where somebody puts them in a folder beneath it, are not touched and not counted.

**How several processes get on.** There is no lock that a dead process could leave shut. Whoever uses an answer writes that down before it reads; whoever clears renames an answer first and looks who uses it
after that. Whether a process still runs is asked of the system by its number. If the number was given to another program since, the answers of the dead one stay until that program ends.

**Left open.**
- Two Macs on one shared folder do not see each other's processes.
- A program from before this change that uses the same store says nowhere what it uses.
- A process that dies while it deletes an answer of the old form may leave that one's masks, which are then neither counted nor deleted.
