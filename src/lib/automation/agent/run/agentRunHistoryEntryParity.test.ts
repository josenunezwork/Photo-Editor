/**
 * IMP62 B1 — a stored history row has one exact optional-key grammar.
 *
 * The store and its analytical readers all use `readExactDataRecord`, whose
 * fail-closed membership check makes a missing optional name reject the whole
 * row. This suite protects both directions of that contract:
 *
 * - a production-shaped row carrying the rewind and restore-point fields must
 *   survive the store and remain readable by Compare, Insights, and the
 *   delegation track record;
 * - every exact-shape reader of a history entry must use the one shared
 *   optional-name constant. The reader inventory is exact, so a fifth reader
 *   is a hard failure until this parity suite deliberately admits it.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';

import { IDBFactory } from 'fake-indexeddb';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

import { buildAgentDelegationTrackRecordV1 } from '@/lib/automation/agent/delegation/agentDelegationTrackRecord';
import { compareAgentRuns } from './agentRunComparison';
import {
  AgentRunHistoryStore,
  type AgentRunHistoryAppendInputV1,
  type AgentRunHistoryEntryV1,
} from './agentRunHistoryStore';
import { AGENT_RUN_HISTORY_ENTRY_OPTIONAL_NAMES } from './agentRunHistoryEntryNames';
import { buildAgentRunInsightsV1 } from './agentRunInsights';
import { AGENT_RUN_RESTORE_POINT_VERSION } from './agentRunRestorePoint';

const HISTORY_ENTRY_REQUIRED_NAMES = [
  'schemaVersion',
  'id',
  'endedAt',
  'terminalStatus',
  'receipt',
  'goalText',
  'telemetry',
] as const;

const EXPECTED_HISTORY_ENTRY_READERS = [
  'lib/automation/agent/delegation/agentDelegationTrackRecord.ts',
  'lib/automation/agent/run/agentRunComparison.ts',
  'lib/automation/agent/run/agentRunHistoryStore.ts',
  'lib/automation/agent/run/agentRunInsights.ts',
] as const;

const SHARED_OPTIONAL_NAMES_IDENTIFIER =
  'AGENT_RUN_HISTORY_ENTRY_OPTIONAL_NAMES';

function rewindLedger(): NonNullable<AgentRunHistoryAppendInputV1['rewind']> {
  return {
    version: 'agent-run-rewind-ledger-v1',
    pageSessionId: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
    documentId: 'doc-history-parity',
    generation: 1,
    checkpoints: [
      {
        actionId: 'action-history-parity',
        tool: 'gimpshop.add_adjustment',
        revisionBefore: 1,
        revisionAfter: 2,
        undoCommandId: 'agent-history-1',
      },
    ],
    undoDepthAfterFirstMutation: 1,
    rewoundToIndex: null,
  };
}

function entryInput(
  id: string,
  endedAt: number,
  withOptionalProofs: boolean,
): AgentRunHistoryAppendInputV1 {
  return {
    id,
    endedAt,
    terminalStatus: 'agent-completed',
    goalText: 'Brighten the midtones',
    receipt: {
      version: 'agent-run-receipt-v1',
      model: 'agent-local-planner-v1',
      profile: 'agentic-reasoning-v1',
      budget: { maxTurns: 8, maxMutations: 4, maxVisualObservations: 5 },
      counts: {
        turns: 1,
        provenMutations: 1,
        mutationAuthorityConsumed: 1,
        visualObservations: 0,
        attemptsReverted: 0,
        mutationAuthorityRefunded: 0,
      },
      terminal: { stage: 'finished', status: 'agent-completed' },
      journal: [
        {
          turn: 1,
          kind: 'execution',
          tool: 'gimpshop.add_adjustment',
          outcome: 'ok',
          sideEffect: 'mutation',
          revisionBefore: 1,
          revisionAfter: 2,
          summaryCode: 'executed',
          errorCode: null,
        },
      ],
      inspections: [],
    },
    telemetry: {
      version: 'agent-run-telemetry-summary-v1',
      elapsedMs: 1_000,
      provider: {
        requestCount: 0,
        totalLatencyMs: 0,
        maxLatencyMs: 0,
        lastLatencyMs: null,
        recentLatenciesMs: [],
      },
      turns: { used: 1, cap: 8 },
      mutationAuthority: { used: 1, cap: 4 },
      provenMutations: 1,
      visualObservations: { used: 0, cap: 5 },
    },
    ...(withOptionalProofs
      ? {
          rewind: rewindLedger(),
          restorePoint: {
            version: AGENT_RUN_RESTORE_POINT_VERSION,
            projectId: 'library-project-history-parity',
            refId: 'library-ref-history-parity',
            tileDocumentId: 'library-tile-history-parity',
            capturedAt: 1_750_000_000_000,
            revisionAtCapture: 1,
            fidelity: 'editable' as const,
          },
        }
      : {}),
  };
}

function autopilotEntryInput(): AgentRunHistoryAppendInputV1 {
  const base = entryInput('run-autopilot', 3_000, false);
  return {
    ...base,
    goalText: '',
    receipt: {
      ...base.receipt,
      model: 'gemini-2.5-pro',
      budget: { maxTurns: 24, maxMutations: 8, maxVisualObservations: 12 },
      counts: {
        turns: 0,
        provenMutations: 0,
        mutationAuthorityConsumed: 0,
        visualObservations: 0,
        attemptsReverted: 0,
        mutationAuthorityRefunded: 0,
      },
      journal: [],
      inspections: [],
    },
    telemetry: {
      ...base.telemetry,
      turns: { used: 0, cap: 24 },
      mutationAuthority: { used: 0, cap: 8 },
      provenMutations: 0,
      visualObservations: { used: 0, cap: 12 },
    },
    autopilot: {
      version: 'agent-autopilot-settlement-v1',
      authorizationBasis: 'autopilot-initial-submit',
      outputDocumentId: null,
      outcome: 'stopped',
      counts: {
        elapsedMs: 1_000,
        mutationAttempts: 0,
        provenMutationSuccesses: 0,
        providerRequestsObserved: 0,
        providerRequestsUpperBound: 0,
        turns: 0,
        visualObservations: 0,
      },
      finalEvidence: 'none',
    },
  };
}

interface EntryReaderSite {
  readonly line: number;
  readonly optionalInitializer: string;
  readonly path: string;
}

function productionSourceFiles(directory: string): readonly string[] {
  const files: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...productionSourceFiles(path));
      continue;
    }
    if (
      /\.tsx?$/u.test(entry.name) &&
      !/\.(?:test|spec)\.tsx?$/u.test(entry.name)
    )
      files.push(path);
  }
  return files;
}

function property(
  object: ts.ObjectLiteralExpression,
  name: string,
): ts.PropertyAssignment | null {
  for (const member of object.properties) {
    if (!ts.isPropertyAssignment(member)) continue;
    const memberName = member.name;
    if (
      (ts.isIdentifier(memberName) || ts.isStringLiteral(memberName)) &&
      memberName.text === name
    )
      return member;
  }
  return null;
}

function stringArray(
  expression: ts.Expression,
): readonly string[] | null {
  if (!ts.isArrayLiteralExpression(expression)) return null;
  const values: string[] = [];
  for (const element of expression.elements) {
    if (!ts.isStringLiteral(element)) return null;
    values.push(element.text);
  }
  return values;
}

function sameNames(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length) return false;
  const expected = new Set(right);
  return left.every((name) => expected.has(name));
}

function historyEntryReaderSites(): readonly EntryReaderSite[] {
  const sourceRoot = resolve(import.meta.dirname, '../../../..');
  const sites: EntryReaderSite[] = [];
  for (const path of productionSourceFiles(sourceRoot)) {
    const source = readFileSync(path, 'utf8');
    // A matching object must have a property named `required`. Without any
    // escape character that spelling must occur literally; escaped identifiers
    // and strings always take the unchanged full-parser path.
    if (!source.includes('required') && !source.includes('\\')) continue;
    const tree = ts.createSourceFile(
      path,
      source,
      ts.ScriptTarget.Latest,
      true,
      path.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
    );
    const visit = (node: ts.Node): void => {
      if (ts.isCallExpression(node) && node.arguments.length >= 2) {
        const shape = node.arguments[1];
        if (shape && ts.isObjectLiteralExpression(shape)) {
          const required = property(shape, 'required');
          const requiredNames = required
            ? stringArray(required.initializer)
            : null;
          if (
            requiredNames &&
            sameNames(requiredNames, HISTORY_ENTRY_REQUIRED_NAMES)
          ) {
            const optional = property(shape, 'optional');
            sites.push({
              line:
                tree.getLineAndCharacterOfPosition(node.getStart(tree)).line +
                1,
              optionalInitializer:
                optional && ts.isIdentifier(optional.initializer)
                  ? optional.initializer.text
                  : optional
                    ? optional.initializer.getText(tree)
                    : '<missing>',
              path: relative(sourceRoot, path),
            });
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(tree);
  }
  return sites.sort((left, right) => left.path.localeCompare(right.path));
}

async function storedEntries(): Promise<readonly AgentRunHistoryEntryV1[]> {
  const store = new AgentRunHistoryStore({ indexedDb: new IDBFactory() });
  expect((await store.append(entryInput('run-earlier', 1_000, false))).status)
    .toBe('stored');
  expect((await store.append(entryInput('run-later', 2_000, true))).status)
    .toBe('stored');
  expect((await store.append(autopilotEntryInput())).status).toBe('stored');

  const listed = await store.list();
  if (listed.status !== 'listed') throw new Error('expected stored rows');
  expect(listed.corruptCount).toBe(0);
  expect(listed.entries).toHaveLength(3);
  return listed.entries;
}

describe('stored run-history entry optional-key parity', () => {
  it('exports the frozen, exhaustive optional-name grammar', () => {
    expect(AGENT_RUN_HISTORY_ENTRY_OPTIONAL_NAMES).toEqual([
      'rewind',
      'outcome',
      'restorePoint',
      'planBoard',
      'autopilot',
    ]);
    expect(Object.isFrozen(AGENT_RUN_HISTORY_ENTRY_OPTIONAL_NAMES)).toBe(true);
  });

  it('round-trips rewind + restorePoint through the history store', async () => {
    const entries = await storedEntries();
    const later = entries.find((entry) => entry.id === 'run-later');
    expect(later?.rewind).toEqual(rewindLedger());
    expect(later?.restorePoint?.tileDocumentId).toBe(
      'library-tile-history-parity',
    );
  });

  it('round-trips the Autopilot sibling without ordinary authority artifacts', async () => {
    const entries = await storedEntries();
    const autopilot = entries.find((entry) => entry.id === 'run-autopilot');
    expect(autopilot).toMatchObject({
      goalText: '',
      autopilot: {
        version: 'agent-autopilot-settlement-v1',
        authorizationBasis: 'autopilot-initial-submit',
        outcome: 'stopped',
      },
    });
    expect(autopilot).not.toHaveProperty('rewind');
    expect(autopilot).not.toHaveProperty('outcome');
    expect(autopilot).not.toHaveProperty('restorePoint');
    expect(autopilot).not.toHaveProperty('planBoard');
  });

  it('compares a rewind + restorePoint row instead of refusing it', async () => {
    const entries = await storedEntries();
    const later = entries.find((entry) => entry.id === 'run-later');
    const earlier = entries.find((entry) => entry.id === 'run-earlier');
    if (!later || !earlier) throw new Error('expected both stored rows');
    expect(compareAgentRuns(earlier, later).status).toBe('compared');
  });

  it('includes a rewind + restorePoint row in Insights', async () => {
    const insights = buildAgentRunInsightsV1(await storedEntries());
    expect(insights.runsAnalyzed).toBe(3);
    expect(insights.excludedEntries).toBe(0);
  });

  it('includes a rewind + restorePoint row in the delegation record', async () => {
    const delegation = buildAgentDelegationTrackRecordV1(
      await storedEntries(),
    );
    expect(delegation.runsAnalyzed).toBe(3);
    expect(delegation.excludedEntries).toBe(0);
  });

  it('discovers the complete reader set and requires the shared optional-name constant', () => {
    const sites = historyEntryReaderSites();
    expect(sites.map((site) => site.path)).toEqual(
      EXPECTED_HISTORY_ENTRY_READERS,
    );
    expect(
      sites.map(({ optionalInitializer, path }) => ({
        optionalInitializer,
        path,
      })),
    ).toEqual(
      EXPECTED_HISTORY_ENTRY_READERS.map((path) => ({
        optionalInitializer: SHARED_OPTIONAL_NAMES_IDENTIFIER,
        path,
      })),
    );
  });
});
