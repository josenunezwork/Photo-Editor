// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CreativeSeriesIntentV1, CreativeSeriesManifestV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { digestCreativeSeriesIntentV1, digestCreativeSeriesManifestV1 } from '@/lib/automation/agent/creative/creativeSeriesManifest';
import type { ProjectSeriesPreparedViewV1 } from '@/lib/automation/agent/project/projectSeriesAdaptation';
import { ProjectSeriesManifest, type ProjectSeriesManifestProps } from './ProjectSeriesManifest';
import { PROJECT_SERIES_MANIFEST_COPY as COPY } from './projectSeriesManifestCopy';

afterEach(cleanup);
async function fixture(count = 12) {
  const ids = Array.from({ length: count }, (_, index) => `photo-${index}`);
  const intent: CreativeSeriesIntentV1 = { version: 'creative-series-intent-v1', id: 'intent', projectId: 'project', revision: 1, canaryRefId: ids[0], groups: [{ id: 'lighting', anchorRefId: ids[0], targetRefIds: ids }], excludedRefIds: [], preserveMoodRefIds: [], neutralPatches: [] };
  const manifest: CreativeSeriesManifestV1 = { version: 'creative-series-manifest-v1', id: 'manifest', assignmentId: 'assignment', assignmentDigest: 'assignment-digest', projectId: 'project', projectUpdatedAt: 1,
    intentDigest: (await digestCreativeSeriesIntentV1(intent))!, canaryRefId: ids[0], targets: ids.map((documentRefId, index) => ({ documentRefId, headTileId: `head-${index}`, snapshotRevision: 1, groupId: 'lighting', anchorRefId: ids[0], ...(index === 0 ? { disposition: 'no-op' as const } : { disposition: 'candidate' as const, exposureMilliEv: index * 50, temperatureOffsetPermille: 0, candidateDigest: `candidate-${index}`, proofDigest: `proof-${index}`, previewDigest: `preview-${index}` }) })) };
  const previewUrls = new Map(ids.map((id) => [id, `blob:${id}`]));
  const prepared: ProjectSeriesPreparedViewV1 = { manifest, manifestDigest: (await digestCreativeSeriesManifestV1(manifest, intent))!, previewUrls, artifacts: new Map(ids.slice(1).map((id) => [id, {}])), release: vi.fn() };
  const onAccept = vi.fn<ProjectSeriesManifestProps['onAccept']>(async () => 'submitted');
  return { intent, prepared, onAccept, previewUrls };
}
const acceptButton = (count: number) => screen.getByRole('button', { name: COPY.accept(count) }) as HTMLButtonElement;
async function ready(count: number) { await waitFor(() => expect(acceptButton(count).disabled).toBe(false)); }

describe('complete manifest review and exact-set acceptance', () => {
  it('exposes every target and exact values beyond eight, and inspecting the anchor grants nothing', async () => {
    const f = await fixture(); render(<ProjectSeriesManifest {...f} />); await ready(11);
    const rows = within(screen.getByRole('list', { name: COPY.rows })).getAllByRole('listitem'); expect(rows).toHaveLength(12);
    expect(screen.getAllByRole('checkbox')).toHaveLength(11);
    expect(screen.getByText(COPY.exposure(550), { exact: false })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: COPY.inspect('photo-0') }));
    expect(f.onAccept).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: COPY.inspect('photo-11') }));
    expect(screen.getByAltText(COPY.planned).getAttribute('src')).toBe('blob:photo-11');
    fireEvent.click(acceptButton(11));
    await waitFor(() => expect(f.onAccept).toHaveBeenCalledOnce());
    expect(f.onAccept.mock.calls[0][0]).toEqual({ manifestDigest: f.prepared.manifestDigest, selectedCount: 11, selectedTargetIds: f.prepared.manifest.targets.slice(1).map((target) => target.documentRefId) });
  });
  it('accepts only an explicitly selected subset in manifest order and refuses zero targets', async () => {
    const f = await fixture(3); render(<ProjectSeriesManifest {...f} />); await ready(2);
    fireEvent.click(screen.getByRole('checkbox', { name: COPY.choose('photo-1') }));
    fireEvent.click(screen.getByRole('checkbox', { name: COPY.choose('photo-2') }));
    expect(acceptButton(0).disabled).toBe(true);
    fireEvent.click(screen.getByRole('checkbox', { name: COPY.choose('photo-2') }));
    fireEvent.click(acceptButton(1));
    await waitFor(() => expect(f.onAccept).toHaveBeenCalledOnce());
    expect(f.onAccept.mock.calls[0][0]).toEqual({ manifestDigest: f.prepared.manifestDigest, selectedCount: 1, selectedTargetIds: ['photo-2'] });
  });
  it('refuses changed values under an old digest and any unavailable candidate preview', async () => {
    const f = await fixture(3);
    const changed = { ...f.prepared, manifest: { ...f.prepared.manifest, projectUpdatedAt: 2 } };
    const view = render(<ProjectSeriesManifest {...f} prepared={changed} />);
    await screen.findByText(COPY.invalid); expect(acceptButton(2).disabled).toBe(true);
    f.previewUrls.delete('photo-2'); view.rerender(<ProjectSeriesManifest {...f} />);
    await screen.findByText(COPY.invalid); expect(acceptButton(2).disabled).toBe(true); expect(f.onAccept).not.toHaveBeenCalled();
  });
  it('allows no second submission after a pending or uncertain acceptance', async () => {
    const f = await fixture(2); f.onAccept.mockRejectedValue(new Error('Interrupted.'));
    render(<ProjectSeriesManifest {...f} />); await ready(1);
    fireEvent.click(acceptButton(1)); fireEvent.click(screen.getByRole('button', { name: COPY.pending }));
    await screen.findByText(COPY.uncertain); expect(acceptButton(1).disabled).toBe(true); expect(f.onAccept).toHaveBeenCalledOnce();
  });
  it('aborts the old acceptance when its prepared view is replaced', async () => {
    const f = await fixture(2); let signal: AbortSignal | undefined;
    f.onAccept.mockImplementation((_acceptance, currentSignal) => { signal = currentSignal; return new Promise(() => undefined); });
    const view = render(<ProjectSeriesManifest {...f} />); await ready(1); fireEvent.click(acceptButton(1));
    const next = await fixture(3); view.rerender(<ProjectSeriesManifest {...next} />); await ready(2);
    expect(signal?.aborted).toBe(true); expect(next.onAccept).not.toHaveBeenCalled();
  });
});
