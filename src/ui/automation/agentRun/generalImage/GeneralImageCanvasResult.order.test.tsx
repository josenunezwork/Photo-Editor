// @vitest-environment jsdom
import type { ReactElement } from 'react';
import { act, cleanup, fireEvent, render as baseRender, within } from '@testing-library/react';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { GeneralImageCanvasResult, type GeneralImageCanvasResultProps } from './GeneralImageCanvasResult';
import { GENERAL_IMAGE_CANVAS_RESULT_COPY as COPY } from './generalImageCanvasResultCopy';
import { GENERAL_IMAGE_WHAT_TO_CHECK_LIMIT as CHECK_LIMIT } from './generalImagePlainNotes';

// The app root supplies the one tooltip provider; a test mounts the component under one too.
const render = (ui: ReactElement) => baseRender(ui, { wrapper: TooltipProvider });

const pixels = { width: 2, height: 1, rgbaBase64: 'AAAA/wAAAP8=' };
const KEEP = 'Keep This Result';
let workspace: HTMLElement;

function show(overrides: Partial<GeneralImageCanvasResultProps> = {}, panY = 40) {
  const doc = createBlankDocument(200, 100, 'Product');
  act(() => useEditorStore.setState({ document: doc, viewport: { zoom: 2, panX: 30, panY } }));
  const props: GeneralImageCanvasResultProps = { candidateId: 'candidate-1', pixels, documentId: doc.id, keepLabel: KEEP, busy: false,
    onKeep: vi.fn(), onTryAgain: vi.fn(), onDiscard: vi.fn(), ...overrides };
  render(<GeneralImageCanvasResult {...props} />);
  return workspace.querySelector<HTMLElement>('[data-general-image-canvas-result-bar="true"]')!;
}

beforeEach(() => {
  workspace = document.createElement('div'); workspace.id = 'canvas-workspace'; document.body.append(workspace);
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:result'), revokeObjectURL: vi.fn() }));
});
afterEach(() => { cleanup(); workspace.remove(); vi.unstubAllGlobals(); act(() => useEditorStore.setState({ document: null })); });

const before = (a: Element, b: Element) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
const part = (bar: HTMLElement, name: 'check' | 'actions') => bar.querySelector<HTMLElement>(`:scope > [data-general-image-result-part="${name}"]`);

describe('the result controls over the photo read what to check, then the actions', () => {
  it('ends the button row with Keep, after the ways to look and the ways out', () => {
    const bar = show({ options: <button type="button">Option 2</button> });
    const row = part(bar, 'actions')!;
    // Only the draft-size label is left to read here, and it is read before the row.
    expect(part(bar, 'check')!.querySelectorAll('[data-general-image-check-line="true"]')).toHaveLength(1);
    expect(before(part(bar, 'check')!, row)).toBe(true);
    const labels = [...row.querySelectorAll(':scope > button, :scope > span > button')].map(button => button.textContent);
    expect(labels).toEqual([COPY.before, COPY.compare, 'Option 2', COPY.discard, COPY.fixSomething, KEEP]);
    expect(within(row).getByRole('button', { name: KEEP }).getAttribute('data-keep-emphasis')).toBe('primary');
  });

  it('shows Discard\'s Esc key beside the button, so the button\'s text and name stay exactly its label', () => {
    const row = part(show(), 'actions')!;
    const discard = within(row).getByRole('button', { name: COPY.discard });
    expect(discard.textContent).toBe(COPY.discard);
    const key = row.querySelector<HTMLElement>('[data-general-image-discard-key="true"]')!;
    expect(key.textContent).toBe('Esc');
    expect(key.getAttribute('aria-hidden')).toBe('true');
    expect(discard.contains(key)).toBe(false);
    expect(key.parentElement).toBe(discard.parentElement);
  });

  it('treats a click on Discard\'s Esc key as a click on Discard, keeping focus on the button', () => {
    const onDiscard = vi.fn();
    const row = part(show({ onDiscard }), 'actions')!;
    const discard = within(row).getByRole('button', { name: COPY.discard });
    const key = row.querySelector<HTMLElement>('[data-general-image-discard-key="true"]')!;
    const down = fireEvent.mouseDown(key);
    expect(down).toBe(false);
    fireEvent.click(key);
    expect(onDiscard).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(discard);
  });

  it('ignores a click on Discard\'s Esc key while Discard is unavailable', () => {
    const onDiscard = vi.fn();
    const row = part(show({ onDiscard, busy: true }), 'actions')!;
    fireEvent.click(row.querySelector<HTMLElement>('[data-general-image-discard-key="true"]')!);
    expect(onDiscard).not.toHaveBeenCalled();
  });

  it('says at most two things to check before any button, the reason Keep is held first', () => {
    const bar = show({ keepPrimary: false, keepBlockedReason: 'This draft did not pass its check.', criticWarning: 'The engine is not satisfied.',
      advice: 'Look at the lower edge.', checkedAlternative: { label: 'Show Draft 1', note: 'Draft 1 passed its check.', onShow: vi.fn() } });
    const check = part(bar, 'check')!, row = part(bar, 'actions')!;
    expect(before(check, row)).toBe(true);
    const lines = [...check.querySelectorAll('[data-general-image-check-line="true"]')];
    expect(lines).toHaveLength(CHECK_LIMIT);
    expect(lines.map(line => line.textContent)).toEqual(['This draft did not pass its check.', 'The engine is not satisfied.']);
    expect(check.querySelector('[data-general-image-critic-warning="true"]')?.getAttribute('role')).toBe('status');
    for (const button of row.querySelectorAll('button')) for (const line of lines) expect(before(line, button)).toBe(true);
    // A flagged draft keeps Keep plain; the checked draft takes the accent and is the last thing read.
    const keep = within(row).getByRole('button', { name: KEEP });
    const alternative = row.querySelector('[data-general-image-checked-alternative="true"]')!;
    expect(keep.getAttribute('data-keep-emphasis')).toBe('plain');
    expect(before(keep, alternative)).toBe(true);
    expect([...row.querySelectorAll(':scope > button, :scope > span > button')].at(-1)).toBe(alternative);
  });

  it('opens the Try Again reasons after the button row', () => {
    const bar = show({ advice: 'Look at the lower edge.' });
    fireEvent.click(within(bar).getByRole('button', { name: COPY.fixSomething }));
    const reasons = within(bar).getByRole('group', { name: COPY.reasons });
    expect(before(part(bar, 'check')!, part(bar, 'actions')!)).toBe(true);
    expect(before(part(bar, 'actions')!, reasons)).toBe(true);
  });

  it('keeps the button row on the anchored edge so a check cannot move it', () => {
    // Above the photo the bar is pinned by its top edge and the checks hang under the row; pinned by its lower edge they sit over it.
    Object.defineProperty(workspace, 'clientWidth', { configurable: true, value: 900 });
    Object.defineProperty(workspace, 'clientHeight', { configurable: true, value: 700 });
    const down = show({ advice: 'Look at the lower edge.' }, 50);
    expect(down.dataset.generalImageResultGrow).toBe('down');
    expect(part(down, 'actions')!.className).toContain('order-1');
    expect(part(down, 'check')!.className).toContain('order-2');
    cleanup();
    const up = show({ advice: 'Look at the lower edge.' }, 0);
    expect(up.dataset.generalImageResultGrow).toBe('up');
    expect(part(up, 'check')!.className).toContain('order-2');
    expect(part(up, 'actions')!.className).toContain('order-3');
  });
});
