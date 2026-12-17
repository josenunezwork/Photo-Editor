// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { AskConversation } from './AskConversation';
import { AskTurnAgain } from './AskTurnActions';
import { ASK_TURN_ACTIONS_COPY } from './askTurnActionsCopy';

const nativeAnimate = Element.prototype.animate;
afterEach(() => { cleanup(); vi.unstubAllGlobals(); Element.prototype.animate = nativeAnimate; });

function stubReducedMotion(reduce: boolean): void {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: reduce && query.includes('reduce'), media: query,
    addEventListener: () => undefined, removeEventListener: () => undefined }));
}

/** A request row as the conversation draws it: the bubble and the action inside one row. */
function Row({ children }: Readonly<{ children: ReactNode }>) {
  return <div data-ask-turn-row="true"><p data-ask-turn-bubble="true">Make it warmer</p>{children}</div>;
}

describe('AskTurnAgain', () => {
  it('calls the reuse path with the message id and itself as the owner', () => {
    const onUseRequestAsDraft = vi.fn();
    render(<Row><AskTurnAgain messageId="r1" onUseRequestAsDraft={onUseRequestAsDraft} /></Row>);
    const button = screen.getByRole('button', { name: ASK_TURN_ACTIONS_COPY.again });
    expect(button.getAttribute('title')).toBe(ASK_TURN_ACTIONS_COPY.again);
    fireEvent.click(button);
    expect(onUseRequestAsDraft).toHaveBeenCalledWith('r1', button);
  });

  it('is disabled and described by the existing reason while reuse is refused', () => {
    const onUseRequestAsDraft = vi.fn();
    render(<><p id="reuse-reason">Finish typing first.</p><Row>
      <AskTurnAgain messageId="r1" onUseRequestAsDraft={onUseRequestAsDraft} disabledReason="Finish typing first." reasonId="reuse-reason" /></Row></>);
    const button = screen.getByRole('button', { name: ASK_TURN_ACTIONS_COPY.again });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(button.getAttribute('aria-describedby')).toBe('reuse-reason');
    fireEvent.click(button);
    expect(onUseRequestAsDraft).not.toHaveBeenCalled();
  });

  it('is not described by a reason while reuse is allowed', () => {
    render(<Row><AskTurnAgain messageId="r1" onUseRequestAsDraft={vi.fn()} reasonId="reuse-reason" /></Row>);
    expect(screen.getByRole('button', { name: ASK_TURN_ACTIONS_COPY.again }).hasAttribute('aria-describedby')).toBe(false);
  });

  it('dips the bubble once on press, and under reduced motion the spark stays still and nothing moves', () => {
    stubReducedMotion(false);
    const animate = vi.fn();
    Element.prototype.animate = animate as never;
    const moving = render(<Row><AskTurnAgain messageId="r1" onUseRequestAsDraft={vi.fn()} /></Row>);
    expect(document.querySelector('[data-ask-turn-action="again"] path:last-child')!.getAttribute('class')).toContain('rotate-45');
    fireEvent.click(screen.getByRole('button'));
    expect(animate).toHaveBeenCalledTimes(1);
    expect(animate.mock.instances[0]).toBe(document.querySelector('[data-ask-turn-bubble]'));
    moving.unmount();
    animate.mockClear();
    stubReducedMotion(true);
    render(<Row><AskTurnAgain messageId="r1" onUseRequestAsDraft={vi.fn()} /></Row>);
    expect(document.querySelector('[data-ask-turn-action="again"] path:last-child')!.hasAttribute('class')).toBe(false);
    fireEvent.click(screen.getByRole('button'));
    expect(animate).not.toHaveBeenCalled();
  });

  it('is absent on the latest request while it runs', () => {
    render(<AskConversation view={creativeAssignmentViewFixtureV1()} onUseRequestAsDraft={vi.fn()} working={{ line: 'Reading…', action: null }}
      messages={[{ id: 'r1', role: 'user', text: 'Make it warmer' }]} />);
    expect(screen.queryByRole('button', { name: ASK_TURN_ACTIONS_COPY.again })).toBeNull();
  });
});
