import { PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID, loadProjectDocumentSnapshotResource } from '@/lib/library/projectDocuments';
import type { LibraryProject } from '@/lib/library/types';
import { ensureReadPermission } from '@/lib/platform/fsAccess';
import type { MarketplaceInputItem } from './marketplaceRun';
export function projectDocumentItems(project: LibraryProject): MarketplaceInputItem[] {
  return project.documents.map(ref => ({ id: `${project.id}:${ref.id}`, name: ref.title, path: `${project.name}/${ref.title}`, origin: 'project', async load(signal) {
    if (signal.aborted) throw new Error('aborted');
    if (ref.source.kind === 'snapshot') { const pixels = await loadProjectDocumentSnapshotResource(ref.source.tileDocumentId, PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID); if (!pixels) throw new Error('unavailable'); return { kind: 'pixels' as const, width: pixels.width, height: pixels.height, rgba: pixels.data }; }
    if (ref.source.kind === 'handle') { if (!await ensureReadPermission(ref.source.handle)) throw new Error('unavailable'); const file = await ref.source.handle.getFile(); return { kind: 'bytes' as const, bytes: new Uint8Array(await file.arrayBuffer()) }; }
    throw new Error('unavailable');
  } }));
}
