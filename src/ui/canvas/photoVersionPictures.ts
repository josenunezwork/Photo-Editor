import type { Compositor, ReadbackPixels } from '@/engine/Compositor';
import { histogramFromPixels } from '@/engine/histogram';
import { encodePixelsToBlob } from '@/lib/export/exportFormats';
import { awaitPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import { aiMadeIn } from '@/lib/layer/aiMade';
import type { Document } from '@/model/Document';
import type { HistogramData } from '@/model/Histogram';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { flushPendingRasterCommit, useEditorStore } from '@/state/editorStore';
import { acquireDocumentResourceVisit, captureDocumentTabPreview, loadDocumentAhead, pageInactiveDocument, photosFitTogether } from './hooks/documentTabPaging';
import type { OpenBatchFailure } from './hooks/openImportCopy';

type RegionRect = Readonly<{ x: number; y: number; w: number; h: number }>;
/** Pixels of a photo, and the place in it they cover. */
export interface PhotoPart { readonly picture: ReadbackPixels; readonly rect: RegionRect }

/** The photos for a new layout, in the order of its frames, and those that could not be read. */
export interface PhotosForLayout { readonly files: readonly File[]; readonly missed: readonly OpenBatchFailure[] }

/** Optional readback cap and output format when reading another open tab's composited photo. */
export interface ReadPhotoOptions {
  readonly maxEdge?: number;
  readonly format?: 'png' | 'jpeg';
  readonly quality?: number;
}

/** What the canvas lends for pictures of photos that are open in other tabs. */
export interface OtherPhotoPorts {
  readonly readRenderer: () => Compositor | null;
  readonly isChangingTab: () => boolean;
  readonly refreshTabBytes: () => Promise<void>;
}

/** Loads one open photo for `work` and puts it back in the page store, unless it is the one on screen or Two Up `keeps` it loaded. */
async function visitPhoto<T>({ isChangingTab, readRenderer, refreshTabBytes }: OtherPhotoPorts, document: Document, work: (renderer: Compositor) => Promise<T>, keeps?: () => boolean): Promise<T | null> {
  const renderer = readRenderer();
  if (!renderer) return null;
  const release = await acquireDocumentResourceVisit(renderer);
  try {
    if (isChangingTab() || useEditorStore.getState().automationDocumentIsolationActive) return null;
    const kept = keeps?.() === true;
    try {
      // Writes down first what the photo owns: one kept loaded beside the open photo must not pass for a part of that one.
      await loadDocumentAhead(renderer, document);
      return await work(renderer);
    } finally {
      try { if (!kept) await pageInactiveDocument(renderer, document); } finally { await refreshTabBytes(); }
    }
  } finally {
    release();
  }
}

/** Small pictures of one open photo as each of `versions` would look: no History and no change to the canvas. Null when it cannot be drawn now. */
export async function drawPhotoVersions(ports: OtherPhotoPorts, versions: readonly Document[], longEdge: number): Promise<readonly ReadbackPixels[] | null> {
  const [first] = versions;
  if (!first) return [];
  return visitPhoto(ports, first, async (renderer) => {
    const sampler = renderer.createDraftThumbnailSampler(first, longEdge);
    if (!sampler) return null;
    try {
      const pictures: ReadbackPixels[] = [];
      for (const version of versions) {
        const picture = sampler.sampleAsync ? await sampler.sampleAsync(version) : sampler.sample(version);
        if (!picture) return null;
        pictures.push(picture);
      }
      return pictures;
    } finally {
      sampler.dispose();
    }
  });
}

/** The tones that reach the adjustment `nodeId` in `version`, with all that lies under it at work. Null when they cannot be read. */
export type ReadTonesUnder = (version: Document, nodeId: string) => Promise<HistogramData | null>;

/** Loads one open photo once for all the tones `work` reads in versions of it. Null when it cannot be read now. */
export async function measurePhoto<T>(ports: OtherPhotoPorts, document: Document, work: (tonesUnder: ReadTonesUnder) => Promise<T>): Promise<T | null> {
  return visitPhoto(ports, document, (renderer) => work(async (version, nodeId) => {
    const layer = version.layers.find(({ effects }) => effects.some(({ id }) => id === nodeId));
    const pixels = layer && await renderer.captureCurveInputAsync(version, layer.id, nodeId);
    return pixels ? histogramFromPixels(pixels.data, 256, null, pixels.width) : null;
  }));
}

function fitsBesideOpenPhoto(document: Document): boolean {
  const { activeTabId, tabs } = useDocumentTabsStore.getState();
  const open = tabs.find((tab) => tab.id === activeTabId);
  const other = tabs.find((tab) => tab.session?.document === document);
  return open !== undefined && other !== undefined && photosFitTogether(open, other);
}

/** Below this many screen pixels to a photo pixel, a whole averaged picture costs less than the part at full size. */
const WHOLE_PHOTO_BELOW = 0.5;

/**
 * What a person sees of a photo in another tab, as sharp as the screen can show it: the part `asked` in photo pixels, or
 * the whole photo made smaller when it is seen from afar. `scale` is screen pixels to one photo pixel. Null when the
 * canvas is busy, or it is no longer wanted once its turn comes; throws when the photo was loaded and still could not be
 * drawn. It stays loaded while both photos fit, so the next look is quick; Two Up gives the memory back when nobody has
 * looked for a while.
 */
export async function drawPhotoPart(ports: OtherPhotoPorts, document: Document, asked: RegionRect, scale: number, isWanted: () => boolean): Promise<PhotoPart | null> {
  return visitPhoto({ ...ports, isChangingTab: () => ports.isChangingTab() || !isWanted() }, document, async (renderer) => {
    const whole = scale < WHOLE_PHOTO_BELOW;
    const picture = whole
      ? await renderer.captureCompositeSampleAsync(document, Math.ceil(Math.max(document.width, document.height) * scale), undefined, isWanted, true)
      : await renderer.readCompositeRegionPixelsSrgbAsync(document, asked);
    if (!picture && isWanted()) throw new Error('The photo could not be drawn.');
    return picture && { picture, rect: whole ? { x: 0, y: 0, w: document.width, h: document.height } : asked };
  }, () => fitsBesideOpenPhoto(document));
}

/** Photos ready to be placed: a file as it is, and the photo of a tab, given by its id, as it looks now: whole and with every edit. */
export async function photosAsFiles(
  ports: OtherPhotoPorts,
  photos: readonly (File | string)[],
  signal?: AbortSignal,
  options?: ReadPhotoOptions,
): Promise<PhotosForLayout> {
  const files: File[] = [];
  const missed: OpenBatchFailure[] = [];
  const readPorts = signal ? { ...ports, isChangingTab: () => ports.isChangingTab() || signal.aborted } : ports;
  const format = options?.format ?? 'png';
  const ext = format === 'jpeg' ? 'jpg' : 'png';
  const mime = format === 'jpeg' ? 'image/jpeg' : 'image/png';
  // One after another: a photo's pixels take up to 200 MB until they are packed.
  for (const photo of photos) {
    if (signal?.aborted) break;
    if (typeof photo !== 'string') { files.push(photo); continue; }
    const { activeTabId, tabs } = useDocumentTabsStore.getState();
    if (photo === activeTabId) {
      try { flushPendingRasterCommit(); } catch { /* Best-effort flush before reading the active tab. */ }
    }
    const tab = tabs.find(({ id }) => id === photo);
    const document = photo === activeTabId ? useEditorStore.getState().document : tab?.session?.document;
    if (!tab || !document) continue;
    const name = `${tab.displayTitle ?? tab.title}.${ext}`;
    try {
      await awaitPendingFullResolutionUpgrade(document.id);
      if (signal?.aborted) break;
      const cap = options?.maxEdge && Math.max(document.width, document.height) > options.maxEdge ? options.maxEdge : null;
      const pixels = await visitPhoto(readPorts, document, (renderer) => (
        cap !== null
          ? renderer.captureCompositeSampleAsync(document, cap, signal, undefined, true)
          : renderer.readCompositePixelsSrgbAsync(document, signal)
      ));
      if (signal?.aborted) break;
      if (!pixels) throw new Error('The photo was not read.');
      const aiMade = aiMadeIn(document);
      const blob = await encodePixelsToBlob(
        pixels,
        format === 'jpeg'
          ? { format: 'jpeg', quality: options?.quality ?? 0.98, matte: [255, 255, 255], ...(aiMade ? { aiMade } : {}) }
          : { format: 'png', ...(aiMade ? { aiMade } : {}) },
        true,
        signal,
      );
      if (signal?.aborted) break;
      files.push(new File([blob], name, { type: mime }));
    } catch {
      if (signal?.aborted) break;
      missed.push({ name, reason: 'stalled' });
    }
  }
  return { files, missed };
}

/** Draws the picture of each tab again after its photo changed behind the scenes. One that fails keeps its older picture. */
export async function refreshTabPictures(ports: OtherPhotoPorts, tabIds: readonly string[]): Promise<void> {
  const readTab = (tabId: string) => useDocumentTabsStore.getState().tabs.find(({ id }) => id === tabId);
  for (const tabId of tabIds) {
    const document = readTab(tabId)?.session?.document;
    if (!document || useDocumentTabsStore.getState().activeTabId === tabId) continue;
    const preview = await visitPhoto(ports, document, (renderer) => captureDocumentTabPreview(renderer, document)).catch(() => null);
    if (!preview || readTab(tabId)?.session?.document !== document) continue;
    const { publish, tabs } = useDocumentTabsStore.getState();
    publish(tabs.map((tab) => (tab.id === tabId ? { ...tab, preview, previewRevision: document.revision } : tab)));
  }
}
