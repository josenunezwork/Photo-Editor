# Saving, exporting, and delivery

Save a project to keep working; export to create a file for another app, a site, or delivery. These operations have different results.

## Save the editable document

Choose **File ▸ Save Project** (`Cmd/Ctrl+S`) and name the `.gimpshop` project. It stores the editor’s document state so you can reopen and continue. Save after a meaningful change and before closing a tab. Browser recovery can restore some unsaved state after a failure, but it is not a durable file and may have less history or precision.

## Export a flattened file

Choose **File ▸ Export for Web…** (`Shift+Cmd/Ctrl+E`), then choose a format, name, scope, and any size or quality settings. Review the preview before exporting.

[![Export for Web preview cropped to the selected text layer](../screenshots/export-for-web.jpg)](../screenshots/export-for-web.jpg)

| Output | Use it when | Transparency |
| --- | --- | --- |
| PNG | You need lossless web pixels or transparency | Preserved |
| JPEG | You need a smaller photographic delivery | Flattened against a background |
| WebP or AVIF | Your destination accepts a modern web format | Check the preview and destination support |
| TIFF | You need a lossless raster delivery, including the available deep-colour path | Preserved where the selected export supports it |
| BMP | You need a basic bitmap | Flattened against a background |
| PDF | You need a document-style raster delivery | See the dialog’s output summary |

Every listed export writes RGB output; it is not a CMYK separation workflow. The dialog identifies metadata and density choices that the selected format can carry. If an option is disabled, switch to a format that supports it or omit that data.

## Exchange a layered file

Use the OpenRaster or Photoshop export commands when another editor needs a layered file. Those are interchange formats, not a promise that every effect, mask, text setting, vector, guide, or blend behavior will survive unchanged. Keep the `.gimpshop` project and inspect export warnings.

## Check delivery

Open the exported file in its destination when fidelity matters. Confirm dimensions, visible layers, background treatment, and colour. A successful download only proves the browser created a file; it does not prove that another application interprets it as intended.
