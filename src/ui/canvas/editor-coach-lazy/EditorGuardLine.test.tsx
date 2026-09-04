// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { EditorGuardLine, type EditorGuardLinePropsV1 } from './EditorGuardLine';
import {
  EDITOR_GUARD_COPY_V1,
  editorGuardApproveLabelV1,
  editorGuardStagedLineV1,
  editorGuardSuppressLabelV1,
} from './EditorGuardLine.copy';

function renderLine(overrides: Partial<EditorGuardLinePropsV1> = {}) {
  const props: EditorGuardLinePropsV1 = {
    statusText: 'Guard · Highlight clipping increased 2.4%.',
    ...overrides,
  };
  return render(<EditorGuardLine {...props} />);
}

describe('EditorGuardLine', () => {
  afterEach(() => { cleanup(); });

  it('states the measurement and the standing authority disclosure, with no control', () => {
    renderLine();
    expect(screen.getByText('Guard · Highlight clipping increased 2.4%.')).not.toBeNull();
    expect(screen.getByText(EDITOR_GUARD_COPY_V1.authorityDisclosure)).not.toBeNull();
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });

  it('is a labelled group, never role="alert"', () => {
    const { container } = renderLine();
    expect(screen.getByRole('group', { name: 'Guard' })).not.toBeNull();
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it('renders exactly one actionable control whose name states the commit', () => {
    renderLine({ offer: { commandLabel: 'Auto White Balance', staged: false } });
    const buttons = screen.getAllByRole('button');
    expect(buttons).toHaveLength(1);
    expect(buttons[0]?.textContent).toBe(editorGuardApproveLabelV1('Auto White Balance'));
    expect(screen.queryByRole('button', { name: /preview/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Keep/ })).toBeNull();
  });

  it('hover and focus both stage, and neither commits', () => {
    const onStage = vi.fn();
    const onCommit = vi.fn();
    renderLine({ offer: { commandLabel: 'Auto Contrast', staged: false }, onCommit, onStage });
    const approve = screen.getByRole('button', { name: editorGuardApproveLabelV1('Auto Contrast') });

    fireEvent.pointerEnter(approve);
    fireEvent.focus(approve);

    expect(onStage).toHaveBeenCalledTimes(2);
    expect(onCommit).not.toHaveBeenCalled();
  });

  it('a click before anything is staged auditions instead of resolving', () => {
    const onStage = vi.fn();
    const onCommit = vi.fn();
    renderLine({ offer: { commandLabel: 'Auto Contrast', staged: false }, onCommit, onStage });

    fireEvent.click(screen.getByRole('button', { name: editorGuardApproveLabelV1('Auto Contrast') }));

    expect(onStage).toHaveBeenCalledOnce();
    expect(onCommit).not.toHaveBeenCalled();
  });

  it('commits on a click once the candidate is staged', () => {
    const onCommit = vi.fn();
    renderLine({ offer: { commandLabel: 'Auto Contrast', staged: true }, onCommit });

    fireEvent.click(screen.getByRole('button', { name: editorGuardApproveLabelV1('Auto Contrast') }));

    expect(onCommit).toHaveBeenCalledOnce();
  });

  it('the first touch auditions and the second touch on the same control commits', () => {
    const onStage = vi.fn();
    const onCommit = vi.fn();
    const { rerender } = render(
      <EditorGuardLine
        offer={{ commandLabel: 'Auto White Balance', staged: false }}
        onCommit={onCommit}
        onStage={onStage}
        statusText="Guard · x"
      />,
    );
    const approve = () => screen.getByRole('button', { name: editorGuardApproveLabelV1('Auto White Balance') });

    fireEvent.pointerDown(approve(), { pointerType: 'touch' });
    fireEvent.click(approve());
    expect(onStage).toHaveBeenCalledOnce();
    expect(onCommit).not.toHaveBeenCalled();

    // The controller has now staged the candidate on the canvas.
    rerender(
      <EditorGuardLine
        offer={{ commandLabel: 'Auto White Balance', staged: true }}
        onCommit={onCommit}
        onStage={onStage}
        statusText="Guard · x"
      />,
    );
    fireEvent.pointerDown(approve(), { pointerType: 'touch' });
    fireEvent.click(approve());
    expect(onCommit).toHaveBeenCalledOnce();
  });

  it('shows the staged sentence and Back to Review only while staged', () => {
    const { rerender } = render(
      <EditorGuardLine offer={{ commandLabel: 'Auto Contrast', staged: false }} statusText="Guard · x" />,
    );
    expect(screen.queryByRole('button', { name: EDITOR_GUARD_COPY_V1.backToReview })).toBeNull();

    rerender(<EditorGuardLine offer={{ commandLabel: 'Auto Contrast', staged: true }} statusText="Guard · x" />);
    expect(screen.getByText(editorGuardStagedLineV1('Auto Contrast'))).not.toBeNull();
    expect(screen.getByRole('button', { name: EDITOR_GUARD_COPY_V1.backToReview })).not.toBeNull();
  });

  it('Escape returns the committed canvas only while a candidate is staged', () => {
    const onReturn = vi.fn();
    const { rerender } = render(
      <EditorGuardLine offer={{ commandLabel: 'Auto Contrast', staged: false }} onReturn={onReturn} statusText="Guard · x" />,
    );
    fireEvent.keyDown(screen.getByRole('group', { name: 'Guard' }), { key: 'Escape' });
    expect(onReturn).not.toHaveBeenCalled();

    rerender(
      <EditorGuardLine offer={{ commandLabel: 'Auto Contrast', staged: true }} onReturn={onReturn} statusText="Guard · x" />,
    );
    fireEvent.keyDown(screen.getByRole('group', { name: 'Guard' }), { key: 'Escape' });
    expect(onReturn).toHaveBeenCalledOnce();
  });

  it('ignores IME composition and key repeat', () => {
    const onReturn = vi.fn();
    renderLine({ offer: { commandLabel: 'Auto Contrast', staged: true }, onReturn });
    const group = screen.getByRole('group', { name: 'Guard' });

    fireEvent.keyDown(group, { isComposing: true, key: 'Escape' });
    fireEvent.keyDown(group, { key: 'Escape', repeat: true });
    fireEvent.keyDown(group, { key: 'Enter' });

    expect(onReturn).not.toHaveBeenCalled();
  });

  it('moving focus among the composite children does not return the committed canvas', () => {
    const onReturn = vi.fn();
    renderLine({
      offer: { commandLabel: 'Auto Contrast', staged: true },
      onReturn,
      suppressibleCode: 'zone-contrast-collapsed',
    });
    const approve = screen.getByRole('button', { name: editorGuardApproveLabelV1('Auto Contrast') });
    const suppress = screen.getByRole('button', { name: editorGuardSuppressLabelV1('zone-contrast-collapsed') });

    fireEvent.blur(approve, { relatedTarget: suppress });
    expect(onReturn).not.toHaveBeenCalled();

    fireEvent.blur(suppress, { relatedTarget: null });
    expect(onReturn).toHaveBeenCalledOnce();
  });

  it('suppression is a labelled button naming the condition, never a persona or a swipe', () => {
    const onSuppress = vi.fn();
    renderLine({ onSuppress, suppressibleCode: 'highlight-clipping-introduced' });
    const button = screen.getByRole('button', { name: 'Hide highlight clipping notices for 7 days' });

    fireEvent.click(button);
    expect(onSuppress).toHaveBeenCalledWith('highlight-clipping-introduced');
  });

  it('offers the clear-all control only while a suppression is live', () => {
    const onClearSuppressions = vi.fn();
    const { rerender } = render(<EditorGuardLine statusText="Guard · x" />);
    expect(screen.queryByRole('button', { name: EDITOR_GUARD_COPY_V1.clearSuppressions })).toBeNull();

    rerender(<EditorGuardLine onClearSuppressions={onClearSuppressions} statusText="Guard · x" suppressionsActive />);
    fireEvent.click(screen.getByRole('button', { name: EDITOR_GUARD_COPY_V1.clearSuppressions }));
    expect(onClearSuppressions).toHaveBeenCalledOnce();
  });

  it('a busy commit stops resolving without unmounting the control', () => {
    const onCommit = vi.fn();
    renderLine({ busy: true, offer: { commandLabel: 'Auto Contrast', staged: true }, onCommit });
    const approve = screen.getByRole('button', { name: editorGuardApproveLabelV1('Auto Contrast') });

    fireEvent.click(approve);
    expect(onCommit).not.toHaveBeenCalled();
    expect(approve.isConnected).toBe(true);
  });

  it('states a refusal as text rather than a disabled mystery button', () => {
    renderLine({ refusalText: EDITOR_GUARD_COPY_V1.noImprovement });
    expect(screen.getByText(EDITOR_GUARD_COPY_V1.noImprovement)).not.toBeNull();
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });
});
