// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { createSelectionFromMask } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import { AskComposer } from '@/ui/automation/agentRun/creative/partner/AskComposer';
import { askComposerLabel } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { ASK_COMPOSER_COPY } from '@/ui/automation/agentRun/creative/partner/askComposerCopy';
import { AskAreaCanvasOverlay } from './AskAreaCanvasOverlay';
import { AskAreaComposerBar } from './AskAreaComposerBar';
import { ASK_AREA_COPY } from './askAreaCopy';
import { eraseRoughBrushStroke, rasterizeRoughBrushStroke } from './askAreaSegmentation';
import { resetAskAreaState, resolveActiveAskArea, setAskMarkedArea } from './askAreaState';

const W = 160;
const H = 120;
let workspace: HTMLElement;

beforeEach(() => {
  workspace = document.createElement('div');
  workspace.id = 'canvas-workspace';
  vi.spyOn(workspace, 'getBoundingClientRect').mockReturnValue({
    x: 0, y: 0, left: 0, top: 0, right: 400, bottom: 300, width: 400, height: 300, toJSON: () => ({}),
  });
  document.body.append(workspace);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => ({
    createImageData: (cw: number, ch: number) => ({ width: cw, height: ch, data: new Uint8ClampedArray(cw * ch * 4) }),
    putImageData: vi.fn(),
  })) as unknown as typeof HTMLCanvasElement.prototype.getContext);
  resetAskAreaState();
  act(() => {
    useEditorStore.getState().setDocument(null);
    useEditorStore.setState({ viewport: { zoom: 1, panX: 0, panY: 0 } });
  });
});

afterEach(() => {
  cleanup();
  workspace.remove();
  resetAskAreaState();
  vi.restoreAllMocks();
  act(() => useEditorStore.getState().setDocument(null));
});

function documentWithSelection() {
  const raw = new Float32Array(W * H);
  for (let y = 20; y < 60; y += 1) for (let x = 20; x < 60; x += 1) raw[y * W + x] = 1;
  return { ...createBlankDocument(W, H, 'Product'), selection: createSelectionFromMask(W, H, raw) };
}

function drag(surface: HTMLElement, from: readonly [number, number], to: readonly [number, number], altKey = false) {
  const at = (type: string, [clientX, clientY]: readonly [number, number]) =>
    fireEvent(surface, new MouseEvent(type, { button: 0, clientX, clientY, altKey, bubbles: true }));
  at('pointerdown', from);
  at('pointermove', [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2]);
  at('pointermove', to);
  at('pointerup', to);
}

const weightAt = (x: number, y: number) =>
  resolveActiveAskArea(useEditorStore.getState().document).featheredMask![y * W + x]!;

describe('refining the marked area in place', () => {
  it('takes a stroke away from a mask and leaves the rest untouched', () => {
    const base = rasterizeRoughBrushStroke([{ x: 40, y: 60 }, { x: 120, y: 60 }], 20, W, H);
    const erased = eraseRoughBrushStroke([{ x: 110, y: 60 }, { x: 125, y: 60 }], 14, W, H, base);
    expect(base[60 * W + 115]).toBe(1);
    expect(erased[60 * W + 115]).toBe(0);
    expect(erased[60 * W + 45]).toBe(1);
    expect(base[60 * W + 115]).toBe(1);
  });

  it('adds a brush stroke to an editor selection instead of replacing it', () => {
    act(() => useEditorStore.getState().setDocument(documentWithSelection()));
    render(<><AskAreaComposerBar includeTools /><AskAreaCanvasOverlay active /></>);
    expect(resolveActiveAskArea(useEditorStore.getState().document).source).toBe('selection');

    fireEvent.click(screen.getByRole('button', { name: ASK_AREA_COPY.brushToolLabel }));
    expect(document.querySelector('[data-ask-area-hint]')).toBeNull();
    drag(workspace.querySelector<HTMLElement>('[data-ask-area-surface="brush"]')!, [110, 80], [130, 90]);

    expect(resolveActiveAskArea(useEditorStore.getState().document).source).toBe('ask');
    expect(weightAt(120, 85)).toBeGreaterThan(0.9);
    // The part chosen with the editor's own selection is still in the area.
    expect(weightAt(40, 40)).toBeGreaterThan(0.9);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('takes away with Alt held, and clears an area that is brushed away entirely', () => {
    const doc = createBlankDocument(W, H, 'Product');
    act(() => useEditorStore.getState().setDocument(doc));
    const binding = { documentId: doc.id, revision: doc.revision, width: W, height: H };
    act(() => setAskMarkedArea(binding, rasterizeRoughBrushStroke([{ x: 40, y: 60 }, { x: 120, y: 60 }], 20, W, H)));
    render(<><AskAreaComposerBar includeTools /><AskAreaCanvasOverlay active /></>);
    fireEvent.click(screen.getByRole('button', { name: ASK_AREA_COPY.brushToolLabel }));
    const surface = workspace.querySelector<HTMLElement>('[data-ask-area-surface="brush"]')!;

    expect(weightAt(118, 60)).toBe(1);
    drag(surface, [112, 60], [130, 60], true);
    expect(weightAt(118, 60)).toBe(0);
    expect(weightAt(45, 60)).toBe(1);

    for (let x = 10; x <= 150; x += 10) drag(surface, [x, 40], [x, 80], true);
    expect(resolveActiveAskArea(useEditorStore.getState().document).hasArea).toBe(false);
    expect(screen.queryByText(ASK_AREA_COPY.thisArea)).toBeNull();
  });
});

describe('the composer names the area it is about', () => {
  const composer = () => <AskComposer text="" continuation={false} requestHistory={[]} requestSessionId="s" submitLabel="Show Me"
    canSubmit disabledReason={null} onChange={() => {}} onSubmit={() => {}} onClear={() => {}} composing={false}
    onCompositionChange={() => {}} areaControls={<AskAreaComposerBar />} />;

  it('asks about this area while one is marked and returns to the ordinary question when it is removed', () => {
    act(() => useEditorStore.getState().setDocument(documentWithSelection()));
    render(composer());
    const field = screen.getByRole('textbox');
    expect(field.getAttribute('placeholder')).toBe(ASK_AREA_COPY.composerQuestion);
    // The field keeps its one name for assistive technology and for everything that finds it by name.
    expect(field.getAttribute('aria-label')).toBe(askComposerLabel(false));

    fireEvent.click(screen.getByRole('button', { name: ASK_AREA_COPY.removeArea }));
    expect(field.getAttribute('placeholder')).toBe(ASK_COMPOSER_COPY.placeholder);
  });

  it('keeps the ordinary question when nothing is marked', () => {
    act(() => useEditorStore.getState().setDocument(createBlankDocument(W, H, 'Product')));
    render(composer());
    expect(screen.getByRole('textbox').getAttribute('placeholder')).toBe(ASK_COMPOSER_COPY.placeholder);
  });
});
