# ADR 2123 — The sizes of one picture stay linked, and a change goes over at one press

Status: proposed, 25 December 2026, decided by the linkedsizes lane on the owner's instruction that a poster changes once
and every size follows.

**Same in Another Size** made files that knew nothing of each other. A new date and one sponsor less took 43 presses in
two of them. Now the picture and the sizes made from it share a link.

- **Where it lives.** `sizeLink` in the document (`src/model/SizeLink.ts`) and, as an optional field, in the manifest of
  the project file. The file version stays the same: an older build shows the same picture and leaves the field out when
  it saves. Tabs, projects and recovery copies carry it with the document. A duplicated document is a picture of its own
  and starts without it.
- **What goes over.** Words, their look, shapes, pictures, masks, adjustments, styles, opacity and blending, whether a
  layer shows, its group, a layer added, a layer taken out. Place and size are each size's own and are never compared. A
  new layer goes where the rule that made the size puts it, and longer words are set to fit.
- **Who has news for whom.** Every size remembers, for each part of each layer, a short print of what it had when it last
  agreed with another one, which version that was, and the versions before it. So any size can give, a file that was
  closed for a week never brings an old date back, and where two sizes changed the same part neither wins by itself.
- **When.** Only at a person's press, never while they work: the tabs of the sizes that are behind carry a mark and
  **Update Sizes** stands beside them. The change is one History step in each size, and Undo All takes all of them back.
- **Changed in two of them.** Words, a look or a picture that a person changed in more than one size, or took out of one and
  worked on in another, are shown side by side, each size's own. One choice holds for all sizes; **Leave each as it is**
  keeps every one, and that size is asked again only when the others change it once more.
- **Sent together.** Export Image offers all open sizes in one press. Each goes out as it last did, by itself or with the
  others; one that never did takes the format of the picture beside it, in its own pixels. How a size went out is kept in
  the browser under the size's own id, so it holds after the file was closed. Sizes that lack a change are brought up to
  date first where the button says so; Quick Export asks before it does.
- **Saved together.** The first save of a size puts it into the project that holds the picture or another open size of it.
  Where there is none yet, the new project gets the picture's name, not that of its square. A photo that lies in a project
  counts as changed when sizes are made from it, because the copy there does not know them yet.
- **Pixels are compared, not painted over.** The prints of a layer's pixels are taken once the hand has rested, and again
  before an update, so a stroke made in one size is not lost to another.

What a person changed in one size and has not given to the others is offered from there. Left as it is through the next
update, it is taken to be meant for that size only and is not offered again.
