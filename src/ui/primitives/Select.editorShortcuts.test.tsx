// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { blendModeOptionGroupsForLayerType } from '@/lib/shell/blendModeOptions';
import { isEditableTarget, isLocalShortcutBoundary, useGlobalKeymap, type GlobalKeymapActions } from '@/lib/shell/keymap';
import { useEditorStore } from '@/state/editorStore';
import { Select } from './Select';

const options = blendModeOptionGroupsForLayerType('raster')
  .flatMap((group) => group.options)
  .filter(({ value }) => value === 'normal' || value === 'multiply');
const normalLabel = options.find(({ value }) => value === 'normal')!.label;
const multiplyLabel = options.find(({ value }) => value === 'multiply')!.label;
const dialogs = {
  toggleCommandPalette: vi.fn(),
  toggleShortcuts: vi.fn(),
  openNewDocument: vi.fn(),
  openNewLayer: vi.fn(),
  openExport: vi.fn(),
  openMergeDown: vi.fn(),
  copyEditorHandoffPack: vi.fn(),
};
const saveCurrentDocument = vi.fn(async () => true);
const actions: GlobalKeymapActions = {
  previewEffectSolo: () => false,
  openFilePicker: async () => undefined,
  saveProject: async () => true,
  saveCurrentDocument,
  copyCompositeToClipboard: async () => undefined,
  cutPixelsToClipboard: async () => undefined,
  fitToWindow: () => undefined,
  actualSize: () => undefined,
};

function Harness({ onChange }: { onChange: (value: string) => void }) {
  useGlobalKeymap(actions, dialogs);
  const [value, setValue] = useState('normal');
  return <Select label="Blend mode" onChange={(next) => { onChange(next); setValue(next); }}
    options={options} value={value} />;
}

const originalScrollIntoView = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView');
beforeAll(() => {
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: () => undefined });
});
afterAll(() => {
  if (originalScrollIntoView) Object.defineProperty(Element.prototype, 'scrollIntoView', originalScrollIntoView);
  else Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
});

const { hubOpen, undo, setActiveTool } = useEditorStore.getState();
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  useEditorStore.setState({ hubOpen, undo, setActiveTool });
});

async function openMultiplyByTyping() {
  const user = userEvent.setup();
  const onChange = vi.fn<(value: string) => void>();
  const undo = vi.fn();
  const setActiveTool = vi.fn();
  useEditorStore.setState({ hubOpen: false, undo, setActiveTool });
  render(<Harness onChange={onChange} />);
  const trigger = screen.getByRole('combobox', { name: 'Blend mode' });
  trigger.focus();
  await user.keyboard('{Enter}');
  const normal = await screen.findByRole('option', { name: normalLabel });
  const multiply = screen.getByRole('option', { name: multiplyLabel });
  await waitFor(() => expect(document.activeElement).toBe(normal));
  await user.keyboard('m');
  await waitFor(() => expect(document.activeElement).toBe(multiply));
  expect(onChange).not.toHaveBeenCalled();
  return { user, trigger, undo, setActiveTool, onChange };
}

describe('editor shortcuts with Select focus', () => {
  it('exempts a closed button while preserving boundaries for open controls, text entry, and dialogs', () => {
    render(<>
      <button aria-expanded="false" aria-label="Closed Select" role="combobox" type="button" />
      <button aria-expanded="true" aria-label="Open Select" role="combobox" type="button" />
      <input aria-expanded="false" aria-label="Text combobox" role="combobox" />
      <div role="dialog">
        <button aria-expanded="false" aria-label="Dialog Select" role="combobox" type="button" />
      </div>
    </>);
    const closed = screen.getByRole('combobox', { name: 'Closed Select' });
    const open = screen.getByRole('combobox', { name: 'Open Select' });
    expect(isEditableTarget(closed)).toBe(false);
    expect(isLocalShortcutBoundary(closed)).toBe(false);
    expect(isEditableTarget(open)).toBe(true);
    expect(isLocalShortcutBoundary(open)).toBe(true);
    expect(isEditableTarget(screen.getByRole('combobox', { name: 'Text combobox' }))).toBe(true);
    expect(isEditableTarget(screen.getByRole('combobox', { name: 'Dialog Select' }))).toBe(true);
  });

  it('handles Undo, Brush, Save and Free Transform after focus returns to the trigger', async () => {
    const { user, trigger, undo, setActiveTool, onChange } = await openMultiplyByTyping();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(onChange.mock.calls).toEqual([['multiply']]);

    expect(fireEvent.keyDown(trigger, { key: 'z', metaKey: true })).toBe(false);
    expect(undo).toHaveBeenCalledOnce();
    await user.keyboard('b');
    expect(setActiveTool).toHaveBeenLastCalledWith('brush');
    // Returning false means the listener prevented the browser's Save Page and New Tab actions.
    expect(fireEvent.keyDown(trigger, { key: 's', metaKey: true })).toBe(false);
    expect(saveCurrentDocument).toHaveBeenCalledOnce();
    expect(fireEvent.keyDown(trigger, { key: 't', metaKey: true })).toBe(false);
    expect(setActiveTool).toHaveBeenLastCalledWith('transform');
    expect(onChange.mock.calls).toEqual([['multiply']]);
  });

  it('leaves the closed value alone on a tool key and still opens with Space', async () => {
    const { user, trigger, setActiveTool, onChange } = await openMultiplyByTyping();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(document.activeElement).toBe(trigger));

    await user.keyboard('m');
    expect(onChange).not.toHaveBeenCalled();
    expect(setActiveTool).toHaveBeenCalledExactlyOnceWith('marquee');
    expect(trigger.textContent).toContain(normalLabel);

    await user.keyboard(' ');
    expect(await screen.findByRole('listbox')).toBeTruthy();
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
  });

  it('lets the open list use typeahead without forwarding editor shortcuts', async () => {
    const { undo, setActiveTool, onChange } = await openMultiplyByTyping();
    expect(setActiveTool).not.toHaveBeenCalled();
    fireEvent.keyDown(document.activeElement!, { key: 'z', metaKey: true });
    fireEvent.keyDown(document.activeElement!, { key: 'b' });
    expect(undo).not.toHaveBeenCalled();
    expect(setActiveTool).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
  });
});
