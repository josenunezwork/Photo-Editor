// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ASK_CONTROL_CLASS, ASK_REFUSAL_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { BUTTON_DANGER_GHOST } from '@/ui/primitives/buttonStyles';
import { AskContextPanel } from './AskContextPanel';
import type { AskContextPanelProps } from './contextPresentationTypes';
import { contextManifestFixture, contextRecordFixture } from './contextUiFixtures';
import { CONTEXT_COPY as COPY } from './contextCopy';

afterEach(cleanup);
function props(): AskContextPanelProps {
  return { projectId: 'project-1', records: [contextRecordFixture()], includedManifest: contextManifestFixture(), consumedManifest: null,
    currentness: { enabled: true }, onInspect: vi.fn(), onSetIncluded: vi.fn(), onDelete: vi.fn(), onStartFresh: vi.fn(),
    onEditProjectBrief: vi.fn(), onReturnToConversation: vi.fn() };
}

describe('authoritative Context presentation', () => {
  it('draws Delete in the danger ghost and leaves Inspect and Remove From This Ask as Ask controls', () => {
    render(<AskContextPanel {...props()} />);
    expect(screen.getByRole('button', { name: new RegExp(`^${COPY.deleteSavedDirection} Soft amber$`) }).className).toBe(BUTTON_DANGER_GHOST);
    expect(screen.getByRole('button', { name: new RegExp(`^${COPY.inspect} Soft amber$`) }).className).toBe(ASK_CONTROL_CLASS);
    expect(screen.getByRole('button', { name: new RegExp(`^${COPY.remove} Soft amber$`) }).className).toBe(ASK_CONTROL_CLASS);
  });

  it('keeps saved, included and actually consumed meanings separate', () => {
    const input = props();
    const { rerender } = render(<AskContextPanel {...input} />);
    expect(screen.getByText(COPY.included)).not.toBeNull();
    expect(screen.getByText(COPY.notConsumed)).not.toBeNull();
    expect(input.onSetIncluded).not.toHaveBeenCalled();
    rerender(<AskContextPanel {...input} consumedManifest={contextManifestFixture()} />);
    expect(screen.getByText(COPY.notConsumed)).not.toBeNull();
    rerender(<AskContextPanel {...input} consumedManifest={contextManifestFixture()} consumedDependencies={[contextRecordFixture().dependency]} />);
    expect(screen.getByText(COPY.consumed)).not.toBeNull();
    rerender(<AskContextPanel {...input} consumedManifest={contextManifestFixture()} consumedDependencies={[{ ...contextRecordFixture().dependency, revision: 99 }]} />);
    expect(screen.getByText(COPY.notConsumed)).not.toBeNull();
    rerender(<AskContextPanel {...input} consumedManifest={{ ...contextManifestFixture(), lifecycleDigest: 'e'.repeat(64) }} consumedDependencies={[contextRecordFixture().dependency]} />);
    expect(screen.getByText(COPY.notConsumed)).not.toBeNull();
  });

  it('never labels another project or an earlier record revision as included', () => {
    const input = props();
    const { rerender } = render(<AskContextPanel {...input} includedManifest={{ ...contextManifestFixture(), projectId: 'other' }} />);
    expect(screen.getByText(COPY.notIncluded)).not.toBeNull();
    rerender(<AskContextPanel {...input} records={[{ ...contextRecordFixture(), dependency: { ...contextRecordFixture().dependency, revision: 3 } }]} />);
    expect(screen.getByText(COPY.notIncluded)).not.toBeNull();
  });

  it('removes assignment inclusion separately from durable deletion and reports no optimistic success', () => {
    const input = props();
    const { rerender } = render(<AskContextPanel {...input} />);
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${COPY.remove} Soft amber$`) }));
    expect(input.onSetIncluded).toHaveBeenCalledExactlyOnceWith(contextRecordFixture().dependency, false);
    expect(input.onDelete).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${COPY.deleteSavedDirection} Soft amber$`) }));
    expect(input.onDelete).toHaveBeenCalledExactlyOnceWith(contextRecordFixture().dependency);
    expect(screen.queryByText(COPY.deletedPreview.none)).toBeNull();
    rerender(<AskContextPanel {...input} operationStatus={<p role="status">{COPY.storageFailure['storage-unavailable']}</p>}
      currentness={{ enabled: false, reason: 'stale-context' }} />);
    expect(screen.getByText(COPY.storageFailure['storage-unavailable'])).not.toBeNull();
    expect(screen.getByText(COPY.notConsumed)).not.toBeNull();
    expect(screen.getByText(COPY.included)).not.toBeNull();
    expect((screen.getByRole('button', { name: new RegExp(`^${COPY.remove} Soft amber$`) }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('keeps missing references inspectable while obeying the resolver refusal', () => {
    const input = props();
    render(<AskContextPanel {...input} includedManifest={{ ...contextManifestFixture(), dependencies: [] }} records={[{ ...contextRecordFixture(), previewUrl: null,
      disposition: <p>{COPY.storageFailure['reference-unavailable']}</p>, include: { enabled: false, reason: 'stale-context' } }]} />);
    expect(screen.getByText(COPY.previewUnavailable)).not.toBeNull();
    expect(screen.getByText(COPY.storageFailure['reference-unavailable'])).not.toBeNull();
    expect(screen.getByText(ASK_REFUSAL_COPY['stale-context'])).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${COPY.inspect} Soft amber$`) }));
    expect(input.onInspect).toHaveBeenCalledExactlyOnceWith(contextRecordFixture().dependency);
  });

  it('allows host-approved omission of stale context without claiming current influence', () => {
    const input = props();
    render(<AskContextPanel {...input} currentness={{ enabled: false, reason: 'stale-context' }}
      startFreshAvailability={{ enabled: true }} consumedManifest={contextManifestFixture()} />);
    expect(screen.getByText(COPY.notConsumed)).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: COPY.fresh }));
    expect(input.onStartFresh).toHaveBeenCalledExactlyOnceWith(input.includedManifest);
  });

  it('start fresh sends the exact selected manifest and cannot delete saved records', () => {
    const input = props();
    const { rerender } = render(<AskContextPanel {...input} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.fresh }));
    expect(input.onStartFresh).toHaveBeenCalledExactlyOnceWith(input.includedManifest);
    expect(input.onDelete).not.toHaveBeenCalled();
    rerender(<AskContextPanel {...input} currentness={{ enabled: false, reason: 'stale-context' }} operationStatus={<p>{COPY.erased}</p>} />);
    expect(screen.getByText(COPY.erased)).not.toBeNull();
    expect((screen.getByRole('button', { name: COPY.fresh }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(COPY.notConsumed)).not.toBeNull();
  });
});
