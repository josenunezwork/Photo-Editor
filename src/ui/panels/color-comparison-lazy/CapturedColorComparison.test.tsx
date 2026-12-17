// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { PinnedColorSampler } from '@/lib/color/colorSamplers';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives';

import { CapturedColorComparison } from './CapturedColorComparison';
import { CAPTURED_COLOR_COMPARISON_COPY as COPY } from './capturedColorComparisonCopy';

class ResizeObserverMock {
  observe() {}
  unobserve() {}
  disconnect() {}
}
Object.defineProperty(globalThis, 'ResizeObserver', { value: ResizeObserverMock, writable: true });

const context = { documentId: 'doc-1', documentName: 'scene', documentRevision: 3, layerId: null, layerName: null };
const pin: PinnedColorSampler = {
  ...context, id: 'pin-1', name: 'Paper', hex: '#ffffff', target: 'background', source: 'merged', sampleSize: 1,
  x: 4, y: 5, capturedAt: 1_700_000_000_000, updatedAt: 1_700_000_000_000,
};

beforeEach(() => {
  useEditorStore.setState({
    lastPickedColor: { hex: '#000000', target: 'foreground', source: 'merged', sampleSize: 1, x: 1, y: 2 },
    lastPickedColorContext: context,
    pinnedColorSamplers: [pin],
  });
});
afterEach(cleanup);

function renderSurface() {
  return render(<TooltipProvider><CapturedColorComparison /></TooltipProvider>);
}

describe('CapturedColorComparison', () => {
  it('starts with two dashed Pick swatches, no ratio, and one unavailable primary that says why', () => {
    renderSurface();
    const text = screen.getByRole('button', { name: COPY.chooseLabel('text') });
    const background = screen.getByRole('button', { name: COPY.chooseLabel('background') });
    expect([text.dataset.comparisonSwatch, background.dataset.comparisonSwatch]).toEqual(['empty', 'empty']);
    expect(text.textContent).toBe(COPY.pick);
    expect(within(screen.getByRole('group', { name: COPY.contrastStat })).getByText('—')).toBeTruthy();
    const copy = screen.getByRole('button', { name: COPY.copy });
    expect(copy.getAttribute('aria-disabled')).toBe('true');
    expect(document.getElementById(copy.getAttribute('aria-describedby') ?? '')?.textContent).toBe(COPY.needPair);
    // The seven grey buttons are gone: no per-slot menus until a slot holds a color, and no footer Close here.
    expect(screen.queryByRole('button', { name: COPY.slotMenuLabel('text') })).toBeNull();
    expect(screen.queryByRole('button', { name: COPY.clear })).toBeNull();
    expect(screen.queryByRole('button', { name: COPY.useForeground })).toBeNull();
    // What used to be paragraphs is still there, behind Details.
    expect(screen.getByText(COPY.frozen)).toBeTruthy();
    expect(screen.getByText(COPY.limitation)).toBeTruthy();
  });

  it('fills both swatches through the chooser, shows the ratio as a stat, and reuses a color from the slot menu', async () => {
    const user = userEvent.setup();
    renderSurface();

    await user.click(screen.getByRole('button', { name: COPY.chooseLabel('text') }));
    await waitFor(() => expect(document.activeElement?.textContent).toBe(COPY.cancelChooser));
    await user.click(screen.getByRole('button', { name: /#000000/ }));
    const textSwatch = screen.getByRole('button', { name: COPY.replaceLabel('text') });
    expect(document.activeElement).toBe(textSwatch);
    expect(textSwatch.dataset.comparisonSwatch).toBe('filled');
    expect(textSwatch.style.backgroundColor).toBe('rgb(0, 0, 0)');

    await user.click(screen.getByRole('button', { name: COPY.chooseLabel('background') }));
    await user.click(screen.getByRole('button', { name: /Paper/ }));

    const stat = screen.getByRole('group', { name: COPY.contrastStat });
    expect(within(stat).getByText('21:1')).toBeTruthy();
    expect(within(stat).getByText('AAA')).toBeTruthy();
    const copy = screen.getByRole('button', { name: COPY.copy });
    expect(copy.getAttribute('aria-disabled')).toBeNull();
    expect(copy.getAttribute('aria-describedby')).toBeNull();

    await user.click(screen.getByRole('button', { name: COPY.slotMenuLabel('background') }));
    await user.click(await screen.findByRole('menuitem', { name: COPY.useForeground }));
    expect(useEditorStore.getState().foregroundColor).toBe('#ffffff');
    expect(screen.getByText(COPY.reused('#ffffff', 'foreground'))).toBeTruthy();

    // Swap sits between the swatches.
    await user.click(screen.getByRole('button', { name: COPY.swap }));
    expect(screen.getByRole('button', { name: COPY.replaceLabel('text') }).style.backgroundColor).toBe('rgb(255, 255, 255)');
  });
});
