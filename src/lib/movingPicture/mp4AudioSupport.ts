import type { Mp4AudioSample, Mp4AudioTrack } from './mp4Writer';

const AAC_SAMPLE_RATES = [
  96_000, 88_200, 64_000, 48_000, 44_100, 32_000,
  24_000, 22_050, 16_000, 12_000, 11_025, 8_000, 7_350,
] as const;

const TARGET_AUDIO_BITRATE = 128_000;
const AAC_FRAME_SAMPLES = 1024;
const DEFAULT_FADE_OUT_SEC = 2.0;

/** Builds the standard 2-byte ISO 14496-3 AudioSpecificConfig for AAC-LC (object type 2). */
export function buildAacAudioSpecificConfig(sampleRate: number, channelCount: number): Uint8Array {
  let freqIndex = AAC_SAMPLE_RATES.indexOf(sampleRate as (typeof AAC_SAMPLE_RATES)[number]);
  if (freqIndex < 0) {
    // Nearest supported MPEG-4 sampling frequency index.
    let best = 3; // 48 kHz
    let bestDiff = Infinity;
    for (let i = 0; i < AAC_SAMPLE_RATES.length; i += 1) {
      const diff = Math.abs(AAC_SAMPLE_RATES[i]! - sampleRate);
      if (diff < bestDiff) { bestDiff = diff; best = i; }
    }
    freqIndex = best;
  }
  const channels = Math.max(1, Math.min(2, Math.round(channelCount)));
  // 5 bits objectType (2 = AAC-LC), 4 bits freqIndex, 4 bits channelConfig, 3 bits 0.
  const b0 = (2 << 3) | ((freqIndex >> 1) & 0x07);
  const b1 = ((freqIndex & 1) << 7) | ((channels & 0x0f) << 3);
  return new Uint8Array([b0, b1]);
}

/**
 * Prepares planar float32 PCM trimmed (or gently looped if shorter) to `durationSec`,
 * with a smooth cosine fade-out at the end so the film never cuts off abruptly.
 */
export function buildFadedFilmAudioPcm(
  sourceChannels: readonly Float32Array[],
  sampleRate: number,
  durationSec: number,
  fadeOutSec = DEFAULT_FADE_OUT_SEC,
): Float32Array[] {
  const channelCount = Math.max(1, Math.min(2, sourceChannels.length));
  const sourceLen = sourceChannels[0]?.length ?? 0;
  const totalSamples = Math.max(AAC_FRAME_SAMPLES, Math.round(durationSec * sampleRate));
  const out = Array.from({ length: channelCount }, () => new Float32Array(totalSamples));
  if (sourceLen === 0) return out;

  const loopCrossfade = Math.min(Math.round(sampleRate * 0.25), Math.floor(sourceLen / 4));
  for (let c = 0; c < channelCount; c += 1) {
    const src = sourceChannels[Math.min(c, sourceChannels.length - 1)]!;
    const dst = out[c]!;
    for (let i = 0; i < totalSamples; i += 1) {
      const pos = i % sourceLen;
      let sample = src[pos]!;
      if (i >= sourceLen && loopCrossfade > 0 && pos < loopCrossfade) {
        // Gentle blend across a loop boundary when the chosen track is shorter than the film.
        const t = pos / loopCrossfade;
        const tail = src[sourceLen - loopCrossfade + pos]!;
        sample = tail * (1 - t) + sample * t;
      }
      dst[i] = sample;
    }
  }

  // Smooth cosine fade-out over the final seconds of the film.
  const clampedFade = Math.min(Math.max(0.25, fadeOutSec), durationSec * 0.35);
  const fadeSamples = Math.min(totalSamples, Math.max(1, Math.round(clampedFade * sampleRate)));
  const fadeStart = totalSamples - fadeSamples;
  for (let i = 0; i < fadeSamples; i += 1) {
    const gain = 0.5 * (1 + Math.cos((Math.PI * i) / fadeSamples));
    for (let c = 0; c < channelCount; c += 1) {
      out[c]![fadeStart + i]! *= gain;
    }
  }
  return out;
}

/** Probes whether this browser's WebCodecs `AudioEncoder` supports AAC-LC at `(sampleRate, channelCount)`. */
export async function isAacEncodingSupported(sampleRate: number, channelCount: number): Promise<boolean> {
  if (typeof AudioEncoder !== 'function' || typeof AudioData !== 'function') return false;
  const numberOfChannels = Math.max(1, Math.min(2, Math.round(channelCount)));
  try {
    const support = await AudioEncoder.isConfigSupported({
      codec: 'mp4a.40.2',
      sampleRate,
      numberOfChannels,
      bitrate: TARGET_AUDIO_BITRATE,
    });
    return Boolean(support.supported);
  } catch {
    return false;
  }
}

/**
 * Encodes planar float32 PCM into an AAC-LC MP4 audio track using the browser's WebCodecs
 * `AudioEncoder`, or returns `null` when AAC encoding is unavailable in this browser.
 */
export async function encodeAacMp4Track(options: {
  readonly channels: readonly Float32Array[];
  readonly sampleRate: number;
  readonly durationSec: number;
  readonly fadeOutSec?: number;
  readonly signal?: AbortSignal;
}): Promise<Mp4AudioTrack | null> {
  if (typeof AudioEncoder !== 'function' || typeof AudioData !== 'function') return null;
  const { channels, durationSec, fadeOutSec, sampleRate, signal } = options;
  if (channels.length === 0 || (channels[0]?.length ?? 0) === 0) return null;

  const numberOfChannels = Math.max(1, Math.min(2, channels.length));
  const config: AudioEncoderConfig = {
    codec: 'mp4a.40.2',
    sampleRate,
    numberOfChannels,
    bitrate: TARGET_AUDIO_BITRATE,
  };
  if (!(await isAacEncodingSupported(sampleRate, numberOfChannels))) return null;
  if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');

  const faded = buildFadedFilmAudioPcm(channels, sampleRate, durationSec, fadeOutSec);
  const totalSamples = faded[0]!.length;

  const samples: Mp4AudioSample[] = [];
  let asc: Uint8Array | null = null;
  let failure: DOMException | null = null;

  const encoder = new AudioEncoder({
    output: (chunk, metadata) => {
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      const durationTicks = chunk.duration
        ? Math.max(1, Math.round((chunk.duration * sampleRate) / 1_000_000))
        : AAC_FRAME_SAMPLES;
      samples.push({ data, durationTicks });
      const desc = metadata?.decoderConfig?.description;
      if (!asc && desc) {
        asc = ArrayBuffer.isView(desc)
          ? new Uint8Array(desc.buffer, desc.byteOffset, desc.byteLength).slice()
          : new Uint8Array(desc).slice();
      }
    },
    error: (err) => { failure = err; },
  });

  try {
    encoder.configure(config);
    const chunkSize = AAC_FRAME_SAMPLES;
    const planar = new Float32Array(chunkSize * numberOfChannels);
    for (let offset = 0; offset < totalSamples; offset += chunkSize) {
      if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
      if (failure) throw failure;
      const frames = Math.min(chunkSize, totalSamples - offset);
      const buf = frames === chunkSize ? planar : new Float32Array(frames * numberOfChannels);
      for (let c = 0; c < numberOfChannels; c += 1) {
        buf.set(faded[c]!.subarray(offset, offset + frames), c * frames);
      }
      const audioData = new AudioData({
        format: 'f32-planar',
        sampleRate,
        numberOfFrames: frames,
        numberOfChannels,
        timestamp: Math.round((offset * 1_000_000) / sampleRate),
        data: buf,
      });
      encoder.encode(audioData);
      audioData.close();
    }
    await encoder.flush();
    if (failure) throw failure;
  } finally {
    if (encoder.state !== 'closed') encoder.close();
  }

  if (samples.length === 0) return null;
  const resolvedAsc = asc as Uint8Array | null;
  return {
    sampleRate,
    channelCount: numberOfChannels,
    audioSpecificConfig: resolvedAsc && resolvedAsc.byteLength >= 2
      ? resolvedAsc
      : buildAacAudioSpecificConfig(sampleRate, numberOfChannels),
    samples,
    bitrate: TARGET_AUDIO_BITRATE,
  };
}
