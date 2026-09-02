// The geometry is intentionally canonical and eager: text rasterization and
// inline WYSIWYG must agree on source indices, trailing separators, tracking,
// and aligned widths. This module is only the editor-facing import surface.
export {
  resolveTextEditingLayout,
  type TextEditingLayout,
  type TextEditingLine,
  type TextFragment,
  type TextStyleApplier,
} from './text';
