import { describe, expect, it } from 'vitest';
import { AGENTS_CUT_BYTES, RULES_POINTER, nodeMeetsMinimum, parseVersion, pointerSurvivesCut, preflightReport, type Probe } from './preflight';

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
});
