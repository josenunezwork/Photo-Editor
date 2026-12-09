import { expect, it } from 'vitest';
import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { digestGeneralImageMethodDefinition, parseStoredGeneralImageMethodVersion } from '@/lib/automation/generalImage/methodProtocol';
import type { LibraryProject } from '@/lib/library/types';
import {
  askSetProjectLookCandidates, askSetProjectLookSamples, askSetProjectLookSettings, askSetToProjectLook,
  pickAskSetLookSamples, replaceAskSetLookSample, sameAskSetProjectLookSettings, toggleAskSetLookSample,
} from './askSetToProjectLook';

const intent = readAskSetRequest('put all products on white, fill 88% of the frame, 1000 × 1000',
  { availableSetCount: 3 })!;
const size = { width: 1000, height: 1000 };

it('translates and round-trips framing, background and preservation settings as a fresh Project Look', async () => {
  const settings = askSetProjectLookSettings(intent, size);
  expect(settings?.margin).toBeCloseTo(0.06);
  const version = await askSetToProjectLook(settings!);
  const stored = parseStoredGeneralImageMethodVersion(JSON.parse(JSON.stringify(version)));
  expect(stored).toEqual(version);
  expect(stored).toMatchObject({ version: 1, parentDigest: null, definition: {
    schema: 'general-image-method-v6', artifact: { targetProfile: { ...size, background: '#ffffff', shadow: 'keep', tone: { mode: 'preserve' } } },
  } });
  expect(stored?.contentDigest).toBe(await digestGeneralImageMethodDefinition(version.definition));
  expect((await askSetToProjectLook(settings!)).methodId).not.toBe(version.methodId);
});

it('rejects conversions that would silently lose a requested effect or change the framing', () => {
  const fill = intent.backgroundFill!;
  for (const unsupported of [
    { ...intent, toneMatch: 'full' as const },
    { ...intent, directAdjustmentWords: 'brighter' },
    { ...intent, engineStepWords: 'move the handle' },
    { ...intent, backgroundFill: { ...fill, transparent: true } },
    { ...intent, backgroundFill: { ...fill, preserveBackground: true } },
    { ...intent, backgroundFill: { ...fill, shadow: 'rebuild' as const } },
    { ...intent, backgroundFill: { ...fill, margin: 0.01 } },
  ]) {
    expect(askSetProjectLookSettings(unsupported, size)).toBeNull();
  }
  expect(askSetProjectLookSettings(intent, { ...size, height: 980 })).toBeNull();
  const settings = askSetProjectLookSettings(intent, size)!;
  expect(sameAskSetProjectLookSettings(settings, { ...settings, size: { ...size } })).toBe(true);
  expect(sameAskSetProjectLookSettings(settings, { ...settings, margin: 0.1 })).toBe(false);
});

const doc = (id: string) => ({ id, title: id, addedAt: 1, thumbnail: null, layerCount: 1, width: 8, height: 8,
  source: { kind: 'snapshot' as const, tileDocumentId: id } });

it('offers every kept photo as a candidate but defaults to three, and lets the person pick up to five', () => {
  const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
  const project = { id: 'p', name: 'P', createdAt: 1, updatedAt: 1, documents: ids.map(doc) } as unknown as LibraryProject;
  const originals = new Map(project.documents.map(photo => [photo.id, { photo }]));
  expect(askSetProjectLookCandidates(project, originals).map(({ photo }) => photo.id)).toEqual(ids);
  expect(askSetProjectLookSamples(project, originals).map(({ photo }) => photo.id)).toEqual(['a', 'b', 'c']);
  let picked: readonly string[] = ['a', 'b', 'c'];
  for (const id of ['d', 'e', 'f']) picked = toggleAskSetLookSample(picked, id);
  expect(picked).toEqual(['a', 'b', 'c', 'd', 'e']);
  expect(toggleAskSetLookSample(picked, 'b')).toEqual(['a', 'c', 'd', 'e']);
  expect(replaceAskSetLookSample(picked, 'b', 'g')).toEqual(['a', 'g', 'c', 'd', 'e']);
  expect(replaceAskSetLookSample(picked, 'b', 'c')).toBe(picked);
  expect(pickAskSetLookSamples(askSetProjectLookCandidates(project, originals), ['g', 'a']).map(({ photo }) => photo.id)).toEqual(['a', 'g']);
});
