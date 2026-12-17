// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { CircleDot } from 'lucide-react';

import { StepRailV1 } from './ProjectRunAutomationPicker';
import { PROJECT_RUN_RAIL_COPY as C, projectRunRailV1 } from './projectRunAutomationCopy';

afterEach(cleanup);
const states = (input: Parameters<typeof projectRunRailV1>[0]) => projectRunRailV1(input).map(stage => `${stage.key}:${stage.state}`);

describe('project run rail (rec-rundesign)', () => {
  it('a recorded automation has no samples stage and starts at Check', () => {
    expect(states({ checked: 0, left: 10, ready: 0, held: 0, running: false })).toEqual(['check:ready', 'review:blocked', 'export:blocked']);
  });
  it('never marks Check done mid-run or after a stop, and never marks Export done', () => {
    expect(states({ checked: 3, left: 7, ready: 3, held: 0, running: true })).toEqual(['check:ready', 'review:blocked', 'export:blocked']);
    expect(states({ checked: 3, left: 7, ready: 3, held: 0, running: false })).toEqual(['check:needs', 'review:done', 'export:ready']);
    expect(states({ checked: 10, left: 0, ready: 8, held: 2, running: false })).toEqual(['check:done', 'review:needs', 'export:ready']);
    expect(states({ checked: 10, left: 0, ready: 0, held: 10, running: false })).toEqual(['check:done', 'review:needs', 'export:blocked']);
  });
  it('role methods: Check waits for approved samples', () => {
    expect(states({ samples: 'picking', checked: 0, left: 0, ready: 0, held: 0, running: false }))
      .toEqual(['samples:ready', 'check:blocked', 'review:blocked', 'export:blocked']);
    expect(states({ samples: 'approved', checked: 0, left: 0, ready: 0, held: 0, running: false })[0]).toBe('samples:done');
  });
  it('says the numbers in each stage name and tooltip, not by colour alone', () => {
    const rail = projectRunRailV1({ checked: 10, left: 0, ready: 8, held: 2, running: false });
    render(<StepRailV1 icons={{ samples: CircleDot, check: CircleDot, review: CircleDot, export: CircleDot }} label={C.label} stages={rail} />);
    expect(screen.getByRole('button', { name: 'Review: 2 held' }).getAttribute('title')).toBe('Review: 2 held');
    expect(screen.getByRole('button', { name: 'Export: 8 ready' })).toBeTruthy();
    expect(screen.getByRole('list', { name: C.label }).querySelectorAll('[data-rail-state="done"]')).toHaveLength(1);
  });
});
