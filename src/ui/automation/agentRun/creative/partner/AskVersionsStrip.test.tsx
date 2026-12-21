// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ASK_TICK_PATH } from '@/ui/primitives/askSpark';
import { AskVersionsStrip, type AskVersion } from './AskVersionsStrip';
import { ASK_VERSIONS_COPY as COPY } from './askVersionsCopy';
import { ASK_VERSION_ORIGINAL_ID, ASK_VERSIONS_EMPTY, askVersionsReducer, type AskVersionsSelection } from './askVersionsSelection';

const version = (index: number, extra: Partial<AskVersion> = {}): AskVersion => ({ id: `v${String(index)}`, thumbnailUrl: `blob:v${String(index)}`, ...extra });
const list = (count: number) => Array.from({ length: count }, (_, index) => version(index + 1));
const original = { thumbnailUrl: 'blob:original' };
const tile = (container: HTMLElement, id: string) => container.querySelector<HTMLElement>(`[data-ask-version="${id}"]`)!;
const tileButton = (container: HTMLElement, id: string) => tile(container, id).querySelector('button')!;

/** The strip as a caller mounts it: selection held by the arrival reducer, fed only the list of versions. */
function Fixture({ versions, onPreview = () => undefined }: Readonly<{ versions: readonly AskVersion[]; onPreview?: (id: string | null) => void }>) {
  const ids = versions.map(item => item.id);
  const [state, setState] = useState<AskVersionsSelection>(() => askVersionsReducer(ASK_VERSIONS_EMPTY, { type: 'sync', ids }));
  // Reconciled during render, as the engine's strip does, so the frame a version arrives in already has its selection.
  const selection = askVersionsReducer(state, { type: 'sync', ids });
  if (selection !== state) setState(selection);
  return <>
    <output data-testid="selected">{selection.selectedId}</output>
    <AskVersionsStrip original={original} versions={versions} selectedId={selection.selectedId} newIds={selection.newIds} onPreview={onPreview}
      onSelect={id => setState(current => askVersionsReducer(current, { type: 'select', id }))} />
  </>;
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('versions strip', () => {
  it('renders nothing for one version', () => {
    const { container } = render(<AskVersionsStrip original={original} versions={list(1)} selectedId="v1" onPreview={vi.fn()} onSelect={vi.fn()} />);
    expect(container.firstChild).toBeNull();
  });

  it('renders Original first, then one 48 px tile per version, labelled only where the caller gave a label', () => {
    const versions = [version(1, { label: 'On device' }), version(2, { label: 'Enhanced · $0.13', improving: true }), version(3)];
    const { container } = render(<AskVersionsStrip original={original} versions={versions} selectedId="v3" onPreview={vi.fn()} onSelect={vi.fn()} />);
    const tiles = [...container.querySelectorAll('[data-ask-version]')];
    expect(tiles.map(node => node.getAttribute('data-ask-version'))).toEqual([ASK_VERSION_ORIGINAL_ID, 'v1', 'v2', 'v3']);
    expect(tiles.map(node => node.textContent)).toEqual([COPY.original, 'On device', 'Enhanced$0.13', '']);
    for (const node of tiles) expect(node.querySelector('button')!.className).toContain('h-12 w-12');
    // A caption is 11 px and never wider than its 48 px tile, however long the label.
    const caption = tile(container, 'v2').querySelector('span.truncate')!;
    expect(caption.className).toContain('text-[11px]');
    expect(caption.className).toContain('max-w-12');
    expect(caption.textContent).toBe('Enhanced');
    // The price is its own line with no truncation or width cap, so it never leaves view.
    const price = tile(container, 'v2').querySelector('[data-ask-version-price]')!;
    expect(price.textContent).toBe('$0.13');
    expect(price.className).toContain('whitespace-nowrap');
    expect(price.className).not.toMatch(/truncate|max-w-|overflow-hidden|text-ellipsis/);
    expect(price.closest('.truncate, .overflow-hidden')).toBeNull();
    expect(tile(container, 'v1').querySelector('[data-ask-version-price]')).toBeNull();
    expect(tile(container, 'v2').querySelector('[data-ask-version-clock]')).toBeTruthy();
    expect(tile(container, 'v1').querySelector('[data-ask-version-clock]')).toBeNull();
    expect(screen.getByRole('button', { name: `${COPY.version('2', 'Enhanced · $0.13')}, ${COPY.improving}` })).toBeTruthy();
    expect(tileButton(container, 'v3').getAttribute('aria-pressed')).toBe('true');
    expect(container.querySelectorAll('[data-ask-version-check]').length).toBe(1);
    // One shared tick, not a hand-typed copy.
    expect(container.querySelector('[data-ask-version-check] path')!.getAttribute('d')).toBe(ASK_TICK_PATH);
    expect(container.querySelector('[data-ask-versions-more]')).toBeNull();
  });

  it('keeps the selection on tile 2 when a fourth version arrives and marks the arrival new', () => {
    const { container, rerender } = render(<Fixture versions={list(3)} />);
    fireEvent.click(tileButton(container, 'v2'));
    expect(screen.getByTestId('selected').textContent).toBe('v2');
    rerender(<Fixture versions={list(4)} />);
    expect(screen.getByTestId('selected').textContent).toBe('v2');
    expect(tileButton(container, 'v2').getAttribute('aria-pressed')).toBe('true');
    expect(tile(container, 'v4').getAttribute('data-new')).toBe('true');
    expect(tile(container, 'v3').hasAttribute('data-new')).toBe(false);
    fireEvent.click(tileButton(container, 'v4'));
    expect(tile(container, 'v4').hasAttribute('data-new')).toBe(false);
  });

  it('moves the selection to a version that arrives while the newest is selected', () => {
    const { container, rerender } = render(<Fixture versions={list(3)} />);
    expect(screen.getByTestId('selected').textContent).toBe('v3');
    rerender(<Fixture versions={list(4)} />);
    expect(screen.getByTestId('selected').textContent).toBe('v4');
    expect(container.querySelector('[data-new]')).toBeNull();
  });

  it('pulses a new tile once, and not at all under reduced motion', () => {
    const animate = vi.fn(() => ({ cancel: vi.fn() }));
    const proto = HTMLElement.prototype as unknown as { animate?: unknown };
    const before = proto.animate;
    proto.animate = animate;
    try {
      const moving = render(<AskVersionsStrip original={original} versions={list(3)} selectedId="v1" newIds={['v3']} onPreview={vi.fn()} onSelect={vi.fn()} />);
      expect(animate).toHaveBeenCalledTimes(1);
      expect((animate.mock.calls[0] as unknown as [unknown, { easing: string }])[1].easing).toMatch(/^cubic-bezier\(/);
      moving.unmount();
      animate.mockClear();
      vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener: () => undefined, removeEventListener: () => undefined }));
      const still = render(<AskVersionsStrip original={original} versions={list(3)} selectedId="v1" newIds={['v3']} onPreview={vi.fn()} onSelect={vi.fn()} />);
      expect(animate).not.toHaveBeenCalled();
      expect(tile(still.container, 'v3').getAttribute('data-new')).toBe('true');
    } finally {
      proto.animate = before;
    }
  });

  it('shows five tiles then "+n", keeps the selected version among them, and opens the rest on "+n"', () => {
    const { container } = render(<AskVersionsStrip original={original} versions={list(7)} selectedId="v2" onPreview={vi.fn()} onSelect={vi.fn()} />);
    const shown = () => [...container.querySelectorAll('[data-ask-version]')].map(node => node.getAttribute('data-ask-version'));
    expect(shown()).toEqual([ASK_VERSION_ORIGINAL_ID, 'v2', 'v5', 'v6', 'v7']);
    const more = container.querySelector<HTMLElement>('[data-ask-versions-more]')!;
    expect(more.textContent).toBe('+3');
    fireEvent.click(more);
    expect(shown().length).toBe(8);
    expect(container.querySelector('[data-ask-versions-more]')).toBeNull();
  });

  it('previews on hover and focus without selecting, steps with [ and ], and selects on click', () => {
    const onPreview = vi.fn();
    const onSelect = vi.fn();
    const { container } = render(<AskVersionsStrip original={original} versions={list(3)} selectedId="v3" onPreview={onPreview} onSelect={onSelect} />);
    fireEvent.pointerEnter(tileButton(container, 'v1'));
    expect(onPreview).toHaveBeenLastCalledWith('v1');
    expect(tile(container, 'v1').getAttribute('data-previewing')).toBe('true');
    expect(onSelect).not.toHaveBeenCalled();
    fireEvent.pointerLeave(screen.getByRole('group', { name: COPY.group }));
    expect(onPreview).toHaveBeenLastCalledWith(null);
    const group = screen.getByRole('group', { name: COPY.group });
    const outer = vi.fn();
    document.addEventListener('keydown', outer);
    act(() => { fireEvent.keyDown(group, { key: '[' }); });
    expect(document.activeElement).toBe(tileButton(container, 'v2'));
    expect(onPreview).toHaveBeenLastCalledWith('v2');
    act(() => { fireEvent.keyDown(group, { key: ']' }); fireEvent.keyDown(group, { key: ']' }); });
    expect(document.activeElement).toBe(tileButton(container, ASK_VERSION_ORIGINAL_ID));
    expect(onPreview).toHaveBeenLastCalledWith(ASK_VERSION_ORIGINAL_ID);
    expect(outer).not.toHaveBeenCalled();
    expect(onSelect).not.toHaveBeenCalled();
    fireEvent.click(tileButton(container, 'v1'));
    expect(onSelect).toHaveBeenCalledWith('v1');
  });

  it('does not select while busy, and says so without the native disabled attribute', () => {
    const onSelect = vi.fn();
    const { container } = render(<AskVersionsStrip busy original={original} versions={list(2)} selectedId="v2" onPreview={vi.fn()} onSelect={onSelect} />);
    fireEvent.click(tileButton(container, 'v1'));
    expect(onSelect).not.toHaveBeenCalled();
    expect(tileButton(container, 'v1').getAttribute('aria-disabled')).toBe('true');
    expect(tileButton(container, 'v1').hasAttribute('disabled')).toBe(false);
  });
});
