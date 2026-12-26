import { createMovingPictureRenderer, type MovingPictureFrameSet } from './frameRenderer';
import {
  frameCountFor,
  MP4_FPS,
  mp4TargetBitrate,
  type FocalPoint,
  type MovingPictureKind,
} from './movingPicturePlan';
import {
  buildAvcCBoxPayload,
  convertAnnexBToAvc,
  mapWebCodecsColorSpace,
  writeMp4File,
  type Mp4ColorSpace,
  type Mp4Sample,
} from './mp4Writer';

const MP4_TIMESCALE = 90_000;

export interface AvcConfigChoice {
  readonly codec: string;
  readonly avcFormat: 'avc' | 'annexb';
  /** Exact config verified by `VideoEncoder.isConfigSupported` and handed straight to `encoder.configure`. */
  readonly config: VideoEncoderConfig;
}

export interface Mp4CoreEncodeOptions {
  readonly kind: MovingPictureKind;
  readonly width: number;
  readonly height: number;
  readonly durationSec: number;
  readonly focus: FocalPoint;
  readonly sources: MovingPictureFrameSet;
  readonly xmpPacket: string | null;
  readonly onProgress?: (fraction: number) => void;
  readonly signal?: AbortSignal;
}

function candidateCodecsFor(width: number, height: number): readonly string[] {
  const macroblocks = Math.ceil(width / 16) * Math.ceil(height / 16);
  // Pick the lowest sufficient H.264 level so both hardware and software encoders accept it:
  // 3.1 (<=3600 MB), 4.0/4.2 (<=8192/8704 MB), 5.0 (<=22080 MB, needed for 1920×1920).
  const level = macroblocks <= 3600 ? '1f' : macroblocks <= 8192 ? '28' : macroblocks <= 8704 ? '2a' : '32';
  return [
    `avc1.6400${level}`, // High Profile
    `avc1.4d00${level}`, // Main Profile
    `avc1.42e0${level}`, // Constrained Baseline
    `avc1.4200${level}`, // Baseline
  ];
}

function candidateEncoderConfigs(
  codec: string,
  width: number,
  height: number,
  bitrate: number,
  avcFormat: 'avc' | 'annexb',
): readonly VideoEncoderConfig[] {
  return [
    {
      codec,
      width,
      height,
      bitrate,
      bitrateMode: 'variable',
      framerate: MP4_FPS,
      latencyMode: 'quality',
      avc: { format: avcFormat },
    },
    {
      codec,
      width,
      height,
      bitrate,
      framerate: MP4_FPS,
      avc: { format: avcFormat },
    },
  ];
}

export async function pickAvcConfig(width: number, height: number): Promise<AvcConfigChoice | null> {
  if (typeof VideoEncoder !== 'function' || typeof VideoFrame !== 'function') return null;
  const bitrate = mp4TargetBitrate(width, height);
  const candidates = candidateCodecsFor(width, height);

  for (const avcFormat of ['avc', 'annexb'] as const) {
    for (const codec of candidates) {
      for (const config of candidateEncoderConfigs(codec, width, height, bitrate, avcFormat)) {
        try {
          const support = await VideoEncoder.isConfigSupported(config);
          if (support.supported) {
            return { codec, avcFormat, config };
          }
        } catch {
          // Try next profile/flag candidate.
        }
      }
    }
  }
  return null;
}

function copyBufferSource(source: AllowSharedBufferSource): Uint8Array {
  if (ArrayBuffer.isView(source)) {
    return new Uint8Array(source.buffer, source.byteOffset, source.byteLength).slice();
  }
  return new Uint8Array(source).slice();
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException('Cancelled', 'AbortError');
  }
}

/**
 * Renders every frame and encodes an H.264 MP4 using WebCodecs `VideoEncoder`
 * and our own ISO BMFF muxer. Runs identically in a Web Worker (`OffscreenCanvas`)
 * or on the main thread when a browser only exposes WebCodecs on `window`.
 */
export async function encodeMp4Bytes(options: Mp4CoreEncodeOptions): Promise<Uint8Array> {
  const { width, height, durationSec, kind, focus, sources, xmpPacket, onProgress, signal } = options;
  throwIfAborted(signal);

  const choice = await pickAvcConfig(width, height);
  if (!choice) {
    throw new Error('MP4 encoding is not supported in this browser.');
  }
  throwIfAborted(signal);

  const totalFrames = frameCountFor(durationSec, 'mp4');
  const frameDurationTicks = Math.round(MP4_TIMESCALE / MP4_FPS);

  const renderer = createMovingPictureRenderer({ sources, kind, width, height, focus });
  const surface = typeof OffscreenCanvas !== 'undefined'
    ? new OffscreenCanvas(width, height)
    : typeof document !== 'undefined'
      ? (() => {
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          return canvas;
        })()
      : null;
  const ctx = surface
    ? (surface.getContext('2d', { willReadFrequently: false }) as
        | CanvasRenderingContext2D
        | OffscreenCanvasRenderingContext2D
        | null)
    : null;
  if (!surface || !ctx) {
    renderer.dispose();
    throw new Error('Could not prepare the video frame surface.');
  }

  let avcC: Uint8Array | null = null;
  let colorSpace: Mp4ColorSpace = { primaries: 1, transfer: 1, matrix: 1, fullRange: false };
  let capturedSps: Uint8Array | null = null;
  let capturedPps: Uint8Array | null = null;
  let encoderError: Error | null = null;
  const rawChunks: Array<{ data: Uint8Array; timestampUs: number; isKey: boolean }> = [];

  const encoder = new VideoEncoder({
    output: (chunk, metadata) => {
      const bytes = new Uint8Array(chunk.byteLength);
      chunk.copyTo(bytes);

      if (metadata?.decoderConfig?.colorSpace) {
        colorSpace = mapWebCodecsColorSpace(metadata.decoderConfig.colorSpace);
      }
      if (!avcC && metadata?.decoderConfig?.description) {
        avcC = copyBufferSource(metadata.decoderConfig.description);
      }

      if (choice.avcFormat === 'annexb') {
        const converted = convertAnnexBToAvc(bytes);
        if (converted.sps && !capturedSps) capturedSps = converted.sps;
        if (converted.pps && !capturedPps) capturedPps = converted.pps;
        rawChunks.push({ data: converted.avccSample, timestampUs: chunk.timestamp, isKey: chunk.type === 'key' });
      } else {
        rawChunks.push({ data: bytes, timestampUs: chunk.timestamp, isKey: chunk.type === 'key' });
      }
    },
    error: (error) => {
      encoderError = error instanceof Error ? error : new Error(String(error));
    },
  });

  try {
    encoder.configure(choice.config);

    const keyInterval = MP4_FPS * 2;
    for (let i = 0; i < totalFrames; i += 1) {
      throwIfAborted(signal);
      if (encoderError) throw encoderError;

      while (encoder.encodeQueueSize > 6) {
        await new Promise((resolve) => setTimeout(resolve, 4));
        throwIfAborted(signal);
        if (encoderError) throw encoderError;
      }

      const phase = i / totalFrames;
      renderer.renderToContext(phase, ctx);

      const timestamp = Math.round((i * 1_000_000) / MP4_FPS);
      const nextTimestamp = Math.round(((i + 1) * 1_000_000) / MP4_FPS);
      const frame = new VideoFrame(surface, { timestamp, duration: Math.max(1, nextTimestamp - timestamp) });
      try {
        encoder.encode(frame, { keyFrame: i === 0 || i % keyInterval === 0 });
      } finally {
        frame.close();
      }

      if ((i & 3) === 3 || i === totalFrames - 1) {
        onProgress?.(((i + 1) / totalFrames) * 0.92);
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    }

    await encoder.flush();
    throwIfAborted(signal);
    if (encoderError) throw encoderError;
  } finally {
    try {
      if (encoder.state !== 'closed') encoder.close();
    } catch {
      // Already closed on error.
    }
    renderer.dispose();
    if ('width' in surface) {
      surface.width = 0;
      surface.height = 0;
    }
  }

  if (!avcC && capturedSps && capturedPps) {
    avcC = buildAvcCBoxPayload(capturedSps, capturedPps);
  }
  if (!avcC) {
    throw new Error('The browser did not provide H.264 stream headers.');
  }

  // Snap chunk timestamps back to exact integer frame indices so microsecond rounding
  // never emits spurious negative `ctts` offsets when no B-frame reordering occurred.
  const ptsIndices = rawChunks.map((chunk) => Math.round((chunk.timestampUs * MP4_FPS) / 1_000_000));
  const isMonotonic = ptsIndices.every((ptsIdx, dtsIdx) => ptsIdx === dtsIdx);

  const samples: Mp4Sample[] = rawChunks.map((chunk, index) => {
    const ctsOffsetTicks = isMonotonic ? 0 : (ptsIndices[index]! - index) * frameDurationTicks;
    return {
      data: chunk.data,
      durationTicks: frameDurationTicks,
      ...(ctsOffsetTicks !== 0 ? { ctsOffsetTicks } : {}),
      isKey: chunk.isKey,
    };
  });

  const mp4Bytes = writeMp4File({
    width,
    height,
    timescale: MP4_TIMESCALE,
    samples,
    avcC,
    colorSpace,
    xmpPacket,
  });

  onProgress?.(1);
  return mp4Bytes;
}
