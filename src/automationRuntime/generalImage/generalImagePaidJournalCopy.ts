import { countNoun } from '@/lib/shell/copyFormat';

export const GENERAL_IMAGE_PAID_JOURNAL_COPY = Object.freeze({
  reserved: (micros: number) => `Paid image edit reserved ${micros} micros.`,
  settled: (charged: number, status: string, reserved: number) =>
    `Paid image edit settled ${charged} micros (${status}); reserved ${reserved} micros.`,
  unionDispatch: (layers: number) => `Paid union dispatch: ${countNoun(layers, 'removal layer')}.`,
  unionRejected: (reason: string) => `Paid union rejected: ${reason}`,
  unionAccepted: 'Paid union accepted: the checked patch retains the local result outside its admitted area.',
  unresolvedClipping: 'protected clipping could not be resolved.',
  areaCap: 'product area cap exceeded.',
  clipping: (protectedPixels: number, excludedPixels: number) =>
    `protected clipping (${countNoun(protectedPixels, 'protected core pixel')} and ${countNoun(excludedPixels, 'hard-excluded core pixel')}).`,
});
