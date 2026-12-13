import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import { createSampleDocumentModel, createSampleMask, SAMPLE_HEIGHT, SAMPLE_WIDTH } from './sample';

describe('createSampleDocumentModel', () => {
  it('builds a layered demo instead of a flat sample image', () => {
    const { document, maskLayers, rasterLayers } = createSampleDocumentModel();

    expect(document.name).toBe('Layered sample project');
    expect(document.width).toBe(SAMPLE_WIDTH);
    expect(document.height).toBe(SAMPLE_HEIGHT);
    expect(document.layers.map((layer) => layer.name)).toEqual([
      'Base gradient plate',
      'Live design stack',
      'Screen light blooms',
      'Hero glass card',
      'Editable headline text',
      'Annotation dots',
      'Cinematic grade',
    ]);
    expect(rasterLayers.map((entry) => entry.role)).toEqual(['background', 'blooms', 'hero-card', 'headline-text', 'markers']);
    expect(maskLayers.map((entry) => entry.role)).toEqual(['bloom-spotlight']);
    expect(maskLayers.map((entry) => entry.layer.name)).toEqual(['Screen light blooms']);
    expect(document.layers.filter((layer) => layer.type === 'raster')).toHaveLength(rasterLayers.length);
    expect(rasterLayers.every(({ layer }) => (
      layer.sourceSize.w === layer.size.w && layer.sourceSize.h === layer.size.h
    ))).toBe(true);
  });

  it('showcases groups, masks, effects, styles, color labels, and an active editable layer', () => {
    const { document } = createSampleDocumentModel();
    const group = document.layers.find((layer) => layer.name === 'Live design stack');
    const blooms = document.layers.find((layer) => layer.name === 'Screen light blooms');
    const heroCard = document.layers.find((layer) => layer.name === 'Hero glass card');
    const headlineText = document.layers.find((layer) => layer.name === 'Editable headline text');
    const grade = document.layers.find((layer) => layer.name === 'Cinematic grade');

    expect(group).toMatchObject({ type: 'group', colorLabel: 'purple' });
    expect(group?.effects.map((effect) => effect.type)).toEqual(['clarity']);
    expect(document.layers.filter((layer) => layer.parentId === group?.id).map((layer) => layer.name)).toEqual([
      'Screen light blooms',
      'Hero glass card',
      'Editable headline text',
      'Annotation dots',
    ]);

    expect(blooms).toMatchObject({
      blendMode: 'screen',
      hasMask: true,
      maskEnabled: true,
      maskLinked: true,
      opacity: 0.72,
    });
    expect(blooms?.effects.map((effect) => effect.type)).toEqual(['gaussian-blur']);

    expect(heroCard).toMatchObject({
      colorLabel: 'green',
      offset: { x: 170, y: 150 },
      size: { w: 640, h: 360 },
    });
    expect(heroCard?.styles.map((style) => style.type)).toEqual(['drop-shadow', 'stroke', 'inner-glow']);

    expect(headlineText).toMatchObject({
      colorLabel: 'gray',
      size: { w: SAMPLE_WIDTH, h: SAMPLE_HEIGHT },
      text: {
        content: 'Your text here\nEditable text layer',
        color: '#ffffff',
        fontSize: 54,
        letterSpacing: -0.5,
        x: 226,
        y: 220,
      },
    });
    expect(headlineText?.styles.map((style) => style.type)).toEqual(['drop-shadow', 'outer-glow']);
    expect(document.activeLayerId).toBe(headlineText?.id);

    expect(grade).toMatchObject({ type: 'adjustment', opacity: 0.84, colorLabel: 'red' });
    expect(grade?.effects.map((effect) => effect.type)).toEqual(['vibrance', 'split-toning', 'film-grain']);
  });

  it('creates a feathered spotlight mask for the bloom layer', () => {
    const mask = createSampleMask('bloom-spotlight', 80, 50);
    const values = Array.from(mask);

    expect(mask).toHaveLength(4000);
    expect(Math.max(...values)).toBeGreaterThan(0.7);
    expect(values.some((value) => value > 0 && value < 0.4)).toBe(true);
    expect(mask[0]).toBe(0);
    expect(mask[79]).toBe(0);
    expect(mask[49 * 80]).toBe(0);
    expect(createSampleMask('bloom-spotlight', 0, 50)).toHaveLength(0);
    expect(createSampleMask('bloom-spotlight', -1, 50)).toHaveLength(0);
  });

  it('pins the full-resolution bloom-spotlight mask digest', () => {
    const mask = createSampleMask('bloom-spotlight', SAMPLE_WIDTH, SAMPLE_HEIGHT);
    const bytes = new Uint8Array(mask.buffer, mask.byteOffset, mask.byteLength);
    const digest = createHash('sha256').update(bytes).digest('hex');
    expect(digest).toBe('15ac5d18ae2369f0c799273bfa47978c20fcd2bff9f7676eaaf15dfcd432cdcc');
  });
});
