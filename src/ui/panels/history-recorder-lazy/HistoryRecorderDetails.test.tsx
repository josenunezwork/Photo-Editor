// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { AutomationRecipeStep } from '@/lib/automation/recipe/recipeTypes';

import { HistoryRecorderDetails } from './HistoryRecorderDetails';
import { HISTORY_RECORDER_COPY as COPY } from './historyRecorderCopy';

afterEach(() => {
  cleanup();
});

describe('HistoryRecorderDetails', () => {
  it('renders structured fact rows without filling absent replay fields and keeps raw JSON behind a collapsed disclosure', () => {
    const steps: readonly AutomationRecipeStep[] = [
      {
        type: 'minted-adjustment-add',
        scope: 'document',
        op: 'exposure',
        params: { exposure: 0.35 },
      },
      {
        type: 'minted-layer-property',
        opacityBps: 4200,
      },
    ];

    const { container } = render(<HistoryRecorderDetails steps={steps} />);

    expect(screen.getByText('1. Add adjustment: exposure')).toBeTruthy();
    expect(screen.getByText(COPY.replayDocument)).toBeTruthy();
    expect(screen.getAllByText('exposure')).toHaveLength(2);
    expect(screen.getByText('0.35')).toBeTruthy();
    expect(screen.getByText(COPY.notStored)).toBeTruthy();

    expect(screen.getByText('2. Set layer properties')).toBeTruthy();
    expect(screen.getByText(COPY.replayLayer)).toBeTruthy();
    expect(screen.getByText('42%')).toBeTruthy();
    expect(screen.getAllByText(COPY.unchanged)).toHaveLength(2);

    const disclosures = container.querySelectorAll('details');
    expect(disclosures).toHaveLength(2);
    disclosures.forEach((el) => expect(el.hasAttribute('open')).toBe(false));
    expect(container.innerHTML).not.toContain('text-[10px]');
  });
});
