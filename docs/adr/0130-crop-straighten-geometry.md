# ADR 0130: Crop and straighten share one geometry command

Status: Accepted.

Decided by the planning session under the owner's delegation.

Crop already retains raster sources and changes canvas dimensions and layer offsets.
Straightening uses the existing affine and perspective layer model before that crop,
with one History publication and exact Undo. A transient rendering document shows
rotation without publishing to the document or writing History. Auto analyses a
384-pixel local composite using Sobel edges and Hough voting; its angle is a proposal,
never an automatic commit. No provider, upload, dependency or persisted format is added.

The default constraint shrinks the requested rectangle toward the document centre
until its inverse-rotated corners are inside the source canvas. The person can turn
it off to include empty corners. Crop presets, custom aspect and orientation are
session settings. Guides and layout frames remain canvas-aligned and follow the
existing crop translation; photo annotations follow the rotated photo.

The model has no crop node or stored pre-crop frame. Source pixels stay available,
but reopening Crop edits the current canvas; Undo restores the earlier frame.
Straightening controls explain their unavailability for documents with group or
adjustment masks: those document-grid masks cannot share the metadata-only preview.
Raster layer masks rotate with their layer and remain supported.
