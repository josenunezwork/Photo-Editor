import { describe, expect, it } from 'vitest';

import { exportFileNamePreview, exportSummary, exportTargetSizeText } from './summary';

describe('exportFileNamePreview', () => {
  it('swaps existing export extensions to match the chosen format', () => {
    expect(exportFileNamePreview('Portrait.jpeg', 'png')).toEqual({
      downloadName: 'Portrait.png',
      note: 'Downloads as Portrait.png',
    });
  });

  it('sanitizes unsupported filename characters for the final download name', () => {
    expect(exportFileNamePreview('Hero: crop?.webp', 'jpeg')).toEqual({
      downloadName: 'Hero_ crop_.jpg',
      note: 'Downloads as Hero_ crop_.jpg',
    });
  });

  it('swaps an existing avif extension to the chosen format', () => {
    expect(exportFileNamePreview('Hero.avif', 'png')).toEqual({
      downloadName: 'Hero.png',
      note: 'Downloads as Hero.png',
    });
  });

  it('preserves the avif extension when exporting to AVIF', () => {
    expect(exportFileNamePreview('Hero.png', 'avif')).toEqual({
      downloadName: 'Hero.avif',
      note: 'Downloads as Hero.avif',
    });
  });

  it('swaps an existing tiff extension to the chosen format', () => {
    expect(exportFileNamePreview('Scan.tiff', 'png')).toEqual({
      downloadName: 'Scan.png',
      note: 'Downloads as Scan.png',
    });
  });

  it('uses the short tif extension when exporting to TIFF', () => {
    expect(exportFileNamePreview('Scan.png', 'tiff')).toEqual({
      downloadName: 'Scan.tif',
      note: 'Downloads as Scan.tif',
    });
  });

  it('swaps an existing BMP extension and preserves BMP when selected', () => {
    expect(exportFileNamePreview('Scan.BMP', 'png').downloadName).toBe('Scan.png');
    expect(exportFileNamePreview('Scan.png', 'bmp').downloadName).toBe('Scan.bmp');
  });

  it('swaps an existing PDF extension and preserves PDF when selected', () => {
    expect(exportFileNamePreview('Proof.PDF', 'png').downloadName).toBe('Proof.png');
    expect(exportFileNamePreview('Proof.png', 'pdf').downloadName).toBe('Proof.pdf');
  });

  it('explains the blank-name fallback instead of leaving it implicit', () => {
    expect(exportFileNamePreview('   ', 'webp')).toEqual({
      downloadName: 'Untitled.webp',
      note: 'Blank names download as Untitled.webp',
    });
  });
});

describe('exportTargetSizeText', () => {
  it('formats scaled export dimensions', () => {
    expect(exportTargetSizeText(1600, 1000, 0.5)).toBe('800 × 500 px');
  });

  it('rounds dimensions and clamps tiny scaled output to at least one pixel', () => {
    expect(exportTargetSizeText(3, 3, 0.2)).toBe('1 × 1 px');
  });

  it('falls back when there is no document size', () => {
    expect(exportTargetSizeText(null, 1000, 1)).toBe('-');
    expect(exportTargetSizeText(1600, null, 1)).toBe('-');
  });
});

describe('exportSummary', () => {
  it('summarizes native transparent PNG exports as lossless', () => {
    expect(exportSummary({
      background: 'transparent',
      format: 'png',
      quality: 0.92,
      scale: 1,
      sourceHeight: 1000,
      sourceWidth: 1600,
    })).toEqual({
      alphaText: 'Keeps transparency',
      encodingText: 'PNG lossless',
      scaleText: 'Native size',
      sizeText: '1600 × 1000 px',
    });
  });

  it('summarizes JPEG matte flattening and quality', () => {
    expect(exportSummary({
      background: 'black',
      format: 'jpeg',
      quality: 0.72,
      scale: 0.5,
      sourceHeight: 1000,
      sourceWidth: 1600,
    })).toEqual({
      alphaText: 'Alpha flattens to black',
      encodingText: 'JPEG 72%',
      scaleText: '50% scale',
      sizeText: '800 × 500 px',
    });
  });

  it('labels scale with the same two-decimal rule as the queue', () => {
    const base = { background: 'white' as const, format: 'png' as const, quality: 1, sourceHeight: 300, sourceWidth: 300 };
    expect(exportSummary({ ...base, scale: 1.004 }).scaleText).not.toBe('100% scale');
    expect(exportSummary({ ...base, scale: 1.004 }).scaleText).toBe('100.4% scale');
    expect(exportSummary({ ...base, scale: 0.3333 }).scaleText).toBe('33.33% scale');
    expect(exportSummary({ ...base, scale: 1 }).scaleText).toBe('Native size');
  });

  it('summarizes AVIF matte flattening and quality', () => {
    expect(exportSummary({
      background: 'transparent',
      format: 'avif',
      quality: 0.6,
      scale: 2,
      sourceHeight: 400,
      sourceWidth: 600,
    })).toEqual({
      alphaText: 'Keeps transparency',
      encodingText: 'AVIF 60%',
      scaleText: '200% scale',
      sizeText: '1200 × 800 px',
    });
  });

  it('summarizes TIFF as lossless and keeps transparency', () => {
    expect(exportSummary({
      background: 'transparent',
      format: 'tiff',
      quality: 0.6,
      scale: 1,
      sourceHeight: 400,
      sourceWidth: 600,
    })).toEqual({
      alphaText: 'Keeps transparency',
      encodingText: 'TIFF lossless',
      scaleText: 'Native size',
      sizeText: '600 × 400 px',
    });
  });

  it('summarizes BMP as lossless with an opaque matte', () => {
    expect(exportSummary({
      background: 'white',
      format: 'bmp',
      quality: 0.6,
      scale: 1,
      sourceHeight: 400,
      sourceWidth: 600,
    })).toEqual({
      alphaText: 'Alpha flattens to white',
      encodingText: 'BMP lossless',
      scaleText: 'Native size',
      sizeText: '600 × 400 px',
    });
  });

  it('summarizes transparent PDF as lossless with an SMask-compatible alpha path', () => {
    expect(exportSummary({
      background: 'transparent',
      format: 'pdf',
      quality: 0.6,
      scale: 1,
      sourceHeight: 400,
      sourceWidth: 600,
    })).toEqual({
      alphaText: 'Keeps transparency',
      encodingText: 'PDF lossless',
      scaleText: 'Native size',
      sizeText: '600 × 400 px',
    });
  });

  it('summarizes matte PDF as a single JPEG encode at the chosen quality', () => {
    expect(exportSummary({
      background: 'black',
      format: 'pdf',
      quality: 0.75,
      scale: 1,
      sourceHeight: 400,
      sourceWidth: 600,
    }).encodingText).toBe('PDF JPEG 75%');
  });

  it('summarizes WebP matte flattening and clamps invalid quality for display', () => {
    expect(exportSummary({
      background: 'white',
      format: 'webp',
      quality: Number.NaN,
      scale: Number.NaN,
      sourceHeight: 400,
      sourceWidth: 600,
    })).toEqual({
      alphaText: 'Alpha flattens to white',
      encodingText: 'WebP 92%',
      scaleText: 'Native size',
      sizeText: '600 × 400 px',
    });
  });
});
