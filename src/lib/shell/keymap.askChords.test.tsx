// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { ASK_AREA_COPY } from '@/ui/automation/agentRun/creative/partner/area/askAreaCopy';
import { AskWorkspaceFrame } from '@/ui/automation/agentRun/creative/partner/AskWorkspaceFrame';
import { Dialog } from '@/ui/primitives/Dialog';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { beginHubKeep, HUB_KEEP_WAIT } from './agentWorkspaceLayout';
import { useGlobalKeymap } from './keymap';

const initialEditor = useEditorStore.getState();
const initialTabs = useDocumentTabsStore.getState();
const { undo, redo, setActiveTool, hubOpen, automationDocumentIsolationActive } = initialEditor;
const { busy, transitioning, automationLease, automationIsolation } = initialTabs;

beforeEach(() => {
  useEditorStore.setState({ document: createBlankDocument(8, 8, 'Photo') });
});

afterEach(() => {
  cleanup();
  window.getSelection()?.removeAllRanges();
  useEditorStore.setState({ document: initialEditor.document, undo, redo, setActiveTool, hubOpen, automationDocumentIsolationActive });
  useDocumentTabsStore.setState({ busy, transitioning, automationLease, automationIsolation });
});

function Keymap({ openAsk, openPreferences }: { openAsk?: () => void; openPreferences?: () => void } = {}) {
  useGlobalKeymap(null, {
    toggleCommandPalette: vi.fn(),
    toggleShortcuts: vi.fn(),
    openAsk,
    openPreferences,
    openNewDocument: vi.fn(),
    openNewLayer: vi.fn(),
    openExport: vi.fn(),
    openMergeDown: vi.fn(),
    copyEditorHandoffPack: vi.fn(),
  });
  return null;
}

function AskFrame({ sheet = false, task = false }: { sheet?: boolean; task?: boolean }) {
  return <AskWorkspaceFrame
    presentation={sheet ? 'sheet-review' : 'column'}
    taskWorkspaceActive={task}
    shareDocumentShortcuts
    titleId="ask-title"
    header={<><h2 id="ask-title">{ASK_COPY.title}</h2><button>{ASK_COPY.showPanels}</button></>}
    body={<>
      <p data-testid="reply">Warmer light on the mailbox.</p>
      <div role="menu"><button role="menuitem">A look</button></div>
      <div data-automation-workspace-host="true"><button>Jobs control</button></div>
      <div data-creative-studio-root="true"><button>Studio control</button></div>
      <button onKeyDown={event => event.preventDefault()}>Claims chord</button>
    </>}
    decision={null}
    composer={<><textarea aria-label="Request" /><button>{ASK_AREA_COPY.pointTool}</button></>}
  />;
}

it('refuses Search Commands, New, Open and Save from the hub while Ask keeps photos behind it, and says why', () => {
  const calls = { toggleCommandPalette: vi.fn(), openNewDocument: vi.fn() }, openFilePicker = vi.fn(), save = vi.fn(), showToast = vi.fn();
  function Host() {
    useGlobalKeymap({ showToast, openFilePicker, saveCurrentDocument: save, canSaveCurrentDocumentInHub: () => true } as unknown as CanvasActions, {
      ...calls, toggleShortcuts: vi.fn(), openNewLayer: vi.fn(), openExport: vi.fn(), openMergeDown: vi.fn(), copyEditorHandoffPack: vi.fn(),
    });
    return <button type="button">Hub tile</button>;
  }
  useEditorStore.setState({ hubOpen: true });
  render(<Host />);
  const tile = screen.getByRole('button', { name: 'Hub tile' });
  const end = beginHubKeep();
  try {
    for (const key of ['k', 'n', 'o', 's']) expect(fireEvent.keyDown(tile, { key, metaKey: true })).toBe(false);
    expect(showToast.mock.calls).toEqual(Array.from({ length: 4 }, () => [HUB_KEEP_WAIT, 'info']));
    for (const call of [calls.toggleCommandPalette, calls.openNewDocument, openFilePicker, save]) expect(call).not.toHaveBeenCalled();
  } finally { end(); }
  fireEvent.keyDown(tile, { key: 'k', metaKey: true });
  expect(calls.toggleCommandPalette).toHaveBeenCalledOnce();
});

describe('document chords from Ask controls', () => {
  it.each([
    [ASK_COPY.showPanels, { metaKey: true }],
    [ASK_AREA_COPY.pointTool, { ctrlKey: true }],
  ] as const)('routes Undo, Redo and Save from %s and leaves single keys to Ask', (name, modifier) => {
    const undo = vi.fn(), redo = vi.fn(), setActiveTool = vi.fn();
    useEditorStore.setState({ hubOpen: false, undo, redo, setActiveTool });
    render(<><Keymap /><AskFrame /></>);
    const button = screen.getByRole('button', { name });
    button.focus();

    expect(fireEvent.keyDown(button, { key: 'z', ...modifier })).toBe(false);
    expect(fireEvent.keyDown(button, { key: 'Z', shiftKey: true, ...modifier })).toBe(false);
    expect(fireEvent.keyDown(button, { key: 's', ...modifier })).toBe(false);
    expect(fireEvent.keyDown(button, { key: 'b' })).toBe(true);
    expect(undo).toHaveBeenCalledOnce();
    expect(redo).toHaveBeenCalledOnce();
    // A shortcut is the person's press: made while a step still loads, it waits its turn.
    expect(undo).toHaveBeenCalledWith('press');
    expect(redo).toHaveBeenCalledWith('press');
    expect(setActiveTool).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(button);
  });

  it('gives an open operation dialog priority over shared Ask commands', () => {
    const undo = vi.fn();
    useEditorStore.setState({ hubOpen: false, undo });
    const editor = (open: boolean) => <>
      <Keymap />
      <AskFrame />
      <Dialog onOpenChange={vi.fn()} open={open} showCloseButton={false} title="Canvas Size">
        <button type="button">Inside the dialog</button>
      </Dialog>
    </>;
    const view = render(editor(false));
    const button = screen.getByRole('button', { name: ASK_COPY.showPanels });

    view.rerender(editor(true));
    expect(fireEvent.keyDown(button, { key: 'z', metaKey: true })).toBe(true);
    expect(undo).not.toHaveBeenCalled();

    view.rerender(editor(false));
    expect(fireEvent.keyDown(button, { key: 'z', metaKey: true })).toBe(false);
    expect(undo).toHaveBeenCalledOnce();
  });

  it('leaves text, local controls, composition, and nested automation to their own handlers', () => {
    const undo = vi.fn();
    useEditorStore.setState({ hubOpen: false, undo });
    render(<><Keymap /><AskFrame /></>);

    for (const target of [
      screen.getByRole('textbox', { name: 'Request' }),
      screen.getByRole('menuitem'),
      screen.getByRole('button', { name: 'Jobs control' }),
      screen.getByRole('button', { name: 'Studio control' }),
      screen.getByRole('button', { name: 'Claims chord' }),
    ]) {
      fireEvent.keyDown(target, { key: 'z', metaKey: true });
    }
    const button = screen.getByRole('button', { name: ASK_COPY.showPanels });
    fireEvent.keyDown(button, { key: 'z', metaKey: true, isComposing: true });
    fireEvent.keyDown(button, { key: 'z', metaKey: true, keyCode: 229 });

    const range = document.createRange();
    range.selectNodeContents(screen.getByTestId('reply'));
    window.getSelection()?.addRange(range);
    expect(fireEvent.keyDown(button, { key: 'c', metaKey: true })).toBe(true);
    expect(undo).not.toHaveBeenCalled();
  });

  it.each([{ sheet: true }, { task: true }])('keeps document chords inside %j', (props) => {
    const undo = vi.fn();
    useEditorStore.setState({ hubOpen: false, undo });
    render(<><Keymap /><AskFrame {...props} /></>);
    const button = screen.getByRole('button', { name: ASK_COPY.showPanels });
    expect(fireEvent.keyDown(button, { key: 'z', metaKey: true })).toBe(true);
    expect(undo).not.toHaveBeenCalled();
  });

  it('keeps document chords fenced through isolation, tab transitions and automation leases', () => {
    const undo = vi.fn();
    useEditorStore.setState({ hubOpen: false, undo, automationDocumentIsolationActive: true });
    render(<><Keymap /><AskFrame /></>);
    const button = screen.getByRole('button', { name: ASK_COPY.showPanels });
    const pressUndo = () => fireEvent.keyDown(button, { key: 'z', metaKey: true });
    expect(pressUndo()).toBe(true);
    useEditorStore.setState({ automationDocumentIsolationActive: false });
    useDocumentTabsStore.setState({ transitioning: true });
    expect(pressUndo()).toBe(true);
    useDocumentTabsStore.setState({ transitioning: false, automationLease: { owner: 'engine' } });
    expect(pressUndo()).toBe(true);
    expect(undo).not.toHaveBeenCalled();

    useDocumentTabsStore.setState({ automationLease: null });
    expect(pressUndo()).toBe(false);
    expect(undo).toHaveBeenCalledOnce();
  });
});

describe('opening Ask from the keyboard', () => {
  it('opens Ask on Cmd+/, Ctrl+/, and bare / from the editor while ignoring editable targets', () => {
    const openAsk = vi.fn();
    useEditorStore.setState({ hubOpen: false });
    render(<>
      <Keymap openAsk={openAsk} />
      <button type="button">Canvas</button>
      <input aria-label="Layer name" />
      <div role="menu"><button role="menuitem" type="button">Menu item</button></div>
    </>);

    const canvas = screen.getByRole('button', { name: 'Canvas' });
    expect(fireEvent.keyDown(canvas, { key: '/', metaKey: true })).toBe(false);
    expect(fireEvent.keyDown(canvas, { key: '/', ctrlKey: true })).toBe(false);
    expect(fireEvent.keyDown(canvas, { key: '/' })).toBe(false);
    expect(openAsk).toHaveBeenCalledTimes(3);

    // Cmd+Shift+/ (macOS Help menu) and Alt chords do not open Ask.
    expect(fireEvent.keyDown(canvas, { key: '/', metaKey: true, shiftKey: true })).toBe(true);
    expect(fireEvent.keyDown(canvas, { key: '/', metaKey: true, altKey: true })).toBe(true);

    // Editable inputs and menu items keep their own `/` and `Cmd+/`.
    const input = screen.getByRole('textbox', { name: 'Layer name' });
    expect(fireEvent.keyDown(input, { key: '/' })).toBe(true);
    expect(fireEvent.keyDown(input, { key: '/', metaKey: true })).toBe(true);
    expect(fireEvent.keyDown(screen.getByRole('menuitem'), { key: '/' })).toBe(true);
    expect(openAsk).toHaveBeenCalledTimes(3);
  });

  it('allows Cmd/Ctrl+/ from the Project Hub while keeping bare / off Hub search and grids', () => {
    const openAsk = vi.fn();
    useEditorStore.setState({ hubOpen: true });
    render(<><Keymap openAsk={openAsk} /><button type="button">Hub tile</button></>);
    const tile = screen.getByRole('button', { name: 'Hub tile' });

    expect(fireEvent.keyDown(tile, { key: '/' })).toBe(true);
    expect(openAsk).not.toHaveBeenCalled();

    expect(fireEvent.keyDown(tile, { key: '/', metaKey: true })).toBe(false);
    expect(fireEvent.keyDown(tile, { key: '/', ctrlKey: true })).toBe(false);
    expect(openAsk).toHaveBeenCalledTimes(2);
  });

  it('opens Preferences on Cmd/Ctrl+, in editor and Hub while ignoring editable targets', () => {
    const openPreferences = vi.fn();
    useEditorStore.setState({ hubOpen: false });
    render(<><Keymap openPreferences={openPreferences} /><button type="button">Canvas</button><input aria-label="Search" /></>);
    const canvas = screen.getByRole('button', { name: 'Canvas' });
    const input = screen.getByRole('textbox', { name: 'Search' });

    expect(fireEvent.keyDown(canvas, { key: ',', metaKey: true })).toBe(false);
    expect(fireEvent.keyDown(canvas, { key: ',', ctrlKey: true })).toBe(false);
    expect(fireEvent.keyDown(canvas, { key: ',', metaKey: true, shiftKey: true })).toBe(true);
    expect(fireEvent.keyDown(input, { key: ',', metaKey: true })).toBe(true);
    expect(openPreferences).toHaveBeenCalledTimes(2);

    useEditorStore.setState({ hubOpen: true });
    expect(fireEvent.keyDown(canvas, { key: ',', metaKey: true })).toBe(false);
    expect(openPreferences).toHaveBeenCalledTimes(3);
  });
});
