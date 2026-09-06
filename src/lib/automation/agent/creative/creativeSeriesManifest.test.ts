import { describe, expect, it } from 'vitest';
import { digestCreativeSeriesIntentV1, digestCreativeSeriesManifestV1, parseCreativeSeriesAcceptanceV1, parseCreativeSeriesIntentV1, parseCreativeSeriesManifestV1 } from './creativeSeriesManifest';
import type { CreativeSeriesIntentV1, CreativeSeriesManifestV1 } from './creativeSessionTypes';
const intent = (): CreativeSeriesIntentV1 => ({ version: 'creative-series-intent-v1', id: 'intent', projectId: 'project', revision: 1, canaryRefId: 'canary', groups: [{ id: 'group', anchorRefId: 'canary', targetRefIds: ['canary', 'photo'] }], excludedRefIds: [], preserveMoodRefIds: [], neutralPatches: [] });
const manifest = (): CreativeSeriesManifestV1 => ({ version: 'creative-series-manifest-v1', id: 'manifest', assignmentId: 'assignment', assignmentDigest: 'assignment-digest', projectId: 'project', projectUpdatedAt: 1, intentDigest: 'intent-digest', canaryRefId: 'canary', targets: [{ documentRefId: 'canary', headTileId: 'canary-head', snapshotRevision: 1, groupId: 'group', anchorRefId: 'canary', disposition: 'no-op' }, { documentRefId: 'photo', headTileId: 'photo-head', snapshotRevision: 1, groupId: 'group', anchorRefId: 'canary', disposition: 'candidate', exposureMilliEv: 50, temperatureOffsetPermille: 0, candidateDigest: 'candidate-digest', proofDigest: 'proof-digest', previewDigest: 'preview-digest' }] });

describe('creative series manifest authority boundary', () => {
  it('requires complete finite membership including a non-executing canary', () => {
    expect(parseCreativeSeriesIntentV1(intent())).toEqual(intent());
    expect(parseCreativeSeriesManifestV1(manifest(), intent())).toEqual(manifest());
    expect(parseCreativeSeriesManifestV1({ ...manifest(), targets: manifest().targets.slice(1) }, intent())).toBeNull();
    expect(parseCreativeSeriesManifestV1({ ...manifest(), targets: [manifest().targets[0], manifest().targets[0]] }, intent())).toBeNull();
    expect(parseCreativeSeriesIntentV1({ ...intent(), groups: [...intent().groups, ...intent().groups] })).toBeNull();
  });
  it('rejects extra executable fields, nonquantized values and implicit neutralization', () => {
    for (const fields of [{ exposureMilliEv: 51 }, { exposureMilliEv: 800 }, { temperatureOffsetPermille: 10 }, { temperatureOffsetPermille: 101 }, { exposureMilliEv: NaN }, { execute: true }]) {
      expect(parseCreativeSeriesManifestV1({ ...manifest(), targets: [manifest().targets[0], { ...manifest().targets[1], ...fields }] }, intent())).toBeNull();
    }
    expect(parseCreativeSeriesManifestV1({ ...manifest(), targets: [{ ...manifest().targets[0], exposureMilliEv: 50 }, manifest().targets[1]] }, intent())).toBeNull();
  });
  it('permits bounded temperature only with matching explicit neutral patch and respects mood', () => {
    const reviewed = { ...intent(), neutralPatches: [{ documentRefId: 'photo', headTileId: 'photo-head', rect: { x: 0, y: 0, width: 20, height: 20 } }] };
    const proposed = { ...manifest(), targets: [manifest().targets[0], { ...manifest().targets[1], temperatureOffsetPermille: 10 }] };
    expect(parseCreativeSeriesManifestV1(proposed, reviewed)).not.toBeNull();
    expect(parseCreativeSeriesManifestV1(proposed, { ...reviewed, preserveMoodRefIds: ['photo'] })).toBeNull();
    expect(parseCreativeSeriesManifestV1(proposed, { ...reviewed, neutralPatches: [{ ...reviewed.neutralPatches[0]!, headTileId: 'stale' }] })).toBeNull();
  });
  it('binds the intent and complete ordered head manifest into the approval digest', async () => {
    const original = intent();
    const record = { ...manifest(), intentDigest: (await digestCreativeSeriesIntentV1(original))! };
    const digest = await digestCreativeSeriesManifestV1(record, original);
    expect(digest).toMatch(/^[a-f0-9]{64}$/u);
    expect(await digestCreativeSeriesManifestV1(record, { ...original, revision: 2 })).toBeNull();
    expect(await digestCreativeSeriesManifestV1({ ...record, targets: [{ ...record.targets[0]!, headTileId: 'new-canary' }, record.targets[1]!] }, original)).not.toBe(digest);
    expect(await digestCreativeSeriesManifestV1({ ...record, targets: [...record.targets].reverse() }, original)).not.toBe(digest);
    expect(parseCreativeSeriesAcceptanceV1({ manifestDigest: digest, selectedTargetIds: ['photo'], selectedCount: 1 }, record, digest!)).not.toBeNull();
    expect(parseCreativeSeriesAcceptanceV1({ manifestDigest: digest, selectedTargetIds: ['canary'], selectedCount: 1 }, record, digest!)).toBeNull();
    expect(parseCreativeSeriesAcceptanceV1({ manifestDigest: digest, selectedTargetIds: ['photo'], selectedCount: 2 }, record, digest!)).toBeNull();
    expect(parseCreativeSeriesAcceptanceV1({ manifestDigest: 'old', selectedTargetIds: ['photo'], selectedCount: 1 }, record, digest!)).toBeNull();
  });
});
