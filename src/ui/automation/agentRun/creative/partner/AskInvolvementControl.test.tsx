// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AskInvolvementControl, type AskInvolvementControlProps } from './AskInvolvementControl';
import { ASK_COPY, ASK_MODE_COPY, ASK_REFUSAL_COPY } from './askCopy';

afterEach(cleanup);

function props(overrides: Partial<AskInvolvementControlProps> = {}): AskInvolvementControlProps {
  return { involvement: { selected: 'collaborate', effective: 'collaborate', pending: null, revision: 0, qualified: ['collaborate'] },
    availability: { enabled: true }, onChange: vi.fn(), ...overrides };
}

describe('Ask involvement availability and meaning', () => {
  it('exposes no aspirational modes when the local pilot qualifies one behavior', () => {
    const input = props();
    render(<AskInvolvementControl {...input} />);
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.getByText(ASK_MODE_COPY.collaborate.label)).not.toBeNull();
    expect(screen.queryByText(ASK_MODE_COPY.guide.label)).toBeNull();
    expect(screen.queryByText(ASK_MODE_COPY['finish-draft'].label)).toBeNull();
    expect(input.onChange).not.toHaveBeenCalled();
  });

  it('shows selected versus pending mode and dispatches only a qualified explicit choice', () => {
    const input = props({ involvement: { selected: 'finish-draft', effective: 'collaborate', pending: 'finish-draft', revision: 2,
      qualified: ['guide', 'collaborate', 'finish-draft'] } });
    render(<AskInvolvementControl {...input} />);
    const select = screen.getByRole('combobox', { name: ASK_COPY.involvement });
    expect((select as HTMLSelectElement).value).toBe('finish-draft');
    expect(screen.getByText(`${ASK_COPY.pendingMode} ${ASK_COPY.finishMeaning}`)).not.toBeNull();
    fireEvent.change(select, { target: { value: 'guide' } });
    expect(input.onChange).toHaveBeenCalledExactlyOnceWith('guide');
    fireEvent.change(select, { target: { value: 'unqualified' } });
    expect(input.onChange).toHaveBeenCalledTimes(1);
  });

  it('explains unavailable mode changes and refuses synthetic selection while disabled', () => {
    const input = props({ involvement: { selected: 'collaborate', effective: 'collaborate', pending: null, revision: 0,
      qualified: ['guide', 'collaborate'] }, availability: { enabled: false, reason: 'busy' } });
    render(<AskInvolvementControl {...input} />);
    const select = screen.getByRole('combobox');
    expect((select as HTMLSelectElement).disabled).toBe(true);
    expect(screen.getByText(ASK_REFUSAL_COPY.busy)).not.toBeNull();
    fireEvent.change(select, { target: { value: 'guide' } });
    expect(input.onChange).not.toHaveBeenCalled();
  });
});
