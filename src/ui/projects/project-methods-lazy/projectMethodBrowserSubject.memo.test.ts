import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import * as methodLocalSam from '@/lib/automation/generalImage/methodLocalSam';
import { sampleTestSources, sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { editMethodVersion } from '@/lib/automation/generalImage/methodVersionModel';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import type { LocalMethodSource } from '@/lib/automation/generalImage/methodLocalRunner';
import { SALIENT_OBJECT_MODEL } from '@/lib/segmentation/salientObjectModel';
import type { LibraryProject } from '@/lib/library/types';
import * as localObjectEvidence from '@/ui/canvas/segmentation-lazy/localObjectEvidence';
import { browserProjectMethodSubjectEvidence, clearBrowserSubjectEvidenceMemo } from './projectMethodBrowserSubject';
import { tryProjectMethodOnSamples } from './projectMethodFlow';

type Evidence = NonNullable<LocalMethodSource['evidence']>;
const realResolve = methodLocalSam.resolveMethodSubject;

let resolve: MockInstance<typeof methodLocalSam.resolveMethodSubject>;
let segmentObject: ReturnType<typeof vi.fn>;
beforeEach(() => {
  clearBrowserSubjectEvidenceMemo();
  resolve = vi.spyOn(methodLocalSam, 'resolveMethodSubject');
  const size = SALIENT_OBJECT_MODEL.size;
  segmentObject = vi.fn(async () => ({ width: size, height: size, alpha: new Uint8Array(size * size).fill(128) }));
  vi.spyOn(localObjectEvidence, 'browserLocalObjectModel').mockReturnValue({ segmentObject, segmentPeople: async () => null });
});
afterEach(() => { vi.restoreAllMocks(); clearBrowserSubjectEvidenceMemo(); });

function withArtifact(version: GeneralImageMethodVersion, edit: (artifact: Record<string, unknown>) => void): GeneralImageMethodVersion {
  const definition = structuredClone(version.definition);
  if (definition.schema !== 'general-image-method-v6') throw new Error('Expected a local Look');
  edit(definition.artifact as unknown as Record<string, unknown>);
  return { ...version, definition };
}
const evidenceOf = (version: GeneralImageMethodVersion, source: LocalMethodSource, signal?: AbortSignal,
  options?: Parameters<typeof browserProjectMethodSubjectEvidence>[3]) =>
  browserProjectMethodSubjectEvidence(version.definition, source, signal, options) as Promise<Evidence>;

describe('on-device subject evidence memo', () => {
  it('measures each sample once when the same Look is tried again with only the margin changed', async () => {
    const sources = await sampleTestSources(3);
    const project: LibraryProject = { id: 'project', name: 'Project', createdAt: 1, updatedAt: 1, documents: sources.map((s, i) => ({ id: s.identity,
      title: `Photo ${i}`, width: s.width, height: s.height, layerCount: 1, thumbnail: null, addedAt: 1,
      source: { kind: 'snapshot' as const, tileDocumentId: `tile-${i}` } })) };
    const readSource = async (_project: LibraryProject, id: string) => sources.find(s => s.identity === id)!;
    const version = await sampleTestVersion();
    const wider = (await editMethodVersion(version, [version], { parameters: { margin: 0.15 } }))!;
    expect(wider.contentDigest).not.toBe(version.contentDigest);
    const seen: Evidence[][] = [[], []];
    let pass = 0;
    const subject: typeof browserProjectMethodSubjectEvidence = async (...args) => {
      const evidence = await browserProjectMethodSubjectEvidence(...args);
      seen[pass]!.push(evidence!);
      return evidence;
    };
    const ids = sources.map(s => s.identity);
    const first = await tryProjectMethodOnSamples(project, version, {}, ids, readSource, undefined, undefined, subject, null);
    pass = 1;
    const second = await tryProjectMethodOnSamples(project, wider, {}, ids, readSource, undefined, undefined, subject, null);
    expect(first.every(t => t.trial) && second.every(t => t.trial)).toBe(true);
    // Rule 12 counter: main computes 6 (3 per pass); the memo computes 3.
    expect(resolve).toHaveBeenCalledTimes(3);
    seen[1]!.forEach((evidence, i) => expect(evidence).toBe(seen[0]![i]));
    clearBrowserSubjectEvidenceMemo();
    for (const [i, source] of sources.entries()) {
      const cold = await evidenceOf(wider, source);
      expect(cold).not.toBe(seen[1]![i]);
      expect(seen[1]![i]).toEqual(cold);
    }
    expect(resolve).toHaveBeenCalledTimes(6);
  });

  it('measures again when the photo or any subject setting of the Look changes', async () => {
    const [source] = await sampleTestSources(1);
    const version = await sampleTestVersion();
    await evidenceOf(version, source!);
    expect(resolve).toHaveBeenCalledTimes(1);
    await evidenceOf(version, { ...source!, rgba: source!.rgba.slice() });
    expect(resolve).toHaveBeenCalledTimes(1);
    const changedPixel = source!.rgba.slice();
    changedPixel[0] = changedPixel[0]! ^ 1;
    await evidenceOf(version, { ...source!, rgba: changedPixel });
    expect(resolve).toHaveBeenCalledTimes(2);
    await evidenceOf(version, { ...source!, markEvidence: { width: source!.width, height: source!.height, pixelDigest: 'f'.repeat(64) } });
    expect(resolve).toHaveBeenCalledTimes(3);
    const edits: [string, (artifact: Record<string, unknown>) => void][] = [
      ['edge clipped', artifact => {
        const helpers = artifact.helpers as { op: string }[];
        artifact.helpers = helpers.map(h => h.op === 'frame-subject' ? { ...h, edgeClipped: 'anchor-flush' } : h);
      }],
      ['logo policy', artifact => { artifact.logos = { policy: 'remove' }; }],
      ['margin marks', artifact => { artifact.marginText = 'check'; }],
      ['subject noun', artifact => { artifact.subjectPrompt = 'bottle'; }],
    ];
    for (const [name, edit] of edits) {
      const before = resolve.mock.calls.length;
      await evidenceOf(withArtifact(version, edit), source!);
      expect(resolve.mock.calls.length, name).toBe(before + 1);
    }
  });

  it('never stores an aborted or rejected call, and shares one computation between concurrent calls', async () => {
    const [source] = await sampleTestSources(1);
    const version = await sampleTestVersion();
    // The shared computation is held until its own signal stops, which happens only once every waiter has left.
    let stopped = false;
    resolve.mockImplementationOnce(async (_artifact, _source, options) => {
      await new Promise(done => options!.signal!.addEventListener('abort', done));
      stopped = true;
      return options!.signal!.throwIfAborted() as never;
    });
    const controller = new AbortController();
    const aborted = evidenceOf(version, source!, controller.signal);
    await vi.waitFor(() => expect(resolve).toHaveBeenCalledTimes(1));
    controller.abort(new DOMException('stop', 'AbortError'));
    await expect(aborted).rejects.toThrow('stop');
    await vi.waitFor(() => expect(stopped).toBe(true));
    await evidenceOf(version, source!);
    expect(resolve).toHaveBeenCalledTimes(2);

    clearBrowserSubjectEvidenceMemo();
    resolve.mockRejectedValueOnce(new Error('model crashed'));
    await expect(evidenceOf(version, source!)).rejects.toThrow('model crashed');
    const [a, b] = await Promise.all([evidenceOf(version, source!), evidenceOf(version, source!)]);
    expect(resolve).toHaveBeenCalledTimes(4);
    expect(a).toBe(b);

    // One waiter leaving does not stop the computation another waiter still needs.
    clearBrowserSubjectEvidenceMemo();
    let release = () => {};
    resolve.mockImplementationOnce(async (...args) => {
      await new Promise<void>(done => { release = done; });
      expect(args[2]!.signal!.aborted).toBe(false);
      return realResolve(...args);
    });
    const leaving = new AbortController();
    const left = evidenceOf(version, source!, leaving.signal);
    const stays = evidenceOf(version, source!);
    await vi.waitFor(() => expect(resolve).toHaveBeenCalledTimes(5));
    leaving.abort(new DOMException('left', 'AbortError'));
    await expect(left).rejects.toThrow('left');
    release();
    expect((await stays).pixelDigest).toBeTruthy();
    expect(resolve).toHaveBeenCalledTimes(5);
  });

  it('does not memoise capability, prepared-matte or capability-bound calls', async () => {
    const [source] = await sampleTestSources(1);
    const version = await sampleTestVersion();
    await evidenceOf(version, source!, undefined, { capabilitySessions: new Map() });
    await evidenceOf(version, source!, undefined, { capabilitySessions: new Map() });
    expect(resolve).toHaveBeenCalledTimes(2);
    await evidenceOf(version, source!, undefined, { readClassical: async () => undefined });
    await evidenceOf(version, source!, undefined, { readClassical: async () => undefined });
    expect(resolve).toHaveBeenCalledTimes(4);
    const bound = withArtifact(version, artifact => {
      artifact.capabilities = [{ capabilityId: 'c', enabled: false, stage: 'pre-subject', outputKind: 'exclusion-mask' }];
    });
    await evidenceOf(bound, source!);
    await evidenceOf(bound, source!);
    expect(resolve).toHaveBeenCalledTimes(6);
  });
});
