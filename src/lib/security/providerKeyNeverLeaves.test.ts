import { IDBFactory } from 'fake-indexeddb';
import { unzipSync } from 'fflate';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  agentRunReceiptJsonV1,
  agentRunReceiptMarkdownV1,
  buildAgentRunReceiptV1,
} from '@/lib/automation/agent/run/agentRunReceipt';
import { automationReportDetail } from '@/lib/automation/recipe/reports';
import {
  type AutomationRunResult,
} from '@/lib/automation/recipe/runtime';
import { automationRunReportMarkdown } from '@/lib/automation/recipe/automationRunReports';
import { encodePixelsToBlob, type PixelBuffer } from '@/lib/export/exportFormats';
import {
  createProjectSyncApi,
  projectArchiveSha256,
  remoteRowFromProject,
  type SyncClient,
  type SyncResult,
  type SyncableProject,
} from '@/lib/hosted/projectSync';
import { getProviderKey, setProviderKey } from '@/lib/library/providerKeyStore';
import { createGimpshopArchive } from '@/lib/project/gimpshop';
import { createDocument } from '@/model/Document';
import { createGroupLayer } from '@/model/Layer';

/**
 * ADR 0046 puts the user-supplied provider key on the list of things that never
 * leave the device, with one purposeful exception — the provider the user
 * pointed it at. This suite pins the five surfaces that exception does NOT
 * cover, by seeding the real store and then scanning the exact bytes each real
 * serializer emits.
 *
 * Every surface is proven twice. The negative assertion is the contract: the
 * sentinel is absent from the produced bytes. The positive control feeds the
 * same sentinel through an operator-controlled field of the same serializer and
 * proves the scan finds it there — without which an absent-sentinel assertion
 * would pass just as happily against a scanner pointed at the wrong bytes, an
 * empty buffer, or a serializer that silently threw nothing away because it
 * produced nothing at all.
 *
 * The sentinel is deliberately not vendor-shaped: a key-shaped literal fails the
 * build in every mode, and a test file is source too.
 */
const SENTINEL = 'zzzz-never-leaves-sentinel-00000000';

/**
 * Latin-1 rather than UTF-8 so a byte scan of a binary container cannot be
 * derailed by an invalid multi-byte sequence in the pixel data around the text
 * we are looking for. The sentinel is ASCII, so the two agree wherever it
 * matters.
 */
const decoder = new TextDecoder('latin1');

function serializedText(value: string | Uint8Array): string {
  return typeof value === 'string' ? value : decoder.decode(value);
}

/** The scan every assertion below runs, over one serializer's whole output. */
function containsSentinel(...surfaces: readonly (string | Uint8Array)[]): boolean {
  return surfaces.some((surface) => serializedText(surface).includes(SENTINEL));
}

/**
 * A `.gimpshop` archive is deflated, so the raw zip bytes are not the text the
 * writer produced. Expanding every entry — names included — is what makes the
 * scan honest; the positive control below is what proves it.
 */
function archiveText(archive: Uint8Array): string {
  const entries = unzipSync(archive);
  return Object.entries(entries)
    .map(([name, bytes]) => `${name}\n${serializedText(bytes)}`)
    .join('\n');
}

function projectArchive(documentName: string): Promise<Uint8Array> {
  return createGimpshopArchive({
    document: createDocument({
      name: documentName,
      width: 4,
      height: 2,
      layers: [createGroupLayer({ id: 'group', name: 'Group', width: 4, height: 2 })],
    }),
    readLayerPixels: () => null,
    readMaskPixels: () => null,
    viewport: { zoom: 1, panX: 0, panY: 0 },
  });
}

function runResult(notes: readonly string[]): AutomationRunResult {
  return {
    documentName: 'hero.png',
    exportFiles: ['hero.png'],
    notes: [...notes],
    parameters: { strength: '0.5' },
    recipeId: 'recipe-1',
    recipeName: 'Web export',
    steps: [{ index: 0, label: 'Auto enhance', status: 'ran', type: 'apply-photo-action' }],
  };
}

function receiptInput(model: string): Record<string, unknown> {
  return {
    model,
    profile: 'agentic-reasoning-v1',
    budget: { maxTurns: 8, maxMutations: 4, maxVisualObservations: 5 },
    counts: { turns: 1, mutations: 1, visualObservations: 0 },
    terminal: { stage: 'finished', status: 'agent-completed' },
    journal: [
      {
        turn: 1,
        actionId: 'local-action-id',
        kind: 'execution',
        tool: 'gimpshop.add_adjustment',
        outcome: 'ok',
        sideEffect: 'mutation',
        revisionBefore: 3,
        revisionAfter: 4,
        summaryCode: 'executed',
        errorCode: null,
      },
    ],
    readResults: [],
  };
}

function opaquePixels(): PixelBuffer {
  const data = new Uint8Array(4 * 2 * 4);
  for (let index = 0; index < data.length; index += 1) {
    data[index] = (index * 7) % 256;
  }
  return { width: 4, height: 2, data };
}

function exportBytes(author: string): Promise<ArrayBuffer> {
  return encodePixelsToBlob(opaquePixels(), { format: 'png', metadata: { author } })
    .then((blob) => blob.arrayBuffer());
}

function syncableProject(name: string): SyncableProject {
  return {
    id: 'proj-1',
    name,
    notes: 'Best of summer',
    colorTag: 'blue',
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_100_000,
    documents: [
      {
        id: 'doc-1',
        title: 'hero.png',
        width: 1920,
        height: 1080,
        layerCount: 4,
        thumbnail: 'data:image/png;base64,AAAA',
        addedAt: 1_700_000_050_000,
        source: { kind: 'snapshot' },
      },
    ],
  };
}

/**
 * Records everything a caller hands the transport. `projectSync` reads no
 * IndexedDB itself — callers supply the data — so the payload is built here the
 * way the sync engine builds it, and both halves (the row columns and the
 * Storage object) are captured.
 */
function recordingSyncClient(): { client: SyncClient; sent: (string | Uint8Array)[] } {
  const sent: (string | Uint8Array)[] = [];
  const ok = (data: unknown): SyncResult => ({ data, error: null });
  const client: SyncClient = {
    from() {
      return {
        select() {
          return Object.assign(Promise.resolve(ok([])), { eq: () => Promise.resolve(ok([])) });
        },
      };
    },
    storage: {
      from() {
        return {
          upload(path: string, body: unknown) {
            sent.push(path);
            sent.push(body as Uint8Array);
            return Promise.resolve(ok({ path }));
          },
          download: () => Promise.resolve(ok(new Uint8Array())),
          remove: () => Promise.resolve(ok(null)),
        };
      },
    },
    rpc(name, args) {
      if (name === 'get_project_backup_protocol_v2') return Promise.resolve(ok({
        protocolVersion: 2,
        legacyMutationsDenied: true,
        maxManifestItems: 64,
        maxObjectBytes: 52_428_800,
        prepareTtlSeconds: 900,
        idempotencyRetentionSeconds: 2_592_000,
      }));
      if (name === 'commit_project_backup_write_v2') {
        sent.push(JSON.stringify(args?.metadata));
        return Promise.resolve(ok({
          outcome: 'committed',
          operationId: args?.operation_id,
          generation: '44444444-4444-4444-8444-444444444444',
          rev: 1,
          exists: true,
        }));
      }
      return Promise.resolve(ok(null));
    },
  };
  return { client, sent };
}

beforeEach(async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  await setProviderKey('openai', SENTINEL);
});

describe('a stored provider key never leaves the device', () => {
  it('is really in the store while every surface below is serialized', async () => {
    expect(await getProviderKey('openai')).toBe(SENTINEL);
  });

  it('never reaches a saved project file', async () => {
    expect(archiveText(await projectArchive(SENTINEL))).toContain(SENTINEL);

    expect(containsSentinel(archiveText(await projectArchive('Campaign')))).toBe(false);
  });

  it('never reaches a recipe run report', async () => {
    const leaky = runResult([SENTINEL]);
    expect(containsSentinel(
      automationRunReportMarkdown(leaky),
      JSON.stringify(automationReportDetail('run', leaky, 'panel')),
    )).toBe(true);

    const result = runResult(['Exported at 2x.']);
    expect(containsSentinel(
      automationRunReportMarkdown(result),
      JSON.stringify(automationReportDetail('run', result, 'panel')),
    )).toBe(false);
  });

  it('never reaches an Agent Run receipt', () => {
    const leaky = buildAgentRunReceiptV1(receiptInput(SENTINEL));
    expect(leaky).not.toBeNull();
    expect(containsSentinel(
      agentRunReceiptJsonV1(leaky!),
      agentRunReceiptMarkdownV1(leaky!),
    )).toBe(true);

    const receipt = buildAgentRunReceiptV1(receiptInput('gemini-3.6-flash'));
    expect(receipt).not.toBeNull();
    expect(containsSentinel(
      agentRunReceiptJsonV1(receipt!),
      agentRunReceiptMarkdownV1(receipt!),
    )).toBe(false);
  });

  it('produces no Agent Run receipt at all from a run state carrying a key', () => {
    // Stronger than "the key is filtered out": the receipt grammar is closed
    // over exact own keys, so a run-state value that a future wiring mistake
    // decorated with a key yields no artifact rather than a redacted one. Both
    // nesting depths are pinned, because a stowaway is as likely to ride on a
    // journal entry as on the run itself.
    const withRunKey = { ...receiptInput('gemini-3.6-flash'), providerKey: SENTINEL };
    expect(buildAgentRunReceiptV1(withRunKey)).toBeNull();

    const base = receiptInput('gemini-3.6-flash');
    const withEntryKey = {
      ...base,
      journal: (base.journal as readonly Record<string, unknown>[])
        .map((entry) => ({ ...entry, providerKey: SENTINEL })),
    };
    expect(buildAgentRunReceiptV1(withEntryKey)).toBeNull();
  });

  it('never reaches an exported image', async () => {
    expect(containsSentinel(new Uint8Array(await exportBytes(SENTINEL)))).toBe(true);

    expect(containsSentinel(new Uint8Array(await exportBytes('Ada Lovelace')))).toBe(false);
  });

  it('never reaches the cloud-backup upload payload', async () => {
    const archive = await projectArchive('Campaign');
    const operationId = '55555555-5555-4555-8555-555555555555';
    const userId = '11111111-1111-4111-8111-111111111111';

    const leaky = recordingSyncClient();
    const leakyApi = await createProjectSyncApi(leaky.client, userId);
    await leakyApi.mutations?.commitWrite(operationId, remoteRowFromProject(syncableProject(SENTINEL)));
    expect(containsSentinel(...leaky.sent)).toBe(true);

    const captured = recordingSyncClient();
    const api = await createProjectSyncApi(captured.client, userId);
    await api.mutations?.commitWrite(operationId, remoteRowFromProject(syncableProject('Trip photos')));
    const digest = await projectArchiveSha256(archive);
    await api.mutations?.uploadPreparedArchive({
      documentId: 'doc-1',
      path: `${userId}/v2/proj-1/44444444-4444-4444-8444-444444444444/${operationId}/doc-1/${digest}.gimpshop`,
      sha256: digest,
      byteLength: archive.length,
    }, archive);
    expect(captured.sent.length).toBeGreaterThan(0);
    expect(containsSentinel(...captured.sent)).toBe(false);
    expect(containsSentinel(archiveText(archive))).toBe(false);
  });
});
