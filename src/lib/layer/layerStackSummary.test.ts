import { describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createAdjustmentLayer, createGroupLayer, createRasterLayer, createSmartObjectContent, createTextContent } from '@/model/Layer';
import { createVectorFill, createVectorStroke, shapePathFromRect } from '@/model/VectorContent';

import { layerStackSummaryPayload } from './layerStackSummary';
import { layerStackSummaryCopyMeta, layerStackStatusMeta } from './layerStackStatus';

function sampleDocument() {
  const background = createRasterLayer({ id: 'background', name: 'Background', width: 1600, height: 1000 });
  const group = createGroupLayer({ collapsed: false, id: 'retouch-group', name: 'Retouch group', width: 1600, height: 1000 });
  const dodge = createRasterLayer({
    blendMode: 'soft-light',
    colorLabel: 'blue',
    height: 300,
    id: 'dodge-pass',
    locked: true,
    name: 'Dodge pass',
    opacity: 0.72,
    parentId: group.id,
    visible: false,
    width: 400,
  });
  const levels = createAdjustmentLayer({ effects: [], id: 'levels', name: 'Levels', width: 1600, height: 1000 });

  return createDocument({
    activeLayerId: dodge.id,
    height: 1000,
    layers: [background, group, dodge, levels],
    name: 'Campaign poster.gimpshop',
    width: 1600,
  });
}

describe('layerStackSummaryCopyMeta', () => {
  it('describes unavailable, full, and filtered copy actions', () => {
    expect(layerStackSummaryCopyMeta(false)).toEqual({
      ariaLabel: 'Open or create a document to copy layer stack summary',
      tooltip: 'Open or create a document to copy layer stack summary',
    });
    expect(layerStackSummaryCopyMeta(true)).toEqual({
      ariaLabel: 'Copy layer stack summary',
      tooltip: 'Copy layer stack summary for handoff notes',
    });
    expect(layerStackSummaryCopyMeta(true, true)).toEqual({
      ariaLabel: 'Copy filtered layer stack summary',
      tooltip: 'Copy filtered layer stack summary for handoff notes',
    });
  });
});

describe('layerStackSummaryPayload', () => {
  it('exports document stats and the visible top-down stack rows', () => {
    const payload = layerStackSummaryPayload(sampleDocument());

    expect(payload).toMatchObject({
      layerCount: 4,
      rowCount: 4,
      successMessage: 'Copied layer stack summary (4 layers).',
    });
    expect(payload.text).toBe([
      'Layer stack summary',
      'Document: Campaign poster.gimpshop',
      'Canvas: 1600 × 1000 px',
      'Total layers: 4',
      'Visible layers: 3',
      'Hidden layers: 1',
      'Locked layers: 1',
      'Groups: 1',
      'Collapsed groups: 0',
      'Text layers: 0',
      'Adjustment layers: 1',
      'Active layer: Dodge pass',
      '',
      'Layers',
      '1. Levels (Adjustment layer) - Visible, Unlocked - Adjustment · 100% · Normal',
      '2. Retouch group (Group layer) - Visible, Unlocked, Expanded - Group · 1 layer',
      '3.   Dodge pass (Raster layer) - Hidden, Locked, Active - 72% · Soft Light · Blue',
      '4. Background (Raster layer) - Visible, Unlocked - 100% · Normal',
    ].join('\n'));
  });

  it('can export only scoped layer rows while preserving whole-document counts', () => {
    const document = sampleDocument();
    const filteredRows = document.layers.filter((layer) => layer.name.includes('Dodge'));
    const payload = layerStackSummaryPayload(document, {
      scope: {
        label: 'Filtered layers (1/4 rows)',
        layers: filteredRows,
      },
    });

    expect(payload.successMessage).toBe('Copied filtered layer stack summary (1 row).');
    expect(payload.text).toContain('Total layers: 4');
    expect(payload.text).toContain('Stack scope: Filtered layers (1/4 rows)');
    expect(payload.text).toContain('1.   Dodge pass (Raster layer) - Hidden, Locked, Active - 72% · Soft Light · Blue');
    expect(payload.text).not.toContain('Background (Raster layer)');
  });

  it('names live text and vector rows by what they hold, not by Raster', () => {
    const document = sampleDocument();
    const headline = createRasterLayer({ height: 120, id: 'headline', name: 'Headline', width: 640 });
    headline.text = createTextContent(640, 120);
    const badge = createRasterLayer({ height: 40, id: 'badge', name: 'Badge', width: 40 });
    badge.vector = {
      shapes: [{
        id: 'shape-1',
        path: shapePathFromRect('ellipse', { x: 0, y: 0, w: 40, h: 40 }),
        fill: createVectorFill(),
        stroke: createVectorStroke(),
      }],
    };
    const outline = createRasterLayer({ height: 40, id: 'outline', name: 'Outline', width: 40 });
    outline.vector = {
      shapes: [{
        id: 'shape-1',
        path: shapePathFromRect('line', { x: 0, y: 0, w: 40, h: 40 }),
        fill: createVectorFill(),
        stroke: createVectorStroke({ enabled: true }),
      }],
    };
    document.layers.push(headline, badge, outline);

    const payload = layerStackSummaryPayload(document);

    expect(payload.text).toContain('Headline (Text layer) - Visible, Unlocked');
    expect(payload.text).toContain('Badge (Shape layer) - Visible, Unlocked');
    expect(payload.text).toContain('Outline (Path layer) - Visible, Unlocked');
    expect(payload.text).not.toContain('Badge (Raster layer)');
    expect(payload.text).not.toContain('Outline (Raster layer)');
  });

  it('names a Smart Object row by its kind, not by Raster', () => {
    const document = sampleDocument();
    const placed = createRasterLayer({ height: 600, id: 'placed', name: 'Placed art', width: 800 });
    placed.smartObject = createSmartObjectContent('hero.psd');
    document.layers.push(placed);

    const payload = layerStackSummaryPayload(document);

    expect(payload.text).toContain('Placed art (Smart Object layer) - Visible, Unlocked - Smart Object · 100% · Normal');
    expect(payload.text).not.toContain('Placed art (Raster layer)');
  });

  it('keeps empty filtered summaries explicit', () => {
    const payload = layerStackSummaryPayload(sampleDocument(), {
      scope: { label: 'Filtered layers (0/4 rows)', layers: [] },
    });

    expect(payload.successMessage).toBe('Copied filtered layer stack summary (0 rows).');
    expect(payload.text).toContain('Stack scope: Filtered layers (0/4 rows)');
    expect(payload.text).toContain('No layer rows match the active filters.');
  });
});

describe('layerStackStatusMeta', () => {
  it('returns an explicit empty-stack readout', () => {
    expect(layerStackStatusMeta([])).toEqual({
      ariaLabel: 'Layer stack status: no layers',
      chips: [
        { id: 'visible', label: 'Visible', tooltip: 'No visible layers', value: '0/0' },
        { id: 'hidden', label: 'Hidden', tooltip: 'No hidden layers', value: '0' },
        { id: 'groups', label: 'Groups', tooltip: 'No groups', value: '0' },
        { id: 'text', label: 'Text', tooltip: 'No text layers', value: '0' },
      ],
      tooltip: 'No layers in this document',
    });
  });

  it('summarizes visible stack composition for the Layers panel header', () => {
    const document = sampleDocument();
    const headline = createRasterLayer({
      height: 120,
      id: 'headline',
      name: 'Headline',
      width: 640,
    });
    headline.text = createTextContent(640, 120);
    document.layers.push(headline);

    const meta = layerStackStatusMeta(document.layers);

    expect(meta.ariaLabel).toBe('Layer stack status: 4/5 visible, 1 hidden, 1 group, 1 text layer');
    expect(meta.chips).toEqual([
      { id: 'visible', label: 'Visible', tooltip: '4 visible layers out of 5 layers.', value: '4/5' },
      { id: 'hidden', label: 'Hidden', tooltip: '1 hidden layer.', value: '1' },
      { id: 'groups', label: 'Groups', tooltip: '1 group, 0 collapsed groups.', value: '1' },
      { id: 'text', label: 'Text', tooltip: '1 text layer.', value: '1' },
    ]);
    expect(meta.tooltip).toBe(
      'Layer stack: 5 layers, 4 visible layers, 1 hidden layer, 1 locked layer, 1 group, 0 collapsed groups, 1 text layer, 1 adjustment layer.',
    );
  });
});
