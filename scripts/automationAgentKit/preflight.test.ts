import { describe, expect, it, vi } from 'vitest';
import { SALIENT_OBJECT_MODEL } from '@/lib/segmentation/salientObjectModel';
import {
  AGENTS_CUT_BYTES,
  PREFLIGHT_USAGE,
  RULES_POINTER,
  checkEngineSettingsRow,
  checkIsNetCacheRow,
  main,
  nodeMeetsMinimum,
  parsePreflightArgs,
  parseVersion,
  pointerSurvivesCut,
  preflightReport,
  probePipelineCapabilities,
  type Probe,
} from './preflight';

const missing: Probe = { executable: 'agent', version: null, detail: 'missing' };
const installed: Probe = { executable: 'agent', version: parseVersion('1.5.9'), detail: '1.5.9' };

describe('batch agent preflight', () => {
  it('checks the complete pointer inside a byte cut, including multibyte text', () => {
    const room = AGENTS_CUT_BYTES - Buffer.byteLength(RULES_POINTER);
    expect(pointerSurvivesCut('a'.repeat(room) + RULES_POINTER)).toBe(true);
    expect(pointerSurvivesCut('a'.repeat(room + 1) + RULES_POINTER)).toBe(false);
    expect(pointerSurvivesCut('é'.repeat(Math.floor(room / 2) + 1) + RULES_POINTER)).toBe(false);
    expect(pointerSurvivesCut('No pointer here')).toBe(false);
    expect(pointerSurvivesCut(RULES_POINTER)).toBe(true);
  });

  it('parses CLI and Node version output and rejects malformed versions', () => {
    expect(parseVersion('codex-cli 0.162.1\n')).toMatchObject({ major: 0, minor: 162, patch: 1 });
    expect(parseVersion('1.5.9')).toMatchObject({ major: 1, minor: 5, patch: 9 });
    expect(parseVersion('v26.12.1')).toMatchObject({ major: 26, minor: 12, patch: 1 });
    expect(parseVersion('codex-cli 1.2.3-beta.1')).toMatchObject({ major: 1, minor: 2, patch: 3 });
    for (const output of ['', '1.5', 'error1.5.9', '1.5.9broken', 'not installed']) expect(parseVersion(output)).toBeNull();
  });

  it('checks the Node minimum in both directions, failing closed for unknown ranges', () => {
    expect(nodeMeetsMinimum('v20.0.0', '>=20')).toBe(true);
    expect(nodeMeetsMinimum('v26.12.1', '>=20')).toBe(true);
    expect(nodeMeetsMinimum('v19.9.0', '>=20')).toBe(false);
    expect(nodeMeetsMinimum('v20.1.1', '>=20.1.2')).toBe(false);
    expect(nodeMeetsMinimum('v20.1.2', '>=20.1.2')).toBe(true);
    expect(nodeMeetsMinimum('invalid', '>=20')).toBe(false);
    expect(nodeMeetsMinimum('v26.12.1', '^20')).toBe(false);
  });

  it('exits nonzero only when neither CLI is available', () => {
    expect(preflightReport(RULES_POINTER, 'v26.12.1', '>=20', missing, missing).exitCode).toBe(1);
    for (const probes of [[installed, missing], [missing, installed], [installed, installed]] as const) {
      const report = preflightReport('', 'v18.0.0', '>=20', ...probes);
      expect(report.exitCode).toBe(0);
      expect(report.rows.slice(2).map(row => row.status)).toEqual(['remedy', 'remedy']);
    }
    expect(preflightReport(RULES_POINTER, 'v26.12.1', '>=20', installed, installed).rows.every(row => row.status === 'ready')).toBe(true);
  });

  it('parses optional --pipelines flag and rejects unknown arguments', () => {
    expect(parsePreflightArgs([])).toEqual({ pipelines: false });
    expect(parsePreflightArgs(['--'])).toEqual({ pipelines: false });
    expect(parsePreflightArgs(['--pipelines'])).toEqual({ pipelines: true });
    expect(parsePreflightArgs(['--', '--pipelines'])).toEqual({ pipelines: true });
    expect(() => parsePreflightArgs(['--bogus'])).toThrow(PREFLIGHT_USAGE);

    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect(main(process.cwd(), ['--bogus'])).toBe(2);
      expect(err).toHaveBeenCalledWith(expect.stringContaining(PREFLIGHT_USAGE));
    } finally {
      err.mockRestore();
    }
  });

  it('checks engine.json local model paths and refuses held-out paths without probing them', () => {
    const readText = vi.fn<(_path: string) => string | null>();
    const statPath = vi.fn<(_path: string) => { isFile: boolean; size: number } | null>();

    expect(checkEngineSettingsRow('/tmp/heldout/engine.json', readText, statPath)).toMatchObject({
      check: 'engine.json paths', status: 'remedy', detail: expect.stringContaining('held-out'),
    });
    expect(readText).not.toHaveBeenCalled();

    expect(checkEngineSettingsRow('/tmp/engine.json', () => null, statPath)).toMatchObject({ status: 'remedy', detail: 'Settings file not found' });
    expect(checkEngineSettingsRow('/tmp/engine.json', () => '{bad', statPath)).toMatchObject({ status: 'remedy', detail: 'Invalid JSON in engine.json' });
    expect(checkEngineSettingsRow('/tmp/engine.json', () => '[]', statPath)).toMatchObject({ status: 'remedy' });
    expect(checkEngineSettingsRow('/tmp/engine.json', () => '{}', statPath)).toMatchObject({ status: 'remedy', detail: 'No local model paths configured' });

    const validSam = JSON.stringify({
      'sam31-python': '/opt/sam/python',
      'sam31-checkpoint': '/opt/sam/model.pt',
      'sam31-code-root': '/opt/sam/repo',
    });
    expect(checkEngineSettingsRow('/tmp/engine.json', () => validSam, p => (p.startsWith('/opt/sam/') ? { isFile: !p.endsWith('repo'), size: 1 } : null))).toMatchObject({
      status: 'ready',
      detail: expect.stringContaining('sam31-python'),
    });

    const partialSam = JSON.stringify({ 'sam31-python': '/opt/sam/python' });
    expect(checkEngineSettingsRow('/tmp/engine.json', () => partialSam, () => ({ isFile: true, size: 1 }))).toMatchObject({
      status: 'remedy',
      detail: expect.stringContaining('sam31-checkpoint'),
    });

    const heldoutEntry = JSON.stringify({
      'sam31-python': '/tmp/holdout/python',
      'sam31-checkpoint': '/opt/sam/model.pt',
      'sam31-code-root': '/opt/sam/repo',
    });
    statPath.mockReset();
    statPath.mockReturnValue({ isFile: true, size: 1 });
    expect(checkEngineSettingsRow('/tmp/engine.json', () => heldoutEntry, statPath)).toMatchObject({
      status: 'remedy',
      detail: expect.stringContaining('sam31-python'),
    });
    expect(statPath).not.toHaveBeenCalledWith('/tmp/holdout/python');
  });

  it('checks cached IS-Net model weights locally without downloading', () => {
    const statPath = vi.fn<(_path: string) => { isFile: boolean; size: number } | null>();
    expect(checkIsNetCacheRow('/tmp/heldout/models', statPath)).toMatchObject({ status: 'remedy', detail: expect.stringContaining('held-out') });
    expect(statPath).not.toHaveBeenCalled();

    expect(checkIsNetCacheRow('/tmp/models', () => null)).toMatchObject({ status: 'remedy', detail: expect.stringContaining('not cached') });
    expect(checkIsNetCacheRow('/tmp/models', () => ({ isFile: true, size: 123 }))).toMatchObject({ status: 'remedy', detail: expect.stringContaining('size mismatch') });
    expect(checkIsNetCacheRow('/tmp/models', () => ({ isFile: true, size: SALIENT_OBJECT_MODEL.byteLength }))).toMatchObject({
      status: 'ready',
      detail: expect.stringContaining('cached'),
    });
  });

  it('appends the four pipeline capability rows when requested and preserves default rows and exit codes', () => {
    const readyRows = probePipelineCapabilities({}, {
      python: () => ({ ok: true, detail: '/usr/bin/python3' }),
      chromium: () => ({ ok: true, detail: '/opt/chromium/chrome' }),
      engineSettingsPath: '/tmp/engine.json',
      modelCacheDir: '/tmp/models',
      readText: () => JSON.stringify({
        'sam31-python': '/opt/sam/python',
        'sam31-checkpoint': '/opt/sam/model.pt',
        'sam31-code-root': '/opt/sam/repo',
      }),
      statPath: p => (p.endsWith(SALIENT_OBJECT_MODEL.fileName) ? { isFile: true, size: SALIENT_OBJECT_MODEL.byteLength } : { isFile: true, size: 1 }),
    });
    expect(readyRows.map(row => [row.check, row.status])).toEqual([
      ['Python (isolated NumPy/SciPy)', 'ready'],
      ['Chromium binary', 'ready'],
      ['engine.json paths', 'ready'],
      ['IS-Net model cache', 'ready'],
    ]);

    const remedyRows = probePipelineCapabilities({}, {
      python: () => ({ ok: false, detail: 'missing' }),
      chromium: () => ({ ok: false, detail: 'missing' }),
      engineSettingsPath: '/tmp/engine.json',
      modelCacheDir: '/tmp/models',
      readText: () => null,
      statPath: () => null,
    });
    expect(remedyRows.every(row => row.status === 'remedy')).toBe(true);

    const withoutFlag = preflightReport(RULES_POINTER, 'v26.12.1', '>=20', installed, missing);
    expect(withoutFlag.rows).toHaveLength(4);
    const withFlag = preflightReport(RULES_POINTER, 'v26.12.1', '>=20', installed, missing, remedyRows);
    expect(withFlag.rows).toHaveLength(8);
    expect(withFlag.exitCode).toBe(0);
    expect(preflightReport(RULES_POINTER, 'v26.12.1', '>=20', missing, missing, readyRows).exitCode).toBe(1);
  });
});
