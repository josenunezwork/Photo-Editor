// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isContextForgetKey, readContextForget } from '@/lib/automation/project/context/contextForgetStore';
import { recordContextNote } from '@/lib/automation/project/context/contextNotesStore';
import { writeContextPreselect } from '@/lib/automation/project/context/contextPreselectSetting';
import { MIN_PHOTOS_TO_RELAX, MIN_RUNS_TO_RELAX } from '@/lib/automation/project/context/projectInference';
import type { AutomationJobItem, AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { ProjectMethodCandidateRecord } from '@/lib/automation/project/jobs/projectMethodTypes';
import { MAX_LEARNED_LOOKS, ProjectContextLearnedPanel, type ProjectContextLearnedLook } from './ProjectContextLearnedPanel';
import { PROJECT_CONTEXT_LEARNED_COPY as COPY } from './projectContextLearnedCopy';
import type { ProjectContextSourceDeps } from './projectContextSources';

afterEach(() => { cleanup(); localStorage.clear(); vi.restoreAllMocks(); });

const project = { id: 'learned-project', createdAt: 90, documents: [] };
const LOOK = 'look-a';
const SIZE_LINE = 'Kept their size: you chose Keep Size for 3 photos held for size in the last 2 runs.';

const job = (id: string, recipeId: string): AutomationJobRecord => ({ id, plan: { kind: 'project-method-v1', recipeId,
  target: { kind: 'project', projectId: project.id }, projectMethod: { projectCreatedAt: project.createdAt } } }) as unknown as AutomationJobRecord;
const ready = (jobId: string, ordinal: number, endedAt: number) => ({
  jobId, ordinal, documentRefId: `${jobId}-${ordinal}`, status: 'succeeded', startedAt: 1, endedAt, exportCount: 0, skipReason: null,
  methodResult: { candidateId: `method:${jobId}:${ordinal}`, payloadDigest: 'd', storageBytes: 1, executionJson: '{}' },
}) as unknown as AutomationJobItem;

/** A counting fake database: Look A has three Keep Size choices across two runs; other Looks have none. */
function fakeSources() {
  const jobs = [job('job-1', LOOK), job('job-2', LOOK)];
  const items: Record<string, AutomationJobItem[]> = { 'job-1': [ready('job-1', 0, 30), ready('job-1', 1, 40)], 'job-2': [ready('job-2', 0, 60)] };
  const counts = { list: 0, listItems: 0 };
  let gate: Promise<void> | null = null;
  let failList = false;
  const sources: Omit<ProjectContextSourceDeps, 'signal'> = {
    database: {
      list: async () => {
        counts.list++;
        if (gate) await gate;
        if (failList) throw new Error('database closed');
        return { jobs: [...jobs], corruptCount: 0 };
      },
      listItems: async (jobId: string) => { counts.listItems++; return { items: items[jobId] ?? [], corruptCount: 0 }; },
      readMethodCandidate: async () => ({ reviewOverride: 'keep-size', receipt: {} }) as unknown as ProjectMethodCandidateRecord,
    },
    decisions: { loadProjectHistory: () => ({ ok: true, records: [] }) },
    loadFixes: () => ({ ok: true, fixes: [] }),
    reviewLedger: () => new Map(),
  };
  return {
    sources, counts, jobs, items,
    hold: () => { let release = () => {}; gate = new Promise(resolve => { release = resolve; }); return () => { gate = null; release(); }; },
    fail: () => { failList = true; },
  };
}

const looks: ProjectContextLearnedLook[] = [
  { lookId: 'look-b', name: 'Plain Look', savedAt: 5 },
  { lookId: LOOK, name: 'Shop Look', savedAt: 10 },
];
const toggle = () => screen.getByRole('button', { name: COPY.title });

describe('ProjectContextLearnedPanel', () => {
  it('starts collapsed and reads nothing until opened', () => {
    const fake = fakeSources();
    render(<ProjectContextLearnedPanel looks={looks} now={() => 1000} project={project} sources={fake.sources} />);
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    expect(fake.counts.list).toBe(0);
    expect(screen.queryByText(SIZE_LINE, { exact: false })).toBeNull();
  });

  it('lists what each Look learned with a Forget button, newest Look first', async () => {
    const fake = fakeSources();
    render(<ProjectContextLearnedPanel looks={looks} now={() => 1000} project={project} sources={fake.sources} />);
    fireEvent.click(toggle());
    expect(toggle().getAttribute('aria-expanded')).toBe('true');
    await screen.findByText(SIZE_LINE, { exact: false });
    const line = document.querySelector('[data-project-context-learned-line="source-enlargement-required"]')!;
    expect(line.textContent).toContain('Shop Look');
    expect(screen.getAllByRole('button', { name: /^Forget what/ })).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Forget what Shop Look learned about size' })).toBeTruthy();
    expect(fake.counts.list).toBe(2);
  });

  it(`reads at most ${MAX_LEARNED_LOOKS} Looks`, async () => {
    const fake = fakeSources();
    const many = Array.from({ length: MAX_LEARNED_LOOKS + 3 }, (_, i) => ({ lookId: `l${i}`, name: `Look ${i}`, savedAt: i }));
    render(<ProjectContextLearnedPanel looks={many} now={() => 1000} project={project} sources={fake.sources} />);
    fireEvent.click(toggle());
    await screen.findByText(COPY.empty);
    expect(fake.counts.list).toBe(MAX_LEARNED_LOOKS);
  });

  it('says how much it takes to learn when nothing is learned yet', async () => {
    const fake = fakeSources();
    render(<ProjectContextLearnedPanel looks={[looks[0]!]} now={() => 1000} project={project} sources={fake.sources} />);
    fireEvent.click(toggle());
    await screen.findByText(COPY.empty);
    expect(COPY.empty).toContain(`${MIN_PHOTOS_TO_RELAX} photos across ${MIN_RUNS_TO_RELAX} runs`);
    expect(COPY.empty).toBe('Nothing learned yet. When you make the same choice for 3 photos across 2 runs, it shows here.');
  });

  it('shows a plain failure line when reading fails, and never throws', async () => {
    const fake = fakeSources();
    fake.fail();
    render(<ProjectContextLearnedPanel looks={looks} now={() => 1000} project={project} sources={fake.sources} />);
    fireEvent.click(toggle());
    await screen.findByText(COPY.failed);
  });

  it('stops reading when closed', async () => {
    const fake = fakeSources();
    const release = fake.hold();
    render(<ProjectContextLearnedPanel looks={looks} now={() => 1000} project={project} sources={fake.sources} />);
    fireEvent.click(toggle());
    await waitFor(() => expect(fake.counts.list).toBe(1));
    fireEvent.click(toggle());
    release();
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(fake.counts.listItems).toBe(0);
    expect(fake.counts.list).toBe(1);
  });

  it('Forget removes the line, says so, writes only the forget key, and a later choice re-teaches it', async () => {
    const fake = fakeSources();
    // Other stores the person's choices live in: they must be byte-identical after Forget.
    recordContextNote(project.id, { jobId: 'job-2', ordinal: 0, holdReason: 'source-enlargement-required', wouldApply: 'keep-size',
      why: { sentence: 's', evidence: { outcome: 'keep-size', reason: 'source-enlargement-required', photos: 3, runs: 2 } } }, 70);
    writeContextPreselect(project.id, true, 70);
    localStorage.setItem('gimpshop.projectReviewLedger.v1:["learned-project","job-1"]', '{"v":1,"entries":[]}');
    localStorage.setItem('gimpshop.projectMethodGroupDecisions.v1:learned-project', '[{"jobId":"job-1"}]');
    localStorage.setItem('gimpshop.projectMethodFixes.v1:learned-project', '[{"jobId":"job-1"}]');
    const snapshot = () => Object.fromEntries(Object.keys(localStorage).filter(key => !isContextForgetKey(key, project.id))
      .map(key => [key, localStorage.getItem(key)]));
    const before = snapshot();
    const removeItem = vi.spyOn(localStorage, 'removeItem');
    let clock = 1000;
    render(<ProjectContextLearnedPanel looks={looks} now={() => clock} project={project} sources={fake.sources} />);
    fireEvent.click(toggle());
    fireEvent.click(await screen.findByRole('button', { name: 'Forget what Shop Look learned about size' }));
    await screen.findByText(COPY.forgotten('size'));
    expect(COPY.forgotten('size')).toBe('Forgotten. Your earlier choices for size no longer count from the next run.');
    await waitFor(() => expect(fake.counts.list).toBe(3));
    expect(screen.queryByText(SIZE_LINE, { exact: false })).toBeNull();
    expect(readContextForget(project.id)).toEqual([{ lookId: LOOK, reason: 'source-enlargement-required', at: 1000 }]);
    expect(snapshot()).toEqual(before);
    expect(removeItem).not.toHaveBeenCalled();

    // The person keeps choosing Keep Size after Forget: three newer choices across two runs teach it again.
    fake.jobs.push(job('job-3', LOOK), job('job-4', LOOK));
    fake.items['job-3'] = [ready('job-3', 0, 1100), ready('job-3', 1, 1101)];
    fake.items['job-4'] = [ready('job-4', 0, 1102)];
    clock = 2000;
    fireEvent.click(toggle());
    fireEvent.click(toggle());
    await screen.findByText(SIZE_LINE, { exact: false });
  });

  it('keeps the line and says so when storage refuses the Forget', async () => {
    const fake = fakeSources();
    render(<ProjectContextLearnedPanel looks={looks} now={() => 1000} project={project} sources={fake.sources} />);
    fireEvent.click(toggle());
    const forget = await screen.findByRole('button', { name: 'Forget what Shop Look learned about size' });
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw new Error('quota'); });
    fireEvent.click(forget);
    await screen.findByText(COPY.forgetFailed);
    expect(screen.getByText(SIZE_LINE, { exact: false })).toBeTruthy();
    expect(Object.keys(localStorage).filter(key => isContextForgetKey(key, project.id))).toEqual([]);
  });
});
