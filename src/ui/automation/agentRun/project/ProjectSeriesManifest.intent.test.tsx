// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { ProjectSeriesIntentControls } from './ProjectSeriesManifest';
import { PROJECT_SERIES_INTENT_COPY as COPY } from './projectSeriesManifestCopy';
const project: LibraryProject = { id: 'project', name: 'Series', createdAt: 1, updatedAt: 10, documents: ['canary', 'target'].map((id) => ({ id, title: id, width: 64, height: 64, layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: `head-${id}` }, revisionAtAdd: 2 })) };
afterEach(cleanup);
it('requires a new explicit lighting-group confirmation and counts exclusions before saving', () => {
  const onPrepare = vi.fn(); render(<ProjectSeriesIntentControls project={project} canaryDocumentRefId="canary" orderedOtherTargetIds={['target']} busy={false} onPrepare={onPrepare} onStop={vi.fn()} />);
  const save = screen.getByRole('button', { name: COPY.saveAndPrepare }) as HTMLButtonElement;
  expect(save.disabled).toBe(true);
  fireEvent.click(screen.getByRole('checkbox', { name: COPY.group('canary') })); expect(save.disabled).toBe(false);
  fireEvent.click(screen.getByRole('checkbox', { name: COPY.exclude('target') })); expect(save.disabled).toBe(true);
  expect(onPrepare).not.toHaveBeenCalled();
});
it('binds an explicit neutral patch to its source and lets intentional mood override it', () => {
  const onPrepare = vi.fn(); render(<ProjectSeriesIntentControls project={project} canaryDocumentRefId="canary" orderedOtherTargetIds={['target']} busy={false} onPrepare={onPrepare} onStop={vi.fn()} />);
  fireEvent.click(screen.getByRole('checkbox', { name: COPY.group('canary') }));
  fireEvent.click(screen.getByText(COPY.patch));
  fireEvent.click(screen.getByRole('checkbox', { name: COPY.neutral('target') }));
  fireEvent.change(screen.getByRole('spinbutton', { name: COPY.coordinate(COPY.x, 'target') }), { target: { value: '4' } });
  fireEvent.click(screen.getByRole('button', { name: COPY.saveAndPrepare }));
  expect(onPrepare.mock.calls[0][0].neutralPatches).toEqual([{ documentRefId: 'target', headTileId: 'head-target', rect: { x: 4, y: 0, width: 32, height: 32 } }]);
  fireEvent.click(screen.getByRole('checkbox', { name: COPY.mood('target') }));
  fireEvent.click(screen.getByRole('button', { name: COPY.saveAndPrepare }));
  expect(onPrepare.mock.calls[1][0]).toMatchObject({ neutralPatches: [], preserveMoodRefIds: ['target'] });
});
it('keeps Stop reachable while preparation disables edits and another save', () => {
  const onStop = vi.fn(); render(<ProjectSeriesIntentControls project={project} canaryDocumentRefId="canary" orderedOtherTargetIds={['target']} busy onPrepare={vi.fn()} onStop={onStop} />);
  const stop = screen.getByRole('button', { name: COPY.stop }) as HTMLButtonElement;
  expect(stop.disabled).toBe(false); fireEvent.click(stop); expect(onStop).toHaveBeenCalledOnce();
  expect((screen.getByRole('button', { name: COPY.preparing }) as HTMLButtonElement).closest('fieldset')?.disabled).toBe(true);
});
