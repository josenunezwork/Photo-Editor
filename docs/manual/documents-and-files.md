# Documents, tabs, and file formats

Use a project file while editing and an export while delivering a flattened result. Start with **File ▸ New…** (`Cmd/Ctrl+N`) or **File ▸ Open…** (`Cmd/Ctrl+O`). You can also drag supported files into the editor.

## Work with documents

Each open document has its own layers, selection, history, view, and dirty state. Switch tabs to change documents. Close a tab only after saving work you need; session recovery is a fallback, not a replacement for a saved project.

Use **File ▸ Place as Layer** to add an image to the current document. **Replace Contents** replaces the active raster layer’s pixels and is for a deliberate source swap, not a non-destructive placement.

## Formats and interchange

| Format | Use it for | Important limit |
| --- | --- | --- |
| `.gimpshop` | Continue editing in GIMPshop Web | This is the editor’s own project format. |
| `.ora` OpenRaster | Exchange a layered document | Read compatibility warnings; another editor may not support every GIMPshop Web feature. |
| `.psd` | Import or export Photoshop interchange | PSD support is bounded; inspect import/export warnings before assuming parity. |
| PNG, JPEG, WebP, AVIF, TIFF, BMP, PDF | Deliver a flattened image | These exports do not retain the working layer stack as an editable project. Import support is determined by the file picker and decoder. |
| `.gimpshoproj` | Move a Project Hub project | It is a project-library archive, not a single-document export. |

The file picker and import result report unsupported or unsafe inputs. Keep the original source until you have checked the imported document.

## Save and export

Choose **File ▸ Save Project** to write a `.gimpshop` document. Choose **File ▸ Export for Web…** for a delivery file. For layered interchange, use the OpenRaster or Photoshop export commands and inspect the resulting warning list. Read [Saving, exporting, and delivery](saving-and-export.md) for output settings and colour boundaries.

## Common failures

- A disabled command usually means there is no open document or no eligible active layer.
- An import can refuse a file that exceeds a parser or working-memory limit. Reduce the source or use a supported flattened format.
- Do not assume opening a file preserves every property. Check layers, masks, type, effects, guides, and colour settings before continuing.
