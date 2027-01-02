/** One of several processes that cut out the photos of a set side by side, each with a model of its own; started by knowAside.ts. It ends with the runner. */
import { cutOut } from '@/lib/automation/cutTool/cutOut';
import { knowCut } from '@/lib/automation/askSet/knowCut';
import type { SamCall } from '@/lib/automation/askSet/knowCutCalls';
import { plainTry } from '@/lib/automation/askSet/plainCut';
import type { CutHands } from '@/lib/automation/askSet/productCut';

import { readSetPhoto, type FromChild, type ToChild } from './knowAside';
import type { ModelMask } from './keptMasks';
import { cutterIn, type OnChip } from './setCuts';

const masksFolder = process.argv.at(-1)!, never = new AbortController().signal, tell = (said: FromChild): void => { process.send!(said); };
/** SAM and GPU cut-outs are held once, by the runner: every child asks it there. */
const open = new Map<number, (value: unknown) => void>();
const openChip = new Map<number, { readonly resolve: (mask: ModelMask) => void; readonly reject: (error: Error) => void }>();
let calls = 0, chipCalls = 0;
const back = (what: SamCall) => (...given: readonly unknown[]): Promise<unknown> => new Promise((resolve) => { open.set(calls += 1, resolve); tell({ call: calls, what, given: given.slice(0, -1) }); });
const chipBack: OnChip = (photo) => new Promise((resolve, reject) => {
  const chipCall = chipCalls += 1;
  openChip.set(chipCall, { resolve, reject });
  tell({ chipCall, photo });
});
let cutter: ReturnType<typeof cutterIn> | null = null, hasChipMode: boolean | null = null;
process.on('disconnect', () => { cutter?.close(); process.exit(0); });
process.on('message', (said: ToChild) => {
  if ('answers' in said) { open.get(said.answers)?.(said.value); open.delete(said.answers); return; }
  if ('chipAnswers' in said) {
    const waiting = openChip.get(said.chipAnswers);
    openChip.delete(said.chipAnswers);
    if (waiting) {
      if (said.mask) waiting.resolve(said.mask);
      else waiting.reject(new Error(said.error ?? 'The cut-out model on the chip did not answer.'));
    }
    return;
  }
  const { ask, hasChip = false, hasSam, path } = said;
  if (!cutter || hasChipMode !== hasChip) {
    cutter?.close();
    cutter = cutterIn(masksFolder, hasChip ? chipBack : undefined);
    hasChipMode = hasChip;
  }
  let by = 'the photo itself';
  const ownCutter = cutter;
  const hands: CutHands = {
    cover: (picture, key) => ownCutter.cover(picture, key),
    plain: (...all) => Promise.resolve(plainTry(...all)),
    cut: async (how, signal) => { const one = await cutOut(how, signal); by = one.ok ? `${one.report.by} (${one.use})` : 'nobody'; return one; },
    ...(hasSam ? { sam: { byName: back('byName'), inBox: back('inBox') } as unknown as NonNullable<CutHands['sam']> } : {}),
  };
  void knowCut(readSetPhoto(path), ask, hands, never).then((kept) => { tell({ kept, by }); }, (error: unknown) => { tell({ why: String(error) }); });
});
tell({ open: true });
