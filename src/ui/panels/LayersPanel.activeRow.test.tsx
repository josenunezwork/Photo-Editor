// @vitest-environment jsdom
/**
 * The active and multi-selected layer rows carry Tailwind `before:` utilities. Tailwind 3.4's `before:` variant
 * always emits `content: var(--tw-content)` and preflight sets `--tw-content: ''`, so those rows get a real
 * `::before` box. Only the dark themes position it (`src/index.css`, `.layer-row-active::before`); in Light it was
 * an in-flow item of the row's five-track grid, took the 22px eye track and pushed every cell one track right, so
 * the thumbnail covered the layer name. The fix keeps the pseudo-element out of the grid in every theme with
 * `before:absolute`. jsdom does not lay out pseudo-elements, so the guard reads the rendered class list.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.stubGlobal('ResizeObserver', class { disconnect() {} observe() {} unobserve() {} });

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';
import { LayersPanel } from './LayersPanel';

const SOURCE = readFileSync(join(import.meta.dirname ?? __dirname, 'LayersPanel.tsx'), 'utf8');

/** Every quoted string literal in the component that carries a `before:` utility. */
function beforeClassStrings(): string[] {
  return [...SOURCE.matchAll(/'([^'\n]*\bbefore:[^'\n]*)'/g)].map(match => match[1]);
}

function pseudoTokens(className: string): string[] {
  return className.split(/\s+/).filter(token => /(^|:)before:/.test(token));
}

describe('layer row pseudo-element stays out of the grid (source)', () => {
  it('every class string with a before: utility also positions it absolutely', () => {
    const strings = beforeClassStrings();
    expect(strings.length, 'the active and selected row washes are still found').toBeGreaterThanOrEqual(2);
    for (const value of strings) expect(value.split(/\s+/), value).toContain('before:absolute');
  });
});

describe('layer row pseudo-element stays out of the grid (rendered, Light theme)', () => {
  beforeEach(() => {
    document.documentElement.setAttribute('data-theme', 'light');
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const layers = ['a', 'b', 'c'].map(id => createRasterLayer({ height: 32, id, name: 'Layer ' + id, width: 32 }));
    const doc = { ...createDocument({ height: 32, name: 'Rows', width: 32 }), activeLayerId: 'a', layers };
    useEditorStore.setState({
      activeEditTarget: { kind: 'layer', layerId: 'a' },
      activeLayerId: 'a',
      document: doc,
      layerThumbnails: {},
      selectedLayerIds: ['a', 'b'],
    });
    render(<CanvasActionsProvider><TooltipProvider><LayersPanel /></TooltipProvider></CanvasActionsProvider>);
  });

  afterEach(() => {
    cleanup();
    document.documentElement.removeAttribute('data-theme');
    useEditorStore.setState({ document: null, activeLayerId: null, selectedLayerIds: [], layerThumbnails: {} });
    vi.restoreAllMocks();
  });

  const row = (name: string) => screen.getByRole('row', { name });
  const cellShape = (element: HTMLElement) =>
    [...element.querySelectorAll(':scope > [role="gridcell"]')].map(cell => cell.tagName + '|' + cell.className);

  it('active and selected rows have the same gridcells, in the same order, as an inactive row', () => {
    const inactive = cellShape(row('Layer c'));
    expect(inactive).toHaveLength(5);
    expect(cellShape(row('Layer a'))).toEqual(inactive);
    expect(cellShape(row('Layer b'))).toEqual(inactive);
  });

  it('the active and selected rows render their wash pseudo-element as absolute, not as a grid item', () => {
    const active = row('Layer a');
    const selected = row('Layer b');
    expect(active.classList.contains('layer-row-active')).toBe(true);
    expect(selected.classList.contains('layer-row-selected')).toBe(true);
    for (const element of [active, selected]) {
      expect(pseudoTokens(element.className).length).toBeGreaterThan(0);
      expect(pseudoTokens(element.className)).toContain('before:absolute');
      expect(pseudoTokens(element.className)).toContain('before:pointer-events-none');
    }
    // The inactive row has no before: utility, so no pseudo-element box at all.
    expect(pseudoTokens(row('Layer c').className)).toEqual([]);
  });
});
