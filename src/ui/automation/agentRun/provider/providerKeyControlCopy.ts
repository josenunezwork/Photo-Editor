import { MAX_PROVIDER_KEY_CHARS, MIN_PROVIDER_KEY_CHARS } from '@/lib/library/providerKeyStore';
import { countNoun } from '@/lib/shell/copyFormat';

export type ProviderKeyListingStatus = 'checking' | 'listed' | 'unreadable';

export const PROVIDER_KEY_CONTROL_COPY = Object.freeze({
  title: 'Provider keys',
  requirements: `Paste a key of at least ${countNoun(MIN_PROVIDER_KEY_CHARS, 'character')} and no more than ${countNoun(MAX_PROVIDER_KEY_CHARS, 'character')}. Spaces and line breaks around the pasted key are removed. The saved key cannot contain whitespace or invisible characters.`,
  summaryChecking: 'Checking key status…',
  summaryUnavailable: 'Key status unavailable',
  rowChecking: 'Checking key status…',
  rowPreviouslyStoredChecking: 'Previously stored · checking',
  rowUnavailable: 'Key status unavailable',
  rowPreviouslyStoredUnavailable: 'Previously stored · not rechecked',
  rowStored: 'Key stored',
  rowAbsent: 'No key',
  noneStored: 'No key stored',
  storedCount: (count: number) => `${countNoun(count, 'key')} stored`,
  keyLabel: (provider: string) => `${provider} API key`,
  replaceKey: 'Replace stored key',
  pasteKey: 'Paste API key',
  save: 'Save',
  saveLabel: (provider: string) => `Save ${provider} API key`,
  forget: 'Forget',
  forgetLabel: (provider: string) => `Forget ${provider} API key`,
});

export function providerKeySummaryCopy(
  storedCount: number,
  listingStatus: ProviderKeyListingStatus,
): string {
  if (listingStatus === 'checking') return PROVIDER_KEY_CONTROL_COPY.summaryChecking;
  if (listingStatus === 'unreadable') return PROVIDER_KEY_CONTROL_COPY.summaryUnavailable;
  return storedCount === 0
    ? PROVIDER_KEY_CONTROL_COPY.noneStored
    : PROVIDER_KEY_CONTROL_COPY.storedCount(storedCount);
}

export function providerKeyRowCopy(
  stored: boolean,
  listingStatus: ProviderKeyListingStatus,
): string {
  if (listingStatus === 'checking') {
    return stored
      ? PROVIDER_KEY_CONTROL_COPY.rowPreviouslyStoredChecking
      : PROVIDER_KEY_CONTROL_COPY.rowChecking;
  }
  if (listingStatus === 'unreadable') {
    return stored
      ? PROVIDER_KEY_CONTROL_COPY.rowPreviouslyStoredUnavailable
      : PROVIDER_KEY_CONTROL_COPY.rowUnavailable;
  }
  return stored ? PROVIDER_KEY_CONTROL_COPY.rowStored : PROVIDER_KEY_CONTROL_COPY.rowAbsent;
}
