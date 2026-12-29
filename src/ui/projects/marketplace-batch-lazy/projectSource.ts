import { PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID, loadProjectDocumentSnapshotResource, projectDocumentAiMark } from '@/lib/library/projectDocuments';
import type { LibraryProject } from '@/lib/library/types';
import { readLinkedFile } from '@/lib/library/linkedSource';
import type { MarketplaceInputItem } from './marketplaceRun';
export function projectDocumentItems(project: LibraryProject): MarketplaceInputItem[] {
  return project.documents.map(ref => ({ id: `${project.id}:${ref.id}`, name: ref.title, path: `${project.name}/${ref.title}`, origin: 'project', async load(signal) {
    if (signal.aborted) throw new Error('aborted');
    if (ref.source.kind === 'snapshot') { const pixels = await loadProjectDocumentSnapshotResource(ref.source.tileDocumentId, PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID); if (!pixels) throw new Error('unavailable'); return { kind: 'pixels' as const, width: pixels.width, height: pixels.height, rgba: pixels.data }; }
    const read = await readLinkedFile(ref.source, { mustBe: ref, prompt: true });
    if (read.ok) return { kind: 'bytes' as const, bytes: new Uint8Array(await read.file.arrayBuffer()) };
    if ('error' in read) throw read.error;
    throw new Error('unavailable');
  }, aiMark: () => (ref.source.kind === 'snapshot' ? projectDocumentAiMark(ref.source.tileDocumentId) : undefined) }));
}
