import { writeGifStreamAsync } from './gifWriter';
import { mp4TargetBitrate } from './movingPicturePlan';
import { encodeAacMp4Track } from './mp4AudioSupport';
import { encodeMp4Frames } from './mp4EncodeCore';
import { pickAvcConfig } from './mp4Support';
import {
  evaluateFilmAtTime,
  FILM_AUDIO_FADE_OUT_SEC,
  FILM_GIF_FPS,
  filmFrameCount,
  type FilmFrameState,
  type FilmTimeline,
} from './photoFilmPlan';
import { drawFilmFrame, type FilmPhotoDrawable, type FilmRenderVisuals } from './photoFilmRenderer';

const MAX_WAITING_FRAMES = 16;
const FILM_MAX_BITRATE = 8_000_000;

/** Prefers fast H.264 realtime encoding so 60 s of 1080p30 finishes well under a minute on desktop. */
async function pickFilmAvcConfig(width: number, height: number): Promise<VideoEncoderConfig | null> {
  const base = await pickAvcConfig(width, height);
  if (!base) return null;
  const bitrate = Math.min(FILM_MAX_BITRATE, base.bitrate ?? mp4TargetBitrate(width, height));
  const level = base.codec.slice(-2);
  const fastCodec = `avc1.42e0${level}`;
  const fastCandidates: readonly VideoEncoderConfig[] = [
    { ...base, bitrate, hardwareAcceleration: 'prefer-hardware', latencyMode: 'realtime' },
    { ...base, codec: fastCodec, bitrate, latencyMode: 'realtime' },
    { ...base, bitrate, latencyMode: 'realtime' },
    { ...base, bitrate },
  ];
  for (const candidate of fastCandidates) {
    try {
      if ((await VideoEncoder.isConfigSupported(candidate)).supported) return candidate;
    } catch { /* Fall through to base config. */ }
  }
  return base;
}

/** One-photo-ahead sliding bitmap window shared by both MP4 and GIF film encoders. */
function createSlidingPhotoWindow(
  photoCount: number,
  fetchPhoto: (index: number) => Promise<ImageBitmap | null>,
) {
  const loaded = new Map<number, ImageBitmap>();
  const pending = new Map<number, Promise<ImageBitmap | null>>();

  const prefetch = (idx: number): Promise<ImageBitmap | null> => {
    if (idx < 0 || idx >= photoCount) return Promise.resolve(null);
    const existing = loaded.get(idx);
    if (existing) return Promise.resolve(existing);
    const inflight = pending.get(idx);
    if (inflight) return inflight;
    const req = fetchPhoto(idx).then((bmp) => {
      pending.delete(idx);
      if (bmp) loaded.set(idx, bmp);
      return bmp;
    });
    pending.set(idx, req);
    return req;
  };

  const evictOutside = (minNeededIndex: number, maxPrefetchIndex: number) => {
    for (const [idx, bmp] of loaded) {
      if (idx < minNeededIndex || idx > maxPrefetchIndex) {
        bmp.close();
        loaded.delete(idx);
      }
    }
  };

  return {
    prefetch,
    async prepareFor(state: FilmFrameState): Promise<void> {
      let minActive = photoCount;
      let maxActive = -1;
      for (const active of state.activePhotos) {
        if (active.index < minActive) minActive = active.index;
        if (active.index > maxActive) maxActive = active.index;
        if (!loaded.has(active.index)) await prefetch(active.index);
      }
      if (maxActive >= 0) {
        const nextIdx = Math.min(photoCount - 1, maxActive + 1);
        evictOutside(minActive, nextIdx);
        if (maxActive + 1 < photoCount) void prefetch(maxActive + 1);
      }
    },
    getDrawable(index: number): FilmPhotoDrawable | null {
      const bmp = loaded.get(index);
      return bmp ? { source: bmp, width: bmp.width, height: bmp.height } : null;
    },
    dispose(): void {
      for (const bmp of loaded.values()) bmp.close();
      loaded.clear();
      pending.clear();
    },
  };
}

export interface FilmEncodeAudioInput {
  readonly sampleRate: number;
  readonly channels: readonly Float32Array[];
}

export interface FilmEncodeCoreOptions {
  readonly format: 'mp4' | 'gif';
  readonly width: number;
  readonly height: number;
  readonly timeline: FilmTimeline;
  readonly visuals: FilmRenderVisuals;
  readonly audio?: FilmEncodeAudioInput | null;
  readonly xmpPacket?: string | null;
  readonly fetchPhoto: (index: number) => Promise<ImageBitmap | null>;
  readonly onProgress: (fraction: number) => void;
}

export interface FilmEncodeCoreResult {
  readonly bytes: Uint8Array;
  readonly audioDropped: boolean;
}

/**
 * Encodes a multi-photo film into an MP4 (H.264 + optional faded AAC audio) or GIF,
 * streaming strictly one photo ahead so peak memory stays flat from 5 to 60 photos.
 */
export async function encodeFilmBytes(options: FilmEncodeCoreOptions): Promise<FilmEncodeCoreResult> {
  const { audio, fetchPhoto, format, height, onProgress, timeline, visuals, width, xmpPacket } = options;
  const photoCount = timeline.segments.length;
  if (photoCount === 0) throw new Error('Add photos before saving a film.');

  if (format === 'gif') {
    const bytes = await encodeFilmGif({ fetchPhoto, height, onProgress, photoCount, timeline, visuals, width });
    return { bytes, audioDropped: false };
  }

  const config = await pickFilmAvcConfig(width, height);
  if (!config) throw new Error('This browser makes no MP4.');

  const windowCache = createSlidingPhotoWindow(photoCount, fetchPhoto);
  const totalFrames = filmFrameCount(timeline.totalDurationSec, 'mp4');
  let audioDropped = false;
  try {
    // Warm photo 0 (and prefetch 1) before frame 0 so drawing never stalls.
    await windowCache.prefetch(0);
    if (photoCount > 1) void windowCache.prefetch(1);
    const bytes = await encodeMp4Frames({
      width,
      height,
      totalFrames,
      config,
      maxWaitingFrames: MAX_WAITING_FRAMES,
      framesPerReport: 15,
      drawFrame: async (index, drawing) => {
        const state = evaluateFilmAtTime(timeline, (index / totalFrames) * timeline.totalDurationSec);
        await windowCache.prepareFor(state);
        drawFilmFrame(drawing, width, height, state, windowCache.getDrawable, visuals, 'medium');
      },
      ...(audio ? {
        audio: async () => {
          const track = await encodeAacMp4Track({
            channels: audio.channels,
            sampleRate: audio.sampleRate,
            durationSec: timeline.totalDurationSec,
            fadeOutSec: FILM_AUDIO_FADE_OUT_SEC,
          });
          audioDropped = track === null;
          return track;
        },
      } : {}),
      xmpPacket: xmpPacket ?? null,
      onProgress,
    });
    return { bytes, audioDropped };
  } finally {
    windowCache.dispose();
  }
}

async function encodeFilmGif({ fetchPhoto, height, onProgress, photoCount, timeline, visuals, width }: {
  readonly width: number;
  readonly height: number;
  readonly photoCount: number;
  readonly timeline: FilmTimeline;
  readonly visuals: FilmRenderVisuals;
  readonly fetchPhoto: (index: number) => Promise<ImageBitmap | null>;
  readonly onProgress: (fraction: number) => void;
}): Promise<Uint8Array> {
  const surface = new OffscreenCanvas(width, height);
  const ctx = surface.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('There is no room to draw the frames.');

  const windowCache = createSlidingPhotoWindow(photoCount, fetchPhoto);
  try {
    const frameCount = filmFrameCount(timeline.totalDurationSec, 'gif');
    const delayCs = Math.max(2, Math.round(100 / FILM_GIF_FPS));
    return await writeGifStreamAsync({
      width,
      height,
      frameCount,
      delayCs,
      onProgress,
      renderFrame: async (index) => {
        const timeSec = (index / frameCount) * timeline.totalDurationSec;
        const state = evaluateFilmAtTime(timeline, timeSec);
        await windowCache.prepareFor(state);
        drawFilmFrame(ctx, width, height, state, windowCache.getDrawable, visuals);
        return ctx.getImageData(0, 0, width, height).data;
      },
    });
  } finally {
    windowCache.dispose();
    surface.width = 0;
    surface.height = 0;
  }
}
