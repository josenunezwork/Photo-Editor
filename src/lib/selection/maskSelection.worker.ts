import { buildMaskSelection, type MaskSelectionRequest, type PreparedMaskSelection } from './maskSelection';

self.onmessage = ({ data }: MessageEvent<MaskSelectionRequest>) => {
  const result = buildMaskSelection(data);
  const transfer: Transferable[] = [];
  if (result !== 'empty') {
    if (result.selection) transfer.push(result.selection.data.buffer as ArrayBuffer);
    if (result.summary) transfer.push(result.summary.states.buffer as ArrayBuffer);
  }
  self.postMessage(result satisfies PreparedMaskSelection, { transfer });
};
