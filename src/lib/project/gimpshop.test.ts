import { describe, expect, it } from 'vitest';
import type { LayerStyleType } from '@/model/Layer';
import { createDocument } from '@/model/Document';
import {
  createGimpshopArchive,
  parseEffects,
  parseGimpshopProject,
  parseGuides,
  parseLayerColorLabel,
  parseLayerStyles,
  parseProjectBlendMode,
  parseTextContent,
  projectFileNamePreview,
} from './gimpshop';

describe('project guides', () => {
  it('defaults missing guide data for backward-compatible project loading', () => {
    expect(parseGuides(undefined, 800, 600)).toEqual([]);
  });

  it('keeps valid guides, clamps bounds, deduplicates ids, and skips malformed entries', () => {
    expect(parseGuides([
      { id: 'v', orientation: 'vertical', position: 900 },
      { id: 'h', orientation: 'horizontal', position: -20 },
      { id: 'v', orientation: 'horizontal', position: 30 },
      { id: '', orientation: 'vertical', position: 20 },
      { id: 'bad-orientation', orientation: 'diagonal', position: 20 },
      { id: 'bad-position', orientation: 'vertical', position: Number.NaN },
      null,
    ], 800, 600)).toEqual([
      { id: 'v', orientation: 'vertical', position: 800 },
      { id: 'h', orientation: 'horizontal', position: 0 },
    ]);
  });

  it('round-trips guides through a .gimpshop archive', async () => {
    const document = createDocument({
      guides: [
        { id: 'guide-v', orientation: 'vertical', position: 320 },
        { id: 'guide-h', orientation: 'horizontal', position: 180 },
      ],
      height: 600,
      name: 'Guide layout',
      width: 800,
    });
    const archive = await createGimpshopArchive({
      document,
      readLayerPixels: () => null,
      readMaskPixels: () => null,
      viewport: { zoom: 1, panX: 0, panY: 0 },
    });
    const file = {
      arrayBuffer: async () => new Uint8Array(archive).buffer as ArrayBuffer,
    } as File;
    const parsed = await parseGimpshopProject(file);

    expect(parsed.manifest.document.guides).toEqual(document.guides);
    expect(parsed.document.guides).toEqual(document.guides);
  });
});

describe('parseEffects', () => {
  it('preserves valid nodes and their params/enabled/opacity', () => {
    const out = parseEffects([
      { id: 'a', type: 'levels', params: { gamma: 1.2 }, enabled: false, opacity: 0.5 },
    ]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ id: 'a', type: 'levels', enabled: false, opacity: 0.5 });
    expect(out[0].params).toEqual({ gamma: 1.2 });
  });

  it('defaults a missing opacity to 1 and clamps out-of-range opacity', () => {
    const out = parseEffects([
      { id: 'a', type: 'levels' },
      { id: 'b', type: 'curves', opacity: 5 },
      { id: 'c', type: 'curves', opacity: -3 },
    ]);
    expect(out[0].opacity).toBe(1);
    expect(out[1].opacity).toBe(1);
    expect(out[2].opacity).toBe(0);
  });

  it('skips malformed nodes instead of dropping the whole list', () => {
    const out = parseEffects([
      { id: 'a', type: 'levels' },
      null,
      { type: 'curves' }, // missing id
      { id: 'd' }, // missing type
      'garbage',
      { id: 'e', type: 'curves' },
    ]);
    expect(out.map((n) => n.id)).toEqual(['a', 'e']);
  });

  it('returns [] for non-array input', () => {
    expect(parseEffects(undefined)).toEqual([]);
    expect(parseEffects({})).toEqual([]);
  });
});

describe('parseLayerStyles', () => {
  it('accepts every current LayerStyleType (guards the allowlist-drops-data bug)', () => {
    const allTypes: LayerStyleType[] = [
      'drop-shadow',
      'inner-shadow',
      'outer-glow',
      'inner-glow',
      'bevel-emboss',
      'stroke',
      'color-overlay',
      'gradient-overlay',
    ];
    const out = parseLayerStyles(allTypes.map((type, i) => ({ id: `s${i}`, type, params: {} })));
    expect(out.map((s) => s.type).sort()).toEqual([...allTypes].sort());
  });

  it('skips entries with unknown types but keeps valid neighbours', () => {
    const out = parseLayerStyles([
      { id: 's1', type: 'drop-shadow', params: {} },
      { id: 's2', type: 'not-a-style', params: {} },
      { id: 's3', type: 'stroke', params: {} },
    ]);
    expect(out.map((s) => s.type)).toEqual(['drop-shadow', 'stroke']);
  });

  it('only keeps primitive param values', () => {
    const out = parseLayerStyles([
      { id: 's1', type: 'drop-shadow', params: { opacity: 0.5, color: '#000', bad: { nested: true }, fn: () => 1 } },
    ]);
    expect(out[0].params).toEqual({ opacity: 0.5, color: '#000' });
  });

  it('returns [] for non-array input', () => {
    expect(parseLayerStyles(null)).toEqual([]);
  });
});

describe('parseLayerColorLabel', () => {
  it('preserves known layer color labels', () => {
    expect(parseLayerColorLabel('red')).toBe('red');
    expect(parseLayerColorLabel('purple')).toBe('purple');
  });

  it('defaults missing or unknown labels to none', () => {
    expect(parseLayerColorLabel(undefined)).toBe('none');
    expect(parseLayerColorLabel('neon')).toBe('none');
  });
});

describe('parseProjectBlendMode', () => {
  it('preserves valid blend modes for ordinary layers', () => {
    expect(parseProjectBlendMode('raster', 'multiply')).toBe('multiply');
    expect(parseProjectBlendMode('group', 'legacy-screen')).toBe('legacy-screen');
  });

  it('preserves pass-through only for groups', () => {
    expect(parseProjectBlendMode('group', 'pass-through')).toBe('pass-through');
    expect(parseProjectBlendMode('raster', 'pass-through')).toBe('normal');
    expect(parseProjectBlendMode('adjustment', 'pass-through')).toBe('normal');
  });

  it('normalizes adjustment metadata to the mode its compositor path applies', () => {
    expect(parseProjectBlendMode('adjustment', 'multiply')).toBe('normal');
    expect(parseProjectBlendMode('adjustment', 'legacy-screen')).toBe('normal');
  });

  it('falls back to normal for missing or unknown blend modes', () => {
    expect(parseProjectBlendMode('group', undefined)).toBe('normal');
    expect(parseProjectBlendMode('raster', 'future-mode')).toBe('normal');
  });
});

describe('parseTextContent', () => {
  it('fills defaults for a minimal record', () => {
    const text = parseTextContent({ content: 'Hi' });
    expect(text?.content).toBe('Hi');
    expect(text?.fontSize).toBe(48);
    expect(text?.align).toBe('left');
    expect(text?.letterSpacing).toBe(0);
  });

  it('preserves explicit text tracking', () => {
    expect(parseTextContent({ content: 'Hi', letterSpacing: 1.25 })?.letterSpacing).toBe(1.25);
  });

  it('returns undefined when content is missing', () => {
    expect(parseTextContent({})).toBeUndefined();
    expect(parseTextContent(null)).toBeUndefined();
  });
});

describe('projectFileNamePreview', () => {
  it('keeps a single .gimpshop extension for project downloads', () => {
    expect(projectFileNamePreview('Retouch.gimpshop')).toEqual({
      downloadName: 'Retouch.gimpshop',
      note: 'Downloads as Retouch.gimpshop',
    });
  });

  it('strips repeated project extensions before previewing the final download name', () => {
    expect(projectFileNamePreview('Retouch.gimpshop.gimpshop')).toEqual({
      downloadName: 'Retouch.gimpshop',
      note: 'Downloads as Retouch.gimpshop',
    });
  });

  it('sanitizes unsupported filename characters', () => {
    expect(projectFileNamePreview('Hero: edit?')).toEqual({
      downloadName: 'Hero_ edit_.gimpshop',
      note: 'Downloads as Hero_ edit_.gimpshop',
    });
  });

  it('explains the blank-name fallback', () => {
    expect(projectFileNamePreview('   ')).toEqual({
      downloadName: 'Untitled.gimpshop',
      note: 'Blank names download as Untitled.gimpshop',
    });
  });
});
