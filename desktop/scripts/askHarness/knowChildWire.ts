/** Messages and photo loading shared between knowAside.ts and knowChild.ts. */
import type { Pixels } from '@/lib/automation/askChain/types';
import type { KeptCut } from '@/lib/automation/askSet/keptCuts';
import type { KnowAsk } from '@/lib/automation/askSet/knowCut';
import type { SamCall } from '@/lib/automation/askSet/knowCutCalls';

import { loadHandImage } from '../../../scripts/hand/io';
import type { ModelMask } from './keptMasks';

export const readSetPhoto = (path: string): Pixels => { const { photo: { data, height, width } } = loadHandImage(path); return { width, height, data: data as Uint8ClampedArray<ArrayBuffer> }; };

export type ToChild =
  | { readonly ask: KnowAsk; readonly path: string; readonly hasSam: boolean; readonly hasChip?: boolean }
  | { readonly answers: number; readonly value?: unknown; readonly aborted?: boolean }
  | { readonly chipAnswers: number; readonly mask?: ModelMask; readonly error?: string; readonly aborted?: boolean }
  | { readonly abort: true };

export type FromChild =
  | { readonly open: true }
  | { readonly kept: KeptCut; readonly by: string }
  | { readonly why: string }
  | { readonly call: number; readonly what: SamCall; readonly given: readonly unknown[] }
  | { readonly chipCall: number; readonly photo: Pixels };
