import { MP4_FPS, mp4TargetBitrate } from './movingPicturePlan';

/** H.264 profiles from the best to the plainest, at the lowest level that holds this size: more encoders take those. */
function codecsFor(width: number, height: number): readonly string[] {
  const blocks = Math.ceil(width / 16) * Math.ceil(height / 16);
  const level = blocks <= 3600 ? '1f' : blocks <= 8192 ? '28' : blocks <= 8704 ? '2a' : '32';
  return ['6400', '4d00', '42e0', '4200'].map((profile) => `avc1.${profile}${level}`);
}

/** The settings this browser's own video encoder takes for a picture of this size, or null when it makes no MP4. */
export async function pickAvcConfig(width: number, height: number): Promise<VideoEncoderConfig | null> {
  if (typeof VideoEncoder !== 'function' || typeof VideoFrame !== 'function') return null;
  const plain = { width, height, bitrate: mp4TargetBitrate(width, height), framerate: MP4_FPS, avc: { format: 'avc' } } as const;
  for (const codec of codecsFor(width, height)) {
    const choices: readonly VideoEncoderConfig[] = [
      { ...plain, codec, bitrateMode: 'variable', latencyMode: 'quality' },
      { ...plain, codec },
    ];
    for (const config of choices) {
      try {
        if ((await VideoEncoder.isConfigSupported(config)).supported) return config;
      } catch {
        // A profile this browser does not know. The next one.
      }
    }
  }
  return null;
}
