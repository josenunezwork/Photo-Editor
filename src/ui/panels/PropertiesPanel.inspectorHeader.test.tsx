// @vitest-environment jsdom
/**
 * The Inspector's adjustment header at its minimum width read "Adjustments 1 adjust…", and the selected
 * adjustment read "Exposure / Adjustment 1 of 1 / Exposure". The header is a title plus a count chip that never
 * truncates; the selected adjustment names itself once, "Exposure" (with a "1 of 2" pill only when there are several), and keeps the full position for
 * screen readers. The stack count shows only while searching, the order help is one short line.
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';

import { PropertiesPanel } from './PropertiesPanel';
import { EFFECT_WORKSPACE_COPY } from './properties/effectWorkspaceCopy';

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  useEditorStore.getState().setDocument(null);
});
afterEach(() => {
  cleanup();
  useEditorStore.getState().setDocument(null);
  vi.unstubAllGlobals();
});

function renderInspector() {
  render(<CanvasActionsProvider><TooltipProvider><PropertiesPanel /></TooltipProvider></CanvasActionsProvider>);
}

function header(): HTMLElement {
  const node = document.querySelector('[data-inspector-effects-header]');
  if (!(node instanceof HTMLElement)) throw new Error('Expected the effect section header');
  return node;
}

/** What a sighted person reads: text outside sr-only and aria-hidden-free visible nodes. */
function visibleText(root: Element): string {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let text = '';
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.parentElement?.closest('.sr-only')) continue;
    text += node.textContent ?? '';
  }
  return text;
}

describe('Inspector adjustment header', () => {
  it('reads "Adjustments" with a count chip, never truncated, and the full count for screen readers', () => {
    act(() => {
      useEditorStore.getState().newDocument(40, 30, 'transparent');
      useEditorStore.getState().addEffectToActiveLayer('brightness-contrast');
      useEditorStore.getState().addEffectToActiveLayer('exposure');
    });
    renderInspector();

    const chip = header().querySelector('[data-effect-count-chip]');
    expect(visibleText(chip!)).toBe('2');
    expect(visibleText(header())).toContain(EFFECT_WORKSPACE_COPY.sectionTitle + '2');
    expect(within(header()).getByText('2 adjustments').className).toContain('sr-only');
    // Nothing in the title row may clip: no truncate, and title and count never shrink.
    expect(header().querySelector('.truncate')).toBeNull();
    expect(within(header()).getByText(EFFECT_WORKSPACE_COPY.sectionTitle).className).toContain('shrink-0');
    expect(chip?.className).toContain('shrink-0');
  });

  it('keeps "None yet" with no adjustments', () => {
    act(() => { useEditorStore.getState().newDocument(40, 30, 'transparent'); });
    renderInspector();
    expect(visibleText(header())).toContain('None yet');
    expect(header().querySelector('[data-effect-count-chip]')).toBeNull();
  });
});

describe('selected adjustment', () => {
  it('names the adjustment once as "Exposure", with a place pill only when there are several, and keeps the full position in its accessible text', () => {
    act(() => {
      useEditorStore.getState().newDocument(40, 30, 'transparent');
      useEditorStore.getState().addEffectToActiveLayer('exposure');
    });
    renderInspector();

    const toolbar = document.querySelector('[data-selected-effect-toolbar]')!;
    const seen = visibleText(toolbar);
    expect(seen).toContain('Exposure');
    expect(seen).not.toContain('1 of 1');
    expect(seen.match(/Exposure/g)).toHaveLength(1);
    // The count never wraps away from the name; a long name wraps instead of truncating.
    const title = toolbar.querySelector('[data-effect-title]')!;
    expect(title.children[0]?.className).not.toContain('truncate');
    expect(title.children[0]?.className).toContain('break-words');
    expect(within(toolbar as HTMLElement).getByText('Adjustment 1 of 1').className).toContain('sr-only');
    // The name and its place never run together for a screen reader ("Exposure1 of 1").
    expect(toolbar.querySelector('[data-effect-title]')!.textContent).toContain('Exposure, ');

    act(() => { useEditorStore.getState().addEffectToActiveLayer('levels'); });
    const pill = document.querySelector('[data-selected-effect-toolbar] [data-effect-title]')!.children[1];
    expect(pill?.textContent).toMatch(/^\d of 2$/);
    expect(pill?.className).toContain('whitespace-nowrap');
  });

  it('shows the stack count only while searching, as "1 of 2 shown", and a short order line', () => {
    act(() => {
      useEditorStore.getState().newDocument(40, 30, 'transparent');
      useEditorStore.getState().addEffectToActiveLayer('brightness-contrast');
      useEditorStore.getState().addEffectToActiveLayer('exposure');
    });
    renderInspector();

    const results = document.getElementById('inspector-effect-stack-results')!;
    expect(results.className).toContain('sr-only');
    // A two-row stack needs no search box: the block stays mounted but hidden, and the order line is the block's title.
    const search = screen.getByRole('searchbox', { hidden: true, name: EFFECT_WORKSPACE_COPY.searchLabel });
    expect(search.closest('div[hidden]')).not.toBeNull();
    expect(search.closest('div[hidden]')!.getAttribute('title')).toBe('Runs top to bottom.');
    expect(screen.queryByText('Runs top to bottom.')).toBeNull();
    expect(document.body.textContent).not.toContain('shown of');

    fireEvent.change(search, { target: { value: 'expo' } });
    expect(search.closest('div[hidden]')).toBeNull();
    expect(results.className).not.toContain('sr-only');
    expect(results.textContent).toBe('1 of 2 shown');
  });

  it('says what Solo does in one short line', () => {
    act(() => {
      useEditorStore.getState().newDocument(40, 30, 'transparent');
      useEditorStore.getState().addEffectToActiveLayer('exposure');
    });
    renderInspector();
    expect(document.body.textContent).toContain('Solo: preview this adjustment alone · Esc to undo');
  });

  it('keeps rendered Inspector adjustment controls at or above the 11px type scale floor', () => {
    act(() => {
      useEditorStore.getState().newDocument(40, 30, 'transparent');
      useEditorStore.getState().addEffectToActiveLayer('exposure');
    });
    renderInspector();
    const toolbar = document.querySelector('[data-selected-effect-toolbar]')!;
    expect(toolbar.innerHTML).not.toMatch(/text-\[(8|9|10)px\]/);
    expect(document.body.innerHTML).not.toMatch(/text-\[(8|9|10)px\]/);
  });
});
