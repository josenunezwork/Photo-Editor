import { arrowText } from '@/lib/shell/copyFormat';

export const CHANNEL_MIXER_REVIEW_COPY = {
  launch: 'Edit Channel Mix…',
  loading: 'Opening Channel Mixer review…',
  closeLoading: 'Close Channel Mixer Review',
  loadFailed: 'Channel Mixer review could not load. A first visit may need a connection. Close this review to try again; the quick controls remain available.',
  unavailable: 'Select a unique Channel Mixer effect on an unlocked layer and finish previews or numeric edits. Review requires nine finite stored weights and a Boolean Monochrome setting. Unsupported settings are left unchanged; the quick controls remain available.',
  retired: 'This Channel Mixer review is no longer current. Close it and open a new review from Properties.',
  applied: 'The complete channel mix was applied as one edit. Close to inspect the image. Use ' + arrowText('Edit', 'Undo') + ' or Redo to reverse or restore it.',
  unchanged: 'The channel mix is unchanged. No native draft or History edit was added.',
  refused: 'This review did not confirm an applied edit. Inspect the current effect and History. If an adjustment draft remains, use Finish Adjustment, Cancel Adjustment or Keep Current State before opening a fresh review.',
  unconfirmed: 'Application could not be confirmed. Inspect the current effect and History. If an adjustment draft remains, use Finish Adjustment, Cancel Adjustment or Keep Current State. This review cannot retry or roll back the draft.',
} as const;

export const CHANNEL_MIXER_EDITOR_COPY = {
  title: 'Edit Channel Mix',
  description: 'Review all nine input weights and Monochrome together. Drafting leaves the document unchanged. Apply Channel Mix uses one native adjustment draft and one ordinary Undo edit.',
  settingsHelp: 'This is a settings review without a separate image preview. Strength, enabled state and unrelated effect settings stay unchanged.',
  monochromeHelp: 'Monochrome uses only the Red output row as the grayscale recipe for all three output channels. Green and Blue output weights remain retained for color output when Monochrome is off.',
  boundsHelp: 'New weights use the registered −2 to 2 range. A finite original outside that range, including 2.5, may stay unchanged. No weight is clamped, normalized, sampled or rounded by this review.',
  totalsHelp: 'Row totals describe the entered weights; they do not instruct normalization or predict image brightness.',
  monochrome: 'Monochrome',
  modeOriginal: (enabled: boolean) => 'Original Monochrome: ' + (enabled ? 'on' : 'off'),
  outputs: { red: 'Red output', green: 'Green output', blue: 'Blue output' },
  inputs: ['Red input', 'Green input', 'Blue input'],
  grayscale: 'Grayscale recipe',
  retained: 'Retained for color output',
  original: 'Original',
  candidate: 'Candidate',
  rowSummary: 'Output Row Review',
  fieldLabel: (output: string, input: string) => output + ' from ' + input.toLowerCase(),
  originalValue: (value: number) => 'Original: ' + (Object.is(value, -0) ? '−0' : String(value)),
  rowValues: (values: readonly number[]) => values.map((value) => Object.is(value, -0) ? '−0' : String(value)).join(' / '),
  rowTotal: (values: readonly number[]) => {
    const total = values.reduce((sum, value) => sum + value, 0);
    return 'Row total: ' + (Number.isFinite(total) ? String(total) : 'not finite');
  },
  invalidRow: 'Unfinished or invalid weights',
  invalid: 'Complete every weight with a finite number in the registered range, or keep its exact original value. Blank, oversized and unfinished text remains a draft.',
  composing: 'Finish composing text before applying or replacing drafts.',
  longDraft: 'This draft exceeds the text limit. Use text Undo, shorten it, or explicitly reset the row. Escape has kept the text intact.',
  reset: 'Reset Output Row',
  resetLabel: (output: string) => 'Reset Output Row: ' + output,
  restore: 'Restore Original',
  apply: 'Apply Channel Mix',
  cancel: 'Cancel',
  close: 'Close',
  unavailable: 'Close this review and open a fresh visit to edit again.',
} as const;
