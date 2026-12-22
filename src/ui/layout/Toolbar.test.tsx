// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface TestDropdownItem {
  checked?: boolean;
  disabled?: boolean;
  disabledReason?: string;
  label: string;
  onSelect?: () => unknown;
  shortcut?: string;
}

function TestDropdown({
  items,
  trigger,
  triggerDisabled = false,
  triggerDisabledLabel,
  triggerTooltip,
}: {
  items: TestDropdownItem[];
  trigger: ReactNode;
  triggerDisabled?: boolean;
  triggerDisabledLabel?: string;
  triggerTooltip?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const triggerNode = triggerDisabled ? (
    <span aria-disabled="true" aria-label={triggerDisabledLabel} role="button">{trigger}</span>
  ) : (
    <span onClick={() => setOpen((current) => !current)}>{trigger}</span>
  );

  return (
    <div>
      {triggerNode}
      {triggerTooltip ? <span role="tooltip">{triggerTooltip}</span> : null}
      {open ? items.map((item) => (
        <button
          aria-checked={item.checked}
          aria-label={item.disabledReason ? `${item.label}. ${item.disabledReason}` : item.label}
          data-shortcut={item.shortcut}
          disabled={item.disabled}
          key={item.label}
          onClick={() => item.onSelect?.()}
          role="menuitemradio"
          type="button"
        >
          {item.label}
        </button>
      )) : null}
    </div>
  );
}

vi.mock('@/ui/primitives', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/primitives')>()),
  Dropdown: TestDropdown,
  Tooltip: ({ children, content }: { children: ReactNode; content: ReactNode }) => (
    <span>
      {children}
      <span role="tooltip">{content}</span>
    </span>
  ),
}));

import { SHORTCUTS, TOOL_LABELS } from '@/lib/shell/keymap';
import { DIRECT_SELECT_LAYER_REQUIRED_HINT, toolHintText } from '@/lib/shell/toolHintText';
import {
  DEFAULT_BACKGROUND_COLOR,
  DEFAULT_FOREGROUND_COLOR,
  useEditorStore,
} from '@/state/editorStore';
import { ESSENTIAL_TOOL_IDS, MORE_TOOL_IDS, TOOL_IDS } from '@/model/toolRegistry';
import { createBlankDocument } from '@/model/Document';
import {
  toolbarResetColorsAriaLabel,
  toolbarSwapColorsAriaLabel
} from '@/lib/shell/toolbarColorLabels';
import { TOOLBAR_COPY } from './toolbarCopy';
import { Toolbar } from './Toolbar';

Object.defineProperty(HTMLElement.prototype, 'scrollTo', {
  configurable: true,
  value: vi.fn(),
});

beforeEach(() => {
  useEditorStore.setState({
    activeTool: 'move',
    backgroundColor: DEFAULT_BACKGROUND_COLOR,
    document: null,
    experienceMode: 'pro',
    foregroundColor: DEFAULT_FOREGROUND_COLOR,
  });
});

afterEach(() => {
  cleanup();
  useEditorStore.setState({
    activeTool: 'move',
    backgroundColor: DEFAULT_BACKGROUND_COLOR,
    document: null,
    experienceMode: 'pro',
    foregroundColor: DEFAULT_FOREGROUND_COLOR,
  });
  vi.clearAllMocks();
});

/** The smallest shape sidecar a raster-family layer can carry. */
const SQUARE = {
  shapes: [{
    id: 'shape-1',
    path: {
      subpaths: [{
        closed: true,
        anchors: [{ x: 0, y: 0 }, { x: 8, y: 0 }, { x: 8, y: 8 }, { x: 0, y: 8 }],
      }],
    },
    fill: { color: '#ff0000', alpha: 1, enabled: true },
    stroke: { color: '#00ff00', alpha: 1, width: 2, enabled: false },
  }],
};

function setScrollMetrics(
  element: HTMLElement,
  metrics: { clientHeight: number; scrollHeight: number; scrollTop: number },
) {
  for (const [key, value] of Object.entries(metrics)) {
    Object.defineProperty(element, key, { configurable: true, value, writable: true });
  }
}

const swatchButton = (target: string) => screen.getByRole('button', { name: new RegExp(`^${target}`) });

/** Drives the in-app picker: open the swatch, type a hex, Enter, close. */
function typeSwatchHex(target: string, value: string) {
  const swatch = swatchButton(target);
  fireEvent.click(swatch);
  const hex = screen.getByRole<HTMLInputElement>('textbox', { name: 'Hex' });
  fireEvent.change(hex, { target: { value } });
  fireEvent.keyDown(hex, { key: 'Enter' });
  fireEvent.click(swatch);
}

describe('Toolbar', () => {
  it('renders the full canonical tool list and makes every tool inert without a document', async () => {
    const user = userEvent.setup();
    render(<Toolbar />);

    const toolbar = screen.getByRole('toolbar', { name: 'Editor tools' });
    const toolButtons = within(toolbar).getAllByRole('button').filter((button) => (
      button.getAttribute('aria-label')?.includes(' tool, shortcut ') ?? false
    ));
    expect(toolButtons).toHaveLength(TOOL_IDS.length);
    expect(toolbar.closest('aside')?.getAttribute('data-document-state')).toBe('empty');

    const brush = screen.getByRole('button', {
      name: 'Brush tool, shortcut B. ' + TOOLBAR_COPY.noDocument,
    });
    expect(brush.getAttribute('aria-disabled')).toBe('true');
    expect(brush.getAttribute('aria-keyshortcuts')).toBe('B');
    await user.click(brush);
    expect(useEditorStore.getState().activeTool).toBe('move');
  });

  it('spells the no-document reason once, in the status line\'s own words', () => {
    render(<Toolbar />);

    // One sentence for the status hint, every tool's name and the More menu.
    expect(TOOLBAR_COPY.noDocument).toBe(toolHintText('brush', { activeLayer: null, editingMask: false, hasDocument: false, hasSelection: false }));
    const brush = screen.getByRole('button', { name: /^Brush tool, shortcut B\./ });
    expect(brush.getAttribute('aria-label')?.endsWith('. ' + TOOLBAR_COPY.noDocument)).toBe(true);
  });

  it('explains the disabled More tools trigger in its visible tooltip, not only to screen readers', () => {
    useEditorStore.setState({ experienceMode: 'essentials' });
    render(<Toolbar />);

    const moreTooltip = screen.getAllByRole('tooltip').find((tooltip) => (
      tooltip.textContent?.startsWith('More tools') ?? false
    ));
    expect(moreTooltip?.textContent).toContain(TOOLBAR_COPY.noDocument);
    expect(moreTooltip?.textContent).not.toContain(TOOLBAR_COPY.moreToolsSummary(MORE_TOOL_IDS.length));

    const disabledTrigger = screen.getAllByRole('button').find((button) => (
      button.getAttribute('aria-disabled') === 'true' && (button.getAttribute('aria-label')?.startsWith('More tools') ?? false)
    ));
    expect(disabledTrigger?.getAttribute('aria-label')).toBe('More tools. ' + TOOLBAR_COPY.noDocument);
  });

  it('fits the photo on a Hand double-click and shows 100 % on a Zoom double-click', () => {
    const canvasSize = { width: 800, height: 600, dpr: 1 };
    useEditorStore.setState({ canvasSize, viewport: { zoom: 3, panX: -40, panY: -30 }, viewportFollowsCanvas: false });
    const { unmount } = render(<Toolbar />);
    fireEvent.doubleClick(screen.getByRole('button', { name: /^Hand tool, shortcut H\./ }));
    fireEvent.doubleClick(screen.getByRole('button', { name: /^Zoom tool, shortcut Z\./ }));
    expect(useEditorStore.getState().viewport).toEqual({ zoom: 3, panX: -40, panY: -30 });
    unmount();

    useEditorStore.setState({ document: createBlankDocument(400, 300, 'Toolbar view') });
    render(<Toolbar />);
    fireEvent.doubleClick(screen.getByRole('button', { name: 'Hand tool, shortcut H' }));
    expect(useEditorStore.getState().viewportFollowsCanvas).toBe(true);
    expect(useEditorStore.getState().viewport.zoom).not.toBe(3);
    useEditorStore.setState({ viewport: { zoom: 3, panX: -40, panY: -30 }, viewportFollowsCanvas: false });
    fireEvent.doubleClick(screen.getByRole('button', { name: 'Zoom tool, shortcut Z' }));
    expect(useEditorStore.getState().viewport).toEqual({ zoom: 1, panX: 200, panY: 150 });
    expect(useEditorStore.getState().activeTool).toBe('move');
  });

  it('activates tools by click and by the vertical roving keyboard pattern', async () => {
    useEditorStore.setState({ document: createBlankDocument(64, 48, 'Toolbar tools') });
    const user = userEvent.setup();
    render(<Toolbar />);

    const brush = screen.getByRole('button', { name: 'Brush tool, shortcut B' });
    // The rail is a set of toggles, and it says so before one is pressed: an
    // unselected tool reads `aria-pressed="false"` rather than carrying no
    // attribute at all, so activating a tool announces a state change instead
    // of changing what kind of control it is.
    expect(screen.getByRole('button', { name: 'Pencil tool, shortcut N' }).getAttribute('aria-pressed')).toBe('false');
    await user.click(brush);
    expect(useEditorStore.getState().activeTool).toBe('brush');
    expect(brush.getAttribute('aria-pressed')).toBe('true');

    fireEvent.keyDown(brush, { key: 'ArrowDown' });
    const pencil = screen.getByRole('button', { name: 'Pencil tool, shortcut N' });
    expect(useEditorStore.getState().activeTool).toBe('brush');
    expect(globalThis.document.activeElement).toBe(pencil);
    expect(pencil.getAttribute('aria-pressed')).toBe('false');
    await user.click(pencil);
    expect(useEditorStore.getState().activeTool).toBe('pencil');
    expect(pencil.getAttribute('aria-pressed')).toBe('true');

    fireEvent.keyDown(pencil, { key: 'Home' });
    const move = screen.getByRole('button', { name: 'Move tool, shortcut V' });
    expect(useEditorStore.getState().activeTool).toBe('pencil');
    expect(globalThis.document.activeElement).toBe(move);
    await user.click(move);
    expect(useEditorStore.getState().activeTool).toBe('move');

    const brushTooltip = screen.getAllByRole('tooltip').find((tooltip) => (
      tooltip.textContent?.includes('Brush') && tooltip.textContent.includes('Drag to paint pixels')
    ));
    expect(brushTooltip?.textContent).toContain('B');
  });

  it('draws the active fill once, on a mark the rail moves, not on each button', () => {
    useEditorStore.setState({ document: createBlankDocument(64, 48, 'Toolbar mark'), activeTool: 'brush' });
    const view = render(<Toolbar />);
    const mark = view.container.querySelector<HTMLElement>('[data-tool-rail-mark]');
    expect(mark?.className).toContain('bg-accent-surface-strong');
    expect(mark?.className).toContain('duration-[var(--motion-glide)]');
    expect(mark?.getAttribute('aria-hidden')).toBe('true');
    const brush = screen.getByRole('button', { name: 'Brush tool, shortcut B' });
    expect(brush.getAttribute('aria-pressed')).toBe('true');
    expect(brush.getAttribute('data-glide-target')).toBe('brush');
    expect(brush.className.split(' ')).not.toContain('bg-accent-surface-strong');
    expect(brush.className).toContain('text-primary');
    // The mark lives in the scrolling rail, so it scrolls with the buttons.
    expect(mark?.parentElement).toBe(brush.closest('[role="toolbar"]'));
  });

  it('reveals an externally selected tool without moving canvas focus or resetting a visible rail position', () => {
    useEditorStore.setState({ document: createBlankDocument(64, 48, 'Toolbar external target') });
    render(
      <>
        <button id="canvas-workspace" type="button">Canvas</button>
        <Toolbar />
      </>,
    );

    const canvas = screen.getByRole('button', { name: 'Canvas' });
    const toolbar = screen.getByRole('toolbar', { name: 'Editor tools' });
    const textTool = screen.getByRole('button', { name: 'Text tool, shortcut T' });
    const scrollTo = vi.fn();
    Object.defineProperty(toolbar, 'getBoundingClientRect', {
      configurable: true,
      value: () => ({ top: 0, bottom: 490, left: 0, right: 52, width: 52, height: 490 }),
    });
    Object.defineProperty(toolbar, 'scrollTo', { configurable: true, value: scrollTo });
    setScrollMetrics(toolbar, { clientHeight: 490, scrollHeight: 1076, scrollTop: 0 });
    Object.defineProperty(textTool, 'getBoundingClientRect', {
      configurable: true,
      value: () => ({ top: 980, bottom: 1016, left: 8, right: 44, width: 36, height: 36 }),
    });

    canvas.focus();
    act(() => useEditorStore.getState().setActiveTool('text'));

    expect(textTool.getAttribute('aria-pressed')).toBe('true');
    expect(scrollTo).toHaveBeenCalledTimes(1);
    expect(scrollTo.mock.calls[0]?.[0]).toMatchObject({ top: 526 });
    expect(globalThis.document.activeElement).toBe(canvas);

    scrollTo.mockClear();
    Object.defineProperty(textTool, 'getBoundingClientRect', {
      configurable: true,
      value: () => ({ top: 200, bottom: 236, left: 8, right: 44, width: 36, height: 36 }),
    });
    act(() => useEditorStore.getState().setActiveTool('brush'));
    act(() => useEditorStore.getState().setActiveTool('text'));
    expect(scrollTo).not.toHaveBeenCalled();
    expect(globalThis.document.activeElement).toBe(canvas);
  });

  it('exposes the tool rail as a skip target', () => {
    // "Skip to tools" is an ordinary in-page anchor: the browser only moves
    // focus when the destination is programmatically focusable, so the id and
    // the tabindex are one contract and both belong to the outer landmark, not
    // to the inner role="toolbar" that shares its name.
    useEditorStore.setState({ document: createBlankDocument(64, 48, 'Toolbar skip target') });
    render(<Toolbar />);

    const rail = screen.getByRole('complementary', { name: 'Editor tools' });
    expect(rail.id).toBe('editor-tool-rail');
    expect(rail.getAttribute('tabindex')).toBe('-1');
  });

  it('keeps specialist tools in Essentials More and reports the selected specialist', async () => {
    useEditorStore.setState({
      document: createBlankDocument(64, 48, 'Essentials tools'),
      experienceMode: 'essentials',
    });
    const user = userEvent.setup();
    render(<Toolbar />);

    const toolbar = screen.getByRole('toolbar', { name: 'Editor tools' });
    const directToolButtons = within(toolbar).getAllByRole('button').filter((button) => (
      button.getAttribute('aria-label')?.includes(' tool, shortcut ') ?? false
    ));
    expect(directToolButtons).toHaveLength(ESSENTIAL_TOOL_IDS.length);
    expect(screen.queryByRole('button', { name: 'Magic Wand tool, shortcut W' })).toBeNull();
    expect(screen.queryByRole('menuitemradio', { name: 'Magic Wand' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'More tools' }));
    await user.click(screen.getByRole('menuitemradio', { name: 'Magic Wand' }));

    expect(useEditorStore.getState().activeTool).toBe('wand');
    const more = screen.getByRole('button', { name: 'More tools, Magic Wand selected' });
    expect(more.getAttribute('aria-pressed')).toBe('true');
    // The rail says which tool is in hand: its own icon, with a small "⋯" corner mark.
    expect(more.querySelectorAll('svg')).toHaveLength(2);
  });

  it('pins the Essentials More-tools trigger to the bottom of the scrolling rail', () => {
    // At 1280x720 Essentials is 525px of rail in a 472px column, and the one
    // thing below the fold was the separator and the route to the other
    // fourteen tools. jsdom has no layout, so the guard is on the class that
    // does the pinning -- and on the two things a sticky wrapper could break:
    // the Dropdown staying the scroller's last child, and the roving ring still
    // reaching it from the last direct tool.
    useEditorStore.setState({
      document: createBlankDocument(64, 48, 'Essentials rail pin'),
      experienceMode: 'essentials',
    });
    render(<Toolbar />);

    const toolbar = screen.getByRole('toolbar', { name: 'Editor tools' });
    const trigger = screen.getByRole('button', { name: 'More tools' });
    const pinned = trigger.closest('div.sticky');

    expect(pinned).not.toBeNull();
    expect(pinned?.className).toContain('sticky');
    expect(pinned?.className).toContain('bottom-0');
    expect(pinned?.querySelector('span[aria-hidden="true"].bg-border')).not.toBeNull();
    expect(toolbar.lastElementChild).toBe(pinned);

    const directTools = within(toolbar).getAllByRole('button').filter((button) => (
      button.getAttribute('aria-label')?.includes(' tool, shortcut ') ?? false
    ));

    // The roving anchor is the selected stop, so select the last direct tool
    // first; one ArrowDown from there must still land on the pinned trigger.
    fireEvent.click(directTools[directTools.length - 1]);
    fireEvent.keyDown(directTools[directTools.length - 1], { key: 'ArrowDown' });
    expect(globalThis.document.activeElement).toBe(trigger);
  });

  it('fits Essentials in the 720 px column with 32 px buttons, and groups the rail with four hairlines when the window is taller', () => {
    // jsdom has no media queries, so the guard is on the classes that carry them:
    // 12 x 32 + 11 x 2 + 51 = 457 px at 760 px tall or less, hairlines only above it.
    useEditorStore.setState({
      document: createBlankDocument(64, 48, 'Essentials rail fit'),
      experienceMode: 'essentials',
    });
    const { unmount } = render(<Toolbar />);

    const toolbar = screen.getByRole('toolbar', { name: 'Editor tools' });
    const directTools = within(toolbar).getAllByRole('button').filter((button) => (
      button.getAttribute('aria-label')?.includes(' tool, shortcut ') ?? false
    ));
    expect(directTools).toHaveLength(ESSENTIAL_TOOL_IDS.length);
    for (const button of directTools) expect(button.className).toContain('[@media(max-height:760px)]:h-8');

    const dividers = Array.from(toolbar.children).filter((child) => (
      child.tagName === 'SPAN' && child.getAttribute('aria-hidden') === 'true' && child.className.includes('bg-border')
    ));
    expect(dividers).toHaveLength(4);
    for (const divider of dividers) expect(divider.className).toContain('[@media(min-height:761px)]:block');
    const labelOf = (wrapper: Element) => wrapper.querySelector('button')?.getAttribute('aria-label') ?? '';
    const after = dividers.map((divider) => labelOf(divider.previousElementSibling!));
    expect(after.map((label) => label.split(' tool,')[0])).toEqual(['Free Transform', 'Crop', 'Gradient', 'Color Picker']);
    unmount();

    useEditorStore.setState({ experienceMode: 'pro' });
    render(<Toolbar />);
    const proToolbar = screen.getByRole('toolbar', { name: 'Editor tools' });
    expect(proToolbar.querySelector('span.bg-border')).toBeNull();
    // 14 rows x 32 + 13 x 2 = 474 px of the 516 px two Pro columns have at 1280x720.
    const proTools = within(proToolbar).getAllByRole('button').filter((button) => button.getAttribute('aria-label')?.includes(' tool, shortcut ') ?? false);
    expect(proTools).toHaveLength(TOOL_IDS.length);
    for (const button of proTools) expect(button.className).toContain('[@media(max-height:760px)]:h-8');
  });

  it('cues its own vertical overflow, and shows nothing when the column fits', () => {
    useEditorStore.setState({ document: createBlankDocument(64, 48, 'Toolbar overflow') });
    render(<Toolbar />);

    const toolbar = screen.getByRole('toolbar', { name: 'Editor tools' });

    // jsdom has no layout, so the rail's own metrics stand in for the measured
    // Pro column: 27 tools at h-9 with gap-1 is 1,076px of content in the
    // roughly 490px the window leaves at 1280x720.
    expect(screen.queryByRole('button', { name: TOOLBAR_COPY.previous })).toBeNull();
    expect(screen.queryByRole('button', { name: TOOLBAR_COPY.next })).toBeNull();

    setScrollMetrics(toolbar, { clientHeight: 490, scrollHeight: 1076, scrollTop: 0 });
    fireEvent.scroll(toolbar);

    const previous = screen.getByRole('button', { name: TOOLBAR_COPY.previous });
    const next = screen.getByRole('button', { name: TOOLBAR_COPY.next });
    // Like every other rail control, the chevrons explain themselves with Tooltip, not the native title.
    expect(previous.getAttribute('title')).toBeNull();
    expect(next.getAttribute('title')).toBeNull();
    expect(screen.getAllByRole('tooltip').map((tooltip) => tooltip.textContent)).toEqual(
      expect.arrayContaining([TOOLBAR_COPY.previous, TOOLBAR_COPY.next]),
    );
    expect(previous.getAttribute('aria-disabled')).toBe('true');
    expect(next.getAttribute('aria-disabled')).toBeNull();
    expect(toolbar.getAttribute('aria-describedby')).not.toBeNull();
    expect(toolbar.getAttribute('aria-describedby')?.split(' ')).toContain(screen.getByText(TOOLBAR_COPY.overflowHint).id);

    const scrollBy = vi.fn();
    (toolbar as HTMLElement & { scrollBy: typeof scrollBy }).scrollBy = scrollBy;
    fireEvent.click(next);
    expect(scrollBy).toHaveBeenCalledTimes(1);
    expect(scrollBy.mock.calls[0]?.[0]).toMatchObject({ top: Math.floor(490 * 0.75) });

    // At the bottom the roles swap, so neither end offers a move that does nothing.
    setScrollMetrics(toolbar, { clientHeight: 490, scrollHeight: 1076, scrollTop: 586 });
    fireEvent.scroll(toolbar);
    expect(screen.getByRole('button', { name: TOOLBAR_COPY.previous }).getAttribute('aria-disabled')).toBeNull();
    expect(screen.getByRole('button', { name: TOOLBAR_COPY.next }).getAttribute('aria-disabled')).toBe('true');

    // A window tall enough for the whole column withdraws the affordance again.
    setScrollMetrics(toolbar, { clientHeight: 1076, scrollHeight: 1076, scrollTop: 0 });
    fireEvent.scroll(toolbar);
    expect(screen.queryByRole('button', { name: TOOLBAR_COPY.previous })).toBeNull();
    expect(screen.queryByRole('button', { name: TOOLBAR_COPY.next })).toBeNull();
    expect(toolbar.getAttribute('aria-describedby')).toBe('editor-tool-keyboard-hint');
  });


  it('tightens Essentials gaps while preserving tool targets, order and Pro spacing', () => {
    useEditorStore.setState({ document: createBlankDocument(64, 48, 'Compact rail'), experienceMode: 'essentials' });
    render(<Toolbar />);
    const toolbar = screen.getByRole('toolbar', { name: 'Editor tools' });
    expect(toolbar.classList.contains('gap-0.5')).toBe(true);
    expect(toolbar.classList.contains('gap-1')).toBe(false);
    const buttons = within(toolbar).getAllByRole('button');
    expect(buttons).toHaveLength(ESSENTIAL_TOOL_IDS.length + 1);
    for (const button of buttons) {
      expect(button.classList.contains('h-9')).toBe(true);
      expect(button.classList.contains('w-9')).toBe(true);
    }
    expect(buttons.slice(0, -1).map(button => button.getAttribute('aria-label'))).toEqual(
      ESSENTIAL_TOOL_IDS.map(id => expect.stringContaining(TOOL_LABELS[id])),
    );
    act(() => useEditorStore.setState({ experienceMode: 'pro' }));
    expect(toolbar.classList.contains('gap-0.5')).toBe(false);
    expect(toolbar.classList.contains('gap-1')).toBe(true);
    expect(within(toolbar).getAllByRole('button')).toHaveLength(TOOL_IDS.length);
  });

  it('turns Pro into two column-major columns when one does not fit, and publishes the wider rail', () => {
    // jsdom has no layout: stand in a 36px tool button and a rail whose height
    // leaves the tools 600px (at 1280x720 they have 516px), so one 1,076px
    // column does not fit and two 14-row columns do.
    let railHeight = 600;
    const offsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight');
    const clientHeight = Object.getOwnPropertyDescriptor(Element.prototype, 'clientHeight');
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
      configurable: true,
      get(this: HTMLElement) { return this.tagName === 'BUTTON' ? 36 : 0; },
    });
    Object.defineProperty(Element.prototype, 'clientHeight', {
      configurable: true,
      get(this: Element) { return this.id === 'editor-tool-rail' ? railHeight : 0; },
    });
    const root = globalThis.document.documentElement;

    try {
      useEditorStore.setState({ document: createBlankDocument(64, 48, 'Two-column rail'), experienceMode: 'pro' });
      const { unmount } = render(<Toolbar />);
      const rail = globalThis.document.getElementById('editor-tool-rail');
      const toolbar = screen.getByRole('toolbar', { name: 'Editor tools' });

      expect(rail?.getAttribute('data-tool-columns')).toBe('2');
      expect(toolbar.className).toContain('grid-flow-col');
      expect(toolbar.style.gridTemplateRows).toBe('repeat(' + Math.ceil(TOOL_IDS.length / 2).toString() + ', max-content)');
      expect(root.style.getPropertyValue('--toolbar-w')).toBe('88px');

      // Column-major: DOM order, roving order and reading order stay the
      // registry's top-to-bottom order, so Arrow Down from the foot of the
      // first column reaches the head of the second.
      const directTools = within(toolbar).getAllByRole('button').filter((button) => (
        button.getAttribute('aria-label')?.includes(' tool, shortcut ') ?? false
      ));
      expect(directTools).toHaveLength(TOOL_IDS.length);
      const lastOfFirstColumn = directTools[Math.ceil(TOOL_IDS.length / 2) - 1];
      fireEvent.click(lastOfFirstColumn);
      fireEvent.keyDown(lastOfFirstColumn, { key: 'ArrowDown' });
      expect(globalThis.document.activeElement).toBe(directTools[Math.ceil(TOOL_IDS.length / 2)]);

      // The chevrons are judged against the room the column has without them:
      // 492px of two columns fits the 600px room even while chevrons shrink the
      // viewport to 544px, so they must go rather than keep themselves alive.
      setScrollMetrics(toolbar, { clientHeight: 544, scrollHeight: 492, scrollTop: 0 });
      fireEvent.scroll(toolbar);
      expect(screen.queryByRole('button', { name: TOOLBAR_COPY.next })).toBeNull();
      setScrollMetrics(toolbar, { clientHeight: 544, scrollHeight: 640, scrollTop: 0 });
      fireEvent.scroll(toolbar);
      expect(screen.getByRole('button', { name: TOOLBAR_COPY.next })).toBeTruthy();
      setScrollMetrics(toolbar, { clientHeight: 544, scrollHeight: 580, scrollTop: 0 });
      fireEvent.scroll(toolbar);
      expect(screen.queryByRole('button', { name: TOOLBAR_COPY.next })).toBeNull();

      // Essentials keeps its single column and the root's 52px token.
      act(() => useEditorStore.setState({ experienceMode: 'essentials' }));
      expect(rail?.getAttribute('data-tool-columns')).toBe('1');
      expect(screen.getByRole('toolbar', { name: 'Editor tools' }).className).not.toContain('grid-flow-col');
      expect(root.style.getPropertyValue('--toolbar-w')).toBe('');

      // A rail tall enough for one column keeps one in Pro too.
      railHeight = 1100;
      act(() => useEditorStore.setState({ experienceMode: 'pro' }));
      expect(rail?.getAttribute('data-tool-columns')).toBe('1');
      expect(root.style.getPropertyValue('--toolbar-w')).toBe('');

      railHeight = 600;
      act(() => useEditorStore.setState({ experienceMode: 'essentials' }));
      act(() => useEditorStore.setState({ experienceMode: 'pro' }));
      expect(root.style.getPropertyValue('--toolbar-w')).toBe('88px');
      unmount();
      expect(root.style.getPropertyValue('--toolbar-w')).toBe('');
    } finally {
      if (offsetHeight) Object.defineProperty(HTMLElement.prototype, 'offsetHeight', offsetHeight);
      if (clientHeight) Object.defineProperty(Element.prototype, 'clientHeight', clientHeight);
      root.style.removeProperty('--toolbar-w');
    }
  });

  it('keeps the overflow chevrons out of the roving tool ring', () => {
    useEditorStore.setState({ document: createBlankDocument(64, 48, 'Toolbar overflow ring') });
    render(<Toolbar />);

    const toolbar = screen.getByRole('toolbar', { name: 'Editor tools' });
    setScrollMetrics(toolbar, { clientHeight: 490, scrollHeight: 1076, scrollTop: 0 });
    fireEvent.scroll(toolbar);

    // The chevrons are ordinary Tab stops outside role="toolbar", so the APG
    // roving model and `toolbarNav` are untouched by the affordance.
    const next = screen.getByRole('button', { name: TOOLBAR_COPY.next });
    expect(toolbar.contains(next)).toBe(false);
    expect(next.getAttribute('tabindex')).toBeNull();
    expect(within(toolbar).getAllByRole('button').filter((button) => (
      button.getAttribute('aria-label')?.includes(' tool, shortcut ') ?? false
    ))).toHaveLength(TOOL_IDS.length);
  });

  it('counts the tools the More menu hides instead of naming five of them', () => {
    useEditorStore.setState({
      document: createBlankDocument(64, 48, 'More tools inventory'),
      experienceMode: 'essentials',
    });
    render(<Toolbar />);

    const summary = screen.getAllByRole('tooltip').find((tooltip) => (
      tooltip.textContent?.startsWith('More tools') ?? false
    ));

    // The count comes from the registry group the menu is built from, so a new
    // specialist tool is announced without anyone editing the sentence.
    expect(summary?.textContent).toContain(TOOLBAR_COPY.moreToolsSummary(MORE_TOOL_IDS.length));
    expect(summary?.textContent).not.toContain('tools' + TOOLBAR_COPY.moreToolsSummary(5));
  });

  it('gives every tool in the rail its own glyph, and never reuses a control glyph', () => {
    useEditorStore.setState({ document: createBlankDocument(64, 48, 'Toolbar glyphs') });
    render(<Toolbar />);

    const aside = screen.getByRole('toolbar', { name: 'Editor tools' }).closest('aside');
    expect(aside).not.toBeNull();

    // lucide stamps `lucide-<kebab-name>` on every icon it renders, so glyph
    // identity is readable from the DOM without exporting the icon map or
    // widening the tool-registry contract.
    const glyphName = (svg: Element) => (
      Array.from(svg.classList).find((token) => token.startsWith('lucide-')) ?? ''
    );

    const toolbar = screen.getByRole('toolbar', { name: 'Editor tools' });
    const toolGlyphs = Array.from(toolbar.querySelectorAll('button svg[class*="lucide-"]')).map(glyphName);
    expect(toolGlyphs).toHaveLength(TOOL_IDS.length);
    expect(new Set(toolGlyphs).size).toBe(TOOL_IDS.length);

    // The swap and reset controls sit in the same aside, so a tool that takes
    // their glyph is just as ambiguous as two tools sharing one.
    const asideGlyphs = Array.from((aside as HTMLElement).querySelectorAll('svg[class*="lucide-"]')).map(glyphName);
    expect(asideGlyphs.length).toBeGreaterThan(TOOL_IDS.length);
    expect(new Set(asideGlyphs).size).toBe(asideGlyphs.length);
  });

  it('edits, swaps, and resets foreground and background colors even in the empty workspace', async () => {
    const user = userEvent.setup();
    render(<Toolbar />);

    typeSwatchHex('Foreground color', '#123456');
    typeSwatchHex('Background color', '#abcdef');
    expect(useEditorStore.getState().foregroundColor).toBe('#123456');
    expect(useEditorStore.getState().backgroundColor).toBe('#abcdef');

    await user.click(screen.getByRole('button', { name: toolbarSwapColorsAriaLabel(SHORTCUTS.swapColors) }));
    expect(useEditorStore.getState().foregroundColor).toBe('#abcdef');
    expect(useEditorStore.getState().backgroundColor).toBe('#123456');

    await user.click(screen.getByRole('button', { name: toolbarResetColorsAriaLabel(SHORTCUTS.defaultColors) }));
    expect(useEditorStore.getState().foregroundColor).toBe(DEFAULT_FOREGROUND_COLOR);
    expect(useEditorStore.getState().backgroundColor).toBe(DEFAULT_BACKGROUND_COLOR);
  });

  it('previews picker ticks without flooding Recent, then publishes the final colour once on close', () => {
    render(<Toolbar />);
    const swatch = swatchButton('Foreground color');
    const before = useEditorStore.getState().recentColors.length;
    fireEvent.click(swatch);
    const hex = screen.getByRole<HTMLInputElement>('textbox', { name: 'Hex' });
    for (const value of ['#111111', '#222222', '#333333']) {
      fireEvent.change(hex, { target: { value } });
      fireEvent.keyDown(hex, { key: 'Enter' });
      expect(useEditorStore.getState().foregroundColor).toBe(value);
    }
    expect(useEditorStore.getState().recentColors.length).toBe(before);
    fireEvent.click(swatch);
    const recent = useEditorStore.getState().recentColors;
    expect(recent.length).toBe(before + 1);
    expect(recent[0]).toBe('#333333');
  });

  it('opens the in-app picker from both swatches and leaves no native colour input', () => {
    const { container } = render(<Toolbar />);
    expect(container.querySelector('input[type="color"]')).toBeNull();
    for (const target of ['Foreground color', 'Background color']) {
      const swatch = swatchButton(target);
      expect(swatch.getAttribute('aria-expanded'), target).toBe('false');
      fireEvent.click(swatch);
      expect(swatch.getAttribute('aria-expanded'), target).toBe('true');
      expect(screen.getByRole('dialog', { name: new RegExp(`^${target}`) }), target).toBeTruthy();
      fireEvent.click(swatch);
    }
  });

  it('keeps the swap and reset colour actions in a non-wrapping row', () => {
    render(<Toolbar />);

    const actions = [
      screen.getByRole('button', { name: toolbarSwapColorsAriaLabel(SHORTCUTS.swapColors) }),
      screen.getByRole('button', { name: toolbarResetColorsAriaLabel(SHORTCUTS.defaultColors) }),
    ];

    expect(actions).toHaveLength(2);
    const row = actions[0]?.closest('div');
    expect(row?.className).not.toContain('flex-wrap');
  });

  // The rail's tooltip carries the same hint the status bar reads, and a shape
  // or path layer is `type: 'raster'` with a sidecar, so `ToolHintLayer.type`
  // cannot see it. Without the sidecar the rail states Direct Selection's
  // precondition on the one layer whose anchors it can actually drag.
  it('states the Direct Selection gesture once the active layer carries vector content', () => {
    const document = createBlankDocument(64, 48, 'Anchors');
    const layer = document.layers[0];
    if (!layer) throw new Error('Expected the blank document to have a background layer.');
    useEditorStore.setState({ activeTool: 'directSelect', document });
    const rasterRail = render(<Toolbar />);

    const rasterTooltip = screen.getAllByRole('tooltip').find((tooltip) => (
      tooltip.textContent?.includes(TOOL_LABELS.directSelect) ?? false
    ));
    expect(rasterTooltip?.textContent).toContain(DIRECT_SELECT_LAYER_REQUIRED_HINT);
    rasterRail.unmount();

    layer.vector = SQUARE;
    useEditorStore.setState({ document: { ...document } });
    render(<Toolbar />);

    const vectorTooltip = screen.getAllByRole('tooltip').find((tooltip) => (
      tooltip.textContent?.includes(TOOL_LABELS.directSelect) ?? false
    ));
    expect(vectorTooltip?.textContent).toContain('Drag anchors, handles or corner grips');
    expect(vectorTooltip?.textContent).not.toContain(DIRECT_SELECT_LAYER_REQUIRED_HINT);
  });
});
