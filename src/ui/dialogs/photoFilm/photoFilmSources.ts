import { detectPassportHeadFromSubject } from '@/lib/export/passportDetect';
import { probeImageDimensionsFast } from '@/lib/image/fastHeaderProbe';
import { isLibraryThumbnailReference } from '@/lib/library/documentThumbnailStore';
import { holdLibraryThumbnailUrl, loadLibraryThumbnailUrl } from '@/lib/library/libraryThumbnailUrls';
import { readLinkedFile } from '@/lib/library/linkedSource';
import { loadProjectDocumentComposite } from '@/lib/library/projectDocuments';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { detectMainSubjectFocus } from '@/lib/movingPicture/mainSubjectFocus';
import { isAacEncodingSupported } from '@/lib/movingPicture/mp4AudioSupport';
import {
  DEFAULT_PHOTO_SUBJECT,
  FILM_AUDIO_FADE_OUT_SEC,
  type PhotoSubjectFrame,
} from '@/lib/movingPicture/photoFilmPlan';
import type { FilmPhotoDrawable } from '@/lib/movingPicture/photoFilmRenderer';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { encodePixelsToPngFile, preparePhotoFile, shortName, type ChosenPhoto } from '@/ui/dialogs/multiPhotoDocument';

const THUMB_MAX_EDGE = 180;
const PREVIEW_MAX_EDGE = 960;
const SUBJECT_MODEL_EDGE = 384;
const PREVIEW_CACHE_LIMIT = 6;

export interface FilmPhotoItem {
  readonly id: string;
  readonly name: string;
  readonly file?: File;
  readonly projectRef?: LibraryDocumentRef;
  readonly tabId?: string;
  readonly thumbUrl: string | null;
  readonly width: number;
  readonly height: number;
  readonly durationSec: number;
  readonly subject: PhotoSubjectFrame;
  /** True when the person manually dragged this photo's timeline edge. */
  readonly customDuration?: boolean;
}

export interface LoadedFilmAudio {
  readonly name: string;
  readonly type: string;
  readonly blob: Blob;
  readonly durationSec: number;
  readonly sampleRate: number;
  readonly channels: readonly Float32Array[];
  readonly buffer: AudioBuffer;
}

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

/** Reads the underlying Blob/File for a film photo (local file, linked project handle, snapshot, or open tab). */
async function resolvePhotoBlob(
  photo: Pick<FilmPhotoItem, 'file' | 'name' | 'projectRef' | 'tabId'>,
  actions: CanvasActions | null,
  signal: AbortSignal,
): Promise<Blob | null> {
  if (signal.aborted) return null;
  try {
    if (photo.file) {
      try {
        const prepared = await preparePhotoFile(photo.file, signal);
        return prepared.file;
      } catch {
        return signal.aborted ? null : photo.file;
      }
    }
    if (photo.projectRef) {
      const { source, title } = photo.projectRef;
      if (source.kind === 'handle' || source.kind === 'folder') {
        const read = await readLinkedFile(source, { mustBe: photo.projectRef, prompt: true, stillWanted: () => !signal.aborted });
        if (!read.ok || signal.aborted) return null;
        try {
          return (await preparePhotoFile(read.file, signal)).file;
        } catch {
          return signal.aborted ? null : read.file;
        }
      }
      if (source.kind === 'snapshot') {
        const composite = await loadProjectDocumentComposite(source.tileDocumentId);
        if (!composite || signal.aborted) return null;
        return await encodePixelsToPngFile(composite, `${shortName(title)}.png`, signal);
      }
    }
    if (photo.tabId && actions?.photoLayouts) {
      const res = await actions.photoLayouts.readPhotos([photo.tabId]);
      return res.files[0] ?? null;
    }
  } catch {
    return null;
  }
  return null;
}

/** Decodes a Blob to a bounded ImageBitmap in a single pass when header dimensions are known. */
async function decodeBoundedBitmap(blob: Blob, maxEdge: number): Promise<ImageBitmap | null> {
  try {
    const probed = blob instanceof File ? await probeImageDimensionsFast(blob).catch(() => null) : null;
    if (probed && probed.width > 0 && probed.height > 0) {
      const longEdge = Math.max(probed.width, probed.height);
      if (longEdge > maxEdge) {
        const scale = maxEdge / longEdge;
        return await createImageBitmap(blob, {
          resizeWidth: Math.max(2, Math.round(probed.width * scale)),
          resizeHeight: Math.max(2, Math.round(probed.height * scale)),
          resizeQuality: 'medium',
        });
      }
      return await createImageBitmap(blob);
    }
    const full = await createImageBitmap(blob);
    const longEdge = Math.max(full.width, full.height);
    if (longEdge <= maxEdge || longEdge < 1) return full;
    const scale = maxEdge / longEdge;
    const targetW = Math.max(2, Math.round(full.width * scale));
    const targetH = Math.max(2, Math.round(full.height * scale));
    full.close();
    return await createImageBitmap(blob, { resizeWidth: targetW, resizeHeight: targetH, resizeQuality: 'medium' });
  } catch {
    return null;
  }
}

/** Fast on-device thumbnail + initial natural dimensions + immediate busiest-place focus. */
export async function probePhotoQuickMeta(
  photo: Pick<FilmPhotoItem, 'file' | 'name' | 'projectRef' | 'tabId' | 'thumbUrl'>,
  actions: CanvasActions | null,
  signal: AbortSignal,
): Promise<{ readonly width: number; readonly height: number; readonly thumbUrl: string | null; readonly subject: PhotoSubjectFrame } | null> {
  const blob = await resolvePhotoBlob(photo, actions, signal);
  if (!blob || signal.aborted) return null;

  let bmp: ImageBitmap | null = null;
  try {
    // Read natural dimensions from headers when possible so 24 MP photos decode directly at <= 180 px.
    const probed = blob instanceof File ? await probeImageDimensionsFast(blob).catch(() => null) : null;
    let naturalW: number;
    let naturalH: number;
    let tw: number;
    let th: number;

    if (probed && probed.width > 0 && probed.height > 0) {
      naturalW = probed.width;
      naturalH = probed.height;
      const scale = Math.min(1, THUMB_MAX_EDGE / Math.max(naturalW, naturalH));
      tw = Math.max(8, Math.round(naturalW * scale));
      th = Math.max(8, Math.round(naturalH * scale));
      bmp = scale < 1
        ? await createImageBitmap(blob, { resizeWidth: tw, resizeHeight: th, resizeQuality: 'medium' })
        : await createImageBitmap(blob);
    } else {
      bmp = await createImageBitmap(blob);
      naturalW = bmp.width;
      naturalH = bmp.height;
      const scale = Math.min(1, THUMB_MAX_EDGE / Math.max(naturalW, naturalH));
      tw = Math.max(8, Math.round(naturalW * scale));
      th = Math.max(8, Math.round(naturalH * scale));
    }
    if (signal.aborted) { bmp.close(); return null; }

    const canvas = new OffscreenCanvas(tw, th);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    let subject: PhotoSubjectFrame = DEFAULT_PHOTO_SUBJECT;
    let thumbUrl = photo.thumbUrl;

    if (ctx) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, tw, th);
      ctx.drawImage(bmp, 0, 0, tw, th);
      const imgData = ctx.getImageData(0, 0, tw, th);
      const focus = detectMainSubjectFocus({ width: tw, height: th, data: imgData.data });
      // Gently center-bias initial horizontal focus before Select Subject refines it, so Tall crops never clip faces off the edge.
      const initialX = clamp(0.5 + (focus.x - 0.5) * 0.55, 0.25, 0.75);
      const portraitBias = naturalH > naturalW * 1.15 ? Math.min(focus.y, 0.40) : focus.y;
      subject = { focusX: initialX, focusY: clamp(portraitBias, 0.14, 0.86) };

      if (!thumbUrl) {
        const thumbBlob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.78 });
        if (!signal.aborted) thumbUrl = URL.createObjectURL(thumbBlob);
      }
    }
    return { width: naturalW, height: naturalH, thumbUrl, subject };
  } catch {
    return null;
  } finally {
    bmp?.close();
  }
}

/**
 * Refines a photo's focal point and head-protection bounds using the app's on-device
 * Select Subject model (subject matte + face-skin grid), so portraits never have heads cut.
 */
export async function refinePhotoSubjectWithModel(
  photo: Pick<FilmPhotoItem, 'file' | 'name' | 'projectRef' | 'tabId'>,
  actions: CanvasActions | null,
  signal: AbortSignal,
): Promise<PhotoSubjectFrame | null> {
  if (signal.aborted) return null;
  const blob = await resolvePhotoBlob(photo, actions, signal);
  if (!blob || signal.aborted) return null;

  const bmp = await decodeBoundedBitmap(blob, SUBJECT_MODEL_EDGE);
  if (!bmp || signal.aborted) { bmp?.close(); return null; }

  try {
    const w = bmp.width;
    const h = bmp.height;
    const canvas = new OffscreenCanvas(w, h);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(bmp, 0, 0, w, h);
    const imgData = ctx.getImageData(0, 0, w, h);
    const rgba = new Uint8Array(imgData.data.buffer, imgData.data.byteOffset, imgData.data.byteLength);

    const { runSubjectCutoutWorker } = await import('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient');
    if (signal.aborted) return null;

    let faceGrid: Parameters<typeof detectPassportHeadFromSubject>[3] = null;
    let personMatte: Uint8Array | null = null;
    const result = await runSubjectCutoutWorker(
      {
        width: w,
        height: h,
        rgba,
        documentId: `photo-film:${photo.name}`,
      },
      signal,
      (face) => { faceGrid = face; },
      undefined,
      undefined,
      (matte) => { personMatte = matte; },
    );
    if (signal.aborted) return null;

    const alpha = personMatte ?? result?.alpha ?? null;
    if (!alpha || alpha.length !== w * h) return null;

    const head = detectPassportHeadFromSubject(alpha, w, h, faceGrid);
    if (head.usedFaceRegion) {
      const headHeight = Math.max(0.08, head.chinY - head.crownWithHairY);
      const halfHeadW = Math.min(0.28, headHeight * 0.55 * (h / Math.max(1, w)));
      return {
        focusX: clamp(head.centerX, 0.12, 0.88),
        focusY: clamp((head.crownWithHairY + head.chinY) * 0.52, 0.14, 0.82),
        safeTopY: clamp(head.crownWithHairY, 0.01, 0.8),
        safeBottomY: clamp(head.chinY, 0.1, 0.96),
        safeLeftX: clamp(head.centerX - halfHeadW, 0.02, 0.9),
        safeRightX: clamp(head.centerX + halfHeadW, 0.1, 0.98),
        fromSubjectModel: true,
      };
    }

    // Non-person subject (product, animal, building, food): compute centroid and bounding box of subject matte.
    let weightSum = 0;
    let sumX = 0;
    let sumY = 0;
    let topRow = h;
    let bottomRow = -1;
    let leftCol = w;
    let rightCol = -1;
    for (let y = 0; y < h; y += 1) {
      const row = y * w;
      for (let x = 0; x < w; x += 1) {
        const a = alpha[row + x]!;
        if (a < 96) continue;
        weightSum += a;
        sumX += ((x + 0.5) / w) * a;
        sumY += ((y + 0.5) / h) * a;
        if (y < topRow) topRow = y;
        if (y > bottomRow) bottomRow = y;
        if (x < leftCol) leftCol = x;
        if (x > rightCol) rightCol = x;
      }
    }
    if (weightSum < w * h * 0.01 * 96) return null;

    const cx = clamp(sumX / weightSum, 0.14, 0.86);
    const cy = clamp(sumY / weightSum, 0.14, 0.86);
    const safeTopY = topRow < h ? clamp(topRow / h, 0.02, 0.78) : undefined;
    const safeLeftX = leftCol < w ? clamp(leftCol / w, 0.02, 0.9) : undefined;
    const safeRightX = rightCol >= 0 ? clamp((rightCol + 1) / w, 0.1, 0.98) : undefined;
    return {
      focusX: cx,
      focusY: cy,
      ...(safeTopY !== undefined ? { safeTopY, safeBottomY: clamp((bottomRow + 1) / h, 0.1, 0.98) } : {}),
      ...(safeLeftX !== undefined && safeRightX !== undefined ? { safeLeftX, safeRightX } : {}),
      isObject: true,
      fromSubjectModel: true,
    };
  } catch {
    return null;
  } finally {
    bmp.close();
  }
}

/** Loads one export-quality ImageBitmap for photo `photo`, bounded cleanly to `maxEdge`. */
export async function loadExportPhotoBitmap(
  photo: Pick<FilmPhotoItem, 'file' | 'name' | 'projectRef' | 'tabId'>,
  actions: CanvasActions | null,
  maxEdge: number,
  signal: AbortSignal,
): Promise<ImageBitmap | null> {
  const blob = await resolvePhotoBlob(photo, actions, signal);
  if (!blob || signal.aborted) return null;
  return decodeBoundedBitmap(blob, maxEdge);
}

/** Resolves a display thumbnail URL for a project LibraryDocumentRef along with its hold-release callback. */
export async function resolveProjectThumbUrl(
  ref: LibraryDocumentRef,
): Promise<{ readonly url: string; readonly release?: () => void } | null> {
  if (!ref.thumbnail) return null;
  if (!isLibraryThumbnailReference(ref.thumbnail)) return { url: ref.thumbnail };
  try {
    const url = await loadLibraryThumbnailUrl(ref.thumbnail);
    if (!url) return null;
    const release = holdLibraryThumbnailUrl(ref.thumbnail);
    return { url, release };
  } catch {
    return null;
  }
}

/** Converts a ChosenPhoto (from picker / open tabs) into a FilmPhotoItem. */
export function chosenPhotoToFilmItem(photo: ChosenPhoto, durationSec: number): FilmPhotoItem {
  return {
    id: photo.id,
    name: photo.name,
    file: photo.file,
    tabId: photo.tabId,
    thumbUrl: photo.url,
    width: 1920,
    height: 1080,
    durationSec,
    subject: DEFAULT_PHOTO_SUBJECT,
  };
}

/** Converts a project LibraryDocumentRef into a FilmPhotoItem. */
export function projectRefToFilmItem(
  ref: LibraryDocumentRef,
  durationSec: number,
  subject?: PhotoSubjectFrame,
): FilmPhotoItem {
  return {
    id: ref.id,
    name: ref.title,
    projectRef: ref,
    thumbUrl: ref.thumbnail && !isLibraryThumbnailReference(ref.thumbnail) ? ref.thumbnail : null,
    width: ref.width && ref.width > 0 ? ref.width : 1920,
    height: ref.height && ref.height > 0 ? ref.height : 1080,
    durationSec,
    subject: subject ?? DEFAULT_PHOTO_SUBJECT,
  };
}

/**
 * Memory-bounded preview bitmap cache (at most 6 ImageBitmaps alive at once)
 * so 60-photo films play smoothly without hoarding GPU or RAM.
 */
export class FilmPreviewBitmapCache {
  private readonly cache = new Map<string, ImageBitmap>();
  private readonly inflight = new Map<string, Promise<void>>();
  private disposed = false;

  get(id: string): FilmPhotoDrawable | null {
    const bmp = this.cache.get(id);
    if (!bmp) return null;
    // Refresh LRU order.
    this.cache.delete(id);
    this.cache.set(id, bmp);
    return { source: bmp, width: bmp.width, height: bmp.height };
  }

  ensure(
    photo: FilmPhotoItem,
    actions: CanvasActions | null,
    onLoaded: () => void,
  ): void {
    if (this.disposed || this.cache.has(photo.id) || this.inflight.has(photo.id)) return;
    const controller = new AbortController();
    const task = (async () => {
      const blob = await resolvePhotoBlob(photo, actions, controller.signal);
      if (!blob || this.disposed) return;
      const bmp = await decodeBoundedBitmap(blob, PREVIEW_MAX_EDGE);
      if (!bmp) return;
      if (this.disposed) {
        bmp.close();
        return;
      }
      this.cache.set(photo.id, bmp);
      while (this.cache.size > PREVIEW_CACHE_LIMIT) {
        const oldestKey = this.cache.keys().next().value;
        if (oldestKey === undefined || oldestKey === photo.id) break;
        const old = this.cache.get(oldestKey);
        this.cache.delete(oldestKey);
        old?.close();
      }
      onLoaded();
    })().finally(() => {
      this.inflight.delete(photo.id);
    });
    this.inflight.set(photo.id, task);
  }

  dispose(): void {
    this.disposed = true;
    for (const bmp of this.cache.values()) bmp.close();
    this.cache.clear();
    this.inflight.clear();
  }
}

const AAC_FALLBACK_SAMPLE_RATE = 48_000;

async function resampleAudioBuffer(buffer: AudioBuffer, targetRate: number): Promise<AudioBuffer> {
  if (buffer.sampleRate === targetRate) return buffer;
  const OfflineCtx = window.OfflineAudioContext
    ?? (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext }).webkitOfflineAudioContext;
  if (!OfflineCtx) return buffer;
  const channels = Math.max(1, Math.min(2, buffer.numberOfChannels));
  const frameCount = Math.max(1, Math.ceil(buffer.duration * targetRate));
  const offline = new OfflineCtx(channels, frameCount, targetRate);
  const src = offline.createBufferSource();
  src.buffer = buffer;
  src.connect(offline.destination);
  src.start(0);
  return await offline.startRendering();
}

/** Decodes a user-selected audio File/Blob locally with Web Audio API, resampling to 48 kHz if AAC rejects the file's rate. */
export async function decodeFilmAudioFile(blob: Blob, name: string): Promise<LoadedFilmAudio> {
  const AudioCtx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) throw new Error('Audio playback is unavailable in this browser.');
  const ctx = new AudioCtx();
  try {
    const raw = await blob.arrayBuffer();
    let buffer = await ctx.decodeAudioData(raw.slice(0));
    const channelCount = Math.max(1, Math.min(2, buffer.numberOfChannels));
    // Resample exotic rates (e.g. 96 kHz WAV) to 48 kHz when WebCodecs AAC rejects the source sample rate.
    const nativeSupported = await isAacEncodingSupported(buffer.sampleRate, channelCount);
    if (!nativeSupported && buffer.sampleRate !== AAC_FALLBACK_SAMPLE_RATE) {
      if (await isAacEncodingSupported(AAC_FALLBACK_SAMPLE_RATE, channelCount)) {
        buffer = await resampleAudioBuffer(buffer, AAC_FALLBACK_SAMPLE_RATE);
      }
    }
    const channels: Float32Array[] = [];
    for (let c = 0; c < channelCount; c += 1) {
      channels.push(new Float32Array(buffer.getChannelData(c)));
    }
    return {
      name,
      type: blob.type || 'audio/mpeg',
      blob,
      durationSec: buffer.duration,
      sampleRate: buffer.sampleRate,
      channels,
      buffer,
    };
  } finally {
    void ctx.close().catch(() => undefined);
  }
}

/** Synchronizes live preview audio playback with the film playhead and smooth end fade-out. */
export class FilmPreviewAudioPlayer {
  private ctx: AudioContext | null = null;
  private source: AudioBufferSourceNode | null = null;
  private gain: GainNode | null = null;

  start(audio: LoadedFilmAudio, atSec: number, filmDurationSec: number): void {
    this.stop();
    const AudioCtx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx || audio.durationSec <= 0.05) return;
    const ctx = this.ctx ?? new AudioCtx();
    this.ctx = ctx;
    if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined);

    const src = ctx.createBufferSource();
    src.buffer = audio.buffer;
    src.loop = true;
    const gain = ctx.createGain();
    src.connect(gain);
    gain.connect(ctx.destination);

    const offset = Math.max(0, atSec) % audio.durationSec;
    const remaining = Math.max(0.05, filmDurationSec - atSec);
    const fadeSec = Math.min(FILM_AUDIO_FADE_OUT_SEC, filmDurationSec * 0.35);
    const now = ctx.currentTime;

    const fadeStartOffset = Math.max(0, remaining - fadeSec);
    if (remaining <= fadeSec) {
      const startGain = Math.max(0.001, remaining / Math.max(0.05, fadeSec));
      gain.gain.setValueAtTime(startGain, now);
      gain.gain.linearRampToValueAtTime(0, now + remaining);
    } else {
      gain.gain.setValueAtTime(1, now);
      gain.gain.setValueAtTime(1, now + fadeStartOffset);
      gain.gain.linearRampToValueAtTime(0, now + remaining);
    }

    src.start(now, offset, remaining + 0.05);
    this.source = src;
    this.gain = gain;
  }

  stop(): void {
    if (this.source) {
      try { this.source.stop(); } catch { /* Already stopped. */ }
      try { this.source.disconnect(); } catch { /* Ignore. */ }
      this.source = null;
    }
    if (this.gain) {
      try { this.gain.disconnect(); } catch { /* Ignore. */ }
      this.gain = null;
    }
  }

  dispose(): void {
    this.stop();
    if (this.ctx) {
      void this.ctx.close().catch(() => undefined);
      this.ctx = null;
    }
  }
}
