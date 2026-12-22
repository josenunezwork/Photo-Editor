// @vitest-environment jsdom
/**
 * The dock can be 240 px wide, which leaves the Inspector 216 px. "None yet" ran into the eye and the "Curves" chip was cut
 * off there. jsdom has no layout, so these pin the classes that let each row give way.
 */
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { PANEL_DOCK_MIN_WIDTH } from '@/lib/shell/panelDock';
import { DEFAULT_INSPECTOR_DISCLOSURE_PREFS, persistInspectorDisclosurePrefs } from '@/lib/shell/panelDockView';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';

import { lookMoreLabel } from './properties/lookListCopy';
import { PropertiesPanel } from './PropertiesPanel';

const LONG = 'Warm afternoon catalogue look for the spring collection';

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  persistInspectorDisclosurePrefs(DEFAULT_INSPECTOR_DISCLOSURE_PREFS);
  useEditorStore.getState().newDocument(160, 90, 'transparent');
});
afterEach(() => {
  cleanup();
  useEditorStore.setState({ customPresets: [] });
  useEditorStore.getState().setDocument(null);
  vi.unstubAllGlobals();
});

const show = () => render(<CanvasActionsProvider><TooltipProvider><PropertiesPanel /></TooltipProvider></CanvasActionsProvider>);
const classesOf = (element: Element | null | undefined) => (element?.className ?? '').split(/\s+/);
const header = () => document.querySelector('[data-inspector-effects-header]')!;

it('is written for a 240 px dock', () => {
  expect(PANEL_DOCK_MIN_WIDTH).toBe(240);
});

it('gives "None yet" the row to itself and Add, and wraps the quick adds', () => {
  show();
  expect(header().querySelectorAll('button')).toHaveLength(1);
  expect(header().querySelector('button')?.textContent).toBe('Add');
  expect(classesOf(header())).toEqual(expect.arrayContaining(['flex-wrap', 'gap-x-2']));
  const quickAdds = document.querySelector('[data-effect-quick-adds]');
  expect(classesOf(quickAdds)).toContain('flex-wrap');
  expect(quickAdds?.textContent).toContain('Curves');
});

it('keeps the eye and Solo 8 px from the count, and drops them to a second line before they can touch it', () => {
  act(() => useEditorStore.getState().addEffectToActiveLayer('exposure'));
  show();
  expect(header().querySelectorAll('button')).toHaveLength(3);
  expect(classesOf(header())).toEqual(expect.arrayContaining(['flex-wrap', 'gap-x-2']));
  // A zero basis would shrink under the controls instead of wrapping.
  expect(classesOf(header().firstElementChild)).toContain('flex-auto');
  expect(classesOf(header().lastElementChild)).toEqual(expect.arrayContaining(['ml-auto', 'shrink-0']));
});

it('truncates a long look name inside its cell and keeps its More button', () => {
  const effect = useEditorStore.getState();
  act(() => {
    effect.addEffectToActiveLayer('exposure');
    const nodes = useEditorStore.getState().document!.layers[0]!.effects;
    useEditorStore.setState({ customPresets: [{ id: 'custom-long', label: LONG, nodes: nodes.map(({ type, params }) => ({ type, params })) }] as never });
  });
  show();
  const chip = document.querySelector('[data-look-preset-id="custom-long"]')!;
  expect(classesOf(chip)).toEqual(expect.arrayContaining(['min-w-0', 'truncate']));
  expect(classesOf(chip.parentElement)).toContain('min-w-0');
  expect(classesOf(screen.getByRole('button', { name: lookMoreLabel(LONG) }))).toContain('shrink-0');
});

it('names a section summary in full when it is cut', () => {
  show();
  const summary = [...document.querySelectorAll('[data-inspector-section="looks"] > button .truncate')][0]!;
  expect(summary.getAttribute('title')).toBe(summary.textContent);
});
