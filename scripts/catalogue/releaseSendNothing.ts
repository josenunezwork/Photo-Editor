import { QUALITY_CHOICE_ON } from '@/lib/run/quality/choice';

/**
 * What a caller that may never send a photo adds to `catalogue:release`: a saved "Best quality" yes sends with no flag at
 * all. With the switch off nothing asks for a saved yes, and the release does not know the flag. The Mac app's batches use it.
 */
export const SEND_NOTHING_ARGS: readonly string[] = QUALITY_CHOICE_ON ? ['--quality', 'mac'] : [];
