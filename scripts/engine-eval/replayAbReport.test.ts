import { describe, expect, it } from 'vitest';
import {
  buildReplayAbReport,
  classifyReplayAbItem,
  clusterReplayAbByPhoto,
  renderReplayAbMarkdown,
  replayAbExitCode,
  REPLAY_AB_NO_COMPETITION,
  REPLAY_AB_NO_EVIDENCE,
  REPLAY_AB_SIGNALS_CAVEAT,
  signTestOneSided,
  type ReplayAbArmMeasures,
  type ReplayAbArmOutcome,
  type ReplayAbItemInput,
  type ReplayAbMeasures,
} from './replayAbReport';

const ok = (digest: string): ReplayAbArmOutcome => ({ status: 'ok', digest, runs: [], wallMs: 1, competitionsRun: 0 });
const refused: ReplayAbArmOutcome = { status: 'refused', message: 'No source could remove it.', wallMs: 1 };
const crashed: ReplayAbArmOutcome = { status: 'error', message: 'Offline sandbox exited during the replay.', wallMs: 1 };

function arm(overrides: Partial<ReplayAbArmMeasures> & { defects?: number } = {}): ReplayAbArmMeasures {
  return {
    truthLoss: overrides.truthLoss ?? null,
    outsideScopeChangedPx: overrides.outsideScopeChangedPx ?? 0,
    layers: overrides.layers ?? Array.from({ length: overrides.defects ?? 0 }, (_, index) => ({
      runKey: 'run', layerId: `layer-${index}`, witnessDefect: true, witnessKinds: ['seam'], seamStep: 9, haloFraction: 0,
      retainedContour: null, textureRatio: null, residue: 0.1, penalty: 0.4,
    })),
  };
}

function measures(A: ReplayAbArmMeasures, B: ReplayAbArmMeasures, votes = { A: 0, B: 0 }): ReplayAbMeasures {
  return { A, B, signalVotes: votes, changedPixels: 10, cropFiles: [] };
}

function item(id: string, overrides: Partial<ReplayAbItemInput> = {}): ReplayAbItemInput {
  return {
    id, photo: `photo-${id}`, family: 'removal', split: 'tune',
    staleness: { ageLandings: 2, stalePicks: 0, rankDisagreements: 0 },
    arms: { A: ok('a'), B: ok('a') }, measures: null, ...overrides,
  };
}

const improved = (id: string, photo = `photo-${id}`) => item(id, {
  photo, arms: { A: ok('a'), B: ok('b') }, measures: measures(arm({ truthLoss: 9 }), arm({ truthLoss: 3 })),
});
const worse = (id: string, photo = `photo-${id}`) => item(id, {
  photo, arms: { A: ok('a'), B: ok('b') }, measures: measures(arm({ truthLoss: 3 }), arm({ truthLoss: 9 })),
});

function reportInput(items: readonly ReplayAbItemInput[], revisions = { A: 'a'.repeat(40), B: 'b'.repeat(40) }) {
  return {
    arms: { A: { revision: revisions.A, imageId: 'sha256:image' }, B: { revision: revisions.B, imageId: 'sha256:image' } },
    evaluatorRevision: 'c'.repeat(40), memory: '512m', workers: 2, wallMs: 4200, loadAverage: { start: 31.5, end: 40.25 },
    staleAfterLandings: 30, items,
  };
}

function report(items: readonly ReplayAbItemInput[], revisions = { A: 'a'.repeat(40), B: 'b'.repeat(40) }) {
  return buildReplayAbReport(reportInput(items, revisions));
}

describe('sign test', () => {
  it.each([
    [5, 5, 1 / 32],
    [7, 8, 9 / 256],
    [9, 11, 67 / 2048],
    [12, 16, 2517 / 65536],
  ])('%i of %i changed photos improved is significant at 0.05 (one-sided)', (successes, trials, expected) => {
    expect(signTestOneSided(successes, trials)).toBeCloseTo(expected, 12);
    expect(signTestOneSided(successes, trials)).toBeLessThan(0.05);
  });

  it.each([[4, 4], [6, 8], [8, 11], [11, 16]])('%i of %i is one photo short of significance', (successes, trials) => {
    expect(signTestOneSided(successes, trials)).toBeGreaterThan(0.05);
  });

  it('is 1 with no decided photo and rejects impossible counts', () => {
    expect(signTestOneSided(0, 0)).toBe(1);
    expect(signTestOneSided(0, 7)).toBe(1);
    expect(() => signTestOneSided(3, 2)).toThrow(/successes/);
    expect(() => signTestOneSided(1.5, 2)).toThrow(/successes/);
  });
});

describe('item classification', () => {
  it('ties on equal digests without consulting any measure', () => {
    expect(classifyReplayAbItem(item('tie'))).toEqual({ changed: false, verdict: 'tie', decidedBy: 'byte-identical' });
  });

  it('counts a refusal or a crash in one arm as that arm losing, never as a dropped item', () => {
    expect(classifyReplayAbItem(item('r', { arms: { A: ok('a'), B: refused } })))
      .toEqual({ changed: true, verdict: 'worse', decidedBy: 'refusal' });
    expect(classifyReplayAbItem(item('c', { arms: { A: ok('a'), B: crashed } })))
      .toEqual({ changed: true, verdict: 'worse', decidedBy: 'error' });
    expect(classifyReplayAbItem(item('f', { arms: { A: refused, B: ok('b') } })))
      .toEqual({ changed: true, verdict: 'improved', decidedBy: 'refusal' });
    expect(classifyReplayAbItem(item('both', { arms: { A: refused, B: crashed } })))
      .toEqual({ changed: false, verdict: 'both-failed', decidedBy: 'none' });
  });

  it('orders the rulers: outside scope, truth, witness, then the draft comparator', () => {
    const changed = { A: ok('a'), B: ok('b') };
    // Writing outside the captured scope loses even with a better truth loss.
    expect(classifyReplayAbItem(item('o', { arms: changed, measures: measures(
      arm({ truthLoss: 9 }), arm({ truthLoss: 1, outsideScopeChangedPx: 400 })) })))
      .toEqual({ changed: true, verdict: 'worse', decidedBy: 'outside-scope' });
    expect(classifyReplayAbItem(item('o2', { arms: changed, measures: measures(
      arm({ outsideScopeChangedPx: 16 }), arm({ outsideScopeChangedPx: 0 })) })).decidedBy).toBe('none');
    expect(classifyReplayAbItem(improved('t'))).toEqual({ changed: true, verdict: 'improved', decidedBy: 'truth' });
    expect(classifyReplayAbItem(item('t2', { arms: changed, measures: measures(
      arm({ truthLoss: 3, defects: 0 }), arm({ truthLoss: 3.1, defects: 1 })) })))
      .toEqual({ changed: true, verdict: 'worse', decidedBy: 'witness' });
    expect(classifyReplayAbItem(item('w', { arms: changed, measures: measures(arm({ defects: 2 }), arm({ defects: 1 })) })))
      .toEqual({ changed: true, verdict: 'improved', decidedBy: 'witness' });
    expect(classifyReplayAbItem(item('s', { arms: changed, measures: measures(arm(), arm(), { A: 2, B: 1 }) })))
      .toEqual({ changed: true, verdict: 'worse', decidedBy: 'signals' });
    expect(classifyReplayAbItem(item('u', { arms: changed, measures: measures(arm(), arm()) })))
      .toEqual({ changed: true, verdict: 'undecided', decidedBy: 'none' });
    expect(classifyReplayAbItem(item('m', { arms: changed }))).toEqual({ changed: true, verdict: 'undecided', decidedBy: 'unmeasured' });
  });
});

describe('photo clustering', () => {
  it('gives each source photo one vote and sets mixed photos aside', () => {
    const rows = [
      improved('a1', 'p1'), improved('a2', 'p1'), improved('a3', 'p1'),
      worse('b1', 'p2'),
      improved('c1', 'p3'), worse('c2', 'p3'),
      item('d1', { photo: 'p4' }),
    ].map(entry => ({ photo: entry.photo, classification: classifyReplayAbItem(entry) }));
    expect(clusterReplayAbByPhoto(rows)).toEqual({ changed: 3, improved: 1, worse: 1, mixed: 1 });
  });

  it('does not let five captures of one photo read as five improved photos', () => {
    const samePhoto = report(['1', '2', '3', '4', '5'].map(id => improved(id, 'one-photo')));
    expect(samePhoto.totals.improved).toBe(5);
    expect(samePhoto.totals.photos).toEqual({ changed: 1, improved: 1, worse: 0, mixed: 0 });
    expect(samePhoto.totals.signTestP).toBe(0.5);
    const fivePhotos = report(['1', '2', '3', '4', '5'].map(id => improved(id)));
    expect(fivePhotos.totals.signTestP).toBe(1 / 32);
    expect(fivePhotos.headline).toBe('changed drafts 5 of 5; improved 5, worse 0, sign-test p=0.031; stale 0');
  });
});

describe('report', () => {
  it('puts reach on the first line and says "no evidence" when no capture ran the change', () => {
    const unreached = report([item('1'), item('2'), item('3')]);
    expect(unreached.reach).toBe('no-evidence');
    const markdown = renderReplayAbMarkdown(unreached).split('\n');
    expect(markdown[0]).toBe('changed drafts 0 of 3; improved 0, worse 0, sign-test p=1.000; stale 0');
    expect(markdown[1]).toBe(REPLAY_AB_NO_EVIDENCE);
    expect(replayAbExitCode(unreached, { requireReach: true })).toBe(2);
    expect(replayAbExitCode(unreached, { requireReach: false })).toBe(0);
    expect(replayAbExitCode(report([improved('1')]), { requireReach: true })).toBe(0);
  });

  it('in compete ranking states each arm\'s competitions first and calls zero competitions no evidence', () => {
    const competed = (digest: string, competitionsRun: number): ReplayAbArmOutcome => ({ ...ok(digest), competitionsRun } as ReplayAbArmOutcome);
    const changedWithout = item('1', { arms: { A: ok('a'), B: ok('b') }, measures: measures(arm({ truthLoss: 9 }), arm({ truthLoss: 3 })) });
    const none = buildReplayAbReport({ ...reportInput([changedWithout]), ranking: 'compete' });
    expect(none).toMatchObject({ ranking: 'compete', competitionsRun: { A: 0, B: 0 }, reach: 'no-evidence' });
    expect(renderReplayAbMarkdown(none).split('\n').slice(0, 2)).toEqual([
      'ranking compete, competitions A 0, B 0; changed drafts 1 of 1; improved 1, worse 0, sign-test p=0.500; stale 0',
      REPLAY_AB_NO_COMPETITION,
    ]);
    expect(replayAbExitCode(none, { requireReach: true })).toBe(2);
    const ran = buildReplayAbReport({ ...reportInput([{ ...changedWithout, arms: { A: competed('a', 2), B: competed('b', 3) } }]), ranking: 'compete' });
    expect(ran).toMatchObject({ competitionsRun: { A: 2, B: 3 }, reach: 'reached' });
    expect(replayAbExitCode(ran, { requireReach: true })).toBe(0);
    expect(renderReplayAbMarkdown(ran)).toContain(`- ${REPLAY_AB_SIGNALS_CAVEAT}`);
    // Source ranking keeps its old first line and JSON shape.
    const source = report([changedWithout]);
    expect(source.headline).toBe('changed drafts 1 of 1; improved 1, worse 0, sign-test p=0.500; stale 0');
    expect(Object.keys(source)).not.toContain('competitionsRun');
    expect(renderReplayAbMarkdown(source)).not.toContain(REPLAY_AB_SIGNALS_CAVEAT);
  });

  it('compete: a change no competition produced is not reached because another capture competed', () => {
    const competed = (digest: string, competitionsRun: number): ReplayAbArmOutcome => ({ ...ok(digest), competitionsRun } as ReplayAbArmOutcome);
    const changedWithout = item('1', { arms: { A: ok('a'), B: ok('b') }, measures: measures(arm({ truthLoss: 9 }), arm({ truthLoss: 3 })) });
    const tieWith = item('2', { arms: { A: competed('z', 1), B: competed('z', 1) } });
    const built = buildReplayAbReport({ ...reportInput([changedWithout, tieWith]), ranking: 'compete' });
    expect(built.competitionsRun).toEqual({ A: 1, B: 1 });
    expect(built.reach).toBe('no-evidence');
    expect(renderReplayAbMarkdown(built).split('\n')[1]).toBe(REPLAY_AB_NO_COMPETITION);
    expect(replayAbExitCode(built, { requireReach: true })).toBe(2);
    // One arm competing on the changed capture is enough.
    const oneArm = buildReplayAbReport({ ...reportInput([{ ...changedWithout, arms: { A: ok('a'), B: competed('b', 1) } }, tieWith]), ranking: 'compete' });
    expect(oneArm.reach).toBe('reached');
  });

  it('source ranking keeps the old JSON and markdown when a verdict came from signals', () => {
    const bySignals = item('1', { arms: { A: ok('a'), B: ok('b') }, measures: measures(arm(), arm(), { A: 0, B: 1 }) });
    const built = report([bySignals]);
    expect(built.items[0]!.classification.decidedBy).toBe('signals');
    expect(Object.keys(built)).not.toContain('signalDecided');
    expect(renderReplayAbMarkdown(built)).not.toContain(REPLAY_AB_SIGNALS_CAVEAT);
  });

  it('in compete ranking warns that a verdict from the draft comparator is weak evidence', () => {
    const bySignals = item('1', { arms: { A: ok('a'), B: ok('b') }, measures: measures(arm(), arm(), { A: 0, B: 1 }) });
    const built = buildReplayAbReport({ ...reportInput([bySignals]), ranking: 'compete' });
    expect(built.signalDecided).toBe(1);
    expect(renderReplayAbMarkdown(built)).toContain(REPLAY_AB_SIGNALS_CAVEAT);
  });

  it('names an A/A run as byte ties only when revision and image match and every capture tied', () => {
    const same = { A: 'a'.repeat(40), B: 'a'.repeat(40) };
    expect(renderReplayAbMarkdown(report([item('1'), item('2')], same)).split('\n')[1])
      .toBe('A/A: 2 of 2 byte ties (same revision and sandbox image in both arms)');
    const drifted = report([item('1'), improved('2')], same);
    expect(drifted.totals.changed).toBe(1);
    expect(renderReplayAbMarkdown(drifted)).not.toContain('A/A:');
    expect(renderReplayAbMarkdown(report([item('1'), item('both', { arms: { A: refused, B: refused } })], same)).split('\n')[1])
      .toBe(REPLAY_AB_NO_EVIDENCE);
  });

  it('keeps failed arms in the denominator and lists each loss for a 1:1 look', () => {
    const built = report([item('tie'), improved('up'), worse('down'), item('gone', { arms: { A: ok('a'), B: refused } })]);
    expect(built.totals).toMatchObject({ captures: 4, changed: 3, ties: 1, improved: 1, worse: 2, undecided: 0, bothFailed: 0 });
    expect(built.headline).toBe('changed drafts 3 of 4; improved 1, worse 2, sign-test p=0.875; stale 0');
    expect(built.totals.signTestPWorse).toBe(0.5);
    const markdown = renderReplayAbMarkdown(built);
    expect(markdown).toContain('| gone | removal | worse | refusal | ok | refused | - |');
    expect(markdown).toContain('- gone: Arm B refused: No source could remove it. no crop (one arm produced no draft)');
    expect(markdown).toContain('- down:');
    expect(built).toMatchObject({ judgeCalls: 0, modelCalls: 0, paidCalls: 0, ranking: 'source' });
  });

  it('reports the check split as totals only, in JSON and in text', () => {
    const built = report([improved('tune-up'), worse('check-secret', 'held-photo'), item('check-tie')].map(entry =>
      entry.id.startsWith('check') ? { ...entry, split: 'check' as const } : entry));
    expect(built.items.map(row => row.id)).toEqual(['tune-up']);
    expect(built.splits.check).toMatchObject({ captures: 2, changed: 1, worse: 1 });
    expect(built.splits.tune).toMatchObject({ captures: 1, changed: 1, improved: 1 });
    expect(built.totals).toMatchObject({ captures: 3, changed: 2 });
    const serialized = JSON.stringify(built) + renderReplayAbMarkdown(built);
    expect(serialized).not.toContain('check-secret');
    expect(serialized).not.toContain('held-photo');
    expect(renderReplayAbMarkdown(built)).toContain('- check: 2 captures, changed 1, improved 0, worse 1');
  });

  it('counts a capture as stale when it is old, of unknown age, or holds stale rank picks', () => {
    const built = report([
      item('fresh'),
      item('old', { staleness: { ageLandings: 31, stalePicks: 0, rankDisagreements: 0 } }),
      item('edge', { staleness: { ageLandings: 30, stalePicks: 0, rankDisagreements: 2 } }),
      item('unknown', { staleness: { ageLandings: null, stalePicks: 0, rankDisagreements: 0 } }),
      item('picks', { staleness: { ageLandings: 1, stalePicks: 2, rankDisagreements: 1 } }),
    ]);
    expect(built.totals.stale).toBe(3);
    expect(built.headline.endsWith('; stale 3')).toBe(true);
    expect(built.staleDetail).toEqual({ olderThanThreshold: 1, unknownAge: 1, withStalePicks: 1, rankDisagreements: 3 });
  });
});
