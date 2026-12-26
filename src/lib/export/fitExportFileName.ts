const MAX_EXPORT_NAME_BYTES = 255;
const UTF8_ENCODER = new TextEncoder();

function utf8ByteLength(value: string): number {
  return UTF8_ENCODER.encode(value).length;
}

/** Trims `value` on Unicode code-point boundaries so its UTF-8 encoding fits within `maxBytes`. */
function trimUtf8Bytes(value: string, maxBytes: number): string {
  if (maxBytes <= 0) return '';
  if (utf8ByteLength(value) <= maxBytes) return value;
  let bytes = 0;
  let end = 0;
  for (const char of value) {
    const charBytes = utf8ByteLength(char);
    if (bytes + charBytes > maxBytes) break;
    bytes += charBytes;
    end += char.length;
  }
  return value.slice(0, end);
}

/**
 * `${stem}${keep}${after}${tag}${extension}`, with the file name (after any `Folder/` prefix a ZIP entry carries)
 * trimmed to the 255-byte filesystem limit. A name whose last segment already fits comes back unchanged. `keep` (a
 * sequence number) and `tag` (a ` (2)` collision mark, or the `-2x` of one size) make the name unique, so they are never
 * trimmed: the end of `stem` goes first, then the end of `after` (what follows the number, such as the custom suffix).
 * Only when `keep`, `tag` and `extension` alone pass the limit is anything else cut, from the end of `keep` (or `stem`)
 * and the extension. Whoever joins a stem, a tag and an extension goes through here; one that joins them itself plans
 * names a folder then refuses.
 */
export function fitExportFileName(stem: string, tag: string, extension: string, keep = '', after = ''): string {
  const full = `${stem}${keep}${after}${tag}${extension}`;
  if (utf8ByteLength(full.slice(full.lastIndexOf('/') + 1)) <= MAX_EXPORT_NAME_BYTES) return full;
  if (keep.includes('/') || after.includes('/') || tag.includes('/') || extension.includes('/')) return full;
  const folder = stem.slice(0, stem.lastIndexOf('/') + 1);
  const leaf = stem.slice(folder.length);
  const budget = MAX_EXPORT_NAME_BYTES - utf8ByteLength(keep) - utf8ByteLength(tag) - utf8ByteLength(extension);
  if (budget > 0) {
    const afterBytes = utf8ByteLength(after);
    const fitted = afterBytes < budget
      ? `${trimUtf8Bytes(leaf, budget - afterBytes)}${keep}${after}`
      : `${keep}${trimUtf8Bytes(after, budget)}`;
    return `${folder}${fitted}${tag}${extension}`;
  }
  const rest = keep ? `${keep}${extension}` : `${leaf}${extension}`;
  return `${folder}${trimUtf8Bytes(rest, MAX_EXPORT_NAME_BYTES - utf8ByteLength(tag))}${tag}`;
}
