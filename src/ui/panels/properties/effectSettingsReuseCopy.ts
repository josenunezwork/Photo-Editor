import { arrowText } from '@/lib/shell/copyFormat';

export const EFFECT_SETTINGS_REUSE_COPY = {
  launch: 'Use Settings From…',
  loading: 'Opening settings review…',
  closeLoading: 'Close Settings Review',
  loadFailed: 'Settings review could not load. A first visit may need a connection. Close this review to try again.',
  unavailable: 'Select a unique supported effect on an unlocked layer and finish previews or numeric edits before reusing settings.',
  retired: 'This settings review is no longer current. Close it and open a new review from Properties.',
  applied: 'The selected settings were applied as one edit. Close to inspect the image. Use ' + arrowText('Edit', 'Undo') + ' or Redo to reverse or restore it.',
  unchanged: 'The selected result is unchanged. No adjustment draft or History edit was added.',
  refused: 'Settings were not applied by this review. Close it and inspect the current effect before opening a fresh review.',
  unconfirmed: 'Application could not be confirmed. Inspect the current effect and History. If an adjustment draft remains, use Finish Adjustment, Cancel Adjustment or Keep Current State. This review cannot retry or roll back the draft.',
} as const;
