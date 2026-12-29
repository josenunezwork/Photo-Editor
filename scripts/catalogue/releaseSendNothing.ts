import { QUALITY_CHOICE_ON } from '@/lib/run/quality/choice';

export const SEND_NOTHING_ARGS: readonly string[] = QUALITY_CHOICE_ON ? ['--quality', 'mac'] : [];
