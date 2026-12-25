import { prepareMaskSelection } from '@/lib/selection/maskSelectionWorker';
import type { SelectionCombineMode } from '@/model/Selection';
import { attachSelectionBlockSummary } from '@/model/selectionBlockSummary';
import type { ChannelRowId } from '@/state/slices/channelsSlice';
import { flushPendingRasterCommit, useEditorStore } from '@/state/editorStore';

const HISTORY_LABEL: Record<ChannelRowId, string> = {
  composite: 'Select brightness',
  red: 'Select from Red',
  green: 'Select from Green',
  blue: 'Select from Blue',
  alpha: 'Select from Alpha',
};
const BYTE_OFFSET = { red: 0, green: 1, blue: 2 } as const;

type ChannelSelectionResult = 'applied' | 'empty' | 'superseded' | 'unavailable';

let pending: AbortController | null = null;

/**
 * Makes a selection of the photo as shown, as strong at each pixel as the channel is light there; RGB goes by
 * brightness. One History step. A change to the photo while its pixels are read drops the result, and a second request
 * replaces the first.
 */
export async function selectFromChannel(channel: ChannelRowId, mode: SelectionCombineMode): Promise<ChannelSelectionResult> {
  try { flushPendingRasterCommit(); } catch { return 'unavailable'; }
  const before = useEditorStore.getState();
  const { document, history, resourceBridge: bridge } = before;
  if (!document || !bridge?.captureCompositeSampleAsync) return 'unavailable';
  if (bridge.isDocumentEditActive?.()) return 'superseded';

  pending?.abort();
  const controller = new AbortController();
  pending = controller;
  const { signal } = controller;
  const unsubscribe = useEditorStore.subscribe((state) => {
    if (state.document !== document || state.history !== history || state.resourceBridge !== bridge
      || state.documentReplacementEpoch !== before.documentReplacementEpoch || state.hubOpen !== before.hubOpen
      || state.quickMaskActive !== before.quickMaskActive || state.effectDraft !== before.effectDraft
      || state.opacityDraft !== before.opacityDraft
      || state.automationDocumentIsolationActive !== before.automationDocumentIsolationActive) controller.abort();
  });
  try {
    const { width, height } = document;
    const pixels = await bridge.captureCompositeSampleAsync(Math.max(width, height), signal);
    if (signal.aborted) return 'superseded';
    if (!pixels || pixels.width !== width || pixels.height !== height) return 'unavailable';
    if (channel !== 'composite') writeChannelToRed(pixels.data, channel);
    const size = { w: width, h: height };
    const prepared = await prepareMaskSelection({
      pixels,
      // "mask" takes the first byte of each pixel as it is.
      channel: channel === 'composite' ? 'luminosity' : 'mask',
      geometry: { offset: { x: 0, y: 0 }, rotation: 0, size, sourceSize: size },
      width, height, current: document.selection,
      // Without a mode an empty channel leaves the selection there is.
      mode: mode === 'replace' ? undefined : mode,
    }, signal);
    if (signal.aborted || bridge.isDocumentEditActive?.()) return 'superseded';
    if (!prepared) return 'unavailable';
    if (prepared === 'empty') return 'empty';
    const { selection, summary } = prepared;
    if (selection && summary) attachSelectionBlockSummary(selection, summary);
    unsubscribe();
    useEditorStore.getState().setSelectionDirect(selection, HISTORY_LABEL[channel]);
    return 'applied';
  } catch {
    return signal.aborted ? 'superseded' : 'unavailable';
  } finally {
    unsubscribe();
    if (pending === controller) pending = null;
  }
}

/** The readback is ours alone, so the channel goes in place; see-through pixels count for as much as they show. */
function writeChannelToRed(data: Uint8Array, channel: Exclude<ChannelRowId, 'composite'>): void {
  if (channel === 'alpha') {
    for (let offset = 0; offset < data.length; offset += 4) data[offset] = data[offset + 3]!;
    return;
  }
  const from = BYTE_OFFSET[channel];
  for (let offset = 0; offset < data.length; offset += 4) {
    data[offset] = Math.round((data[offset + from]! * data[offset + 3]!) / 255);
  }
}
