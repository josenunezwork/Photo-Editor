import { describe, expect, it, vi } from 'vitest';
import type { Sha256Hex } from '@/lib/automation/core/digest';
import { buildDeliveryPlanV1, type DeliveryPlanV1 } from './deliveryPlan';
import { buildDeliveryManifestV1, type DeliveryManifestV1 } from './productionManifest';
import {
  DELIVERY_FORMAT_EXTENSIONS_V1,
  planDeliveryExportV1,
  runDeliveryExportV1,
  summariseDeliveryExportV1,
} from './deliveryExport';
import { FIXTURE_BRIEF_V2, deliveryContextV2, parsedFixtureSpecV2 } from './__fixtures__/deliveryFixtures';

const EVIDENCE = '3'.repeat(64) as Sha256Hex;

async function plan(classIds: readonly string[]): Promise<DeliveryPlanV1> {
  const result = await buildDeliveryPlanV1({
    spec: parsedFixtureSpecV2(800, 1_000),
    reflow: null,
    classIds,
    brief: FIXTURE_BRIEF_V2,
    context: deliveryContextV2(),
    hasDocumentSource: true,
  });
  if (result.code !== 'planned') throw new Error(`expected a plan, got ${result.code}`);
  return result.plan;
}

async function manifest(classIds: readonly string[]): Promise<DeliveryManifestV1> {
  return buildDeliveryManifestV1({
    plan: await plan(classIds),
    format: 'pdf',
    evidenceDigest: EVIDENCE,
    kit: null,
    renders: () => null,
  });
}

function fakeFile(name: string): File {
  return new File([new Uint8Array([1, 2, 3])], name, { type: 'application/pdf' });
}

describe('delivery export queue', () => {
  it('names each deliverable by its stable class id and the format extension', async () => {
    const record = await manifest(['poster-a3-proof', 'social-square', 'social-story']);
    expect(planDeliveryExportV1(record, 'pdf').map((entry) => entry.fileName))
      .toEqual(['poster_a3_proof.pdf', 'social_square.pdf', 'social_story.pdf']);
    expect(planDeliveryExportV1(record, 'svg').map((entry) => entry.fileName))
      .toEqual(['poster_a3_proof.svg', 'social_square.svg', 'social_story.svg']);
    expect(planDeliveryExportV1(record, 'tokens-json')[0]?.fileName).toBe('poster_a3_proof.tokens.json');
  });

  it('has one extension per format and no duplicates that would collide', () => {
    const extensions = Object.values(DELIVERY_FORMAT_EXTENSIONS_V1);
    expect(new Set(extensions).size).toBe(extensions.length);
    for (const extension of extensions) expect(extension.startsWith('.')).toBe(true);
  });

  it('preserves manifest order and marks a refused deliverable unexportable', async () => {
    const record = await manifest(['poster-a2-300', 'social-square']);
    const entries = planDeliveryExportV1(record, 'pdf');
    expect(entries.map((entry) => entry.classId)).toEqual(['poster-a2-300', 'social-square']);
    expect(entries[0]?.exportable).toBe(false);
    expect(entries[1]?.exportable).toBe(true);
  });

  it('never writes a file for a deliverable that was never produced', async () => {
    const record = await manifest(['poster-a2-300', 'social-square']);
    const download = vi.fn();
    const summary = await runDeliveryExportV1(record, 'pdf', {
      resolveFile: async (entry) => fakeFile(entry.fileName),
      download,
    });
    expect(download).toHaveBeenCalledTimes(1);
    expect(download.mock.calls[0]?.[1]).toBe('social_square.pdf');
    expect(summary.total).toBe(2);
    expect(summary.succeeded).toBe(1);
    expect(summary.failed).toEqual([{
      id: 'poster-a2-300',
      title: 'Poster A2 (300 dpi)',
      reason: 'This deliverable was refused and never produced, so there is nothing to export.',
    }]);
  });

  it('exports a FAILING deliverable, because failing means measured-and-wrong, not withheld', async () => {
    const record = await manifest(['web-banner-leaderboard']);
    expect(record.entries[0]?.status).toBe('failing');
    const download = vi.fn();
    const summary = await runDeliveryExportV1(record, 'png', {
      resolveFile: async (entry) => fakeFile(entry.fileName),
      download,
    });
    expect(summary.succeeded).toBe(1);
    expect(download).toHaveBeenCalledTimes(1);
  });

  it('collects a per-deliverable failure instead of aborting the batch', async () => {
    const record = await manifest(['social-square', 'social-story']);
    const download = vi.fn();
    const summary = await runDeliveryExportV1(record, 'pdf', {
      resolveFile: async (entry) => {
        if (entry.classId === 'social-square') throw new Error('tile store is empty');
        return fakeFile(entry.fileName);
      },
      download,
    });
    expect(summary).toMatchObject({ total: 2, succeeded: 1 });
    expect(summary.failed[0]?.reason).toBe('tile store is empty');
    expect(download).toHaveBeenCalledTimes(1);
  });

  it('reports an unresolvable deliverable rather than writing an empty file', async () => {
    const record = await manifest(['social-square']);
    const download = vi.fn();
    const summary = await runDeliveryExportV1(record, 'pdf', {
      resolveFile: async () => null,
      download,
    });
    expect(download).not.toHaveBeenCalled();
    expect(summary.succeeded).toBe(0);
    expect(summary.failed[0]?.reason).toContain('pixels could not be read');
  });

  it('summarises without claiming anything was delivered', () => {
    expect(summariseDeliveryExportV1({ total: 0, succeeded: 0, failed: [] }))
      .toBe('There are no deliverables to export.');
    expect(summariseDeliveryExportV1({ total: 3, succeeded: 3, failed: [] }))
      .toBe('Exported all 3 deliverables.');
    expect(summariseDeliveryExportV1({
      total: 3, succeeded: 1, failed: [{ id: 'a', title: 'A', reason: 'x' }, { id: 'b', title: 'B', reason: 'y' }],
    })).toBe('Exported 1 of 3 deliverables. 2 could not be exported.');
    expect(summariseDeliveryExportV1({ total: 2, succeeded: 0, failed: [
      { id: 'a', title: 'A', reason: 'x' }, { id: 'b', title: 'B', reason: 'y' },
    ] })).toBe('Could not export any of the 2 deliverables.');
    // Nothing written and nothing recorded as failing is NOT a complete delivery.
    // Deciding success from an empty failure list alone would announce
    // "Exported all 3 deliverables." for a queue that wrote no bytes at all.
    expect(summariseDeliveryExportV1({ total: 3, succeeded: 0, failed: [] }))
      .toBe('Could not export any of the 3 deliverables.');
    expect(summariseDeliveryExportV1({ total: 3, succeeded: 2, failed: [] }))
      .not.toContain('all');
  });
});
