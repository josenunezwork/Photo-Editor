import { describe, expect, it } from 'vitest';

import type { AutomationJobStatus } from '@/lib/automation/project/jobs/types';
import {
  LOOK_RUN_PHASE_MOVES, PHOTO_LOOK_MOVES, decodePhotoLookState, decodeRunLimits, isLegalPhotoLookMove, lookRunPhaseOf, mayEvictDraft,
  mayStartRun, rebuildIsSame, resolvedLookStateOf, sampleIsDefined,
  type PhotoLookStateName, type PhotoLookStateV1, type PhotoLookTrigger,
} from './lookStates';

const STATES = Object.keys(PHOTO_LOOK_MOVES) as PhotoLookStateName[];
const TRIGGERS: readonly PhotoLookTrigger[] = [
  'scope-excludes', 'scope-includes', 'run-queued', 'run-dropped', 'made-draft', 'made-ready', 'made-held', 'full-size-passed',
  'full-size-failed', 'person-override', 'person-set-aside', 'person-put-back', 'person-keep', 'person-undo', 'person-fixed',
  'person-unfixed', 'person-rerun', 'reshoot',
];
/** Every legal (from, trigger, to) as computed from the table. */
const MOVES = STATES.flatMap(from => Object.entries(PHOTO_LOOK_MOVES[from]).flatMap(([trigger, tos]) =>
  (tos ?? []).map(to => ({ from, trigger: trigger as PhotoLookTrigger, to }))));

describe('the photo move table guarantees', () => {
  it('1. kept is entered only by person-keep', () => {
    expect(MOVES.filter(m => m.to === 'kept').every(m => m.trigger === 'person-keep')).toBe(true);
  });
  it('2. set-aside and fixed are entered only by a person', () => {
    expect(MOVES.filter(m => m.to === 'set-aside' || m.to === 'fixed').every(m => m.trigger.startsWith('person-'))).toBe(true);
  });
  it('3. run-queued is illegal from kept, fixed, left-alone and queued', () => {
    for (const from of ['kept', 'fixed', 'left-alone', 'queued'] as const) {
      expect(MOVES.some(m => m.from === from && m.trigger === 'run-queued')).toBe(false);
    }
    expect(MOVES.filter(m => m.from === 'kept' && m.to === 'queued').map(m => m.trigger)).toEqual(['person-rerun']);
  });
  it('4. reshoot is legal from every state and leads only to none', () => {
    for (const from of STATES) expect(PHOTO_LOOK_MOVES[from].reshoot).toEqual(['none']);
  });
  it('5. every state can be reached from none', () => {
    const reached = new Set<PhotoLookStateName>(['none']);
    for (let grew = true; grew;) {
      grew = false;
      for (const m of MOVES) if (reached.has(m.from) && !reached.has(m.to)) { reached.add(m.to); grew = true; }
    }
    expect([...reached].sort()).toEqual([...STATES].sort());
  });
});

describe('isLegalPhotoLookMove', () => {
  const listed: readonly [PhotoLookStateName, PhotoLookTrigger, PhotoLookStateName][] = [
    ['none', 'scope-excludes', 'left-alone'], ['none', 'run-queued', 'queued'], ['none', 'person-fixed', 'fixed'],
    ['left-alone', 'scope-includes', 'none'], ['left-alone', 'person-fixed', 'fixed'],
    ['queued', 'made-draft', 'draft'], ['queued', 'made-ready', 'ready'], ['queued', 'made-held', 'needs-you'], ['queued', 'run-dropped', 'none'],
    ['draft', 'full-size-passed', 'ready'], ['draft', 'full-size-failed', 'needs-you'], ['draft', 'person-set-aside', 'set-aside'],
    ['draft', 'person-keep', 'kept'], ['draft', 'run-queued', 'queued'], ['draft', 'person-fixed', 'fixed'],
    ['ready', 'full-size-failed', 'needs-you'], ['ready', 'person-set-aside', 'set-aside'], ['ready', 'person-keep', 'kept'],
    ['ready', 'run-queued', 'queued'], ['ready', 'person-fixed', 'fixed'],
    ['needs-you', 'person-override', 'queued'], ['needs-you', 'person-override', 'draft'], ['needs-you', 'person-override', 'ready'],
    ['needs-you', 'run-queued', 'queued'], ['needs-you', 'person-fixed', 'fixed'],
    ['set-aside', 'person-put-back', 'draft'], ['set-aside', 'person-put-back', 'ready'], ['set-aside', 'person-keep', 'kept'],
    ['set-aside', 'run-queued', 'queued'], ['set-aside', 'person-fixed', 'fixed'],
    ['fixed', 'person-unfixed', 'none'],
    ['kept', 'person-undo', 'draft'], ['kept', 'person-undo', 'ready'], ['kept', 'person-undo', 'none'], ['kept', 'person-rerun', 'queued'],
    ...STATES.map(from => [from, 'reshoot', 'none'] as [PhotoLookStateName, PhotoLookTrigger, PhotoLookStateName]),
  ];
  it('allows every listed move and nothing else', () => {
    for (const [from, trigger, to] of listed) expect(isLegalPhotoLookMove(from, trigger, to)).toBe(true);
    expect(MOVES).toHaveLength(listed.length);
    const legal = new Set(listed.map(m => m.join('>')));
    for (const from of STATES) for (const trigger of TRIGGERS) for (const to of STATES) {
      expect(isLegalPhotoLookMove(from, trigger, to)).toBe(legal.has(`${from}>${trigger}>${to}`));
    }
  });
  it('refuses one unlisted move from each state', () => {
    expect(isLegalPhotoLookMove('none', 'person-keep', 'kept')).toBe(false);
    expect(isLegalPhotoLookMove('left-alone', 'run-queued', 'queued')).toBe(false);
    expect(isLegalPhotoLookMove('queued', 'run-queued', 'queued')).toBe(false);
    expect(isLegalPhotoLookMove('draft', 'made-ready', 'ready')).toBe(false);
    expect(isLegalPhotoLookMove('ready', 'full-size-passed', 'ready')).toBe(false);
    expect(isLegalPhotoLookMove('needs-you', 'person-keep', 'kept')).toBe(false);
    expect(isLegalPhotoLookMove('set-aside', 'full-size-passed', 'ready')).toBe(false);
    expect(isLegalPhotoLookMove('fixed', 'run-queued', 'queued')).toBe(false);
    expect(isLegalPhotoLookMove('kept', 'run-queued', 'queued')).toBe(false);
  });
});

describe('photo states', () => {
  const examples: readonly PhotoLookStateV1[] = [
    { state: 'none' }, { state: 'left-alone' }, { state: 'queued', jobId: 'job-1' }, { state: 'draft', resultId: 'r', stale: null },
    { state: 'ready', resultId: 'r', stale: 'set-changed' }, { state: 'needs-you', resultId: null, reason: 'margin-text' },
    { state: 'set-aside', resultId: 'r', was: 'draft' }, { state: 'fixed', how: 'by-hand' }, { state: 'kept', resultId: 'r', wouldChange: false },
  ];
  it('decodes every state and refuses an extra key', () => {
    for (const state of examples) {
      expect(decodePhotoLookState(state)).toEqual(state);
      expect(decodePhotoLookState({ ...state, extra: 1 })).toBeNull();
    }
    expect(decodePhotoLookState({ state: 'needs-you', resultId: null, reason: 'nope' })).toBeNull();
  });
  it('maps every state to today\'s display states, with and without drafts counting', () => {
    const expected: Readonly<Record<PhotoLookStateName, readonly [string, string]>> = {
      none: ['none', 'none'], 'left-alone': ['none', 'none'], queued: ['none', 'none'], draft: ['none', 'ready'], ready: ['ready', 'ready'],
      'needs-you': ['needs-check', 'needs-check'], 'set-aside': ['held', 'held'], fixed: ['fixed', 'fixed'], kept: ['kept', 'kept'],
    };
    for (const state of examples) {
      expect([resolvedLookStateOf(state, false), resolvedLookStateOf(state, true)]).toEqual(expected[state.state]);
    }
  });
});

describe('run limits', () => {
  it('refuses a watch-folder run that spends and a schedule run that sends', () => {
    expect(decodeRunLimits({ startedBy: 'watch-folder', leavesDevice: false, spendCeilingMicros: 1 })).toBeNull();
    expect(decodeRunLimits({ startedBy: 'schedule', leavesDevice: { recipient: 'Service', what: 'crop' }, spendCeilingMicros: 0 })).toBeNull();
    expect(decodeRunLimits({ startedBy: 'schedule', leavesDevice: false, spendCeilingMicros: 0 })).not.toBeNull();
  });
  it('decodes both shapes a person may start', () => {
    expect(decodeRunLimits({ startedBy: 'person', leavesDevice: false, spendCeilingMicros: 0 })).not.toBeNull();
    const sending = { startedBy: 'person', leavesDevice: { recipient: 'Image service', what: 'whole-photo-preview' }, spendCeilingMicros: 1_000_000_000 };
    expect(decodeRunLimits(sending)).toEqual(sending);
    expect(decodeRunLimits({ ...sending, spendCeilingMicros: 1_000_000_001 })).toBeNull();
    expect(decodeRunLimits({ ...sending, leavesDevice: { recipient: 'x'.repeat(121), what: 'crop' } })).toBeNull();
  });
});

describe('mayStartRun', () => {
  const person = { startedBy: 'person', leavesDevice: false, spendCeilingMicros: 0 };
  const schedule = { startedBy: 'schedule', leavesDevice: false, spendCeilingMicros: 0 };
  const watch = { startedBy: 'watch-folder', leavesDevice: false, spendCeilingMicros: 0 };
  const TICKED = { folderDigest: 'f'.repeat(64), turnedOnFolderDigest: 'f'.repeat(64) };
  const NO_TICK = { folderDigest: 'f'.repeat(64), turnedOnFolderDigest: null };
  it('refuses invalid limits', () => {
    expect(mayStartRun({ limits: { ...schedule, spendCeilingMicros: 5 }, targetStates: ['none'] }, TICKED)).toEqual({ ok: false, refusal: 'limits-invalid' });
  });
  it('refuses an unattended run nobody turned on', () => {
    expect(mayStartRun({ limits: schedule, targetStates: ['none'] }, NO_TICK)).toEqual({ ok: false, refusal: 'unattended-not-turned-on' });
  });
  it('refuses an unattended run on a folder other than the ticked one, or on no folder', () => {
    for (const limits of [schedule, watch]) {
      expect(mayStartRun({ limits, targetStates: ['none'] }, { folderDigest: 'e'.repeat(64), turnedOnFolderDigest: 'f'.repeat(64) }))
        .toEqual({ ok: false, refusal: 'unattended-not-turned-on' });
      expect(mayStartRun({ limits, targetStates: ['none'] }, { folderDigest: null, turnedOnFolderDigest: null }))
        .toEqual({ ok: false, refusal: 'unattended-not-turned-on' });
    }
  });
  it('refuses an unattended run over photos that are not new', () => {
    expect(mayStartRun({ limits: schedule, targetStates: ['none', 'kept'] }, TICKED)).toEqual({ ok: false, refusal: 'unattended-targets-not-new' });
  });
  it('refuses a person\'s run over photos it cannot run', () => {
    for (const state of ['queued', 'fixed', 'left-alone'] as const) {
      expect(mayStartRun({ limits: person, targetStates: ['none', state] }, NO_TICK)).toEqual({ ok: false, refusal: 'targets-not-runnable' });
    }
  });
  it('starts a person\'s run and a turned-on unattended run over new photos', () => {
    expect(mayStartRun({ limits: person, targetStates: ['none', 'kept', 'needs-you'] }, NO_TICK)).toMatchObject({ ok: true });
    expect(mayStartRun({ limits: schedule, targetStates: ['none'] }, TICKED)).toMatchObject({ ok: true, limits: schedule });
  });
});

describe('run phases', () => {
  it('maps all seven job statuses', () => {
    const statuses: Readonly<Record<AutomationJobStatus, string>> = {
      queued: 'waiting', running: 'working', paused: 'stopped', interrupted: 'stopped', succeeded: 'ended', failed: 'ended', cancelled: 'ended',
    };
    for (const [status, phase] of Object.entries(statuses)) expect(lookRunPhaseOf(status as AutomationJobStatus)).toBe(phase);
  });
  it('lets nothing leave ended', () => {
    expect(LOOK_RUN_PHASE_MOVES.ended).toEqual([]);
  });
  it('defines the sample only once a run has stopped or ended', () => {
    expect(['waiting', 'working', 'stopped', 'ended'].map(phase => sampleIsDefined(phase as never))).toEqual([false, false, true, true]);
  });
});

describe('draft bytes', () => {
  const cases: readonly [Parameters<typeof mayEvictDraft>[0], boolean][] = [
    [{ resultClass: 'generated', photoState: 'kept', hasCountedLook: false, personAgreed: true }, false],
    [{ resultClass: 'by-hand', photoState: 'draft', hasCountedLook: false, personAgreed: true }, false],
    [{ resultClass: 'computed-with-taught-step', photoState: 'kept', hasCountedLook: false, personAgreed: true }, false],
    [{ resultClass: 'computed', photoState: 'kept', hasCountedLook: false, personAgreed: false }, true],
    [{ resultClass: 'computed', photoState: 'kept', hasCountedLook: true, personAgreed: false }, true],
    [{ resultClass: 'computed', photoState: 'draft', hasCountedLook: true, personAgreed: true }, false],
    [{ resultClass: 'computed', photoState: 'draft', hasCountedLook: false, personAgreed: false }, false],
    [{ resultClass: 'computed', photoState: 'draft', hasCountedLook: false, personAgreed: true }, true],
    [{ resultClass: 'computed', photoState: 'ready', hasCountedLook: false, personAgreed: true }, true],
    [{ resultClass: 'computed', photoState: 'set-aside', hasCountedLook: false, personAgreed: true }, true],
    [{ resultClass: 'computed', photoState: 'needs-you', hasCountedLook: false, personAgreed: true }, false],
    [{ resultClass: 'computed', photoState: 'none', hasCountedLook: false, personAgreed: true }, false],
  ];
  it.each(cases)('mayEvictDraft(%o) is %s', (facts, expected) => {
    expect(mayEvictDraft(facts)).toBe(expected);
  });
  it('treats a rebuild as the same only when both digests match', () => {
    const old = { outputDigest: 'a', maskDigest: 'm' };
    expect(rebuildIsSame(old, { ...old })).toBe(true);
    expect(rebuildIsSame(old, { ...old, outputDigest: 'b' })).toBe(false);
    expect(rebuildIsSame(old, { ...old, maskDigest: null })).toBe(false);
  });
});
