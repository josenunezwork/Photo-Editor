// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';

import { AskCanvasStatus, askCanvasStatusStopVisibleV1 } from './AskCanvasStatus';
import { ASK_COPY } from './askCopy';

afterEach(cleanup);

const mount = (execution: CreativeAssignmentViewV1['execution']) => {
  const view = creativeAssignmentViewFixtureV1({ execution });
  const onInput = vi.fn();
  render(<AskCanvasStatus view={view} onInput={onInput} onRequestReview={vi.fn()} />);
  return { view, onInput };
};

describe('AskCanvasStatus working mark and Stop', () => {
  it('shows the working mark while a request runs and Stop sends one stop', () => {
    const { onInput } = mount('rendering');
    expect(document.querySelector('[data-ask-canvas-status-mark]')).not.toBeNull();
    const stop = screen.getByRole('button', { name: ASK_COPY.stop });
    fireEvent.click(stop);
    fireEvent.click(stop);
    expect(onInput).toHaveBeenCalledExactlyOnceWith({ type: 'stop' });
  });

  it('shows no mark and no Stop while idle', () => {
    const { view } = mount('idle');
    expect(document.querySelector('[data-ask-canvas-status-mark]')).toBeNull();
    expect(askCanvasStatusStopVisibleV1(view)).toBe(false);
    expect(screen.queryByRole('button', { name: ASK_COPY.stop })).toBeNull();
  });
});
