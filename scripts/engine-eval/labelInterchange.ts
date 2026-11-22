import type { describeTone } from './calibrationData';
import type { CheckLabel } from './calibrationJudge';
import type { LabelPackItem } from './labelPack';

export const LABEL_ITEM_ID = /^[a-f0-9]{32}$/;
export const LABEL_REPLAY_FAMILIES = ['codex-cli', 'agy-cli'] as const;
export const LABELS_DIR = 'labels';

export interface LabelKeyCheck {
  readonly id: string;
  readonly type: string;
  readonly sol: CheckLabel;
  readonly gemini: CheckLabel;
}

export interface LabelKeyItem {
  readonly itemId: string;
  readonly outputId: string;
  readonly archive: number;
  readonly runKey: string;
  readonly stratum: LabelPackItem['stratum'];
  readonly itemSha256: string;
  readonly checks: readonly LabelKeyCheck[];
  readonly tone: Awaited<ReturnType<typeof describeTone>>;
}

export interface LabelPackKey {
  readonly version: 1;
  readonly items: readonly LabelKeyItem[];
}

export function assertExternalKey(pack: string, key: string): void {
  const path = relative(pack, key);
  if (!path || (!isAbsolute(path) && path !== '..' && !path.startsWith(`..${sep}`))) {
    throw new Error('The private key must be outside the blind pack.');
  }
}
import { isAbsolute, relative, sep } from 'node:path';
