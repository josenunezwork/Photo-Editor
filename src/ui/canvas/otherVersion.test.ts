import { afterEach, expect, it, vi } from 'vitest';
import type { NotificationAction, ShowNotification } from '@/lib/platform/notifications';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import type { Command } from '@/state/history';
import { offerOtherVersion } from './otherVersion';

const nameNow = () => useEditorStore.getState().document!.layers[0]!.name;
const stepsNow = () => useEditorStore.getState().history.undoStack.length;
const lay = (name: string) => (): Command | null => {
  const state = useEditorStore.getState(), before = state.document!;
  state.commitDocumentChange('Fill', before, { ...before, layers: before.layers.map((layer) => ({ ...layer, name })) });
  return useEditorStore.getState().history.undoStack.at(-1) ?? null;
};
function open() {
  const layer = createRasterLayer({ name: 'Photo', width: 8, height: 8 });
  useEditorStore.setState({ hubOpen: false });
  useEditorStore.getState().setDocument(createDocument({ name: 'Scene', width: 8, height: 8, layers: [layer], activeLayerId: layer.id }));
}
afterEach(() => { useEditorStore.getState().setDocument(null); });

it('changes between the two ways any number of times, and one Undo takes the step back', async () => {
  open();
  const notify = vi.fn(), steps = stepsNow(), said = (): NotificationAction => (notify.mock.lastCall as Parameters<ShowNotification>)[2]!;
  offerOtherVersion(notify, lay('One')(), { message: 'Filled', lay: [lay('One'), lay('Other')] });
  for (const [n, name] of ['Other', 'One', 'Other'].entries()) {
    expect(said().second!.label).toBe('Other Version');
    said().second!.run();
    await vi.waitFor(() => expect(notify).toHaveBeenCalledTimes(n + 2));
    expect([nameNow(), stepsNow()]).toEqual([name, steps + 1]);
  }
  said().run();
  expect([nameNow(), stepsNow()]).toEqual(['Photo', steps]);
});

it('keeps the step that is there when the other way cannot be made, or something was done since', async () => {
  open();
  const notify = vi.fn(), said = (): NotificationAction => (notify.mock.lastCall as Parameters<ShowNotification>)[2]!;
  offerOtherVersion(notify, lay('One')(), { message: 'Filled', lay: [lay('One'), () => null] });
  said().second!.run();
  await vi.waitFor(() => expect(nameNow()).toBe('One'));
  offerOtherVersion(notify, useEditorStore.getState().history.undoStack.at(-1)!, { message: 'Filled', lay: [lay('One'), lay('Other')] });
  lay('Later')();
  said().second!.run();
  await Promise.resolve();
  expect(nameNow()).toBe('Later');
});
