// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { beforeAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { AskAreaComposerBar } from './AskAreaComposerBar';
import { ASK_AREA_COPY } from './askAreaCopy';
import { rebindAskMarkedAreaAfterKeep, resetAskAreaState, resetMarkedAskAreaMemory, setAskAreaToolMode, setAskMarkedArea } from './askAreaState';
import { TooltipProvider } from '@/ui/primitives';
import { setAskAreaPickWarning } from './askAreaSegmentation';
import { endAskAreaSelectorDownload, noteAskAreaSelectorProgress } from './askAreaSelectorDownload';
import { MODEL_START_COPY } from '@/lib/segmentation/modelStartCopy';
import { preloadAskMarkMenu } from '@/ui/automation/agentRun/creative/partner/area/AskAreaComposerBar';

// The surfaces these tests read load behind lazy seats; fetch them first so they draw at once, as after Ask paints.
beforeAll(() => Promise.all([preloadAskMarkMenu()]));

beforeEach(() => {
  resetAskAreaState();
  resetMarkedAskAreaMemory();
  act(() => useEditorStore.getState().setDocument(null));
});
afterEach(() => {
  cleanup();
  resetAskAreaState();
  act(() => useEditorStore.getState().setDocument(null));
});

describe('AskAreaComposerBar after a Keep that changed the photo size', () => {
  it('says the marked area was cleared, not the first-run hint', () => {
    const doc = createBlankDocument(16, 8, 'Product');
    act(() => useEditorStore.getState().setDocument(doc));
    const mask = new Float32Array(16 * 8);
    mask.fill(1, 0, 40);
    act(() => setAskMarkedArea({ documentId: doc.id, revision: doc.revision, width: 16, height: 8 }, mask));
    const kept = createBlankDocument(12, 8, 'Product');
    const narrower = { ...kept, id: doc.id, revision: doc.revision + 1 };
    act(() => {
      useEditorStore.getState().setDocument(narrower);
      rebindAskMarkedAreaAfterKeep(doc, narrower);
    });
    render(<AskAreaComposerBar />);
    expect(screen.getByText(ASK_AREA_COPY.clearedBySize)).toBeTruthy();
    expect(document.querySelector('[data-ask-area-chip]')).toBeNull();
  });
});

describe('AskAreaComposerBar after a Point pick whose model could not start', () => {
  it('says the model needs a connection once, in the line where pick warnings go', () => {
    const doc = createBlankDocument(16, 8, 'Product');
    act(() => useEditorStore.getState().setDocument(doc));
    act(() => setAskAreaPickWarning('needs-connection', null, doc.id));
    render(<AskAreaComposerBar />);
    expect(screen.getByText(MODEL_START_COPY.message)).toBeTruthy();
    act(() => setAskAreaPickWarning(null));
  });
});

describe('AskAreaComposerBar Point and Brush glyphs', () => {
  it('draws its own glyph on the Brush tool and before the armed tool\'s hint', () => {
    const doc = createBlankDocument(16, 8, 'Product');
    act(() => useEditorStore.getState().setDocument(doc));
    render(<TooltipProvider><AskAreaComposerBar includeTools /></TooltipProvider>);
    // Point is armed by its chord (the photo answers clicks); only Brush is a composer button.
    expect(document.querySelector('[data-ask-area-tool="point"]')).toBeNull();
    expect(document.querySelector('[data-ask-area-tool="brush"] [data-ask-area-glyph="brush"]')).toBeTruthy();
    expect(document.querySelector('[data-ask-area-bar] svg.lucide')).toBeNull();
    expect(document.querySelector('[data-ask-area-hint]')).toBeNull();

    act(() => setAskAreaToolMode('point'));
    const hint = screen.getByText(ASK_AREA_COPY.pointHint);
    expect(hint.getAttribute('data-ask-area-hint')).toBe('true');
    expect(hint.querySelector('[data-ask-area-hint-lead="point"] [data-ask-area-glyph="point"]')?.getAttribute('width')).toBe('12');

    act(() => setAskAreaToolMode('brush'));
    expect(screen.getByText(ASK_AREA_COPY.brushHint).querySelector('[data-ask-area-hint-lead="brush"] [data-ask-area-glyph="brush"]')).toBeTruthy();
  });
});

describe('AskAreaComposerBar while Point prepares', () => {
  it('fills a hairline under the hint with the download, beside the progressbar for assistive technology', () => {
    const doc = createBlankDocument(16, 8, 'Product');
    act(() => useEditorStore.getState().setDocument(doc));
    act(() => setAskAreaToolMode('point'));
    const token = {};
    act(() => noteAskAreaSelectorProgress(token, { loaded: 0, total: 200 }, () => undefined));
    render(<AskAreaComposerBar />);
    const fill = () => document.querySelector<HTMLElement>('[data-ask-area-selector-hairline] [data-ask-area-selector-hairline-fill]');
    // The hairline is the one sign of progress: no ring turns beside it, and nothing in the row takes the blue accent.
    expect(screen.getByText(ASK_AREA_COPY.selectorDownload(0)).querySelector('[data-ask-area-hint-lead]')).toBeNull();
    expect(document.querySelector('[data-ask-area-bar] [data-busy-mark]')).toBeNull();
    expect(fill()?.style.transform).toBe('scaleX(0)');
    // Nothing counted yet: the sheen says the line is alive.
    expect(document.querySelector('[data-ask-area-selector-hairline] [data-skeleton-sheen]')).toBeTruthy();
    expect(document.querySelector('[data-ask-area-selector-hairline]')?.getAttribute('aria-hidden')).toBe('true');

    act(() => noteAskAreaSelectorProgress(token, { loaded: 50, total: 200 }, () => undefined));
    expect(fill()?.style.transform).toBe('scaleX(0.25)');
    expect(fill()?.style.transition).toBe('transform var(--motion-base) var(--ease-out)');
    expect(document.querySelector('[data-ask-area-selector-hairline] [data-skeleton-sheen]')).toBeNull();
    expect(document.querySelector('[data-ask-area-selector-progress]')?.getAttribute('aria-valuenow')).toBe('50');

    act(() => endAskAreaSelectorDownload(token));
    expect(document.querySelector('[data-ask-area-selector-hairline]')).toBeNull();
    expect(screen.getByText(ASK_AREA_COPY.pointHint)).toBeTruthy();
  });
});

describe('AskAreaComposerBar Clear area', () => {
  it('clears the mark and hands focus to the request box, not to nothing', () => {
    const doc = createBlankDocument(16, 8, 'Product');
    act(() => useEditorStore.getState().setDocument(doc));
    const mask = new Float32Array(16 * 8);
    mask.fill(1, 0, 40);
    act(() => setAskMarkedArea({ documentId: doc.id, revision: doc.revision, width: 16, height: 8 }, mask));
    const box = document.createElement('textarea');
    box.setAttribute('data-ask-composer', 'true');
    document.body.append(box);
    render(<AskAreaComposerBar />);
    const clear = screen.getByRole('button', { name: ASK_AREA_COPY.removeArea });
    clear.focus();
    act(() => clear.click());
    expect(document.querySelector('[data-ask-area-chip]')).toBeNull();
    expect(document.activeElement).toBe(box);
    box.remove();
  });
});
