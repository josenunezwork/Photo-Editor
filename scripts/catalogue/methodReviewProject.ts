import { createHash } from 'node:crypto';
import { basename, extname, sep } from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { probeStillLogoHeader } from '@/lib/image/plainPng';
import { parseGimpshopProject } from '@/lib/project/gimpshop';
import { buildPreparedProjectArchive } from '@/lib/project/projectArchive';
import { PROJECT_ARCHIVE_EXTENSIONS, PROJECT_FILE_EXTENSION } from '@/lib/project/projectFileKinds';
import { openMethodArtifactInput, type MethodArtifactOptions } from './methodArtifactInput';
import { editableBeside, writeVerifiedMethodArchive } from './methodFileIO';
import type { MethodRunRow } from './methodRun';
import { namedLookAccepts } from './reviewPack/report';

function recordedPair(row: MethodRunRow, accepted?: readonly { path: string; sha256: string }[]) {
  const outputs = accepted ?? row.outputs, png = accepted ? accepted.find(item => item.path.endsWith('.png')) : row.outputs.find(item => item.path.endsWith('.png')
    && (row.status === 'written' || item.path.startsWith('needs-check' + sep)));
  const project = png && editableBeside(png.path, outputs);
  return png && project ? { png, project } : null;
}

async function toPortableSnapshot(native: Uint8Array, pngSha256: string) {
  const parsed = await parseGimpshopProject(new File([Uint8Array.from(native).buffer], 'result' + PROJECT_FILE_EXTENSION));
  const visibleLayers = parsed.manifest.layers.filter(layer => layer.visible);
  const asset = visibleLayers.length === 1 && visibleLayers[0]?.id === 'result' ? visibleLayers[0].rasterAsset : null;
  const composite = asset ? parsed.files[asset] : null;
  if (!asset || !composite || createHash('sha256').update(composite).digest('hex') !== pngSha256) {
    throw new Error('The editable result does not match its recorded PNG.');
  }
  // The rendered Result layer is already the exact composite. Point portable import to those pixels.
  const manifest = { ...parsed.manifest, document: { ...parsed.manifest.document, compositeAsset: asset } };
  const bytes = zipSync({ ...parsed.files, 'manifest.json': strToU8(JSON.stringify(manifest)) },
    { level: 0, mtime: new Date(1980, 0, 1) });
  return { bytes, width: manifest.document.width, height: manifest.document.height, layerCount: manifest.layers.length };
}

function reviewTitle(source: string, kind: 'written' | 'draft' | 'original', reason = 'Check result') {
  if (kind === 'written') return source;
  const failure = reason.replace(/([a-z])-([a-z])/giu, '$1 $2').replace(/\s+/gu, ' ').slice(0, 96);
  return `Needs check · ${kind === 'draft' ? 'Draft' : 'Original'} · ${failure} · ${source}`;
}

export async function exportMethodReviewProject(options: MethodArtifactOptions & { name: string }) {
  const name = options.name.replace(/\s+/gu, ' ').trim();
  if (!name || name.length > 80) throw new Error('--name must contain 1–80 characters.');
  const input = await openMethodArtifactInput(options, ...PROJECT_ARCHIVE_EXTENSIONS);
  const photos: { source: string; title: string; kind: 'written' | 'draft' | 'accepted' | 'original' | 'excluded'; reason?: string }[] = [];
  const byName = await namedLookAccepts(input.photos);
  const addedAt = Date.UTC(1980, 0, 1);

  async function* reviewDocuments() {
    for (const [index, { source, row, run }] of input.photos.entries()) {
      const id = `photo-${index + 1}`;
      const named = byName.get(source), pair = recordedPair(row, named?.files);
      if (pair) {
        const snapshot = await toPortableSnapshot(await run.readResult({ ...pair.project, verified: true }), pair.png.sha256);
        const kind = named ? 'accepted' : row.status === 'written' ? 'written' : 'draft';
        const title = kind === 'accepted' ? `Accepted by ${named!.by.name} · ${source}` : reviewTitle(source, kind, row.failures[0]);
        photos.push({ source, title, kind, ...(kind === 'draft' ? { reason: row.failures[0] } : {}) });
        yield { document: { id, title, width: snapshot.width, height: snapshot.height, layerCount: snapshot.layerCount,
          addedAt, sourceKind: 'snapshot' as const }, bytes: snapshot.bytes };
        continue;
      }
      if (row.status === 'written') throw new Error(`Missing editable result for ${JSON.stringify(source)}.`);
      const title = reviewTitle(source, 'original', row.failures[0]);
      const ext = extname(row.source).toLowerCase();
      const original = row.sourceSha256 && ['.png', '.jpg', '.jpeg', '.webp'].includes(ext) ? await run.readSource(row) : null;
      const header = original && probeStillLogoHeader(original);
      if (!original || !header || !header.ok) {
        const reason = row.failures[0] ?? 'The source could not be opened as a photo.';
        photos.push({ source, title, kind: 'excluded', reason });
        yield { excluded: { title, reason } };
        continue;
      }
      photos.push({ source, title, kind: 'original', reason: row.failures[0] });
      yield { document: { id, title, width: header.width, height: header.height, layerCount: 1,
        addedAt, sourceKind: 'handle' as const }, fileName: basename(row.source), bytes: original };
    }
  }

  const { archive, manifest } = await buildPreparedProjectArchive({
    name, createdAt: addedAt, updatedAt: addedAt,
    notes: 'Search for “Needs check” to find the held photos. A draft shows the prepared result. An original shows the source where no draft could be prepared.',
  }, reviewDocuments());
  if (!manifest.documents.length) throw new Error('No photos could be included in the review project.');
  return { ...await writeVerifiedMethodArchive(input.file, archive), ...input.binding, count: input.photos.length,
    written: input.written, needsCheck: input.needsCheck, included: manifest.documents.length, excluded: manifest.excluded.length, photos };
}
