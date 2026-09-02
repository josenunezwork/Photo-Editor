import { describe, expect, it } from 'vitest';

import {
  AGENT_RUN_RESTORE_POINT_REFUSAL_COPY,
  AGENT_RUN_RESTORE_POINT_VERSION,
  parseAgentRunRestorePointV1,
  type AgentRunRestorePointRefusalV1,
  type AgentRunRestorePointV1,
} from './agentRunRestorePoint';

function makePoint(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    version: AGENT_RUN_RESTORE_POINT_VERSION,
    projectId: 'library-project-7f5a2c9e-1b2d-4c3e-9f10-abcdefabcdef',
    refId: 'library-doc-ref-11111111-2222-3333-4444-555555555555',
    tileDocumentId: 'library-doc-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
    capturedAt: 1_724_800_000_000,
    revisionAtCapture: 42,
    fidelity: 'editable',
    ...overrides,
  };
}

describe('parseAgentRunRestorePointV1', () => {
  it('round-trips a well-formed record, frozen, with every field intact', () => {
    const parsed = parseAgentRunRestorePointV1(makePoint());
    expect(parsed).toEqual(makePoint());
    expect(Object.isFrozen(parsed)).toBe(true);
    // Round trip: the parsed record re-parses to an equal record.
    expect(parseAgentRunRestorePointV1(parsed)).toEqual(parsed);
  });

  it('accepts the non-crypto createId fallback grammar (base36 with hyphens)', () => {
    const parsed = parseAgentRunRestorePointV1(
      makePoint({
        projectId: 'library-project-m0h3x9-k2j4hq8z',
        refId: 'library-doc-ref-m0h3x9-1a2b3c4d5e',
        tileDocumentId: 'library-doc-m0h3x9-9z8y7x6w',
      }),
    );
    expect(parsed).not.toBeNull();
  });

  it('rejects a wrong or missing version', () => {
    expect(parseAgentRunRestorePointV1(makePoint({ version: 'agent-run-restore-point-v2' }))).toBeNull();
    expect(parseAgentRunRestorePointV1(makePoint({ version: 1 }))).toBeNull();
  });

  it('rejects an unbounded or malformed projectId', () => {
    expect(parseAgentRunRestorePointV1(makePoint({ projectId: '' }))).toBeNull();
    expect(parseAgentRunRestorePointV1(makePoint({ projectId: '-starts-with-hyphen' }))).toBeNull();
    expect(parseAgentRunRestorePointV1(makePoint({ projectId: 'a'.repeat(129) }))).toBeNull();
    expect(parseAgentRunRestorePointV1(makePoint({ projectId: 42 }))).toBeNull();
  });

  it('rejects a malformed refId', () => {
    expect(parseAgentRunRestorePointV1(makePoint({ refId: 'has spaces' }))).toBeNull();
    expect(parseAgentRunRestorePointV1(makePoint({ refId: null }))).toBeNull();
  });

  it('rejects a malformed tileDocumentId', () => {
    expect(parseAgentRunRestorePointV1(makePoint({ tileDocumentId: 'tile/©id' }))).toBeNull();
    expect(parseAgentRunRestorePointV1(makePoint({ tileDocumentId: undefined }))).toBeNull();
  });

  it('rejects a non-integer, negative, or out-of-epoch capturedAt', () => {
    expect(parseAgentRunRestorePointV1(makePoint({ capturedAt: -1 }))).toBeNull();
    expect(parseAgentRunRestorePointV1(makePoint({ capturedAt: 1.5 }))).toBeNull();
    expect(parseAgentRunRestorePointV1(makePoint({ capturedAt: 8.65e15 }))).toBeNull();
    expect(parseAgentRunRestorePointV1(makePoint({ capturedAt: '0' }))).toBeNull();
  });

  it('rejects a non-integer or negative revisionAtCapture', () => {
    expect(parseAgentRunRestorePointV1(makePoint({ revisionAtCapture: -1 }))).toBeNull();
    expect(parseAgentRunRestorePointV1(makePoint({ revisionAtCapture: 0.5 }))).toBeNull();
    expect(parseAgentRunRestorePointV1(makePoint({ revisionAtCapture: Number.MAX_SAFE_INTEGER + 2 }))).toBeNull();
  });

  it('rejects a fidelity outside the two-member union', () => {
    expect(parseAgentRunRestorePointV1(makePoint({ fidelity: 'lossy' }))).toBeNull();
    expect(parseAgentRunRestorePointV1(makePoint({ fidelity: '' }))).toBeNull();
    expect(parseAgentRunRestorePointV1(makePoint({ fidelity: undefined }))).toBeNull();
    expect(parseAgentRunRestorePointV1(makePoint({ fidelity: 'flattened' }))).not.toBeNull();
  });

  it('rejects extra own names, missing names, and non-records', () => {
    expect(parseAgentRunRestorePointV1(makePoint({ extra: true }))).toBeNull();
    const missing = makePoint();
    delete missing.tileDocumentId;
    expect(parseAgentRunRestorePointV1(missing)).toBeNull();
    expect(parseAgentRunRestorePointV1(null)).toBeNull();
    expect(parseAgentRunRestorePointV1([])).toBeNull();
    expect(parseAgentRunRestorePointV1('agent-run-restore-point-v1')).toBeNull();
  });
});

describe('AGENT_RUN_RESTORE_POINT_REFUSAL_COPY', () => {
  it('carries one non-empty sentence per refusal code', () => {
    const codes: readonly AgentRunRestorePointRefusalV1[] = [
      'document-not-in-library',
      'document-source-not-snapshot',
      'version-slots-full',
      'snapshot-capacity-unavailable',
      'capture-failed',
      'library-write-refused',
    ];
    for (const code of codes) {
      expect(AGENT_RUN_RESTORE_POINT_REFUSAL_COPY[code].length).toBeGreaterThan(0);
    }
    expect(Object.keys(AGENT_RUN_RESTORE_POINT_REFUSAL_COPY).sort()).toEqual([...codes].sort());
  });

  it('names the Add-to-Library remedy on the untracked-document refusal', () => {
    expect(AGENT_RUN_RESTORE_POINT_REFUSAL_COPY['document-not-in-library']).toContain(
      'Add this document to a Library project',
    );
  });
});

describe('type shape', () => {
  it('keeps the record to ids and integers only — no title, name, or label field', () => {
    const parsed = parseAgentRunRestorePointV1(makePoint()) as AgentRunRestorePointV1;
    expect(Object.keys(parsed).sort()).toEqual([
      'capturedAt',
      'fidelity',
      'projectId',
      'refId',
      'revisionAtCapture',
      'tileDocumentId',
      'version',
    ]);
  });
});
