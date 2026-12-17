// @vitest-environment jsdom
import type { ReactElement } from 'react';
import { act, cleanup, fireEvent, render as baseRender, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { GeneralImageCanvasResult, type GeneralImageCanvasRepair, type GeneralImageCanvasResultProps } from './GeneralImageCanvasResult';
import { GENERAL_IMAGE_CANVAS_RESULT_COPY as COPY } from './generalImageCanvasResultCopy';

const render = (ui: ReactElement) => baseRender(ui, { wrapper: TooltipProvider });
const pixels = { width: 2, height: 1, rgbaBase64: 'AAAA/wAAAP8=' };
const KEEP = 'Keep This Result';
const WARNING = 'The engine is not satisfied with this result: a seam shows near the strap.';
const NOTE = 'A faint seam remains near the strap where the fill meets the leather, visible at full size.';
let workspace: HTMLElement;

function show(overrides: Partial<GeneralImageCanvasResultProps> = {}) {
  const doc = createBlankDocument(200, 100, 'Product');
  act(() => useEditorStore.setState({ document: doc, viewport: { zoom: 2, panX: 30, panY: 40 } }));
  render(<GeneralImageCanvasResult candidateId="candidate-1" pixels={pixels} documentId={doc.id} keepLabel={KEEP} busy={false}
    onKeep={vi.fn()} onTryAgain={vi.fn()} onDiscard={vi.fn()} {...overrides} />);
  return workspace.querySelector<HTMLElement>('[data-general-image-canvas-result-bar="true"]')!;
}
const repair = (overrides: Partial<GeneralImageCanvasRepair> = {}): GeneralImageCanvasRepair =>
  ({ label: 'Refine this highlighted area', note: NOTE, count: 1, disabled: false, onRepair: vi.fn(), ...overrides });
const fixButton = (bar: HTMLElement) => bar.querySelector<HTMLButtonElement>('[data-general-image-canvas-repair="true"]');
const keepEmphasis = (bar: HTMLElement) => within(bar).getByRole('button', { name: KEEP }).getAttribute('data-keep-emphasis');

beforeEach(() => {
  workspace = document.createElement('div'); workspace.id = 'canvas-workspace'; document.body.append(workspace);
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:result'), revokeObjectURL: vi.fn() }));
});
afterEach(() => { cleanup(); workspace.remove(); vi.unstubAllGlobals(); act(() => useEditorStore.setState({ document: null })); });

describe('the engine’s own fix on the photo', () => {
  it('offers one accented fix beside a plain Keep when the engine doubts its result, and runs it once on click', () => {
    const offer = repair();
    const bar = show({ criticWarning: WARNING, repair: offer });
    const button = fixButton(bar)!;
    expect(button).not.toBeNull();
    expect(button.textContent).toBe('Fix: A faint seam remains near the strap where the fill meets the leather, visible at full size');
    expect(button.getAttribute('aria-label')).toBe(`${button.textContent!} (Refine this highlighted area)`);
    expect(button.className).toContain('bg-ask-action');
    expect(keepEmphasis(bar)).toBe('plain');
    // Keep, then the fix: the accent stays the row's last word.
    const row = bar.querySelector<HTMLElement>('[data-general-image-result-part="actions"]')!;
    const keep = within(row).getByRole('button', { name: KEEP });
    expect(keep.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(button);
    expect(offer.onRepair).toHaveBeenCalledTimes(1);
  });

  it('keeps a long finding to one line: a bounded, truncating button on a row that does not wrap', () => {
    const bar = show({ criticWarning: WARNING, repair: repair({ note: `${NOTE} `.repeat(6) }) });
    const button = fixButton(bar)!;
    expect(button.className).toContain('max-w-64');
    expect(button.className).toContain('whitespace-nowrap');
    expect(button.querySelector('span')!.className).toContain('truncate');
    expect(button.getAttribute('aria-label')).toContain(NOTE.slice(0, -1));
    const row = bar.querySelector<HTMLElement>('[data-general-image-result-part="actions"]')!;
    expect(row.className).not.toContain('flex-wrap');
  });

  it('counts several findings and says in its name which one it fixes first', () => {
    const bar = show({ criticWarning: WARNING, repair: repair({ count: 3 }) });
    const button = fixButton(bar)!;
    expect(button.textContent).toBe(COPY.repairMany(3));
    expect(button.textContent).toBe('Fix 3 Issues');
    expect(button.getAttribute('aria-label')).toMatch(/^Fix 3 Issues, starting with: A faint seam .* \(Refine this highlighted area\)$/);
  });

  it('greys out with the panel’s rule, and while the bar is busy', () => {
    expect(fixButton(show({ criticWarning: WARNING, repair: repair({ disabled: true }) }))!.disabled).toBe(true);
    cleanup();
    expect(fixButton(show({ criticWarning: WARNING, repair: repair(), busy: true }))!.disabled).toBe(true);
  });

  it('shows nothing new without a warning, without a fix, or when a checked draft takes the accent', () => {
    let bar = show({ repair: repair() });
    expect(fixButton(bar)).toBeNull();
    expect(keepEmphasis(bar)).toBe('primary');
    cleanup();
    bar = show({ criticWarning: WARNING });
    expect(fixButton(bar)).toBeNull();
    expect(keepEmphasis(bar)).toBe('plain');
    cleanup();
    bar = show({ criticWarning: WARNING, repair: repair(), checkedAlternative: { label: 'Show Draft 2', note: 'Draft 2 passed its check.', onShow: vi.fn() } });
    expect(fixButton(bar)).toBeNull();
    expect(keepEmphasis(bar)).toBe('plain');
  });
});
