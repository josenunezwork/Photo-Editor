import { createHash } from 'node:crypto';
import { appendFile, mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { CatalogueOutlierReason } from '@/lib/automation/generalImage/roleProgramTypes';
import type { GeneralImageMethodRecipeCheck } from '@/lib/automation/generalImage/methodRecipeTypes';
import type { GeneralImageTaskPhase } from '@/lib/automation/generalImage/types';
import { CONTEXT_HOLD_REASONS } from '@/lib/automation/project/context/contextTypes';
import type { ProjectPhotoResolvedLookState } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import type { AutomationJobItemStatus } from '@/lib/automation/project/jobs/types';
import { PHOTO_LOOK_MOVES } from '@/lib/automation/project/record/lookStates';
import { RECORDED_HOLD_REASON_COPY } from '@/lib/automation/recorded/recordedAutomationCopy';
import type { RuleId } from '@/lib/marketplace';
import {
  checkRunPhoto, checkRunPhotoToWrite, checkRunRecord, checkRunRecordToWrite, nextStep, readRun, reasonCodeOf, runAnswer, RUN_OUTCOMES, RUN_REASONS, RUN_REMEDIES, RunWriter,
  type RunOutcomeGroup, type RunPhoto, type RunRecord, type RunStart,
} from '@/lib/run/contract';
import type { AskSetTileStatus } from '@/ui/automation/agentRun/creative/partner/askSetTypes';
import type { RecordedRunHoldReason, RecordedRunRow } from '../automation/recordedRun';
import type { BatchRow } from '../catalogue/batchJournal';
import type { TriageStatus } from '../catalogue/batchTriage';
import { MARK_TOUCH_REASON, type ConsistencyMarkEvidence } from '../catalogue/consistencyMarks';
import { WB_KEPT_NO_REFERENCE, type correct } from '../catalogue/consistency';
import { fixFindings } from '../catalogue/fixVerdict';
import type { MethodRunRow } from '../catalogue/methodRun';
import type { PaidOutlinePhoto } from '../catalogue/paidOutline';
import type { PhotoDamageKind, PhotoVerdict } from '../catalogue/photoDamage';
import type { PrepareMarkFinding } from '../catalogue/prepareMarkGuard';
import type { combineReleaseReport } from '../catalogue/release';
import type { ReleasePersonReading } from '../catalogue/releasePersonCheck';
import type { ImageRow } from '../catalogue/report';
import type { SheetVerdict } from '../marketplaceBatch/contactSheet';
import type { Photo, Row } from '../photoCrops/contract';
import { consistencyAnswer, fixAnswer, marketplaceAnswer, methodAnswer, oneShapeAnswer } from './answers';
import { exitCodes, sharedExitCode } from './exitCodes';
import { readRunIn } from './live';
import { runText } from './readCli';
import { withRunRecord, type ToolPhoto } from './record';
import type { RunRequest } from './request';
import { replacedFiles, replaceOutput, setAside } from './replaced';
import { openRunFolder } from './runFolder';

const samples = join(import.meta.dirname, '../../src/lib/run/contract/samples');
const sample = async () => ({ run: await readFile(join(samples, 'run.json'), 'utf8'), photos: await readFile(join(samples, 'photos.ndjson'), 'utf8') });
const A = 'a'.repeat(64), B = 'b'.repeat(64), SETTINGS = 'c'.repeat(64);
const photo = (key: string, change: Partial<RunPhoto> = {}): RunPhoto => ({
  key, source: { path: key, sha256: A }, settings: SETTINGS, verdict: 'pass', code: null, reason: null,
  outputs: [{ path: `images/${key}`, sha256: B }], ms: 5, ...change,
});
const start = (photos: string[], change: Partial<RunStart> = {}): RunStart => ({
  runId: 'one', tool: 'test:tool', toolVersion: '1', kind: 'make', settings: SETTINGS, inputSha256: B, photos, ...change,
});

describe('the format', () => {
  it('accepts the samples, and fields and codes added later', async () => {
    const files = await sample();
    const read = readRun(files);
    expect(read).toMatchObject({ ok: true, value: { finished: true, run: { exit: { code: 2 } } } });
    for (const line of files.photos.trim().split('\n')) expect(checkRunPhotoToWrite(JSON.parse(line))).toMatchObject({ ok: true });
    expect(checkRunRecordToWrite(JSON.parse(files.run))).toMatchObject({ ok: true });
    const newer = { ...photo('a.jpg', { verdict: 'held', code: 'invented-later', reason: 'New.', outputs: [] }), decision: { action: 'later' } };
    expect(checkRunPhoto(newer)).toMatchObject({ ok: true });
    expect(checkRunPhotoToWrite(newer)).toMatchObject({ ok: false });
  });

  it.each([
    ['a fifth verdict', { verdict: 'kept' }], ['a pass with a reason', { code: 'needs-a-look', reason: 'Look.' }],
    ['a hold without a reason', { verdict: 'held' }], ['a failed photo with a file', { verdict: 'failed', code: 'tool-error', reason: 'Broke.' }],
    ['a path out of the folder', { outputs: [{ path: '../x.png', sha256: B }] }], ['an absolute path', { outputs: [{ path: '/x.png', sha256: B }] }],
    ['a Windows path', { outputs: [{ path: 'C:x.png', sha256: B }] }], ['a file without a digest', { outputs: [{ path: 'x.png' }] }],
    ['a negative cost', { cost: { usdMicros: -1, requests: 1 } }],
    ['a box outside the photo', { size: { width: 100, height: 80 }, at: [{ code: 'logo-or-text', box: { x: 90, y: 0, width: 11, height: 5 } }] }],
    ['a cleared area outside the photo', { size: { width: 100, height: 80 }, cleared: [{ box: { x: 0, y: 70, width: 5, height: 11 }, what: 'logo', how: 'moved' }] }],
    ['a place that says nothing', { at: [{ code: 'logo-or-text' }] }], ['a picture placed at no size', { outputs: [{ path: 'x.png', sha256: B, placed: { scale: 0, x: 0, y: 0 } }] }],
    ['an earlier result without its digest', { from: { runId: 'one' } }], ['a question about nothing', { question: { text: 'Which one?' } }],
  ])('refuses %s', (_, change) => {
    expect(checkRunPhoto({ ...photo('a.jpg'), ...change })).toMatchObject({ ok: false });
  });

  it('refuses a run that claims more than its photos show', async () => {
    const files = await sample(), run = JSON.parse(files.run) as RunRecord;
    for (const change of [
      { contract: 'run-v2' }, { exit: { code: 0, meaning: 'Fine.' } }, { inputs: { ...run.inputs, photos: 6 } }, { finishedAt: null },
      { state: 'running' }, { state: 'stopped', exit: { code: 0, meaning: 'Fine.' } },
    ]) expect(checkRunRecord({ ...run, ...change })).toMatchObject({ ok: false });
    expect(checkRunRecord({ ...run, leftOut: [{ path: '/notes.txt', why: 'not-an-image' }] })).toMatchObject({ ok: false });
    const lines = files.photos.split('\n');
    expect(readRun({ ...files, photos: lines.slice(1).join('\n') })).toMatchObject({ ok: false });
    expect(readRun({ ...files, photos: files.photos.slice(0, -1) })).toMatchObject({ ok: false });
  });
});

describe('the next step', () => {
  it('never offers to run or send a photo again that may already be paid for', () => {
    expect(RUN_REMEDIES['outcome-unknown'].kind).toBe('person');
    const unsure = { usdMicros: 0, requests: 1, unsureUsdMicros: 40_000 }, step = { step: 'engine', verdict: 'held', reason: 'No.' } as const;
    for (const code of Object.keys(RUN_REASONS)) for (const change of [
      { cost: unsure }, { steps: [{ ...step, code, cost: unsure }] }, { steps: [{ ...step, code: 'outcome-unknown' }] }, { notes: [{ code: 'outcome-unknown', reason: 'No.' }] },
    ]) expect(nextStep({ verdict: 'held', code, ...change })).toBe(RUN_REMEDIES['outcome-unknown']);
  });

  it('never calls it free to run again for a photo that was sent before, and says what it can cost', () => {
    const paid = { usdMicros: 40_000, requests: 1 }, step = { step: 'engine', verdict: 'failed', code: 'tool-error', reason: 'No.' } as const;
    for (const [code, own] of Object.entries(RUN_REMEDIES)) {
      for (const change of [{ cost: paid }, { cost: { usdMicros: 0, requests: 1 } }, { steps: [{ ...step, cost: paid }] }, { notes: [{ code: 'service-refused', reason: 'No.' }] },
        { steps: [{ ...step, code: 'service-failed' }] }, ...['sends', 'spends', 'a-newer-word'].map(effect => ({ steps: [{ ...step, effect }] }))]) {
        const next = nextStep({ verdict: 'failed', code, ...change })!;
        expect([code, next.kind]).toEqual([code, own.kind === 'free' ? 'sends' : own.kind]);
        // What has to be repaired first is still said, and so is that the photo can be sent and paid for again.
        expect([code, next.sentence.startsWith(own.sentence), next.sentence !== own.sentence]).toEqual([code, true, own.kind === 'free' || own.kind === 'set-up']);
      }
      for (const change of [{ cost: { usdMicros: 0, requests: 0 } }, { steps: [{ ...step, effect: 'none' }, { ...step, effect: 'files' }] }]) expect(nextStep({ verdict: 'failed', code, ...change })).toBe(own);
    }
    for (const line of [{ ...runAnswer('engineSend', 'failed')!, cost: paid }, runAnswer('engineSend', 'failed', ['paid-outline-refused'])!]) expect([line.code, nextStep(line)!.kind]).toEqual(['tool-error', 'sends']);
  });

  it('holds for an original that was only measured: no size was tried, and there is no picture to compare', () => {
    for (const [reason, start] of [['aspect', 'Make the picture'], ['pixel-size', 'Make the picture'], ['View approval has no source SHA-256.', 'Look at this photo']] as const) {
      expect(nextStep(consistencyAnswer('review', [reason], [reason], { width: 1600, height: 1200 }))!.sentence.slice(0, start.length)).toBe(start);
    }
  });

  it('is one for each photo that needs a person, also for a code from a newer tool', () => {
    expect(nextStep({ verdict: 'held', code: 'photo-too-small' })).toMatchObject({ kind: 'free' });
    expect(nextStep({ verdict: 'held', code: 'invented-later' })).toBe(RUN_REMEDIES['needs-a-look']);
    expect(nextStep({ verdict: 'pass', code: null })).toBeNull();
  });
});

describe('writing a run', () => {
  const roots: string[] = [];
  afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true }); });
  const out = async () => { const root = await mkdtemp(join(tmpdir(), 'run-v1-')); roots.push(root); return root; };
  const files = async (root: string) => ({ run: await readFile(join(root, 'run-v1/run.json'), 'utf8'), photos: await readFile(join(root, 'run-v1/photos.ndjson'), 'utf8') });

  it('continues after a crash, and is finished only when every photo of this run has an answer', async () => {
    const root = await out();
    const first = await RunWriter.open(await openRunFolder(root), start(['a.jpg', 'b.jpg', 'gone.jpg']));
    await Promise.all([first.record(photo('a.jpg')), first.record(photo('gone.jpg'))]);
    await appendFile(join(root, 'run-v1/photos.ndjson'), JSON.stringify(photo('b.jpg')));
    expect(readRun(await files(root))).toMatchObject({ ok: true, value: { finished: false, photos: [{ key: 'a.jpg' }, { key: 'gone.jpg' }] } });

    const next = await RunWriter.open(await openRunFolder(root), start(['a.jpg', 'b.jpg'], { runId: 'two' }));
    expect(next.reuse('b.jpg', A)).toBeNull();
    expect(next.reuse('a.jpg', B)).toBeNull();
    expect(next.reuse('a.jpg', A, B)).toBeNull();
    await next.record(photo('b.jpg', { verdict: 'failed', code: 'tool-error', reason: 'Broke.', outputs: [] }));
    await expect(next.finish()).rejects.toThrow('a.jpg');
    expect(next.reuse('a.jpg', A)).toMatchObject({ verdict: 'pass' });
    expect(next.reuse('b.jpg', A)).toBeNull();
    await next.record(photo('b.jpg', { cost: { usdMicros: 40_000, requests: 2 } }));
    expect(await next.finish({ usdMicros: 1, requests: 1 })).toMatchObject({
      runId: 'one', state: 'finished', exit: { code: 0 }, totals: { pass: 2, look: 0, held: 0, failed: 0 }, cost: { usdMicros: 40_001, requests: 3 },
    });
    const done = await files(root);
    expect(done.photos.trim().split('\n')).toHaveLength(2);
    expect(readRun(done)).toMatchObject({ ok: true, value: { finished: true } });
    await expect(next.record(photo('a.jpg'))).rejects.toThrow('ended');
  });

  it('names what it left out without a word in the exit code', async () => {
    const leftOut = [{ path: 'scans/', why: 'subfolder-not-read' }], answers = { smallPhotos: 'finish' };
    const run = await RunWriter.open(await openRunFolder(await out()), start(['a.jpg'], { leftOut, answers }));
    await run.record(photo('a.jpg'));
    expect(await run.finish()).toMatchObject({ exit: { code: 0 }, inputs: { photos: 1 }, leftOut, answers });
  });

  it('takes no answer a tool may not give, and one bad answer does not end the run', async () => {
    const run = await RunWriter.open(await openRunFolder(await out()), start(['a.jpg']));
    await expect(run.record(photo('a.jpg', { outputs: [] }))).rejects.toThrow('no file');
    await expect(run.record(photo('other.jpg'))).rejects.toThrow('not a photo of this run');
    await expect(run.record(photo('a.jpg', { verdict: 'held', code: 'file-unreadable', reason: 'No.', outputs: [] }))).rejects.toThrow('cannot explain');
    await expect(run.record({ ...photo('a.jpg'), decision: 'keep' } as RunPhoto)).rejects.toThrow('reserved');
    await run.record(photo('a.jpg'));
    expect(await run.stop('The disk is full.')).toMatchObject({ state: 'stopped', exit: { code: 1 }, totals: { pass: 1 } });
  });

  it('adds nothing after a line that may be half written', async () => {
    const real = await openRunFolder(await out());
    let broken = true;
    const run = await RunWriter.open({ ...real, append: async (name, text) => { if (broken) { broken = false; await real.append(name, text.slice(0, 9)); throw new Error('disk'); } await real.append(name, text); } }, start(['a.jpg', 'b.jpg']));
    await expect(run.record(photo('a.jpg'))).rejects.toThrow('disk');
    await expect(run.record(photo('b.jpg'))).rejects.toThrow('disk');
    await run.stop('The disk is full.');
    expect(await real.read('photos.ndjson')).toBe('');
  });

  it('keeps the last five records that a new run replaces, and one copy of the same answers', async () => {
    const root = await out(), at = join(root, 'run-v1/earlier'), ended = (minute: number) => () => new Date(Date.UTC(2026, 0, 1, 0, minute));
    const once = async (runId: string, minute: number, ms: number, settings = SETTINGS) => {
      const run = await RunWriter.open(await openRunFolder(root), start(['a.jpg'], { runId, settings }), ended(minute));
      await run.record({ ...photo('a.jpg'), ms, settings });
      return run;
    };
    const kept = async () => (await readdir(at)).sort();
    for (let run = 1; run <= 7; run++) await (await once(`run-${run}`, run, run)).finish();
    expect(await kept()).toEqual(['run-2', 'run-3', 'run-4', 'run-5', 'run-6']);
    // The same command again: its answers are the ones of run-7, and stay one copy.
    for (let run = 8; run <= 12; run++) await (await once(`run-${run}`, run, 7)).finish();
    expect(await kept()).toEqual(['run-11', 'run-3', 'run-4', 'run-5', 'run-6']);
    // A name that would lead out of the folder, on a run that was stopped and then started with other settings.
    await (await once('../../out', 13, 8)).stop('The disk is full.');
    await (await once('last', 14, 9, B)).finish();
    expect(await readdir(root)).toEqual(['run-v1']);
    const outside = createHash('sha256').update('../../out').digest('hex'), copy = (name: string) => readFile(join(at, outside, name), 'utf8');
    expect(readRun({ run: await copy('run.json'), photos: await copy('photos.ndjson') })).toMatchObject({ ok: true, value: { finished: false, run: { runId: '../../out' }, photos: [{ ms: 8 }] } });
    expect(await kept()).toHaveLength(5);
  });

  it('goes on when the earlier record cannot be kept', async () => {
    const root = await out(), said = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const first = await RunWriter.open(await openRunFolder(root), start(['a.jpg']));
    await first.record(photo('a.jpg'));
    await first.finish();
    await writeFile(join(root, 'run-v1/earlier'), 'mine');
    const next = await RunWriter.open(await openRunFolder(root), start(['a.jpg'], { runId: 'two' }));
    expect([next.runId, await readFile(join(root, 'run-v1/earlier'), 'utf8'), said.mock.calls.length]).toEqual(['two', 'mine', 1]);
    said.mockRestore();
  });

  it('saves the command with full paths and copies of the files it read, and never a key', async () => {
    const root = await realpath(await out()), said = vi.spyOn(process.stderr, 'write').mockReturnValue(true), key = 'AIza' + 'b'.repeat(35);
    vi.stubEnv('GEMINI_API_KEY', key);
    const run = (folder: string) => withRunRecord(folder, { tool: 'method run', version: '1', kind: 'check', settings: {}, details: [], photos: [{ key: 'a.jpg', sha256: A }] },
      recorder => recorder.photo({ key: 'a.jpg', sha256: A, outputs: [], answer: { verdict: 'pass', code: null, reason: null } }));
    const request = () => readFile(join(root, 'out/run-v1/request.json'), 'utf8').catch(() => null);
    const cwd = vi.spyOn(process, 'cwd').mockReturnValue(root);
    try {
      for (const name of ['out', 'other']) await mkdir(join(root, name));
      await writeFile(join(root, 'white look.json'), '{"look":1}');
      await writeFile(join(root, 'list.json'), '["a.jpg"]');
      exitCodes(['run', '--method', 'white look.json', '--in', 'photos', '--out=out', '--sources', '@list.json', '--brand-marks', 'off', '--jobs', '2']);
      await run(join(root, 'out'));
      const saved = JSON.parse((await request())!) as RunRequest, { runId } = JSON.parse(await readFile(join(root, 'out/run-v1/run.json'), 'utf8')) as RunRecord;
      expect(saved).toMatchObject({ runId, tool: 'method run', script: 'method', cwd: root, input: join(root, 'photos'), out: join(root, 'out'),
        args: ['run', '--method', join(root, 'white look.json'), '--in', join(root, 'photos'), `--out=${join(root, 'out')}`, '--sources', '@' + join(root, 'list.json'), '--brand-marks', 'off', '--jobs', '2'],
        files: [{ option: '--method', path: join(root, 'white look.json') }, { option: '--sources', path: join(root, 'list.json') }] });
      for (const { path, sha256, copy } of saved.files) {
        const bytes = await readFile(join(root, 'out/run-v1', copy!));
        expect([bytes.equals(await readFile(path)), createHash('sha256').update(bytes).digest('hex')]).toEqual([true, sha256]);
      }
      expect(await request()).not.toContain(key);
      // The Look changes twice. The first run's request keeps the copy it names; one that no request names goes.
      const copies = async () => (await readdir(join(root, 'out/run-v1/request'))).length;
      expect(await copies()).toBe(2);
      await writeFile(join(root, 'white look.json'), '{"look":2}');
      await run(join(root, 'out'));
      expect(await copies()).toBe(3);
      // The next run in the folder is not this command's: the request goes with the record it belongs to.
      exitCodes(['run', '--in', 'photos', '--out', 'other']);
      await run(join(root, 'out'));
      expect([await request(), (await readdir(join(root, 'out/run-v1/earlier'))).length]).toEqual([null, 1]);
      await writeFile(join(root, 'out/run-v1/request', '0'.repeat(16) + '-gone.json'), '{}');
      exitCodes(['run', '--method', 'white look.json', '--in', 'photos', '--out', 'out']);
      await run(join(root, 'out'));
      expect((await readdir(join(root, 'out/run-v1/request'))).filter(name => name.includes('gone'))).toEqual([]);
      expect(said).not.toHaveBeenCalled();
      exitCodes(['run', '--in', 'photos', '--out', 'out', '--parameters', `{"note":"${key}"}`]);
      await run(join(root, 'out'));
      expect([await request(), String(said.mock.calls[0]![0]).includes(key)]).toEqual([null, false]);
    } finally { cwd.mockRestore(); said.mockRestore(); vi.unstubAllEnvs(); }
  });

  it('leaves a folder that is not a run alone', async () => {
    const root = await out(), folder = await openRunFolder(root), mine = join(root, 'run-v1/run.json');
    await writeFile(mine, '{"schema":"something-else"}');
    await expect(RunWriter.open(folder, start(['a.jpg']))).rejects.toThrow('something else');
    expect(await readFile(mine, 'utf8')).toBe('{"schema":"something-else"}');
    const linked = await out();
    await symlink(root, join(linked, 'run-v1'));
    await expect(openRunFolder(linked)).rejects.toThrow('link');
  });
});

describe('the words the tools use today', () => {
  // The type arguments are the check: a word a tool gains is a compile error here until RUN_OUTCOMES has it.
  const words = <Word extends string>(group: Readonly<Record<Word, unknown>>) => Object.keys(group);
  it('all have a meaning', () => {
    const o = RUN_OUTCOMES;
    const groups = [
      words<PhotoVerdict>(o.answer), words<SheetVerdict>(o.marketplaceCheck), words<BatchRow<unknown>['status']>(o.batchJournal), words<TriageStatus>(o.triage),
      words<ImageRow['status']>(o.cataloguePrepare), words<ReturnType<typeof correct>['status']>(o.catalogueFix),
      words<ReturnType<typeof combineReleaseReport>['rows'][number]['status']>(o.catalogueRelease), words<ReleasePersonReading['verdict']>(o.releasePersonCheck),
      words<PaidOutlinePhoto['status']>(o.paidOutline), words<MethodRunRow['status']>(o.methodRun), words<RecordedRunRow['status']>(o.recordedRun),
      words<Photo['status']>(o.cropPhoto), words<Row['status']>(o.cropSize), words<AutomationJobItemStatus>(o.appJobItem),
      words<ProjectPhotoResolvedLookState>(o.appGrid), words<AskSetTileStatus>(o.askSetTile), words<GeneralImageTaskPhase>(o.engineTask),
      words<GeneralImageTaskPhase>(o.engineSend),
    ];
    expect(groups.every(group => group.length > 0)).toBe(true);
    expect(Object.keys(o.appPhotoUnderLook).sort()).toEqual(Object.keys(PHOTO_LOOK_MOVES).sort());
  });

  it('and so do all their reasons that come from a list', () => {
    const reasons = <Word extends string>(list: Readonly<Record<Word, true>>) => Object.keys(list);
    const known = [
      ...reasons<RuleId>({
        background: true, fill: true, size: true, aspect: true, centre: true, halo: true, fringe: true, holes: true, components: true, shadow: true, drift: true,
        subjectArea: true, subjectVisible: true, sourceFrame: true, enlargement: true, segmentation: true, specks: true, subjectContrast: true, backdropLeak: true, debris: true,
      }),
      ...reasons<PhotoDamageKind>({ 'part-gone': true, 'backdrop-left': true, 'pale-turned-white': true, 'lettering-ragged': true }),
      ...reasons<GeneralImageMethodRecipeCheck['metric']>({
        'subject-position': true, 'subject-fill': true, 'background-evenness': true, 'background-residual': true, 'tone-clipping': true, 'source-preservation': true, 'output-size': true,
      }),
      ...reasons<CatalogueOutlierReason>({
        'person-detected': true, 'subject-missing': true, 'subject-unreliable': true, 'output-size-mismatch': true, 'outside-matte-delta': true, 'enlargement-exceeded': true,
        'fill-outlier': true, 'centering-outlier': true, 'background-residual-outlier': true, 'exposure-outlier': true, 'white-balance-outlier': true,
        'corner-mark-residual': true, 'gating-doubt': true,
      }),
      ...reasons<RecordedRunHoldReason>({ 'needs-the-app': true, 'has-a-person': true, 'needs-a-look': true, 'could-not-read': true }),
      // `vendor-mark-removed` is good news, not a reason.
      ...reasons<Exclude<PrepareMarkFinding['reason'], 'vendor-mark-removed'>>({ 'vendor-mark-present': true, 'overlay-text': true, 'source-mark-check-unavailable': true }),
      ...CONTEXT_HOLD_REASONS.filter(reason => reason !== 'unknown'), ...Object.keys(RECORDED_HOLD_REASON_COPY),
    ];
    expect(known.filter(reason => reasonCodeOf(reason) === null)).toEqual([]);
  });

  it('never turn a hold into anything softer', () => {
    for (const { verdicts } of Object.values(RUN_REASONS)) {
      if ((verdicts as readonly string[]).includes('look')) expect(verdicts).toContain('held');
    }
    const strict = { pass: 0, look: 1, held: 2, failed: 3 };
    for (const [group, meanings] of Object.entries(RUN_OUTCOMES)) for (const [word, meaning] of Object.entries(meanings) as [string, readonly [keyof typeof strict, string | null] | null][]) {
      for (const reason of [undefined, 'not a reason', ...Object.keys(RUN_REASONS)]) {
        const answer = runAnswer(group as RunOutcomeGroup, word, reason === undefined ? [] : [reason]);
        if (!meaning) { expect(answer).toBeNull(); continue; }
        expect(strict[answer!.verdict]).toBeGreaterThanOrEqual(strict[meaning[0]]);
        expect(checkRunPhotoToWrite({ ...photo('a.jpg', { outputs: [] }), ...answer })).toMatchObject({ ok: true });
      }
    }
    expect(runAnswer('answer', 'a word from next year')).toMatchObject({ verdict: 'held' });
  });

  it('stand in the column of the page for callers that they have here: a paid outline', async () => {
    const page = await readFile('docs/run-contract.md', 'utf8');
    const cells = page.split('\n').find(line => line.startsWith('| Paid outline |'))!.split('|').slice(2, 6).map(cell => cell.trim());
    const listed = Object.fromEntries((['pass', 'look', 'held', 'failed'] as const).flatMap((verdict, index) => cells[index]!.split(', ').filter(Boolean).map(word => [word, verdict])));
    expect(listed).toEqual({ admitted: 'look', refused: 'held', 'not-sent': 'held', 'kept-here': 'held', failed: 'failed' });
    for (const [word, verdict] of Object.entries(listed)) expect(runAnswer('paidOutline', word), word).toMatchObject({ verdict });
  });

  it('are read out of the forms the tools write', () => {
    const cases: [RunOutcomeGroup, string, string[], object][] = [
      ['answer', 'held', ['too-large: the PNG is over 64 megapixels'], { verdict: 'failed', code: 'file-too-large' }],
      ['catalogueRelease', 'held', ['source-enlargement-required(needs=2.41x,limit=1.50x: supply a larger photo)'], { verdict: 'held', code: 'photo-too-small' }],
      ['methodRun', 'needs-check', ['subject-fill:outside-method-threshold'], { verdict: 'held', code: 'wrong-position' }],
      ['methodRun', 'needs-check', ['internal-method-error'], { verdict: 'failed', code: 'tool-error' }],
      ['cataloguePrepare', 'held', ['qualification:halo(value=3)', 'vendor-mark-present'], { code: 'edge-rim', notes: [{ code: 'logo-or-text' }] }],
      ['catalogueRelease', 'released', ['logo kept: removal unsafe'], { verdict: 'pass', code: null, notes: [{ code: 'logo-kept' }] }],
      ['recordedRun', 'held', ['part-missing'], { verdict: 'held', code: 'product-not-found' }],
      ['engineSend', 'needs-input', [], { verdict: 'held', code: 'needs-an-answer' }],
      ['engineSend', 'held', [], { verdict: 'held', code: 'engine-paused' }],
    ];
    for (const [group, word, reasons, expected] of cases) expect(runAnswer(group, word, reasons)).toMatchObject(expected);
  });

  it('keep the place and the number of each reason beside its code', () => {
    const box = { x: 5, y: 6, width: 7, height: 8 };
    const found = [{ reason: 'vendor mark touches product: kept', box }, 'subject-fill', { reason: 'Source too small: 3.8x', value: 3.8, limit: 2 }, { reason: 'a word from next year', value: 1 }];
    const places = [{ code: 'logo-or-text', box }, { code: 'photo-too-small', value: 3.8, limit: 2 }];
    const look = runAnswer('answer', 'look', found);
    expect(look).toMatchObject({ code: 'logo-or-text', notes: [{ code: 'wrong-position' }, { code: 'photo-too-small' }], at: places });
    expect(runAnswer('answer', 'look', found.slice(3))).toMatchObject({ code: 'needs-a-look', at: [{ code: 'needs-a-look', value: 1 }] });
    expect(runAnswer('answer', 'pass', found)!.at).toEqual(places);
    for (const answer of [look, runAnswer('answer', 'pass', found), runAnswer('batchJournal', 'failed', found)]) {
      expect(checkRunPhotoToWrite({ ...photo('a.jpg', { size: { width: 100, height: 80 }, outputs: [] }), ...answer })).toMatchObject({ ok: true });
    }
    expect(checkRunPhotoToWrite({ ...photo('a.jpg'), at: places })).toMatchObject({ ok: false });
  });
});

describe('a picture that a newer one takes the place of', () => {
  const roots: string[] = [];
  afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true }); });
  const folder = async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'replaced-')));
    roots.push(root);
    await mkdir(join(root, 'images/shopify'), { recursive: true });
    await writeFile(join(root, 'images/shopify/a.png'), 'first');
    return root;
  };
  const NAME = 'images/shopify/a.png', bytes = (text: string) => new TextEncoder().encode(text), mine = () => 'a.jpg';
  const read = (root: string, path: string) => readFile(join(root, path), 'utf8');

  it('is kept, whatever its folder, and listed for its photo', async () => {
    const root = await folder();
    for (const text of ['second', 'third', 'third']) await replaceOutput(root, NAME, bytes(text), mine);
    await setAside(root, NAME, () => 'b.jpg');
    const kept = [NAME, 'images/shopify/a (2).png', 'images/shopify/a (3).png'].map(path => '.replaced-outputs/' + path);
    expect(await Promise.all(kept.map(path => read(root, path)))).toEqual(['first', 'second', 'third']);
    expect((await replacedFiles(root, 'a.jpg')).map(file => file.path)).toEqual(kept.slice(0, 2));
    expect((await replacedFiles(root, 'b.jpg')).map(file => file.path)).toEqual(kept.slice(2));
  });

  it('stays where it is when the new one cannot be written, and is kept once when the run is repeated', async () => {
    const root = await folder(), stopped = async (step: string) => {
      await expect(replaceOutput(root, NAME, bytes('second'), mine)).rejects.toThrow();
      expect([step, await read(root, NAME)]).toEqual([step, 'first']);
    };
    // The new bytes find no room.
    await writeFile(join(root, '.batch-pending'), '');
    await stopped('new');
    await rm(join(root, '.batch-pending'));
    // The copy of the old ones finds none.
    await writeFile(join(root, '.replaced-outputs'), '');
    await stopped('old');
    await rm(join(root, '.replaced-outputs'));
    // Killed after the copy: the next run finds it.
    await replaceOutput(root, NAME, bytes('second'), mine);
    await writeFile(join(root, NAME), 'first');
    await replaceOutput(root, NAME, bytes('second'), mine);
    expect(await readdir(join(root, '.replaced-outputs/images/shopify'))).toEqual(['a.png']);
    expect(await read(root, NAME)).toBe('second');
  });

  it.each(['images', '.replaced-outputs', '.replaced-outputs/images'])('is not moved through a link at %s', async at => {
    const root = await folder(), other = await folder();
    if (at === 'images') await rm(join(root, 'images'), { recursive: true });
    else if (at !== '.replaced-outputs') await mkdir(join(root, '.replaced-outputs'));
    await symlink(at === 'images' ? join(other, 'images') : other, join(root, at));
    const before = (await readdir(other, { recursive: true })).sort();
    await expect(setAside(root, NAME, mine)).rejects.toThrow();
    await expect(replaceOutput(root, NAME, bytes('second'), mine)).rejects.toThrow();
    expect(await read(root, NAME)).toBe('first');
    expect((await readdir(other, { recursive: true })).filter(path => !path.startsWith('.batch-pending')).sort()).toEqual(before);
  });
});

describe('what a command says at the end', () => {
  const finished = { state: 'finished', exit: { code: 0, meaning: '' } } as RunRecord;
  it.each([
    ['all passed', finished, 0, { accepted: true }, 0], ['its own word for "look at some"', finished, 2, { accepted: true }, 0],
    ['a crash after the record', finished, 1, { accepted: true }, 1], ['an error after the record', finished, 0, { accepted: true, error: new Error('x') }, 1],
    ['killed halfway', 'open' as const, 0, { accepted: true }, 1], ['bad arguments', 'none' as const, 1, { accepted: false, error: new Error('x') }, 64],
  ])('shares the exit codes: %s', (_, state, own, ended, code) => {
    expect(sharedExitCode(state, own, ended)).toBe(code);
  });

  it('calls a photo failed when the tool broke on it, whatever the error says', () => {
    const error = "ENOENT: no such file or directory, mkdir '/x'", failed = { verdict: 'failed', code: 'tool-error' };
    expect(oneShapeAnswer('held', 'The photo could not be used: ' + error, true)).toMatchObject(failed);
    expect(fixAnswer('held', [error], error, true)).toMatchObject(failed);
    expect(marketplaceAnswer({ error, outputs: [], verdict: 'held', reason: error } as unknown as Parameters<typeof marketplaceAnswer>[0], false, false).answer).toMatchObject(failed);
    const row = { source: 'a.jpg', status: 'needs-check', verdict: 'held', failures: [error], outputs: [], execution: { failures: [] } } as unknown as MethodRunRow;
    expect(methodAnswer(row, undefined)).toMatchObject(failed);
    expect(methodAnswer({ ...row, execution: { failures: [error] } }, undefined)).toMatchObject({ verdict: 'held' });
  });

  it('names what decided first, and says where it is', () => {
    const box = { x: 1, y: 2, width: 3, height: 4 }, damage = { kind: 'part-gone', reason: 'A line is gone', box, measure: { name: 'outlineLost', value: 0.6, limit: 0.4 } } as const;
    const mark = { paddedBox: box, reason: MARK_TOUCH_REASON } as unknown as ConsistencyMarkEvidence, flag = (metric: string) => ({ metric, measured: null, target: null, tolerance: 0 });
    const tooSmall = 'Source too small: 3.79x enlargement exceeds 2.00x (needs-clean-source)';
    const found = fixFindings({ withheld: [WB_KEPT_NO_REFERENCE, MARK_TOUCH_REASON, tooSmall], marks: [mark], enlargement: 3.7918, flags: [flag('exposure-unmeasurable'), flag('subject-fill')] });
    expect(found.leftAlone).toEqual([WB_KEPT_NO_REFERENCE, 'exposure-unmeasurable']);
    expect(fixAnswer('look', found.deciding, null, false)).toMatchObject({ code: 'photo-too-small', notes: [{ code: 'logo-or-text' }, { code: 'wrong-position' }],
      at: [{ code: 'photo-too-small', value: 3.79, limit: 2 }, { code: 'logo-or-text', box }] });
    const quiet = fixFindings({ withheld: [WB_KEPT_NO_REFERENCE], flags: [] });
    expect(fixAnswer('pass', quiet.deciding, quiet.leftAlone.join('; '), false)).toEqual({ verdict: 'pass', code: null, reason: null, detail: WB_KEPT_NO_REFERENCE });
    const place = { code: 'part-gone', box, value: 0.6, limit: 0.4 }, size = { width: 40, height: 30 };
    expect(fixAnswer('held', fixFindings({ damage: [damage], withheld: [tooSmall], flags: [] }).deciding, null, false)).toMatchObject({ code: 'part-gone', at: [place] });
    const image = { error: null, outputs: [], verdict: 'held', reason: 'A line is gone', damage: [damage], source: size } as unknown as Parameters<typeof marketplaceAnswer>[0];
    expect(marketplaceAnswer(image, true, false).answer).toMatchObject({ code: 'part-gone', at: [place], size });
    const failures = ['source-enlargement-required'], execution = { failures, source: size, requiredEnlargement: 1.52, enlargementLimit: 1.25 };
    expect(methodAnswer({ source: 'a.jpg', status: 'needs-check', verdict: 'held', failures, outputs: [], execution } as unknown as MethodRunRow, undefined))
      .toMatchObject({ code: 'photo-too-small', at: [{ code: 'photo-too-small', value: 1.52, limit: 1.25 }], size });
  });

  it('keeps the record when a tool rounds a box past the edge of the photo', async () => {
    const out = await mkdtemp(join(tmpdir(), 'run-box-')), code = 'logo-or-text', reason = 'A logo.';
    const line = (key: string, box: ToolPhoto['answer']['at']) => ({ key, sha256: A, outputs: [], answer: { verdict: 'look', code, reason, at: box, size: { width: 100, height: 80 } } }) as ToolPhoto;
    try {
      await withRunRecord(out, { tool: 'test:tool', version: '1', kind: 'check', settings: {}, details: [], photos: ['a.jpg', 'b.jpg'].map(key => ({ key, sha256: A })) }, async recorder => {
        await recorder.photo(line('a.jpg', [{ code, box: { x: -1, y: 75, width: 20, height: 6 } }]));
        await recorder.photo(line('b.jpg', [{ code, box: { x: 100, y: 0, width: 5, height: 5 } }]));
      });
      const { finished, photos } = (await readRunIn(out))!;
      expect([finished, ...photos.map(photo => photo.at)]).toEqual([true, [{ code, box: { x: 0, y: 75, width: 19, height: 5 } }], undefined]);
    } finally { await rm(out, { recursive: true }); }
  });

  it('shows every photo that needs a person, and says when the run did not finish', async () => {
    const files = await sample(), read = readRun(files);
    if (!read.ok) throw new Error(read.problem);
    const text = runText(read.value);
    for (const { key, verdict, reason } of read.value.photos) expect([key, text.includes(`  ${key}: ${reason}`)]).toEqual([key, verdict !== 'pass']);
    expect(text.match(/^ {6}next: /gmu)).toHaveLength(read.value.photos.filter(({ verdict }) => verdict !== 'pass').length);
    expect(runText({ ...read.value, finished: false })).toContain('did not finish');
  });
});
