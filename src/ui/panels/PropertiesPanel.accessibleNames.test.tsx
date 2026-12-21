// @vitest-environment jsdom
/**
 * ARIA 1.2 prohibits a name on `role=generic`, which is what a roleless div, span, p or pre
 * maps to — Chromium discards the label outright. jsdom does not implement the prohibition and
 * Testing Library's `getByLabelText` matches the attribute either way, so an assertion can pass
 * against markup the browser drops. This suite asserts each host carries a role that PERMITS a
 * name, which is the part a browser honours.
 */
import { readFileSync } from 'node:fs';

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  DEFAULT_INSPECTOR_DISCLOSURE_PREFS,
  persistInspectorDisclosurePrefs,
} from '@/lib/shell/panelDock';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';

import { PropertiesPanel } from './PropertiesPanel';


/** The hosts ARIA forbids from carrying a name unless they are given a role. */
const NAME_PROHIBITED = 'div[aria-label],span[aria-label],p[aria-label],pre[aria-label]';

/**
 * jsdom has no 2D canvas and a text layer is rasterized through one. The stub only has to let
 * `addTextLayer` produce pixels; nothing here asserts on them.
 */
function stubCanvas2D(): () => void {
  const original = HTMLCanvasElement.prototype.getContext;
  const context = {
    clearRect: () => {},
    fillStyle: '#000000',
    fillText: () => {},
    font: '',
    getImageData: (_x: number, _y: number, width: number, height: number) => ({
      data: new Uint8ClampedArray(Math.max(1, width * height * 4)),
    }),
    measureText: (text: string) => ({ width: text.length * 8 }),
    textAlign: 'left',
    textBaseline: 'top',
  };

  HTMLCanvasElement.prototype.getContext =
    (() => context) as unknown as typeof HTMLCanvasElement.prototype.getContext;

  return () => {
    HTMLCanvasElement.prototype.getContext = original;
  };
}

function renderInspector(): void {
  render(
    <CanvasActionsProvider>
      <TooltipProvider>
        <PropertiesPanel />
      </TooltipProvider>
    </CanvasActionsProvider>,
  );
}

function droppedNames(): string[] {
  return [...globalThis.document.querySelectorAll(NAME_PROHIBITED)]
    .filter((node) => !node.hasAttribute('role'))
    .map((node) => node.getAttribute('aria-label') ?? '(no label)');
}

beforeEach(() => {
  persistInspectorDisclosurePrefs(DEFAULT_INSPECTOR_DISCLOSURE_PREFS);
  useEditorStore.getState().setDocument(null);
});

afterEach(() => {
  cleanup();
  useEditorStore.getState().setDocument(null);
});

describe('Inspector accessible names ride hosts that can carry them', () => {
  it('gives the raster provenance card a role, so its name survives', () => {
    useEditorStore.getState().newDocument(120, 60, 'transparent');
    renderInspector();

    fireEvent.click(screen.getByRole('button', { name: /^Source file / }));

    expect(screen.getByRole('group', { name: 'Raster source provenance' })).toBeTruthy();
    expect(droppedNames()).toEqual([]);
  });

  it('gives the layout frame picker and the position handoff preview roles', () => {
    useEditorStore.getState().newDocument(120, 60, 'transparent');
    renderInspector();

    fireEvent.click(screen.getByRole('button', { name: 'Add frame' }));
    const layout = globalThis.document.querySelector('[data-layout-frame-controls]');

    if (!(layout instanceof HTMLElement)) {
      throw new Error('Expected the layout frame section');
    }

    // The picker only renders once a document carries more than one frame.
    fireEvent.click(within(layout).getByRole('button', { name: 'Add' }));
    expect(screen.getByRole('group', { name: 'Layout frames' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /^Position & transform / }));
    fireEvent.click(screen.getByRole('button', { name: /^Developer handoff / }));
    expect(screen.getByRole('group', { name: 'Layer position handoff preview' })).toBeTruthy();
    expect(droppedNames()).toEqual([]);
  });

  it('gives the text handoff preview a role', () => {
    const restore = stubCanvas2D();

    try {
      useEditorStore.getState().newDocument(120, 60, 'transparent');
      useEditorStore.getState().addTextLayer({ content: 'Headline' });
      renderInspector();

      fireEvent.click(screen.getByRole('button', { name: /^Developer handoff / }));

      expect(screen.getByRole('group', { name: 'Text handoff preview' })).toBeTruthy();
      expect(droppedNames()).toEqual([]);
    } finally {
      restore();
    }
  });
});

/**
 * E2-2 (flat sections): the effect section header names the section, not the layer. The old
 * eyebrow + identity pair truncated to "ADJUSTMENTS & …" over "0… · Raster layer" at panel
 * width. The layer it acts on stays in the header's title, the Inspector tab's accessible name
 * and the Layers selection; the header reads "Adjustments" with a Meta count.
 */
describe('Inspector effect section header', () => {
  function header(): HTMLElement {
    const node = globalThis.document.querySelector('[data-inspector-effects-header]');

    if (!(node instanceof HTMLElement)) {
      throw new Error('Expected the effect section header');
    }

    return node;
  }

  it('titles the section in sentence case at 12 / 600 with a Meta count', () => {
    useEditorStore.getState().newDocument(120, 60, 'transparent');
    renderInspector();

    const title = within(header()).getByText('Adjustments');
    expect(title.className).toContain('text-[12px]');
    expect(title.className).toContain('font-semibold');
    expect(title.className).not.toContain('uppercase');
    const meta = within(header()).getByText('None yet');
    expect(meta.className).toContain('text-[11px]');
    expect(meta.className).toContain('text-secondary');
  });

  it('counts effects in the Meta and keeps the layer identity in the title', () => {
    useEditorStore.getState().newDocument(120, 60, 'transparent');
    useEditorStore.getState().addEffectToActiveLayer('brightness-contrast');
    useEditorStore.getState().addEffectToActiveLayer('vibrance');
    renderInspector();

    expect(within(header()).getByText('2 adjustments')).toBeTruthy();
    const layerId = useEditorStore.getState().document?.layers.at(-1)?.id ?? '';

    act(() => {
      useEditorStore.getState().setLayerName(layerId, 'Hero glass');
    });

    expect(header().querySelector('[title]')?.getAttribute('title')).toBe('Hero glass · Raster layer');
  });
});

// UX9 recorded the panel ToggleGroup sites as not-done: they stayed at the
// primitive's `h-7 min-w-7` (28 px) on a coarse pointer, against the 44 px floor
// the dialog sites opted into. Each sits in a free-height row, so the opt-in
// costs no fixed-height budget — and a group added here later has to opt in too.
describe('PropertiesPanel coarse-pointer targets', () => {
  it('opts every one of its toggle groups into the 44px floor', () => {
    const source = readFileSync('src/ui/panels/PropertiesPanel.tsx', 'utf8');
    const groups = source.split('<ToggleGroup').slice(1);

    expect(groups.length).toBe(3);
    for (const group of groups) {
      expect(group.slice(0, group.indexOf('/>'))).toContain('coarse="floor"');
    }
  });
});
