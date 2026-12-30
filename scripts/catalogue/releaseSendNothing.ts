import { QUALITY_CHOICE_ON } from '@/lib/run/quality/choice';

// Without --quality mac, a saved "Best quality" choice uploads photos even with no flag.
// When QUALITY_CHOICE_ON is off the release rejects that flag, so keep this empty.
export const SEND_NOTHING_ARGS: readonly string[] = QUALITY_CHOICE_ON ? ['--quality', 'mac'] : [];
