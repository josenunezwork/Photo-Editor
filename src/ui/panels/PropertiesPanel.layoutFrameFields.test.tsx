// @vitest-environment jsdom
/** Columns, Gutter and Margin once wrote a document command per keystroke, and NaN while the field was empty. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { DEFAULT_INSPECTOR_DISCLOSURE_PREFS, persistInspectorDisclosurePrefs } from '@/lib/shell/panelDockView';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';

import { PropertiesPanel } from './PropertiesPanel';

beforeEach(() => {
  persistInspectorDisclosurePrefs(DEFAULT_INSPECTOR_DISCLOSURE_PREFS);
  useEditorStore.getState().setDocument(null);
  useEditorStore.getState().newDocument(1600, 900, 'transparent');
  render(<CanvasActionsProvider><TooltipProvider><PropertiesPanel /></TooltipProvider></CanvasActionsProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Add frame' }));
  act(() => { useEditorStore.getState().clearHistory(); });
});

afterEach(() => {
  cleanup();
  useEditorStore.getState().setDocument(null);
});

const frame = () => useEditorStore.getState().document!.layoutFrames[0]!;
const steps = () => useEditorStore.getState().history.undoStack.length;

it('commits a typed gutter once, on leaving the field', () => {
  const field = screen.getByRole('spinbutton', { name: 'Gutter' });
  for (const value of ['', '3', '32']) fireEvent.change(field, { target: { value } });
  expect(frame().gutter).toBe(24);
  fireEvent.blur(field);
  expect(frame().gutter).toBe(32);
  expect(steps()).toBe(1);
  act(() => { useEditorStore.getState().undo(); });
  expect(frame().gutter).toBe(24);
});

it('keeps too many columns at the maximum and says why', () => {
  const field = screen.getByRole('spinbutton', { name: 'Columns' });
  fireEvent.change(field, { target: { value: '40' } });
  fireEvent.blur(field);
  expect(frame().columns).toBe(24);
  expect(screen.getByText('Columns set to the 24 maximum.')).toBeTruthy();
});

it('leaves the frame alone when the field is emptied', () => {
  const field = screen.getByRole('spinbutton', { name: 'Margin' });
  fireEvent.change(field, { target: { value: '' } });
  fireEvent.blur(field);
  expect(frame().margin.left).toBe(64);
  expect(steps()).toBe(0);
});
