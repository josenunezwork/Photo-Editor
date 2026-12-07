// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { AskExperience } from './AskExperience';
import { ASK_IMAGE_ROUTE_BLOCKED_COPY, ASK_IMAGE_STARTERS } from './askCopy';

afterEach(cleanup);

function mount(extra: { imageRouteAvailable?: boolean; imageRouteNote?: string | null }) {
  return render(<AskExperience view={creativeAssignmentViewFixtureV1({ brief: null })} draft={{ text: '', context: null }} onDraftChange={vi.fn()} onInput={vi.fn()}
    onKeep={vi.fn()} presentation="column" activeBody="conversation" onBodyChange={vi.fn()} onShowEditorPanels={vi.fn()} onRequestReview={vi.fn()}
    onSendToEngine={vi.fn()} onOpenEngineStarter={vi.fn()} {...extra} />);
}

describe('Ask route offer reason line', () => {
  const reasons = Object.entries(ASK_IMAGE_ROUTE_BLOCKED_COPY).flatMap(([blocker, note]): [string, string][] => note === null ? [] : [[blocker, note]]);

  it.each(reasons)('shows %s as one plain line and no Place in a Scene or Remove button', (_blocker, note) => {
    mount({ imageRouteAvailable: false, imageRouteNote: note });
    const lines = document.querySelectorAll('[data-ask-engine-note]');
    expect(lines).toHaveLength(1);
    expect(lines[0]!.textContent).toBe(note);
    for (const starter of ASK_IMAGE_STARTERS) expect(screen.queryByRole('button', { name: starter.label })).toBeNull();
  });

  it('shows the buttons and no reason line when the route can run, and nothing when the engine is unknown', () => {
    const open = mount({ imageRouteAvailable: true, imageRouteNote: reasons[0]![1] });
    expect(document.querySelector('[data-ask-engine-note]')).toBeNull();
    for (const starter of ASK_IMAGE_STARTERS) expect(screen.getByRole('button', { name: starter.label })).toBeTruthy();
    open.unmount();
    mount({ imageRouteAvailable: false, imageRouteNote: ASK_IMAGE_ROUTE_BLOCKED_COPY.unknown });
    expect(document.querySelector('[data-ask-engine-note]')).toBeNull();
  });
});
