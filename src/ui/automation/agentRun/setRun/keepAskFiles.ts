/** Keeps what the new Ask made of a project's photos in that project: the one picture of a photo as its new version, by the way a set keeps its results; every other picture as a new photo. All of it is one step of the project's Undo. */
import { sha256Bytes } from '@/lib/automation/core/digest';
import { readLinkedFile } from '@/lib/library/linkedSource';
import { loadProjectDocuments } from '@/lib/library/projectDocumentAccess';
import { pixelsToLibraryThumbnail } from '@/lib/library/thumbnailSizing';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { StorageFullError } from '@/lib/platform/storageFullCopy';
import { createId } from '@/model/Layer';
import { useLibraryStore } from '@/state/libraryStore';
import type { HomeProject, MadePicture } from '@/ui/canvas/ask-face-lazy/projectFiles';

import { SET_RUN_COPY as COPY } from './setRunCopy';
import { keepSet, onePhoto } from './setRunKeep';
import type { FileFacts } from './setRunPhotos';

/** Null when the file on the disk is another one by now: what was made is of the old one. */
async function factsOf({ file, ref }: NonNullable<MadePicture['of']>): Promise<FileFacts | 'saved' | null> {
  if (ref.source.kind === 'snapshot') return 'saved';
  const read = await readLinkedFile(ref.source, { mustBe: ref, prompt: false }).catch(() => null);
  if (!read?.ok) return null;
  const [was, now] = await Promise.all([file, read.file].map(async one => sha256Bytes(new Uint8Array(await one.arrayBuffer()))));
  return was === now ? { hash: was!, size: file.size } : null;
}

async function addPhoto(projectId: string, { picture, title }: MadePicture): Promise<LibraryDocumentRef> {
  const { composite, document, reads } = onePhoto(title, await picture()), { discardFreshProjectDocumentSnapshotV1, saveProjectDocumentSnapshotDetailed } = await loadProjectDocuments();
  const saved = await saveProjectDocumentSnapshotDetailed({ document, fidelity: 'editable', composite, ...reads }), fidelity = saved.fidelity ?? 'editable';
  const ref: LibraryDocumentRef = {
    id: createId('library-doc-ref'), title, width: composite.width, height: composite.height, layerCount: 1, thumbnail: pixelsToLibraryThumbnail(composite),
    source: { kind: 'snapshot', tileDocumentId: saved.tileDocumentId, fidelity }, addedAt: Date.now(), revisionAtAdd: document.revision, storageBytes: saved.estimatedBytes,
  };
  // Its step of Undo is the whole Keep's.
  try { await useLibraryStore.getState().addDocumentToProject(projectId, ref, 'not-the-person'); } catch (error) { await discardFreshProjectDocumentSnapshotV1({ ...saved, fidelity }).catch(() => undefined); throw error; }
  return ref;
}

/** `tell` hears of each that is kept. Throws words for the person when one could not be kept; what was kept before it stays, with its Undo. */
export const keepAskFiles: HomeProject['keep'] = async (projectId, made, words, signal, onPicture, tell) => {
  const why = new Map<number, 'unsaved' | 'changed' | 'open'>(), alone = made.flatMap(({ of }, at) => (of ? [] : [at])), versions: Parameters<typeof keepSet>[1][number][] = [];
  let failed: string | null = null, count = 0;
  for (const [at, one] of made.entries()) if (one.of) {
    if (signal.aborted) return;
    const facts = await factsOf(one.of);
    if (signal.aborted) return;
    if (facts === null) why.set(at, 'changed'); else versions.push({ tileId: String(at), ref: one.of.ref, file: facts === 'saved' ? null : facts, picture: () => { onPicture(count); return one.picture(); } });
  }
  if (signal.aborted) return;
  await keepSet(projectId, versions, words, signal, (one) => {
    const at = Number(one.tileId);
    if ('tile' in one) { count += 1; tell(at, { is: 'version' }, { id: made[at]!.of!.ref.id, tile: one.tile }); return; }
    const reason = ([[COPY.unsaved, 'unsaved'], [COPY.changed, 'changed'], [COPY.isOpen, 'open']] as const).find(([says]) => says === one.refused);
    if (reason) why.set(at, reason[1]); else failed ??= one.refused;
  }, { most: made.length, put: async (add) => {
    // With no room left the next one fails, too.
    for (const at of [...alone, ...why.keys()].sort((a, b) => a - b)) {
      if (signal.aborted || failed !== null) break;
      onPicture(count);
      let added: LibraryDocumentRef;
      try { added = await addPhoto(projectId, made[at]!); add(added); } catch (error) { failed = error instanceof StorageFullError ? error.message : COPY.failed; break; }
      count += 1;
      tell(at, { is: 'photo', ...(why.has(at) ? { why: why.get(at)! } : {}) }, { id: added.id, tile: added.source.kind === 'snapshot' ? added.source.tileDocumentId : '' });
    }
  } });
  if (!signal.aborted && count < made.length) failed ??= COPY.failed;
  if (failed !== null) throw new Error(failed);
};
