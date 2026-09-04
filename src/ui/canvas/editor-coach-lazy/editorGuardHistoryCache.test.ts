import { describe, expect, it } from 'vitest';

import type { AgentEditCriticReportV1 } from '@/lib/automation/agent/agentEditCritic';
import type { AgentImageInspectionV1 } from '@/lib/automation/agent/agentImageInspection';
import type { Command } from '@/state/history';

import { EditorGuardHistoryCacheV1 } from './editorGuardHistoryCache';

function inspection(digest: string): AgentImageInspectionV1 {
  return Object.freeze({
    digest,
    metrics: Object.freeze({ clipping: Object.freeze({ highlights: 0, shadows: 0 }) }),
    sampleCount: 1024,
    scope: 'document' as const,
    version: 'agent-image-inspection-v1' as const,
  });
}

const REPORT: AgentEditCriticReportV1 = Object.freeze({
  findings: Object.freeze([]),
  unverifiable: Object.freeze([]),
  version: 'agent-edit-critic-v1' as const,
});

function command(label: string): Command {
  return { label, do: () => undefined, undo: () => undefined } as unknown as Command;
}

function record(
  cache: EditorGuardHistoryCacheV1,
  cmd: Command,
  overrides: Partial<Parameters<EditorGuardHistoryCacheV1['record']>[0]> = {},
) {
  return cache.record({
    afterInspection: inspection('after-' + cmd.label),
    checkpointDiff: null,
    command: cmd,
    documentRevision: 1,
    entryIndexAtCapture: 0,
    generation: 1,
    report: REPORT,
    ...overrides,
  });
}

describe('EditorGuardHistoryCacheV1', () => {
  it('records nothing before a session is seeded', () => {
    const cache = new EditorGuardHistoryCacheV1();
    expect(cache.sessionId).toBeNull();
    expect(cache.baseline).toBeNull();
    expect(record(cache, command('Brush'))).toBeNull();
    expect(cache.size).toBe(0);
  });

  it('binds one commit to the seeded predecessor and advances the baseline', () => {
    const cache = new EditorGuardHistoryCacheV1();
    const opened = inspection('opened');
    cache.beginSession('doc-a#1', opened);

    const brush = command('Brush');
    const entry = record(cache, brush, { entryIndexAtCapture: 0, generation: 7 });

    expect(entry?.predecessorInspection).toBe(opened);
    expect(entry?.documentSessionId).toBe('doc-a#1');
    expect(entry?.entryIndexAtCapture).toBe(0);
    expect(entry?.generation).toBe(7);
    expect(cache.entryFor(brush)).toBe(entry);
    // The after state is now the predecessor of whatever comes next.
    expect(cache.baseline).toBe(entry?.afterInspection);
  });

  it('keys on the command object, so a reused index never reads a stale entry', () => {
    const cache = new EditorGuardHistoryCacheV1();
    cache.beginSession('doc-a#1', inspection('opened'));
    const first = command('Brush');
    const second = command('Levels');
    record(cache, first, { entryIndexAtCapture: 0 });
    record(cache, second, { entryIndexAtCapture: 0 });

    expect(cache.entryFor(first)).not.toBe(cache.entryFor(second));
    expect(cache.entryFor(first)?.entryIndexAtCapture).toBe(cache.entryFor(second)?.entryIndexAtCapture);
    expect(cache.entryFor(command('Brush'))).toBeNull();
  });

  it('reuses the same entry across undo and redo of one command', () => {
    const cache = new EditorGuardHistoryCacheV1();
    cache.beginSession('doc-a#1', inspection('opened'));
    const brush = command('Brush');
    const entry = record(cache, brush);

    // Undo/redo never mint a new command object, so the entry is still exact.
    cache.retain([brush]);
    expect(cache.entryFor(brush)).toBe(entry);
  });

  it('transfers predecessor evidence when a coalesced command replaces the top row', () => {
    const cache = new EditorGuardHistoryCacheV1();
    const opened = inspection('opened');
    cache.beginSession('doc-a#1', opened);

    const first = command('Opacity');
    record(cache, first);
    const replacement = command('Opacity');
    const coalesced = record(cache, replacement, {
      afterInspection: inspection('after-coalesced'),
      replaces: first,
    });

    // The predecessor is the state before the WHOLE gesture, not mid-drag.
    expect(coalesced?.predecessorInspection).toBe(opened);
    expect(coalesced?.afterInspection.digest).toBe('after-coalesced');
    expect(cache.entryFor(first)).toBeNull();
    expect(cache.size).toBe(1);
  });

  it('refuses a coalesce over a command it never recorded', () => {
    const cache = new EditorGuardHistoryCacheV1();
    cache.beginSession('doc-a#1', inspection('opened'));
    const unknown = command('Ghost');
    const baselineBefore = cache.baseline;

    expect(record(cache, command('Opacity'), { replaces: unknown })).toBeNull();
    expect(cache.size).toBe(0);
    expect(cache.baseline).toBe(baselineBefore);
  });

  it('purges commands the live timeline no longer holds (branch and trim)', () => {
    const cache = new EditorGuardHistoryCacheV1();
    cache.beginSession('doc-a#1', inspection('opened'));
    const kept = command('Brush');
    const dropped = command('Levels');
    record(cache, kept);
    record(cache, dropped);

    cache.retain([kept]);
    expect(cache.entryFor(kept)).not.toBeNull();
    expect(cache.entryFor(dropped)).toBeNull();
  });

  it('discards everything when the document session changes', () => {
    const cache = new EditorGuardHistoryCacheV1();
    cache.beginSession('doc-a#1', inspection('opened-a'));
    const brush = command('Brush');
    record(cache, brush);

    // Same document id, reopened: a NEW session, so ABA cannot resurrect it.
    cache.beginSession('doc-a#2', inspection('opened-a-again'));
    expect(cache.entryFor(brush)).toBeNull();
    expect(cache.sessionId).toBe('doc-a#2');
  });

  it('keeps entries when the same session is re-seeded after an aborted capture', () => {
    const cache = new EditorGuardHistoryCacheV1();
    cache.beginSession('doc-a#1', inspection('opened'));
    const brush = command('Brush');
    const entry = record(cache, brush);

    const reseeded = inspection('re-read');
    cache.beginSession('doc-a#1', reseeded);
    expect(cache.entryFor(brush)).toBe(entry);
    expect(cache.baseline).toBe(reseeded);
  });

  it('clear() drops the session, the baseline and every entry', () => {
    const cache = new EditorGuardHistoryCacheV1();
    cache.beginSession('doc-a#1', inspection('opened'));
    const brush = command('Brush');
    record(cache, brush);

    cache.clear();
    expect(cache.sessionId).toBeNull();
    expect(cache.baseline).toBeNull();
    expect(cache.entryFor(brush)).toBeNull();
    expect(record(cache, command('Next'))).toBeNull();
  });

  it('evicts the oldest recorded entry past its bound', () => {
    const cache = new EditorGuardHistoryCacheV1({ maxEntries: 2 });
    cache.beginSession('doc-a#1', inspection('opened'));
    const first = command('One');
    const second = command('Two');
    const third = command('Three');
    record(cache, first);
    record(cache, second);
    record(cache, third);

    expect(cache.size).toBe(2);
    expect(cache.entryFor(first)).toBeNull();
    expect(cache.entryFor(third)).not.toBeNull();
  });

  it('retains a missing checkpoint diff as null rather than inventing one', () => {
    const cache = new EditorGuardHistoryCacheV1();
    cache.beginSession('doc-a#1', inspection('opened'));
    const entry = record(cache, command('Brush'), { checkpointDiff: null });
    expect(entry?.checkpointDiff).toBeNull();
  });
});
