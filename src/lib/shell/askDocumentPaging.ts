const listeners = new Map<string, Set<() => void>>();

/** Ask retains its words before paging releases any full-size resources. */
export function observeAskDocumentPageOut(documentId: string, release: () => void): () => void {
  let group = listeners.get(documentId);
  if (!group) { group = new Set(); listeners.set(documentId, group); }
  group.add(release);
  return () => {
    group.delete(release);
    if (!group.size) listeners.delete(documentId);
  };
}

/** Synchronous disposal precedes the first local page write; an inactive draft owns no GPU resources. */
export function releaseAskDocumentForPaging(documentId: string): void {
  for (const release of [...(listeners.get(documentId) ?? [])]) release();
}
