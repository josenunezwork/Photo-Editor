// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

import { TooltipProvider } from '@/ui/primitives';
import { SELECTION_REFINEMENT_COPY as COPY } from '@/ui/canvas/selectionRefinementCopy';
import type { SelectionAdjustKind } from '@/lib/selection/selectionAdjust';
import {
  SelectionAdjustDialog,
  SELECTION_ADJUST_SAVE_EMPTY_REASON,
  SELECTION_ADJUST_SAVE_REVIEW_REASON,
  SELECTION_ADJUST_ZERO_RADIUS_REASON,
} from './SelectionAdjustDialog';

afterEach(cleanup);

const KINDS: SelectionAdjustKind[] = ['feather', 'grow', 'shrink', 'border'];
const BOUNDS = { x: 10, y: 10, w: 100, h: 80 };

function renderDialog(kind: SelectionAdjustKind, radius: number, extra: { compact?: { ready: boolean; bounds?: typeof BOUNDS | null } } = {}) {
  const onSubmit = vi.fn();
  const onSave = vi.fn();
  const refinement = extra.compact ? {
    name: 'Selection', message: null, ready: extra.compact.ready, feather: 0, hasSelection: true,
    onReview: vi.fn(), onSave, onKindChange: vi.fn(),
  } : undefined;
  render(
    <TooltipProvider>
      <SelectionAdjustDialog
        documentHeight={768}
        documentWidth={1024}
        kind={kind}
        onOpenChange={vi.fn()}
        onRadiusChange={vi.fn()}
        onSubmit={onSubmit}
        open
        radius={radius}
        selectionBounds={extra.compact && extra.compact.bounds !== undefined ? extra.compact.bounds : BOUNDS}
        refinement={refinement}
      />
    </TooltipProvider> as ReactNode,
  );
  return { onSubmit, onSave };
}

function applyButton(): HTMLButtonElement {
  return screen.getByRole('button', { name: COPY.apply }) as HTMLButtonElement;
}

describe('Selection adjust dialog at radius 0', () => {
  for (const kind of KINDS) {
    it(`${kind}: radius 0 turns Apply off with a visible reason and never submits`, () => {
      const { onSubmit } = renderDialog(kind, 0);
      const apply = applyButton();
      expect(apply.getAttribute('aria-disabled')).toBe('true');
      expect(apply.getAttribute('title')).toBe(SELECTION_ADJUST_ZERO_RADIUS_REASON);
      expect(screen.getAllByText(SELECTION_ADJUST_ZERO_RADIUS_REASON).length).toBeGreaterThan(0);
      fireEvent.click(apply);
      fireEvent.submit(apply.closest('form')!);
      expect(onSubmit).not.toHaveBeenCalled();
    });

    it(`${kind}: radius 1 keeps Apply on`, () => {
      const { onSubmit } = renderDialog(kind, 1);
      const apply = applyButton();
      expect(apply.getAttribute('aria-disabled')).toBeNull();
      expect(apply.disabled).toBe(false);
      expect(screen.queryByText(SELECTION_ADJUST_ZERO_RADIUS_REASON)).toBeNull();
      fireEvent.click(apply);
      expect(onSubmit).toHaveBeenCalledTimes(1);
    });

    it(`${kind}: compact Apply at radius 0 is off with a visible reason`, () => {
      const { onSubmit } = renderDialog(kind, 0, { compact: { ready: true } });
      const apply = applyButton();
      expect(apply.getAttribute('aria-disabled')).toBe('true');
      const reason = screen.getByText(SELECTION_ADJUST_ZERO_RADIUS_REASON);
      expect(apply.getAttribute('aria-describedby')).toBe(reason.id);
      fireEvent.click(apply);
      expect(onSubmit).not.toHaveBeenCalled();
    });

    it(`${kind}: compact Apply at radius 1 submits`, () => {
      const { onSubmit } = renderDialog(kind, 1, { compact: { ready: true } });
      expect(applyButton().getAttribute('aria-disabled')).toBeNull();
      expect(screen.queryByText(SELECTION_ADJUST_ZERO_RADIUS_REASON)).toBeNull();
      fireEvent.click(applyButton());
      expect(onSubmit).toHaveBeenCalledTimes(1);
    });
  }

  it('rounds like the guide: 0.4 is off, 0.6 is on', () => {
    renderDialog('border', 0.4);
    expect(applyButton().getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByText('Empty selection')).toBeTruthy();
    cleanup();
    renderDialog('border', 0.6);
    expect(applyButton().getAttribute('aria-disabled')).toBeNull();
  });
});

describe('compact Save reason', () => {
  function saveButton(): HTMLButtonElement {
    return screen.getByRole('button', { name: COPY.save }) as HTMLButtonElement;
  }

  it('before review, Save is off and says to review first', () => {
    renderDialog('grow', 2, { compact: { ready: false } });
    const save = saveButton();
    expect(save.getAttribute('aria-disabled')).toBe('true');
    expect(save.getAttribute('aria-describedby')).toBe(screen.getByText(SELECTION_ADJUST_SAVE_REVIEW_REASON).id);
  });

  it('with no selection bounds, Save is off and says there is nothing to save', () => {
    renderDialog('grow', 2, { compact: { ready: true, bounds: null } });
    expect(saveButton().getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByText(SELECTION_ADJUST_SAVE_EMPTY_REASON)).toBeTruthy();
  });

  it('when reviewed with a selection, Save is on with no reason', () => {
    const { onSave } = renderDialog('grow', 2, { compact: { ready: true } });
    const save = saveButton();
    expect(save.getAttribute('aria-disabled')).toBeNull();
    expect(save.getAttribute('aria-describedby')).toBeNull();
    expect(screen.queryByText(SELECTION_ADJUST_SAVE_REVIEW_REASON)).toBeNull();
    fireEvent.click(save);
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it('uses segmented adjustment controls, a filled primary Apply, and a quiet Save in compact mode', () => {
    renderDialog('shrink', 8, { compact: { ready: true } });
    const group = screen.getByRole('group', { name: COPY.operation });
    expect(group.querySelectorAll('button[aria-pressed="true"]').length).toBe(1);
    expect(group.querySelector('button[aria-pressed="true"]')?.textContent).toBe(COPY.operations.shrink);
    expect(applyButton().className).toContain('bg-action');
    expect(saveButton().className).not.toContain('bg-action');
    expect(saveButton().className).not.toContain('border-border');
  });
});
