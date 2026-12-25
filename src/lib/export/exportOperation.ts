/** Names one export for its notices: only the same file, format and part of the same photo is the same attempt again. */
export function exportOperation(documentId: string, { bitDepth = 8, fileName, format, scope = 'document' }: Readonly<{
  bitDepth?: number; fileName?: string; format: string; scope?: string;
}>): string {
  return JSON.stringify(['export', documentId, format, bitDepth, scope, fileName ?? null]);
}

/** One card for an export on its way and for how it ended: "Preparing export…" must not stand beside "Exported". */
export const exportReplaceKey = (documentId: string): string => 'export:' + documentId;
