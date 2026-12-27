import { createMovingPictureRenderer, type MovingPictureFrameSet } from './frameRenderer';
import { frameCountFor, MP4_FPS, type FocalPoint, type MovingPictureKind } from './movingPicturePlan';
import { pickAvcConfig } from './mp4Support';
import { mapWebCodecsColorSpace, writeMp4File, type Mp4AudioTrack, type Mp4ColorSpace } from './mp4Writer';

const MP4_TIMESCALE = 90_000;
const FRAME_TICKS = MP4_TIMESCALE / MP4_FPS;
/** Frames the encoder may hold before the next one is drawn. More only takes memory. */
const MAX_WAITING_FRAMES = 6;

const pause = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** The one MP4 encoder of the app: draws every frame, compresses it with the browser's H.264 encoder and writes the file. */
export async function encodeMp4Frames({
  audio, config: wantedConfig, drawFrame, framesPerReport = 4, height, maxWaitingFrames = MAX_WAITING_FRAMES, onProgress, totalFrames, width, xmpPacket,
}: {
  readonly width: number;
  readonly height: number;
  readonly totalFrames: number;
  readonly drawFrame: (index: number, drawing: OffscreenCanvasRenderingContext2D) => void | Promise<void>;
  /** Settings other than the usual ones, already known to work in this browser. */
  readonly config?: VideoEncoderConfig | null;
  /** Made after the last frame; null leaves the film silent. */
  readonly audio?: () => Promise<Mp4AudioTrack | null>;
  readonly maxWaitingFrames?: number;
  /** Every so many frames the encoder says how far it is, and lets a message in. */
  readonly framesPerReport?: number;
  readonly xmpPacket: string | null;
  readonly onProgress: (fraction: number) => void;
}): Promise<Uint8Array> {
  const config = wantedConfig ?? await pickAvcConfig(width, height);
  if (!config) throw new Error('This browser makes no MP4.');

  const surface = new OffscreenCanvas(width, height);
  const drawing = surface.getContext('2d');
  if (!drawing) throw new Error('There is no room to draw the frames.');

  const chunks: Array<{ readonly data: Uint8Array; readonly frame: number; readonly isKey: boolean }> = [];
  let avcC: Uint8Array | null = null;
  let colorSpace: Mp4ColorSpace = { primaries: 1, transfer: 1, matrix: 1, fullRange: false };
  let failure: DOMException | null = null;
  const encoder = new VideoEncoder({
    output: (chunk, metadata) => {
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      // The time comes back in whole microseconds; the frame's number is exact.
      chunks.push({ data, frame: Math.round((chunk.timestamp * MP4_FPS) / 1_000_000), isKey: chunk.type === 'key' });
      const decoder = metadata?.decoderConfig;
      if (decoder?.colorSpace) colorSpace = mapWebCodecsColorSpace(decoder.colorSpace);
      if (!avcC && decoder?.description) {
        const { description } = decoder;
        avcC = ArrayBuffer.isView(description)
          ? new Uint8Array(description.buffer, description.byteOffset, description.byteLength).slice()
          : new Uint8Array(description).slice();
      }
    },
    error: (error) => { failure = error; },
  });

  const total = Math.max(2, totalFrames);
  const microseconds = (frame: number) => Math.round((frame * 1_000_000) / MP4_FPS);
  try {
    encoder.configure(config);
    for (let i = 0; i < total; i += 1) {
      while (!failure && encoder.encodeQueueSize > maxWaitingFrames) await pause(4);
      if (failure) throw failure;
      await drawFrame(i, drawing);
      const frame = new VideoFrame(surface, { timestamp: microseconds(i), duration: microseconds(i + 1) - microseconds(i) });
      encoder.encode(frame, { keyFrame: i % (MP4_FPS * 2) === 0 });
      frame.close();
      if (i % framesPerReport === framesPerReport - 1) {
        onProgress(((i + 1) / total) * 0.92);
        await pause(0);
      }
    }
    await encoder.flush();
    if (failure) throw failure;
  } finally {
    if (encoder.state !== 'closed') encoder.close();
    surface.width = 0;
    surface.height = 0;
  }
  if (!avcC) throw new Error('The browser gave no headers for the MP4.');
  const audioTrack = await audio?.() ?? null;

  return writeMp4File({
    width,
    height,
    timescale: MP4_TIMESCALE,
    samples: chunks.map(({ data, frame, isKey }, index) => ({
      data, isKey, durationTicks: FRAME_TICKS, ctsOffsetTicks: (frame - index) * FRAME_TICKS,
    })),
    avcC,
    colorSpace,
    audio: audioTrack,
    xmpPacket,
  });
}

/** Draws every frame, lets the browser's own video encoder compress it, and writes the MP4 file round it. */
export async function encodeMp4Bytes({ durationSec, focus, height, kind, onProgress, sources, width, xmpPacket }: {
  readonly kind: MovingPictureKind;
  readonly width: number;
  readonly height: number;
  readonly durationSec: number;
  readonly focus: FocalPoint;
  readonly sources: MovingPictureFrameSet;
  readonly xmpPacket: string | null;
  readonly onProgress: (fraction: number) => void;
}): Promise<Uint8Array> {
  const renderer = createMovingPictureRenderer({ sources, kind, width, height, focus });
  const totalFrames = frameCountFor(durationSec, 'mp4');
  try {
    return await encodeMp4Frames({
      width,
      height,
      totalFrames,
      drawFrame: (index, drawing) => renderer.renderToContext(index / totalFrames, drawing),
      xmpPacket,
      onProgress,
    });
  } finally {
    renderer.dispose();
  }
}
