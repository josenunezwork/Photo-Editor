// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { GeneralImageCanvasProgress, GeneralImageCanvasResult, generalImageCanvasResultFrame, type GeneralImageCanvasResultProps } from './GeneralImageCanvasResult';
import { GENERAL_IMAGE_CANVAS_RESULT_COPY as COPY, GENERAL_IMAGE_TRY_AGAIN_REASONS } from './generalImageCanvasResultCopy';

const pixels = { width: 2, height: 1, rgbaBase64: 'AAAA/wAAAP8=' };
let workspace: HTMLElement;

function show(overrides: Partial<GeneralImageCanvasResultProps> = {}) {
  const doc = createBlankDocument(200, 100, 'Product');
  act(() => useEditorStore.setState({ document: doc, viewport: { zoom: 2, panX: 30, panY: 40 } }));
  const props: GeneralImageCanvasResultProps = { candidateId: 'candidate-1', pixels, documentId: doc.id, headline: 'Done.', keepLabel: 'Keep This Result', busy: false,
    onKeep: vi.fn(), onTryAgain: vi.fn(), onDiscard: vi.fn(), ...overrides };
  return { props, doc, view: render(<GeneralImageCanvasResult {...props} />) };
}

beforeEach(() => {
  workspace = document.createElement('div'); workspace.id = 'canvas-workspace'; document.body.append(workspace);
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:result'), revokeObjectURL: vi.fn() }));
});
afterEach(() => { cleanup(); workspace.remove(); vi.unstubAllGlobals(); act(() => useEditorStore.setState({ document: null })); });

describe('GeneralImageCanvasResult (ASK3)', () => {
  it('projects a document rectangle with the editor viewport', () => {
    expect(generalImageCanvasResultFrame({ zoom: 0.5, panX: 12, panY: -8 }, { width: 400, height: 300 })).toEqual({ left: 12, top: -8, width: 200, height: 150 });
  });

  it('draws the result over the photo inside the canvas area and follows pan and zoom', () => {
    show();
    const layer = workspace.querySelector<HTMLElement>('[data-general-image-canvas-result="candidate-1"]')!;
    expect(layer).not.toBeNull();
    // The layer itself never takes the pointer: the canvas underneath keeps working.
    expect(layer.className).toContain('pointer-events-none');
    const frame = layer.querySelector('img')!.parentElement!;
    expect(frame.style.left).toBe('30px'); expect(frame.style.top).toBe('40px');
    expect(frame.style.width).toBe('400px'); expect(frame.style.height).toBe('200px');
    act(() => useEditorStore.setState({ viewport: { zoom: 1, panX: 5, panY: 6 } }));
    expect(frame.style.left).toBe('5px'); expect(frame.style.width).toBe('200px');
  });

  it('reveals the result to the right of the slider, starting in the middle', () => {
    show();
    const image = screen.getByAltText(COPY.resultAlt);
    expect(image.style.clipPath).toBe('inset(0 0 0 50%)');
    fireEvent.change(screen.getByLabelText(COPY.slider), { target: { value: '20' } });
    expect(image.style.clipPath).toBe('inset(0 0 0 20%)');
  });

  it('offers Keep, Try Again with one-tap reasons, and Discard', () => {
    const { props } = show();
    expect(screen.getByText('Done.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Keep This Result' }));
    expect(props.onKeep).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('group', { name: COPY.reasons })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: COPY.tryAgain }));
    const reasons = screen.getByRole('group', { name: COPY.reasons });
    expect(within(reasons).getAllByRole('button').map(button => button.textContent)).toEqual(GENERAL_IMAGE_TRY_AGAIN_REASONS.map(reason => reason.label));
    fireEvent.click(within(reasons).getByRole('button', { name: GENERAL_IMAGE_TRY_AGAIN_REASONS[0]!.label }));
    expect(props.onTryAgain).toHaveBeenCalledExactlyOnceWith(GENERAL_IMAGE_TRY_AGAIN_REASONS[0]!.text);
    expect(screen.queryByRole('group', { name: COPY.reasons })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: COPY.discard }));
    expect(props.onDiscard).toHaveBeenCalledTimes(1);
  });

  it('has no Keep when the result may not be kept, and disables every action while busy', () => {
    show({ keepLabel: null, busy: true });
    expect(screen.queryByRole('button', { name: 'Keep This Result' })).toBeNull();
    expect(screen.getByRole('button', { name: COPY.tryAgain })).toHaveProperty('disabled', true);
    expect(screen.getByRole('button', { name: COPY.discard })).toHaveProperty('disabled', true);
  });

  it('is absent over a different document, a differently shaped one, or with no canvas area', () => {
    const { doc, view, props } = show();
    act(() => useEditorStore.setState({ document: createBlankDocument(200, 100, 'Other') }));
    expect(workspace.querySelector('[data-general-image-canvas-result]')).toBeNull();
    act(() => useEditorStore.setState({ document: { ...doc, width: 100, height: 100 } }));
    expect(workspace.querySelector('[data-general-image-canvas-result]')).toBeNull();
    act(() => useEditorStore.setState({ document: doc }));
    expect(workspace.querySelector('[data-general-image-canvas-result]')).not.toBeNull();
    view.unmount(); workspace.remove();
    render(<GeneralImageCanvasResult {...props} />);
    expect(document.querySelector('[data-general-image-canvas-result]')).toBeNull();
  });

  it('reports which result it draws over the photo, and null whenever it draws none', () => {
    const onPresentedChange = vi.fn();
    const { doc, view, props } = show({ onPresentedChange });
    expect(onPresentedChange).toHaveBeenLastCalledWith('candidate-1');
    act(() => useEditorStore.setState({ document: createBlankDocument(200, 100, 'Other') }));
    expect(onPresentedChange).toHaveBeenLastCalledWith(null);
    act(() => useEditorStore.setState({ document: doc }));
    expect(onPresentedChange).toHaveBeenLastCalledWith('candidate-1');
    view.rerender(<GeneralImageCanvasResult {...props} onPresentedChange={onPresentedChange} candidateId="candidate-2" />);
    expect(onPresentedChange).toHaveBeenLastCalledWith('candidate-2');
    view.unmount();
    expect(onPresentedChange).toHaveBeenLastCalledWith(null);
    // Without a canvas area there is nothing on the photo, so the panel is never told otherwise.
    workspace.remove();
    const absent = vi.fn();
    render(<GeneralImageCanvasResult {...props} onPresentedChange={absent} />);
    expect(absent).not.toHaveBeenCalledWith(expect.any(String));
  });

  describe('while the task is working (ASK4)', () => {
    it('names the step in plain words with the time left and a Stop, and draws the newest attempt over the photo', () => {
      const doc = createBlankDocument(200, 100, 'Product');
      act(() => useEditorStore.setState({ document: doc, viewport: { zoom: 1, panX: 10, panY: 20 } }));
      const onStop = vi.fn();
      const view = render(<GeneralImageCanvasProgress step="editing" deadlineAt={Date.now() + 125_000} latest={null} documentId={doc.id} onStop={onStop} />);
      const layer = workspace.querySelector<HTMLElement>('[data-general-image-canvas-progress="editing"]')!;
      expect(layer.className).toContain('pointer-events-none');
      expect(within(layer).getByRole('list', { name: COPY.steps }).textContent).toBe(`${COPY.step.planning}${COPY.step.editing}${COPY.step.checking}`);
      expect(within(layer).getByText(COPY.step.editing).getAttribute('aria-current')).toBe('step');
      expect(within(layer).getByText(/^2:0[0-5] left$/)).toBeTruthy();
      expect(layer.querySelector('img')).toBeNull();
      fireEvent.click(within(layer).getByRole('button', { name: COPY.stop }));
      expect(onStop).toHaveBeenCalledTimes(1);
      view.rerender(<GeneralImageCanvasProgress step="checking" deadlineAt={null} latest={{ id: 'candidate-2', number: 2, pixels }} documentId={doc.id} onStop={onStop} />);
      const attempt = screen.getByAltText(COPY.attemptAlt(2));
      expect(attempt.parentElement!.style.left).toBe('10px');
      expect(screen.getByText(COPY.attemptLabel(2))).toBeTruthy();
      // The person can look at their own photo at any time.
      fireEvent.click(screen.getByRole('button', { name: COPY.showPhoto }));
      expect(screen.queryByAltText(COPY.attemptAlt(2))).toBeNull();
      expect(screen.getByRole('button', { name: COPY.showAttempt })).toBeTruthy();
    });

    it('reports whether it is mounted over the photo', () => {
      const doc = createBlankDocument(200, 100, 'Product');
      act(() => useEditorStore.setState({ document: doc }));
      const onPresentedChange = vi.fn();
      const view = render(<GeneralImageCanvasProgress step="planning" deadlineAt={null} latest={null} documentId={doc.id} onStop={vi.fn()} onPresentedChange={onPresentedChange} />);
      expect(onPresentedChange).toHaveBeenLastCalledWith(true);
      view.rerender(<GeneralImageCanvasProgress step="planning" deadlineAt={null} latest={null} documentId="elsewhere" onStop={vi.fn()} onPresentedChange={onPresentedChange} />);
      expect(onPresentedChange).toHaveBeenLastCalledWith(false);
      view.rerender(<GeneralImageCanvasProgress step="planning" deadlineAt={null} latest={null} documentId={doc.id} onStop={vi.fn()} onPresentedChange={onPresentedChange} />);
      expect(onPresentedChange).toHaveBeenLastCalledWith(true);
      view.unmount();
      expect(onPresentedChange).toHaveBeenLastCalledWith(false);
    });

    it('is absent over a different document', () => {
      act(() => useEditorStore.setState({ document: createBlankDocument(200, 100, 'Other') }));
      render(<GeneralImageCanvasProgress step="planning" deadlineAt={null} latest={null} documentId="elsewhere" onStop={vi.fn()} />);
      expect(workspace.querySelector('[data-general-image-canvas-progress]')).toBeNull();
    });
  });
});
