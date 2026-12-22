// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GroupRunPhase } from '@/lib/automation/project/groupEngine';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { publishGroupEngineBoard, type GroupEngineBoardPublication } from './groupEngineBoard';
import { GROUP_ENGINE_BOARD_COPY, groupEngineSendDate } from './groupEngineBoardCopy';
import { GroupEngineBoardLine } from './GroupEngineBoardLine';

const openAgentWorkspace = vi.hoisted(() => vi.fn(() => true));
vi.mock('@/lib/shell/agentWorkspaceLayout', () => ({ openAgentWorkspace }));
const openHubProjectAskEntry = vi.hoisted(() => vi.fn((_available: boolean, _projectId: string) => true));
vi.mock('@/lib/shell/askEntryRouting', () => ({ openHubProjectAskEntry }));

afterEach(() => {
  act(() => publishGroupEngineBoard(null));
  cleanup();
  openAgentWorkspace.mockClear();
  openHubProjectAskEntry.mockClear();
  useEditorStore.setState({ hubOpen: false });
  useLibraryStore.setState(useLibraryStore.getInitialState(), true);
});

const publish = (overrides: Partial<GroupEngineBoardPublication> = {}) =>
  act(() => publishGroupEngineBoard({ projectId: 'project-1', jobId: 'job-1', phase: 'offered', count: 12, sent: 0, cameBack: 0, ...overrides }));

const line = () => document.querySelector('[data-group-engine-board]');

describe('GroupEngineBoardLine', () => {
  it('draws nothing, and reserves no space, without a live group or a record of one', () => {
    const { container } = render(<GroupEngineBoardLine projectId="project-1" jobId="job-1" />);
    expect(container.innerHTML).toBe('');
    publish({ projectId: 'project-2' });
    expect(container.innerHTML).toBe('');
    publish({ jobId: 'job-2' });
    expect(container.innerHTML).toBe('');
  });

  it.each<[GroupRunPhase, number, number, string, string]>([
    ['offered', 0, 0, '12 photos wait in Ask for your word.', 'Open Ask'],
    ['first-sending', 0, 0, 'Sending the first of 12 to the image engine', 'Open Ask'],
    ['first-sending', 1, 0, 'The image engine is working on the first of 12', 'Open Ask'],
    ['rest-sending', 7, 5, 'Sent 7 of 12 to the image engine · 5 back', 'Open Ask'],
    ['first-shown', 1, 1, 'The first of 12 is back. The rest wait for your word in Ask.', 'Open Ask'],
    ['stopped', 5, 3, 'The image engine stopped · 3 of 12 back', 'Open Ask'],
  ])('says where the group stands in %s (%i sent) and opens Ask', (phase, sent, cameBack, sentence, button) => {
    const onOpenAsk = vi.fn(() => true);
    const onOpenFirst = vi.fn();
    render(<GroupEngineBoardLine projectId="project-1" jobId="job-1" onOpenAsk={onOpenAsk} />);
    publish({ phase, sent, cameBack, onOpenFirst });
    expect(screen.getByRole('status').textContent).toBe(sentence);
    expect(line()!.getAttribute('data-group-engine-board')).toBe(phase);
    const buttons = screen.getAllByRole('button');
    expect(buttons.map(each => each.textContent)).toEqual([button]);
    expect(buttons[0]!.getAttribute('type')).toBe('button');
    fireEvent.click(buttons[0]!);
    expect(onOpenAsk).toHaveBeenCalledTimes(1);
    expect(onOpenFirst).not.toHaveBeenCalled();
    expect(openAgentWorkspace).not.toHaveBeenCalled();
  });

  it('opens the next result once the group is done, with Ask opened for it', () => {
    const onOpenAsk = vi.fn(() => true);
    const onOpenFirst = vi.fn();
    render(<GroupEngineBoardLine projectId="project-1" jobId="job-1" onOpenAsk={onOpenAsk} />);
    publish({ phase: 'done', cameBack: 12, onOpenFirst });
    expect(screen.getByRole('status').textContent).toBe('Made by the image engine · 12 of 12 left to keep');
    const buttons = screen.getAllByRole('button');
    expect(buttons.map(each => each.textContent)).toEqual(['Open the Next']);
    fireEvent.click(buttons[0]!);
    expect(onOpenFirst).toHaveBeenCalledTimes(1);
    expect(onOpenAsk).toHaveBeenCalledTimes(1);
  });

  it('counts down left to keep, ends cleanly with no button when all are kept, and shows not-kept counts quietly', () => {
    const onOpenFirst = vi.fn();
    render(<GroupEngineBoardLine projectId="project-1" jobId="job-1" />);
    publish({ phase: 'done', count: 5, cameBack: 5, kept: 2, leftToKeep: 3, notKept: 0, onOpenFirst });
    expect(screen.getByRole('status').textContent).toBe('Made by the image engine · 3 of 5 left to keep');
    expect(screen.getAllByRole('button').map(each => each.textContent)).toEqual(['Open the Next']);

    publish({ phase: 'done', count: 5, cameBack: 5, kept: 5, leftToKeep: 0, notKept: 0, onOpenFirst });
    expect(screen.getByRole('status').textContent).toBe('Made by the image engine · all 5 kept');
    expect(screen.queryByRole('button')).toBeNull();

    publish({ phase: 'done', count: 5, cameBack: 2, kept: 2, leftToKeep: 0, notKept: 3, onOpenFirst });
    expect(screen.getByRole('status').textContent).toBe('Made by the image engine · 2 kept · 3 not kept');
    expect(screen.queryByRole('button')).toBeNull();
    const status = screen.getByRole('status').parentElement!;
    expect(status.className).toContain('text-secondary');
    expect(status.className).not.toMatch(/warn|danger|error/i);
    const mark = line()!.querySelector('[data-ask-mark]')!;
    expect(mark.hasAttribute('data-ask-mark-live')).toBe(false);

    publish({ phase: 'done', count: 1, cameBack: 1, kept: 1, leftToKeep: 0, notKept: 0, onOpenFirst });
    expect(screen.getByRole('status').textContent).toBe('Made by the image engine · 1 kept');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('falls back to Open Ask when a done group gives no way to open the next', () => {
    render(<GroupEngineBoardLine projectId="project-1" jobId="job-1" />);
    publish({ phase: 'done', count: 1, cameBack: 1 });
    expect(screen.getByRole('status').textContent).toBe('Made by the image engine · 1 left to keep');
    fireEvent.click(screen.getByRole('button', { name: 'Open Ask' }));
    expect(openAgentWorkspace).toHaveBeenCalledTimes(1);
  });

  it('uses the singular for one photo and for one other photo', () => {
    render(<GroupEngineBoardLine projectId="project-1" jobId="job-1" />);
    publish({ count: 1 });
    expect(screen.getByRole('status').textContent).toBe('1 photo waits in Ask for your word.');
    publish({ phase: 'first-shown', count: 2, cameBack: 1 });
    expect(screen.getByRole('status').textContent).toBe('The first of 2 is back. The other one waits for your word in Ask.');
  });

  it('shows the record of an earlier send, with no button, only while no group is live', () => {
    const at = new Date(2026, 11, 17, 10).getTime();
    const when = groupEngineSendDate(at, at);
    expect(when).toMatch(/17/);
    expect(when).not.toMatch(/2026/);
    render(<GroupEngineBoardLine projectId="project-1" jobId="job-1" lastSend={{ count: 12, at, spentMicros: 840_000 }} />);
    expect(screen.getByRole('status').textContent).toBe(`Sent 12 photos to the image engine on ${when!} · up to $0.84 spent (may include charges not yet confirmed)`);
    expect(line()!.getAttribute('data-group-engine-board')).toBe('last-send');
    expect(screen.queryByRole('button')).toBeNull();
    publish({ phase: 'rest-sending', sent: 7, cameBack: 5 });
    expect(screen.getByRole('status').textContent).toBe('Sent 7 of 12 to the image engine · 5 back');
    expect(screen.getAllByRole('button')).toHaveLength(1);
  });

  it('leaves out what the record does not hold', () => {
    expect(GROUP_ENGINE_BOARD_COPY.lastSend(1, null, null)).toBe('Sent 1 photo to the image engine');
    expect(GROUP_ENGINE_BOARD_COPY.lastSend(3, '17 Dec', null)).toBe('Sent 3 photos to the image engine on 17 Dec');
    expect(GROUP_ENGINE_BOARD_COPY.lastSend(1, '17 Dec', 50_000)).toBe('Sent 1 photo to the image engine on 17 Dec · up to $0.05 spent (may include charges not yet confirmed)');
    expect(groupEngineSendDate(Number.NaN)).toBeNull();
    const lastYear = new Date(2025, 11, 17, 10).getTime();
    expect(groupEngineSendDate(lastYear, new Date(2026, 0, 2).getTime())).toMatch(/2025/);
  });

  it.each<[GroupRunPhase | 'last-send', boolean]>([
    ['offered', false],
    ['first-sending', true],
    ['first-shown', false],
    ['rest-sending', true],
    ['done', false],
    ['stopped', false],
    ['last-send', false],
  ])('the mark is alive only while photos are with the image engine: %s', (phase, working) => {
    render(<GroupEngineBoardLine projectId="project-1" jobId="job-1" lastSend={{ count: 12, at: 0, spentMicros: null }} />);
    if (phase !== 'last-send') publish({ phase, sent: 1, cameBack: 1 });
    expect(line()!.getAttribute('data-group-engine-board')).toBe(phase);
    const marks = line()!.querySelectorAll('[data-ask-mark]');
    expect(marks).toHaveLength(1);
    expect(marks[0]!.parentElement!.querySelector(':scope > [role="status"]')).not.toBeNull();
    expect(marks[0]!.getAttribute('aria-hidden')).toBe('true');
    expect(marks[0]!.hasAttribute('data-ask-mark-live')).toBe(working);
    expect(marks[0]!.getAttribute('data-ask-mark-working')).toBe(working ? 'true' : null);
  });

  it('arrives once: the line rises in when it first appears and is the same line as the group moves on', () => {
    render(<GroupEngineBoardLine projectId="project-1" jobId="job-1" />);
    publish({ phase: 'first-sending', sent: 1 });
    const first = line()!;
    expect(first.className.split(' ')).toContain('mo-reveal');
    publish({ phase: 'rest-sending', sent: 7, cameBack: 5 });
    publish({ phase: 'done', cameBack: 12 });
    expect(line()).toBe(first);
  });

  it('never offers a second place to approve or send', () => {
    const phases: readonly GroupRunPhase[] = ['offered', 'first-sending', 'first-shown', 'rest-sending', 'done', 'stopped'];
    render(<GroupEngineBoardLine projectId="project-1" jobId="job-1" lastSend={{ count: 12, at: 0, spentMicros: null }} />);
    for (const phase of phases) {
      publish({ phase, cameBack: 1, onOpenFirst: () => undefined, onStop: () => undefined });
      for (const button of screen.getAllByRole('button')) expect(['Open Ask', 'Open the Next', 'Stop', 'Stop the Rest']).toContain(button.textContent);
    }
  });

  it.each<[GroupRunPhase, string, 'person' | 'not-right']>([
    ['first-sending', 'Stop', 'person'],
    ['rest-sending', 'Stop the Rest', 'not-right'],
  ])('while photos are with the image engine (%s) the line has the card\'s %s beside Open Ask; it goes once the run stopped', (phase, label, cause) => {
    const onStop = vi.fn();
    render(<GroupEngineBoardLine projectId="project-1" jobId="job-1" onOpenAsk={() => true} />);
    publish({ phase, sent: 3, cameBack: 2, onStop });
    expect(screen.getAllByRole('button').map(each => each.textContent)).toEqual(['Open Ask', label]);
    fireEvent.click(screen.getByRole('button', { name: label }));
    expect(onStop.mock.calls).toEqual([[cause]]);
    publish({ phase: 'stopped', sent: 3, cameBack: 2, onStop });
    expect(screen.getByRole('status').textContent).toBe('The image engine stopped · 2 of 12 back');
    expect(screen.getAllByRole('button').map(each => each.textContent)).toEqual(['Open Ask']);
    expect(onStop).toHaveBeenCalledTimes(1);
  });

  it.each<GroupRunPhase>(['offered', 'first-shown', 'done', 'stopped'])('has no Stop when no photo is with the image engine: %s', phase => {
    render(<GroupEngineBoardLine projectId="project-1" jobId="job-1" onOpenAsk={() => true} />);
    publish({ phase, cameBack: 1, onStop: vi.fn() });
    expect(screen.queryByRole('button', { name: /^Stop/ })).toBeNull();
  });

  it('with the hub on this project\'s page, Open Ask seats Ask beside it as the hub\'s Ask chip does', () => {
    act(() => {
      useLibraryStore.getState().setHubSection('projects');
      useLibraryStore.getState().selectHubProject('project-1');
      useEditorStore.setState({ hubOpen: true });
    });
    render(<GroupEngineBoardLine projectId="project-1" jobId="job-1" />);
    publish({ phase: 'rest-sending', sent: 3, cameBack: 2 });
    fireEvent.click(screen.getByRole('button', { name: 'Open Ask' }));
    expect(openHubProjectAskEntry.mock.calls).toEqual([[true, 'project-1']]);
    expect(openAgentWorkspace).not.toHaveBeenCalled();
  });
});
