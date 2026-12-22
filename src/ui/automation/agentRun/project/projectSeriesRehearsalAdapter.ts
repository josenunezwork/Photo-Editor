import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { loadProjectDocumentComposite } from '@/lib/library/projectDocuments';
import { projectLookRehearsalTileSizeV1 } from '@/lib/automation/agent/project/agentProjectRehearsal';
import { type ProjectLookRehearsalSourceV1 } from './agentProjectRehearsalHost';

/** A bounded point sample preserves straight-alpha bytes; the actual nodes run in GL. */
export function projectSeriesRehearsalSampleV1(source: ProjectLookRehearsalSourceV1): ProjectLookRehearsalSourceV1 {
  if (!Number.isSafeInteger(source.width) || !Number.isSafeInteger(source.height)
    || source.width < 1 || source.height < 1 || source.data.byteLength !== source.width * source.height * 4) {
    throw new Error('Invalid rehearsal source.');
  }
  const { width, height } = projectLookRehearsalTileSizeV1(source.width, source.height);
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const sourceY = Math.min(source.height - 1, Math.floor((y + 0.5) * source.height / height));
    for (let x = 0; x < width; x += 1) {
      const sourceX = Math.min(source.width - 1, Math.floor((x + 0.5) * source.width / width));
      const from = (sourceY * source.width + sourceX) * 4;
      const to = (y * width + x) * 4;
      data[to] = source.data[from]; data[to + 1] = source.data[from + 1];
      data[to + 2] = source.data[from + 2]; data[to + 3] = source.data[from + 3];
    }
  }
  return { width, height, data };
}

/** Read one immutable saved version for human comparison, without opening or changing it. */
export async function loadProjectSeriesComparisonUrlV1(tileDocumentId: string): Promise<string | null> {
  const source = await loadProjectDocumentComposite(tileDocumentId);
  if (!source) return null;
  const sample = projectSeriesRehearsalSampleV1(source);
  return URL.createObjectURL(new Blob([new Uint8Array(encodeRgba8Png(sample))], { type: 'image/png' }));
}
