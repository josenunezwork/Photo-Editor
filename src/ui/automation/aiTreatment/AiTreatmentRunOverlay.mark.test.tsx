// @vitest-environment jsdom
import { act, render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { AI_TREATMENT_PROGRESS_EVENT } from '@/lib/automation/project/aiTreatmentEvents';
import { AiTreatmentRunOverlay } from './AiTreatmentRunOverlay';

describe('AI work surfaces use the energy mark, not a border spinner', () => {
  it('shows the energy mark while an AI treatment run is working', () => {
    const { container } = render(<AiTreatmentRunOverlay />);
    act(() => {
      window.dispatchEvent(new CustomEvent(AI_TREATMENT_PROGRESS_EVENT, {
        detail: { version: 1, runId: 'r', stage: 'applying', goal: 'x', targetIndex: 1, targetCount: 4, targetName: 'x', message: 'Working.' },
      }));
    });
    const mark = container.querySelector('[data-energy-mark="working"]');
    expect(mark).not.toBeNull();
    expect(mark?.getAttribute('aria-hidden')).toBe('true');
    expect(container.querySelector('.animate-spin')).toBeNull();
  });
});
