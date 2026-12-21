// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { contextNotesKey, readContextNotes } from '@/lib/automation/project/context/contextNotesStore';
import { projectMethodJobs } from '@/lib/automation/project/jobs/projectMethodCoverage';
import { PROJECT_METHOD_JOB_KIND } from '@/lib/automation/project/jobs/projectMethodTypes';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryProject } from '@/lib/library/types';
import type { ContextNoteV1 } from '@/lib/automation/project/context/contextTypes';
import { PROJECT_CONTEXT_SCENE_COPY, sceneHoldLine } from '@/ui/projects/project-methods-lazy/projectContextSceneCopy';
import { ASK_HOLD_WHY_COPY, askHoldWhyAnswer, isAskHoldWhyQuestion } from './askProjectHoldWhy';
import { readAskHoldWhyAnswer, readAskProjectPhotoNote, type AskProjectEarlierReaders, type AskProjectEarlierSources } from './useAskProjectEarlierChoices';

const QUESTIONS = [
  'why was this held?', 'Why was this photo held?', 'why is this one flagged', 'Why was this image left out?',
  'why is this photo in Need a Check?', 'why is this needing a check', 'why did it need a check?', 'Why did this need a check',
  'why was it held back?', 'Why was this held back.', 'why has this photo been held?', 'why was this picture flagged',
  'Why was this photo held?!', 'why is it held', 'why does this photo need a check?', 'Why was this held’?'.replace('’', ''),
  'why does this photo need me?', 'Why did it need me?', 'why does this photo need you?',
  'Why is this photo in Needs you?', 'why is this photo in need you', 'why was this photo sent to Need you?',
  'why was it sent to needs you?',
];

const EDITS = [
  'remove the hold strap', 'why not make it brighter', 'hold the colour', 'make it brighter', 'why is this so dark',
  'why was this cropped', 'why is the background grey', 'hold the background white', 'remove the flag in the corner',
  'remove the flagged logo', 'keep the held shadow', 'make the held area lighter', 'why not remove the background',
  'why was this photo held? also make it brighter', 'why was this held and can you crop it', 'crop it square',
  'put it on a beach', 'undo that', 'keep', 'why is the colour off', 'why is it blurry', 'why did it change colour',
  'why did this get darker', 'leave out the shadow', 'left out the label, add it back', 'add a check mark',
  'needs a check of the colour', 'check the colour', 'why was this held up to the light', 'hold it up higher',
  'why was this photo held so close', 'straighten the photo', 'flag the label colour', 'held items look dull, brighten them',
  'why', 'held', 'why was', 'was this held', 'is this photo flagged', 'why was the photo held by a hand',
  'why does this photo need more light', 'why does this photo need me to brighten it', 'need you to brighten this',
];

const note = (over: Partial<ContextNoteV1> = {}): ContextNoteV1 => ({
  jobId: 'job-1', ordinal: 0, holdReason: 'source-enlargement-required', wouldApply: 'none',
  why: { sentence: '', evidence: { outcome: 'original', reason: 'source-enlargement-required', photos: 0, runs: 0 } },
  ...over,
});

describe('isAskHoldWhyQuestion', () => {
  it.each(QUESTIONS)('matches %j', text => { expect(isAskHoldWhyQuestion(text)).toBe(true); });
  it('lists at least 40 edit requests', () => { expect(EDITS.length).toBeGreaterThanOrEqual(40); });
  it.each(EDITS)('never matches the edit request %j', text => { expect(isAskHoldWhyQuestion(text)).toBe(false); });
});

/** The note and its scene sentence, worded as the reader words it. */
const withScene = (over: Partial<ContextNoteV1>) => {
  const n = note(over);
  return { note: n, sceneLine: n.scene ? sceneHoldLine(n.holdReason, n.scene) : null };
};

describe('askHoldWhyAnswer', () => {
  it('says the reason alone', () => {
    expect(askHoldWhyAnswer({ note: note(), sceneLine: null, earlierLine: null })).toBe('It was held for size.');
    expect(askHoldWhyAnswer({ note: note({ holdReason: 'not-separated' }), sceneLine: null, earlierLine: null })).toBe('It was held for the cutout.');
  });
  it('adds the measured scene when it explains the reason', () => {
    expect(askHoldWhyAnswer({ ...withScene({ holdReason: 'low-contrast', scene: { backdrop: 'plain-light', lighting: 'even' } }), earlierLine: null }))
      .toBe(`It was held for the cutout. ${PROJECT_CONTEXT_SCENE_COPY.plainLight}`);
    // A size hold is not explained by the scene, so no scene sentence.
    expect(askHoldWhyAnswer({ ...withScene({ scene: { backdrop: 'textured', lighting: 'dim' } }), earlierLine: null })).toBe('It was held for size.');
  });
  it('adds the earlier-choices line after the scene', () => {
    const earlier = 'Earlier in this project you chose Keep Size for 4 of 4 photos held for size.';
    expect(askHoldWhyAnswer({ ...withScene({ holdReason: 'not-separated', scene: { backdrop: 'textured', lighting: 'even' } }), earlierLine: earlier }))
      .toBe(`It was held for the cutout. ${PROJECT_CONTEXT_SCENE_COPY.textured} ${earlier}`);
    expect(askHoldWhyAnswer({ note: note(), sceneLine: null, earlierLine: earlier })).toBe(`It was held for size. ${earlier}`);
  });
  it('says the photo was not held when there is no note', () => {
    expect(askHoldWhyAnswer({ note: null, sceneLine: null, earlierLine: null })).toBe(ASK_HOLD_WHY_COPY.notHeld);
  });
});

const PROJECT = { id: 'p1', createdAt: 10, documents: [] } as unknown as LibraryProject;
const job = (id: string, createdAt: number, refs: readonly string[]) => ({
  id, createdAt, updatedAt: createdAt,
  plan: { kind: PROJECT_METHOD_JOB_KIND, recipeId: 'look-1', target: { kind: 'project', projectId: PROJECT.id },
    projectMethod: { projectCreatedAt: PROJECT.createdAt, targets: refs.map(documentRefId => ({ documentRefId })) } },
}) as unknown as AutomationJobRecord;
const KEEP_EVENTS = [0, 1, 2, 3].map(i => ({
  jobId: i % 2 ? 'job-old' : 'job-new', ordinal: i, reason: 'source-enlargement-required' as const, outcome: 'keep-size' as const, at: 100 + i,
}));

/** Notes stored exactly as main writes them: version 1 job records, notes without `scene` (written before it existed). */
function storeOldShapeNotes(jobId: string, notes: readonly unknown[]) {
  localStorage.setItem(contextNotesKey(PROJECT.id, jobId), JSON.stringify({ version: 1, jobId, updatedAt: 5, notes }));
}
const OLD_NOTE = (jobId: string, ordinal: number, holdReason = 'source-enlargement-required') => ({
  jobId, ordinal, holdReason, wouldApply: 'none',
  why: { sentence: '', evidence: { outcome: 'original', reason: holdReason, photos: 0, runs: 0 } },
});

function sources(readEvents: AskProjectEarlierReaders['readEvents'] = async () => KEEP_EVENTS) {
  const jobs = [job('job-old', 1, ['ref-a', 'ref-b']), job('job-new', 2, ['ref-x', 'ref-a'])];
  const list = vi.fn(async () => ({ jobs: [...jobs], corruptCount: 0 }));
  const readers: AskProjectEarlierReaders = {
    database: { list, listItems: async () => ({ items: [] }) as never, readMethodCandidate: async () => null },
    projectMethodJobs, readNotes: projectId => readContextNotes(projectId), readEvents, sceneLine: sceneHoldLine,
  };
  const links: Record<string, { projectId: string; refId: string; projectCreatedAt: number }> = {
    'doc-a': { projectId: PROJECT.id, refId: 'ref-a', projectCreatedAt: PROJECT.createdAt },
    'doc-b': { projectId: PROJECT.id, refId: 'ref-b', projectCreatedAt: PROJECT.createdAt },
    'doc-z': { projectId: PROJECT.id, refId: 'ref-z', projectCreatedAt: PROJECT.createdAt },
  };
  const value: AskProjectEarlierSources = {
    link: documentId => links[documentId], project: id => (id === PROJECT.id ? PROJECT : null),
    load: vi.fn(async () => readers), now: () => 1_000,
  };
  return { value, list };
}

describe('readAskHoldWhyAnswer', () => {
  beforeEach(() => { localStorage.clear(); });

  it('reads an old-shape note (no scene) from the newest run that included the photo, with the earlier line', async () => {
    storeOldShapeNotes('job-new', [OLD_NOTE('job-new', 1)]);
    const s = sources();
    const read = await readAskProjectPhotoNote('doc-a', s.value);
    expect(read?.photoNote).toMatchObject({ jobId: 'job-new', ordinal: 1, holdReason: 'source-enlargement-required' });
    expect(read?.photoNote.scene).toBeUndefined();
    expect(await readAskHoldWhyAnswer('doc-a', s.value))
      .toBe('It was held for size. Earlier in this project you chose Keep Size for 4 of 4 photos held for size.');
  });

  it('never gives another photo its reason: a photo in no recent run, or not held there, is "not held"', async () => {
    storeOldShapeNotes('job-new', [OLD_NOTE('job-new', 1)]);
    storeOldShapeNotes('job-old', [OLD_NOTE('job-old', 0)]);
    // ref-b is only in job-old (ordinal 1), which holds a note for ordinal 0 (ref-a), not for ref-b.
    expect(await readAskHoldWhyAnswer('doc-b', sources().value)).toBe(ASK_HOLD_WHY_COPY.notHeld);
    expect(await readAskHoldWhyAnswer('doc-z', sources().value)).toBe(ASK_HOLD_WHY_COPY.notHeld);
    expect(await readAskHoldWhyAnswer('doc-unlinked', sources().value)).toBe(ASK_HOLD_WHY_COPY.notHeld);
  });

  it('still says the reason and the scene when the decisions cannot be read', async () => {
    storeOldShapeNotes('job-new', [{ ...OLD_NOTE('job-new', 1, 'low-contrast'), scene: { backdrop: 'plain-dark', lighting: 'even' } }]);
    const s = sources(async () => { throw new Error('IndexedDB unavailable'); });
    expect(await readAskHoldWhyAnswer('doc-a', s.value)).toBe(`It was held for the cutout. ${PROJECT_CONTEXT_SCENE_COPY.plainDark}`);
  });
});
