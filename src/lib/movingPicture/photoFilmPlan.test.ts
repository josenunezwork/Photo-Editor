import { describe, expect, it } from 'vitest';

import { writeGifStream, writeGifStreamAsync } from './gifWriter';
import { buildAacAudioSpecificConfig, buildFadedFilmAudioPcm } from './mp4AudioSupport';
import { writeMp4File } from './mp4Writer';
import {
  buildFilmTimeline,
  canSaveFilmAsGif,
  clampPhotoDuration,
  computeHeadSafeCropRect,
  evaluateFilmAtTime,
  FILM_TEMPOS,
  filmAspectRatio,
  filmOutputDimensions,
  planPhotoMotion,
} from './photoFilmPlan';
import { drawFilmFrame, type FilmDrawContext } from './photoFilmRenderer';

function findAsciiBox(bytes: Uint8Array, name: string): number {
  const needle = Array.from(name, (ch) => ch.charCodeAt(0));
  for (let i = 4; i <= bytes.length - 4; i += 1) {
    if (
      bytes[i] === needle[0]
      && bytes[i + 1] === needle[1]
      && bytes[i + 2] === needle[2]
      && bytes[i + 3] === needle[3]
    ) {
      return i - 4;
    }
  }
  return -1;
}

describe('photoFilmPlan', () => {
  it('never cuts a detected head across wide, square, and tall shapes', () => {
    // Portrait photo (2000x3000) with person's head near the top (crown at 8%, chin at 34%).
    const subject = {
      focusX: 0.48,
      focusY: 0.22,
      safeTopY: 0.08,
      safeBottomY: 0.34,
      fromSubjectModel: true,
    };
    const headTopPx = subject.safeTopY * 3000;

    for (const shape of ['wide', 'square', 'tall'] as const) {
      const aspect = filmAspectRatio(shape);
      for (const variation of [0, 1, 2, 3, 4]) {
        const motion = planPhotoMotion(0, variation, 2000, 3000, aspect, subject, 1.0);
        for (const crop of [motion.startCrop, motion.endCrop]) {
          expect(crop.x).toBeGreaterThanOrEqual(0);
          expect(crop.y).toBeGreaterThanOrEqual(0);
          expect(crop.x + crop.width).toBeLessThanOrEqual(2000.01);
          expect(crop.y + crop.height).toBeLessThanOrEqual(3000.01);
          // Top of crop must stay above the head crown (never slicing off the head).
          expect(crop.y).toBeLessThanOrEqual(headTopPx);
        }
      }
    }

    // Even when centerY drifts downward, head protection holds the top of the crop above crown.
    const lowCenter = computeHeadSafeCropRect(2000, 3000, 16 / 9, 0.5, 0.75, 1.1, subject);
    expect(lowCenter.y).toBeLessThanOrEqual(headTopPx);
  });

  it('shows a photo whole when a wide frame would cut the head, and fills the frame when it fits', () => {
    const near = { focusX: 0.5, focusY: 0.45, safeTopY: 0.08, safeBottomY: 0.72, safeLeftX: 0.2, safeRightX: 0.8 };
    for (const variation of [0, 1, 2, 3, 4]) {
      const { endCrop, startCrop } = planPhotoMotion(0, variation, 2000, 2500, 16 / 9, near);
      for (const crop of [startCrop, endCrop]) {
        expect(crop.y).toBeLessThanOrEqual(near.safeTopY * 2500);
        expect(crop.y + crop.height).toBeGreaterThanOrEqual(near.safeBottomY * 2500);
        expect(crop.width / crop.height).toBeCloseTo(16 / 9, 3);
        expect(crop.x + crop.width / 2).toBeCloseTo(1000, 3);
      }
    }
    expect(planPhotoMotion(0, 0, 2000, 2500, 9 / 16, near).startCrop.width).toBeLessThanOrEqual(2000);
  });

  it('produces varied calm moves when pressing Different and avoids consecutive duplicates', () => {
    const subject = { focusX: 0.55, focusY: 0.42 };
    const seq0 = Array.from({ length: 8 }, (_, i) => planPhotoMotion(i, 0, 1920, 1280, 16 / 9, subject).move);
    const seq1 = Array.from({ length: 8 }, (_, i) => planPhotoMotion(i, 1, 1920, 1280, 16 / 9, subject).move);
    expect(seq0).not.toEqual(seq1);
    for (let i = 1; i < seq0.length; i += 1) {
      expect(seq0[i]).not.toBe(seq0[i - 1]);
    }
  });

  it('clamps per-photo durations to 2–4 s, builds soft crossfades, and caps GIF to short films', () => {
    expect(clampPhotoDuration(0.5)).toBe(2.0);
    expect(clampPhotoDuration(2.74)).toBe(2.7);
    expect(clampPhotoDuration(9.2)).toBe(4.0);

    const photos = Array.from({ length: 5 }, (_, i) => ({
      id: `p${i}`,
      width: 2400,
      height: 1600,
      durationSec: FILM_TEMPOS.medium.photoSec,
      subject: { focusX: 0.5, focusY: 0.5 },
    }));

    const tl = buildFilmTimeline({
      photos,
      tempo: 'medium',
      shape: 'wide',
      titleStyle: 'card',
      hasTitle: true,
      hasClosing: true,
      variation: 0,
    });

    expect(tl.segments).toHaveLength(5);
    expect(canSaveFilmAsGif(tl.totalDurationSec)).toBe(true);
    expect(canSaveFilmAsGif(45)).toBe(false);

    // At t = 0.8s, opening card is visible; during crossfade between photo 0 and 1, two photos overlap.
    const atTitle = evaluateFilmAtTime(tl, 0.8);
    expect(atTitle.titleIsCard).toBe(true);
    expect(atTitle.titleOpacity).toBeGreaterThan(0.9);

    const cutMid = (tl.segments[1]!.startSec + tl.segments[0]!.endSec) / 2;
    const atCut = evaluateFilmAtTime(tl, cutMid);
    expect(atCut.activePhotos).toHaveLength(2);
    expect(atCut.activePhotos[1]!.alpha).toBeGreaterThan(0.1);
    expect(atCut.activePhotos[1]!.alpha).toBeLessThan(0.9);

    // At end, closing picture is fully opaque.
    const atEnd = evaluateFilmAtTime(tl, tl.totalDurationSec - 0.1);
    expect(atEnd.closingOpacity).toBe(1);

    expect(filmOutputDimensions('wide', 'mp4')).toEqual({ width: 1920, height: 1080 });
    expect(filmOutputDimensions('square', 'mp4')).toEqual({ width: 1080, height: 1080 });
    expect(filmOutputDimensions('tall', 'mp4')).toEqual({ width: 1080, height: 1920 });
    expect(filmOutputDimensions('tall', 'gif')).toEqual({ width: 450, height: 800 });
  });

  it('fades audio softly to silence and muxes a valid two-track MP4 (vide + soun)', () => {
    const sampleRate = 48_000;
    const src = new Float32Array(sampleRate * 2).fill(0.5);
    const faded = buildFadedFilmAudioPcm([src, src], sampleRate, 6.0, 2.0);
    expect(faded).toHaveLength(2);
    expect(faded[0]!.length).toBe(sampleRate * 6);
    // Beginning keeps full volume; final samples fade cleanly to ~0.
    expect(faded[0]![1000]).toBeCloseTo(0.5, 2);
    expect(Math.abs(faded[0]![faded[0]!.length - 1]!)).toBeLessThan(0.01);

    const asc = buildAacAudioSpecificConfig(48_000, 2);
    expect(Array.from(asc)).toEqual([0x11, 0x90]);

    const mp4 = writeMp4File({
      width: 1920,
      height: 1080,
      timescale: 90_000,
      samples: [
        { data: new Uint8Array([0, 0, 0, 2, 0x65, 0x88]), durationTicks: 3000, isKey: true },
        { data: new Uint8Array([0, 0, 0, 2, 0x41, 0x9a]), durationTicks: 3000, isKey: false },
      ],
      avcC: new Uint8Array([1, 0x64, 0, 0x28, 0xff, 0xe1, 0, 2, 0x67, 0x64, 1, 0, 2, 0x68, 0xee]),
      colorSpace: { primaries: 1, transfer: 1, matrix: 1, fullRange: false },
      audio: {
        sampleRate: 48_000,
        channelCount: 2,
        audioSpecificConfig: asc,
        samples: [
          { data: new Uint8Array([0x21, 0x10, 0x05, 0x00]), durationTicks: 1024 },
          { data: new Uint8Array([0x21, 0x10, 0x05, 0x01]), durationTicks: 1024 },
        ],
      },
    });

    expect(findAsciiBox(mp4, 'ftyp')).toBe(0);
    expect(findAsciiBox(mp4, 'moov')).toBeGreaterThan(0);
    expect(findAsciiBox(mp4, 'vide')).toBeGreaterThan(0);
    expect(findAsciiBox(mp4, 'soun')).toBeGreaterThan(0);
    expect(findAsciiBox(mp4, 'mp4a')).toBeGreaterThan(0);
    expect(findAsciiBox(mp4, 'esds')).toBeGreaterThan(0);
    expect(findAsciiBox(mp4, 'mdat')).toBeGreaterThan(findAsciiBox(mp4, 'moov'));
  });

  it('clamps non-card opening titles before photo 1 crossfades, preserves Framed aspect ratio, and fades in untitled photo 0', () => {
    const photos = Array.from({ length: 5 }, (_, i) => ({
      id: `p${i}`,
      width: 2400,
      height: 1600,
      durationSec: i === 0 ? 2.0 : 3.0,
      subject: { focusX: 0.5, focusY: 0.5 },
    }));

    for (const tempo of ['slow', 'medium', 'brisk'] as const) {
      const tl = buildFilmTimeline({
        photos,
        tempo,
        shape: 'tall',
        titleStyle: 'editorial',
        hasTitle: true,
        variation: 0,
      });
      // Non-card opening title finishes before photo 1 begins crossfading, so matte never snaps off mid-fade.
      expect(tl.titleEndSec).toBeLessThanOrEqual(tl.segments[1]!.startSec + 1e-6);
      const atCrossfade = evaluateFilmAtTime(tl, tl.segments[1]!.startSec + 0.01);
      expect(atCrossfade.titleOpacity).toBe(0);
    }

    // Framed (editorial) opening draws photo 0 with exact output aspect ratio (no horizontal stretch).
    const recorded: Array<{ readonly dw: number; readonly dh: number; readonly alpha: number }> = [];
    const fakeCtx = {
      globalAlpha: 1,
      fillStyle: '',
      font: '',
      textAlign: 'center',
      textBaseline: 'middle',
      imageSmoothingEnabled: true,
      imageSmoothingQuality: 'high',
      save() { /* noop */ },
      restore() { /* noop */ },
      fillRect() { /* noop */ },
      fillText() { /* noop */ },
      measureText: () => ({ width: 50 }),
      createLinearGradient: () => ({ addColorStop() { /* noop */ } }),
      drawImage(this: { readonly globalAlpha: number }, _img: unknown, _sx: number, _sy: number, _sw: number, _sh: number, _dx: number, _dy: number, dw: number, dh: number) {
        recorded.push({ dw, dh, alpha: this.globalAlpha });
      },
    } as unknown as FilmDrawContext;

    const tallTl = buildFilmTimeline({
      photos,
      tempo: 'medium',
      shape: 'tall',
      titleStyle: 'editorial',
      hasTitle: true,
      variation: 0,
    });
    const fakeBmp = { source: {} as CanvasImageSource, width: 1080, height: 1920 };
    drawFilmFrame(
      fakeCtx,
      1080,
      1920,
      evaluateFilmAtTime(tallTl, 0.5),
      () => fakeBmp,
      { title: 'Portrait Study', titleStyle: 'editorial', closingText: 'Portrait Study', photoCount: 5 },
    );
    expect(recorded).toHaveLength(1);
    expect(recorded[0]!.dw / recorded[0]!.dh).toBeCloseTo(1080 / 1920, 2);

    // Clearing title preserves photo 0 fade-in alpha when drawn.
    recorded.length = 0;
    const untitledTl = buildFilmTimeline({
      photos,
      tempo: 'medium',
      shape: 'wide',
      titleStyle: 'card',
      hasTitle: false,
      variation: 0,
    });
    const earlyState = evaluateFilmAtTime(untitledTl, 0.12);
    expect(earlyState.activePhotos[0]!.alpha).toBeGreaterThan(0);
    expect(earlyState.activePhotos[0]!.alpha).toBeLessThan(0.9);
    drawFilmFrame(
      fakeCtx,
      1920,
      1080,
      earlyState,
      () => fakeBmp,
      { title: '', titleStyle: 'card', closingText: '', photoCount: 5 },
    );
    expect(recorded).toHaveLength(1);
    expect(recorded[0]!.alpha).toBeCloseTo(earlyState.activePhotos[0]!.alpha, 4);
  });

  it('produces identical GIF89a output between sync and async one-photo-ahead streaming writers', async () => {
    const frame = (idx: number) => {
      const rgba = new Uint8ClampedArray(8 * 8 * 4);
      for (let i = 0; i < 64; i += 1) {
        rgba[i * 4] = (idx * 60 + i * 2) & 255;
        rgba[i * 4 + 1] = 120;
        rgba[i * 4 + 2] = 200;
        rgba[i * 4 + 3] = 255;
      }
      return rgba;
    };
    const syncBytes = writeGifStream({ width: 8, height: 8, frameCount: 3, delayCs: 7, renderFrame: frame });
    const asyncBytes = await writeGifStreamAsync({
      width: 8,
      height: 8,
      frameCount: 3,
      delayCs: 7,
      renderFrame: async (idx) => frame(idx),
    });
    expect(asyncBytes).toEqual(syncBytes);
  });
});
