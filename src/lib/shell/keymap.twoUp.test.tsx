// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { useDocumentTabsStore, type DocumentTabsState } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useTwoUpStore } from '@/state/twoUpStore';
import { useGlobalKeymap } from './keymap';

const dialogs = Object.fromEntries([
  'toggleCommandPalette', 'toggleShortcuts', 'openNewDocument', 'openNewLayer', 'openExport', 'quickExport', 'openMergeDown',
  'openUngroupLayer', 'openImageSize', 'openCanvasSize', 'copyEditorHandoffPack',
].map((name) => [name, vi.fn()])) as unknown as Parameters<typeof useGlobalKeymap>[1];
function Harness() {
  useGlobalKeymap(null, dialogs);
  return <input aria-label="Name" />;
}
const press = (target: Element | Window = window) => fireEvent.keyDown(target, { key: 'Y', code: 'KeyY', shiftKey: true });
const open = () => useTwoUpStore.getState().open;

beforeEach(() => {
  useEditorStore.setState({ hubOpen: false, zenMode: false });
  useTwoUpStore.setState({ open: false });
  useDocumentTabsStore.setState({ tabs: [{ id: 'a', kind: 'document' }, { id: 'b', kind: 'document' }] as unknown as DocumentTabsState['tabs'], activeTabId: 'a' });
});
afterEach(() => {
  cleanup();
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
  useEditorStore.setState({ hubOpen: false, zenMode: false });
});

it('turns Two Up on and off with Shift+Y', () => {
  render(<Harness />);
  press();
  expect(open()).toBe(true);
  press();
  expect(open()).toBe(false);
});

it('leaves Shift+Y alone in a text field, the Hub and Zen, where no pane can show', () => {
  const { container } = render(<Harness />);
  press(container.querySelector('input')!);
  useEditorStore.setState({ hubOpen: true });
  press();
  useEditorStore.setState({ hubOpen: false, zenMode: true });
  press();
  expect(open()).toBe(false);
});
