import { describe, expect, it, vi } from 'vitest';
import { CAPABILITY_RUNTIME_DIGEST } from '@/lib/automation/generalImage/capability/capabilityProof';
import { buildMethodCapabilityBinding } from '@/lib/automation/generalImage/methodRecipeProtocol';
import { sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import type { AutomationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { PROJECT_METHOD_JOB_KIND } from '@/lib/automation/project/jobs/projectMethodTypes';
import type { AutomationJobItem, AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import { blobMatchesExportFormat } from '@/lib/export/encode';
import type { LibraryProject } from '@/lib/library/types';
import { HAND_BUILT_DEFAULTS, handBuiltMethodVersion } from './projectMethodHandBuilt';
import { PROJECT_METHOD_SUBJECT_REASONS } from './projectMethodsCopy';
import {
  exportProofSheetBlob,
  isProofSheetAbort,
  loadProofSheetDataset,
  planProofSheetPages,
  PROOF_SHEET_MAX_TALL_HEIGHT,
  PROOF_SHEET_PAGE_HEIGHT,
  PROOF_SHEET_PAGE_WIDTH,
  proofSheetLookSummary,
  type ProofSheetDataset,
  type ProofSheetEntry,
} from './projectMethodProofSheet';
import { PROJECT_METHOD_PROOF_SHEET_COPY as COPY } from './projectMethodProofSheetCopy';

function solidPixels(width: number, height: number, rgb: readonly [number, number, number]) {
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    rgba[i * 4] = rgb[0];
    rgba[i * 4 + 1] = rgb[1];
    rgba[i * 4 + 2] = rgb[2];
    rgba[i * 4 + 3] = 255;
  }
  return { width, height, rgba };
}

function makeEntries(kept: number, ready: number, checks: number): ProofSheetEntry[] {
  const entries: ProofSheetEntry[] = [];
  let ordinal = 0;
  for (let i = 0; i < kept; i += 1, ordinal += 1) {
    entries.push({
      jobId: 'job-1',
      ordinal,
      documentRefId: `kept-${i + 1}`,
      title: `kept-${i + 1}.jpg`,
      thumbnail: null,
      bucket: 'kept',
      reason: null,
    });
  }
  for (let i = 0; i < ready; i += 1, ordinal += 1) {
    entries.push({
      jobId: 'job-1',
      ordinal,
      documentRefId: `ready-${i + 1}`,
      title: `ready-${i + 1}.jpg`,
      thumbnail: null,
      bucket: 'ready',
      reason: null,
    });
  }
  for (let i = 0; i < checks; i += 1, ordinal += 1) {
    entries.push({
      jobId: 'job-1',
      ordinal,
      documentRefId: `check-${i + 1}`,
      title: `check-${i + 1}.jpg`,
      thumbnail: null,
      bucket: 'needs-check',
      reason: PROJECT_METHOD_SUBJECT_REASONS.multiple,
    });
  }
  return entries;
}

describe('projectMethodProofSheet', () => {
  it('formats the look settings in one plain line and summarizes counts without jargon', async () => {
    const version = await handBuiltMethodVersion({
      ...HAND_BUILT_DEFAULTS,
      name: 'Shop Square',
      request: 'White square',
      background: '#ffffff',
      margin: 0.075,
      shadow: 'keep',
      size: { width: 1000, height: 1000 },
    });
    const summary = proofSheetLookSummary(version);
    expect(summary).toEqual({
      lookName: 'Shop Square',
      settingsLine: 'White background, 7.5% margin, 1000 × 1000 px',
    });

    const limits = { maxCodeBytes: 4096, maxMemoryBytes: 8 * 1024 * 1024, maxFuel: 2_000_000, maxMilliseconds: 250 } as const;
    const bindingOn = await buildMethodCapabilityBinding({
      capabilityId: 'hold-kits',
      name: 'Hold kits',
      sentence: 'Hold multi-part kits.',
      runtime: 'capability-js-v1',
      stdRevision: 'capability-std-v2',
      runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
      stage: 'pre-check',
      inputKind: 'photo-rgba8',
      outputKind: 'verdict',
      limits,
      source: 'function run() { return new Uint8Array([1, 0]); }',
      proofDigest: '1'.repeat(64),
    });
    const bindingOff = await buildMethodCapabilityBinding({
      capabilityId: 'clean-banner',
      name: 'Clear top heading',
      sentence: 'Erase heading banner.',
      runtime: 'capability-js-v1',
      stdRevision: 'capability-std-v2',
      runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
      stage: 'pre-subject',
      inputKind: 'photo-rgba8',
      outputKind: 'exclusion-mask',
      regionBound: { scope: 'exterior-only', maxChangedFraction: 0.25 },
      limits,
      source: 'function run(p, std) { return std.u8(p.width * p.height); }',
      proofDigest: '2'.repeat(64),
      enabled: false,
    });
    const withSteps = await handBuiltMethodVersion({
      ...HAND_BUILT_DEFAULTS,
      name: 'Shop Square',
      request: 'White square',
      background: '#ffffff',
      margin: 0.075,
      shadow: 'keep',
      size: { width: 1000, height: 1000 },
      capabilities: [bindingOn, bindingOff],
    });
    expect(proofSheetLookSummary(withSteps).settingsLine).toBe(
      'White background, 7.5% margin, 1000 × 1000 px · Steps in this look: Hold kits, Clear top heading (off)',
    );

    const dataset: ProofSheetDataset = {
      projectName: 'Catalogue',
      lookName: summary.lookName,
      settingsLine: summary.settingsLine,
      entries: makeEntries(42, 0, 3),
      keptTotal: 42,
      readyTotal: 0,
      checksTotal: 3,
    };

    const allPlan = planProofSheetPages(dataset, 'all', 12, 'Nov 18, 2026');
    expect(allPlan.pages).toHaveLength(5);
    expect(allPlan.pages[0]?.header.countsLine).toBe('42 kept · 3 need a check');
    expect(allPlan.pages.slice(0, 4).every((page) => page.kind === 'pairs')).toBe(true);
    expect(allPlan.pages[4]).toMatchObject({
      kind: 'checks',
      totalChecks: 3,
    });

    const keptOnly = planProofSheetPages(dataset, 'kept', 6, 'Nov 18, 2026');
    expect(keptOnly.pages).toHaveLength(7);
    expect(keptOnly.pages.every((page) => page.kind === 'pairs')).toBe(true);
    expect(keptOnly.pages[0]?.header.countsLine).toBe('42 kept');
  });

  it('bounds single contact-sheet height across 500-photo catalogues', () => {
    const dataset: ProofSheetDataset = {
      projectName: 'Large Shop',
      lookName: 'Square',
      settingsLine: 'White background, 10% margin, 600 × 600 px',
      entries: makeEntries(500, 0, 12),
      keptTotal: 500,
      readyTotal: 0,
      checksTotal: 12,
    };
    const plan = planProofSheetPages(dataset, 'all', 12, 'Nov 18, 2026');
    expect(plan.pages).toHaveLength(43);
    expect(plan.tallDimensions.height).toBeLessThanOrEqual(PROOF_SHEET_MAX_TALL_HEIGHT);
    expect(plan.tallDimensions.width).toBeGreaterThan(250);
  });

  it('merges saved-look runs in project order without losing earlier kept photos', async () => {
    const version = await sampleTestVersion();
    const project: LibraryProject = {
      id: 'proj',
      name: 'Mailboxes',
      createdAt: 10,
      updatedAt: 20,
      documents: ['a', 'b', 'c'].map((id) => ({
        id,
        title: `${id}.jpg`,
        width: 100,
        height: 100,
        layerCount: 1,
        thumbnail: null,
        addedAt: 10,
        source: { kind: 'snapshot', tileDocumentId: `tile-${id}` },
      })),
    };
    const job1 = {
      id: 'job-1',
      status: 'succeeded',
      lease: null,
      createdAt: 100,
      updatedAt: 101,
      plan: {
        kind: PROJECT_METHOD_JOB_KIND,
        recipeId: version.methodId,
        target: { kind: 'project', projectId: 'proj' },
        projectMethod: {
          projectCreatedAt: 10,
          versionJson: JSON.stringify(version),
          targets: [{ documentRefId: 'a' }, { documentRefId: 'b' }],
        },
      },
    } as unknown as AutomationJobRecord;
    const job2 = {
      ...job1,
      id: 'job-2',
      createdAt: 200,
      updatedAt: 201,
      plan: {
        ...job1.plan,
        projectMethod: {
          ...job1.plan.projectMethod!,
          targets: [{ documentRefId: 'c' }],
        },
      },
    } as unknown as AutomationJobRecord;

    const ledgerByJob: Record<string, AutomationJobItem[]> = {
      'job-1': [
        {
          jobId: 'job-1',
          ordinal: 0,
          attachmentId: 'm:0',
          documentRefId: 'a',
          status: 'succeeded',
          startedAt: 1,
          endedAt: 2,
          exportCount: 0,
          skipReason: null,
          methodResult: { candidateId: 'c0', payloadDigest: '0'.repeat(64), storageBytes: 1, executionJson: '{}' },
          methodKeep: {
            operationId: 'op-a',
            state: 'kept',
            publication: {
              operationId: 'op-a',
              commandId: 'cmd-a',
              versionId: 'op-a',
              headTileDocumentId: 'tile-a',
              priorHeadTileDocumentId: 'prior-a',
              documentRevision: 1,
            },
          },
        } as AutomationJobItem,
        {
          jobId: 'job-1',
          ordinal: 1,
          attachmentId: 'm:1',
          documentRefId: 'b',
          status: 'skipped',
          startedAt: 1,
          endedAt: 2,
          exportCount: 0,
          skipReason: 'raw',
          methodFailureJson: JSON.stringify({ failures: ['more-than-one-product'] }),
        } as AutomationJobItem,
      ],
      'job-2': [
        {
          jobId: 'job-2',
          ordinal: 0,
          attachmentId: 'm:0',
          documentRefId: 'c',
          status: 'succeeded',
          startedAt: 1,
          endedAt: 2,
          exportCount: 0,
          skipReason: null,
          methodResult: { candidateId: 'c2', payloadDigest: '0'.repeat(64), storageBytes: 1, executionJson: '{}' },
        } as AutomationJobItem,
      ],
    };

    const database = {
      list: async () => ({ jobs: [job1, job2] }),
      load: async (id: string) => ({ job: [job1, job2].find((j) => j.id === id) ?? null }),
      listItems: async (id: string) => ({ items: ledgerByJob[id] ?? [], corruptCount: 0 }),
    } as unknown as Pick<AutomationJobsDatabase, 'list' | 'listItems' | 'load'>;

    const method = {
      methodId: version.methodId,
      name: 'Saved Mailbox Look',
      versions: [{ version, proof: {} as never, stale: false }],
    };

    const dataset = await loadProofSheetDataset(project, { kind: 'method', method }, [job1, job2], database);
    expect(dataset.lookName).toBe('Saved Mailbox Look');
    expect(dataset.entries.map((entry) => [entry.documentRefId, entry.bucket, entry.jobId, entry.reason])).toEqual([
      ['a', 'kept', 'job-1', null],
      ['b', 'needs-check', 'job-1', PROJECT_METHOD_SUBJECT_REASONS.multiple],
      ['c', 'ready', 'job-2', null],
    ]);
  });

  it('renders multi-page PDF and single tall PNG page-by-page and stops cleanly on abort', async () => {
    const entries = makeEntries(5, 3, 2);
    const dataset: ProofSheetDataset = {
      projectName: 'Catalogue',
      lookName: 'Clean White',
      settingsLine: 'White background, 7.5% margin, 600 × 600 px',
      entries,
      keptTotal: 5,
      readyTotal: 3,
      checksTotal: 2,
    };
    const plan = planProofSheetPages(dataset, 'all', 6, 'Nov 18, 2026');
    expect(plan.pages).toHaveLength(3);

    const readMethodCandidate = vi.fn(async (_jobId: string, ordinal: number) => ({
      id: `cand-${ordinal}`,
      jobId: 'job-1',
      ordinal,
      candidate: {
        source: solidPixels(640, 480, [180, 90, 40]),
        preview: solidPixels(600, 600, [255, 255, 255]),
        transform: { scale: 0.8, translateX: 60, translateY: 120 },
      },
      nativePixels: {} as never,
      receipt: { failures: [] } as never,
      payloadDigest: '0'.repeat(64),
    }));

    const progressSteps: Array<[number, number]> = [];
    const pdfBlob = await exportProofSheetBlob({
      plan,
      format: 'pdf',
      database: { readMethodCandidate } as unknown as Pick<AutomationJobsDatabase, 'readMethodCandidate'>,
      decodeThumbnail: async () => solidPixels(120, 120, [90, 120, 160]),
      onProgress: (page, total) => progressSteps.push([page, total]),
    });

    expect(progressSteps).toEqual([
      [1, 3],
      [2, 3],
      [3, 3],
    ]);
    expect(readMethodCandidate).toHaveBeenCalledTimes(8);
    expect(await blobMatchesExportFormat(pdfBlob, 'pdf')).toBe(true);
    const pdfText = new TextDecoder('latin1').decode(await pdfBlob.arrayBuffer());
    expect(pdfText).toContain('/Type /Pages /Kids [3 0 R 6 0 R 9 0 R] /Count 3');

    const pngBlob = await exportProofSheetBlob({
      plan,
      format: 'png',
      database: { readMethodCandidate } as unknown as Pick<AutomationJobsDatabase, 'readMethodCandidate'>,
      decodeThumbnail: async () => solidPixels(120, 120, [90, 120, 160]),
    });
    expect(await blobMatchesExportFormat(pngBlob, 'png')).toBe(true);
    const pngBytes = new Uint8Array(await pngBlob.arrayBuffer());
    const view = new DataView(pngBytes.buffer);
    expect(view.getUint32(16, false)).toBe(PROOF_SHEET_PAGE_WIDTH);
    expect(view.getUint32(20, false)).toBe(3 * PROOF_SHEET_PAGE_HEIGHT + 2 * 16);

    // Cancellation stops before reading subsequent pages
    readMethodCandidate.mockClear();
    const controller = new AbortController();
    let abortedError: unknown = null;
    try {
      await exportProofSheetBlob({
        plan,
        format: 'pdf',
        database: { readMethodCandidate } as unknown as Pick<AutomationJobsDatabase, 'readMethodCandidate'>,
        onProgress: (page) => {
          if (page === 2) controller.abort();
        },
        signal: controller.signal,
      });
    } catch (error) {
      abortedError = error;
    }
    expect(isProofSheetAbort(abortedError)).toBe(true);
    expect(readMethodCandidate).toHaveBeenCalledTimes(6);
    expect(COPY.cancelled).toContain('Cancelled');
  });
});
