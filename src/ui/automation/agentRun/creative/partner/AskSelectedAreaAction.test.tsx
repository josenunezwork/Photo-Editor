// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CreativePartnerCanvasSessionV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';
import { creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { AskSelectedAreaAction } from './AskSelectedAreaAction';
import { ASK_COPY } from './askCopy';
import { createBlankDocument } from '@/model/Document';
import { createSelectionFromMask } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import { act } from '@testing-library/react';

afterEach(cleanup);
function fixture(status = 'available', code = 'accepted', regionId: string | null = null) {
  const view = creativeAssignmentViewFixtureV1();
  const region = { regionId: 'selected' };
  const accept = vi.fn(async () => ({ code, region }));
  const session = { selectedArea: { getView: () => ({ status, regionId }), accept }, client: { getView: () => view } } as unknown as CreativePartnerCanvasSessionV1;
  const onInput = vi.fn();
  return { session, accept, region, view, onInput, isCurrent: () => true };
}
describe('Ask selection decision', () => {
  it('does nothing until the person clicks, then accepts with the latest context without keeping', async () => {
    const input = fixture();
    render(<AskSelectedAreaAction {...input} />);
    expect(input.accept).not.toHaveBeenCalled();
    expect(input.onInput).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.keepToSelectedArea }));
    await waitFor(() => expect(input.onInput).toHaveBeenCalledExactlyOnceWith({ type: 'accept-region', region: input.region, context: input.view.inputContext }));
  });
  it('does not offer an unavailable selection', () => {
    const input = fixture('none');
    render(<AskSelectedAreaAction {...input} />);
    expect(screen.queryByRole('button')).toBeNull();
    expect(input.accept).not.toHaveBeenCalled();
  });
  it('does not offer to constrain a draft that already uses the selection', () => {
    const input = fixture('available', 'accepted', 'selected');
    render(<AskSelectedAreaAction {...input} />);
    expect(screen.queryByRole('button', { name: ASK_COPY.keepToSelectedArea })).toBeNull();
    expect(input.accept).not.toHaveBeenCalled();
  });
  it('does not dispatch a refused acceptance', async () => {
    const input = fixture('available', 'refused');
    render(<AskSelectedAreaAction {...input} />);
    fireEvent.click(screen.getByRole('button'));
    await waitFor(() => expect(screen.getByRole('button').hasAttribute('disabled')).toBe(false));
    expect(input.onInput).not.toHaveBeenCalled();
  });
  it('drops an acceptance after its session changes', async () => {
    const input = fixture();
    let current = true;
    input.accept.mockImplementation(async () => { current = false; return { code: 'accepted', region: input.region }; });
    render(<AskSelectedAreaAction {...input} isCurrent={() => current} />);
    fireEvent.click(screen.getByRole('button'));
    await waitFor(() => expect(screen.getByRole('button').hasAttribute('disabled')).toBe(false));
    expect(input.onInput).not.toHaveBeenCalled();
  });
});

it('does not dispatch acceptance without a fresh input context', async () => {
  const input = fixture();
  input.session.client.getView = () => ({ ...input.view, inputContext: null });
  render(<AskSelectedAreaAction {...input} />);
  fireEvent.click(screen.getByRole('button'));
  await waitFor(() => expect(screen.getByRole('button').hasAttribute('disabled')).toBe(false));
  expect(input.accept).toHaveBeenCalledOnce();
  expect(input.onInput).not.toHaveBeenCalled();
});

describe('Ask selection decision beside the area chip', () => {
  it('does not offer a second chip for a selection that is already Ask\'s area', () => {
    const mask = new Float32Array(16); mask.fill(1, 0, 8);
    act(() => useEditorStore.setState({ document: { ...createBlankDocument(4, 4, 'Photo'), selection: createSelectionFromMask(4, 4, mask) } }));
    const input = fixture();
    render(<AskSelectedAreaAction {...input} />);
    expect(screen.queryByRole('button', { name: ASK_COPY.keepToSelectedArea })).toBeNull();
    act(() => useEditorStore.setState({ document: null }));
  });
});

describe('Ask selection refusals are spoken', () => {
  const lines: Array<[string, string]> = [
    ['busy', 'Ask is busy; try again in a moment.'],
    ['capacity', 'The selection is too large for Ask here.'],
    ['stale-frame', 'The selection changed; try again.'],
    ['stale-region', 'The selection changed; try again.'],
    ['needs-target', 'The selection changed; try again.'],
    ['something-new', "Couldn't use the selection. Try again."],
  ];
  it.each(lines)('shows a line for %s and clears on the next click', async (code, line) => {
    const input = fixture('available', code);
    render(<AskSelectedAreaAction {...input} />);
    fireEvent.click(screen.getByRole('button'));
    expect((await screen.findByRole('status')).textContent).toBe(line);
    expect(input.onInput).not.toHaveBeenCalled();
    input.accept.mockImplementation(async () => ({ code: 'accepted', region: input.region }));
    fireEvent.click(screen.getByRole('button'));
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
  });
  it('turns a rejected acceptance into the fallback line', async () => {
    const input = fixture();
    input.accept.mockImplementation(async () => { throw new Error('boom'); });
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    render(<AskSelectedAreaAction {...input} />);
    fireEvent.click(screen.getByRole('button'));
    expect((await screen.findByRole('status')).textContent).toBe("Couldn't use the selection. Try again.");
    await new Promise((r) => setTimeout(r, 10));
    process.off('unhandledRejection', unhandled);
    expect(unhandled).not.toHaveBeenCalled();
    expect(input.onInput).not.toHaveBeenCalled();
  });
});
