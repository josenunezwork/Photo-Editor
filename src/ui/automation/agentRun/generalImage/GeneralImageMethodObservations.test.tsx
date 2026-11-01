// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GeneralImageMethodLearningObservation } from '@/lib/automation/generalImage/methodLearning';
import { GeneralImageMethodObservations } from './GeneralImageMethodObservations';
import { GENERAL_IMAGE_METHOD_LEARNING_COPY as COPY } from './generalImageMethodLearningCopy';

afterEach(cleanup);
const observation: GeneralImageMethodLearningObservation = { methodId: 'method-1', contentDigest: 'a'.repeat(64), outcome: 'failed-here', reason: 'critic-rejected', reviewBasis: 'routine', conditions: { artifactKind: 'python', referenceCount: 1, targetMode: 'region', protectedArea: true }, summary: '<img src=x onerror=alert(1)> Keep the old shadow.' };

describe('General Image method observation presentation', () => {
  it('keeps summaries inert and displays advisory, privacy and retention limits', () => {
    render(<GeneralImageMethodObservations observations={[observation]} disabled={false} />);
    expect(screen.getByText(observation.summary!)).toBeTruthy();
    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.getByText(COPY.advisory)).toBeTruthy();
    expect(screen.getByText(COPY.privacy)).toBeTruthy();
    expect(screen.getByText(COPY.policy)).toBeTruthy();
    expect(screen.getByText(COPY.outcome['failed-here'])).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it.each(['routine', 'expert', 'human', 'none'] as const)('labels the recorded %s review basis without qualification claims', reviewBasis => {
    render(<GeneralImageMethodObservations observations={[{ ...observation, reviewBasis }]} disabled={false} />);
    expect(screen.getByText(`${COPY.reviewBasis[reviewBasis]} · ${COPY.reason[observation.reason]}`)).toBeTruthy();
  });

  it('does not retain automatically and disables explicit gestures while fenced', () => {
    const retain = vi.fn();
    const remove = vi.fn();
    const { rerender } = render(<GeneralImageMethodObservations observations={[observation]} disabled onRetain={retain} onRemove={remove} />);
    expect(retain).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText(COPY.inspect));
    fireEvent.click(screen.getByRole('button', { name: COPY.retain }));
    fireEvent.click(screen.getByRole('button', { name: COPY.remove }));
    expect(retain).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    rerender(<GeneralImageMethodObservations observations={[observation]} disabled={false} onRetain={retain} onRemove={remove} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.retain }));
    expect(retain).toHaveBeenCalledWith(observation);
    expect(remove).not.toHaveBeenCalled();
  });
});
